import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  assertEncountersImported,
  pickMetaphorCards,
  seedCapturedEncounters,
} from './helpers/encounter-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
  cacheKeys,
  idbGet,
  idbGetAll,
  indexedDbNames,
  metaGet,
  offlineIdentity,
  setUserMetaTimes,
} from './helpers/offline-browser';
import { makeOnlyReviewsDue, makePendingProductionItem } from './helpers/offline-db';
import { answerCurrentActivity, loadEncounterCards } from './helpers/practice';
import {
  fetchAttemptsDb,
  fetchLearnerItemsDb,
  fetchPracticeSessionsDb,
  fetchReviewLogsDb,
  localDayInBogota,
  seedPracticeStates,
} from './helpers/practice-db';
import { sessionCountForEmail } from './helpers/security-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-205 PR3 · offline real contra **build** (`pnpm build` + servidor 4173).
 *
 * En dev el shell offline no hidrata (los módulos de Vite no se cachean), así
 * que este spec es **build-only**: sin `E2E_OFFLINE_BUILD=1` se salta y
 * `pnpm test:e2e`/CI en dev siguen verdes. Receta:
 *
 *   pnpm build
 *   PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173 \
 *     ORIGIN=http://localhost:4173 AUTH_TRUST_HOST=true node build
 *   E2E_BASE_URL=http://localhost:4173 E2E_OFFLINE_BUILD=1 \
 *     pnpm exec playwright test tests/e2e/h205-offline.e2e.ts
 *
 * Fixture controlada (H-204/H-207): learner con bloque 1 completo al que se
 * dejan vencidos solo los ítems elegidos (`makeOnlyReviewsDue`): un
 * `write_definition` (production → pending evaluation) y/o un `noticed` (MC);
 * la cola siembra además 4 FirstEncounter (RN-01). Online `/app/today` cachea
 * el bundle (`html[data-offline-bundle]`), se recarga para que el SW controle y
 * se apaga la red (`context.setOffline`).
 *
 * 1. Today local → práctica offline (MC determinista + production pending + FE)
 *    → cierre con `.session-close__pending` y `session.completed`; la pending
 *    **no toca FSRS local**; al volver online push/pull evalúa fake (mismo id,
 *    `pendingEvaluation:false`, `evaluation.evaluator='fake'`), el estado local
 *    coincide con el del servidor, `review_logs`/`practice_sessions` cerradas,
 *    outbox vacío.
 * 2. 3/7 días: mutando `c1app-meta` (`lastValidatedAt`/`offlineUntil`) aparecen
 *    `#offline-backup-notice` y `#offline-expired`; expirado no hay CTA y
 *    `/app/practice/session` queda bloqueada; Progress/Account siguen locales; directo
 *    a `/offline-shell`/`/admin` → shell genérico.
 * 3. Cierre offline con 1 pendiente: Stay signed in/Cancel conservan la base;
 *    borrar exige `DELETE`; guarda `pendingRevoke`, borra `c1app-<id>`, avisa
 *    por BroadcastChannel a otra pestaña (→ `/sign-in`), no deja cachés del
 *    usuario; al volver online se revoca la sesión (`/api/v1/me` 401
 *    `session_revoked`, 0 sesiones) y se limpia `pendingRevoke`.
 *
 * axe/overflow 320–1920 en las vistas locales. Limpieza: cuentas e2e y sus
 * sesiones/bases; `c1` sin datos de prueba. Sin ítems/claves copiados: C-08 se
 * lee en runtime con `loadEncounterCards`.
 */

const BUILD_ONLY = !process.env.E2E_OFFLINE_BUILD;
const DAY = 24 * 3600_000;

