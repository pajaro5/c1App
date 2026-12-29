import { expect, test, type APIResponse } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import {
  CONTENT_PROBE_BODY,
  CONTENT_PROBE_URL,
  IPHONE_UA,
  allCachedUrls,
  cacheEntries,
  cacheMatchExists,
  cacheNames,
  emitFakeControllerChange,
  ensureContentProbe,
  installFakeServiceWorker,
  installStandaloneMatchMedia,
  readFakeSwState,
  readIosNoticeFlag,
  removeContentProbe,
  sendSwMessage,
  swInfo,
  waitForServiceWorkerControl,
} from './helpers/pwa';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-205 PR1 · PWA/SW/shell offline/NetworkOnly/no-store (pwa-seguridad §2/§5/§6).
 *
 * - SW real (dev): `/sw.js` scope `/`, caches `c1app-precache-dev` +
 *   `c1app-content-v1`, precache del shell `/offline-shell` + iconos/manifest,
 *   limpieza de un precache viejo al activar (se conserva la caché de
 *   contenido), `GET_VERSION`/`GET_CACHE_NAMES`, handlers push H-208 en el SW.
 * - Sin datos en caché: ninguna entrada `/api/**` ni HTML de navegación; el
 *   fixture temporal `/content/qa-cache-probe.txt` (creado en `static/content/`
 *   solo durante el spec y borrado en `afterAll`) prueba CacheFirst `/content/**`
 *   con tope 300 y TTL 30 días.
 * - Offline (`context.setOffline`): `/app/today` → shell `/offline-shell` (sin
 *   datos ni `#network-status` en dev, que es SSR sin JS/CSS); `/api/**`,
 *   `/admin/**`, `/auth/**`, `/tutor/**` no sirven datos cacheados; POST no se
 *   intercepta; `/content/**` e iconos sí salen de caché; al volver online se
 *   recupera la navegación normal.
 * - Online/offline: `#network-status[data-state]`; aviso iOS `#ios-install-notice`
 *   en Today una vez por navegador, no en `/account`, no standalone.
 * - Update: `#pwa-update` + `#pwa-update-restart` con SW falso
 *   (`controller`+`waiting`), oculto en `/app/practice/session`, Restart manda
 *   `SKIP_WAITING` y recarga una sola vez; primera instalación sin banner ni
 *   recarga. (El update real v1→v2 con build está verificado por infra en
 *   `docs/runbooks/pwa.md` §4; en dev el SW es el mismo fichero.)
 * - No-store/CSP: públicas, API, auth y autenticadas HTML/API; el 303 sin
 *   sesión de `/app`, `/account`, `/admin` no lleva no-store en **dev** (conserva
 *   Set-Cookie de Auth.js; en producción lo añade Caddy; ver README).
 * - axe 390/1280/1920 y sin scroll 320–1920 en `/offline-shell`, Today con
 *   aviso/banner/estado offline.
 *
 * Sin ítems ni claves; usa usuarios e2e propios y limpia sus cuentas.
 */

test.beforeAll(() => {
  ensureContentProbe();
});

test.afterAll(async () => {
  removeContentProbe();
  await cleanupE2eAccounts();
});

