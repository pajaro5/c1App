import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import { fetchAttemptsDb, syncUserIdForEmail } from './helpers/sync-db';

/**
 * H-205 PR2 · Cliente offline (Dexie por usuario `c1app-<user_id>`, outbox,
 * motor push→pull y estado/errores visibles en Account) con IndexedDB y API
 * reales contra `pnpm dev`.
 *
 * Se importan los módulos cliente reales en dev
 * (`/src/lib/client/db.ts` y `/src/lib/client/sync.ts`; Vite sirve TS) y se
 * usan las funciones públicas del motor (`enqueueSyncMutation`,
 * `requestSync`, `syncStatus`) tal como las usará PR3. Los 401 se simulan
 * interceptando la ruta de push (`/api/v1/sync/push`) con `application/problem+json`:
 * `session_expired` conserva la cola en `c1app-<id>`; `session_revoked` borra
 * la base, anota las respuestas perdidas en `c1app-meta`, redirige a
 * `/sign-in` y `#sync-lost` aparece al volver a entrar.
 *
 * Sin ítems ni claves: los intentos usan ids de ítems del learner e2e y textos
 * sintéticos del estudiante.
 */

const SYNC_MODULE = '/src/lib/client/sync.ts';
const DB_MODULE = '/src/lib/client/db.ts';

interface SyncStatusSnapshot {
  state: string;
  pending: number;
  rejected: number;
  lost: number;
  lastSyncAt: number | null;
  error: string | null;
}

interface SyncModule {
  enqueueSyncMutation(input: { type: string; payload: unknown; occurredAt?: string }): Promise<unknown>;
  requestSync(reason?: string): Promise<void>;
  syncStatus: { get(): SyncStatusSnapshot };
}

interface DbModule {
  getLastUserId(): Promise<string | null>;
  getCachedLearnerItems(userId?: string): Promise<Array<{ id: string; masteryState?: string }>>;
  listOutbox(userId?: string): Promise<Array<{ mutation_id: string; type: string }>>;
  listRejectedAnswers(
    userId?: string,
  ): Promise<Array<{ mutation_id: string; type: string; reason: string; occurred_at: string }>>;
  getLostAnswers(userId: string): Promise<number>;
}

interface CachedItem {
  id: string;
  masteryState?: string;
}

async function loadSync(page: Page): Promise<void> {
  await page.evaluate(async (path) => {
    await import(/* @vite-ignore */ path);
  }, SYNC_MODULE);
}

async function lastUserId(page: Page): Promise<string | null> {
  return page.evaluate(async (path) => {
    const db = (await import(/* @vite-ignore */ path)) as DbModule;
    return db.getLastUserId();
  }, DB_MODULE);
}

async function cachedItems(page: Page, userId: string): Promise<CachedItem[]> {
  return page.evaluate(
    async ({ path, id }) => {
      const db = (await import(/* @vite-ignore */ path)) as DbModule;
      return db.getCachedLearnerItems(id);
    },
    { path: DB_MODULE, id: userId },
  );
}

async function outbox(page: Page, userId?: string): Promise<Array<{ mutation_id: string; type: string }>> {
  return page.evaluate(
    async ({ path, id }) => {
      const db = (await import(/* @vite-ignore */ path)) as DbModule;
      return db.listOutbox(id);
    },
    { path: DB_MODULE, id: userId },
  );
}

async function rejected(page: Page, userId?: string) {
  return page.evaluate(
    async ({ path, id }) => {
      const db = (await import(/* @vite-ignore */ path)) as DbModule;
      return db.listRejectedAnswers(id);
    },
    { path: DB_MODULE, id: userId },
  );
}

async function lostAnswers(page: Page, userId: string): Promise<number> {
  return page.evaluate(
    async ({ path, id }) => {
      const db = (await import(/* @vite-ignore */ path)) as DbModule;
      return db.getLostAnswers(id);
    },
    { path: DB_MODULE, id: userId },
  );
}

