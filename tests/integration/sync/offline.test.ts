/**
 * H-205 PR3 · servidor: pending evaluation, session.completed y bundle offline.
 *
 * Cubre (BD real, FSRS sin fuzz):
 * - pending: no toca FSRS/ReviewLog/estado; el pull (con evaluador) lo evalúa y
 *   devuelve el mismo intento con `result.pendingEvaluation:false`+`grade`+
 *   `evaluation` y `serverSeq` nuevo; el ítem y sus `review_logs` se recalculan
 *   en orden; free_production detected true → transfer; detected false → again
 *   sin transferir; replay inválido o evaluador que falla → sigue pending;
 *   aislamiento A/B (el pull de A no evalúa los pending de B).
 * - 60 intentos en 3 días con 55 pending: mismo estado/ReviewLogs que el
 *   control evaluado en orden; reintento → duplicate.
 * - session.completed: validación, idempotencia (mutation_id), clock skew,
 *   chunk inválido, y `completeOfflineSession` en planning (crea/cierra/
 *   conserva máximos/chunk del aprendiz/`localDay`).
 * - Bundle offline: turnos deterministas con `outcomes[grade]` + `grading` +
 *   feedback, pending production sin outcomes, FE con `itemAfter`, labels,
 *   counts y `session`; handler HTTP 401/403/404/200.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import { createSyncFor, type SyncService } from '../../../src/lib/server/sync';
import { createSyncHttpHandlers, type SyncHttpEvent } from '../../../src/lib/server/sync-http';
import { createOfflineSessionFor } from '../../../src/lib/server/offline-session';
import {
	createFakePendingEvaluator,
	FAKE_EVALUATOR_VERSION
} from '../../../src/lib/server/modules/sync/infrastructure/fake-evaluator';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createDrizzlePlanningRepository } from '../../../src/lib/server/modules/planning/infrastructure/repository';
import * as planningSchema from '../../../src/lib/server/modules/planning/infrastructure/schema';
import { createPlanningService } from '../../../src/lib/server/modules/planning/application/service';
import { buildActivity, buildOfflineGrading } from '../../../src/lib/server/modules/activities/domain/activity';
import type { ActivityView, OfflineGrading, PracticeCard } from '../../../src/lib/server/modules/activities/domain/activity';
import type {
	CompleteOfflineSessionInput,
	FirstEncounterView
} from '../../../src/lib/server/modules/planning/application/service';
import type {
	PlanSnapshotRecord,
	PlanningLearnerGateway
} from '../../../src/lib/server/ports/planning';
import type { PendingEvaluator } from '../../../src/lib/server/ports/sync';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

// Días locales Bogotá (09:00 = 14:00Z; FE 08:00 = 13:00Z)
const D1_FE = '2026-12-21T13:00:00.000Z';
const D1_9 = '2026-12-21T14:00:00.000Z';
const D2_9 = '2026-12-22T14:00:00.000Z';
const D2_10 = '2026-12-22T15:00:00.000Z';
const D3_9 = '2026-12-23T14:00:00.000Z';
const D3_10 = '2026-12-23T15:00:00.000Z';
const D3_11 = '2026-12-23T16:00:00.000Z';
const D4_9 = '2026-12-24T14:00:00.000Z';
const D4_10 = '2026-12-24T15:00:00.000Z';
const D4_11 = '2026-12-24T16:00:00.000Z';
const NOW = '2026-12-24T20:00:00.000Z';

const syncDb = drizzle(pool, { schema: syncSchema });
let lockClient: pg.Client | null = null;

async function cleanup(): Promise<void> {
	await pool.query(
		"delete from planning.practice_sessions where learner_id in (select id from identity.users where email like 'ltest-%@example.test')"
	);
	await resetLearnerTables();
}

beforeAll(async () => {
	lockClient = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
	await cleanup();
});
beforeEach(async () => {
	await cleanup();
});
afterAll(async () => {
	await cleanup();
	if (lockClient) {
		const client = lockClient;
		lockClient = null;
		try {
			await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
		} finally {
			await client.end();
		}
	}
	await closeAll();
});

type PlanningFake = ReturnType<typeof makePlanningFake>;

function makePlanningFake() {
	const calls: CompleteOfflineSessionInput[] = [];
	let nextResult: { status: 'accepted' } | { status: 'rejected'; reason: 'invalid_chunk' | 'invalid_session' } = {
		status: 'accepted'
	};
	return {
		calls,
		setResult(result: typeof nextResult) {
			nextResult = result;
		},
		async listChangedSnapshotsSince() {
			return { plans: [], hasMore: false };
		},
		async getEstimatesForSync() {
			return null;
		},
		async completeOfflineSession(_learnerId: string, input: CompleteOfflineSessionInput) {
			calls.push(input);
			return nextResult;
		}
	};
}

function syncWith(options: {
	planning?: PlanningFake;
	evaluator?: PendingEvaluator | null;
	clock?: { now(): Date };
} = {}): SyncService {
	return createSyncFor(syncDb, {
		learner,
		planning: options.planning ?? makePlanningFake(),
		content: { getVersion: async () => 'docs-v0.8.43' },
		evaluator: options.evaluator === undefined ? createFakePendingEvaluator() : options.evaluator,
		clock: options.clock ?? { now: () => new Date(NOW) }
	});
}

function attemptMutation(
	itemId: string,
	opts: {
		occurredAt: string;
		attemptId?: string;
		mutationId?: string;
		family?: 'recognition' | 'cued_recall' | 'production' | 'free_production';
		result?: Record<string, unknown> | null;
		response?: string;
	} = { occurredAt: D1_9 }
): Record<string, unknown> {
	const family = opts.family ?? 'recognition';
	const baseResult = opts.result === undefined ? { correct: true } : opts.result;
	const result =
		baseResult === null
			? null
			: {
					latencyMs: 1000,
					hintsUsed: 0,
					secondAttempt: false,
					minorErrorAccepted: false,
					...baseResult
				};
	return {
		mutation_id: opts.mutationId ?? randomUUID(),
		type: 'attempt.recorded',
		occurred_at: opts.occurredAt,
		payload: {
			attempt: {
				id: opts.attemptId ?? randomUUID(),
				learner_item_id: itemId,
				activity_type: family === 'recognition' ? 'multiple_choice' : family === 'cued_recall' ? 'fill_blanks' : 'write_definition',
				family,
				exam_part: family === 'recognition' ? 'RUE1' : 'RUE2',
				subskill_codes: ['RUE1.PHRV'],
				response: opts.response ?? 'texto de prueba',
				result,
				occurred_at: opts.occurredAt
			}
		}
	};
}

function feMutation(itemId: string, occurredAt: string, attemptId?: string): Record<string, unknown> {
	return {
		mutation_id: randomUUID(),
		type: 'first_encounter.completed',
		occurred_at: occurredAt,
		payload: {
			attempt_id: attemptId ?? randomUUID(),
			learner_item_id: itemId,
			now_you: 'A new problem came up at work.',
			now_you_attempts: 1,
			copied: false,
			latency_ms: 12000,
			occurred_at: occurredAt
		}
	};
}

function sessionMutation(
	payload: Record<string, unknown>,
	mutationId?: string
): Record<string, unknown> {
	return {
		mutation_id: mutationId ?? randomUUID(),
		type: 'session.completed',
		occurred_at: NOW,
		payload
	};
}

async function push(
	svc: SyncService,
	learnerId: string,
	mutations: unknown[]
): Promise<Array<{ mutation_id: string; status: string; reason?: string }>> {
	return (await svc.push(learnerId, { mutations })).results;
}

async function seedItem(): Promise<{ learnerId: string; itemId: string; actor: Actor }> {
	const { learnerId, actor } = await createLearnerUser();
	const senseId = await createSenseFixture();
	const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(D1_FE) });
	return { learnerId, itemId: seeded.item.id, actor };
}

/** Deja un ítem en `produced_cued` (FE + 2 reconocimientos + 2 recuerdos). */
async function setupProducedCued(learnerId: string, itemId: string): Promise<void> {
	const setup = syncWith({ evaluator: null });
	const results = await push(setup, learnerId, [
		feMutation(itemId, D1_FE),
		attemptMutation(itemId, { occurredAt: D1_9 }),
		attemptMutation(itemId, { occurredAt: D2_9 }),
		attemptMutation(itemId, { occurredAt: D2_10, family: 'cued_recall' }),
		attemptMutation(itemId, { occurredAt: D3_9, family: 'cued_recall' })
	]);
	expect(results.every((r) => r.status === 'accepted')).toBe(true);
}

