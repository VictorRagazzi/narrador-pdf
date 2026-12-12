// ui/app.js
// Interface: abre o PDF, desenha as páginas, toca as frases e controla destaque/rolagem.
// Toda a análise do texto vem de pipeline.js. A voz vem de tts/neural.js (vozes do Narrador, Piper)
// ou de tts/webspeech.js (vozes do aparelho/navegador), conforme a voz escolhida.

import { createContext, analyzePage, resetAnalysis } from '../pipeline.js';
import { fixTextItems, mostlyUnreadable } from '../glyphfix.js';
import { DEFAULT_SETTINGS } from '../settings.js';
import { createWebSpeech } from '../tts/webspeech.js';
import { createNeural, isNeuralId, NEURAL_VOICES } from '../tts/neural.js';
import { initSettingsPanel } from './settings-panel.js';
import { initPwa } from './pwa.js';
import { t, applyI18n, uiLang } from './i18n.js';
import { showReaderHints } from './hints.js';

applyI18n();

const $ = s => document.querySelector(s);
const pdfjs = window.pdfjsLib;
const nowEl = $('#now');
const web = createWebSpeech();
const neural = createNeural();
// Fachada: cada frase vai para o motor da voz escolhida.
const tts = {
  available: web.available || neural.available,
  speak: (text, opts) => (isNeuralId(opts.voice) ? neural : web).speak(text, opts),
  cancel() { web.cancel(); neural.cancel(); },
  busy: () => web.busy() || neural.busy(),
  wake() { web.wake(); neural.wake(); },
  listVoices: () => [...neural.listVoices(), ...web.listVoices()],
  onVoicesChanged(fn) { web.onVoicesChanged(fn); neural.onVoicesChanged(fn); },
};

if (!pdfjs) {
  nowEl.textContent = t('pdfjsMissing');
} else {
  pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
}

// ---------- armazenamento local ----------
const store = {
  get(k) { try { return localStorage.getItem('narr_' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('narr_' + k, v); } catch (e) { /* sem armazenamento */ } },
};

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(store.get('settings') || '{}'); } catch (e) { saved = {}; }
  return Object.assign({}, DEFAULT_SETTINGS, saved);
}
const settings = loadSettings();
function saveSettings() { store.set('settings', JSON.stringify(settings)); }

// ---------- estado ----------
let doc = null;
let ctx = null;
let pages = [];       // [{el, c, hl, rendered, real, scale, w, h}] (w/h em pontos; scale = pageW / w)
let pageW = 0;        // largura em pixels de toda página na tela
let cur = { p: 0, s: 0 }; // página e índice da frase TOCÁVEL (sem as puladas)
let playing = false;
let token = 0;
let lastHl = -1;
let fileKey = null;
let bookLang = ['en', 'pt', 'es', 'it', 'fr', 'de'].includes(uiLang) ? uiLang : 'en'; // até abrir um livro: o idioma da interface
let speakingNow = false; // o laço está esperando a voz terminar uma frase
let voiceErrors = 0;     // erros da voz seguidos
let shown = null;        // frase destacada agora: {p, boxes, math}
let lastVoiceError = '';

// ---------- vozes ----------
function wantLang() { return settings.lang === 'auto' ? bookLang : settings.lang; }

function voiceScore(v, lg) {
  const l = v.lang.toLowerCase().replace('_', '-');
  let s = 0;
  if (lg !== 'all' && l.startsWith(lg)) s += 10;
  if (l === 'pt-br' || l === 'en-us') s += 2;
  if (/natural|neural|online|premium|enhanced|google/i.test(v.name)) s += 5;
  return s;
}

