import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

/**
 * Helpers H-205 PR1 (PWA/SW/shell offline):
 * - fixture temporal de `/content/**` en `static/content/` (se crea en
 *   `beforeAll` y se borra en `afterAll`; nunca se commitea ni toca
 *   `content/` real) para probar CacheFirst;
 * - lectura de cachés/mensajes del SW real;
 * - instrumentación de un SW falso (`addInitScript`) para el banner de
 *   actualización y la primera instalación, sin esperar una versión nueva;
 * - `matchMedia('(display-mode: standalone)')` simulado para iOS instalado.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CONTENT_PROBE_DIR = path.join(REPO_ROOT, 'static', 'content');
const CONTENT_PROBE_FILE = path.join(CONTENT_PROBE_DIR, 'qa-cache-probe.txt');

export const CONTENT_PROBE_URL = '/content/qa-cache-probe.txt';
export const CONTENT_PROBE_BODY = 'qa-cache-probe-v1';
export const IOS_NOTICE_STORAGE_KEY = 'c1app:ios-install-notice:v1';
export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/** Crea el fixture público temporal de `/content/**` (solo durante el spec). */
export function ensureContentProbe(): void {
  fs.mkdirSync(CONTENT_PROBE_DIR, { recursive: true });
  fs.writeFileSync(CONTENT_PROBE_FILE, CONTENT_PROBE_BODY, 'utf8');
}

/** Borra el fixture temporal y el directorio si queda vacío. */
export function removeContentProbe(): void {
  try {
    fs.rmSync(CONTENT_PROBE_FILE, { force: true });
  } catch {
    /* best-effort */
  }
  try {
    if (fs.readdirSync(CONTENT_PROBE_DIR).length === 0) fs.rmdirSync(CONTENT_PROBE_DIR);
  } catch {
    /* puede no existir o tener otros ficheros */
  }
}

export function repoRoot(): string {
  return REPO_ROOT;
}

/** Espera a que el SW real esté activo y controlando la página. */
export async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      if (!('serviceWorker' in navigator)) return false;
      const registration = await navigator.serviceWorker.ready;
      return Boolean(registration.active);
    },
    undefined,
    { timeout: 20_000 },
  );
  try {
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, {
      timeout: 8_000,
    });
  } catch {
    // Primera carga sin controlador: recargar ya con el SW activo.
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, {
      timeout: 20_000,
    });
  }
}

export interface SwInfo {
  scope: string;
  scriptURL: string;
  state: string | null;
  controlled: boolean;
}

export async function swInfo(page: Page): Promise<SwInfo> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active ?? registration.waiting ?? registration.installing;
    return {
      scope: registration.scope,
      scriptURL: worker?.scriptURL ?? '',
      state: worker?.state ?? null,
      controlled: Boolean(navigator.serviceWorker.controller),
    };
  });
}

/** Pide al SW activo `GET_VERSION` o `GET_CACHE_NAMES` y devuelve la respuesta. */
export async function sendSwMessage(
  page: Page,
  messageType: 'GET_VERSION' | 'GET_CACHE_NAMES',
): Promise<Record<string, unknown>> {
  return page.evaluate(
    (type) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const container = navigator.serviceWorker;
        const onMessage = (event: MessageEvent): void => {
          const data: unknown = event.data;
          if (!data || typeof data !== 'object') return;
          const record = data as Record<string, unknown>;
          if (record.type === 'SW_VERSION' || record.type === 'SW_CACHE_NAMES') {
            window.clearTimeout(timer);
            container.removeEventListener('message', onMessage);
            resolve(record);
          }
        };
        const timer = window.setTimeout(() => {
          container.removeEventListener('message', onMessage);
          reject(new Error('Sin respuesta del service worker'));
        }, 8_000);
        container.addEventListener('message', onMessage);
        void container.ready
          .then((registration) => {
            const worker = registration.active ?? registration.waiting ?? registration.installing;
            if (!worker) {
              window.clearTimeout(timer);
              container.removeEventListener('message', onMessage);
              reject(new Error('Service worker no activo'));
              return;
            }
            worker.postMessage({ type });
          })
          .catch((error: unknown) => {
            window.clearTimeout(timer);
            container.removeEventListener('message', onMessage);
            reject(error instanceof Error ? error : new Error(String(error)));
          });
      }),
    messageType,
  );
}

export async function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await caches.keys()).sort());
}

export async function cacheEntries(page: Page, cacheName: string): Promise<string[]> {
  return page.evaluate(async (name) => {
    const cache = await caches.open(name);
    const requests = await cache.keys();
    return requests.map((request) => request.url);
  }, cacheName);
}

export interface CachedUrl {
  cache: string;
  url: string;
}

/** Todas las URLs de todas las cachés (para comprobar que no hay /api ni HTML). */
export async function allCachedUrls(page: Page): Promise<CachedUrl[]> {
  return page.evaluate(async () => {
    const names = await caches.keys();
    const result: Array<{ cache: string; url: string }> = [];
    for (const name of names) {
      const cache = await caches.open(name);
      const requests = await cache.keys();
      for (const request of requests) result.push({ cache: name, url: request.url });
    }
    return result;
  });
}

export async function cacheMatchExists(page: Page, url: string): Promise<boolean> {
  return page.evaluate(async (target) => Boolean(await caches.match(target)), url);
}

export async function readIosNoticeFlag(page: Page): Promise<string | null> {
  return page.evaluate((key) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }, IOS_NOTICE_STORAGE_KEY);
}

export interface FakeSwState {
  loads: number;
  skipWaiting: number;
  controllerChanges: number;
  registerCalls: number;
  messages: string[];
}

export interface FakeSwOptions {
  controller: boolean;
  waiting: boolean;
}

