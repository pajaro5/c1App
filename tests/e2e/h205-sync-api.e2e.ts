import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { signInWithMagicLink } from './helpers/placement';
import {
  backdateLearnerItem,
  countReviewLogsDb,
  currentContentReleaseId,
  deleteSessionsWithoutAudit,
  fetchAttemptsDb,
  fetchLearnerItemDb,
  fetchSyncItems,
  insertProcessedMutationDb,
  insertRawAttemptsDb,
  processedMutationExists,
  processedMutationsForLearner,
  syncUserIdForEmail,
} from './helpers/sync-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-205 PR2 · Sync offline: API real (`/api/v1/sync/push` y `/pull`) contra
 * `pnpm dev` (c1), con cookie de sesión de Auth.js y aprendiz e2e real.
 *
 * Cubre la capa EXTERNA (auth-dev cubre dominio/servicio/BD y los handlers con
 * dobles): auth 401 `session_expired`/`session_revoked` con cookie real,
 * 403 por rol/origen, 415/400/`invalid_cursor`, lote 201, 12 intentos offline
 * (FE + reconocimiento) y 60 en 3 días que llegan una vez y en orden,
 * dedupe por `mutation_id` e intento, rechazos (`unsupported_type`,
 * `invalid_payload`, `item_not_found`, `invalid_transition`,
 * `attempt_conflict`, `mutation_conflict`) sin efectos, `clock_skew` (+10 min
 * se recorta; +4 min no), recálculo de intento antiguo (martes y luego lunes)
 * con estado igual al de un control que los recibió en orden, `review_logs`
 * regenerados sin duplicar, `pull` con planes/estimaciones/`contentVersion`,
 * paginación ≤500 con cursor exclusivo, retención de `processed_mutations`
 * (>30 días) y aislamiento entre aprendices.
 *
 * Sin ítems ni claves: los payloads usan ids de ítems del propio learner e2e y
 * textos sintéticos; los datos de la ficha no se leen ni se copian.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function origin(): string {
  return (
    test.info().project.use.baseURL ??
    process.env.E2E_BASE_URL ??
    'http://localhost:5173'
  ).replace(/\/+$/, '');
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** ms de un campo ISO del pull (0 si no es string; nunca stringifica objetos). */
function isoMs(value: unknown): number {
  return typeof value === 'string' ? new Date(value).getTime() : Number.NaN;
}

interface Mutation {
  mutation_id: string;
  type: string;
  occurred_at: string;
  payload: Record<string, unknown>;
}

function attemptMutation(
  itemId: string,
  opts: {
    occurredAt: string;
    attemptId?: string;
    mutationId?: string;
    family?: 'recognition' | 'cued_recall' | 'production' | 'free_production';
    activityType?: string;
    result?: Record<string, unknown> | null;
    itemIdOverride?: string;
    alsoReviewReceptive?: boolean;
  },
): Mutation & { attemptId: string } {
  const attemptId = opts.attemptId ?? randomUUID();
  const family = opts.family ?? 'recognition';
  const baseResult = opts.result === undefined ? { correct: true } : opts.result;
  const result =
    baseResult === null
      ? null
      : {
          ...baseResult,
          ...(opts.alsoReviewReceptive !== undefined
            ? { alsoReviewReceptive: opts.alsoReviewReceptive }
            : {}),
        };
  return {
    mutation_id: opts.mutationId ?? randomUUID(),
    type: 'attempt.recorded',
    occurred_at: opts.occurredAt,
    payload: {
      attempt: {
        id: attemptId,
        learner_item_id: opts.itemIdOverride ?? itemId,
        activity_type:
          opts.activityType ?? (family === 'recognition' ? 'multiple_choice' : 'write_definition'),
        family,
        exam_part: family === 'recognition' ? 'RUE1' : 'RUE2',
        subskill_codes: ['RUE1.PHRV'],
        response: '0',
        result,
        occurred_at: opts.occurredAt,
      },
    },
    attemptId,
  };
}

function feMutation(
  itemId: string,
  opts: { occurredAt: string; attemptId?: string; mutationId?: string },
): Mutation & { attemptId: string } {
  const attemptId = opts.attemptId ?? randomUUID();
  return {
    mutation_id: opts.mutationId ?? randomUUID(),
    type: 'first_encounter.completed',
    occurred_at: opts.occurredAt,
    payload: {
      attempt_id: attemptId,
      learner_item_id: itemId,
      now_you: 'A test sentence for the QA sync check.',
      now_you_attempts: 1,
      copied: false,
      personal_sentence: 'A test sentence for the QA sync check.',
      latency_ms: 12000,
      occurred_at: opts.occurredAt,
    },
    attemptId,
  };
}

interface PushResultRow {
  mutation_id: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  reason?: string;
}

interface PullView {
  cursor: number;
  hasMore: boolean;
  learnerItems: Array<Record<string, unknown>>;
  attempts: Array<Record<string, unknown>>;
  plans: Array<Record<string, unknown>>;
  estimates: unknown;
  contentVersion: string | null;
}

async function jsonOf<T>(res: APIResponse): Promise<T> {
  return (await res.json()) as T;
}

async function push(
  ctx: APIRequestContext,
  mutations: unknown[],
  headers: Record<string, string> = {},
): Promise<{ res: APIResponse; results: PushResultRow[] }> {
  const res = await ctx.post('/api/v1/sync/push', {
    headers: { origin: origin(), 'content-type': 'application/json', ...headers },
    data: { mutations },
  });
  if (res.status() !== 200) return { res, results: [] };
  const body = await jsonOf<{ results: PushResultRow[] }>(res);
  return { res, results: body.results };
}

async function pull(
  ctx: APIRequestContext,
  cursor?: number,
  headers: Record<string, string> = {},
): Promise<{ res: APIResponse; view: PullView | null }> {
  const url = cursor === undefined ? '/api/v1/sync/pull' : `/api/v1/sync/pull?cursor=${cursor}`;
  const res = await ctx.get(url, { headers });
  if (res.status() !== 200) return { res, view: null };
  return { res, view: await jsonOf<PullView>(res) };
}

async function completeLearner(page: Page, label: string): Promise<{ email: string; userId: string }> {
  const email = await createInvitedAccount('learner', label);
  await completeBlock1ToToday(page, email);
  await settleUi(page);
  return { email, userId: await syncUserIdForEmail(email) };
}

async function sessionCookie(page: Page): Promise<{ name: string; value: string }> {
  const cookies = await page.context().cookies();
  const cookie = cookies.find((candidate) => candidate.name.endsWith('authjs.session-token'));
  if (!cookie) throw new Error('Sin cookie de sesión de Auth.js');
  return { name: cookie.name, value: cookie.value };
}

function cookieHeader(cookie: { name: string; value: string }): Record<string, string> {
  return { cookie: `${cookie.name}=${cookie.value}` };
}

function pageRows(view: PullView): number {
  return view.learnerItems.length + view.attempts.length + view.plans.length;
}

function byId(rows: Array<Record<string, unknown>>, id: string): Record<string, unknown> | undefined {
  return rows.find((row) => row.id === id);
}

/**
 * Día de calendario de un `advance_days` de BD. La columna es `date[]` (un día
 * local, no un instante): node-postgres la entrega como `Date` a medianoche
 * local del proceso o como string `YYYY-MM-DD`, según el driver. Convertirla a
 * America/Bogota desplazaba el día en CI (UTC) y no en local. Se leen los
 * componentes locales del Date / el string tal cual.
 */
function bogotaDay(value: unknown): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const date = new Date(String(value));
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(date);
}

