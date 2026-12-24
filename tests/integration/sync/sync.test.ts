/**
 * H-205 PR2 · sync (push/pull, idempotencia, recálculo §4, clock_skew, cursor y
 * HTTP) con BD real y learner/planning reales (FSRS sin fuzz).
 *
 * Cubre:
 * - push/pull feliz, accepted/duplicate/rejected y motivos;
 * - idempotencia por mutation_id y attempt_id (reintento del lote no duplica
 *   Attempts/ReviewLogs);
 * - intento antiguo (lunes/martes) → replay desde la siembra y estado igual al
 *   de un aprendiz de control que los recibió en orden; ReviewLogs regenerados
 *   conservando ids; replay inválido → rejected sin tocar estado;
 * - 60 intentos en 3 días en orden inverso → mismo estado/FSRS/ReviewLogs que
 *   en orden; lote 20/200 y 201 → batch_too_large;
 * - clock_skew (>5 min futuro): occurredAt = receivedAt y flag;
 * - pull: cursor exclusivo, página ≤500 con hasMore, planes/estimaciones/
 *   versión de contenido, trigger de server_seq en plan_snapshots;
 * - pending_evaluation no toca estado/FSRS; first encounter tardío;
 * - retención 30 días de processed_mutations;
 * - HTTP: 401 session_expired/session_revoked (push y pull), 403 rol,
 *   415/403/400 y 200.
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
import {
	createSyncFor,
	type CreateSyncForOptions,
	type SyncService
} from '../../../src/lib/server/sync';
import { createSyncHttpHandlers, type SyncHttpEvent } from '../../../src/lib/server/sync-http';
import { SyncRuleError } from '../../../src/lib/server/modules/sync/application/errors';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createDrizzlePlanningRepository } from '../../../src/lib/server/modules/planning/infrastructure/repository';
import * as planningSchema from '../../../src/lib/server/modules/planning/infrastructure/schema';
import { createPlanningService } from '../../../src/lib/server/modules/planning/application/service';
import type { PlanSnapshotRecord } from '../../../src/lib/server/ports/planning';
import type { SyncClock } from '../../../src/lib/server/ports/sync';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

const MON_8 = '2026-12-21T13:00:00.000Z'; // lunes 08:00 Bogotá
const MON_9 = '2026-12-21T14:00:00.000Z';
const MON_10 = '2026-12-21T15:00:00.000Z';
const TUE_9 = '2026-12-22T14:00:00.000Z';
const TUE_10 = '2026-12-22T15:00:00.000Z';
const NOW = '2026-12-24T12:00:00.000Z';

const syncDb = drizzle(pool, { schema: syncSchema });

let lockClient: pg.Client | null = null;

async function cleanupSync(): Promise<void> {
	await pool.query(
		"delete from planning.plan_snapshots where learner_id in (select id from identity.users where email like 'ltest-%@example.test')"
	);
	await resetLearnerTables();
}

beforeAll(async () => {
	lockClient = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
	await cleanupSync();
});
beforeEach(async () => {
	await cleanupSync();
});
afterAll(async () => {
	await cleanupSync();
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

/** Doble mínimo de planning para tests que no necesitan snapshots reales. */
const fakePlanning: CreateSyncForOptions['planning'] = {
	async listChangedSnapshotsSince() {
		return { plans: [], hasMore: false };
	},
	async getEstimatesForSync() {
		return null;
	},
	async completeOfflineSession() {
		return { status: 'accepted' as const };
	}
};

function syncWith(
	options: {
		planning?: CreateSyncForOptions['planning'];
		contentVersion?: string | null;
		clock?: SyncClock;
	} = {}
): SyncService {
	return createSyncFor(syncDb, {
		learner,
		planning: options.planning ?? fakePlanning,
		content: { getVersion: async () => options.contentVersion ?? 'docs-v0.8.42' },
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
		alsoReviewReceptive?: boolean;
		activityType?: string;
		itemIdOverride?: string;
	} = { occurredAt: MON_9 }
): Record<string, unknown> {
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
						: {})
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
				occurred_at: opts.occurredAt
			}
		}
	};
}

function feMutation(
	itemId: string,
	opts: { occurredAt: string; attemptId?: string; mutationId?: string } = { occurredAt: MON_8 }
): Record<string, unknown> {
	return {
		mutation_id: opts.mutationId ?? randomUUID(),
		type: 'first_encounter.completed',
		occurred_at: opts.occurredAt,
		payload: {
			attempt_id: opts.attemptId ?? randomUUID(),
			learner_item_id: itemId,
			now_you: 'A new problem came up at work.',
			now_you_attempts: 1,
			copied: false,
			personal_sentence: 'A new problem came up at work.',
			latency_ms: 12000,
			occurred_at: opts.occurredAt
		}
	};
}

interface Seeded {
	learnerId: string;
	actor: Actor;
	itemId: string;
}

async function seedItem(): Promise<Seeded> {
	const { learnerId, actor } = await createLearnerUser();
	const senseId = await createSenseFixture();
	const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
	return { learnerId, actor, itemId: seeded.item.id };
}

async function push(
	svc: SyncService,
	learnerId: string,
	mutations: unknown[]
): Promise<Array<{ mutation_id: string; status: string; reason?: string }>> {
	const result = await svc.push(learnerId, { mutations });
	return result.results;
}

