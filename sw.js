// Bump VERSION when you deploy; old caches are then deleted on activate.
const VERSION     = 'curio-v8';
const SHELL_CACHE = VERSION + '-shell';
const IMG_CACHE   = 'curio-images';
const MAX_IMAGES  = 200;

const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.json',
  'favicon.ico', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL_CACHE && k !== IMG_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimImages() {
  const cache = await caches.open(IMG_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_IMAGES; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // API: always network (the app handles failures itself).
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  // Page navigations: network first, so new deploys show up; cache when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => { const copy = res.clone(); caches.open(SHELL_CACHE).then(c => c.put('index.html', copy)); return res; })
        .catch(() => caches.match('index.html')),
    );
    return;
  }

  // Article images: cache first, keep the most recent 200 for offline reading.
  if (req.destination === 'image' && url.origin !== location.origin) {
    event.respondWith(
      caches.open(IMG_CACHE).then(async cache => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') { cache.put(req, res.clone()).then(trimImages); }
        return res;
      }).catch(() => fetch(req)),
    );
    return;
  }

  // App files and fonts: serve from cache straight away, refresh in the background.
  event.respondWith(
    caches.open(SHELL_CACHE).then(async cache => {
      const hit = await cache.match(req);
      const network = fetch(req).then(res => {
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      }).catch(() => hit);
      return hit || network;
    }),
  );
});
