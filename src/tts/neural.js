// tts/neural.js
// Vozes do próprio Narrador (Piper, neural), iguais em qualquer aparelho e sem depender do navegador.
// Mesma interface de tts/webspeech.js (listVoices, speak, cancel, busy, wake), mais:
//   download(id, onProgress) -> baixa o modelo (~60 MB, uma vez só)
//   isDownloaded(id)         -> já está no aparelho?
//   prepare(text, opts)      -> gera o áudio da próxima frase enquanto a atual toca
//   unlock()                 -> chamar dentro do toque em "Ouvir" (o iOS só deixa tocar áudio assim)
//
// O áudio é gerado num Web Worker (neural-worker.js) e tocado por um <audio>: por ser áudio de verdade,
// o celular mostra os controles na tela de bloqueio e continua tocando com a tela apagada.

const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/';

// Só vozes com licença livre para uso comercial (as de licença "não comercial" ficaram de fora).
export const NEURAL_VOICES = [
  { id: 'narrador:faber', label: 'Faber', lang: 'pt-BR', path: 'pt/pt_BR/faber/medium/pt_BR-faber-medium', mb: 63 },    // CC0
  { id: 'narrador:cadu', label: 'Cadu', lang: 'pt-BR', path: 'pt/pt_BR/cadu/medium/pt_BR-cadu-medium', mb: 63 },        // CC0
  { id: 'narrador:lj', label: 'Linda', lang: 'en-US', path: 'en/en_US/ljspeech/medium/en_US-ljspeech-medium', mb: 63 }, // domínio público
];

export const isNeuralId = name => typeof name === 'string' && name.startsWith('narrador:');

export function createNeural() {
  const available = typeof WebAssembly === 'object' && typeof Worker === 'function' && 'caches' in self && typeof BigInt64Array === 'function';
  const downloaded = new Set();
  let worker = null;
  let seq = 0;
  const pending = new Map(); // id -> {resolve, reject, onProgress}
  const audio = available ? new Audio() : null;
  if (audio) audio.preload = 'auto';
  let current = null;        // {resolve} da frase tocando
  let gen = 0;               // muda a cada cancel: áudios gerados antes são descartados
  const ready = new Map();   // chave -> Promise<ArrayBuffer|null> (frases já pedidas ao worker)
  let listeners = [];

  const voiceOf = id => NEURAL_VOICES.find(v => v.id === id);
  const spec = v => ({ key: v.id, base: HF + v.path });

  function call(msg, onProgress) {
    if (!worker) {
      worker = new Worker(new URL('./neural-worker.js', import.meta.url));
      worker.onmessage = e => {
        const m = e.data;
        const p = pending.get(m.id);
        if (!p) return;
        if (m.type === 'progress') { if (p.onProgress) p.onProgress(m.loaded, m.total); return; }
        pending.delete(m.id);
        if (m.type === 'error') p.reject(new Error(m.message)); else p.resolve(m);
      };
    }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage(Object.assign({ id }, msg));
    });
  }

  // Quais modelos já estão no aparelho (lido do Cache Storage, sem acordar o worker).
  async function refresh() {
    if (!available) return;
    try {
      const cache = await caches.open('narrador-vozes-v1');
      for (const v of NEURAL_VOICES) {
        if (await cache.match(HF + v.path + '.onnx')) downloaded.add(v.id); else downloaded.delete(v.id);
      }
    } catch (e) { /* sem Cache Storage */ }
    listeners.forEach(fn => fn());
  }
  refresh();

  function listVoices() {
    if (!available) return [];
    return NEURAL_VOICES.map(v => ({ name: v.id, label: v.label, lang: v.lang, local: true, neural: true, downloaded: downloaded.has(v.id), mb: v.mb }));
  }

  async function download(id, onProgress) {
    const v = voiceOf(id);
    if (!v) throw new Error('voz desconhecida');
    await call({ type: 'load', voice: spec(v) }, onProgress);
    downloaded.add(id);
    listeners.forEach(fn => fn());
  }

  const keyOf = (text, opts) => opts.voice + '|' + (opts.rate || 1).toFixed(2) + '|' + text;

  function prepare(text, opts) {
    const v = voiceOf(opts.voice);
    if (!v || !downloaded.has(v.id) || !text) return null;
    const k = keyOf(text, opts);
    if (!ready.has(k)) {
      const p = call({ type: 'synth', voice: spec(v), text, rate: opts.rate || 1 }).then(m => m.wav || null);
      p.catch(() => ready.delete(k));
      ready.set(k, p);
      // guarda só as últimas frases pedidas
      while (ready.size > 6) ready.delete(ready.keys().next().value);
    }
    return ready.get(k);
  }

  function speak(text, opts) {
    return new Promise(async (resolve, reject) => {
      const v = voiceOf(opts.voice);
      if (!v) { reject(new Error('voice-unavailable')); return; }
      if (!downloaded.has(v.id)) { reject(new Error('voz-nao-baixada')); return; }
      const my = gen;
      current = { resolve };
      let buf;
      try {
        buf = await prepare(text, opts);
      } catch (e) {
        current = null;
        reject(new Error('synthesis-failed'));
        return;
      }
      ready.delete(keyOf(text, opts));
      if (my !== gen) return;               // cancelado enquanto gerava (cancel já resolveu)
      if (!buf) { current = null; resolve('vazio'); return; }
      const url = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
      const done = how => {
        audio.onended = audio.onerror = null;
        URL.revokeObjectURL(url);
        if (current && current.resolve === resolve) current = null;
        if (how === 'erro') reject(new Error('audio-error')); else resolve(how);
      };
      audio.onended = () => done('fim');
      audio.onerror = () => done('erro');
      audio.src = url;
      audio.playbackRate = 1;
      try {
        await audio.play();
      } catch (e) {
        audio.onended = audio.onerror = null;
        URL.revokeObjectURL(url);
        current = null;
        reject(new Error(e && e.name === 'NotAllowedError' ? 'not-allowed' : 'audio-error'));
      }
    });
  }

  function cancel() {
    gen++;
    if (audio) {
      audio.onended = audio.onerror = null;
      audio.pause();
    }
    if (current) { current.resolve('cancelado'); current = null; }
  }

  function busy() {
    return !!current;
  }

  // Ao voltar para o app: se o sistema pausou o áudio no meio da frase, continua.
  function wake() {
    if (current && audio && audio.paused && audio.src && !audio.ended) audio.play().catch(() => {});
  }

  // Toca um silêncio curtíssimo dentro do gesto do usuário: libera o <audio> no iOS/Safari.
  let unlocked = false;
  function unlock() {
    if (!audio || unlocked || current) return;
    unlocked = true;
    // o iOS libera por elemento: tem que ser o mesmo <audio> que vai tocar as frases
    audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQAAAAA=';
    audio.play().catch(() => { unlocked = false; });
  }

  return {
    available, listVoices, speak, cancel, busy, wake, unlock, prepare, download,
    isDownloaded: id => downloaded.has(id),
    refresh,
    onVoicesChanged: fn => { listeners.push(fn); },
    audio,
  };
}
