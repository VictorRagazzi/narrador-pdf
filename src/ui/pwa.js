// ui/pwa.js
// Instalação como app, atualização do service worker e abertura de PDF pelo sistema (launchQueue).

import { t } from './i18n.js';

const $ = s => document.querySelector(s);

export function initPwa({ openFile }) {
  registerServiceWorker();
  initInstallButton();
  initLaunchQueue(openFile);
}

// ---------- service worker ----------
function registerServiceWorker() {
  // Só em contexto seguro (https ou localhost); em file:// ou http comum não há service worker.
  if (!('serviceWorker' in navigator) || !isSecureContext) return;
  const hadController = !!navigator.serviceWorker.controller;

  navigator.serviceWorker.register('sw.js').then(reg => {
    // Versão nova já esperando (ex.: a aba ficou aberta durante a publicação).
    if (reg.waiting && hadController) showUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      if (!sw) return;
      sw.addEventListener('statechange', () => {
        // "installed" com controlador = há uma versão antiga em uso e esta ficou esperando.
        if (sw.state === 'installed' && navigator.serviceWorker.controller) showUpdate(sw);
      });
    });
    // Procura versão nova ao voltar para a aba, no máximo uma vez por hora.
    let last = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - last > 3600e3) {
        last = Date.now();
        reg.update().catch(() => {});
      }
    });
  }).catch(() => { /* sem service worker: o app continua funcionando online */ });

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return; // primeira instalação não recarrega
    reloading = true;
    location.reload();
  });
}

function showUpdate(worker) {
  const box = $('#update');
  if (!box) return;
  box.hidden = false;
  $('#updateBtn').onclick = () => worker.postMessage({ type: 'SKIP_WAITING' });
}

// ---------- botão Instalar e aviso "use como app" ----------
// O app abre pelo navegador, e testers perguntaram se era "app de verdade". Na tela inicial aparece um
// aviso explicando que dá para instalar: com o botão "Instalar agora" onde o navegador oferece
// (Chrome/Edge/Android), ou com o passo a passo do menu onde não oferece (Safari no iPhone/iPad).
function isStandalone() {
  return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches
    || navigator.standalone === true || document.referrer.startsWith('android-app://'); // app da Play Store (TWA)
}

function installHow() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return t('installHowIos');
  if (/Android/.test(ua)) return t('installHowOther');
  if (/Firefox\//.test(ua) || (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua))) return ''; // sem instalação no computador
  return t('installHowOther');
}

function initInstallButton() {
  const btn = $('#install');
  const banner = $('#instBanner');
  const now = $('#instNow');
  let deferred = null;
  let dismissed = false;
  try { dismissed = localStorage.getItem('narr_installBanner') === 'off'; } catch (e) { /* sem armazenamento */ }

  const showBanner = () => {
    if (!banner || dismissed || isStandalone() || document.body.classList.contains('has-doc')) return;
    $('#instHow').textContent = deferred ? '' : installHow();
    now.hidden = !deferred;
    banner.hidden = false;
  };
  const hideAll = () => { deferred = null; if (btn) btn.hidden = true; if (banner) banner.hidden = true; };

  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    if (btn) btn.hidden = false;
    showBanner();
  });
  async function install() {
    if (!deferred) return;
    const ev = deferred;
    hideAll();
    ev.prompt();
    await ev.userChoice.catch(() => {});
  }
  if (btn) btn.addEventListener('click', install);
  if (now) now.addEventListener('click', install);
  if (banner) {
    $('#instClose').addEventListener('click', () => {
      dismissed = true;
      banner.hidden = true;
      try { localStorage.setItem('narr_installBanner', 'off'); } catch (e) { /* sem armazenamento */ }
    });
  }
  addEventListener('appinstalled', hideAll);
  showBanner();
}

// ---------- abrir PDF pelo sistema (app instalado, Chrome/Edge desktop) ----------
function initLaunchQueue(openFile) {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async params => {
    const handle = params.files && params.files[0];
    if (!handle) return;
    try { openFile(await handle.getFile()); } catch (e) { /* arquivo inacessível: ignora */ }
  });
}