async function attemptCounts(learnerId: string): Promise<{ attempts: number; reviewLogs: number }> {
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

async function itemRow(learnerId: string, itemId: string) {
	const result = await pool.query<{
		mastery_state: string;
		receptive_fsrs: Record<string, unknown> | null;
		productive_fsrs: Record<string, unknown> | null;
		advance_days: string[];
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
		// pg devuelve `date[]` como Date[]; normalizamos a YYYY-MM-DD.
		advance_days: row.advance_days.map((value) =>
			typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10)
		)
	};
}

/** Normaliza las tarjetas para comparar dos aprendices (el cardId lleva el id del ítem). */
function withoutCardIds(card: unknown): unknown {
	if (!card || typeof card !== 'object') return card;
	return { ...(card as Record<string, unknown>), cardId: '<item>' };
}

function comparableItem(row: {
	mastery_state: string;
	receptive_fsrs: unknown;
	productive_fsrs: unknown;
	advance_days: string[];
	consecutive_again: unknown;
}) {
	return {
		masteryState: row.mastery_state,
		receptiveFsrs: withoutCardIds(row.receptive_fsrs),
		productiveFsrs: withoutCardIds(row.productive_fsrs),
		advanceDays: row.advance_days,
		consecutiveAgain: row.consecutive_again
	};
}

