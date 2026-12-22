// Modelo do service worker: a versão e a lista de pré-cache são preenchidas no build.
const SHELL = 'shell-__VERSION__';
const TILES = 'tiles-v1';
const MAX_TILES = 400;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(__PRECACHE__)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function tile(request) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    try {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_TILES)).map((k) => cache.delete(k)));
    } catch {
      // Sem espaço: a tile não fica offline, mas é entregue na mesma.
    }
  }
  return response;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.hostname.endsWith('basemaps.cartocdn.com') || url.hostname === 'tile.openstreetmap.org') {
    e.respondWith(tile(request));
  } else if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(SHELL).then(async (c) => {
        const hit = await c.match(request.mode === 'navigate' ? './' : request, { ignoreVary: true });
        return hit ?? fetch(request);
      }),
    );
  }
});
