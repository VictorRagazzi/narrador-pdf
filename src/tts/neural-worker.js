// tts/neural-worker.js
// Voz neural (Piper) fora da tela: texto -> fonemas (espeak-ng em WebAssembly) -> áudio (modelo ONNX).
// Roda num Web Worker para a rolagem e o destaque não travarem enquanto o áudio é gerado.
//
// Mensagens recebidas:
//   {type:'load',  id, voice:{key, base}}         baixa (ou pega do cache) o modelo e prepara a sessão
//   {type:'synth', id, voice:{key, base}, text, rate}  gera o áudio de uma frase (WAV)
//   {type:'has',   id, voice:{key, base}}         o modelo já está baixado?
// Respostas: {id, type:'progress', loaded, total} | {id, type:'done', ...} | {id, type:'error', message}
//
// Os modelos vêm do Hugging Face (rhasspy/piper-voices) e ficam no Cache Storage ('narrador-vozes-v1'):
// baixados uma vez, funcionam sem internet. Nenhum texto sai do aparelho.

/* global ort, createPiperPhonemize */
importScripts('../../vendor/onnxruntime/ort.wasm.min.js', '../../vendor/piper/piper_phonemize.js');

const VENDOR = new URL('../../vendor/', self.location).href;
const CACHE = 'narrador-vozes-v1';

ort.env.wasm.wasmPaths = VENDOR + 'onnxruntime/';
ort.env.wasm.numThreads = 1; // sem isolamento entre origens (GitHub Pages) não há SharedArrayBuffer
ort.env.wasm.proxy = false;

// ---------- download com progresso e cache ----------
async function cachedBlob(url, onProgress) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit.blob();
  const res = await fetch(url);
  if (!res.ok) throw new Error('download falhou (' + res.status + ')');
  const total = +(res.headers.get('Content-Length') || 0);
  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    if (onProgress) onProgress(loaded, total);
  }
  const blob = new Blob(parts, { type: res.headers.get('Content-Type') || 'application/octet-stream' });
  await cache.put(url, new Response(blob, { headers: { 'Content-Type': blob.type, 'Content-Length': String(blob.size) } }));
  return blob;
}

async function isCached(url) {
  const cache = await caches.open(CACHE);
  return !!(await cache.match(url));
}

// ---------- modelo atual (só um na memória: cada um ocupa ~100 MB) ----------
let current = null; // {key, session, config}
let loading = null; // Promise do carregamento em curso

function loadVoice(voice, onProgress) {
  if (current && current.key === voice.key) return Promise.resolve(current);
  if (loading && loading.key === voice.key) return loading.promise;
  const promise = (async () => {
    const config = JSON.parse(await (await cachedBlob(voice.base + '.onnx.json')).text());
    const model = await cachedBlob(voice.base + '.onnx', onProgress);
    const session = await ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    current = { key: voice.key, session, config };
    loading = null;
    return current;
  })();
  loading = { key: voice.key, promise };
  promise.catch(() => { loading = null; });
  return promise;
}

// ---------- fonetizador (uma instância, chamada a cada frase) ----------
let phon = null;
let lines = null; // saída do programa durante uma chamada
function getPhonemizer() {
  if (!phon) {
    phon = createPiperPhonemize({
      print: l => { if (lines) lines.push(l); },
      printErr: () => {},
      locateFile: f => VENDOR + 'piper/' + f,
    });
  }
  return phon;
}

async function phonemize(text, espeakVoice) {
  const mod = await getPhonemizer();
  lines = [];
  mod.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
  const out = lines;
  lines = null;
  // uma linha JSON por frase que o espeak encontrou; junta tudo numa sequência só
  const ids = [];
  for (const l of out) {
    try { ids.push(...JSON.parse(l).phoneme_ids); } catch (e) { /* linha que não é JSON */ }
  }
  return ids;
}

// ---------- síntese ----------
async function synth(voice, text, rate) {
  const v = await loadVoice(voice);
  const cfg = v.config;
  const ids = await phonemize(text, cfg.espeak.voice);
  if (!ids.length) return null;
  const inf = cfg.inference || {};
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    // velocidade pela duração dos fonemas: fica natural, sem mudar o tom da voz
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale ?? 0.667, (inf.length_scale ?? 1) / (rate || 1), inf.noise_w ?? 0.8]), [3]),
  };
  if (cfg.num_speakers > 1) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
  const { output } = await v.session.run(feeds);
  return wav(output.data, cfg.audio.sample_rate);
}

// PCM float -> WAV 16 bits mono
function wav(samples, rate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const d = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  str(36, 'data'); d.setUint32(40, n * 2, true);
  for (let i = 0, o = 44; i < n; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    d.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

// ---------- fila: uma síntese por vez, na ordem em que chegam ----------
let queue = Promise.resolve();
self.onmessage = e => {
  const m = e.data;
  const reply = (msg, transfer) => self.postMessage(Object.assign({ id: m.id }, msg), transfer || []);
  if (m.type === 'has') {
    isCached(m.voice.base + '.onnx').then(ok => reply({ type: 'done', has: ok }), err => reply({ type: 'error', message: String(err && err.message || err) }));
    return;
  }
  queue = queue.then(async () => {
    try {
      if (m.type === 'load') {
        await loadVoice(m.voice, (loaded, total) => reply({ type: 'progress', loaded, total }));
        reply({ type: 'done' });
      } else if (m.type === 'synth') {
        const t0 = performance.now();
        const buf = await synth(m.voice, m.text, m.rate);
        reply({ type: 'done', wav: buf, ms: performance.now() - t0 }, buf ? [buf] : []);
      }
    } catch (err) {
      reply({ type: 'error', message: String(err && err.message || err) });
    }
  });
};
