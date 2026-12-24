import type { Page } from '@playwright/test';

/**
 * Helpers H-205 PR3 para inspeccionar IndexedDB/CacheStorage **sin importar
 * módulos de la app**: el e2e offline corre contra `pnpm build` (no existe
 * `/src/...`), así que se usa el API nativo de IndexedDB. La base de usuario es
 * `c1app-<userId>` (stores: `outbox`, `learnerItems`, `queue`, `encounters`,
 * `attempts`, `rejected`, …) y `c1app-meta` (store `meta`: `user:<id>`,
 * `lastUser`, `pendingRevoke:<id>`, `lost:<id>`).
 */

export interface MetaUser {
  key: string;
  kind: 'user';
  userId: string;
  role: string;
  displayName: string;
  lastValidatedAt: number;
  offlineUntil: number;
  [key: string]: unknown;
}

export async function idbGetAll<T>(page: Page, dbName: string, store: string): Promise<T[]> {
  const rows = await page.evaluate(
    async ({ dbName, store }) => {
      return await new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error ?? new Error(`open ${dbName}`));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(store, 'readonly');
            const request = tx.objectStore(store).getAll();
            request.onsuccess = () => {
              const rows = request.result as unknown[];
              db.close();
              resolve(rows);
            };
            request.onerror = () => {
              db.close();
              reject(request.error ?? new Error(`getAll ${store}`));
            };
          } catch (error) {
            db.close();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
      });
    },
    { dbName, store },
  );
  return rows as T[];
}

export async function idbGet<T>(
  page: Page,
  dbName: string,
  store: string,
  key: string,
): Promise<T | undefined> {
  const value = await page.evaluate(
    async ({ dbName, store, key }) => {
      return await new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error ?? new Error(`open ${dbName}`));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(store, 'readonly');
            const request = tx.objectStore(store).get(key);
            request.onsuccess = () => {
              const value = request.result as unknown;
              db.close();
              resolve(value);
            };
            request.onerror = () => {
              db.close();
              reject(request.error ?? new Error(`get ${store}`));
            };
          } catch (error) {
            db.close();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
      });
    },
    { dbName, store, key },
  );
  return value as T | undefined;
}

export async function idbPut(
  page: Page,
  dbName: string,
  store: string,
  value: Record<string, unknown>,
): Promise<void> {
  await page.evaluate(
    async ({ dbName, store, value }) => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(dbName);
        open.onerror = () => reject(open.error ?? new Error(`open ${dbName}`));
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).put(value);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error ?? new Error(`put ${store}`));
            };
          } catch (error) {
            db.close();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        };
      });
    },
    { dbName, store, value },
  );
}

export async function metaGet<T>(page: Page, key: string): Promise<T | undefined> {
  return await idbGet<T>(page, 'c1app-meta', 'meta', key);
}

export async function metaPut(page: Page, value: Record<string, unknown>): Promise<void> {
  await idbPut(page, 'c1app-meta', 'meta', value);
}

export async function offlineIdentity(
  page: Page,
): Promise<{ userId: string; meta: MetaUser }> {
  const lastUser = await metaGet<{ userId?: string }>(page, 'lastUser');
  const userId = lastUser?.userId;
  if (!userId) throw new Error('c1app-meta sin lastUser: no hay sesión local');
  const meta = await metaGet<MetaUser>(page, `user:${userId}`);
  if (!meta) throw new Error(`c1app-meta sin user:${userId}`);
  return { userId, meta };
}

export async function setUserMetaTimes(
  page: Page,
  userId: string,
  times: { lastValidatedAt?: number; offlineUntil?: number },
): Promise<void> {
  const meta = await metaGet<MetaUser>(page, `user:${userId}`);
  if (!meta) throw new Error(`c1app-meta sin user:${userId}`);
  await metaPut(page, { ...meta, ...times });
}

export async function indexedDbNames(page: Page): Promise<string[]> {
  return await page.evaluate(async () => {
    const databases = await indexedDB.databases();
    return databases.map((db) => db.name ?? '').filter(Boolean);
  });
}

export async function cacheKeys(page: Page): Promise<string[]> {
  return await page.evaluate(async () => {
    if (typeof caches === 'undefined') return [];
    return await caches.keys();
  });
}