function loadVoices() {
  const vs = tts.listVoices();
  if (!vs.length) return;
  const lg = wantLang();
  const sel = $('#voice');
  const want = store.get('voice_' + lg);
  let list = lg === 'all' ? vs : vs.filter(v => v.lang.toLowerCase().startsWith(lg));
  const missing = !list.length;
  if (missing) list = vs;
  const mine = list.filter(v => v.neural);
  const system = list.filter(v => !v.neural).sort((a, b) => voiceScore(b, lg) - voiceScore(a, lg));
  sel.innerHTML = '';
  const group = (label, items, text) => {
    if (!items.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const v of items) {
      const o = document.createElement('option');
      o.value = v.name;
      o.textContent = text(v);
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group(t('narratorVoices'), mine, v => v.label + ' · ' + v.lang + (v.downloaded ? '' : t('downloadMb', v.mb)));
  group(t('deviceVoices'), system, v => v.name + ' · ' + v.lang);
  // Voz não baixada nunca fica escolhida sozinha: precisa do toque da pessoa (são ~60 MB).
  const usable = v => !v.neural || v.downloaded;
  const pick = (want && list.find(v => v.name === want && usable(v)))
    || mine.find(v => v.downloaded) || system[0] || mine[0];
  if (pick) sel.value = pick.name;
  settings.voice = sel.value;
  // Só avisa com um livro aberto: antes disso o idioma ainda é um palpite (o da interface).
  $('#tip').hidden = !missing || !doc;
  if (missing && !playing && doc) nowEl.textContent = t('noVoiceForLang');
}

// ---------- vozes do Narrador: download ----------
let downloading = null; // id da voz sendo baixada

// Nota embaixo da escolha de voz: só aparece durante o download de uma voz ou se der erro.
function updateVoiceNote(text) {
  const el = $('#voiceNote');
  if (el) el.textContent = text || '';
}

async function downloadVoice(id) {
  if (downloading) return false;
  const v = NEURAL_VOICES.find(x => x.id === id);
  downloading = id;
  const show = (loaded, total) => {
    const pct = total ? Math.floor(loaded / total * 100) : 0;
    updateVoiceNote(t('downloadingVoice', v.label, pct));
  };
  show(0, 1);
  try {
    await neural.download(id, show);
    downloading = null;
    settings.voice = id;
    store.set('voice_' + wantLang(), id);
    saveSettings();
    loadVoices();
    updateVoiceNote();
    restartSentence();
    return true;
  } catch (e) {
    downloading = null;
    $('#voice').value = settings.voice;
    updateVoiceNote(t('downloadVoiceErr'));
    return false;
  }
}

function detectLang(t) {
  const w = t.toLowerCase().match(/\p{L}+/gu) || [];
  const count = set => w.filter(x => set.has(x)).length;
  const en = count(new Set(['the', 'and', 'of', 'to', 'is', 'in', 'that', 'we', 'this', 'for', 'with', 'are', 'be', 'as', 'which', 'it']));
  const pt = count(new Set(['de', 'que', 'não', 'uma', 'os', 'as', 'para', 'com', 'é', 'do', 'da', 'em', 'por', 'se', 'são', 'dos']));
  const es = count(new Set(['el', 'los', 'las', 'que', 'del', 'por', 'una', 'con', 'es', 'para', 'se', 'como', 'y', 'su']));
  const it = count(new Set(['il', 'di', 'che', 'per', 'non', 'una', 'sono', 'della', 'gli', 'con', 'è', 'nel', 'alla', 'anche', 'delle', 'dei']));
  const fr = count(new Set(['le', 'les', 'des', 'et', 'est', 'une', 'du', 'dans', 'pour', 'qui', 'pas', 'sur', 'au', 'avec', 'ce', 'sont']));
  const de = count(new Set(['der', 'die', 'und', 'das', 'ist', 'nicht', 'ein', 'eine', 'zu', 'den', 'mit', 'von', 'sich', 'auf', 'für', 'dem']));
  const scores = { en, pt, es, it, fr, de }; // em empate fica o primeiro da lista
  return Object.keys(scores).reduce((a, b) => (scores[b] > scores[a] ? b : a));
}

// Idioma pedido à voz do navegador quando nenhuma voz foi escolhida, e a palavra dita no lugar de uma fórmula.
const SPEECH_LANG = { en: 'en-US', pt: 'pt-BR', es: 'es-ES', it: 'it-IT', fr: 'fr-FR', de: 'de-DE' };
const FORMULA_WORD = { en: 'formula', pt: 'fórmula', es: 'fórmula', it: 'formula', fr: 'formule', de: 'Formel' };

if (tts.available) {
  loadVoices();
  tts.onVoicesChanged(loadVoices);
} else {
  nowEl.textContent = t('noTts');
}

// ---------- controles de voz e leitura (ficam no painel de configurações) ----------
const rateEl = $('#rate');
rateEl.value = settings.rate;
const showRate = () => { $('#rateV').textContent = (+rateEl.value).toFixed(2) + '×'; };
showRate();
rateEl.addEventListener('input', () => { settings.rate = +rateEl.value; showRate(); saveSettings(); });
rateEl.addEventListener('change', restartSentence); // ao soltar o controle: a frase atual já sai na velocidade nova

$('#lang').value = settings.lang;
$('#lang').addEventListener('change', () => { settings.lang = $('#lang').value; saveSettings(); loadVoices(); restartSentence(); });
$('#voice').addEventListener('change', () => {
  const id = $('#voice').value;
  if (isNeuralId(id) && !neural.isDownloaded(id)) { downloadVoice(id); return; } // troca quando terminar
  settings.voice = id;
  store.set('voice_' + wantLang(), id);
  updateVoiceNote();
  restartSentence();
});

$('#math').value = settings.math;
$('#math').addEventListener('change', () => { settings.math = $('#math').value; saveSettings(); if (shown && shown.math) restartSentence(); });
$('#follow').checked = settings.follow;
$('#follow').addEventListener('change', () => { settings.follow = $('#follow').checked; saveSettings(); });

// Mudou a voz, a velocidade ou o idioma durante a leitura: fala a frase atual de novo, já com o valor novo.
function restartSentence() {
  if (playing) seek(cur.p, cur.s);
}

// Para a interface de configurações (frente C): aplica mudanças de filtros e reanalisa.
// A leitura continua de onde estava: depois de reanalisar, procura a frase que ocupa o mesmo lugar
// na página (os índices mudam quando um filtro inclui ou tira frases).
export async function applyFilterSettings(changes) {
  Object.assign(settings, changes);
  saveSettings();
  if (!ctx) return;
  if (playing) { token++; tts.cancel(); } // segura o laço de fala enquanto reanalisa
  const where = shown && shown.p === cur.p && shown.boxes.length ? shown.boxes[0] : null;
  resetAnalysis(ctx, settings);
  let s = 0;
  if (where) {
    const list = await playable(cur.p);
    s = nearestSentence(list, where);
  }
  seek(cur.p, s);
  refreshSkipped(); // repinta o cinza do modo depuração com a nova análise
}

// Índice da frase cuja primeira caixa fica mais perto do ponto (ordem de leitura: vertical pesa mais).
function nearestSentence(list, at) {
  let best = 0;
  let bd = Infinity;
  list.forEach((sn, k) => {
    const b = sn.boxes[0];
    if (!b) return;
    const d = Math.abs(b.y - at.y) * 3 + Math.abs(b.x - at.x);
    if (d < bd) { bd = d; best = k; }
  });
  return best;
}

// Configurações só de visualização (ex.: showSkipped): salva e repinta, sem reanalisar.
export function applyViewSettings(changes) {
  Object.assign(settings, changes);
  saveSettings();
  refreshSkipped();
}
window.narrador = { settings, applyFilterSettings, applyViewSettings };

// ---------- abrir PDF ----------
const io = new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting) renderPage(+e.target.dataset.i);
}, { rootMargin: '1200px 0px' });

