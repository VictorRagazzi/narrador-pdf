// ui/pwa.js
// Instalação como app, atualização do service worker e abertura de PDF pelo sistema (launchQueue).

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

// ---------- botão Instalar ----------
function initInstallButton() {
  const btn = $('#install');
  if (!btn) return;
  let deferred = null;
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    const ev = deferred;
    deferred = null;
    btn.hidden = true;
    ev.prompt();
    await ev.userChoice.catch(() => {});
  });
  addEventListener('appinstalled', () => { deferred = null; btn.hidden = true; });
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