async function indexedDbNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (typeof indexedDB.databases !== 'function') return [];
    const databases = await indexedDB.databases();
    return databases.map((entry) => entry.name ?? '').filter(Boolean);
  });
}

async function syncState(page: Page): Promise<SyncStatusSnapshot> {
  return page.evaluate(async (path) => {
    const sync = (await import(/* @vite-ignore */ path)) as SyncModule;
    return sync.syncStatus.get();
  }, SYNC_MODULE);
}

async function requestSync(page: Page, reason = 'manual'): Promise<void> {
  await page.evaluate(
    async ({ path, why }) => {
      const sync = (await import(/* @vite-ignore */ path)) as SyncModule;
      await sync.requestSync(why);
    },
    { path: SYNC_MODULE, why: reason },
  );
}

async function enqueueAttempt(page: Page, itemId: string, occurredAt: string): Promise<void> {
  await page.evaluate(
    async ({ path, item, at }) => {
      const sync = (await import(/* @vite-ignore */ path)) as SyncModule;
      await sync.enqueueSyncMutation({
        type: 'attempt.recorded',
        occurredAt: at,
        payload: {
          attempt: {
            id: crypto.randomUUID(),
            learner_item_id: item,
            activity_type: 'multiple_choice',
            family: 'recognition',
            exam_part: 'RUE1',
            subskill_codes: ['RUE1.PHRV'],
            response: '0',
            result: { correct: true },
            occurred_at: at,
          },
        },
      });
    },
    { path: SYNC_MODULE, item: itemId, at: occurredAt },
  );
}

async function openAccountSynced(page: Page): Promise<void> {
  await page.goto('/account');
  await settleUi(page);
  const section = page.locator('#account-sync');
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('data-sync-state', 'synced', { timeout: 25_000 });
  await expect(page.locator('#sync-status')).toHaveText('Everything is synced.');
}

async function completeLearner(page: Page, label: string): Promise<{ email: string; userId: string }> {
  const email = await createInvitedAccount('learner', label);
  await completeBlock1ToToday(page, email);
  await settleUi(page);
  return { email, userId: await syncUserIdForEmail(email) };
}

function problem(code: 'session_expired' | 'session_revoked', status = 401): string {
  return JSON.stringify({
    type: 'about:blank',
    title: code === 'session_revoked' ? 'Session revoked' : 'Session expired',
    status,
    code,
  });
}

test.afterAll(async () => {
  await cleanupE2eAccounts();
});