/**
 * SW falso para `/app/practice/session` + banner de update: `navigator.serviceWorker`
 * con `controller` (o null), `getRegistration()` que devuelve una registration
 * con `waiting` (postMessage registra `SKIP_WAITING`; si hay controller emite
 * `controllerchange` tras 50 ms) y `update()`. Los contadores/`loads` viven en
 * `sessionStorage` para sobrevivir a la recarga que provoca Restart.
 */
export async function installFakeServiceWorker(page: Page, options: FakeSwOptions): Promise<void> {
  await page.addInitScript((opts: FakeSwOptions) => {
    const KEY = '__pwaFakeSw';
    const defaults = (): FakeSwState => ({
      loads: 0,
      skipWaiting: 0,
      controllerChanges: 0,
      registerCalls: 0,
      messages: [],
    });
    const load = (): FakeSwState => {
      try {
        const raw = sessionStorage.getItem(KEY);
        if (!raw) return defaults();
        const parsed = JSON.parse(raw) as Partial<FakeSwState>;
        const base = defaults();
        return {
          loads: parsed.loads ?? base.loads,
          skipWaiting: parsed.skipWaiting ?? base.skipWaiting,
          controllerChanges: parsed.controllerChanges ?? base.controllerChanges,
          registerCalls: parsed.registerCalls ?? base.registerCalls,
          messages: parsed.messages ?? base.messages,
        };
      } catch {
        return defaults();
      }
    };
    const save = (state: FakeSwState): void => {
      try {
        sessionStorage.setItem(KEY, JSON.stringify(state));
      } catch {
        /* sin storage: los contadores no persisten */
      }
    };
    const state = load();
    state.loads += 1;
    save(state);

    const listeners: Record<string, Array<(event: Event) => void>> = {};
    const add = (type: string, callback: (event: Event) => void): void => {
      const list = listeners[type] ?? [];
      list.push(callback);
      listeners[type] = list;
    };
    const remove = (type: string, callback: (event: Event) => void): void => {
      const list = listeners[type];
      if (!list) return;
      const index = list.indexOf(callback);
      if (index >= 0) list.splice(index, 1);
    };
    const emit = (type: string): void => {
      for (const callback of [...(listeners[type] ?? [])]) callback(new Event(type));
    };

    const waitingWorker = {
      state: 'installed',
      postMessage: (message: unknown): void => {
        const rawType =
          message && typeof message === 'object' && 'type' in message
            ? (message as { type?: unknown }).type
            : undefined;
        const type = typeof rawType === 'string' ? rawType : '';
        if (type !== 'SKIP_WAITING') return;
        const current = load();
        current.skipWaiting += 1;
        current.messages.push(type);
        save(current);
        if (opts.controller) {
          window.setTimeout(() => {
            const next = load();
            next.controllerChanges += 1;
            save(next);
            emit('controllerchange');
          }, 50);
        }
      },
      addEventListener: (): void => undefined,
      removeEventListener: (): void => undefined,
    };
    const registration = {
      scope: `${window.location.origin}/`,
      active: null as unknown,
      waiting: opts.waiting ? waitingWorker : null,
      installing: null as unknown,
      addEventListener: (type: string, callback: (event: Event) => void): void => add(type, callback),
      removeEventListener: (type: string, callback: (event: Event) => void): void =>
        remove(type, callback),
      update: async (): Promise<void> => undefined,
    };
    const container = {
      controller: opts.controller ? { state: 'activated' } : null,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
      register: async () => {
        const current = load();
        current.registerCalls += 1;
        save(current);
        return registration;
      },
      addEventListener: (type: string, callback: (event: Event) => void): void => add(type, callback),
      removeEventListener: (type: string, callback: (event: Event) => void): void =>
        remove(type, callback),
    };
    try {
      Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    } catch {
      /* si no se puede, el test verá el SW real */
    }
    const host = window as unknown as {
      __pwaFake?: { emit: (type: string) => void };
    };
    host.__pwaFake = { emit };
  }, options);
}

export async function readFakeSwState(page: Page): Promise<FakeSwState> {
  return page.evaluate(() => {
    const empty: FakeSwState = {
      loads: 0,
      skipWaiting: 0,
      controllerChanges: 0,
      registerCalls: 0,
      messages: [],
    };
    try {
      const raw = sessionStorage.getItem('__pwaFakeSw');
      if (!raw) return empty;
      const parsed = JSON.parse(raw) as Partial<FakeSwState>;
      return {
        loads: parsed.loads ?? empty.loads,
        skipWaiting: parsed.skipWaiting ?? empty.skipWaiting,
        controllerChanges: parsed.controllerChanges ?? empty.controllerChanges,
        registerCalls: parsed.registerCalls ?? empty.registerCalls,
        messages: parsed.messages ?? empty.messages,
      };
    } catch {
      return empty;
    }
  });
}

export async function emitFakeControllerChange(page: Page): Promise<void> {
  await page.evaluate(() => {
    const host = window as unknown as {
      __pwaFake?: { emit: (type: string) => void };
    };
    host.__pwaFake?.emit('controllerchange');
  });
}

/** Simula iOS instalado: `matchMedia('(display-mode: standalone)')` → true. */
export async function installStandaloneMatchMedia(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string): MediaQueryList => {
      if (query.includes('display-mode: standalone')) {
        return {
          matches: true,
          media: query,
          onchange: null,
          addListener: (): void => undefined,
          removeListener: (): void => undefined,
          addEventListener: (): void => undefined,
          removeEventListener: (): void => undefined,
          dispatchEvent: (): boolean => true,
        } as unknown as MediaQueryList;
      }
      return original(query);
    };
  });
}