async function itemRow(learnerId: string, itemId: string) {
	const result = await pool.query<{
		mastery_state: string;
		receptive_fsrs: Record<string, unknown> | null;
		productive_fsrs: Record<string, unknown> | null;
		advance_days: Array<string | Date>;
		consecutive_again: { receptive: number; productive: number };
		version: number;
		server_seq: string;
	}>(
		`select mastery_state, receptive_fsrs, productive_fsrs, advance_days, consecutive_again, version, server_seq
		   from learner.learner_items where learner_id = $1 and id = $2`,
		[learnerId, itemId]
	);
	const row = result.rows[0]!;
	return {
		...row,
		advance_days: row.advance_days.map((value) =>
			typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10)
		)
	};
}

async function attemptRow(learnerId: string, attemptId: string) {
	const result = await pool.query<{
		result: Record<string, unknown> | null;
		server_seq: string;
	}>('select result, server_seq from learner.attempts where learner_id = $1 and id = $2', [
		learnerId,
		attemptId
	]);
	return result.rows[0]!;
}

async function counts(learnerId: string): Promise<{ attempts: number; reviewLogs: number }> {
	const attempts = await pool.query<{ count: string }>(
		'select count(*)::text as count from learner.attempts where learner_id = $1',
		[learnerId]
	);
	const logs = await pool.query<{ count: string }>(
		`select count(*)::text as count from learner.review_logs rl
		   join learner.learner_items li on li.id = rl.learner_item_id where li.learner_id = $1`,
		[learnerId]
	);
	return { attempts: Number(attempts.rows[0]!.count), reviewLogs: Number(logs.rows[0]!.count) };
}

function withoutCardIds(card: unknown): unknown {
	if (!card || typeof card !== 'object') return card;
	return { ...(card as Record<string, unknown>), cardId: '<item>' };
}

function comparable(row: Awaited<ReturnType<typeof itemRow>>) {
	return {
		masteryState: row.mastery_state,
		receptiveFsrs: withoutCardIds(row.receptive_fsrs),
		productiveFsrs: withoutCardIds(row.productive_fsrs),
		advanceDays: row.advance_days,
		consecutiveAgain: row.consecutive_again
	};
}