function origin(): string {
  return (
    test.info().project.use.baseURL ??
    process.env.E2E_BASE_URL ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
}

function cacheControl(res: APIResponse): string {
  return res.headers()['cache-control'] ?? '';
}

function csp(res: APIResponse): string {
  return res.headers()['content-security-policy'] ?? '';
}

test.describe('H-205 PR1 · PWA, SW, shell offline, NetworkOnly y no-store', () => {
  test('SW global, manifest/iconos, precache + limpieza de precache viejo, mensajes GET_VERSION/GET_CACHE_NAMES y handlers push; sin /api ni HTML en caché', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // Antes de que el SW se instale: una caché de precache vieja y una marca en
    // la caché de contenido. Al activarse debe borrar la vieja y conservar la
    // de contenido (sobrevive a builds).
    await page.addInitScript(async () => {
      try {
        const old = await caches.open('c1app-precache-old');
        await old.put(
          '/offline-shell',
          new Response('old', { headers: { 'content-type': 'text/html' } }),
        );
        const content = await caches.open('c1app-content-v1');
        await content.put(
          '/content/qa-cache-keep.txt',
          new Response('keep', { headers: { 'content-type': 'text/plain' } }),
        );
      } catch {
        /* sin CacheStorage */
      }
    });

    await page.goto('/sign-in');
    await settleUi(page);

    // Head PWA: manifest, theme-color, apple-touch-icon e icono.
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0060c4');
    expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')).toMatch(
      /\/icons\/apple-touch-icon\.png$/,
    );
    expect(await page.locator('link[rel="icon"]').getAttribute('href')).toMatch(/\/favicon\.svg$/);

    // Manifest e iconos instalables.
    const manifestRes = await page.request.get('/manifest.webmanifest');
    expect(manifestRes.status(), 'manifest 200').toBe(200);
    const manifest = (await manifestRes.json()) as {
      start_url?: string;
      display?: string;
      theme_color?: string;
      icons?: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifest, 'manifest instalable').toMatchObject({
      start_url: '/app/today',
      display: 'standalone',
      theme_color: '#0060c4',
    });
    expect(manifest.icons?.length, '3 iconos en el manifest').toBe(3);
    for (const icon of [
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/maskable-512.png',
      '/icons/apple-touch-icon.png',
    ]) {
      const res = await page.request.get(icon);
      expect(res.status(), `${icon} 200`).toBe(200);
      expect(res.headers()['content-type'] ?? '', `${icon} PNG`).toContain('image/png');
    }

    // SW real: scope `/`, activo y controlando; versión/cachés por mensaje.
    await waitForServiceWorkerControl(page);
    const info = await swInfo(page);
    expect(info.scope, 'scope del SW').toBe(`${origin()}/`);
    expect(info.scriptURL, 'scriptURL /sw.js').toMatch(/\/sw\.js$/);
    expect(info.controlled, 'página controlada por el SW').toBe(true);

    const versionMsg = await sendSwMessage(page, 'GET_VERSION');
    expect(versionMsg).toMatchObject({
      type: 'SW_VERSION',
      version: 'dev',
      precacheCache: 'c1app-precache-dev',
    });
    const cacheMsg = await sendSwMessage(page, 'GET_CACHE_NAMES');
    const names = Array.isArray(cacheMsg.names) ? (cacheMsg.names as string[]) : [];
    expect(names, 'cachés del SW').toEqual(
      expect.arrayContaining(['c1app-precache-dev', 'c1app-content-v1']),
    );
    expect(names, 'precache viejo limpiado al activar').not.toContain('c1app-precache-old');

    // Precache: shell offline + manifest + iconos; contenido conservado.
    const precache = await cacheEntries(page, 'c1app-precache-dev');
    for (const required of [
      '/offline-shell',
      '/favicon.svg',
      '/manifest.webmanifest',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/maskable-512.png',
      '/icons/apple-touch-icon.png',
    ]) {
      expect(
        precache.some((url) => url === `${origin()}${required}`),
        `${required} en el precache`,
      ).toBe(true);
    }
    expect(precache.length, 'precache mínimo (7 entradas)').toBeGreaterThanOrEqual(7);
    const contentEntries = await cacheEntries(page, 'c1app-content-v1');
    expect(
      contentEntries.some((url) => url.endsWith('/content/qa-cache-keep.txt')),
      'la caché de contenido sobrevive a la activación',
    ).toBe(true);

    // Ninguna caché guarda /api ni HTML de navegación.
    const cached = await allCachedUrls(page);
    for (const entry of cached) {
      const pathname = new URL(entry.url).pathname;
      expect(pathname.startsWith('/api'), `sin /api en caché (${entry.cache})`).toBe(false);
      expect(
        ['/app', '/app/today', '/account', '/admin', '/sign-in', '/tutor', '/auth'].includes(pathname),
        `sin HTML de navegación en caché (${entry.cache} ${pathname})`,
      ).toBe(false);
    }
    expect(await cacheMatchExists(page, '/app/today'), 'HTML de Today no está en caché').toBe(false);
    expect(
      await cacheMatchExists(page, '/api/v1/notifications'),
      'API de notificaciones no está en caché',
    ).toBe(false);
    for (const name of await cacheNames(page)) {
      expect(name.startsWith('c1app-'), `caché propia del SW: ${name}`).toBe(true);
    }

    // Los handlers de push de H-208 siguen en el SW servido y PushManager existe.
    const swText = await (await page.request.get('/sw.js')).text();
    for (const needle of [
      "addEventListener('push'",
      "addEventListener('notificationclick'",
      'showNotification',
      'SKIP_WAITING',
    ]) {
      expect(swText, `SW conserva ${needle}`).toContain(needle);
    }
    const hasPushManager = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.pushManager);
    });
    expect(hasPushManager, 'PushManager disponible con el SW real').toBe(true);
  });

  test('no-store y CSP: públicas, API, auth y sesión autenticada; /offline-shell directa con axe 320–1920', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const get = (url: string) => page.request.get(url, { maxRedirects: 0 });

    // --- Públicas y API ---
    let res = await get('/');
    expect(res.status(), '/ sin sesión → /sign-in').toBe(303);
    expect(res.headers()['location']).toBe('/sign-in');
    expect(cacheControl(res), '/ no-store').toContain('no-store');

    res = await get('/sign-in');
    expect(res.status(), '/sign-in 200').toBe(200);
    expect(cacheControl(res), '/sign-in no-store').toContain('no-store');
    const csp1 = csp(res);
    expect(csp1, 'CSP default-src').toContain("default-src 'self'");
    expect(csp1, 'CSP script-src nonce').toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp1, 'CSP frame-ancestors').toContain("frame-ancestors 'none'");
    expect(csp1, 'CSP form-action').toContain("form-action 'self'");
    res = await get('/sign-in');
    expect(csp(res), 'nonce distinto por respuesta').not.toBe(csp1);

    res = await get('/offline-shell');
    expect(res.status(), '/offline-shell 200').toBe(200);
    expect(cacheControl(res), '/offline-shell no lleva no-store').not.toContain('no-store');
    expect(csp(res), 'CSP de /offline-shell con nonce').toMatch(
      /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/,
    );
    expect(csp(res), 'CSP de /offline-shell frame-ancestors').toContain("frame-ancestors 'none'");

    for (const asset of [
      '/manifest.webmanifest',
      '/favicon.svg',
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/maskable-512.png',
      '/icons/apple-touch-icon.png',
    ]) {
      res = await get(asset);
      expect(res.status(), `${asset} 200`).toBe(200);
      expect(cacheControl(res), `${asset} no lleva no-store`).not.toContain('no-store');
    }
    res = await get('/sw.js');
    expect(res.status(), '/sw.js 200').toBe(200);
    expect(cacheControl(res), '/sw.js no-cache').toContain('no-cache');
    expect(cacheControl(res), '/sw.js sin no-store').not.toContain('no-store');

    res = await get('/api/health');
    expect(res.status(), '/api/health 200').toBe(200);
    expect(cacheControl(res), '/api/health no-store').toContain('no-store');
    res = await get('/api/v1/notifications');
    expect(res.status(), 'API sin sesión 401').toBe(401);
    expect(cacheControl(res), 'API 401 no-store').toContain('no-store');
    // `/auth/signin` fija cookie CSRF en dev: mismo caso que los 303 de
    // /app,/account,/admin → sin no-store en dev (Caddy lo añade en producción).
    res = await get('/auth/signin');
    expect(res.status(), '/auth/signin 303').toBe(303);
    expect(res.headers()['location'], '/auth/signin → /sign-in').toBe('/sign-in');
    res = await get('/tutor');
    expect(res.status(), '/tutor 404').toBe(404);
    expect(cacheControl(res), '/tutor 404 no-store').toContain('no-store');

    // Fixture temporal de /content/** (sin no-store; se puede cachear).
    res = await get(CONTENT_PROBE_URL);
    expect(res.status(), 'fixture /content 200').toBe(200);
    expect(await res.text()).toBe(CONTENT_PROBE_BODY);
    expect(cacheControl(res), '/content no-store ausente').not.toContain('no-store');

    // /app, /account, /admin sin sesión: 303 a /sign-in. En dev ese 303 conserva
    // Set-Cookie de Auth.js y NO lleva no-store (Caddy lo añade en producción;
    // ver docs/runbooks/pwa.md y README e2e); no se le exige no-store aquí.
    for (const path of ['/app/today', '/account', '/admin']) {
      res = await get(path);
      expect(res.status(), `${path} sin sesión → 303`).toBe(303);
      expect(res.headers()['location'], `${path} → /sign-in`).toBe('/sign-in');
    }

    // --- Sesión autenticada: HTML/API con datos → no-store + CSP ---
    const email = await createInvitedAccount('learner', 'pwa-headers');
    await signInWithMagicLink(page, email);
    await settleUi(page);
    await expect(page).toHaveURL(/\/app$/);

    // Learner recién registrado (sin perfil): /app 200 con no-store + CSP;
    // /app/today aún redirige (303) y el redirect tampoco se cachea.
    res = await get('/app');
    expect(res.status(), '/app autenticada 200').toBe(200);
    expect(cacheControl(res), '/app no-store').toContain('no-store');
    expect(csp(res), 'CSP en HTML autenticado con nonce').toMatch(
      /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/,
    );
    expect(csp(res), 'CSP autenticado frame-ancestors').toContain("frame-ancestors 'none'");

    res = await get('/app/today');
    expect(res.status(), '/app/today sin perfil → 303').toBe(303);
    expect(res.headers()['location'] ?? '', '/app/today → /app').toMatch(/^\/app/);
    expect(cacheControl(res), 'redirect de /app/today no-store').toContain('no-store');

    res = await get('/account');
    expect(res.status(), '/account 200').toBe(200);
    expect(cacheControl(res), '/account no-store').toContain('no-store');

    res = await get('/api/v1/notifications');
    expect(res.status(), '/api/v1/notifications con sesión 200').toBe(200);
    expect(cacheControl(res), 'API autenticada no-store').toContain('no-store');
    const apiJson = (await res.json()) as { items?: unknown[]; unreadCount?: number };
    expect(Array.isArray(apiJson.items), 'API devuelve items').toBe(true);

    // Caveat dev (aceptado con infra/lead): el 403 de la guarda (`error()`
    // lanzado en hooks) lo renderiza SvelteKit fuera de los hooks y en dev no
    // lleva `no-store`; en producción Caddy lo añade por ruta (`/admin*`) y el
    // smoke de cabeceras lo cubre. No se exige esta cabecera aquí.
    res = await get('/admin');
    expect(res.status(), 'learner en /admin → 403').toBe(403);
    expect(await res.text(), '403 genérico sin datos de la cuenta').not.toContain(email);

    // Tras usar la app y la API, ninguna caché contiene /api ni HTML.
    await waitForServiceWorkerControl(page);
    for (const url of ['/api/v1/notifications', '/app', '/app/today', '/account']) {
      expect(await cacheMatchExists(page, url), `${url} no está en caché`).toBe(false);
    }
    for (const entry of await allCachedUrls(page)) {
      expect(
        new URL(entry.url).pathname.startsWith('/api'),
        `sin /api en caché (${entry.cache})`,
      ).toBe(false);
    }

    // --- /offline-shell directa (online, hidratada): copy, enlace, axe 320–1920 ---
    await page.goto('/offline-shell');
    await settleUi(page);
    await expect(page.locator('main#main-content')).toBeVisible();
    await expect(page.locator('#offline-shell h1')).toHaveText("You're offline");
    await expect(page.getByText('This area needs a connection.', { exact: true })).toBeVisible();
    await expect(page.getByText('Check your connection and try again.', { exact: true })).toBeVisible();
    const retry = page.locator('#offline-retry');
    await expect(retry).toHaveText('Try again');
    await expect(retry).toHaveAttribute('href', '/');
    await expect(page).toHaveTitle('Offline · C1 Advanced');
    await expect(page.locator('#network-status')).toHaveCount(0);
    expect(await page.locator('body').innerText(), 'sin datos de usuario').not.toContain(email);
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/offline-shell directa');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/offline-shell directa @${width}`);
      }
    }
    await setViewport(page, 1280);
  });

  test('offline: navegación → /offline-shell; CacheFirst /content y tope/TTL; NetworkOnly /api,/admin,/auth; POST no interceptado; online se recupera', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await page.goto('/sign-in');
    await settleUi(page);
    await waitForServiceWorkerControl(page);

    // CacheFirst /content/**: primer fetch online se guarda en la caché de contenido.
    const first = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return { status: response.status, text: await response.text() };
    }, CONTENT_PROBE_URL);
    expect(first).toEqual({ status: 200, text: CONTENT_PROBE_BODY });
    let contentEntries = await cacheEntries(page, 'c1app-content-v1');
    expect(
      contentEntries.some((url) => url.endsWith(CONTENT_PROBE_URL)),
      'la respuesta /content se cachea',
    ).toBe(true);
    expect(
      contentEntries.every((url) => new URL(url).pathname.startsWith('/content/')),
      'la caché de contenido solo tiene /content/**',
    ).toBe(true);

    // Tope 300: 301 entradas dummy + una nueva de contenido → se recorta a 300.
    await page.evaluate(async () => {
      const cache = await caches.open('c1app-content-v1');
      for (let index = 0; index < 301; index += 1) {
        await cache.put(
          new Request(`/content/qa-dummy-${index}.txt`),
          new Response('d', { headers: { 'content-type': 'text/plain' } }),
        );
      }
    });
    const second = await page.evaluate(async (url) => {
      const response = await fetch(`${url}?v=2`);
      return { status: response.status, text: await response.text() };
    }, CONTENT_PROBE_URL);
    expect(second).toEqual({ status: 200, text: CONTENT_PROBE_BODY });
    contentEntries = await cacheEntries(page, 'c1app-content-v1');
    expect(contentEntries.length, 'tope de 300 entradas en la caché de contenido').toBeLessThanOrEqual(
      300,
    );
    expect(
      contentEntries.some((url) => url.includes(`${CONTENT_PROBE_URL}?v=2`)),
      'la entrada nueva se conserva tras el recorte',
    ).toBe(true);

    // TTL 30 días: una entrada caducada se descarta y se refresca online.
    await page.evaluate(async (url) => {
      const cache = await caches.open('c1app-content-v1');
      const staleAt = String(Date.now() - 31 * 24 * 60 * 60 * 1000);
      await cache.put(
        url,
        new Response('stale', {
          headers: { 'content-type': 'text/plain', 'x-c1-cached-at': staleAt },
        }),
      );
    }, CONTENT_PROBE_URL);
    const refreshed = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return { status: response.status, text: await response.text() };
    }, CONTENT_PROBE_URL);
    expect(refreshed, 'entrada caducada → red, no sirve "stale"').toEqual({
      status: 200,
      text: CONTENT_PROBE_BODY,
    });

    // --- Sin red ---
    await context.setOffline(true);

    // Navegación de aprendiz: NetworkFirst falla → shell /offline-shell (SSR en
    // dev, sin JS/CSS: no hay #network-status; la URL original se conserva).
    await page.goto('/app/today', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#offline-shell h1')).toHaveText("You're offline");
    await expect(page.getByText('This area needs a connection.', { exact: true })).toBeVisible();
    await expect(page.getByText('Check your connection and try again.', { exact: true })).toBeVisible();
    const retry = page.locator('#offline-retry');
    await expect(retry).toHaveAttribute('href', '/');
    await expect(retry).toHaveText('Try again');
    expect(page.url(), 'la URL original se conserva en el fallback').toMatch(/\/app\/today$/);
    await expect(page.locator('#network-status'), 'fallback dev sin JS').toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Today');
    for (const width of [320, 390, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'fallback offline /app/today');
    }
    await setViewport(page, 1280);
    await expectNoAxeViolations(page, 'fallback offline @1280');

    // Consolas y auth (NetworkOnly en navegación): sin red → shell genérico.
    for (const path of ['/admin', '/tutor', '/auth/signin']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('#offline-shell h1'), `${path} offline → shell`).toHaveText(
        "You're offline",
      );
      expect(page.url(), `${path} conserva URL`).toContain(path);
    }

    // /api/**: NetworkOnly, nunca respuesta cacheada con datos.
    const api = await page.evaluate(async () => {
      try {
        const response = await fetch('/api/v1/notifications');
        return { ok: response.ok, status: response.status, text: await response.text() };
      } catch {
        return { ok: false, status: 0, text: null };
      }
    });
    expect(api.ok, 'API offline no responde 2xx').toBe(false);
    expect([0, 503]).toContain(api.status);
    expect(api.text, 'API offline no sirve datos').toBeNull();
    expect(await cacheMatchExists(page, '/api/v1/notifications'), 'API no cacheada').toBe(false);

    // POST no interceptado: offline no se sirve de caché ni se "responde" desde el SW.
    const post = await page.evaluate(async () => {
      try {
        const response = await fetch('/api/v1/notifications/read', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ids: [] }),
        });
        return { ok: response.ok, status: response.status };
      } catch {
        return { ok: false, status: 0 };
      }
    });
    expect(post.ok, 'POST offline no tiene éxito').toBe(false);
    expect([0, 503, 401]).toContain(post.status);
    const postContent = await page.evaluate(async (url) => {
      try {
        const response = await fetch(url, { method: 'POST', body: 'x' });
        return { ok: response.ok, status: response.status };
      } catch {
        return { ok: false, status: 0 };
      }
    }, CONTENT_PROBE_URL);
    expect(postContent.ok, 'POST a /content offline no sale de caché').toBe(false);

    // /content/** e iconos sí salen de caché offline (CacheFirst).
    const contentOffline = await page.evaluate(async (url) => {
      const response = await fetch(url);
      return { status: response.status, text: await response.text() };
    }, CONTENT_PROBE_URL);
    expect(contentOffline, '/content offline desde caché').toEqual({
      status: 200,
      text: CONTENT_PROBE_BODY,
    });
    const iconOffline = await page.evaluate(async () => {
      const response = await fetch('/icons/icon-192.png');
      return { status: response.status, type: response.headers.get('content-type') ?? '' };
    });
    expect(iconOffline.status, 'icono offline desde caché').toBe(200);
    expect(iconOffline.type, 'icono image/png').toContain('image/png');

    // Ninguna navegación HTML con datos queda en caché.
    for (const url of [
      '/app/today',
      '/admin',
      '/tutor',
      '/auth/signin',
      '/sign-in',
      '/account',
    ]) {
      expect(await cacheMatchExists(page, url), `${url} no está en caché`).toBe(false);
    }

    // Al volver la red, la navegación normal se recupera.
    await context.setOffline(false);
    await page.goto('/sign-in');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
    ).toBeVisible();
    await expect(page.locator('#offline-shell')).toHaveCount(0);
  });

  test('Today: aviso iOS una vez (no en /account ni standalone), offline/online con #network-status, sin romper H-108/H-204/H-206/H-208; axe 320–1920', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const base = origin();
    const email = await createInvitedAccount('learner', 'pwa-ios');
    const context = await browser.newContext({ baseURL: base, userAgent: IPHONE_UA });
    const p = await context.newPage();
    await completeBlock1ToToday(p, email);
    await settleUi(p);

    // HTML autenticado con datos de Today (ya con perfil): no-store + CSP nonce.
    const todayRes = await p.request.get('/app/today');
    expect(todayRes.status(), '/app/today autenticada 200').toBe(200);
    expect(todayRes.headers()['cache-control'] ?? '', '/app/today no-store').toContain('no-store');
    expect(todayRes.headers()['content-security-policy'] ?? '', 'CSP de Today con nonce').toMatch(
      /script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/,
    );
    expect(todayRes.headers()['content-security-policy'] ?? '', 'CSP de Today frame-ancestors').toContain(
      "frame-ancestors 'none'",
    );

    // Today intacto (H-108 tareas guiadas, H-204 sesión, H-206/H-207 enlaces, H-208 sección).
    await expect(p.locator('section.today__session')).toBeVisible();
    const guidedCount = await p.locator('article.guided-task').count();
    expect(guidedCount, 'tareas guiadas H-108 en Today').toBeGreaterThan(0);
    await expect(p.getByRole('link', { name: 'View your repertoire', exact: true })).toHaveAttribute(
      'href',
      '/app/progress',
    );
    await expect(
      p.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveAttribute('href', '/app/placement/result');

    // Aviso iOS (iPhone no standalone): visible, una vez, marca en localStorage.
    const notice = p.locator('#ios-install-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(notice).toContainText('Add to Home Screen to practise offline safely.');
    await expect(p.getByRole('button', { name: 'Got it', exact: true })).toBeVisible();
    await expect(notice.locator('#ios-install-dismiss')).toHaveText('Got it');
    expect(await readIosNoticeFlag(p), 'marca al mostrarse').toBe('1');

    // Responsive/axe con el aviso visible.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(p, width);
      await expectNoHorizontalOverflow(p, width, 'Today con aviso iOS');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(p, `Today con aviso iOS @${width}`);
      }
    }
    await setViewport(p, 1280);

    // Got it → fuera; recarga → no vuelve; /account → no aparece; Today sigue entero.
    await p.getByRole('button', { name: 'Got it', exact: true }).click();
    await expect(notice).toHaveCount(0);
    await p.reload();
    await settleUi(p);
    await expect(p.locator('#ios-install-notice')).toHaveCount(0);
    await expect(p.locator('article.guided-task')).toHaveCount(guidedCount);
    await expect(p.locator('section.today__session')).toBeVisible();
    await p.goto('/account');
    await settleUi(p);
    await expect(p.locator('#ios-install-notice')).toHaveCount(0);
    await expect(p.locator('#account-reminder'), 'H-208 sigue').toBeVisible();
    await expect(p.locator('body')).not.toContainText('Add to Home Screen to practise offline safely.');

    // Indicador offline/online en Today (página hidratada). Se espera a que la
    // página esté asentada/hidratada antes de simular offline: si el evento
    // `offline` llega antes de que `PwaStatus` registre su listener, se pierde.
    await p.goto('/app/today');
    await p.waitForLoadState('networkidle').catch(() => undefined);
    await settleUi(p);
    await expect(p.locator('section.today__session')).toBeVisible();
    await p.waitForTimeout(300);
    await expect(p.locator('#network-status')).toHaveCount(0);
    await context.setOffline(true);
    const network = p.locator('#network-status');
    await expect(network).toBeVisible();
    await expect(network).toHaveAttribute('data-state', 'offline');
    await expect(network).toHaveText("You're offline.");
    for (const width of [390, 1280]) {
      await setViewport(p, width);
      await expectNoHorizontalOverflow(p, width, 'Today offline');
      await expectNoAxeViolations(p, `Today offline @${width}`);
    }
    await context.setOffline(false);
    await expect(network).toHaveAttribute('data-state', 'online');
    await expect(network).toHaveText("You're back online.");
    await expect(network).toHaveCount(0, { timeout: 8_000 });
    await setViewport(p, 1280);

    // Standalone (iOS instalado, sin localStorage): no aparece el aviso ni lo marca.
    const state = await context.storageState();
    const standaloneContext = await browser.newContext({
      baseURL: base,
      userAgent: IPHONE_UA,
      storageState: { cookies: state.cookies, origins: [] },
    });
    const standalone = await standaloneContext.newPage();
    await installStandaloneMatchMedia(standalone);
    await standalone.goto('/app/today');
    await settleUi(standalone);
    await expect(standalone.locator('section.today__session')).toBeVisible();
    await expect(standalone.locator('#ios-install-notice')).toHaveCount(0);
    expect(await readIosNoticeFlag(standalone), 'standalone no marca').toBeNull();
    await expect(standalone.locator('#network-status')).toHaveCount(0);
    await standaloneContext.close();
    await context.close();
  });

  test('banner "Update ready · Restart" con SW fake: waiting+controller, oculto en /app/practice/session, Restart → SKIP_WAITING + una recarga; primera instalación sin banner ni recarga', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const base = origin();

    // --- Actualización: SW fake con controller + waiting ---
    const email = await createInvitedAccount('learner', 'pwa-update');
    const context = await browser.newContext({ baseURL: base });
    const p = await context.newPage();
    await installFakeServiceWorker(p, { controller: true, waiting: true });
    await completeBlock1ToToday(p, email);
    await settleUi(p);

    const banner = p.locator('#pwa-update');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('role', 'status');
    await expect(banner).toContainText('Update ready');
    await expect(banner.locator('#pwa-update-restart')).toHaveText('Restart');
    await expect(p.getByRole('button', { name: 'Restart', exact: true })).toBeVisible();

    // Responsive/axe con el banner visible.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(p, width);
      await expectNoHorizontalOverflow(p, width, 'Today con banner de update');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(p, `banner update @${width}`);
      }
    }
    await setViewport(p, 1280);

    // En la sesión de práctica no se muestra; al volver a Today reaparece.
    await p.goto('/app/practice/session');
    await settleUi(p);
    await expect(p.locator('#pwa-update')).toHaveCount(0);
    await p.goto('/app/today');
    await settleUi(p);
    await expect(p.locator('#pwa-update')).toBeVisible();

    // Restart: postMessage SKIP_WAITING → controllerchange → 1 recarga.
    const before = await readFakeSwState(p);
    await p.locator('#pwa-update-restart').click();
    // La recarga destruye el contexto de ejecución mientras se sondea: se
    // tolera el error de evaluación y se espera a que el nuevo documento tenga
    // los contadores esperados.
    await expect
      .poll(
        async () => {
          try {
            const state = await readFakeSwState(p);
            return state.loads > before.loads &&
              state.skipWaiting === 1 &&
              state.controllerChanges === 1
              ? state
              : null;
          } catch {
            return null;
          }
        },
        { timeout: 12_000 },
      )
      .not.toBeNull();
    await p.waitForLoadState('load').catch(() => undefined);
    await p.waitForTimeout(400);
    const after = await readFakeSwState(p);
    expect(after.skipWaiting, 'SKIP_WAITING enviado 1 vez').toBe(1);
    expect(after.messages, 'mensaje SKIP_WAITING').toContain('SKIP_WAITING');
    expect(after.controllerChanges, 'controllerchange 1 vez').toBe(1);
    expect(after.loads, 'una sola recarga').toBe(before.loads + 1);
    await p.waitForTimeout(500);
    expect((await readFakeSwState(p)).loads, 'no recarga en bucle').toBe(before.loads + 1);
    await context.close();

    // --- Primera instalación: waiting sin controller → sin banner y sin recarga ---
    const installContext = await browser.newContext({ baseURL: base });
    const install = await installContext.newPage();
    await installFakeServiceWorker(install, { controller: false, waiting: true });
    await install.goto('/sign-in');
    await settleUi(install);
    await expect(install.locator('#pwa-update')).toHaveCount(0);
    const loadsBefore = (await readFakeSwState(install)).loads;
    await emitFakeControllerChange(install);
    await install.waitForTimeout(400);
    expect((await readFakeSwState(install)).loads, 'controllerchange sin Restart no recarga').toBe(
      loadsBefore,
    );
    expect((await readFakeSwState(install)).skipWaiting, 'sin Restart no hay SKIP_WAITING').toBe(0);
    await expect(install.locator('#pwa-update')).toHaveCount(0);
    await installContext.close();
  });
});
