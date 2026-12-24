/*
 * C1 Advanced · Service worker (H-205 PR1 + H-208 push; ADR-040,
 * docs/specs/pwa-seguridad.md §2/§5/§6).
 *
 * Regla de oro: la caché del service worker solo guarda código y recursos
 * públicos; nunca HTML con datos ni respuestas de la API.
 *
 * - Precache (versión por build): assets propios con hash, fuentes, iconos,
 *   manifest y `/offline-shell` (H-205 PR3: bootstrapper de la app local
 *   desde IndexedDB en rutas de aprendiz, y shell genérico para consolas/auth
 *   o sin sesión local). El precache del build anterior se borra al activar;
 *   la caché de contenido se conserva.
 * - Navegación de aprendiz: NetworkFirst (3 s) sin guardar HTML; si no hay red
 *   o se agota el tiempo, responde `/offline-shell` precacheado. El HTML del
 *   shell es público y no lleva datos; la app local los lee de IndexedDB.
 * - Navegación `/tutor/**`, `/admin/**`, `/auth/**`: NetworkOnly (sin red, el
 *   mismo shell, que pinta "This area needs a connection."). `/api/**`:
 *   NetworkOnly, nunca en caché.
 * - `/content/**`: CacheFirst (máx. 300 entradas, 30 días), público.
 * - No intercepta POST ni otros métodos; no cachea respuestas con datos.
 * - Actualizaciones: el SW nuevo espera (`waiting`) y solo se activa con
 *   `skipWaiting` al recibir `{type:'SKIP_WAITING'}` (la app lo manda cuando
 *   el estudiante acepta "Update ready · Restart"). No hay skipWaiting
 *   automático en `install`. Primera instalación: el navegador activa el SW
 *   al no haber ninguno activo; `activate` hace `clients.claim()`.
 * - Conserva los handlers de Web Push (`push`/`notificationclick`) de H-208.
 *
 * `BUILD_VERSION` y `PRECACHE_URLS` los inyecta `scripts/build-sw.mjs` tras
 * `vite build`. En desarrollo (`pnpm dev`) se sirve este archivo tal cual:
 * versión `dev` y precache mínimo; los assets de `/_app/**` se cachean en
 * runtime. En dev NO se cachean `/src/**`, `/@vite/**` ni `/@fs/**` (HMR).
 */
const BUILD_VERSION = /* __C1_BUILD_VERSION__ */ 'dev';
const PRECACHE_URLS = /* __C1_PRECACHE_URLS__ */ [];

const OFFLINE_SHELL_URL = '/offline-shell';
const DEFAULT_TITLE = 'C1 Advanced';
const DEFAULT_URL = '/app/today';

const PRECACHE_PREFIX = 'c1app-precache-';
const PRECACHE_CACHE = `${PRECACHE_PREFIX}${BUILD_VERSION}`;
const CONTENT_CACHE = 'c1app-content-v1';
const CONTENT_MAX_ENTRIES = 300;
const CONTENT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const NAVIGATION_TIMEOUT_MS = 3000;

/** Mínimo imprescindible para el shell offline (dev y build). */
const CORE_PRECACHE = [
  OFFLINE_SHELL_URL,
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png'
];

const NETWORK_ONLY_PREFIXES = ['/api', '/tutor', '/admin', '/auth'];
const ASSET_PREFIXES = ['/_app/', '/icons/'];
const ASSET_EXACT = new Set(['/favicon.svg', '/manifest.webmanifest']);

function isNetworkOnlyPath(pathname) {
  return NETWORK_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isContentPath(pathname) {
  return pathname === '/content' || pathname.startsWith('/content/');
}

function isAssetPath(pathname) {
  return ASSET_EXACT.has(pathname) || ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function offlineFallbackHtml() {
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline · C1 Advanced</title></head><body><main><h1>This area needs a connection.</h1><p>You are offline. Connect to the internet and try again.</p><p><a href="/app/today">Try again</a></p></main></body></html>',
    {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
    }
  );
}

async function offlineFallback() {
  const precache = await caches.open(PRECACHE_CACHE);
  let cached = await precache.match(OFFLINE_SHELL_URL);
  if (!cached) cached = await caches.match(OFFLINE_SHELL_URL);
  return cached || offlineFallbackHtml();
}

async function handleNavigation(request, url) {
  // Consolas y auth: solo red; sin red, shell genérico (sin datos en caché).
  if (isNetworkOnlyPath(url.pathname)) {
    try {
      return await fetch(request);
    } catch {
      return offlineFallback();
    }
  }
  // NetworkFirst con timeout de 3 s; la respuesta HTML NO se guarda.
  const network = fetch(request);
  network.catch(() => undefined);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAVIGATION_TIMEOUT_MS));
  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
    return await offlineFallback();
  } catch {
    return offlineFallback();
  }
}

async function cacheFirstAsset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    const precache = await caches.open(PRECACHE_CACHE);
    await precache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

async function trimContentCache(contentCache, maxEntries) {
  const keys = await contentCache.keys();
  if (keys.length <= maxEntries) return;
  for (const key of keys.slice(0, keys.length - maxEntries)) {
    await contentCache.delete(key);
  }
}