async function openFile(f) {
  if (!f || !pdfjs) return;
  pause();
  nowEl.textContent = t('opening', f.name);
  let gaveUp = false; // a pessoa cancelou o pedido de senha
  try {
    const buf = await f.arrayBuffer();
    // Sem OffscreenCanvas o pdf.js entrega as imagens com os pixels (img.data) em vez de ImageBitmap:
    // extract.js precisa deles para achar figuras nas traduções (imagem de fundo com texto por cima).
    const task = pdfjs.getDocument({ data: buf, isOffscreenCanvasSupported: false });
    // PDF protegido: pede a senha (reason 2 = senha errada) até acertar ou cancelar.
    task.onPassword = async (give, reason) => {
      const pw = await askPassword(f.name, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
      if (pw === null) { gaveUp = true; task.destroy(); } else give(pw);
    };
    doc = await task.promise;
  } catch (e) {
    nowEl.textContent = gaveUp ? t('openCancelledPwd') : openErrorText(e);
    return;
  }
  ctx = createContext(pdfjs, doc, settings);
  ctx.settings = settings; // mesmo objeto: mudanças na interface valem para o pipeline

  $('#drop').style.display = 'none';
  $('#instBanner').hidden = true;
  document.body.classList.add('has-doc');
  const box = $('#pages');
  box.innerHTML = '';
  pages = [];
  lastHl = -1;
  shown = null;
  const W = Math.min(box.clientWidth - (innerWidth > 900 ? 80 : 0), 920);
  pageW = W;
  const { ratio, known } = await estimateRatio();
  for (let i = 0; i < doc.numPages; i++) {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.i = i;
    el.style.width = W + 'px';
    el.style.height = (W * ratio) + 'px'; // estimativa, corrigida quando o tamanho real é conhecido
    const c = document.createElement('canvas');
    const hl = document.createElement('div');
    hl.className = 'hls';
    const pn = document.createElement('span');
    pn.className = 'pn';
    pn.textContent = i + 1;
    el.append(c, hl, pn);
    box.appendChild(el);
    el.addEventListener('click', ev => clickPage(i, ev));
    pages.push({ el, c, hl, rendered: false, real: false, scale: 1, w: 0, h: 0 });
    io.observe(el);
  }
  for (const [k, v] of known) setPageSize(pages[k], v.width, v.height); // já medidas na estimativa
  $('#total').textContent = doc.numPages;
  $('#pg').max = doc.numPages;
  $('#pg').value = 1;
  for (const id of ['#play', '#prev', '#next', '#pg']) $(id).disabled = false;
  cur = { p: 0, s: 0 };
  fileKey = 'pos_' + f.name + '_' + doc.numPages;
  document.title = f.name.replace(/\.pdf$/i, '') + ' · ' + t('appShort');
  setMediaTitle(f.name.replace(/\.pdf$/i, ''));

  // idioma do livro pelas primeiras páginas (e se o texto é legível: fontes sem tabela de letras)
  let unreadable = false;
  try {
    let sample = '';
    const glyphs = { total: 0, fixed: 0, bad: 0 };
    for (let i = 1; i <= Math.min(doc.numPages, 12) && sample.length < 6000; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      const st = fixTextItems(tc.items);
      for (const k in glyphs) glyphs[k] += st[k];
      sample += ' ' + tc.items.map(it => it.str || '').join(' ');
    }
    unreadable = mostlyUnreadable(glyphs);
    bookLang = detectLang(sample);
    loadVoices();
  } catch (e) { /* mantém o idioma anterior */ }

  const saved = (store.get(fileKey) || '').split(',').map(Number);
  if (saved.length === 2 && (saved[0] > 0 || saved[1] > 0)) {
    const p = Math.min(saved[0], doc.numPages - 1);
    pages[p].el.scrollIntoView();
    await seek(p, saved[1] || 0);
    nowEl.prepend(t('resuming', p + 1));
  } else {
    nowEl.textContent = t('openedReady', f.name, doc.numPages);
  }
  if (unreadable) nowEl.textContent = t('garbledText');
  showReaderHints();
}

function openErrorText(e) {
  const n = e && e.name;
  if (n === 'NotReadableError' || n === 'NotFoundError') return t('errNotReadable');
  if (n === 'InvalidPDFException') return t('errInvalidPdf');
  if (n === 'MissingPDFException') return t('errMissingPdf');
  if (n === 'PasswordException') return t('errPassword');
  return t('errUnknownOpen', e && e.message);
}

// Pede a senha num <dialog>; devolve a senha ou null se a pessoa cancelar.
function askPassword(name, wrong) {
  const dlg = $('#pwd');
  const input = $('#pwdInput');
  $('#pwdMsg').textContent = wrong ? t('pwdWrong') : t('pwdPrompt', name);
  $('#pwdMsg').classList.toggle('err', wrong);
  input.value = '';
  return new Promise(resolve => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok' ? input.value : null), { once: true });
    dlg.returnValue = '';
    dlg.showModal();
    input.focus();
  });
}

