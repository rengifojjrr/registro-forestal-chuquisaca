/*
 * Service worker del Registro Forestal.
 *
 * Antes solo cacheaba los HTML del propio origen y descartaba explicitamente
 * todo lo externo (`if (url.origin !== self.location.origin) return`). Como las
 * librerias y la tipografia venian de CDN, sin conexion la app no llegaba ni a
 * pintar: pantalla en blanco. Ahora todo lo necesario vive en /vendor y /app,
 * asi que el precache cubre el arranque completo.
 *
 * Estrategias:
 *  - HTML         -> red primero, cache de respaldo. Un despliegue nuevo se ve
 *                    de inmediato; sin señal se abre la ultima copia buena.
 *  - vendor / app -> cache primero. Son archivos versionados por CACHE; no
 *                    cambian sin cambiar la version, y asi el arranque offline
 *                    es inmediato y deterministico.
 *  - Supabase     -> nunca se cachea. Los datos los gobierna IndexedDB y el
 *                    motor de sincronizacion, no el cache HTTP.
 *  - Mosaicos de mapa -> cache oportunista con tope, para que las zonas ya
 *                    visitadas se vean sin conexion.
 */

const VERSION = 'v4';
const SHELL_CACHE = `forestal-shell-${VERSION}`;
const TILE_CACHE = `forestal-tiles-${VERSION}`;
const TILE_LIMIT = 350;

const SHELL = [
  './',
  './index.html',
  './registrador.html',
  './supervisor.html',
  './administrador.html',
  './arbol.html',
  './manifest.webmanifest',
  './vendor/base.css',
  './vendor/icons.js',
  './vendor/supabase.js',
  './vendor/maplibre-gl.js',
  './vendor/maplibre-gl.css',
  './vendor/qrcode.js',
  './vendor/fonts/public-sans-latin.woff2',
  './vendor/fonts/public-sans-latin-ext.woff2',
  './app/forestal-db.js',
  './app/forestal-sync.js',
  './app/forestal-ui.js',
  './app/forestal-ui.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async (cache) => {
      // addAll es atomico: si un solo archivo falla, no se cachea ninguno y la
      // app quedaria rota sin conexion. Se cachea uno a uno para que un fallo
      // aislado no arrastre al resto, y se deja constancia en consola.
      await Promise.all(
        SHELL.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch((err) => {
            console.warn('[sw] no se pudo precachear', url, err);
          })
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('forestal-') && k !== SHELL_CACHE && k !== TILE_CACHE)
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

/** Recorta el cache de mosaicos por orden de llegada. */
async function trimTiles() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length <= TILE_LIMIT) return;
  await Promise.all(keys.slice(0, keys.length - TILE_LIMIT).map((k) => cache.delete(k)));
}

function isTile(url) {
  return /\.(pbf|mvt)$/.test(url.pathname) ||
    /(^|\.)tile\./.test(url.hostname) ||
    /\/tiles?\//.test(url.pathname) ||
    /basemaps|openstreetmap|maptiler|carto/.test(url.hostname);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Supabase (datos, storage, funciones) siempre a la red, nunca al cache.
  if (url.hostname.endsWith('.supabase.co')) return;

  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    const isDoc = req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
    if (isDoc) {
      event.respondWith(
        fetch(req)
          .then((res) => {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
            return res;
          })
          .catch(async () => (await caches.match(req)) || (await caches.match('./index.html')))
      );
      return;
    }

    // Estaticos versionados: cache primero.
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
    return;
  }

  // Mosaicos de mapa de terceros: cache oportunista con tope.
  if (isTile(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req)
            .then((res) => {
              if (res.ok) {
                const copy = res.clone();
                caches.open(TILE_CACHE).then(async (c) => {
                  await c.put(req, copy);
                  trimTiles();
                });
              }
              return res;
            })
            .catch(() => new Response('', { status: 504, statusText: 'sin conexion' }))
      )
    );
  }
});

// La app avisa cuando hay trabajo en cola; si el navegador soporta Background
// Sync, se despierta a los clientes al recuperar la conexion.
self.addEventListener('sync', (event) => {
  if (event.tag !== 'forestal-sync') return;
  event.waitUntil(
    self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
      clients.forEach((c) => c.postMessage({ type: 'forestal-sync-now' }));
    })
  );
});