async function cacheFirstContent(request) {
  const contentCache = await caches.open(CONTENT_CACHE);
  const cached = await contentCache.match(request);
  if (cached) {
    const cachedAt = Number(cached.headers.get('x-c1-cached-at') || 0);
    if (cachedAt && Date.now() - cachedAt <= CONTENT_MAX_AGE_MS) return cached;
    await contentCache.delete(request);
  }
  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    const clone = response.clone();
    const headers = new Headers(clone.headers);
    headers.set('x-c1-cached-at', String(Date.now()));
    const toCache = new Response(clone.body, {
      status: clone.status,
      statusText: clone.statusText,
      headers
    });
    await contentCache.put(request, toCache).catch(() => undefined);
    await trimContentCache(contentCache, CONTENT_MAX_ENTRIES);
  }
  return response;
}

/* ----------------------------- ciclo de vida ----------------------------- */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const precache = await caches.open(PRECACHE_CACHE);
      const urls = Array.from(new Set([...CORE_PRECACHE, ...PRECACHE_URLS]));
      const outcomes = await Promise.allSettled(
        urls.map(async (url) => {
          const response = await fetch(new Request(url, { cache: 'reload' }));
          if (!response || !response.ok) {
            throw new Error(`${url}: ${response ? response.status : 'sin respuesta'}`);
          }
          await precache.put(url, response.clone());
        })
      );
      const failed = urls.filter((_, index) => outcomes[index].status === 'rejected');
      if (failed.length > 0) {
        console.warn(`[sw] precache parcial (${BUILD_VERSION}): ${failed.join(', ')}`);
      }
      // H-205 PR3: `/offline-shell` es el bootstrapper de la app local (Today,
      // práctica, progreso) y del shell genérico; sin él no hay arranque
      // offline. Si no se pudo precachear, el install falla y el navegador
      // reintenta (no se activa un SW sin shell). El resto de assets es
      // tolerante: se reintentan en runtime.
      const shellIndex = urls.indexOf(OFFLINE_SHELL_URL);
      if (shellIndex >= 0 && outcomes[shellIndex].status === 'rejected') {
        throw new Error(`no se pudo precachear ${OFFLINE_SHELL_URL}`);
      }
      // Sin skipWaiting: una actualización se queda en `waiting` hasta que la
      // app recibe el OK del estudiante y manda SKIP_WAITING. En la primera
      // instalación no hay SW activo, así que el navegador lo activa solo.
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(PRECACHE_PREFIX) && key !== PRECACHE_CACHE)
          .map((key) => caches.delete(key))
      );
      // La caché de contenido público (`/content/**`) se conserva entre builds.
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'GET_VERSION') {
    if (event.source) {
      event.source.postMessage({
        type: 'SW_VERSION',
        version: BUILD_VERSION,
        precacheCache: PRECACHE_CACHE
      });
    }
    return;
  }
  if (data.type === 'GET_CACHE_NAMES') {
    event.waitUntil(
      (async () => {
        if (!event.source) return;
        const names = await caches.keys();
        event.source.postMessage({ type: 'SW_CACHE_NAMES', names });
      })()
    );
  }
});

/* --------------------------------- fetch --------------------------------- */

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // No se intercepta POST/PUT/PATCH/DELETE ni peticiones de terceros.
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  // `/api/**`, `/tutor/**`, `/admin/**`, `/auth/**`: NetworkOnly, nunca en caché.
  // Sin `respondWith`, el navegador hace la petición de red normal y no se
  // guarda ninguna respuesta.
  if (isNetworkOnlyPath(url.pathname)) return;

  if (isContentPath(url.pathname)) {
    // Las peticiones con Range (audio) no se cachean en PR1.
    if (request.headers.has('range')) return;
    event.respondWith(cacheFirstContent(request));
    return;
  }

  // Assets propios con hash, fuentes, iconos y manifest. En dev no entra
  // `/src/**` ni `/@vite/**` (no cumplen `isAssetPath`): HMR sigue directo a red.
  if (isAssetPath(url.pathname)) {
    event.respondWith(cacheFirstAsset(request));
  }
});

/* ------------------------- H-208: Web Push (N-L1) ------------------------ */

self.addEventListener('push', (event) => {
  let raw = '';
  try {
    raw = event.data ? event.data.text() : '';
  } catch {
    raw = '';
  }

  let payload = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      payload = parsed && typeof parsed === 'object' ? parsed : { body: raw };
    } catch {
      payload = { body: raw };
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim().length > 0
      ? payload.title.trim()
      : DEFAULT_TITLE;
  const body = typeof payload.body === 'string' ? payload.body : '';
  const action = payload.action && typeof payload.action === 'object' ? payload.action : null;
  const candidate =
    typeof payload.url === 'string'
      ? payload.url
      : action && typeof action.href === 'string'
        ? action.href
        : DEFAULT_URL;
  const url = candidate.startsWith('/') ? candidate : DEFAULT_URL;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: typeof payload.tag === 'string' && payload.tag.length > 0 ? payload.tag : 'reminder',
      data: { url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data && typeof event.notification.data === 'object'
    ? event.notification.data
    : {};
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : DEFAULT_URL;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(url);
            } catch {
              /* Si la ventana no se puede navegar, al menos queda enfocada. */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })()
  );
});