// Proporção altura/largura típica do livro (mediana das páginas 1, do meio e 2),
// usada só para reservar espaço antes de conhecer o tamanho de cada página.
async function estimateRatio() {
  const idx = [...new Set([0, Math.floor(doc.numPages / 2), 1].filter(k => k < doc.numPages))];
  const known = new Map();
  for (const k of idx) known.set(k, (await doc.getPage(k + 1)).getViewport({ scale: 1 }));
  const r = [...known.values()].map(v => v.height / v.width).sort((a, b) => a - b);
  return { ratio: r[Math.floor(r.length / 2)], known };
}

// Registra o tamanho real (em pontos) da página e ajusta a div e a escala dela.
function setPageSize(P, w, h) {
  P.w = w;
  P.h = h;
  P.scale = pageW / w;
  P.real = true;
  P.el.style.width = pageW + 'px';
  P.el.style.height = (h * P.scale) + 'px';
}

// Garante que a página i tem tamanho real (cada página pode ter tamanho diferente).
async function ensureSize(i) {
  const P = pages[i];
  if (!P || P.real) return P;
  const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
  if (!P.real) setPageSize(P, v.width, v.height);
  return P;
}

async function renderPage(i) {
  const P = pages[i];
  if (!P || P.rendered) return;
  P.rendered = true;
  const page = await doc.getPage(i + 1);
  const v1 = page.getViewport({ scale: 1 });
  setPageSize(P, v1.width, v1.height);
  const vp = page.getViewport({ scale: P.scale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  P.c.width = Math.floor(vp.width * dpr);
  P.c.height = Math.floor(vp.height * dpr);
  await page.render({ canvasContext: P.c.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
  if (settings.showSkipped) paintSkipped(i);
}

// frases que serão faladas na página i
async function playable(i) {
  const res = await analyzePage(ctx, i);
  return res.sentences.filter(s => !s.skipped);
}

// ---------- modo depuração: pinta o que foi pulado ----------
async function paintSkipped(i) {
  const P = await ensureSize(i);
  if (!P || !ctx) return;
  const res = await analyzePage(ctx, i);
  P.el.querySelectorAll('.skipbox').forEach(n => n.remove());
  if (!settings.showSkipped) return;
  for (const s of res.sentences) {
    if (!s.skipped) continue;
    for (const b of s.boxes) {
      const d = document.createElement('div');
      d.className = 'skipbox';
      d.title = t('skippedTitle', s.reason || s.role);
      d.style.left = (b.x * P.scale - 1) + 'px';
      d.style.top = (b.y * P.scale - 1) + 'px';
      d.style.width = (b.w * P.scale + 2) + 'px';
      d.style.height = (b.h * P.scale + 1) + 'px';
      P.el.appendChild(d);
    }
  }
}
export function refreshSkipped() { for (let i = 0; i < pages.length; i++) if (pages[i].rendered) paintSkipped(i); }
window.narrador.refreshSkipped = refreshSkipped;

// ---------- destaque e rolagem ----------
async function show(S) {
  const p = cur.p;
  const P = await ensureSize(p); // o destaque só é desenhado com o tamanho real da página
  if (p !== cur.p) return;       // o usuário já foi para outra frase
  if (lastHl >= 0 && pages[lastHl]) pages[lastHl].hl.innerHTML = '';
  shown = { p, boxes: S.boxes, math: S.math };
  lastHl = p;
  for (const r of S.boxes) {
    const d = document.createElement('div');
    d.style.left = (r.x * P.scale - 2) + 'px';
    d.style.top = (r.y * P.scale - 2) + 'px';
    d.style.width = (r.w * P.scale + 4) + 'px';
    d.style.height = (r.h * P.scale + 2) + 'px';
    P.hl.appendChild(d);
  }
  nowEl.innerHTML = '';
  const b = document.createElement('b');
  const tag = S.role === 'titulo' ? t('tagTitle') : S.role === 'legenda' ? t('tagCaption') : S.math ? t('tagFormula') : '';
  b.textContent = t('pagePrefix', cur.p + 1, tag);
  nowEl.append(b, document.createTextNode(S.text));
  $('#pg').value = cur.p + 1;
  if (fileKey) store.set(fileKey, cur.p + ',' + cur.s);
  renderPage(cur.p);
  if (settings.follow) {
    const top = S.boxes.length ? Math.min(...S.boxes.map(r => r.y)) * P.scale : 0;
    const y = window.scrollY + P.el.getBoundingClientRect().top + top - innerHeight * 0.38;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  }
}

// ---------- fala ----------
const wait = ms => new Promise(r => setTimeout(r, ms));

async function speakLoop() {
  const my = ++token;
  while (playing && my === token) {
    // acha a próxima frase tocável (pula páginas sem texto)
    let skipped = 0;
    let list = null;
    while (cur.p < pages.length) {
      list = await playable(cur.p);
      if (my !== token) return;
      if (cur.s < list.length) break;
      cur.p++;
      cur.s = 0;
      skipped++;
    }
    if (cur.p >= pages.length) {
      pause();
      nowEl.textContent = voiceErrors ? voiceErrorText(lastVoiceError)
        : skipped > 3 ? t('noMoreText')
        : t('endOfDoc');
      cur = { p: pages.length - 1, s: 0 };
      return;
    }

    const S = list[cur.s];
    await show(S);
    if (my !== token) return;
    if (S.pauseBefore) { await wait(S.pauseBefore); if (my !== token) return; }

    let { txt, after } = spoken(S);
    if (txt) {
      speakingNow = true;
      const opts = voiceOpts();
      // voz do Narrador: começa a gerar a próxima frase enquanto esta toca (sem silêncio entre frases)
      if (isNeuralId(opts.voice)) prefetch(list, cur.p, cur.s + 1, opts, my);
      try {
        await tts.speak(txt, opts);
        voiceErrors = 0;
      } catch (e) {
        // Um erro isolado: segue para a próxima frase. Vários seguidos: a voz não está funcionando.
        after = 200;
        lastVoiceError = e.message;
        if (my === token && ++voiceErrors >= 3) {
          pause();
          nowEl.textContent = voiceErrorText(e.message);
          return;
        }
      } finally {
        speakingNow = false;
      }
    }
    if (my !== token) return;
    await wait(after + (S.pauseAfter || 0));
    if (my !== token) return;
    cur.s++;
  }
}

// O que a voz fala numa frase e a pausa depois dela (fórmulas dependem da configuração).
function spoken(S) {
  if (S.math) {
    if (settings.math === 'skip') return { txt: '', after: 700 };
    if (settings.math === 'announce') return { txt: FORMULA_WORD[wantLang()] || FORMULA_WORD.en, after: 1500 };
  }
  return { txt: S.speech, after: 60 };
}

function voiceOpts() {
  return { voice: settings.voice, rate: settings.rate, lang: SPEECH_LANG[wantLang()] || SPEECH_LANG[bookLang] || 'en-US' };
}

// Pede ao motor neural a próxima frase falada (na mesma página ou no começo da seguinte).
async function prefetch(list, p, s, opts, my) {
  let L = list;
  if (s >= L.length) {
    if (p + 1 >= pages.length) return;
    L = await playable(p + 1);
    s = 0;
  }
  for (; s < L.length && my === token; s++) {
    const { txt } = spoken(L[s]);
    if (txt) { neural.prepare(txt, opts); return; }
  }
}

// Ícones de linha (traço 1.5) trocados no botão principal; o texto fica num <span> para o celular poder ocultar.
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/></svg>';
function setPlayBtn() {
  const b = $('#play');
  const label = playing ? t('pause') : t('play');
  b.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
  b.setAttribute('aria-label', label); // sem texto visível: o rótulo fica para leitores de tela
  b.title = label + ' (' + t('spaceKey') + ')';
}
setPlayBtn();

function voiceErrorText(code) {
  if (code === 'voz-nao-baixada') return t('errVoiceNotDownloaded');
  if (code === 'not-allowed') return t('errVoiceNotAllowed');
  if (code === 'network') return t('errVoiceNetwork');
  if (code === 'voice-unavailable' || code === 'language-unavailable') return t('errVoiceUnavailable');
  return t('errVoiceGeneric', code);
}

function play() {
  if (!doc || !tts.available) return;
  neural.unlock(); // dentro do toque: libera o áudio no iOS
  playing = true;
  voiceErrors = 0;
  setPlayBtn();
  tts.cancel();
  keepScreenOn(true);
  setMediaState();
  speakLoop();
}

function pause() {
  playing = false;
  token++;
  tts.cancel();
  setPlayBtn();
  keepScreenOn(false);
  setMediaState();
}

// ---------- celular: tela acesa, controles de mídia, retomar ao voltar ----------
// A voz do navegador para quando a tela apaga ou o app sai da frente (Android e iOS).
// Enquanto toca, pedimos para a tela ficar acesa; se mesmo assim a fala travar, retomamos a frase.
let wakeLock = null;
async function keepScreenOn(on) {
  if (!('wakeLock' in navigator)) return;
  try {
    if (on && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      if (!playing) keepScreenOn(false); // pausou enquanto o pedido estava pendente
    } else if (!on && wakeLock) {
      const w = wakeLock;
      wakeLock = null;
      await w.release();
    }
  } catch (e) { /* recusado (bateria fraca, sem permissão): segue sem */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !playing) return;
  keepScreenOn(true); // o sistema solta o pedido quando a página some
  if (tts.wake) tts.wake();
  // Se a frase foi morta em segundo plano, a promessa da fala nunca termina: recomeça a frase atual.
  setTimeout(() => {
    if (playing && speakingNow && tts.busy && !tts.busy()) seek(cur.p, cur.s);
  }, 400);
});

const media = 'mediaSession' in navigator ? navigator.mediaSession : null;
function setMediaTitle(title) {
  if (!media || !window.MediaMetadata) return;
  try {
    media.metadata = new MediaMetadata({
      title, artist: t('appName'),
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
    });
  } catch (e) { /* navegador sem suporte completo */ }
}
function setMediaState() {
  if (media) media.playbackState = playing ? 'playing' : doc ? 'paused' : 'none';
}
if (media) {
  const on = (action, fn) => { try { media.setActionHandler(action, fn); } catch (e) { /* ação não suportada */ } };
  on('play', () => play());
  on('pause', () => pause());
  on('stop', () => pause());
  on('previoustrack', () => step(-1));
  on('nexttrack', () => step(1));
}

async function seek(p, s) {
  const was = playing;
  tts.cancel();
  token++;
  cur = { p, s };
  if (was) { playing = true; speakLoop(); }
  else {
    const list = await playable(p);
    if (list[s]) await show(list[s]);
  }
}

async function step(d) {
  if (!doc) return;
  let { p, s } = cur;
  s += d;
  if (s < 0) {
    while (p > 0) {
      p--;
      const L = await playable(p);
      if (L.length) { s = L.length - 1; break; }
    }
    if (s < 0) s = 0;
  } else {
    const L = await playable(p);
    if (s >= L.length && p < pages.length - 1) { p++; s = 0; }
  }
  seek(p, s);
}

async function clickPage(i, ev) {
  const P = await ensureSize(i);
  const r = P.el.getBoundingClientRect();
  const x = (ev.clientX - r.left) / P.scale;
  const y = (ev.clientY - r.top) / P.scale;
  const list = await playable(i);
  if (!list.length) return;
  let best = 0;
  let bd = Infinity;
  list.forEach((sn, k) => {
    for (const b of sn.boxes) {
      const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - b.x - b.w : 0;
      const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - b.y - b.h : 0;
      const dist = dy * 3 + dx;
      if (dist < bd) { bd = dist; best = k; }
    }
  });
  seek(i, best);
}

// ---------- eventos ----------
$('#file').addEventListener('change', e => openFile(e.target.files[0]));
// Limpa o campo ANTES de abrir o seletor (senão escolher o mesmo arquivo de novo não dispara 'change').
// Não limpar depois da escolha: no Android o arquivo é uma referência do sistema e limpar o campo antes
// de ler pode invalidá-la.
$('#file').addEventListener('click', e => { e.target.value = ''; });
// O botão "Escolher arquivo" é um <label for="file"> e abre o seletor sozinho (funciona em qualquer navegador);
// o resto da área chama o seletor por código.
$('#drop').addEventListener('click', e => { if (!e.target.closest('label')) $('#file').click(); });
$('#play').addEventListener('click', () => (playing ? pause() : play()));
$('#prev').addEventListener('click', () => step(-1));
$('#next').addEventListener('click', () => step(1));
$('#pg').addEventListener('change', () => {
  const n = Math.min(Math.max(1, +$('#pg').value || 1), pages.length);
  seek(n - 1, 0);
  if (!settings.follow) pages[n - 1].el.scrollIntoView({ behavior: 'smooth' });
});
addEventListener('dragover', e => { e.preventDefault(); $('#drop').classList.add('over'); });
addEventListener('dragleave', () => $('#drop').classList.remove('over'));
addEventListener('drop', e => {
  e.preventDefault();
  $('#drop').classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f) openFile(f);
});
addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.target.closest && e.target.closest('dialog[open]')) return; // dentro do painel, as teclas são do painel
  if (e.target.closest && e.target.closest('.coach')) return; // balão de dica: espaço e Enter são dos botões dele
  if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
});
addEventListener('beforeunload', () => tts.cancel());

// ---------- painel de configurações ----------
initSettingsPanel({ settings, applyFilterSettings, applyViewSettings });

// ---------- PWA: instalar, funcionar offline, abrir PDF pelo sistema ----------
initPwa({ openFile });