describe('H-205 PR3 · evaluador fake y pending evaluation', () => {
	it('fake determinista: production vacío/1 palabra/≥2 y free_production detected; categorías mapean a nota', async () => {
		const evaluator = createFakePendingEvaluator();
		const evaluate = (family: 'production' | 'free_production', response: string) =>
			evaluator.evaluate({ attemptId: randomUUID(), family, activityType: 'write_definition', response });
		expect(await evaluate('production', '')).toMatchObject({
			category: 'blocking_error',
			evaluator: 'fake',
			version: FAKE_EVALUATOR_VERSION
		});
		expect(await evaluate('production', '   ')).toMatchObject({ category: 'blocking_error' });
		expect(await evaluate('production', 'unsupported')).toMatchObject({ category: 'minor_error' });
		expect(await evaluate('production', 'It means to resolve a problem')).toMatchObject({
			category: 'correct'
		});
		expect(await evaluate('free_production', 'gave up')).toMatchObject({
			category: 'blocking_error',
			detected: false
		});
		expect(await evaluate('free_production', 'I gave up smoking last year')).toMatchObject({
			category: 'correct',
			detected: true
		});
	});

	it('pending no toca FSRS/ReviewLog/estado; el pull con evaluador lo evalúa (mismo id, serverSeq nuevo, ítem y logs recalculados) y aísla A/B', async () => {
		const a = await seedItem();
		const b = await seedItem();
		await setupProducedCued(a.learnerId, a.itemId);
		await setupProducedCued(b.learnerId, b.itemId);
		const setup = syncWith({ evaluator: null });
		const pendingAttemptId = randomUUID();
		const pendingB = randomUUID();
		expect(
			(await push(setup, a.learnerId, [
				attemptMutation(a.itemId, {
					occurredAt: D3_10,
					family: 'production',
					result: null,
					attemptId: pendingAttemptId,
					response: 'It means to solve a problem'
				})
			]))[0]
		).toMatchObject({ status: 'accepted' });
		expect(
			(await push(setup, b.learnerId, [
				attemptMutation(b.itemId, {
					occurredAt: D3_10,
					family: 'production',
					result: null,
					attemptId: pendingB,
					response: 'oneword'
				})
			]))[0]
		).toMatchObject({ status: 'accepted' });

		// Pending: intento guardado sin nota, sin ReviewLog ni cambio de ítem.
		const itemBefore = await itemRow(a.learnerId, a.itemId);
		const attemptBefore = await attemptRow(a.learnerId, pendingAttemptId);
		expect(attemptBefore.result).toEqual({ pendingEvaluation: true });
		expect(await counts(a.learnerId)).toEqual({ attempts: 6, reviewLogs: 4 });
		expect(itemBefore.mastery_state).toBe('produced_cued');
		expect(itemBefore.advance_days).toEqual([]);

		// El pull de A evalúa el pending de A; el de B sigue pending (A/B aislados).
		const evalSvc = syncWith();
		const pulledA = await evalSvc.pull(a.learnerId, 0);
		expect(pulledA.serverTime).toBe(NOW);
		const evaluated = (pulledA.attempts as Array<Record<string, unknown>>).find(
			(attempt) => attempt.id === pendingAttemptId
		);
		expect(evaluated).toMatchObject({
			id: pendingAttemptId,
			family: 'production',
			track: 'productive',
			result: {
				pendingEvaluation: false,
				grade: 'good',
				correct: true,
				evaluation: {
					category: 'correct',
					evaluator: 'fake',
					version: FAKE_EVALUATOR_VERSION
				}
			}
		});
		expect(Number(evaluated?.serverSeq)).toBeGreaterThan(Number(attemptBefore.server_seq));
		expect(await attemptRow(b.learnerId, pendingB)).toMatchObject({
			result: { pendingEvaluation: true }
		});

		// Ítem: produced_cued con avance del día local (production good), versión+1,
		// serverSeq nuevo; ReviewLogs: 1 nuevo (productive/good) → 5.
		const itemAfter = await itemRow(a.learnerId, a.itemId);
		expect(itemAfter.mastery_state).toBe('produced_cued');
		expect(itemAfter.advance_days).toEqual(['2026-12-23']);
		expect(itemAfter.version).toBe(itemBefore.version + 1);
		expect(Number(itemAfter.server_seq)).toBeGreaterThan(Number(itemBefore.server_seq));
		expect(await counts(a.learnerId)).toEqual({ attempts: 6, reviewLogs: 5 });
		const newLog = await pool.query<{ grade: string; track: string; reviewed_at: Date }>(
			`select grade, track, reviewed_at from learner.review_logs
			  where learner_item_id = $1 order by reviewed_at desc limit 1`,
			[a.itemId]
		);
		expect(newLog.rows[0]).toMatchObject({ grade: 'good', track: 'productive' });

		// Pull incremental con cursor anterior: trae intento e ítem con seq > cursor.
		const delta = await evalSvc.pull(a.learnerId, Number(attemptBefore.server_seq));
		const itemDelta = (delta.learnerItems as Array<Record<string, unknown>>).find(
			(item) => item.id === a.itemId
		);
		expect(itemDelta).toMatchObject({ masteryState: 'produced_cued' });
		expect(
			(delta.attempts as Array<Record<string, unknown>>).some((x) => x.id === pendingAttemptId)
		).toBe(true);

		// Segunda evaluación del mismo intento (pull de nuevo) es idempotente.
		const again = await evalSvc.pull(a.learnerId, 0);
		expect(await counts(a.learnerId)).toEqual({ attempts: 6, reviewLogs: 5 });
		expect(
			(again.attempts as Array<Record<string, unknown>>).filter((x) => x.id === pendingAttemptId)
		).toHaveLength(1);
		// B se evalúa en su propio pull: 1 palabra → minor_error → hard.
		const pulledB = await evalSvc.pull(b.learnerId, 0);
		const evaluatedB = (pulledB.attempts as Array<Record<string, unknown>>).find(
			(x) => x.id === pendingB
		);
		expect(evaluatedB).toMatchObject({
			result: { pendingEvaluation: false, grade: 'hard', evaluation: { category: 'minor_error' } }
		});
		expect(await counts(b.learnerId)).toEqual({ attempts: 6, reviewLogs: 5 });
	});

	it('pending se evalúa también al final del push; free_production: detected true → transfer; detected false → again sin transferir', async () => {
		const found = await seedItem();
		const notFound = await seedItem();
		await setupProducedCued(found.learnerId, found.itemId);
		await setupProducedCued(notFound.learnerId, notFound.itemId);
		const svc = syncWith();
		// Llevar ambos a produced_free (production good en D4 tras avance de D3).
		expect(
			(await push(svc, found.learnerId, [
				attemptMutation(found.itemId, { occurredAt: D3_10, family: 'production' }),
				attemptMutation(found.itemId, { occurredAt: D4_9, family: 'production' })
			])).every((r) => r.status === 'accepted')
		).toBe(true);
		expect(
			(await push(svc, notFound.learnerId, [
				attemptMutation(notFound.itemId, { occurredAt: D3_10, family: 'production' }),
				attemptMutation(notFound.itemId, { occurredAt: D4_9, family: 'production' })
			])).every((r) => r.status === 'accepted')
		).toBe(true);
		expect((await itemRow(found.learnerId, found.itemId)).mastery_state).toBe('produced_free');
		expect((await itemRow(notFound.learnerId, notFound.itemId)).mastery_state).toBe('produced_free');

		const goodId = randomUUID();
		const badId = randomUUID();
		expect(
			(await push(svc, found.learnerId, [
				attemptMutation(found.itemId, {
					occurredAt: D4_10,
					family: 'free_production',
					result: null,
					attemptId: goodId,
					response: 'I gave up smoking last year'
				}),
				attemptMutation(found.itemId, {
					occurredAt: D4_11,
					family: 'free_production',
					result: null,
					attemptId: badId,
					response: 'nope'
				})
			])).map((r) => r.status)
		).toEqual(['accepted', 'accepted']);
		const pulled = await svc.pull(found.learnerId, 0);
		const attempts = pulled.attempts as Array<Record<string, unknown>>;
		expect(attempts.find((x) => x.id === goodId)).toMatchObject({
			result: {
				pendingEvaluation: false,
				grade: 'good',
				detected: true,
				evaluation: { category: 'correct', detected: true }
			}
		});
		expect(attempts.find((x) => x.id === badId)).toMatchObject({
			result: {
				pendingEvaluation: false,
				grade: 'again',
				detected: false,
				evaluation: { category: 'blocking_error', detected: false }
			}
		});
		// detected true → transferred; detected false (mismo ítem, después) → again
		// (fallo productivo: no transfiere; no hay estado por debajo de transferred
		//  con un solo fallo).
		const finalItem = await itemRow(found.learnerId, found.itemId);
		expect(finalItem.mastery_state).toBe('transferred');
		expect(finalItem.consecutive_again.productive).toBe(1);

		// El otro aprendiz: solo free_production detected=false → se queda en produced_free.
		await push(svc, notFound.learnerId, [
			attemptMutation(notFound.itemId, {
				occurredAt: D4_10,
				family: 'free_production',
				result: null,
				response: 'too short'
			})
		]);
		await svc.pull(notFound.learnerId, 0);
		expect((await itemRow(notFound.learnerId, notFound.itemId)).mastery_state).toBe('produced_free');
		expect(await counts(notFound.learnerId)).toEqual({ attempts: 8, reviewLogs: 7 });
		expect(await counts(found.learnerId)).toEqual({ attempts: 9, reviewLogs: 8 });
	});

	it('fixture inconsistente: placement + 1 cued_recall el mismo día deja recognized; el pending production no aplica y sigue pending (sin tocar estado)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(D1_FE)
		});
		const itemId = seeded.createdIds[0]!;
		const setup = syncWith({ evaluator: null });
		await push(setup, learnerId, [
			attemptMutation(itemId, { occurredAt: D1_9, family: 'cued_recall' })
		]);
		const afterOneDay = await itemRow(learnerId, itemId);
		// cued_recall good un solo día sobre recognized: aún recognized (avance 1 día).
		expect(afterOneDay.mastery_state).toBe('recognized');
		expect(afterOneDay.advance_days).toEqual(['2026-12-21']);
		const pendingId = randomUUID();
		await push(setup, learnerId, [
			attemptMutation(itemId, {
				occurredAt: '2026-12-21T15:00:00.000Z',
				family: 'production',
				result: null,
				attemptId: pendingId,
				response: 'A test answer that was not sent.'
			})
		]);
		const beforeCounts = await counts(learnerId);
		await syncWith().pull(learnerId, 0);
		// Replay: recognized → production no permitida en recognized → invalid → sigue pending.
		expect(await attemptRow(learnerId, pendingId)).toMatchObject({
			result: { pendingEvaluation: true }
		});
		expect(await itemRow(learnerId, itemId)).toEqual(afterOneDay);
		expect(await counts(learnerId)).toEqual(beforeCounts);
	});

	it('fixture tipo e2e: ítem placement (baseline recognized) + 2 cued_recall en 2 días → produced_cued + pending production → se evalúa (good) y estado/ReviewLogs correctos', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(D1_FE)
		});
		const itemId = seeded.createdIds[0]!;
		const setup = syncWith({ evaluator: null });
		// Historial real: 2 cued_recall (fill_blanks) en días locales distintos → produced_cued.
		expect(
			(
				await push(setup, learnerId, [
					attemptMutation(itemId, { occurredAt: D1_9, family: 'cued_recall' }),
					attemptMutation(itemId, { occurredAt: D2_9, family: 'cued_recall' })
				])
			).every((r) => r.status === 'accepted')
		).toBe(true);
		expect((await itemRow(learnerId, itemId)).mastery_state).toBe('produced_cued');
		// Pending production de hoy (6 palabras → fake correct → good).
		const pendingId = randomUUID();
		expect(
			(await push(setup, learnerId, [
				attemptMutation(itemId, {
					occurredAt: D3_10,
					family: 'production',
					result: null,
					attemptId: pendingId,
					response: 'A test answer that was not sent.'
				})
			]))[0]
		).toMatchObject({ status: 'accepted' });
		expect(await attemptRow(learnerId, pendingId)).toMatchObject({
			result: { pendingEvaluation: true }
		});
		// Pull con evaluador: se evalúa y aplica.
		const evalSvc = syncWith();
		await evalSvc.pull(learnerId, 0);
		expect(await attemptRow(learnerId, pendingId)).toMatchObject({
			result: {
				pendingEvaluation: false,
				grade: 'good',
				correct: true,
				evaluation: { category: 'correct', evaluator: 'fake' }
			}
		});
		const item = await itemRow(learnerId, itemId);
		// production good el día 1 sobre produced_cued avanza 1 día: sigue produced_cued
		// (produced_free requiere 2 días de production; transferred, free_production detected).
		expect(item.mastery_state).toBe('produced_cued');
		expect(item.advance_days).toEqual(['2026-12-23']);
		// 2 logs cued_recall + 1 production.
		expect(await counts(learnerId)).toEqual({ attempts: 3, reviewLogs: 3 });
	});

	it('evaluación ordenada: un pending más antiguo que un intento ya aplicado se rehace en (occurred_at, id) y los ReviewLogs salen en orden', async () => {
		const { learnerId, itemId } = await seedItem();
		await setupProducedCued(learnerId, itemId);
		const setup = syncWith({ evaluator: null });
		const pendingId = randomUUID();
		await push(setup, learnerId, [
			attemptMutation(itemId, {
				occurredAt: D3_10,
				family: 'production',
				result: null,
				attemptId: pendingId,
				response: 'It means to solve a problem'
			})
		]);
		// Intento posterior (D3 11:00) aplicado incrementalmente mientras el pending sigue sin evaluar.
		const newerId = randomUUID();
		expect(
			(await push(setup, learnerId, [
				attemptMutation(itemId, {
					occurredAt: D3_11,
					family: 'production',
					attemptId: newerId,
					result: { correct: true }
				})
			]))[0]
		).toMatchObject({ status: 'accepted' });
		const evalSvc = syncWith();
		await evalSvc.pull(learnerId, 0);
		const item = await itemRow(learnerId, itemId);
		expect(item.mastery_state).toBe('produced_cued');
		expect(item.advance_days).toEqual(['2026-12-23']);
		// 4 logs de setup + 2 de production, en orden D3 10:00 (pending) → D3 11:00.
		const logs = await pool.query<{ attempt_id: string; grade: string; reviewed_at: Date }>(
			'select attempt_id, grade, reviewed_at from learner.review_logs where learner_item_id = $1 order by reviewed_at, id',
			[itemId]
		);
		expect(logs.rows).toHaveLength(6);
		expect(logs.rows.map((r) => r.attempt_id).slice(-2)).toEqual([pendingId, newerId]);
		// pending good (categoría correct) y el posterior production rápido → easy (map-v1).
		expect(logs.rows.slice(-2).map((r) => r.grade)).toEqual(['good', 'easy']);
		expect(await counts(learnerId)).toEqual({ attempts: 7, reviewLogs: 6 });
	});

	it('replay inválido o evaluador que falla: el pending sigue pending sin tocar FSRS/ReviewLog; no rompe push/pull', async () => {
		const { learnerId, itemId } = await seedItem();
		const setup = syncWith({ evaluator: null });
		// FE + pending production en un ítem noticed: producción no es válida en noticed.
		const pendingId = randomUUID();
		await push(setup, learnerId, [feMutation(itemId, D1_FE)]);
		await push(setup, learnerId, [
			attemptMutation(itemId, {
				occurredAt: D2_9,
				family: 'production',
				result: null,
				attemptId: pendingId,
				response: 'It means to solve a problem'
			})
		]);
		const before = await itemRow(learnerId, itemId);
		const beforeCounts = await counts(learnerId);
		expect(before.mastery_state).toBe('noticed');
		const evalSvc = syncWith();
		const pulled = await evalSvc.pull(learnerId, 0);
		expect(pulled.serverTime).toBe(NOW);
		expect(await attemptRow(learnerId, pendingId)).toMatchObject({
			result: { pendingEvaluation: true }
		});
		expect(await itemRow(learnerId, itemId)).toEqual(before);
		expect(await counts(learnerId)).toEqual(beforeCounts);

		// Evaluador que lanza: push y pull no fallan; el pending se conserva.
		const throwing: PendingEvaluator = {
			async evaluate() {
				throw new Error('proveedor caído');
			}
		};
		const flaky = syncWith({ evaluator: throwing });
		const pushed = await flaky.push(learnerId, { mutations: [] });
		expect(pushed.serverTime).toBe(NOW);
		const pulled2 = await flaky.pull(learnerId, 0);
		expect(pulled2.serverTime).toBe(NOW);
		expect(await attemptRow(learnerId, pendingId)).toMatchObject({
			result: { pendingEvaluation: true }
		});
		expect(await itemRow(learnerId, itemId)).toEqual(before);
	});

	it('60 intentos en 3 días (5 setup + 55 pending production): mismo estado/ReviewLogs que el control evaluado en orden; reintento → duplicate', async () => {
		const control = await seedItem();
		const test = await seedItem();
		const setupMutations = (itemId: string) => [
			feMutation(itemId, D1_FE),
			attemptMutation(itemId, { occurredAt: D1_9 }),
			attemptMutation(itemId, { occurredAt: D2_9 }),
			attemptMutation(itemId, { occurredAt: D2_10, family: 'cued_recall' }),
			attemptMutation(itemId, { occurredAt: D3_9, family: 'cued_recall' })
		];
		const pendingMutations = (itemId: string) =>
			Array.from({ length: 55 }, (_, i) =>
				attemptMutation(itemId, {
					occurredAt: new Date(Date.UTC(2026, 11, 23, 15, i, 0)).toISOString(),
					family: 'production',
					result: null,
					response: 'It means to solve a problem'
				})
			);
		// Control: todo en un lote con evaluador → evalúa al final en orden.
		const orderedSvc = syncWith();
		const controlBatch = [...setupMutations(control.itemId), ...pendingMutations(control.itemId)];
		expect(controlBatch).toHaveLength(60);
		const controlResults = await push(orderedSvc, control.learnerId, controlBatch);
		expect(controlResults.every((r) => r.status === 'accepted')).toBe(true);
		// Test: setup y pending sin evaluador; luego pull con evaluador evalúa los 55.
		const noEval = syncWith({ evaluator: null });
		await push(noEval, test.learnerId, setupMutations(test.itemId));
		await push(noEval, test.learnerId, pendingMutations(test.itemId));
		expect(await counts(test.learnerId)).toEqual({ attempts: 60, reviewLogs: 4 });
		const evalSvc = syncWith();
		await evalSvc.pull(test.learnerId, 0);
		const controlItem = await itemRow(control.learnerId, control.itemId);
		const testItem = await itemRow(test.learnerId, test.itemId);
		expect(comparable(testItem)).toEqual(comparable(controlItem));
		expect(testItem.mastery_state).toBe('produced_cued');
		expect(testItem.advance_days).toEqual(['2026-12-23']);
		expect(await counts(control.learnerId)).toEqual({ attempts: 60, reviewLogs: 59 });
		expect(await counts(test.learnerId)).toEqual({ attempts: 60, reviewLogs: 59 });
		const controlLogs = await pool.query<{ grade: string; track: string }>(
			'select grade, track from learner.review_logs where learner_item_id = $1 order by reviewed_at, id',
			[control.itemId]
		);
		const testLogs = await pool.query<{ grade: string; track: string }>(
			'select grade, track from learner.review_logs where learner_item_id = $1 order by reviewed_at, id',
			[test.itemId]
		);
		expect(testLogs.rows).toEqual(controlLogs.rows);
		// Reintento del lote completo → duplicate, sin duplicar nada.
		const retry = await push(orderedSvc, control.learnerId, controlBatch);
		expect(retry.every((r) => r.status === 'duplicate')).toBe(true);
		expect(await counts(control.learnerId)).toEqual({ attempts: 60, reviewLogs: 59 });
	});
});

