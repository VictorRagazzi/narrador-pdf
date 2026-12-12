// ui/settings-panel.js
// Painel de configurações: abre pela engrenagem, fecha com X, Esc ou clique fora.
// Velocidade, idioma, voz, fórmulas e "Seguir leitura" continuam sendo tratados em app.js
// (pelos ids #rate, #lang, #voice, #math, #follow). Aqui ficam só os filtros e a depuração.

import { UI_LANGS, uiLangChoice, setUiLang } from './i18n.js';
import { hintSeen, markHintSeen, closeHints } from './hints.js';

const $ = s => document.querySelector(s);

// chaves liga/desliga dos filtros (id no HTML = 'opt-' + chave)
const FILTER_SWITCHES = ['skipHeaders', 'skipFigures', 'readCaptions', 'skipReferences', 'stripCitations'];

// app = { settings, applyFilterSettings, applyViewSettings }
export function initSettingsPanel(app) {
  const settings = app.settings;
  const dlg = $('#settings');
  const gear = $('#gear');

  // ---------- abrir e fechar ----------
  function openPanel() {
    if (dlg.open) return;
    closeHints();
    $('#setHint').hidden = hintSeen('settings');
    dlg.showModal();
    gear.setAttribute('aria-expanded', 'true');
  }
  function closePanel() {
    if (dlg.open) dlg.close();
  }
  gear.addEventListener('click', openPanel);
  $('#settingsClose').addEventListener('click', closePanel);
  // Esc já fecha o <dialog> sozinho; aqui só atualizamos o estado do botão
  dlg.addEventListener('close', () => gear.setAttribute('aria-expanded', 'false'));

  // Clique fora: o painel preenche todo o <dialog>, então um clique cujo alvo é o próprio
  // <dialog> só pode ter caído no fundo escurecido. Exigimos que o clique também tenha
  // começado ali, para não fechar quando alguém arrasta o slider e solta fora do painel.
  let downOnBackdrop = false;
  dlg.addEventListener('pointerdown', e => { downOnBackdrop = e.target === dlg; });
  dlg.addEventListener('click', e => {
    if (e.target === dlg && downOnBackdrop) closePanel();
    downOnBackdrop = false;
  });

  // Dica de primeira vez no painel: some ao tocar em "Entendi".
  $('#setHintOk').addEventListener('click', () => { markHintSeen('settings'); $('#setHint').hidden = true; });

  // ---------- idioma do app ----------
  // Cada idioma aparece com o nome nele mesmo, para quem não lê o idioma atual achar o seu.
  const uiSel = $('#uiLang');
  for (const [code, { name, html }] of Object.entries(UI_LANGS)) {
    const o = document.createElement('option');
    o.value = code;
    o.lang = html;
    o.textContent = name;
    uiSel.appendChild(o);
  }
  uiSel.value = UI_LANGS[uiLangChoice] ? uiLangChoice : '';
  uiSel.addEventListener('change', () => setUiLang(uiSel.value));

  // ---------- filtros: valores iniciais e mudanças ----------
  for (const key of FILTER_SWITCHES) {
    const el = $('#opt-' + key);
    el.checked = !!settings[key];
    el.addEventListener('change', () => {
      const changes = {};
      changes[key] = el.checked;
      app.applyFilterSettings(changes); // salva e reanalisa
    });
  }

  const titlesEl = $('#opt-titles');
  titlesEl.value = settings.titles;
  titlesEl.addEventListener('change', () => app.applyFilterSettings({ titles: titlesEl.value }));

  // ---------- depuração ----------
  const skippedEl = $('#opt-showSkipped');
  skippedEl.checked = !!settings.showSkipped;
  skippedEl.addEventListener('change', () => app.applyViewSettings({ showSkipped: skippedEl.checked }));

  return { open: openPanel, close: closePanel };
}