describe('H-205 · push/pull e idempotencia', () => {
	it('push FE + intento → accepted; pull devuelve ítem/attempts/estimaciones/contenido y cursor exclusivo', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		const feAttemptId = randomUUID();
		const recogAttemptId = randomUUID();
		const results = await push(svc, learnerId, [
			feMutation(itemId, { occurredAt: MON_8, attemptId: feAttemptId }),
			attemptMutation(itemId, { occurredAt: MON_9, attemptId: recogAttemptId })
		]);
		expect(results).toHaveLength(2);
		expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
		expect(results.every((r) => typeof r.mutation_id === 'string' && r.mutation_id.length > 0)).toBe(
			true
		);
		expect(JSON.stringify(results)).not.toContain('@example.test');

		const first = await svc.pull(learnerId, 0);
		expect(first.hasMore).toBe(false);
		expect(first.contentVersion).toBe('docs-v0.8.42');
		expect(first.estimates).toBeNull();
		expect(first.plans).toEqual([]);
		expect(first.learnerItems).toHaveLength(1);
		expect(first.learnerItems[0]).toMatchObject({
			id: itemId,
			masteryState: 'noticed',
			origin: 'core'
		});
		expect(first.attempts).toHaveLength(2);
		const attempts = first.attempts as Array<Record<string, unknown>>;
		expect(attempts.map((a) => a.id).sort()).toEqual([feAttemptId, recogAttemptId].sort());
		const recog = attempts.find((a) => a.id === recogAttemptId);
		expect(recog).toMatchObject({
			activityType: 'multiple_choice',
			family: 'recognition',
			track: 'receptive',
			clockSkew: false,
			result: { correct: true, grade: 'good', pendingEvaluation: false }
		});
		expect(typeof recog?.serverSeq).toBe('number');
		expect(typeof (first.learnerItems[0] as { serverSeq: number }).serverSeq).toBe('number');
		expect(first.cursor).toBeGreaterThan(0);

		// Cursor exclusivo: con el cursor devuelto no vuelve nada; cursor/estimaciones/contenido siguen.
		const second = await svc.pull(learnerId, first.cursor);
		expect(second).toMatchObject({
			cursor: first.cursor,
			hasMore: false,
			learnerItems: [],
			attempts: [],
			plans: [],
			estimates: null,
			contentVersion: 'docs-v0.8.42'
		});
		// No existe el ítem de otro aprendiz / otro learner no ve nada.
		const other = await createLearnerUser();
		const empty = await svc.pull(other.learnerId, 0);
		expect(empty.learnerItems).toEqual([]);
		expect(empty.attempts).toEqual([]);
	});

	it('idempotencia: reintento del lote → duplicate sin duplicar Attempts/ReviewLogs; mismo intento con otra mutación → duplicate; conflicto de intento/mutación y rechazos', async () => {
		const { learnerId, itemId } = await seedItem();
		const other = await seedItem();
		const svc = syncWith();
		const feAttemptId = randomUUID();
		const recogAttemptId = randomUUID();
		const batch = [
			feMutation(itemId, { occurredAt: MON_8, attemptId: feAttemptId }),
			attemptMutation(itemId, { occurredAt: MON_9, attemptId: recogAttemptId })
		];
		expect((await push(svc, learnerId, batch)).map((r) => r.status)).toEqual(['accepted', 'accepted']);
		expect(await attemptCounts(learnerId)).toEqual({ attempts: 2, reviewLogs: 1 });
		const afterFirst = await itemRow(learnerId, itemId);

		// Reintento exacto del mismo lote (mismos mutation_id): duplicate, nada cambia.
		expect((await push(svc, learnerId, batch)).map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
		expect(await attemptCounts(learnerId)).toEqual({ attempts: 2, reviewLogs: 1 });
		expect(await itemRow(learnerId, itemId)).toEqual(afterFirst);

		// Mismo intento con otra mutación: duplicate (idempotencia por attempt_id).
		const sameAttempt = attemptMutation(itemId, { occurredAt: MON_9, attemptId: recogAttemptId });
		expect((await push(svc, learnerId, [sameAttempt]))[0]).toMatchObject({ status: 'duplicate' });
		expect(await attemptCounts(learnerId)).toEqual({ attempts: 2, reviewLogs: 1 });

		// Mismo intento en otro ítem → attempt_conflict.
		const conflict = attemptMutation(itemId, {
			occurredAt: MON_9,
			attemptId: recogAttemptId,
			itemIdOverride: other.itemId
		});
		expect((await push(svc, learnerId, [conflict]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'attempt_conflict'
		});
		// mutation_id de un aprendiz reutilizado por otro → mutation_conflict.
		const reusedMutation = {
			...(batch[0] as Record<string, unknown>),
			mutation_id: (batch[0] as { mutation_id: string }).mutation_id
		};
		expect((await push(svc, other.learnerId, [reusedMutation]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'mutation_conflict'
		});

		// Rechazos por validación: no crean intentos ni marcan la mutación.
		const before = await attemptCounts(learnerId);
		// PR3 añadió session.completed; placement.block_completed sigue fuera de R1.
		const unsupported = {
			mutation_id: randomUUID(),
			type: 'placement.block_completed',
			occurred_at: MON_9,
			payload: { placement_session_id: randomUUID(), block: 'vocab' }
		};
		const badPayload = attemptMutation(itemId, { occurredAt: MON_9 });
		(badPayload.payload as { attempt: Record<string, unknown> }).attempt.family = 'invented';
		const missingItem = attemptMutation(randomUUID(), { occurredAt: MON_9 });
		const badTransition = attemptMutation(itemId, {
			occurredAt: MON_9,
			family: 'production',
			activityType: 'write_definition',
			result: { correct: true }
		});
		const badEnvelope = { mutation_id: 'no-es-uuid', type: 'attempt.recorded', occurred_at: MON_9, payload: {} };
		const results = await push(svc, learnerId, [unsupported, badPayload, missingItem, badTransition, badEnvelope]);
		expect(results).toMatchObject([
			{ status: 'rejected', reason: 'unsupported_type' },
			{ status: 'rejected', reason: 'invalid_payload' },
			{ status: 'rejected', reason: 'item_not_found' },
			{ status: 'rejected', reason: 'invalid_transition' },
			{ mutation_id: '', status: 'rejected', reason: 'invalid_payload' }
		]);
		expect(await attemptCounts(learnerId)).toEqual(before);
		// Reenviar la rechazada sigue dando rejected (no se marcó procesada).
		expect((await push(svc, learnerId, [unsupported]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'unsupported_type'
		});
		// Y un intento posterior válido sigue funcionando (el ítem no quedó corrupto).
		expect((await push(svc, learnerId, [attemptMutation(itemId, { occurredAt: MON_10 })]))[0]).toMatchObject({
			status: 'accepted'
		});
	});

	it('pending_evaluation: guarda el intento sin FSRS/ReviewLog ni cambio de estado; visible en pull', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		await push(svc, learnerId, [feMutation(itemId, { occurredAt: MON_8 })]);
		const before = await itemRow(learnerId, itemId);
		const attemptId = randomUUID();
		const pending = attemptMutation(itemId, {
			occurredAt: MON_9,
			attemptId,
			family: 'production',
			activityType: 'write_definition',
			result: null
		});
		expect((await push(svc, learnerId, [pending]))[0]).toMatchObject({ status: 'accepted' });
		const after = await itemRow(learnerId, itemId);
		expect(after).toEqual(before);
		expect(await attemptCounts(learnerId)).toEqual({ attempts: 2, reviewLogs: 0 });
		const pulled = await svc.pull(learnerId, 0);
		const row = (pulled.attempts as Array<Record<string, unknown>>).find((a) => a.id === attemptId);
		expect(row).toMatchObject({ result: { pendingEvaluation: true }, family: 'production' });
		// Pendiente con family recognition sin result → invalid_payload.
		const bad = attemptMutation(itemId, { occurredAt: MON_9, family: 'recognition', result: null });
		expect((await push(svc, learnerId, [bad]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});
	});

	it('first encounter tardío (H-102 seed sin Attempt): replay desde captured y estado igual al esperado', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		// Ítem ya en noticed por H-102 (sin Attempt de primer encuentro) y un intento graduado.
		await learner.completeFirstEncounter(learnerId, itemId, { now: new Date(MON_8) });
		expect((await push(svc, learnerId, [attemptMutation(itemId, { occurredAt: TUE_9 })]))[0]).toMatchObject({
			status: 'accepted'
		});
		const before = await itemRow(learnerId, itemId);
		expect(before.mastery_state).toBe('noticed');
		// Llega el first encounter (lunes) más antiguo que el intento del martes.
		const feAttemptId = randomUUID();
		expect(
			(await push(svc, learnerId, [feMutation(itemId, { occurredAt: MON_8, attemptId: feAttemptId })]))[0]
		).toMatchObject({ status: 'accepted' });
		const after = await itemRow(learnerId, itemId);
		expect(after.mastery_state).toBe('noticed');
		expect(after.advance_days).toEqual(['2026-12-22']);
		expect(after.version).toBe(before.version + 1);
		const counts = await attemptCounts(learnerId);
		expect(counts).toEqual({ attempts: 2, reviewLogs: 1 });
		// Se conserva el id del ReviewLog existente y no hay log para el FE.
		const logs = await pool.query<{ attempt_id: string }>(
			'select attempt_id from learner.review_logs where learner_item_id = $1',
			[itemId]
		);
		expect(logs.rows).toHaveLength(1);
		expect(logs.rows[0]!.attempt_id).not.toBe(feAttemptId);
	});
});

describe('H-205 · recálculo §4 (intento antiguo, replay y 60 intentos/3 días)', () => {
	it('intento antiguo (lunes) tras intentos del martes: rehace en orden y queda igual que el control; ReviewLogs regenerados conservando ids', async () => {
		const svc = syncWith();
		// Control: recibe los intentos en orden cronológico.
		const control = await seedItem();
		// Aprendiz con el intento del lunes 10:00 sin sincronizar; sube primero FE, lunes 09:00, martes 09:00 y martes 10:00.
		const late = await seedItem();
		const feId = randomUUID();
		const mon9Id = randomUUID();
		const tue9Id = randomUUID();
		const tue10Id = randomUUID();
		const mon10Id = randomUUID();
		const ordered = [
			feMutation(control.itemId, { occurredAt: MON_8, attemptId: randomUUID() }),
			attemptMutation(control.itemId, { occurredAt: MON_9, attemptId: randomUUID() }),
			attemptMutation(control.itemId, { occurredAt: MON_10, attemptId: randomUUID() }),
			attemptMutation(control.itemId, { occurredAt: TUE_9, attemptId: randomUUID() }),
			attemptMutation(control.itemId, {
				occurredAt: TUE_10,
				attemptId: randomUUID(),
				family: 'cued_recall',
				activityType: 'write_definition'
			})
		];
		expect((await push(svc, control.learnerId, ordered)).map((r) => r.status)).toEqual([
			'accepted',
			'accepted',
			'accepted',
			'accepted',
			'accepted'
		]);
		const controlItem = await itemRow(control.learnerId, control.itemId);
		expect(controlItem.mastery_state).toBe('recognized');

		// Aprendiz "late": FE, lunes 09:00, martes 09:00, martes 10:00 (sin el lunes 10:00).
		expect(
			(await push(svc, late.learnerId, [
				feMutation(late.itemId, { occurredAt: MON_8, attemptId: feId }),
				attemptMutation(late.itemId, { occurredAt: MON_9, attemptId: mon9Id }),
				attemptMutation(late.itemId, { occurredAt: TUE_9, attemptId: tue9Id }),
				attemptMutation(late.itemId, {
					occurredAt: TUE_10,
					attemptId: tue10Id,
					family: 'cued_recall',
					activityType: 'write_definition'
				})
			])).map((r) => r.status)
		).toEqual(['accepted', 'accepted', 'accepted', 'accepted']);
		const before = await itemRow(late.learnerId, late.itemId);
		const beforeLogs = await pool.query<{ id: string; attempt_id: string; reviewed_at: Date }>(
			'select id, attempt_id, reviewed_at from learner.review_logs where learner_item_id = $1 order by reviewed_at',
			[late.itemId]
		);
		expect(beforeLogs.rows).toHaveLength(3);
		const cursorBefore = (await svc.pull(late.learnerId, 0)).cursor;

		// Llega por fin el intento del lunes 10:00 (más antiguo que el último aplicado).
		expect(
			(await push(svc, late.learnerId, [attemptMutation(late.itemId, { occurredAt: MON_10, attemptId: mon10Id })]))[0]
		).toMatchObject({ status: 'accepted' });
		const after = await itemRow(late.learnerId, late.itemId);
		// Estado/FSRS/avance/rachas/versión idénticos al control (mismo orden efectivo).
		expect(comparableItem(after)).toEqual(comparableItem(controlItem));
		expect(after.version).toBe(controlItem.version);
		expect(after.server_seq).not.toBe(before.server_seq);
		const counts = await attemptCounts(late.learnerId);
		expect(counts).toEqual({ attempts: 5, reviewLogs: 4 });
		// ReviewLogs: 4, en orden (lunes 09, lunes 10, martes 09, martes 10); ids existentes conservados.
		const logs = await pool.query<{ id: string; attempt_id: string; reviewed_at: Date }>(
			'select id, attempt_id, reviewed_at from learner.review_logs where learner_item_id = $1 order by reviewed_at',
			[late.itemId]
		);
		expect(logs.rows.map((r) => r.attempt_id)).toEqual([mon9Id, mon10Id, tue9Id, tue10Id]);
		const beforeById = new Map(beforeLogs.rows.map((r) => [r.attempt_id, r.id]));
		for (const row of logs.rows) {
			if (row.attempt_id === mon10Id) {
				expect(beforeById.has(row.attempt_id)).toBe(false);
			} else {
				expect(row.id).toBe(beforeById.get(row.attempt_id));
			}
		}
		// El pull siguiente trae el ítem recalculado con serverSeq > cursor anterior.
		const delta = await svc.pull(late.learnerId, cursorBefore);
		const changed = (delta.learnerItems as Array<Record<string, unknown>>).find((i) => i.id === late.itemId);
		expect(changed).toMatchObject({ masteryState: 'recognized' });
		expect(Number(changed?.serverSeq)).toBeGreaterThan(cursorBefore);
	});

	it('intento antiguo con secuencia inválida → rejected invalid_transition sin insertar intento ni tocar el estado', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		await push(svc, learnerId, [
			feMutation(itemId, { occurredAt: MON_8 }),
			attemptMutation(itemId, { occurredAt: MON_9 }),
			attemptMutation(itemId, { occurredAt: TUE_9 })
		]);
		const before = await itemRow(learnerId, itemId);
		expect(before.mastery_state).toBe('recognized');
		const beforeCounts = await attemptCounts(learnerId);
		const beforeLogs = await pool.query<{ id: string }>(
			'select id from learner.review_logs where learner_item_id = $1 order by reviewed_at',
			[itemId]
		);
		// cued_recall el lunes 11:00: en ese punto (tras FE + reconocimiento del lunes) el ítem era noticed.
		const invalid = attemptMutation(itemId, {
			occurredAt: '2026-12-21T16:00:00.000Z',
			family: 'cued_recall',
			activityType: 'write_definition'
		});
		expect((await push(svc, learnerId, [invalid]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_transition'
		});
		expect(await attemptCounts(learnerId)).toEqual(beforeCounts);
		expect(await itemRow(learnerId, itemId)).toEqual(before);
		const logs = await pool.query<{ id: string }>(
			'select id from learner.review_logs where learner_item_id = $1 order by reviewed_at',
			[itemId]
		);
		expect(logs.rows.map((r) => r.id)).toEqual(beforeLogs.rows.map((r) => r.id));
	});

	it('60 intentos en 3 días: en orden inverso (replay en cada antiguo) queda igual que en orden; reintento → duplicate; lote 20 y 200; 201 → batch_too_large', async () => {
		const svc = syncWith();
		const control = await seedItem();
		const reverse = await seedItem();
		// FE antes del primer intento (lunes 07:00 Bogotá); los 60 intentos van de lunes a miércoles.
		const feAt = '2026-12-21T12:00:00.000Z';
		const day = (dayOffset: number, index: number): string =>
			new Date(Date.UTC(2026, 11, 21 + dayOffset, 13, index, 0)).toISOString();
		const plan: Array<{ occurredAt: string; attemptId: string; mutationId: string }> = [];
		for (let d = 0; d < 3; d += 1) {
			for (let i = 0; i < 20; i += 1) {
				plan.push({ occurredAt: day(d, i), attemptId: randomUUID(), mutationId: randomUUID() });
			}
		}
		// Cada aprendiz tiene sus propios mutation_id (la PK de processed_mutations es
		// global): no se pueden compartir entre cuentas; para el reintento se reenvía
		// exactamente el mismo lote.
		const build = (target: Seeded, entries: typeof plan) => [
			feMutation(target.itemId, { occurredAt: feAt, attemptId: randomUUID(), mutationId: randomUUID() }),
			...entries.map((e) =>
				attemptMutation(target.itemId, {
					occurredAt: e.occurredAt,
					// attempt.id es PK global: cada aprendiz tiene sus propios intentos.
					attemptId: randomUUID(),
					mutationId: randomUUID()
				})
			)
		];
		const controlBatch = build(control, plan);
		const reverseBatch = build(reverse, [...plan].reverse());
		const chronological = await push(svc, control.learnerId, controlBatch);
		expect(chronological).toHaveLength(61);
		expect(chronological.every((r) => r.status === 'accepted')).toBe(true);
		const reversed = await push(svc, reverse.learnerId, reverseBatch);
		expect(reversed).toHaveLength(61);
		expect(reversed.every((r) => r.status === 'accepted')).toBe(true);

		const controlItem = await itemRow(control.learnerId, control.itemId);
		const reverseItem = await itemRow(reverse.learnerId, reverse.itemId);
		expect(reverseItem.mastery_state).toBe(controlItem.mastery_state);
		expect(comparableItem(reverseItem)).toEqual(comparableItem(controlItem));
		expect(await attemptCounts(control.learnerId)).toEqual({ attempts: 61, reviewLogs: 60 });
		expect(await attemptCounts(reverse.learnerId)).toEqual({ attempts: 61, reviewLogs: 60 });
		const controlLogs = await pool.query<{ grade: string; track: string; state_before: string; state_after: string }>(
			'select grade, track, state_before, state_after from learner.review_logs where learner_item_id = $1 order by reviewed_at, id',
			[control.itemId]
		);
		const reverseLogs = await pool.query<{ grade: string; track: string; state_before: string; state_after: string }>(
			'select grade, track, state_before, state_after from learner.review_logs where learner_item_id = $1 order by reviewed_at, id',
			[reverse.itemId]
		);
		expect(reverseLogs.rows).toEqual(controlLogs.rows);

		// Reintento del lote cronológico completo: todo duplicate, sin duplicar nada.
		const retry = await push(svc, control.learnerId, controlBatch);
		expect(retry.every((r) => r.status === 'duplicate')).toBe(true);
		expect(await attemptCounts(control.learnerId)).toEqual({ attempts: 61, reviewLogs: 60 });

		// Lote de 20: otro ítem noticed con 20 reconocimientos el mismo día → accepted.
		// (FE el lunes antes de los intentos; si no, los reconocimientos serían más antiguos que el FE.)
		const twenty = await seedItem();
		await push(svc, twenty.learnerId, [feMutation(twenty.itemId, { occurredAt: MON_8 })]);
		const batch20 = Array.from({ length: 20 }, (_, i) =>
			attemptMutation(twenty.itemId, { occurredAt: day(0, i + 1) })
		);
		expect((await push(svc, twenty.learnerId, batch20)).every((r) => r.status === 'accepted')).toBe(true);
		// Lote de 200 (mismo ítem, mismo día): accepted; 201 → batch_too_large.
		const batch200 = Array.from({ length: 200 }, (_, i) =>
			attemptMutation(twenty.itemId, { occurredAt: day(0, i + 30), result: { correct: true, latencyMs: 1000 } })
		);
		expect((await push(svc, twenty.learnerId, batch200)).every((r) => r.status === 'accepted')).toBe(true);
		const batch201 = Array.from({ length: 201 }, (_, i) =>
			attemptMutation(twenty.itemId, { occurredAt: day(0, i + 300) })
		);
		await expect(push(svc, twenty.learnerId, batch201)).rejects.toMatchObject({
			code: 'batch_too_large'
		});
		await expect(push(svc, twenty.learnerId, batch201)).rejects.toBeInstanceOf(SyncRuleError);
	});
});

describe('H-205 · clock_skew, retención y pull paginado/plan', () => {
	it('clock_skew: occurred_at > received_at + 5 min ⇒ se usa received_at y clock_skew=true; +4 min no', async () => {
		const { learnerId, itemId } = await seedItem();
		const receivedAt = new Date('2026-12-24T12:00:00.000Z');
		const svc = syncWith({ clock: { now: () => receivedAt } });
		await push(svc, learnerId, [feMutation(itemId, { occurredAt: MON_8 })]);
		const futureAttempt = attemptMutation(itemId, { occurredAt: '2026-12-24T14:00:00.000Z' });
		const withinMargin = attemptMutation(itemId, { occurredAt: '2026-12-24T12:04:00.000Z' });
		expect((await push(svc, learnerId, [futureAttempt, withinMargin])).map((r) => r.status)).toEqual([
			'accepted',
			'accepted'
		]);
		const rows = await pool.query<{
			id: string;
			occurred_at: Date;
			received_at: Date;
			clock_skew: boolean;
		}>(
			`select id, occurred_at, received_at, clock_skew from learner.attempts
			  where learner_id = $1 and activity_type = 'multiple_choice' order by server_seq`,
			[learnerId]
		);
		expect(rows.rows).toHaveLength(2);
		expect(rows.rows[0]).toMatchObject({ clock_skew: true });
		expect(rows.rows[0]!.occurred_at.toISOString()).toBe(receivedAt.toISOString());
		expect(rows.rows[0]!.received_at.toISOString()).toBe(receivedAt.toISOString());
		expect(rows.rows[1]).toMatchObject({ clock_skew: false });
		expect(rows.rows[1]!.occurred_at.toISOString()).toBe('2026-12-24T12:04:00.000Z');
		const pulled = await svc.pull(learnerId, 0);
		const attempts = pulled.attempts as Array<{ id: string; clockSkew: boolean; occurredAt: string }>;
		const pulledFuture = attempts.find(
			(a) => a.id === (futureAttempt.payload as { attempt: { id: string } }).attempt.id
		);
		expect(pulledFuture).toMatchObject({
			clockSkew: true,
			occurredAt: receivedAt.toISOString()
		});
	});

	it('retención: cada push poda processed_mutations con más de 30 días', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		const first = feMutation(itemId, { occurredAt: MON_8 });
		await push(svc, learnerId, [first]);
		const firstId = (first as { mutation_id: string }).mutation_id;
		const old = new Date(new Date(NOW).getTime() - 31 * 24 * 60 * 60 * 1000);
		await pool.query('update sync.processed_mutations set processed_at = $1 where mutation_id = $2', [old, firstId]);
		const recent = attemptMutation(itemId, { occurredAt: MON_9 });
		await push(svc, learnerId, [recent]);
		const rows = await pool.query<{ mutation_id: string }>(
			'select mutation_id from sync.processed_mutations where learner_id = $1',
			[learnerId]
		);
		expect(rows.rows.map((r) => r.mutation_id)).not.toContain(firstId);
		expect(rows.rows.map((r) => r.mutation_id)).toContain(
			(recent as { mutation_id: string }).mutation_id
		);
		// La mutación antigua podada se puede volver a enviar: el intento ya existe → duplicate.
		expect((await push(svc, learnerId, [first]))[0]).toMatchObject({ status: 'duplicate' });
	});

	it('pull pagina ≤500 filas totales con hasMore y cursor exclusivo (501 intentos)', async () => {
		const { learnerId, itemId } = await seedItem();
		const svc = syncWith();
		await push(svc, learnerId, [feMutation(itemId, { occurredAt: MON_8 })]);
		// 501 intentos directos (el pull no depende de que el replay los genere).
		await pool.query(
			`insert into learner.attempts
				(id, learner_id, learner_item_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, received_at, family)
			 select gen_random_uuid(), $1, $2, 'multiple_choice', 'receptive', 'RUE1',
			        array['RUE1.PHRV'], 'answered', '"0"'::jsonb,
			        '{"correct":true,"grade":"good","pendingEvaluation":false,"mappingVersion":"map-v1"}'::jsonb,
			        now(), now(), 'recognition'
			   from generate_series(1, 501)`,
			[learnerId, itemId]
		);
		const page1 = await svc.pull(learnerId, 0);
		const page1Rows = page1.learnerItems.length + page1.attempts.length + page1.plans.length;
		expect(page1Rows).toBe(500);
		expect(page1.hasMore).toBe(true);
		const page2 = await svc.pull(learnerId, page1.cursor);
		const page2Rows = page2.learnerItems.length + page2.attempts.length + page2.plans.length;
		expect(page2Rows).toBe(3); // 1 ítem + 501 intentos + 1 FE = 503 filas → 500 + 3
		expect(page2.hasMore).toBe(false);
		expect(page2.cursor).toBeGreaterThan(page1.cursor);
		const allAttempts = [
			...(page1.attempts as Array<{ id: string }>),
			...(page2.attempts as Array<{ id: string }>)
		];
		expect(new Set(allAttempts.map((a) => a.id)).size).toBe(502); // 501 directos + FE
		const page3 = await svc.pull(learnerId, page2.cursor);
		expect(page3.attempts).toEqual([]);
		expect(page3.learnerItems).toEqual([]);
		expect(page3.hasMore).toBe(false);
		await expect(svc.pull(learnerId, -1)).rejects.toMatchObject({ code: 'invalid_cursor' });
	});

	it('pull incluye plans (server_seq por trigger), estimates y contentVersion; update de snapshot bumpea server_seq', async () => {
		const { learnerId, itemId } = await seedItem();
		const planningRepo = createDrizzlePlanningRepository(drizzle(pool, { schema: planningSchema }));
		const estimates = {
			reading: { mean: 180, lo: 170, hi: 190, provisional: true, source: 'self_assessment' },
			use_of_english: { mean: 175, lo: 165, hi: 185, provisional: true, source: 'self_assessment' },
			writing: { mean: 170, lo: 160, hi: 180, provisional: true, source: 'self_assessment' },
			listening: { mean: 178, lo: 168, hi: 188, provisional: true, source: 'self_assessment' },
			speaking: { mean: 172, lo: 162, hi: 182, provisional: true, source: 'self_assessment' }
		};
		const planning = createPlanningService({
			repository: planningRepo,
			content: {} as never,
			assessment: {
				getEstimates: async () => estimates,
				getPlacementInfo: async () => null,
				getBlockStatus: async () => ({ blockOneComplete: true, nextStep: 'today' })
			},
			learner: {} as never,
			clock: { now: () => new Date(NOW) },
			ids: { next: () => randomUUID() }
		});
		const svc = syncWith({ planning, contentVersion: 'docs-v0.8.42' });
		await push(svc, learnerId, [feMutation(itemId, { occurredAt: MON_8 })]);
		const snapshot: PlanSnapshotRecord = {
			id: randomUUID(),
			learnerId,
			weekStart: '2026-12-21',
			version: 1,
			status: 'provisional',
			algorithmVersion: 'plan-v1',
			inputs: {
				phaveBand: 3,
				newItemsPerDay: 8,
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
			explanations: ['plan de prueba'],
			createdAt: NOW
		};
		expect(await planningRepo.insertSnapshotIfAbsent(snapshot)).toBe(true);
		const first = await svc.pull(learnerId, 0);
		expect(first.estimates).toEqual(estimates);
		expect(first.contentVersion).toBe('docs-v0.8.42');
		expect(first.plans).toHaveLength(1);
		const plan = first.plans[0] as Record<string, unknown>;
		expect(plan).toMatchObject({
			id: snapshot.id,
			weekStart: '2026-12-21',
			version: 1,
			status: 'provisional',
			writingGenre: 'essay'
		});
		expect(Number(plan.serverSeq)).toBeGreaterThan(0);
		expect(first.learnerItems).toHaveLength(1);
		// La secuencia global es monótona: el snapshot tiene serverSeq > ítem.
		expect(Number(plan.serverSeq)).toBeGreaterThan(
			Number((first.learnerItems[0] as { serverSeq: number }).serverSeq)
		);
		// UPDATE del snapshot (trigger) → nuevo server_seq y aparece en el pull con el cursor anterior.
		await pool.query(
			"update planning.plan_snapshots set explanations = '[\"actualizado\"]'::jsonb where id = $1",
			[snapshot.id]
		);
		const delta = await svc.pull(learnerId, first.cursor);
		const updated = (delta.plans as Array<Record<string, unknown>>).find((p) => p.id === snapshot.id);
		expect(updated).toBeDefined();
		expect(Number(updated?.serverSeq)).toBeGreaterThan(first.cursor);
		expect(updated?.explanations).toEqual(['actualizado']);
		// El método de planning también respeta cursor (0 → snapshot; cursor alto → vacío).
		const high = await planning.listChangedSnapshotsSince(learnerId, {
			cursor: Number(updated?.serverSeq),
			limit: 500
		});
		expect(high.plans).toEqual([]);
		expect(high.hasMore).toBe(false);
	});
});

describe('H-205 · HTTP de sync (401/403/415/400 y 200)', () => {
	const actor: Actor = {
		userId: '00000000-0000-4000-8000-000000000001',
		email: 'h205-http@example.test',
		displayName: 'Http Learner',
		role: 'learner',
		capabilities: []
	};

	function makeEvent(
		path: string,
		init: { method?: string; body?: string; headers?: Record<string, string>; cookie?: string } = {}
	): SyncHttpEvent {
		const url = new URL(`http://localhost:5173${path}`);
		const headers = new Headers(init.headers ?? {});
		if (init.cookie) headers.set('cookie', init.cookie);
		const request = new Request(url, {
			method: init.method ?? 'GET',
			headers,
			...(init.body !== undefined ? { body: init.body } : {})
		});
		return {
			request,
			url,
			cookies: {
				get(name: string) {
					const raw = headers.get('cookie') ?? '';
					for (const part of raw.split(';')) {
						const index = part.indexOf('=');
						if (index < 0) continue;
						if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
					}
					return undefined;
				}
			},
			locals: {}
		} as unknown as SyncHttpEvent;
	}

	function handlersWith(options: {
		actor?: Actor | null;
		missing?: 'session_expired' | 'session_revoked';
		seenToken?: { raw: string | null };
		push?: (learnerId: string, body: unknown) => Promise<unknown>;
		pull?: (learnerId: string, cursor: number) => Promise<unknown>;
	} = {}) {
		return createSyncHttpHandlers({
			resolveActor: async () => (options.actor === undefined ? actor : options.actor),
			describeMissingSession: async (raw) => {
				if (options.seenToken) options.seenToken.raw = raw;
				return options.missing ?? 'session_expired';
			},
			push:
				(options.push as never) ??
				(async () => ({ results: [] as Array<{ mutation_id: string; status: string }> })),
			pull: (options.pull as never) ?? (async () => ({ cursor: 0 }))
		});
	}

	it('401 session_expired (push y pull) y 401 session_revoked; lee la cookie de sesión; 403 no learner', async () => {
		for (const path of ['/api/v1/sync/push', '/api/v1/sync/pull']) {
			const seen: { raw: string | null } = { raw: null };
			const expired = handlersWith({ actor: null, missing: 'session_expired', seenToken: seen });
			const event =
				path.endsWith('push')
					? makeEvent(path, {
							method: 'POST',
							body: '{"mutations":[]}',
							headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }
						})
					: makeEvent(path);
			const response =
				path.endsWith('push') ? await expired.push(event) : await expired.pull(event);
			expect(response.status).toBe(401);
			expect(response.headers.get('content-type')).toContain('application/problem+json');
			expect(await response.json()).toMatchObject({ status: 401, code: 'session_expired' });
			expect(seen.raw).toBeNull();

			const revokedEvent = makeEvent(
				path,
				path.endsWith('push')
					? {
							method: 'POST',
							body: '{"mutations":[]}',
							headers: { 'content-type': 'application/json' },
							cookie: 'authjs.session-token=tok-revocado'
						}
					: { cookie: 'authjs.session-token=tok-revocado' }
			);
			const seen2: { raw: string | null } = { raw: null };
			const revokedWithToken = handlersWith({
				actor: null,
				missing: 'session_revoked',
				seenToken: seen2
			});
			const revokedResponse =
				path.endsWith('push')
					? await revokedWithToken.push(revokedEvent)
					: await revokedWithToken.pull(revokedEvent);
			expect(revokedResponse.status).toBe(401);
			expect(await revokedResponse.json()).toMatchObject({ code: 'session_revoked' });
			expect(seen2.raw).toBe('tok-revocado');
			const tutor = { ...actor, role: 'tutor' as const, capabilities: [] };
			const forbidden = handlersWith({ actor: tutor });
			const forbiddenResponse =
				path.endsWith('push') ? await forbidden.push(event) : await forbidden.pull(event);
			expect(forbiddenResponse.status).toBe(403);
			expect(await forbiddenResponse.json()).toMatchObject({ code: 'forbidden_role' });
		}
	});

	it('push: 415 sin JSON, 403 origen cruzado, 400 JSON inválido/batch_too_large, 401 problem; 200 con resultados', async () => {
		const seen: { pushCalls: number } = { pushCalls: 0 };
		const handlers = handlersWith({
			push: async () => {
				seen.pushCalls += 1;
				return { results: [{ mutation_id: 'm1', status: 'accepted' }] };
			}
		});
		const wrongType = await handlers.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: '{}',
				headers: { 'content-type': 'text/plain', origin: 'http://localhost:5173' }
			})
		);
		expect(wrongType.status).toBe(415);
		expect(await wrongType.json()).toMatchObject({ code: 'unsupported_media_type' });
		expect(seen.pushCalls).toBe(0);

		const crossOrigin = await handlers.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: '{"mutations":[]}',
				headers: { 'content-type': 'application/json', origin: 'https://evil.example' }
			})
		);
		expect(crossOrigin.status).toBe(403);
		expect(await crossOrigin.json()).toMatchObject({ code: 'invalid_origin' });
		const crossSite = await handlers.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: '{"mutations":[]}',
				headers: {
					'content-type': 'application/json',
					origin: 'http://localhost:5173',
					'sec-fetch-site': 'cross-site'
				}
			})
		);
		expect(crossSite.status).toBe(403);
		expect(await crossSite.json()).toMatchObject({ code: 'invalid_origin' });
		expect(seen.pushCalls).toBe(0);

		const badJson = await handlers.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: 'no-json',
				headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }
			})
		);
		expect(badJson.status).toBe(400);
		expect(await badJson.json()).toMatchObject({ code: 'invalid_batch' });

		// 200 con el resultado del servicio (mismo origen del navegador).
		const ok = await handlers.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: '{"mutations":[]}',
				headers: { 'content-type': 'application/json; charset=utf-8', origin: 'http://localhost:5173' }
			})
		);
		expect(ok.status).toBe(200);
		expect(ok.headers.get('cache-control')).toBe('no-store');
		expect(await ok.json()).toEqual({ results: [{ mutation_id: 'm1', status: 'accepted' }] });
		expect(seen.pushCalls).toBe(1);

		// batch_too_large y invalid_cursor desde el servicio real (SyncRuleError → 400).
		const realSync = handlersWith({
			push: async (_learnerId, body) =>
				syncWith().push(actor.userId, body),
			pull: async (_learnerId, cursor) => syncWith().pull(actor.userId, cursor)
		});
		const tooLarge = await realSync.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: JSON.stringify({ mutations: Array.from({ length: 201 }, () => ({})) }),
				headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }
			})
		);
		expect(tooLarge.status).toBe(400);
		expect(await tooLarge.json()).toMatchObject({ code: 'batch_too_large' });
		const badCursor = await realSync.pull(makeEvent('/api/v1/sync/pull?cursor=abc'));
		expect(badCursor.status).toBe(400);
		expect(await badCursor.json()).toMatchObject({ code: 'invalid_cursor' });
		const negative = await realSync.pull(makeEvent('/api/v1/sync/pull?cursor=-1'));
		expect(negative.status).toBe(400);
		expect(await negative.json()).toMatchObject({ code: 'invalid_cursor' });
		// error interno → 500 sin filtrar detalle.
		const failing = handlersWith({
			push: async () => {
				throw new Error('detalle interno secreto');
			}
		});
		const failed = await failing.push(
			makeEvent('/api/v1/sync/push', {
				method: 'POST',
				body: '{"mutations":[]}',
				headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' }
			})
		);
		expect(failed.status).toBe(500);
		const failedBody = JSON.stringify(await failed.json());
		expect(failedBody).toContain('internal_error');
		expect(failedBody).not.toContain('detalle interno');
	});
});