describe('H-205 PR3 · session.completed', () => {
	it('sync: payload válido → accepted; repetido → duplicate; started>ended → invalid_payload; chunk inválido del planning → invalid_chunk; clock skew clamp', async () => {
		const { learnerId } = await seedItem();
		const planning = makePlanningFake();
		const svc = syncWith({ planning });
		const chunkId = randomUUID();
		const body = {
			session_id: randomUUID(),
			started_at: '2026-12-23T14:00:00.000Z',
			ended_at: '2026-12-23T15:30:00.000Z',
			chunk_for_tomorrow: chunkId
		};
		const first = sessionMutation(body);
		expect((await push(svc, learnerId, [first]))[0]).toMatchObject({ status: 'accepted' });
		expect(planning.calls).toHaveLength(1);
		expect(planning.calls[0]).toMatchObject({
			sessionId: body.session_id,
			startedAt: new Date(body.started_at),
			endedAt: new Date(body.ended_at),
			chunkForTomorrow: chunkId
		});
		// Mismo mutation_id → duplicate, no vuelve a llamar a planning.
		expect((await push(svc, learnerId, [first]))[0]).toMatchObject({ status: 'duplicate' });
		expect(planning.calls).toHaveLength(1);
		// Mismo payload con otra mutación → accepted (planning idempotente); se llama.
		expect((await push(svc, learnerId, [sessionMutation(body)]))[0]).toMatchObject({
			status: 'accepted'
		});
		expect(planning.calls).toHaveLength(2);

		// started > ended → rejected invalid_payload sin llamar a planning.
		const badOrder = sessionMutation({
			started_at: '2026-12-23T16:00:00.000Z',
			ended_at: '2026-12-23T15:00:00.000Z'
		});
		expect((await push(svc, learnerId, [badOrder]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});
		expect((await push(svc, learnerId, [sessionMutation({ started_at: 'nope', ended_at: NOW })]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});
		expect(planning.calls).toHaveLength(2);

		// chunk inválido (planning) → rejected invalid_chunk.
		planning.setResult({ status: 'rejected', reason: 'invalid_chunk' });
		const badChunk = sessionMutation({
			started_at: '2026-12-23T14:00:00.000Z',
			ended_at: '2026-12-23T15:00:00.000Z',
			chunk_for_tomorrow: randomUUID()
		});
		expect((await push(svc, learnerId, [badChunk]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_chunk'
		});
		// No se marcó como procesada: reenviar vuelve a evaluar (accepted si planning acepta).
		planning.setResult({ status: 'accepted' });
		expect((await push(svc, learnerId, [badChunk]))[0]).toMatchObject({ status: 'accepted' });
		expect(planning.calls).toHaveLength(4);

		// Clock skew: ended_at 2 h en el futuro → se clampan a received_at (NOW).
		planning.calls.length = 0;
		const future = sessionMutation({
			started_at: '2026-12-24T19:30:00.000Z',
			ended_at: '2026-12-24T22:00:00.000Z'
		});
		expect((await push(svc, learnerId, [future]))[0]).toMatchObject({ status: 'accepted' });
		expect(planning.calls[0]).toMatchObject({
			startedAt: new Date('2026-12-24T19:30:00.000Z'),
			endedAt: new Date(NOW)
		});
		// Ambos timestamps en el futuro → se clampan y started=ended=received.
		planning.calls.length = 0;
		const future2 = sessionMutation({
			started_at: '2026-12-24T22:00:00.000Z',
			ended_at: '2026-12-24T23:00:00.000Z'
		});
		expect((await push(svc, learnerId, [future2]))[0]).toMatchObject({ status: 'accepted' });
		expect(planning.calls[0]).toMatchObject({
			startedAt: new Date(NOW),
			endedAt: new Date(NOW)
		});
	});

	it('planning.completeOfflineSession: crea/cierra la sesión del día local, conserva máximos, valida chunk del aprendiz e idempotencia', async () => {
		const planningDb = drizzle(pool, { schema: planningSchema });
		const repository = createDrizzlePlanningRepository(planningDb);
		const { learnerId } = await createLearnerUser();
		const chunkId = randomUUID();
		const baseProfile = {
			sessionTargetMinutes: 18,
			sessionsPerWeek: 6,
			sessionDays: [1, 2, 3, 4, 5, 6],
			timezone: 'America/Bogota',
			examDate: null,
			horizonMonths: 12,
			newItemsPerDay: 10,
			corePacePerDay: 4
		};
		const fakeLearner = {
			getProfile: async () => baseProfile,
			listLearnerItems: async () => [{ id: chunkId, senseId: null }]
		} as unknown as PlanningLearnerGateway;
		const planning = createPlanningService({
			repository,
			content: {} as never,
			assessment: {
				getEstimates: async () => null,
				getPlacementInfo: async () => null,
				getBlockStatus: async () => ({ blockOneComplete: true, nextStep: 'today' })
			},
			learner: fakeLearner,
			clock: { now: () => new Date(NOW) },
			ids: { next: () => randomUUID() }
		});
		const findSession = async (localDay: string) =>
			pool.query<{
				id: string;
				started_at: Date;
				last_active_at: Date;
				review_finished_at: Date | null;
				closed_at: Date | null;
				one_chunk_item_id: string | null;
			}>(
				`select id, started_at, last_active_at, review_finished_at, closed_at, one_chunk_item_id
				   from planning.practice_sessions where learner_id = $1 and local_day = $2::date`,
				[learnerId, localDay]
			);
		const startedAt = new Date('2026-12-23T14:00:00.000Z');
		const endedAt = new Date('2026-12-23T15:30:00.000Z');
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt,
				endedAt,
				chunkForTomorrow: chunkId
			})
		).toEqual({ status: 'accepted' });
		const created = await findSession('2026-12-23');
		expect(created.rows).toHaveLength(1);
		expect(created.rows[0]).toMatchObject({
			started_at: startedAt,
			last_active_at: endedAt,
			closed_at: endedAt,
			review_finished_at: endedAt,
			one_chunk_item_id: chunkId
		});
		// Repetir con el mismo payload: mismos valores, una sola sesión.
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt,
				endedAt,
				chunkForTomorrow: chunkId
			})
		).toEqual({ status: 'accepted' });
		const repeated = await findSession('2026-12-23');
		expect(repeated.rows).toHaveLength(1);
		expect(repeated.rows[0]).toMatchObject({
			started_at: startedAt,
			closed_at: endedAt,
			one_chunk_item_id: chunkId
		});
		// ended_at posterior con chunk null: conserva el máximo y el chunk existente.
		const laterEnd = new Date('2026-12-23T16:00:00.000Z');
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt,
				endedAt: laterEnd,
				chunkForTomorrow: null
			})
		).toEqual({ status: 'accepted' });
		const later = await findSession('2026-12-23');
		expect(later.rows[0]).toMatchObject({
			closed_at: laterEnd,
			review_finished_at: laterEnd,
			one_chunk_item_id: chunkId
		});
		// ended_at anterior no retrocede.
		await planning.completeOfflineSession(learnerId, {
			sessionId: null,
			startedAt,
			endedAt: new Date('2026-12-23T14:15:00.000Z'),
			chunkForTomorrow: null
		});
		expect((await findSession('2026-12-23')).rows[0]).toMatchObject({ closed_at: laterEnd });
		// Otro día local (Bogotá 2026-12-24 22:00 = 2026-12-25T03:00Z) → sesión nueva.
		const nextDayStart = new Date('2026-12-25T03:00:00.000Z');
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt: nextDayStart,
				endedAt: new Date('2026-12-25T03:10:00.000Z'),
				chunkForTomorrow: null
			})
		).toEqual({ status: 'accepted' });
		expect((await findSession('2026-12-24')).rows).toHaveLength(1);
		// Chunk que no es del aprendiz → invalid_chunk; started>ended → invalid_session.
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt,
				endedAt,
				chunkForTomorrow: randomUUID()
			})
		).toEqual({ status: 'rejected', reason: 'invalid_chunk' });
		expect(
			await planning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt: endedAt,
				endedAt: startedAt,
				chunkForTomorrow: null
			})
		).toEqual({ status: 'rejected', reason: 'invalid_session' });
	});

	it('getOfflineSessionPlan es READ-ONLY: sin sesión no crea practice_sessions ni siembra captured (startedAt null); tras session.completed refleja la sesión', async () => {
		const planningDb = drizzle(pool, { schema: planningSchema });
		const repository = createDrizzlePlanningRepository(planningDb);
		const { learnerId, actor } = await createLearnerUser();
		// Snapshots de la semana actual (2026-12-21) y la siguiente (2026-12-28)
		// para que ensureWindow no intente construir el plan (clock NOW = 2026-12-24).
		for (const weekStart of ['2026-12-21', '2026-12-28']) {
			await repository.insertSnapshotIfAbsent({
				id: randomUUID(),
				learnerId,
				weekStart,
				version: 1,
				status: 'provisional',
				algorithmVersion: 'plan-v1',
				inputs: {
					phaveBand: 2,
					newItemsPerDay: 10,
					profile: { assignableMinutes: 120, weeklyWritingMinutes: 30 }
				} as unknown as PlanSnapshotRecord['inputs'],
				allocation: {
					reading: 25,
					use_of_english: 20,
					writing: 20,
					listening: 20,
					speaking: 15
				},
				slots: [],
				writingGenre: 'essay',
				guardsApplied: [],
				explanations: [],
				createdAt: NOW
			});
		}
		const readOnlyProfile = {
			sessionTargetMinutes: 18,
			sessionsPerWeek: 6,
			sessionDays: [1, 2, 3, 4, 5, 6],
			timezone: 'America/Bogota',
			examDate: null,
			horizonMonths: 12,
			newItemsPerDay: 10,
			corePacePerDay: 4
		};
		const fakeLearner = {
			getProfile: async () => readOnlyProfile,
			listLearnerItems: async () => [],
			listPendingEvaluationItemIds: async () => [],
			listFirstEncounterItemIds: async () => [],
			listAttempts: async () => [],
			listReviewLogs: async () => []
		} as unknown as PlanningLearnerGateway;
		const readingPlanning = createPlanningService({
			repository,
			content: {
				loadScoreBands: async () => [],
				loadGuidedTasks: async () => ({})
			} as never,
			assessment: {
				getEstimates: async () => null,
				getPlacementInfo: async () => ({ phaveBand: 2, vocabulary: null }),
				getBlockStatus: async () => ({ blockOneComplete: true, nextStep: 'today' })
			},
			learner: fakeLearner,
			phave: {
				loadCatalog: async () => [],
				encountersAvailable: async () => false,
				getEncounterCard: async () => null,
				reportEncounter: async () => ({ status: 'not_found' as const })
			},
			clock: { now: () => new Date(NOW) },
			ids: { next: () => randomUUID() }
		});
		const plan = await readingPlanning.getOfflineSessionPlan(actor, { now: new Date(NOW) });
		expect(plan).not.toBeNull();
		expect(plan?.session).toMatchObject({
			state: 'in_progress',
			startedAt: null,
			offerFinish: false,
			capReached: false,
			sessionClosed: false
		});
		expect(plan?.reviewTurns).toEqual([]);
		expect(plan?.encounters).toEqual([]);
		// No creó sesión ni sembró ítems capturados.
		expect(
			(
				await pool.query('select id from planning.practice_sessions where learner_id = $1', [
					learnerId
				])
			).rows
		).toHaveLength(0);
		expect(
			(await pool.query('select id from learner.learner_items where learner_id = $1', [learnerId]))
				.rows
		).toHaveLength(0);

		// El cierre offline (session.completed) crea+cierra la sesión; el plan la refleja.
		expect(
			await readingPlanning.completeOfflineSession(learnerId, {
				sessionId: null,
				startedAt: new Date('2026-12-24T14:00:00.000Z'),
				endedAt: new Date('2026-12-24T15:00:00.000Z'),
				chunkForTomorrow: null
			})
		).toEqual({ status: 'accepted' });
		const after = await readingPlanning.getOfflineSessionPlan(actor, { now: new Date(NOW) });
		expect(after?.session).toMatchObject({
			state: 'done',
			startedAt: '2026-12-24T14:00:00.000Z',
			sessionClosed: true
		});
		expect(after?.reviewTurns).toEqual([]);
		expect(after?.encounters).toEqual([]);
	});
});

