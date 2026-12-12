// sw.js
// Service worker: guarda o app inteiro para funcionar offline.
// A lista e a versão abaixo são geradas por scripts/build-sw.mjs (npm run build-sw); não edite à mão.
// Estratégia: cache primeiro. Toda a lista é baixada de uma vez ao instalar uma versão nova, então
// os arquivos nunca se misturam entre versões; a atualização chega quando o navegador vê um sw.js
// diferente (a versão muda com o conteúdo) e a interface oferece recarregar.
// O PDF do usuário vem de arquivo local e não passa por aqui, com uma exceção: o PDF enviado pelo menu
// Compartilhar do Android (share_target do manifest) chega como POST em ./compartilhar. Ele fica só
// no aparelho: guardamos num cache local até a página ler e apagar. Fora isso, só GET da mesma origem.

// @build-begin
const VERSION = '56a2aadb36';
const PRECACHE = [
  './',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon-maskable.svg',
  'icons/icon.svg',
  'index.html',
  'manifest.webmanifest',
  'privacidade.html',
  'src/extract.js',
  'src/filters/citations.js',
  'src/filters/figures.js',
  'src/filters/headers.js',
  'src/filters/references.js',
  'src/filters/titles.js',
  'src/glyphfix.js',
  'src/layout.js',
  'src/pipeline.js',
  'src/segment.js',
  'src/settings.js',
  'src/tts/neural-worker.js',
  'src/tts/neural.js',
  'src/tts/webspeech.js',
  'src/ui/app.js',
  'src/ui/hints.js',
  'src/ui/i18n.js',
  'src/ui/locales/de.js',
  'src/ui/locales/en.js',
  'src/ui/locales/es.js',
  'src/ui/locales/fr.js',
  'src/ui/locales/it.js',
  'src/ui/locales/pt.js',
  'src/ui/locales/zh.js',
  'src/ui/pwa.js',
  'src/ui/settings-panel.js',
  'vendor/fonts/OFL-Inter.txt',
  'vendor/fonts/OFL-Literata.txt',
  'vendor/fonts/inter-400-latin.woff2',
  'vendor/fonts/literata-600-latin.woff2',
  'vendor/pdfjs/LICENSE',
  'vendor/pdfjs/pdf.min.js',
  'vendor/pdfjs/pdf.worker.min.js',
];
// @build-end

const CACHE = 'narrador-' + VERSION;
// Motor da voz do Narrador (vendor/onnxruntime, vendor/piper) e modelos de voz: cache próprio, que sobrevive
// às atualizações do app (são grandes e não mudam). Se esses arquivos mudarem, troque o nome (v2).
const VOICE_CACHE = 'narrador-vozes-v1';
const ON_DEMAND = /\/vendor\/(onnxruntime|piper)\//;

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('narrador-') && key !== CACHE && key !== VOICE_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// A interface pede a troca quando a pessoa clica em "Recarregar".
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// PDF compartilhado pelo sistema: guarda e manda a página abrir (ui/pwa.js lê de SHARE_CACHE).
const SHARE_CACHE = 'compartilhado';
const SHARE_PATH = new URL('compartilhar', self.registration.scope).pathname;

async function receiveShare(event) {
  const home = new URL('./', self.registration.scope);
  try {
    const form = await event.request.formData();
    const file = form.getAll('pdf').find(f => f && typeof f !== 'string');
    if (file) {
      const cache = await caches.open(SHARE_CACHE);
      await cache.put('pdf', new Response(file, {
        headers: { 'Content-Type': 'application/pdf', 'X-Nome': encodeURIComponent(file.name || 'documento.pdf') },
      }));
      home.searchParams.set('compartilhado', '1');
    }
  } catch (e) { /* sem arquivo legível: só abre o app */ }
  return Response.redirect(home.href, 303);
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === 'POST' && url.pathname === SHARE_PATH) {
    event.respondWith(receiveShare(event));
    return;
  }
  if (req.method !== 'GET') return;
  if (ON_DEMAND.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(VOICE_CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  })());
});