function fsrsCore(fsrs: unknown): Record<string, unknown> | null {
  if (!fsrs || typeof fsrs !== 'object') return null;
  const record = fsrs as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  // `scheduledDays`/`dueAt` llevan el fuzz de FSRS (la app usa enableFuzz=true
  // por defecto), así que no son deterministas entre dos aplicaciones del mismo
  // intento; se comparan los campos deterministas del estado FSRS.
  for (const key of ['state', 'stability', 'difficulty', 'reps', 'lapses', 'learningStep', 'scheduleStatus']) {
    if (key in record) picked[key] = record[key];
  }
  return picked;
}

test.afterAll(async () => {
  await cleanupE2eAccounts();
});

test.describe('H-205 PR2 · sync API real', () => {
  test('auth y errores HTTP: 401 session_expired/session_revoked con cookie real, 403 rol/origen, 415, 400, lote 201, cursor inválido y no-store', async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(120_000);
    const base = origin();
    const email = await createInvitedAccount('learner', 'sync-auth');
    await signInWithMagicLink(page, email);
    await settleUi(page);
    // En frío el dev server compila `/app` + el motor de sync; margen amplio.
    await expect(page).toHaveURL(/\/app$/, { timeout: 30_000 });
    const cookie = await sessionCookie(page);

    // --- 401 sin cookie / cookie inventada: session_expired (problem+json) ---
    const expiredCases: Array<{ label: string; headers: Record<string, string> }> = [
      { label: 'sin cookie', headers: {} },
      { label: 'cookie inventada', headers: { cookie: 'authjs.session-token=invented-e2e-token' } },
    ];
    for (const { label, headers } of expiredCases) {
      const pushRes = await push(request, [], { ...headers, origin: base });
      expect(pushRes.res.status(), `${label}: push 401`).toBe(401);
      expect(pushRes.res.headers()['content-type'] ?? '', `${label}: problem+json`).toContain(
        'application/problem+json',
      );
      expect(pushRes.res.headers()['cache-control'] ?? '', `${label}: no-store`).toContain('no-store');
      expect(await jsonOf<{ code?: string; status?: number }>(pushRes.res), `${label}: code`).toMatchObject({
        status: 401,
        code: 'session_expired',
      });
      const pullRes = await pull(request, 0, headers);
      expect(pullRes.res.status(), `${label}: pull 401`).toBe(401);
      expect(await jsonOf<{ code?: string }>(pullRes.res)).toMatchObject({ code: 'session_expired' });
    }

    // --- Sesión válida: 200 con lote vacío y pull vacío (learner sin datos aún) ---
    const pushed = await push(page.request, []);
    expect(pushed.res.status(), 'lote vacío 200').toBe(200);
    expect(pushed.res.headers()['cache-control'] ?? '', 'push no-store').toContain('no-store');
    expect(pushed.res.headers()['content-type'] ?? '', 'push JSON').toContain('application/json');
    expect(pushed.results).toEqual([]);
    const emptyPull = await pull(page.request, 0);
    expect(emptyPull.res.status(), 'pull 200').toBe(200);
    expect(emptyPull.res.headers()['cache-control'] ?? '', 'pull no-store').toContain('no-store');
    expect(emptyPull.view, 'pull vacío').toMatchObject({
      cursor: 0,
      hasMore: false,
      learnerItems: [],
      attempts: [],
      plans: [],
      estimates: null,
    });
    expect(emptyPull.view?.contentVersion, 'contentVersion de la release actual').toBe(
      await currentContentReleaseId(),
    );

    // --- 403 por rol: tutor y admin no son learners ---
    for (const role of ['tutor', 'admin'] as const) {
      const roleEmail = await createInvitedAccount(role, `sync-${role}`);
      const context = await browser.newContext({ baseURL: base });
      const rolePage = await context.newPage();
      await signInWithMagicLink(rolePage, roleEmail);
      const r = await rolePage.request.post('/api/v1/sync/push', {
        headers: { origin: base, 'content-type': 'application/json' },
        data: { mutations: [] },
      });
      expect(r.status(), `${role}: push 403`).toBe(403);
      expect(r.headers()['content-type'] ?? '', `${role}: problem+json`).toContain(
        'application/problem+json',
      );
      expect(await jsonOf<{ code?: string }>(r), `${role}: forbidden_role`).toMatchObject({
        status: 403,
        code: 'forbidden_role',
      });
      const g = await rolePage.request.get('/api/v1/sync/pull?cursor=0');
      expect(g.status(), `${role}: pull 403`).toBe(403);
      expect(await jsonOf<{ code?: string }>(g)).toMatchObject({ code: 'forbidden_role' });
      await context.close();
    }

    // --- 415, 400, 403 origen y lote 201 (con sesión de learner) ---
    const nowIso = new Date().toISOString();
    const notJson = await page.request.post('/api/v1/sync/push', {
      headers: { origin: base, 'content-type': 'text/plain' },
      data: 'x',
    });
    expect(notJson.status(), 'sin JSON 415').toBe(415);
    expect(await jsonOf<{ code?: string }>(notJson)).toMatchObject({ code: 'unsupported_media_type' });
    expect(notJson.headers()['cache-control'] ?? '', '415 no-store').toContain('no-store');

    const badJson = await page.request.post('/api/v1/sync/push', {
      headers: { origin: base, 'content-type': 'application/json' },
      data: '{"mutations": [',
    });
    expect(badJson.status(), 'JSON roto 400').toBe(400);
    expect(await jsonOf<{ code?: string }>(badJson)).toMatchObject({ code: 'invalid_batch' });

    const badOrigin = await page.request.post('/api/v1/sync/push', {
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      data: { mutations: [] },
    });
    expect(badOrigin.status(), 'origen cruzado 403').toBe(403);
    expect(await jsonOf<{ code?: string }>(badOrigin)).toMatchObject({ code: 'invalid_origin' });

    const tooLarge = await page.request.post('/api/v1/sync/push', {
      headers: { origin: base, 'content-type': 'application/json' },
      data: {
        mutations: Array.from({ length: 201 }, () => ({
          mutation_id: randomUUID(),
          type: 'session.completed',
          occurred_at: nowIso,
          payload: {},
        })),
      },
    });
    expect(tooLarge.status(), '201 mutaciones → 400').toBe(400);
    expect(await jsonOf<{ code?: string }>(tooLarge)).toMatchObject({ code: 'batch_too_large' });

    for (const cursor of ['abc', '-1', '1.5']) {
      const badCursor = await page.request.get(`/api/v1/sync/pull?cursor=${encodeURIComponent(cursor)}`);
      expect(badCursor.status(), `cursor ${cursor} → 400`).toBe(400);
      expect(await jsonOf<{ code?: string }>(badCursor), `cursor ${cursor}`).toMatchObject({
        code: 'invalid_cursor',
      });
    }

    // --- 401 session_expired con cookie válida pero sesión borrada sin auditoría ---
    expect(await deleteSessionsWithoutAudit(email), 'sesión borrada').toBeGreaterThanOrEqual(1);
    const expired = await push(request, [], { ...cookieHeader(cookie), origin: base });
    expect(expired.res.status(), 'sesión borrada → 401').toBe(401);
    expect(await jsonOf<{ code?: string }>(expired.res), 'sesión borrada → expired').toMatchObject({
      code: 'session_expired',
    });

    // --- 401 session_revoked: login nuevo, cookie capturada, sign out (audita revocación) ---
    await signInWithMagicLink(page, email);
    await settleUi(page);
    const revokedCookie = await sessionCookie(page);
    expect(revokedCookie.value, 'nueva cookie de sesión').not.toBe(cookie.value);
    await page.goto('/account');
    await settleUi(page);
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in/);
    const revokedPush = await push(request, [], { ...cookieHeader(revokedCookie), origin: base });
    expect(revokedPush.res.status(), 'sesión revocada → 401').toBe(401);
    expect(await jsonOf<{ code?: string }>(revokedPush.res), 'sesión revocada → revoked').toMatchObject({
      status: 401,
      code: 'session_revoked',
    });
    const revokedPull = await pull(request, 0, cookieHeader(revokedCookie));
    expect(revokedPull.res.status(), 'pull revocado 401').toBe(401);
    expect(await jsonOf<{ code?: string }>(revokedPull.res)).toMatchObject({ code: 'session_revoked' });
  });

  test('12 intentos offline (FE + reconocimiento): orden, una vez, dedupe, rechazados, intento conflictivo, clock_skew, estado = BD, aislamiento y pull con planes/estimaciones/contenido', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const base = origin();
    const { email: emailA } = await completeLearner(page, 'sync-a');
    // Los ítems `captured` del primer encuentro (H-207) se siembran al abrir la
    // práctica (cola de la sesión); abrir `/app/practice/session` los crea sin responder.
    await page.goto('/app/practice/session');
    await settleUi(page);
    const itemsA = await fetchSyncItems(emailA);
    const captured = itemsA.filter((item) => item.masteryState === 'captured');
    const recognized = itemsA.filter((item) => item.masteryState !== 'captured');
    expect(captured.length, 'ítems captured del primer encuentro').toBeGreaterThanOrEqual(4);
    expect(recognized.length, 'ítems no captured (placement)').toBeGreaterThanOrEqual(6);

    // Rechazados (antes de insertar intentos): no dejan rastro ni marcan mutation_id.
    // PR3 añadió `session.completed`; `placement.block_completed` sigue fuera de R1.
    const rejectedUnsupported = {
      mutation_id: randomUUID(),
      type: 'placement.block_completed',
      occurred_at: iso(Date.now()),
      payload: { placement_session_id: randomUUID(), block: 'vocab' },
    };
    const rejectedPayload = attemptMutation(recognized[0]?.id ?? '', {
      occurredAt: iso(Date.now()),
    });
    (rejectedPayload.payload.attempt as Record<string, unknown>).family = 'invented';
    const rejectedMissing = attemptMutation(randomUUID(), { occurredAt: iso(Date.now()) });
    const rejectedTransition = attemptMutation(captured[0]?.id ?? '', {
      occurredAt: iso(Date.now()),
      family: 'production',
      activityType: 'write_definition',
      result: { correct: true },
    });
    const rejectedEnvelope = {
      mutation_id: 'no-es-uuid',
      type: 'attempt.recorded',
      occurred_at: iso(Date.now()),
      payload: {},
    };
    const rejected = await push(page.request, [
      rejectedUnsupported,
      rejectedPayload,
      rejectedMissing,
      rejectedTransition,
      rejectedEnvelope,
    ]);
    expect(rejected.res.status(), 'rechazados 200').toBe(200);
    expect(rejected.results, 'motivos de rechazo').toMatchObject([
      { mutation_id: rejectedUnsupported.mutation_id, status: 'rejected', reason: 'unsupported_type' },
      { mutation_id: rejectedPayload.mutation_id, status: 'rejected', reason: 'invalid_payload' },
      { mutation_id: rejectedMissing.mutation_id, status: 'rejected', reason: 'item_not_found' },
      { mutation_id: rejectedTransition.mutation_id, status: 'rejected', reason: 'invalid_transition' },
      { mutation_id: '', status: 'rejected', reason: 'invalid_payload' },
    ]);
    expect(await processedMutationExists(rejectedUnsupported.mutation_id), 'rechazado no procesado').toBe(
      false,
    );
    expect(await fetchAttemptsDb(emailA), 'rechazados no insertan intentos').toEqual([]);
    const rejectedRetry = await push(page.request, [rejectedUnsupported]);
    expect(rejectedRetry.results[0], 'reenviar rechazado sigue rejected').toMatchObject({
      status: 'rejected',
      reason: 'unsupported_type',
    });

    // 12 intentos "offline": 4 FE + 4 reconocimientos sobre esos 4 + 4 reconocimientos en placement.
    const t0 = Date.now() + 20_000; // dentro de +5 min: no clock_skew; posterior a la creación de los ítems
    const batch1: Array<Mutation & { attemptId: string }> = [];
    const batch2: Array<Mutation & { attemptId: string }> = [];
    const batch3: Array<Mutation & { attemptId: string }> = [];
    for (let index = 0; index < 4; index += 1) {
      batch1.push(feMutation(captured[index]?.id ?? '', { occurredAt: iso(t0 + index * 15_000) }));
      batch2.push(
        attemptMutation(captured[index]?.id ?? '', {
          occurredAt: iso(t0 + (4 + index) * 15_000),
        }),
      );
    }
    batch1.push(attemptMutation(recognized[0]?.id ?? '', { occurredAt: iso(t0 + 8 * 15_000) }));
    batch2.push(attemptMutation(recognized[1]?.id ?? '', { occurredAt: iso(t0 + 9 * 15_000) }));
    batch3.push(attemptMutation(recognized[2]?.id ?? '', { occurredAt: iso(t0 + 10 * 15_000) }));
    batch3.push(attemptMutation(recognized[3]?.id ?? '', { occurredAt: iso(t0 + 11 * 15_000) }));
    const allMutations = [...batch1, ...batch2, ...batch3];
    expect(allMutations.length, '12 mutaciones').toBe(12);
    const expectedOrder = allMutations.map((mutation) => mutation.attemptId);

    for (const [label, batch] of [
      ['lote 1', batch1],
      ['lote 2', batch2],
      ['lote 3', batch3],
    ] as const) {
      const sent = await push(page.request, batch);
      expect(sent.res.status(), `${label} 200`).toBe(200);
      expect(
        sent.results.map((row) => ({ id: row.mutation_id, status: row.status })),
        `${label}: todos accepted en orden`,
      ).toEqual(batch.map((mutation) => ({ id: mutation.mutation_id, status: 'accepted' })));
    }

    const dbAttempts = await fetchAttemptsDb(emailA);
    expect(dbAttempts.length, '12 intentos en BD (ni más ni menos)').toBe(12);
    expect(dbAttempts.map((row) => row.id), 'intentos en orden de push').toEqual(expectedOrder);
    expect(dbAttempts.every((row) => row.clockSkew === false), 'sin clock_skew').toBe(true);
    expect(await countReviewLogsDb(emailA), '8 review logs (4 FE no generan)').toBe(8);

    const pulled = await pull(page.request, 0);
    expect(pulled.res.status(), 'pull 200').toBe(200);
    const view = pulled.view;
    if (!view) throw new Error('pull sin vista');
    expect(view.attempts.map((row) => row.id), 'pull: intentos una vez y en orden').toEqual(
      expectedOrder,
    );
    expect(new Set(view.attempts.map((row) => row.id)).size, 'sin duplicados en pull').toBe(12);

    // Estado de ítems: pull = BD; los 4 FE quedan en noticed (recognition no avanza dominio).
    for (const item of itemsA) {
      const dbRow = await fetchLearnerItemDb(emailA, item.id);
      const pulledItem = byId(view.learnerItems, item.id);
      expect(pulledItem, `ítem ${item.id} en pull`).toBeDefined();
      expect(pulledItem, `ítem ${item.id}: estado = BD`).toMatchObject({
        id: item.id,
        masteryState: dbRow.masteryState,
        consecutiveAgain: dbRow.consecutiveAgain,
      });
      // pull expone advanceDays como días locales (YYYY-MM-DD); en BD son
      // timestamps de medianoche local → se comparan como día en Bogotá.
      const dbAdvance = (Array.isArray(dbRow.advanceDays) ? dbRow.advanceDays : [])
        .map((value) => bogotaDay(value))
        .sort();
      const pulledAdvance = (Array.isArray(pulledItem?.advanceDays) ? pulledItem.advanceDays : [])
        .map((value) => String(value))
        .sort();
      expect(pulledAdvance, `ítem ${item.id}: advanceDays = BD (día local)`).toEqual(dbAdvance);
      expect(Number(pulledItem?.serverSeq), `ítem ${item.id}: serverSeq = BD`).toBe(dbRow.serverSeq);
    }
    for (const item of captured) {
      expect(byId(view.learnerItems, item.id)?.masteryState, 'FE + recognition → noticed').toBe(
        'noticed',
      );
    }

    // Reintento exacto de un lote → duplicate sin duplicar intentos/review logs.
    const retry = await push(page.request, batch1);
    expect(retry.res.status(), 'reintento lote 1: 200').toBe(200);
    expect(retry.results.map((row) => row.status), 'reintento lote 1: duplicate').toEqual(
      batch1.map(() => 'duplicate'),
    );
    expect((await fetchAttemptsDb(emailA)).length, 'reintento no duplica intentos').toBe(12);
    expect(await countReviewLogsDb(emailA), 'reintento no duplica review logs').toBe(8);

    // Mismo intento con otra mutación → duplicate; mismo intento con otro ítem → attempt_conflict.
    const original = batch1[0];
    expect(original, 'primer intento FE').toBeDefined();
    if (!original) throw new Error('Falta el primer intento');
    const originalAttemptId = original.attemptId;
    const sameAttempt = feMutation(captured[0]?.id ?? '', {
      occurredAt: original.occurred_at,
      attemptId: originalAttemptId,
    });
    const duplicateAttempt = await push(page.request, [sameAttempt]);
    expect(duplicateAttempt.results[0], 'mismo intento con otra mutación → duplicate').toMatchObject({
      status: 'duplicate',
    });
    const conflictAttempt = attemptMutation(recognized[0]?.id ?? '', {
      occurredAt: iso(t0 + 12 * 15_000),
      attemptId: originalAttemptId,
    });
    const conflict = await push(page.request, [conflictAttempt]);
    expect(conflict.results[0], 'mismo intento con otro ítem/tipo → attempt_conflict').toMatchObject({
      status: 'rejected',
      reason: 'attempt_conflict',
    });
    expect((await fetchAttemptsDb(emailA)).length, 'conflicto no inserta intento').toBe(12);
    expect(await countReviewLogsDb(emailA), 'conflicto no toca review logs').toBe(8);

    // clock_skew: +10 min se recorta a receivedAt y clockSkew=true; +4 min no.
    const skewItem = recognized[4];
    expect(skewItem, 'ítem para clock_skew').toBeDefined();
    if (!skewItem) throw new Error('Falta ítem para clock_skew');
    const cursorBeforeSkew = view.cursor;
    const nowMs = Date.now();
    const future10 = attemptMutation(skewItem.id, {
      occurredAt: iso(nowMs + 10 * 60_000),
    });
    const future4 = attemptMutation(skewItem.id, {
      occurredAt: iso(nowMs + 4 * 60_000),
    });
    const skewPush = await push(page.request, [future10, future4]);
    expect(skewPush.results.map((row) => row.status), 'intentos con reloj adelantado aceptados').toEqual([
      'accepted',
      'accepted',
    ]);
    const skewPull = await pull(page.request, cursorBeforeSkew);
    const skewView = skewPull.view;
    if (!skewView) throw new Error('pull de clock_skew sin vista');
    const pulled10 = byId(skewView.attempts, future10.attemptId);
    const pulled4 = byId(skewView.attempts, future4.attemptId);
    expect(pulled10, '+10 min en pull').toBeDefined();
    expect(pulled4, '+4 min en pull').toBeDefined();
    expect(pulled10?.clockSkew, '+10 min → clockSkew=true').toBe(true);
    const pulled10At = isoMs(pulled10?.occurredAt);
    expect(Math.abs(pulled10At - nowMs), '+10 min: occurredAt ≈ receivedAt (no futuro)').toBeLessThan(
      60_000,
    );
    expect(pulled4?.clockSkew, '+4 min → clockSkew=false').toBe(false);
    expect(
      Math.abs(isoMs(pulled4?.occurredAt) - (nowMs + 4 * 60_000)),
      '+4 min: occurredAt conserva el del cliente',
    ).toBeLessThan(2_000);
    const skewDb = (await fetchAttemptsDb(emailA)).find((row) => row.id === future10.attemptId);
    expect(skewDb?.clockSkew, 'BD: clock_skew=true').toBe(true);

    // Pull: planes, estimaciones y versión de contenido; forma de las filas.
    expect(view.plans.length, 'pull trae el snapshot del plan').toBeGreaterThanOrEqual(1);
    for (const plan of view.plans) {
      expect(plan).toMatchObject({
        id: expect.any(String),
        weekStart: expect.any(String),
        version: expect.any(Number),
        status: expect.any(String),
        algorithmVersion: expect.any(String),
      });
      expect(Number(plan.serverSeq), 'plan con serverSeq').toBeGreaterThan(0);
    }
    expect(view.estimates, 'estimaciones actuales').not.toBeNull();
    expect(typeof view.estimates, 'estimates objeto').toBe('object');
    expect(view.contentVersion, 'contentVersion = release actual').toBe(
      await currentContentReleaseId(),
    );
    for (const attempt of view.attempts) {
      expect(attempt).toMatchObject({
        id: expect.any(String),
        learnerId: expect.any(String),
        learnerItemId: expect.any(String),
        activityType: expect.any(String),
        examPart: expect.any(String),
        occurredAt: expect.any(String),
        clockSkew: expect.any(Boolean),
      });
      expect(Number(attempt.serverSeq), 'attempt con serverSeq').toBeGreaterThan(0);
    }

    // Aislamiento: B (sin datos) no ve ni puede tocar lo de A; reutilizar mutation_id → conflict.
    const emailB = await createInvitedAccount('learner', 'sync-b');
    const contextB = await browser.newContext({ baseURL: base });
    const pageB = await contextB.newPage();
    await signInWithMagicLink(pageB, emailB);
    await settleUi(pageB);
    const pullB = await pull(pageB.request, 0);
    expect(pullB.view, 'B ve su propio vacío').toMatchObject({
      learnerItems: [],
      attempts: [],
      plans: [],
    });
    const bOnAItem = attemptMutation(recognized[0]?.id ?? '', { occurredAt: iso(Date.now()) });
    const crossItem = await push(pageB.request, [bOnAItem]);
    expect(crossItem.results[0], 'B no puede escribir en un ítem de A').toMatchObject({
      status: 'rejected',
      reason: 'item_not_found',
    });
    const reuseMutation = {
      ...batch1[1],
      mutation_id: original.mutation_id,
    };
    const crossMutation = await push(pageB.request, [reuseMutation]);
    expect(crossMutation.results[0], 'mutation_id de A reutilizado por B → conflict').toMatchObject({
      status: 'rejected',
      reason: 'mutation_conflict',
    });
    expect(await processedMutationsForLearner(emailB), 'B no marcó mutaciones').toBe(0);
    expect(await fetchAttemptsDb(emailB), 'B no tiene intentos').toEqual([]);
    const pullAAgain = await pull(page.request, 0);
    expect(pullAAgain.view?.attempts.length, 'A no ve nada de B').toBe(view.attempts.length + 2);
    await contextB.close();
  });

  test('recálculo lunes/martes (martes y luego lunes) = control en orden; 60 intentos en 3 días una vez y en orden; retención >30 días', async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const base = origin();
    const { email: emailA } = await completeLearner(page, 'sync-recalc-a');
    const itemsA = await fetchSyncItems(emailA);
    const recognizedA = itemsA.filter((item) => item.masteryState !== 'captured');
    const contextB = await browser.newContext({ baseURL: base });
    const pageB = await contextB.newPage();
    const { email: emailB } = await completeLearner(pageB, 'sync-recalc-b');
    const itemsB = await fetchSyncItems(emailB);

    // Mismo ítem (mismo sense) en A y B; y un segundo ítem en A para los 60 intentos.
    const itemA = recognizedA.find(
      (item) => item.senseId && itemsB.some((other) => other.senseId === item.senseId),
    );
    if (!itemA) throw new Error('No hay un ítem reconocido común en A y B');
    const itemB = itemsB.find((other) => other.senseId === itemA.senseId);
    if (!itemB) throw new Error('Falta el ítem equivalente en B');
    const item60 = recognizedA.find(
      (item) => item.id !== itemA.id && item.senseId !== null && item.masteryState === 'recognized',
    );
    if (!item60) throw new Error('Falta un segundo ítem reconocido para los 60 intentos');

    // Backdate 4 días: los intentos de hace 3 días / lunes-martes quedan después
    // de la siembra y antes de ahora (sin clock_skew).
    await backdateLearnerItem(emailA, itemA.id, 4);
    await backdateLearnerItem(emailB, itemB.id, 4);
    await backdateLearnerItem(emailA, item60.id, 4);

    const now = Date.now();
    const monday = iso(now - 3 * DAY_MS);
    const tuesday = iso(now - 2 * DAY_MS);

    // --- A: primero martes, luego lunes (replay) ---
    const tuesdayA = attemptMutation(itemA.id, { occurredAt: tuesday });
    const tuePush = await push(page.request, [tuesdayA]);
    expect(tuePush.results[0], 'A martes accepted').toMatchObject({ status: 'accepted' });
    const afterTue = await pull(page.request, 0);
    if (!afterTue.view) throw new Error('pull A tras martes sin vista');
    const itemAfterTue = byId(afterTue.view.learnerItems, itemA.id);
    expect(itemAfterTue, 'A: ítem tras martes').toBeDefined();
    const cursorAfterTue = afterTue.view.cursor;
    const seqAfterTue = Number(itemAfterTue?.serverSeq ?? 0);
    expect(seqAfterTue, 'serverSeq tras martes').toBeGreaterThan(0);

    const mondayA = attemptMutation(itemA.id, { occurredAt: monday });
    const monPush = await push(page.request, [mondayA]);
    expect(monPush.results[0], 'A lunes (antiguo) accepted').toMatchObject({ status: 'accepted' });
    const incremental = await pull(page.request, cursorAfterTue);
    if (!incremental.view) throw new Error('pull incremental sin vista');
    const recalculated = byId(incremental.view.learnerItems, itemA.id);
    expect(recalculated, 'el ítem recalculado sale en el siguiente pull').toBeDefined();
    expect(Number(recalculated?.serverSeq), 'serverSeq del ítem recalculado > cursor').toBeGreaterThan(
      cursorAfterTue,
    );
    expect(recalculated, 'el ítem recalculado cambia de versión/estado').not.toEqual(itemAfterTue);
    expect(
      incremental.view.attempts.map((row) => row.id),
      'el pull incremental trae el intento del lunes',
    ).toEqual([mondayA.attemptId]);
    const dbA = await fetchLearnerItemDb(emailA, itemA.id);
    const attemptsA = (await fetchAttemptsDb(emailA)).filter(
      (row) => row.learnerItemId === itemA.id,
    );
    expect(attemptsA.map((row) => row.id).sort(), 'A: 2 intentos en el ítem').toEqual(
      [mondayA.attemptId, tuesdayA.attemptId].sort(),
    );
    // En BD el orden es por serverSeq (martes se insertó primero); el orden
    // canónico del ítem es por occurredAt: lunes → martes.
    expect(
      attemptsA.map((row) => row.occurredAt).sort(),
      'A: intentos en orden lunes→martes',
    ).toEqual([monday, tuesday]);
    expect(await countReviewLogsDb(emailA, itemA.id), 'A: review logs regenerados (2, no 3)').toBe(2);
    expect(recalculated, 'estado del pull = BD').toMatchObject({
      id: itemA.id,
      masteryState: dbA.masteryState,
      consecutiveAgain: dbA.consecutiveAgain,
    });
    expect(
      (Array.isArray(recalculated?.advanceDays) ? recalculated.advanceDays : [])
        .map((value) => String(value))
        .sort(),
      'advanceDays del pull = BD (día local)',
    ).toEqual(
      (Array.isArray(dbA.advanceDays) ? dbA.advanceDays : [])
        .map((value) => bogotaDay(value))
        .sort(),
    );

    // --- B (control): lunes y luego martes en orden ---
    const mondayB = attemptMutation(itemB.id, { occurredAt: monday });
    const tuesdayB = attemptMutation(itemB.id, { occurredAt: tuesday });
    const ordered = await push(pageB.request, [mondayB, tuesdayB]);
    expect(ordered.results.map((row) => row.status), 'B: lunes y martes accepted').toEqual([
      'accepted',
      'accepted',
    ]);
    const pullB = await pull(pageB.request, 0);
    if (!pullB.view) throw new Error('pull B sin vista');
    const itemBView = byId(pullB.view.learnerItems, itemB.id);
    expect(itemBView, 'B: ítem en pull').toBeDefined();
    expect(await countReviewLogsDb(emailB, itemB.id), 'B: 2 review logs').toBe(2);

    // Estado final equivalente (mismo ítem/sentido, mismos intentos en distinto orden).
    const comparable = {
      masteryState: recalculated?.masteryState,
      advanceDays: recalculated?.advanceDays,
      consecutiveAgain: recalculated?.consecutiveAgain,
      receptiveFsrs: fsrsCore(recalculated?.receptiveFsrs),
      productiveFsrs: fsrsCore(recalculated?.productiveFsrs),
    };
    expect(
      {
        masteryState: itemBView?.masteryState,
        advanceDays: itemBView?.advanceDays,
        consecutiveAgain: itemBView?.consecutiveAgain,
        receptiveFsrs: fsrsCore(itemBView?.receptiveFsrs),
        productiveFsrs: fsrsCore(itemBView?.productiveFsrs),
      },
      'A (martes→lunes) y B (lunes→martes) acaban con el mismo estado/FSRS',
    ).toEqual(comparable);
    expect(comparable.receptiveFsrs, 'FSRS receptiva del ítem recalculado').not.toBeNull();

    // --- 60 intentos en 3 días sobre item60, en orden; reenvío → duplicate ---
    const dayTimes = [now - 3 * DAY_MS, now - 2 * DAY_MS, now - 1 * DAY_MS];
    const batches60: Array<Array<Mutation & { attemptId: string }>> = [];
    const muts60: Array<Mutation & { attemptId: string }> = [];
    for (let day = 0; day < 3; day += 1) {
      const batch: Array<Mutation & { attemptId: string }> = [];
      for (let index = 0; index < 20; index += 1) {
        batch.push(
          attemptMutation(item60.id, {
            occurredAt: iso((dayTimes[day] ?? now) + index * 5 * 60_000),
          }),
        );
      }
      batches60.push(batch);
      muts60.push(...batch);
    }
    const pushed60: string[] = [];
    for (const [index, batch] of batches60.entries()) {
      const sent = await push(page.request, batch);
      expect(sent.res.status(), `60: lote día ${index + 1} 200`).toBe(200);
      expect(sent.results.map((row) => row.status), `60: lote día ${index + 1} accepted`).toEqual(
        batch.map(() => 'accepted'),
      );
      pushed60.push(...batch.map((mutation) => mutation.attemptId));
    }
    const attempts60 = (await fetchAttemptsDb(emailA))
      .filter((row) => row.learnerItemId === item60.id)
      .map((row) => row.id);
    expect(attempts60.length, '60 intentos en el ítem').toBe(60);
    expect(attempts60, '60 intentos en orden (día 1 → día 3)').toEqual(pushed60);
    expect(new Set(attempts60).size, '60 intentos únicos').toBe(60);
    expect(await countReviewLogsDb(emailA, item60.id), '60 review logs').toBe(60);
    const retryDay2 = await push(page.request, batches60[1] ?? []);
    expect(retryDay2.results.map((row) => row.status), 'reintento día 2 → duplicate').toEqual(
      (batches60[1] ?? []).map(() => 'duplicate'),
    );
    expect(
      (await fetchAttemptsDb(emailA)).filter((row) => row.learnerItemId === item60.id).length,
      'reintento no duplica los 60',
    ).toBe(60);
    expect(await countReviewLogsDb(emailA, item60.id), 'reintento no duplica review logs').toBe(60);

    // --- Retención: un push poda processed_mutations con >30 días ---
    const oldMutationId = randomUUID();
    await insertProcessedMutationDb(emailA, oldMutationId, 31);
    expect(await processedMutationExists(oldMutationId), 'mutación vieja sembrada').toBe(true);
    const retentionItem = recognizedA.find(
      (item) => item.id !== itemA.id && item.id !== item60.id && item.senseId !== null,
    );
    if (!retentionItem) throw new Error('Falta ítem para el push de retención');
    const fresh = attemptMutation(retentionItem.id, { occurredAt: iso(Date.now() + 60_000) });
    const retentionPush = await push(page.request, [fresh]);
    expect(retentionPush.results[0], 'push válido tras poda').toMatchObject({ status: 'accepted' });
    expect(await processedMutationExists(oldMutationId), 'mutación >30 días podada').toBe(false);
    expect(await processedMutationExists(fresh.mutation_id), 'mutación nueva conservada').toBe(true);
    expect(await processedMutationExists(mondayA.mutation_id), 'mutación reciente conservada').toBe(
      true,
    );
    await contextB.close();
  });

  test('pull paginado: ≤500 filas totales, cursor exclusivo, hasMore y 501 intentos directos', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const { email } = await completeLearner(page, 'sync-paging');
    const items = await fetchSyncItems(email);
    const recognized = items.filter((item) => item.masteryState !== 'captured');
    const target = recognized.find((item) => item.masteryState === 'recognized');
    if (!target) throw new Error('Falta ítem reconocido para paginar');
    await insertRawAttemptsDb(email, target.id, 501);

    const before = await pull(page.request, 0);
    if (!before.view) throw new Error('pull 0 sin vista');
    expect(pageRows(before.view), 'primera página = 500 filas').toBe(500);
    expect(before.view.hasMore, 'hasMore en la primera página').toBe(true);
    expect(before.view.cursor, 'cursor de la primera página').toBeGreaterThan(0);

    const pages = [before.view];
    let cursor = before.view.cursor;
    for (let guard = 0; guard < 5; guard += 1) {
      const next = await pull(page.request, cursor);
      if (!next.view) throw new Error('pull siguiente sin vista');
      pages.push(next.view);
      expect(pageRows(next.view), 'página ≤500').toBeLessThanOrEqual(500);
      if (!next.view.hasMore) {
        cursor = next.view.cursor;
        break;
      }
      expect(next.view.cursor, 'cursor avanza').toBeGreaterThan(cursor);
      cursor = next.view.cursor;
    }
    const last = pages[pages.length - 1];
    expect(last?.hasMore, 'última página sin hasMore').toBe(false);
    expect(pages.length, 'se necesitan al menos 2 páginas').toBeGreaterThanOrEqual(2);
    for (const pageView of pages.slice(1)) {
      expect(pageRows(pageView), 'páginas siguientes ≤500').toBeLessThanOrEqual(500);
    }

    const allAttempts = pages.flatMap((pageView) => pageView.attempts.map((row) => String(row.id)));
    expect(allAttempts.length, '501 intentos repartidos').toBe(501);
    expect(new Set(allAttempts).size, 'ningún intento repetido entre páginas').toBe(501);

    const allItems = pages.flatMap((pageView) => pageView.learnerItems.map((row) => String(row.id)));
    expect(allItems.length, 'todos los ítems del learner').toBe(items.length);
    expect(new Set(allItems).size, 'ítems sin duplicar').toBe(items.length);

    const emptyPage = await pull(page.request, last?.cursor ?? cursor);
    expect(emptyPage.view, 'pull tras el final').toMatchObject({
      hasMore: false,
      learnerItems: [],
      attempts: [],
      plans: [],
    });

    // Cursor exclusivo: repetir con el cursor anterior no repite filas ya vistas.
    const page2 = pages[1];
    if (page2) {
      const again = await pull(page.request, before.view.cursor);
      expect(again.view?.attempts.length, 'mismo cursor → misma página').toBe(
        page2.attempts.length,
      );
      expect(again.view?.cursor).toBe(page2.cursor);
    }
  });
});