describe('H-205 PR3 · bundle offline (composición) y HTTP', () => {
	const learnerItemId = randomUUID();
	const pendingItemId = randomUUID();
	const feItemId = randomUUID();
	const now = new Date(D3_10);

	function syntheticCard(): PracticeCard {
		return {
			cardId: 'PHV-001-1',
			form: 'give up',
			sense: 1,
			rank: 1,
			band: 1,
			definition: 'to stop doing something',
			exampleContext: 'He gave up smoking.',
			exampleOtherRegister: 'She gave up the idea.',
			practice: {
				sentence: 'He ____ smoking last year.',
				answer: 'gave up',
				gap: 'full',
				lemmas: ['give up'],
				source: 'phave_example'
			},
			acceptedVerbs: ['give up', 'quit']
		};
	}

	/** Fichas sintéticas de la misma banda: MC necesita 3 distractores y Drag tokens distintos. */
	function syntheticLibrary(): PracticeCard[] {
		const base = syntheticCard();
		const extras: Array<[string, string, string, string, string[]]> = [
			['PHV-001-2', 'put off', 'put off', 'to postpone something', ['put off', 'delay']],
			['PHV-001-3', 'keep on', 'kept on', 'to continue doing something', ['keep on', 'continue']],
			['PHV-001-4', 'look after', 'looked after', 'to take care of someone', ['look after', 'care for']],
			['PHV-001-5', 'turn down', 'turned down', 'to reject an offer', ['turn down', 'refuse']],
			['PHV-001-6', 'bring up', 'brought up', 'to mention a topic', ['bring up', 'mention']]
		];
		return [
			base,
			...extras.map(([cardId, form, answer, definition, acceptedVerbs], index) => ({
				...base,
				cardId,
				form,
				rank: index + 2,
				definition,
				acceptedVerbs,
				practice: {
					sentence: `They ____ ${answer}.`,
					answer,
					gap: 'full' as const,
					lemmas: [form],
					source: 'phave_example' as const
				}
			}))
		];
	}

	function syntheticActivity(kind: 'multiple_choice' | 'write_definition'): ActivityView {
		const card = syntheticCard();
		return buildActivity({
			item: {
				learnerItemId,
				cardId: card.cardId,
				state: 'recognized',
				receptiveDue: true,
				productiveDue: true
			},
			card,
			library: syntheticLibrary(),
			kind,
			turnId: 'turn-token-1'
		});
	}

	const feView: FirstEncounterView = {
		learnerItemId: feItemId,
		senseId: randomUUID(),
		cardId: 'PHV-002-1',
		origin: 'phave',
		captureId: null,
		bookSentence: null,
		cardSource: 'ai',
		cardStatus: 'unreviewed',
		generationState: 'ready',
		minimalReason: null,
		pendingTomorrow: false,
		pendingFor: null,
		form: 'put off',
		sense: null,
		senseCount: null,
		previousSense: null,
		ipa: null,
		definition: 'to delay something',
		definitionList: null,
		usagePct: 30,
		exampleContext: 'They put off the meeting.',
		exampleOtherRegister: null,
		partners: [],
		family: [],
		metaphor: null,
		learnability: null,
		otherSenses: [],
		image: null,
		audioKey: null,
		audioUrl: null,
		status: 'unreviewed',
		source: 'ai',
		examLabels: [],
		nowYou: { sentence: 'They ____ the meeting.', gap: 'full', acceptedLemmas: ['put off'] }
	};

	it('buildOfflineGrading: MC correctIndex, drag correctIndices, fill exact/minor (normalizadas) y write accepted', () => {
		const card = syntheticCard();
		const mc = syntheticActivity('multiple_choice');
		const mcGrading = buildOfflineGrading({ card, activity: mc }) as Extract<OfflineGrading, { kind: 'multiple_choice' }>;
		expect(mcGrading).toMatchObject({ kind: 'multiple_choice' });
		expect(mc.options?.[mcGrading.correctIndex]).toBe(card.definition);

		const dragCard: PracticeCard = {
			...card,
			acceptedVerbs: ['give up', 'quit']
		};
		const drag = buildActivity({
			item: { learnerItemId, cardId: card.cardId, state: 'recognized', receptiveDue: true, productiveDue: true },
			card: dragCard,
			library: syntheticLibrary(),
			kind: 'drag_words',
			turnId: 'turn-token-drag'
		});
		const dragGrading = buildOfflineGrading({ card: dragCard, activity: drag }) as Extract<
			OfflineGrading,
			{ kind: 'drag_words' }
		>;
		expect(dragGrading.kind).toBe('drag_words');
		expect(dragGrading.correctIndices.length).toBe(2);
		const chosen = dragGrading.correctIndices.map((index) => drag.chunks?.[index]);
		expect(chosen.map((value) => (value ?? '').toLowerCase())).toEqual(['gave', 'up']);

		const fill = buildActivity({
			item: { learnerItemId, cardId: card.cardId, state: 'recognized', receptiveDue: true, productiveDue: true },
			card,
			library: [card],
			kind: 'fill_blanks',
			turnId: 'turn-token-fill'
		});
		const fillGrading = buildOfflineGrading({ card, activity: fill }) as Extract<
			OfflineGrading,
			{ kind: 'fill_blanks' }
		>;
		expect(fillGrading.exact).toContain('gave up');
		// Minor: flexión/lema alternativo ("give up") y una letra de diferencia ("gave up"→"gave upp").
		expect(fillGrading.minor).toContain('give up');
		expect(fillGrading.minor).toContain('gave upp');
		// En "minor" no está la forma exacta.
		expect(fillGrading.minor).not.toContain('gave up');

		const write = syntheticActivity('write_definition');
		const writeGrading = buildOfflineGrading({ card, activity: write }) as Extract<
			OfflineGrading,
			{ kind: 'write_definition' }
		>;
		expect(writeGrading.exact).toEqual(expect.arrayContaining(['give up', 'quit']));
		expect(writeGrading.minor).toContain('give upp');
	});

	it('composición: turnos deterministas con outcomes/grading, production pending sin outcomes, FE con itemAfter, labels y counts', async () => {
		const mc = syntheticActivity('multiple_choice');
		const write = syntheticActivity('write_definition');
		const previewItem = (state: string) => ({
			masteryState: state,
			receptiveFsrs: null,
			productiveFsrs: null,
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 },
			version: 3
		});
		const deps = {
			planning: {
				async getOfflineSessionPlan() {
					return {
						localDay: '2026-12-23',
						profile: {
							timezone: 'America/Bogota',
							sessionTargetMinutes: 18,
							sessionsPerWeek: 6,
							sessionDays: [1, 2, 3, 4, 5, 6],
							newItemsPerDay: 10,
							corePacePerDay: 4,
							phaveBand: 2
						},
						session: {
							state: 'in_progress' as const,
							targetMinutes: 18,
							capMinutes: 22,
							startedAt: '2026-12-23T14:00:00.000Z',
							offerFinish: false,
							capReached: false,
							sessionClosed: false
						},
						reviewTurns: [
							{
								learnerItemId,
								label: 'give up',
								masteryState: 'recognized' as const,
								track: 'receptive' as const,
								family: 'recognition' as const,
								alsoReviewReceptive: false
							},
							{
								learnerItemId: pendingItemId,
								label: 'put off',
								masteryState: 'produced_cued' as const,
								track: 'productive' as const,
								family: 'production' as const,
								alsoReviewReceptive: true
							}
						],
						encounters: [feView],
						today: null
					};
				}
			},
			activities: {
				async getOfflinePracticeActivity(_learnerId: string, input: { learnerItemId: string }) {
					if (input.learnerItemId === learnerItemId) {
						return {
							status: 'ok' as const,
							activity: mc,
							grading: { kind: 'multiple_choice' as const, correctIndex: 0 },
							feedback: { expected: 'to stop doing something', explanation: null }
						};
					}
					return {
						status: 'ok' as const,
						activity: write,
						grading: { kind: 'write_definition' as const, exact: ['give up'], minor: [] },
						feedback: { expected: 'give up', explanation: null }
					};
				}
			},
			learner: {
				async previewAttemptOutcomes(
					_learnerId: string,
					input: { grades: readonly string[] }
				) {
					return input.grades.map((grade) => ({
						grade,
						stateBefore: 'recognized' as const,
						stateAfter: grade === 'again' ? ('recognized' as const) : ('produced_cued' as const),
						movedUp: grade !== 'again',
						item: previewItem(grade === 'again' ? 'recognized' : 'produced_cued')
					}));
				},
				async getLearnerItem(_learnerId: string, itemId: string) {
					return {
						id: itemId,
						learnerId: 'learner-x',
						senseId: feView.senseId,
						structureId: null,
						masteryState: 'captured' as const,
						receptiveFsrs: null,
						productiveFsrs: null,
						advanceDays: [],
						consecutiveAgain: { receptive: 0, productive: 0 },
						origin: 'core' as const,
						version: 2,
						createdAt: '2026-12-23T13:00:00.000Z',
						updatedAt: '2026-12-23T13:00:00.000Z',
						serverSeq: 10
					};
				}
			},
			content: { getVersion: async () => 'docs-v0.8.43' },
			clock: { now: () => now }
		};
		const bundle = await createOfflineSessionFor(deps as never).get('learner-x', { now });
		expect(bundle).not.toBeNull();
		const view = bundle!;
		expect(view).toMatchObject({
			localDay: '2026-12-23',
			serverTime: D3_10,
			contentVersion: 'docs-v0.8.43',
			pendingEvaluation: 1,
			counts: { reviews: 2, firstEncounters: 1 },
			today: null
		});
		expect(view.turns).toHaveLength(3);
		const [deterministic, pending, fe] = view.turns;
		expect(deterministic).toMatchObject({
			kind: 'activity',
			learnerItemId,
			label: 'give up',
			activityType: 'multiple_choice',
			family: 'recognition',
			track: 'receptive',
			examPart: 'RUE1',
			subskillCodes: ['RUE1.PHRV'],
			attemptNumber: 1,
			pendingEvaluation: false,
			pending: false,
			alsoReviewReceptive: false,
			turnId: mc.id
		});
		const det = deterministic as Extract<typeof deterministic, { kind: 'activity' }>;
		expect(det.grading).toEqual({ kind: 'multiple_choice', correctIndex: 0 });
		expect(det.activity.kind).toBe('multiple_choice');
		expect(det.outcomes).not.toBeNull();
		expect(Object.keys(det.outcomes ?? {}).sort()).toEqual(['again', 'good', 'hard']);
		expect(det.outcomes?.good).toMatchObject({
			attemptResult: {
				correct: true,
				secondAttempt: false,
				minorErrorAccepted: false,
				hintsUsed: 0,
				latencyMs: 0
			},
			feedback: {
				correct: true,
				outcome: 'good',
				expected: 'to stop doing something',
				explanation: null,
				state: 'produced_cued',
				movedUp: true
			},
			movedUp: true,
			item: { masteryState: 'produced_cued', version: 3 }
		});
		expect(det.outcomes?.again).toMatchObject({
			attemptResult: { correct: false },
			feedback: { correct: false, outcome: 'again', state: 'recognized', movedUp: false },
			item: { masteryState: 'recognized' },
			movedUp: false
		});
		expect(det.outcomes?.hard?.attemptResult).toEqual({
			correct: true,
			latencyMs: 0,
			hintsUsed: 0,
			secondAttempt: true,
			minorErrorAccepted: false
		});

		expect(pending).toMatchObject({
			kind: 'activity',
			learnerItemId: pendingItemId,
			label: 'put off',
			activityType: 'write_definition',
			family: 'production',
			track: 'productive',
			examPart: 'RUE4',
			subskillCodes: ['RUE4.PHRV'],
			attemptNumber: 1,
			pendingEvaluation: true,
			pending: true,
			alsoReviewReceptive: true,
			grading: null,
			outcomes: null
		});
		expect(fe).toMatchObject({
			kind: 'first_encounter',
			learnerItemId: feItemId,
			senseId: feView.senseId,
			label: 'put off',
			pendingEvaluation: false,
			movedUp: false
		});
		const feTurn = fe as Extract<typeof fe, { kind: 'first_encounter' }>;
		expect(feTurn.firstEncounter).toEqual(feView);
		expect(feTurn.itemAfter).toMatchObject({
			masteryState: 'noticed',
			productiveFsrs: null,
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 },
			version: 3,
			movedUp: false
		});
		expect(feTurn.itemAfter.receptiveFsrs).not.toBeNull();
		expect(view.encounters).toEqual([feView]);

		// Sin plan → null (la ruta responde 404).
		const noPlan = createOfflineSessionFor({
			...deps,
			planning: { async getOfflineSessionPlan() { return null; } }
		} as never);
		expect(await noPlan.get('learner-x', { now })).toBeNull();
	});

	it('HTTP: offline-session 401 expired/revoked, 403 rol, 404 sin plan, 200 no-store; push/pull devuelven serverTime', async () => {
		const actor: Actor = {
			userId: randomUUID(),
			email: 'h205-http@example.test',
			displayName: 'Http Learner',
			role: 'learner',
			capabilities: []
		};
		function makeEvent(path: string, cookie?: string): SyncHttpEvent {
			const url = new URL(`http://localhost:5173${path}`);
			const headers = new Headers();
			if (cookie) headers.set('cookie', cookie);
			const request = new Request(url, { headers });
			return {
				request,
				url,
				cookies: { get: () => undefined },
				locals: {}
			} as unknown as SyncHttpEvent;
		}
		const baseDeps = {
			push: async () => ({ results: [], serverTime: NOW }),
			pull: async () => ({
				cursor: 0,
				hasMore: false,
				learnerItems: [],
				attempts: [],
				plans: [],
				estimates: null,
				contentVersion: 'docs-v0.8.43',
				serverTime: NOW
			})
		};
		const seen: { raw: string | null } = { raw: null };
		const expired = createSyncHttpHandlers({
			...baseDeps,
			resolveActor: async () => null,
			describeMissingSession: async (raw) => {
				seen.raw = raw;
				return 'session_expired';
			},
			offlineSession: async () => null
		});
		const response = await expired.offlineSession(makeEvent('/api/v1/sync/offline-session'));
		expect(response.status).toBe(401);
		expect(response.headers.get('content-type')).toContain('application/problem+json');
		expect(await response.json()).toMatchObject({ code: 'session_expired' });
		expect(seen.raw).toBeNull();

		const revoked = createSyncHttpHandlers({
			...baseDeps,
			resolveActor: async () => null,
			describeMissingSession: async () => 'session_revoked',
			offlineSession: async () => null
		});
		const revokedResponse = await revoked.offlineSession(
			makeEvent('/api/v1/sync/offline-session', 'authjs.session-token=revocada')
		);
		expect(revokedResponse.status).toBe(401);
		expect(await revokedResponse.json()).toMatchObject({ code: 'session_revoked' });

		const tutor: Actor = { ...actor, role: 'tutor', capabilities: [] };
		const forbidden = createSyncHttpHandlers({
			...baseDeps,
			resolveActor: async () => tutor,
			describeMissingSession: async () => 'session_expired',
			offlineSession: async () => null
		});
		expect((await forbidden.offlineSession(makeEvent('/api/v1/sync/offline-session'))).status).toBe(403);

		const noPlan = createSyncHttpHandlers({
			...baseDeps,
			resolveActor: async () => actor,
			describeMissingSession: async () => 'session_expired',
			offlineSession: async () => null
		});
		const noPlanResponse = await noPlan.offlineSession(makeEvent('/api/v1/sync/offline-session'));
		expect(noPlanResponse.status).toBe(404);
		expect(await noPlanResponse.json()).toMatchObject({ code: 'not_found' });

		const ok = createSyncHttpHandlers({
			...baseDeps,
			resolveActor: async () => actor,
			describeMissingSession: async () => 'session_expired',
			offlineSession: async () => ({ localDay: '2026-12-23', turns: [], serverTime: NOW })
		});
		const okResponse = await ok.offlineSession(makeEvent('/api/v1/sync/offline-session'));
		expect(okResponse.status).toBe(200);
		expect(okResponse.headers.get('cache-control')).toBe('no-store');
		expect(await okResponse.json()).toMatchObject({ localDay: '2026-12-23', turns: [] });

		// push/pull con el servicio real devuelven serverTime (200).
		const { learnerId } = await seedItem();
		const planning = makePlanningFake();
		const svc = syncWith({ planning });
		const realHandlers = createSyncHttpHandlers({
			resolveActor: async () => ({ ...actor, userId: learnerId }),
			describeMissingSession: async () => 'session_expired',
			push: (id, body) => svc.push(id, body),
			pull: (id, cursor) => svc.pull(id, cursor),
			offlineSession: async () => null
		});
		const pulled = await realHandlers.pull(makeEvent('/api/v1/sync/pull?cursor=0'));
		expect(pulled.status).toBe(200);
		expect(pulled.headers.get('cache-control')).toBe('no-store');
		const pulledBody = (await pulled.json()) as Record<string, unknown>;
		expect(pulledBody).toMatchObject({ serverTime: NOW, hasMore: false });
		expect(typeof pulledBody.cursor).toBe('number');
		expect(Array.isArray(pulledBody.learnerItems)).toBe(true);
	});
});
