// ui/i18n.js
// Idioma da interface. Ordem de escolha:
//   1. ?ui=it na URL (para testes)
//   2. a escolha da pessoa em Configurações → Idioma do app (localStorage 'narr_uiLang')
//   3. o primeiro idioma do navegador/aparelho que tivermos (navigator.languages)
//   4. inglês
// Para acrescentar um idioma: crie src/ui/locales/xx.js (copie en.js) e ponha a entrada em UI_LANGS.
// Chave que faltar num idioma cai no inglês.

import en from './locales/en.js';
import pt from './locales/pt.js';
import es from './locales/es.js';
import it from './locales/it.js';
import fr from './locales/fr.js';
import de from './locales/de.js';
import zh from './locales/zh.js';

// code -> { dict, html: valor de <html lang>, name: nome do idioma nele mesmo }
export const UI_LANGS = {
  pt: { dict: pt, html: 'pt-BR', name: 'Português' },
  en: { dict: en, html: 'en', name: 'English' },
  es: { dict: es, html: 'es', name: 'Español' },
  it: { dict: it, html: 'it', name: 'Italiano' },
  fr: { dict: fr, html: 'fr', name: 'Français' },
  de: { dict: de, html: 'de', name: 'Deutsch' },
  zh: { dict: zh, html: 'zh-CN', name: '简体中文' },
};

const STORE_KEY = 'narr_uiLang';

function supported(tag) {
  const base = String(tag || '').toLowerCase().split(/[-_]/)[0];
  return UI_LANGS[base] ? base : null;
}

function savedChoice() {
  try { return localStorage.getItem(STORE_KEY) || ''; } catch (e) { return ''; }
}

export function detectUiLang({ param, saved, languages } = {}) {
  if (supported(param)) return supported(param);
  if (supported(saved)) return supported(saved);
  for (const l of languages || []) if (supported(l)) return supported(l);
  return 'en';
}

const hasWindow = typeof location !== 'undefined';
export const uiLangChoice = hasWindow ? savedChoice() : ''; // '' = automático
export const uiLang = detectUiLang({
  param: hasWindow ? new URLSearchParams(location.search).get('ui') : null,
  saved: uiLangChoice,
  languages: typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) : [],
});

const DICT = UI_LANGS[uiLang].dict;

export function t(key, ...args) {
  const val = DICT[key] ?? en[key] ?? key;
  return typeof val === 'function' ? val(...args) : val;
}

// Troca o idioma ('' volta ao automático). A página recarrega para tudo sair no idioma novo.
export function setUiLang(code) {
  try {
    if (code) localStorage.setItem(STORE_KEY, code); else localStorage.removeItem(STORE_KEY);
  } catch (e) { /* sem armazenamento: vale só até recarregar */ }
  const url = new URL(location.href);
  url.searchParams.delete('ui');
  location.replace(url.href);
}

export function applyI18n() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = UI_LANGS[uiLang].html;
  document.title = t('appName');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
}
