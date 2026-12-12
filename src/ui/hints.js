// ui/hints.js
// Dicas curtas na primeira vez que a pessoa chega a uma tela: um balão apontando para o controle,
// com "Próxima" e "Pular dicas". Cada sequência aparece uma vez só (localStorage 'narr_hint_<id>').
// Acrescente ?hints=1 na URL para ver de novo.

import { t } from './i18n.js';

const KEY = id => 'narr_hint_' + id;
const force = typeof location !== 'undefined' && new URLSearchParams(location.search).has('hints');

export function hintSeen(id) {
  if (force) return false;
  try { return localStorage.getItem(KEY(id)) === '1'; } catch (e) { return true; } // sem armazenamento: não insiste
}
export function markHintSeen(id) {
  try { localStorage.setItem(KEY(id), '1'); } catch (e) { /* sem armazenamento */ }
}

let active = null; // sequência aberta agora: { close }

// steps = [{ target: seletor CSS, text: chave de tradução }]
export function runHints(id, steps) {
  if (active || hintSeen(id)) return;
  steps = steps.filter(s => document.querySelector(s.target));
  if (!steps.length) return;

  const box = document.createElement('div');
  box.className = 'coach';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-live', 'polite');
  const text = document.createElement('p');
  const foot = document.createElement('div');
  foot.className = 'cfoot';
  const stepEl = document.createElement('span');
  stepEl.className = 'cstep';
  const skip = document.createElement('button');
  skip.type = 'button';
  skip.className = 'cskip';
  skip.textContent = t('skipHints');
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'cnext';
  foot.append(stepEl, skip, next);
  box.append(text, foot);
  document.body.appendChild(box);
  box.setAttribute('aria-label', t('appName'));

  let i = 0;
  let ringed = null;

  function place() {
    const el = document.querySelector(steps[i].target);
    if (!el) return;
    // A área visível do alvo (uma página do PDF pode ser bem maior que a tela).
    const r = el.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight;
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh);
    const bw = box.offsetWidth, bh = box.offsetHeight, gap = 12;
    const cx = Math.min(Math.max((r.left + r.right) / 2, 0), vw);
    const left = Math.min(Math.max(cx - bw / 2, 16), vw - bw - 16);
    let y, cls = '';
    if (vh - bottom >= bh + gap + 8) { y = bottom + gap; cls = 'below'; }
    else if (top >= bh + gap + 8) { y = top - bh - gap; cls = 'above'; }
    else { y = Math.max(top, 0) + 24; } // o alvo ocupa a tela toda: o balão fica por cima, sem seta
    box.classList.toggle('below', cls === 'below');
    box.classList.toggle('above', cls === 'above');
    box.style.left = left + 'px';
    box.style.top = y + 'px';
    box.style.setProperty('--ax', Math.min(Math.max(cx - left, 20), bw - 20) + 'px');
  }

  function show() {
    const s = steps[i];
    if (ringed) ringed.classList.remove('coach-ring');
    ringed = document.querySelector(s.target);
    if (ringed && ringed.tagName === 'BUTTON') ringed.classList.add('coach-ring');
    text.textContent = t(s.text);
    stepEl.textContent = steps.length > 1 ? t('hintStep', i + 1, steps.length) : '';
    const last = i === steps.length - 1;
    next.textContent = last ? t('gotIt') : t('nextHint');
    skip.hidden = last;
    place();
    next.focus({ preventScroll: true });
  }

  function close() {
    markHintSeen(id);
    if (ringed) ringed.classList.remove('coach-ring');
    box.remove();
    removeEventListener('resize', place);
    removeEventListener('scroll', place, true);
    removeEventListener('keydown', onKey, true);
    active = null;
  }
  function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }

  next.addEventListener('click', () => { if (++i >= steps.length) close(); else show(); });
  skip.addEventListener('click', close);
  addEventListener('resize', place);
  addEventListener('scroll', place, true);
  addEventListener('keydown', onKey, true);
  active = { close };
  show();
}

export function closeHints() { if (active) active.close(); }

// Tela de leitura: logo depois de abrir o primeiro PDF.
export function showReaderHints() {
  setTimeout(() => {
    if (document.querySelector('dialog[open]')) return;
    runHints('reader', [
      { target: '#pages .page', text: 'hintPage' },
      { target: '#play', text: 'hintPlay' },
      { target: '#gear', text: 'hintGear' },
    ]);
  }, 500);
}