test.describe('H-205 PR2 · cliente Dexie/outbox/sync', () => {
  test('Dexie por usuario: outbox/cola de A no la ve B; A vuelve y sube; estado en Account; axe 320–1920', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const { email: emailA, userId: userIdA } = await completeLearner(page, 'sync-client-a');
    await openAccountSynced(page);
    expect(await lastUserId(page), 'lastUser = A').toBe(userIdA);
    const itemsA = await cachedItems(page, userIdA);
    expect(itemsA.length, 'pull cacheó los ítems de A en Dexie').toBeGreaterThan(0);
    const item = itemsA.find((candidate) => candidate.masteryState === 'recognized');
    if (!item) throw new Error('Sin ítem recognized en la caché de Dexie');

    // Encolar + sincronizar (push→pull) con API real.
    const at1 = new Date().toISOString();
    await enqueueAttempt(page, item.id, at1);
    expect((await outbox(page)).length, '1 en outbox antes de sincronizar').toBe(1);
    await requestSync(page);
    expect((await outbox(page)).length, 'outbox vacía tras sync').toBe(0);
    expect((await fetchAttemptsDb(emailA)).length, 'el servidor recibió el intento').toBe(1);
    expect((await cachedItems(page, userIdA)).length, 'la caché tiene ítems').toBeGreaterThan(0);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced');
    await expect(page.locator('#sync-status')).toHaveText('Everything is synced.');
    expect((await syncState(page)).state, 'syncStatus = synced').toBe('synced');
    await expect(page.locator('#sync-rejected')).toHaveCount(0);

    // Offline: la mutación queda en la outbox de A; al volver la red se sube.
    await context.setOffline(true);
    const at2 = new Date(Date.now() + 1000).toISOString();
    await enqueueAttempt(page, item.id, at2);
    await requestSync(page);
    expect((await outbox(page, userIdA)).length, 'pendiente en outbox offline').toBe(1);
    expect((await syncState(page)).state, 'estado offline').toBe('offline');
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'offline');
    await expect(page.locator('#sync-status')).toHaveText(
      "You're offline. Saved answers will sync when you reconnect.",
    );
    expect((await fetchAttemptsDb(emailA)).length, 'sin red no llega al servidor').toBe(1);
    await context.setOffline(false);
    await requestSync(page);
    expect((await outbox(page, userIdA)).length, 'al volver la red se vacía').toBe(0);
    expect((await fetchAttemptsDb(emailA)).length, 'el servidor recibió el 2.º intento').toBe(2);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced');
    expect((await syncState(page)).state, 'synced tras reconectar').toBe('synced');

    // Responsive/axe de Account con la sección de sync.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/account con sync');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/account con sync @${width}`);
      }
    }
    await setViewport(page, 1280);

    // --- B: otra cuenta no ve ni sube lo de A ---
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const emailB = await createInvitedAccount('learner', 'sync-client-b');
    await signInWithMagicLink(page, emailB);
    await expect(page).toHaveURL(/\/app$/);
    const userIdB = await syncUserIdForEmail(emailB);
    await openAccountSynced(page);
    expect(await lastUserId(page), 'lastUser = B').toBe(userIdB);
    expect(await outbox(page), 'B no ve la outbox de A').toEqual([]);
    expect(await rejected(page), 'B no ve rechazados de A').toEqual([]);
    expect(await cachedItems(page, userIdB), 'B no ve ítems de A').toEqual([]);
    expect((await fetchAttemptsDb(emailB)).length, 'B no tiene intentos').toBe(0);
    expect(await lostAnswers(page, userIdB), 'B sin perdidos').toBe(0);
    const dbsAfterB = await indexedDbNames(page);
    expect(dbsAfterB, 'base de A intacta y base de B creada').toEqual(
      expect.arrayContaining([`c1app-${userIdA}`, `c1app-${userIdB}`]),
    );

    // --- A vuelve: su base sigue y sube lo nuevo; lo de B no aparece en A ---
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    await signInWithMagicLink(page, emailA);
    await expect(page).toHaveURL(/\/app$/);
    await openAccountSynced(page);
    expect(await lastUserId(page), 'lastUser = A de nuevo').toBe(userIdA);
    expect(await indexedDbNames(page), 'base de A recuperada').toContain(`c1app-${userIdA}`);
    expect((await cachedItems(page, userIdA)).length, 'A conserva su caché').toBeGreaterThan(0);
    expect((await outbox(page, userIdA)).length, 'A sin pendientes').toBe(0);
    const at3 = new Date(Date.now() + 2000).toISOString();
    await enqueueAttempt(page, item.id, at3);
    await requestSync(page);
    const attemptsA = await fetchAttemptsDb(emailA);
    expect(attemptsA.length, 'A sube lo suyo (3) y nada de B').toBe(3);
    expect(attemptsA.every((row) => row.learnerItemId === item.id), 'intentos de A en su ítem').toBe(
      true,
    );
    expect((await fetchAttemptsDb(emailB)).length, 'B sigue sin intentos').toBe(0);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced');
  });

  test('401 session_expired conserva la cola; session_revoked borra la base local, anota lost, redirige y #sync-lost en Account', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const { email, userId } = await completeLearner(page, 'sync-client-auth');
    await openAccountSynced(page);
    const items = await cachedItems(page, userId);
    const item = items.find((candidate) => candidate.masteryState === 'recognized');
    if (!item) throw new Error('Sin ítem recognized en Dexie');

    // --- 401 session_expired: la cola se conserva; al quitar el 401 se sube ---
    await page.route('**/api/v1/sync/push', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/problem+json',
        body: problem('session_expired'),
      });
    });
    const at1 = new Date(Date.now() + 1000).toISOString();
    await enqueueAttempt(page, item.id, at1);
    await loadSync(page);
    await requestSync(page);
    expect((await outbox(page, userId)).length, 'expired: cola intacta').toBe(1);
    expect((await syncState(page)).state, 'estado expired').toBe('expired');
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'expired');
    await expect(page.locator('#sync-status')).toHaveText(
      'Your session has expired. Sign in again to sync your answers. Answers saved on this device are kept.',
    );
    expect(await indexedDbNames(page), 'expired no borra la base').toContain(`c1app-${userId}`);
    expect((await cachedItems(page, userId)).length, 'expired conserva la caché').toBeGreaterThan(0);
    expect((await fetchAttemptsDb(email)).length, 'expired no sube nada').toBe(0);
    await expect(page).toHaveURL(/\/account/);
    await page.unroute('**/api/v1/sync/push');
    await requestSync(page);
    expect((await outbox(page, userId)).length, 'tras quitar el 401 se sube').toBe(0);
    expect((await fetchAttemptsDb(email)).length, 'el intento llega al servidor').toBe(1);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced');

    // --- 401 session_revoked: borra c1app-<id>, lost en c1app-meta, /sign-in ---
    await page.route('**/api/v1/sync/push', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/problem+json',
        body: problem('session_revoked'),
      });
    });
    const at2 = new Date(Date.now() + 2000).toISOString();
    await enqueueAttempt(page, item.id, at2);
    await requestSync(page);
    await expect(page).toHaveURL(/\/sign-in/, { timeout: 20_000 });
    await settleUi(page);
    const dbsAfterRevoked = await indexedDbNames(page);
    expect(dbsAfterRevoked, 'revoked borra c1app-<id>').not.toContain(`c1app-${userId}`);
    expect(await lostAnswers(page, userId), 'lost = 1 respuesta pendiente').toBe(1);
    expect((await fetchAttemptsDb(email)).length, 'revoked no sube la pendiente').toBe(1);
    await page.unroute('**/api/v1/sync/push');

    // Al volver a entrar: #sync-lost con el aviso, Got it lo descarta y persiste.
    await signInWithMagicLink(page, email);
    await expect(page).toHaveURL(/\/app$/);
    await page.goto('/account');
    await settleUi(page);
    const section = page.locator('#account-sync');
    await expect(section).toBeVisible();
    await expect(section).toHaveAttribute('data-sync-state', 'synced', { timeout: 25_000 });
    const lost = page.locator('#sync-lost');
    await expect(lost).toBeVisible();
    await expect(lost).toContainText("Some answers weren't sent");
    await expect(lost).toContainText("1 answer couldn't be sent.");
    await expect(page.getByRole('button', { name: 'Got it', exact: true })).toBeVisible();
    for (const width of [320, 390, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Account con #sync-lost');
      if (width === 390 || width === 1280) {
        await expectNoAxeViolations(page, `Account con #sync-lost @${width}`);
      }
    }
    await setViewport(page, 1280);
    await page.locator('#sync-lost-dismiss').click();
    await expect(lost).toHaveCount(0);
    expect(await lostAnswers(page, userId), 'Got it limpia lost').toBe(0);
    await page.reload();
    await settleUi(page);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced', {
      timeout: 25_000,
    });
    await expect(page.locator('#sync-lost')).toHaveCount(0);
    expect((await outbox(page, userId)).length, 'sin pendientes tras re-login').toBe(0);
  });

  test('rechazado sale de la cola y queda visible/persistente en #sync-rejected; estados offline/online; axe 320–1920', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const { email, userId } = await completeLearner(page, 'sync-client-rejected');
    await openAccountSynced(page);
    const items = await cachedItems(page, userId);
    const item = items.find((candidate) => candidate.masteryState === 'recognized');
    if (!item) throw new Error('Sin ítem recognized en Dexie');

    // FE sobre un ítem que no está `captured` → el servidor lo rechaza.
    const answerText = 'A test answer that was not sent.';
    await page.evaluate(
      async ({ path, itemId, at, text }) => {
        const sync = (await import(/* @vite-ignore */ path)) as SyncModule;
        await sync.enqueueSyncMutation({
          type: 'first_encounter.completed',
          occurredAt: at,
          payload: {
            attempt_id: crypto.randomUUID(),
            learner_item_id: itemId,
            now_you: text,
            now_you_attempts: 1,
            copied: false,
            personal_sentence: text,
            latency_ms: 5000,
            occurred_at: at,
          },
        });
      },
      { path: SYNC_MODULE, itemId: item.id, at: new Date().toISOString(), text: answerText },
    );
    await requestSync(page);
    expect((await outbox(page, userId)).length, 'el rechazado sale de la outbox').toBe(0);
    const rejectedRows = await rejected(page, userId);
    expect(rejectedRows.length, 'rechazado guardado en Dexie').toBe(1);
    expect(rejectedRows[0]?.type, 'tipo del rechazado').toBe('first_encounter.completed');
    expect((await fetchAttemptsDb(email)).length, 'un rechazado no crea intento').toBe(0);
    expect((await syncState(page)).rejected, 'syncStatus.rejected = 1').toBe(1);

    // Visible en Account, con texto del estudiante y motivo legible (sin códigos).
    await openAccountSynced(page);
    const rejectedBox = page.locator('#sync-rejected');
    await expect(rejectedBox).toBeVisible();
    await expect(rejectedBox.locator('#sync-rejected-title')).toHaveText('Answers not sent');
    const rows = rejectedBox.locator('li.account__sync-rejected-item');
    await expect(rows).toHaveCount(1);
    const rowText = (await rows.first().innerText()).replace(/\s+/g, ' ');
    expect(rowText, 'tipo legible').toContain('First encounter');
    expect(rowText, 'texto de la respuesta del estudiante').toContain(answerText);
    expect(rowText, 'motivo legible').toMatch(
      /didn't fit the item's current state|isn't available|wasn't accepted|isn't supported/,
    );
    expect(rowText, 'sin códigos internos').not.toMatch(/invalid_transition|item_not_found|unsupported_type|rejected/);

    // Persiste al recargar y tras otro sync.
    await page.reload();
    await settleUi(page);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced', {
      timeout: 25_000,
    });
    await expect(page.locator('#sync-rejected')).toBeVisible();
    await expect(page.locator('li.account__sync-rejected-item')).toHaveCount(1);
    expect((await rejected(page, userId)).length, 'rechazado persiste en Dexie').toBe(1);

    // Responsive/axe de Account con rechazados.
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'Account con #sync-rejected');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `Account con #sync-rejected @${width}`);
      }
    }
    await setViewport(page, 1280);

    // Estados offline/online en el indicador (sin datos pendientes).
    await context.setOffline(true);
    await requestSync(page);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'offline');
    await expect(page.locator('#sync-status')).toHaveText(
      "You're offline. Saved answers will sync when you reconnect.",
    );
    await context.setOffline(false);
    await requestSync(page);
    await expect(page.locator('#account-sync')).toHaveAttribute('data-sync-state', 'synced');
    await expect(page.locator('#sync-status')).toHaveText('Everything is synced.');
    await expect(page.locator('#sync-rejected')).toBeVisible();
  });
});
