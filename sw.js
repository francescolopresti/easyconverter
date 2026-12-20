// Service worker: rende EasyConverter utilizzabile offline.
const CACHE = 'easyconverter-v1';
const LIB_CACHE = 'easyconverter-libs-v1';
const SHELL = [
  './', 'index.html', 'css/style.css', 'js/app.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const CDN = 'https://cdn.jsdelivr.net/npm/';
const LIBS = [
  'pdfjs-dist@3.11.174/build/pdf.min.js', 'pdfjs-dist@3.11.174/build/pdf.worker.min.js',
  'jspdf@2.5.1/dist/jspdf.umd.min.js', 'mammoth@1.13.1/mammoth.browser.min.js',
  'html2canvas@1.4.1/dist/html2canvas.min.js', 'jszip@3.10.2/dist/jszip.min.js',
  'docx@9.18.0/dist/index.iife.min.js', 'imagetracerjs@1.2.6/imagetracer_v1.2.6.min.js',
].map(p => CDN + p);
self.addEventListener('install', e => {
  e.waitUntil(Promise.all([
    caches.open(CACHE).then(c => c.addAll(SHELL)),
    // le librerie si scaricano in background: se una fallisce l'installazione non si blocca
    caches.open(LIB_CACHE).then(c => Promise.allSettled(LIBS.map(u => c.add(u)))),
  ]).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== LIB_CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // librerie CDN con versione fissa: cache prima, rete se mancano
  if (url.href.startsWith(CDN)) {
    e.respondWith(caches.open(LIB_CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) c.put(e.request, r.clone());
      return r;
    }))));
    return;
  }
  if (url.origin !== location.origin) return;
  // app shell: rete prima (per avere aggiornamenti), cache se offline
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