test.describe('H-205 PR3 · offline real (build)', () => {
  test.skip(BUILD_ONLY, 'requiere build + servidor 4173 y E2E_OFFLINE_BUILD=1 (ver README)');

  test.beforeAll(async () => {
    await assertEncountersImported();
  });

  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  /** Online: espera a que el bundle quede cacheado y el SW controle. */
  async function seedOnline(page: Page): Promise<void> {
    // Al entrar en Today se refresca el bundle (cola/fichas ya preparadas en
    // BD); se espera la respuesta para no cachear el bundle anterior.
    const bundleRefresh = page
      .waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/sync/offline-session') && response.status() === 200,
        { timeout: 20_000 },
      )
      .catch(() => null);
    await page.goto('/app/today');
    await bundleRefresh;
    await page.waitForFunction(
      () => Boolean(document.documentElement.dataset.offlineBundle),
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
    await settleUi(page);
    // Reload para que el SW recién instalado controle la página.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await page.reload();
      await page.waitForLoadState('networkidle', { timeout: 2_000 }).catch(() => undefined);
      const controlled = await page
        .waitForFunction(() => Boolean(navigator.serviceWorker?.controller), undefined, {
          timeout: 10_000,
        })
        .then(() => true)
        .catch(() => false);
      if (controlled) break;
    }
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)), {
        timeout: 15_000,
      })
      .toBe(true);
    await settleUi(page);
  }

  type TurnKind = 'activity' | 'encounter' | 'close' | 'blocked' | 'pending';

  async function waitTurn(page: Page): Promise<TurnKind> {
    await expect
      .poll(
        async () => {
          if (await page.locator('#session-close-title').isVisible().catch(() => false)) {
            return 'close';
          }
          if ((await page.locator('article.first-encounter').count()) > 0) return 'encounter';
          if ((await page.locator('article.activity').count()) > 0) return 'activity';
          if (await page.locator('#offline-practice-blocked').isVisible().catch(() => false)) {
            return 'blocked';
          }
          return 'pending';
        },
        { timeout: 30_000 },
      )
      .not.toBe('pending');
    if (await page.locator('#session-close-title').isVisible().catch(() => false)) return 'close';
    if ((await page.locator('article.first-encounter').count()) > 0) return 'encounter';
    if ((await page.locator('article.activity').count()) > 0) return 'activity';
    return 'blocked';
  }

  /**
   * Responde la sesión offline completa: actividades deterministas con el
   * helper de H-204 (mismo componente/ids), `write_definition` con feedback
   * "Saved for checking" (pending) y FirstEncounter con el lema aceptado de
   * C-08. Termina cuando aparece el cierre.
   */
  async function answerOfflineSession(
    page: Page,
    options: { productionText?: string } = {},
  ): Promise<{ productionPending: number }> {
    const cards = loadEncounterCards();
    let productionPending = 0;
    for (let guard = 0; guard < 25; guard += 1) {
      const kind = await waitTurn(page);
      if (kind === 'close') return { productionPending };
      if (kind === 'blocked') throw new Error('La práctica offline quedó bloqueada antes del cierre');
      if (kind === 'activity') {
        const article = page.locator('article.activity');
        const activity = (await article.getAttribute('data-activity')) ?? '';
        if (activity === 'write_definition') {
          await article
            .getByLabel('Your answer', { exact: true })
            .fill(options.productionText ?? 'A test answer that was not sent.');
          await article.getByRole('button', { name: 'Check', exact: true }).click();
          const feedback = page.locator('#practice-feedback');
          await expect(feedback, 'feedback pending en la actividad').toBeVisible();
          await expect(feedback.locator('.alert__title')).toHaveText('Saved for checking');
          await expect(feedback).toContainText(
            "This answer is saved on this device. It will be checked when you're back online.",
          );
          productionPending += 1;
          await feedback.locator('button[type="submit"]').click();
        } else {
          await answerCurrentActivity(page, cards);
          const feedback = page.locator('.activity__feedback');
          await expect(feedback).toBeVisible();
          await feedback.locator('button[type="submit"]').click();
        }
        continue;
      }
      // FirstEncounter: acierto con el primer lema aceptado (leído de C-08 en runtime).
      const article = page.locator('article.first-encounter');
      const cardId = (await article.getAttribute('data-card-id')) ?? '';
      const card = cards.get(cardId);
      if (!card) throw new Error(`Ficha C-08 desconocida en offline: ${cardId}`);
      const accepted = (card.now_you.accepted_lemmas[0] ?? '').trim();
      if (!accepted) throw new Error(`${cardId}: C-08 sin lema aceptado`);
      await page.locator('#encounter-answer').fill(accepted);
      await page.locator('#encounter-submit').click();
      // Solo hay 1 FE (el captured sembrado); al completarlo se pasa al cierre.
      // Se espera directamente al título de cierre (el feedback/avance es local).
      await expect(page.locator('#session-close-title')).toBeVisible({ timeout: 20_000 });
    }
    throw new Error('La sesión offline no llegó al cierre');
  }

  /** Cierre offline: marca chunk si hay movedUp, comprueba pending y pulsa Finish. */
  async function finishOfflineClose(
    page: Page,
    expectations: { pending: boolean },
  ): Promise<void> {
    await expect(page.locator('#session-close-title')).toBeVisible();
    if (expectations.pending) {
      await expect(page.locator('.session-close__pending')).toContainText(
        'One answer is still being checked.',
      );
    }
    const chunk = page.locator('input[name="chunkId"]');
    if ((await chunk.count()) > 0) await chunk.first().check();
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await expect(page.locator('#offline-today')).toBeVisible();
  }

  async function expectOfflineTodayLocal(
    page: Page,
    state: 'done' | 'in_progress' | 'ready' | 'expired',
  ): Promise<void> {
    await expect(page.locator('#offline-today')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-session-card')).toHaveAttribute(
      'data-session-state',
      state,
    );
  }

  test('offline real: Today/práctica local, production pending sin tocar FSRS, cierre con session.completed; al volver online se evalúa fake y el estado local = servidor', async ({
    page,
    context,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'h205-offline-sync');
    await completeBlock1ToToday(page, email);
    const seeded = await seedPracticeStates(email);
    // Historial válido para el replay §4: 2 cued_recall good en 2 días locales
    // (D1/D2) sobre el ítem placement → produced_cued; la producción pending de
    // hoy se evalúa (good) y se rehace.
    await makePendingProductionItem(email, seeded.producedFree.itemId);
    await makeOnlyReviewsDue(email, [seeded.noticed[0]!.itemId, seeded.producedFree.itemId]);
    const captured = await pickMetaphorCards(1, { email });
    if (captured.length === 0) throw new Error('Sin ficha C-08 con metáfora');
    await seedCapturedEncounters(email, captured);

    await seedOnline(page);
    const { userId } = await offlineIdentity(page);

    await context.setOffline(true);
    await page.goto('/app/today');
    await expectOfflineTodayLocal(page, 'in_progress');
    await expect(page.locator('#offline-start-session')).toBeVisible();
    const startLabel = (await page.locator('#offline-start-session').innerText()).trim();
    expect(startLabel, 'CTA de sesión local').toMatch(/Start today's session|Continue today's session/);

    // Snapshot local de los ítems antes de practicar: la producción pending no
    // debe cambiarFSRS; la actividad determinista sí aplica su outcome.
    const dbBefore = await fetchLearnerItemsDb(email);
    const producedBefore = dbBefore.find((item) => item.cardId === seeded.producedFree.cardId);
    const noticedBefore = dbBefore.find((item) => item.cardId === seeded.noticed[0]!.cardId);
    if (!producedBefore || !noticedBefore) throw new Error('Faltan ítems sembrados en la BD');
    const localBefore = await Promise.all([
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', producedBefore.itemId),
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', noticedBefore.itemId),
    ]);
    expect(localBefore[0], 'ítem production cacheado en Dexie').toBeTruthy();
    expect(localBefore[1], 'ítem noticed cacheado en Dexie').toBeTruthy();

    await page.locator('#offline-start-session').click();
    await expect(page).toHaveURL(/\/app\/practice\/session$/);
    await expect(page.locator('#offline-practice')).toBeVisible({ timeout: 30_000 });
    const answered = await answerOfflineSession(page);
    expect(answered.productionPending, '1 turno production pending').toBe(1);

    // La pending NO tocó FSRS local; la determinista sí.
    const localAfterAnswer = await Promise.all([
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', producedBefore.itemId),
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', noticedBefore.itemId),
    ]);
    expect(
      JSON.stringify(localAfterAnswer[0]),
      'pending: registro local intacto antes de sincronizar',
    ).toBe(JSON.stringify(localBefore[0]));
    expect(
      JSON.stringify(localAfterAnswer[1]),
      'actividad determinista: outcome aplicado en local',
    ).not.toBe(JSON.stringify(localBefore[1]));

    // Outbox antes de cerrar: MC + production pending + N FE; sin session.completed.
    const outboxBeforeClose = await idbGetAll<{
      mutation_id: string;
      type: string;
      payload?: {
        attempt?: { id?: string; result?: unknown; activity_type?: string };
      };
    }>(page, `c1app-${userId}`, 'outbox');
    const pendingAttempts = outboxBeforeClose.filter(
      (entry) =>
        entry.type === 'attempt.recorded' &&
        entry.payload?.attempt?.activity_type === 'write_definition',
    );
    expect(pendingAttempts, '1 attempt production pending en outbox').toHaveLength(1);
    expect(pendingAttempts[0]!.payload?.attempt?.result, 'pending: result null').toBeNull();
    const clientAttemptId = pendingAttempts[0]!.payload?.attempt?.id;
    const feMutations = outboxBeforeClose.filter(
      (entry) => entry.type === 'first_encounter.completed',
    );
    expect(feMutations.length, 'FirstEncounter respondidos offline').toBeGreaterThan(0);
    expect(
      outboxBeforeClose.some((entry) => entry.type === 'session.completed'),
      'session.completed aún no encolado',
    ).toBe(false);

    await finishOfflineClose(page, { pending: true });
    await expectOfflineTodayLocal(page, 'done');
    await expect(page.locator('#offline-pending')).toHaveText('1 answer is waiting to be checked.');
    await expect(page.locator('#offline-start-session'), 'sesión done sin CTA').toHaveCount(0);

    // Outbox tras cerrar: + session.completed (payload con started_at/ended_at).
    const outboxClosed = await idbGetAll<{
      type: string;
      payload?: { started_at?: string; ended_at?: string };
    }>(page, `c1app-${userId}`, 'outbox');
    const sessionMutation = outboxClosed.find((entry) => entry.type === 'session.completed');
    expect(sessionMutation, 'session.completed encolado').toBeTruthy();
    expect(sessionMutation?.payload?.started_at, 'session.completed.started_at').toBeTruthy();
    expect(sessionMutation?.payload?.ended_at, 'session.completed.ended_at').toBeTruthy();

    // Volver online: push evalúa la pending y pull reconcilia; el outbox se vacía.
    const pushPromise = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/sync/push') &&
        response.request().method() === 'POST' &&
        response.status() === 200,
      { timeout: 45_000 },
    );
    const pullPromise = page.waitForResponse(
      (response) => response.url().includes('/api/v1/sync/pull') && response.status() === 200,
      { timeout: 45_000 },
    );
    await context.setOffline(false);
    await page.goto('/app/today');
    const [pushResponse] = await Promise.all([pushPromise, pullPromise]);
    const pushBody = (await pushResponse.json()) as {
      results?: Array<{ mutation_id: string; status: string; reason?: string }>;
    };
    expect(
      pushBody.results?.filter((entry) => entry.status === 'rejected') ?? [],
      `push sin rechazos: ${JSON.stringify(pushBody.results)}`,
    ).toEqual([]);
    await settleUi(page);
    await expect
      .poll(
        async () => (await idbGetAll<unknown>(page, `c1app-${userId}`, 'outbox')).length,
        { timeout: 30_000 },
      )
      .toBe(0);
    await expect
      .poll(
        async () =>
          (await idbGetAll<unknown>(page, `c1app-${userId}`, 'rejected')).length,
        { timeout: 10_000 },
      )
      .toBe(0);

    // --- Servidor: intento pending evaluado (mismo id, fake), FE y sesión cerrada ---
    const attempts = await fetchAttemptsDb(email);
    const productionAttempt = attempts.find((a) => a.activityType === 'write_definition');
    if (!productionAttempt) throw new Error('No llegó el intento production al servidor');
    expect(productionAttempt.id, 'mismo id de intento (cliente → servidor)').toBe(
      clientAttemptId,
    );
    const result = productionAttempt.result as Record<string, unknown> | null;
    expect(result, 'resultado evaluado al sincronizar').toBeTruthy();
    expect(result?.pendingEvaluation, 'ya no está pending').toBe(false);
    expect(result?.grade, 'fake: ≥2 palabras → good').toBe('good');
    expect(result?.correct, 'production evaluada correcta').toBe(true);
    expect(
      (result?.evaluation as { evaluator?: string } | undefined)?.evaluator,
      'evaluación fake',
    ).toBe('fake');
    // Historial (2 cued_recall en D1/D2) + 2 actividades de hoy + FE.
    expect(attempts.length, 'historial + 2 actividades + FE').toBe(4 + feMutations.length);

    const dbAfter = await fetchLearnerItemsDb(email);
    const producedAfter = dbAfter.find((item) => item.cardId === seeded.producedFree.cardId);
    const noticedAfter = dbAfter.find((item) => item.cardId === seeded.noticed[0]!.cardId);
    if (!producedAfter || !noticedAfter) throw new Error('Faltan ítems tras sincronizar');
    // Replay §4: placement + 2 cued_recall (D1/D2) → produced_cued; una
    // production good hoy sobre produced_cued deja produced_cued (produced_free
    // exige 2 días de production; transferred exige free_production detectado).
    expect(producedAfter.masteryState, 'estado tras evaluación fake').toBe('produced_cued');
    expect(producedAfter.masteryState, 'la evaluación cambió el estado').not.toBe(
      producedBefore.masteryState,
    );
    expect(producedAfter.masteryState, 'la evaluación cambió el estado').not.toBe(
      'produced_free',
    );
    // La actividad determinista de un `noticed` (Drag/MC = recognition) aplica
    // su outcome; el replay §4 decide si avanza en el primer día o necesita dos
    // (mismo criterio que la práctica online); lo importante es que local y
    // servidor coincidan tras el pull (se comprueba abajo).
    expect(['noticed', 'recognized']).toContain(noticedAfter.masteryState);
    // `advance_days` en BD son timestamps (p. ej. 05:00Z = medianoche Bogotá);
    // se comparan como día de calendario en America/Bogota (como en H-205 PR2).
    const bogotaDay = (value: unknown): string => {
      const date = value instanceof Date ? value : new Date(String(value));
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(date);
    };
    expect(
      producedAfter.advanceDays.map(bogotaDay),
      'advance_days incluye hoy (día local)',
    ).toContain(localDayInBogota(new Date()));
    const reviewLogs = await fetchReviewLogsDb(email);
    expect(
      reviewLogs.filter((log) => log.learnerItemId === producedBefore.itemId).length,
      'review_logs regenerados para la pending evaluada',
    ).toBeGreaterThan(0);

    // --- Cliente = servidor tras el pull ---
    const localAfterSync = await Promise.all([
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', producedBefore.itemId),
      idbGet<Record<string, unknown>>(page, `c1app-${userId}`, 'learnerItems', noticedBefore.itemId),
    ]);
    expect(localAfterSync[0], 'ítem production en Dexie tras pull').toBeTruthy();
    expect(localAfterSync[1], 'ítem noticed en Dexie tras pull').toBeTruthy();
    const compareFsrs = (
      label: string,
      local: unknown,
      server: unknown,
    ): void => {
      const l = local as { stability?: number; difficulty?: number; reps?: number; lapses?: number } | null;
      const s = server as { stability?: number; difficulty?: number; reps?: number; lapses?: number } | null;
      expect(l?.stability, `${label}: stability local = servidor`).toBe(s?.stability);
      expect(l?.difficulty, `${label}: difficulty local = servidor`).toBe(s?.difficulty);
      expect(l?.reps, `${label}: reps local = servidor`).toBe(s?.reps);
      expect(l?.lapses, `${label}: lapses local = servidor`).toBe(s?.lapses);
    };
    expect(localAfterSync[0]!.masteryState, 'estado production local = servidor').toBe(
      producedAfter.masteryState,
    );
    expect(localAfterSync[1]!.masteryState, 'estado noticed local = servidor').toBe(
      noticedAfter.masteryState,
    );
    compareFsrs('production', localAfterSync[0]!.productiveFsrs, producedAfter.productiveFsrs);
    compareFsrs('noticed', localAfterSync[1]!.receptiveFsrs, noticedAfter.receptiveFsrs);

    // Sesión del día creada/cerrada por session.completed (planning).
    const sessions = await fetchPracticeSessionsDb(email);
    const today = localDayInBogota(new Date());
    // `local_day` llega como Date (medianoche de Bogotá) → día de calendario.
    const todaySession = sessions.find((row) => bogotaDay(row.local_day) === today);
    if (!todaySession) {
      throw new Error(
        `Sin practice_session de hoy (${today}); filas: ${JSON.stringify(
          sessions.map((row) => ({
            local_day: String(row.local_day),
            started_at: String(row.started_at),
            closed_at: String(row.closed_at),
          })),
        )}`,
      );
    }
    expect(todaySession.id, 'id de la sesión').toBeTruthy();
    expect(todaySession.closed_at, 'session.completed cierra la sesión').toBeTruthy();
    expect(todaySession.review_finished_at, 'review_finished_at fijado').toBeTruthy();
  });

  test('3/7 días: aviso a los 3 días, expirado a los 7 sin CTA ni nueva cola; Progress/Account locales; /offline-shell y /admin genéricos; axe 320–1920', async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    const email = await createInvitedAccount('learner', 'h205-offline-days');
    await completeBlock1ToToday(page, email);
    const seeded = await seedPracticeStates(email);
    await makeOnlyReviewsDue(email, [seeded.producedFree.itemId]);
    await seedOnline(page);
    const { userId } = await offlineIdentity(page);
    await context.setOffline(true);
    await page.goto('/app/today');
    await expectOfflineTodayLocal(page, 'in_progress');

    // 3 días sin validar (offlineUntil todavía futuro): aviso suave, sin expirar.
    await setUserMetaTimes(page, userId, {
      lastValidatedAt: Date.now() - 4 * DAY,
      offlineUntil: Date.now() + 3 * DAY,
    });
    await page.reload();
    await expect(page.locator('#offline-today')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-backup-notice')).toHaveText(
      'Connect to back up your progress.',
    );
    await expect(page.locator('#offline-expired')).toHaveCount(0);
    for (const width of [320, 390, 1280]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, 'offline Today (aviso 3 días)');
    }
    await expectNoAxeViolations(page, 'offline Today (aviso 3 días) @1280');

    // 7 días: expirado. Lee lo cacheado pero no ofrece iniciar/encolar.
    await setUserMetaTimes(page, userId, { offlineUntil: Date.now() - DAY });
    await page.reload();
    await expect(page.locator('#offline-today')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-expired')).toHaveText('Connect to keep practising.');
    await expect(page.locator('#offline-start-session'), 'expirado: sin CTA').toHaveCount(0);
    await expect(page.locator('#offline-session-card')).toHaveAttribute(
      'data-session-state',
      'expired',
    );
    await expectNoAxeViolations(page, 'offline Today (expirado) @390');

    // Práctica bloqueada; Progress y Account siguen locales.
    await page.goto('/app/practice/session');
    await expect(page.locator('#offline-practice')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-practice-blocked')).toContainText(
      'Connect to keep practising.',
    );
    await expect(page.locator('article.activity')).toHaveCount(0);
    await expect(page.locator('article.first-encounter')).toHaveCount(0);

    await page.goto('/app/progress');
    await expect(page.locator('#offline-progress')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.offline-progress__row').first()).toBeVisible();

    await page.goto('/account');
    await expect(page.locator('#offline-account')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#account-sync')).toBeVisible();
    await expectNoAxeViolations(page, 'offline Account (expirado) @1280');

    // Directo al shell genérico y a rutas de staff: no arrancan la app local.
    await page.goto('/offline-shell');
    await expect(page.locator('#offline-shell')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-shell')).toContainText('This area needs a connection.');
    await expect(page.locator('#offline-today')).toHaveCount(0);

    await page.goto('/admin');
    await expect(page.locator('#offline-shell')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-shell')).toContainText('This area needs a connection.');
    await expect(page.locator('#offline-account')).toHaveCount(0);

    // `/app` con sesión local expirada: no debe romper; vuelve a Today local o
    // shell genérico, nunca a la app del servidor.
    await page.goto('/app');
    await expect(
      page.locator('#offline-today, #offline-shell').first(),
      '/app offline con sesión expirada',
    ).toBeVisible({ timeout: 30_000 });
    expect(new URL(page.url()).pathname, '/app offline no sirve HTML del servidor').toMatch(
      /^\/app(\/today)?$|^\/offline-shell$/,
    );
    await expect(page.locator('main#main-content')).toBeVisible();
  });

  test('cierre offline con 1 pendiente: Stay/Cancel conservan; borrar exige DELETE, guarda pendingRevoke, borra base/cachés y avisa a otra pestaña; online revoca y /api/v1/me 401 session_revoked', async ({
    page,
    context,
  }) => {
    test.setTimeout(240_000);
    const email = await createInvitedAccount('learner', 'h205-offline-signout');
    await completeBlock1ToToday(page, email);
    const seeded = await seedPracticeStates(email);
    await makeOnlyReviewsDue(email, [seeded.producedFree.itemId]);
    await seedOnline(page);
    const { userId } = await offlineIdentity(page);
    const dbName = `c1app-${userId}`;
    // Cookie de la sesión antes de cerrar offline: tras el cierre, el servidor
    // la revoca y el navegador la borra; para probar `session_revoked` se envía
    // explícitamente la cookie vieja a /api/v1/me.
    const oldCookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

    await context.setOffline(true);
    await page.goto('/app/practice/session');
    await expect(page.locator('#offline-practice')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('article.activity')).toHaveAttribute('data-activity', 'write_definition');
    await page
      .locator('article.activity')
      .getByLabel('Your answer', { exact: true })
      .fill('A test answer that was not sent.');
    await page.locator('article.activity').getByRole('button', { name: 'Check', exact: true }).click();
    await expect(page.locator('#practice-feedback .alert__title')).toHaveText('Saved for checking');

    // Pausa sin cerrar: 1 intento pending en outbox, Today lo anuncia.
    await page.locator('a.offline-pause').click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await expectOfflineTodayLocal(page, 'in_progress');
    await expect(page.locator('#offline-pending')).toHaveText('1 answer is waiting to be checked.');
    const outbox = await idbGetAll<{ type: string }>(page, dbName, 'outbox');
    expect(outbox, '1 mutación pendiente').toHaveLength(1);
    expect(outbox[0]!.type).toBe('attempt.recorded');

    // Otra pestaña con la app local abierta: debe recibir el BroadcastChannel.
    const page2 = await context.newPage();
    await page2.goto('/account');
    await expect(page2.locator('#offline-account')).toBeVisible({ timeout: 30_000 });

    await page.goto('/account');
    await expect(page.locator('#offline-account')).toBeVisible({ timeout: 30_000 });
    await page.locator('#offline-signout-open').click();
    const dialog = page.locator('#offline-signout-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#offline-stay')).toBeFocused();
    await expect(page.locator('#offline-signout-dialog-title')).toHaveText('Sign out?');
    await expect(dialog).toContainText('You have 1 unsynced answer on this device.');
    await expect(page.locator('#offline-signout-delete')).toHaveText(
      'Sign out and delete 1 unsynced answer',
    );

    // Stay signed in: cierra el diálogo y conserva base y outbox.
    await page.locator('#offline-stay').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#offline-account')).toBeVisible();
    expect(await indexedDbNames(page), 'base local intacta tras Stay').toContain(dbName);
    expect((await idbGetAll(page, dbName, 'outbox')).length, 'outbox intacto tras Stay').toBe(1);

    // Cancel en el paso DELETE: vuelve al paso anterior sin borrar.
    await page.locator('#offline-signout-open').click();
    await expect(dialog).toBeVisible();
    await page.locator('#offline-signout-delete').click();
    await expect(page.locator('#offline-delete-input')).toBeVisible();
    await page.locator('#offline-delete-cancel').click();
    await expect(page.locator('#offline-delete-input')).toHaveCount(0);
    await expect(page.locator('#offline-signout-delete')).toBeVisible();
    expect(await indexedDbNames(page), 'base local intacta tras Cancel').toContain(dbName);

    // Borrar: DELETE exacto en mayúsculas; el submit sigue deshabilitado si no.
    await page.locator('#offline-signout-delete').click();
    const deleteInput = page.locator('#offline-delete-input');
    const deleteSubmit = page.locator('#offline-delete-submit');
    await expect(deleteInput).toBeVisible();
    await expect(deleteSubmit).toBeDisabled();
    await deleteInput.fill('delete');
    await expect(deleteSubmit).toBeDisabled();
    await deleteInput.fill('DELETE');
    await expect(deleteSubmit).toBeEnabled();
    await deleteSubmit.click();

    // Offline: va a /sign-in y el SW sirve el shell genérico (no la app).
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.locator('#offline-shell')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#offline-shell')).toContainText('This area needs a connection.');

    // La otra pestaña recibe el aviso por BroadcastChannel y va a /sign-in.
    await expect.poll(() => new URL(page2.url()).pathname, { timeout: 15_000 }).toBe('/sign-in');
    await expect(page2.locator('#offline-shell')).toBeVisible({ timeout: 30_000 });

    // Base, meta y cachés: sin datos del usuario; pendingRevoke guardado.
    const names = await indexedDbNames(page);
    expect(names, 'c1app-<id> borrada').not.toContain(dbName);
    expect(await metaGet(page, 'lastUser'), 'lastUser borrado').toBeUndefined();
    expect(await metaGet(page, `user:${userId}`), 'user:<id> borrado').toBeUndefined();
    expect(await metaGet(page, `lost:${userId}`), 'sin lost (no se perdió nada)').toBeUndefined();
    const pendingRevoke = await metaGet<{ kind?: string; userId?: string }>(
      page,
      `pendingRevoke:${userId}`,
    );
    expect(pendingRevoke?.kind, 'pendingRevoke guardado').toBe('pendingRevoke');
    expect(pendingRevoke?.userId).toBe(userId);
    const keys = await cacheKeys(page);
    expect(
      keys.filter((key) => key.includes(userId)),
      'sin cachés de usuario tras cerrar',
    ).toEqual([]);

    // Online: /sign-in procesa pendingRevoke (POST /account?/signout), revoca la
    // sesión, limpia la marca y /api/v1/me responde 401 session_revoked.
    await context.setOffline(false);
    await page.goto('/sign-in');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        async () => (await metaGet<{ kind?: string }>(page, `pendingRevoke:${userId}`))?.kind,
        { timeout: 20_000 },
      )
      .toBeUndefined();
    expect(await sessionCountForEmail(email), 'sesiones propias revocadas').toBe(0);
    const me = await page.request.get('/api/v1/me', { headers: { cookie: oldCookie } });
    expect(me.status(), 'cookie vieja: /api/v1/me 401').toBe(401);
    expect(JSON.stringify(await me.json()), 'problem session_revoked').toContain('session_revoked');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in', exact: true })).toBeVisible();

    await page2.close();
  });
});
