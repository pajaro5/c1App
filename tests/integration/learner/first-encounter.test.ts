/**
 * H-207 · Primer encuentro (CU-31; primer-encuentro.md §5.2, srs.md §3.2/§5.5).
 *
 * Con BD real y el servicio de learner:
 * - `captured → noticed` + tarjeta receptiva (primera programación) en una
 *   sola transacción con **un** `Attempt` `activity_type='first_encounter'`
 *   (family `production`), **sin `review_logs`** (no reprograma FSRS);
 * - idempotencia por `attemptId` (dos envíos → 1 Attempt, sin reaplicar);
 * - Now you: `nowYouAttempts` 1|2|3 y `copied` coherentes; frase propia
 *   opcional (RN-02) en `response`/`result` (sin tabla nueva; máx 300, H-307);
 * - validaciones (ítem no captured → `invalid_state_transition`; intento mal
 *   formado → `invalid_attempt`; id reutilizado en otro ítem → `attempt_conflict`);
 * - reset #190 borra el intento (attempts ya lo cubre; sin tabla nueva).
 *
 * Sin ítems ni claves: sentidos sintéticos de fixture.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner,
	pool,
	resetLearnerTables
} from './helpers';

const MON_8 = '2026-12-21T13:00:00.000Z';
const TUE_8 = '2026-12-22T13:00:00.000Z';
const WED_8 = '2026-12-23T13:00:00.000Z';

function input(
	learnerItemId: string,
	overrides: Partial<Parameters<typeof learner.recordFirstEncounter>[1]> = {}
): Parameters<typeof learner.recordFirstEncounter>[1] {
	return {
		attemptId: randomUUID(),
		learnerItemId,
		nowYou: 'A new problem came up at work.',
		nowYouAttempts: 1,
		copied: false,
		personalSentence: null,
		latencyMs: 12_000,
		now: new Date(TUE_8),
		...overrides
	};
}

async function attemptRows(learnerId: string): Promise<
	Array<{
		id: string;
		learner_item_id: string | null;
		activity_type: string;
		family: string | null;
		track: string | null;
		exam_part: string;
		subskill_codes: string[];
		verb: string;
		response: unknown;
		result: unknown;
		occurred_at: Date;
	}>
> {
	const result = await pool.query<{
		id: string;
		learner_item_id: string | null;
		activity_type: string;
		family: string | null;
		track: string | null;
		exam_part: string;
		subskill_codes: string[];
		verb: string;
		response: unknown;
		result: unknown;
		occurred_at: Date;
	}>(
		`select id, learner_item_id, activity_type, family, track, exam_part, subskill_codes, verb,
		        response, result, occurred_at
		   from learner.attempts where learner_id = $1 order by server_seq`,
		[learnerId]
	);
	return result.rows;
}

async function reviewLogCount(learnerId: string): Promise<number> {
	const result = await pool.query<{ n: string }>(
		`select count(*) as n from learner.review_logs rl
		   join learner.attempts a on a.id = rl.attempt_id
		  where a.learner_id = $1`,
		[learnerId]
	);
	return Number(result.rows[0]?.n ?? 0);
}

describe('H-207 · recordFirstEncounter (learner + BD real)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetLearnerTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('captured → noticed + tarjeta receptiva; 1 Attempt first_encounter (family production) y 0 ReviewLog; frase propia guardada', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
		const itemId = seeded.item.id;
		expect(seeded.item.masteryState).toBe('captured');
		expect(seeded.item.receptiveFsrs).toBeNull();
		expect(seeded.item.version).toBe(1);

		const attemptId = randomUUID();
		const outcome = await learner.recordFirstEncounter(learnerId, {
			attemptId,
			learnerItemId: itemId,
			nowYou: 'A new problem came up at work.',
			nowYouAttempts: 2,
			copied: false,
			personalSentence: 'My own sentence with the new phrase.',
			latencyMs: 21_500,
			now: new Date(TUE_8)
		});

		expect(outcome).toMatchObject({
			duplicate: false,
			attemptId,
			stateBefore: 'captured',
			stateAfter: 'noticed',
			reviewLog: null,
			nowYouAttempts: 2,
			copied: false,
			personalSentence: 'My own sentence with the new phrase.'
		});
		// Ítem: noticed, receptiva creada y programada (good), productiva nula, avance/rachas a cero.
		expect(outcome.item).toMatchObject({
			id: itemId,
			masteryState: 'noticed',
			productiveFsrs: null,
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 },
			version: 2
		});
		expect(outcome.item.receptiveFsrs).not.toBeNull();
		const receptive = outcome.item.receptiveFsrs!;
		expect(receptive.cardId).toBe(`${itemId}:receptive`);
		expect(new Date(receptive.lastReviewAt!).toISOString()).toBe(TUE_8);
		expect(new Date(receptive.dueAt).getTime()).toBeGreaterThan(new Date(TUE_8).getTime());

		// Attempt: first_encounter / production / track productive / RUE1.PHRV; verb encountered.
		expect(outcome.attempt).toMatchObject({
			id: attemptId,
			learnerId,
			learnerItemId: itemId,
			activityType: 'first_encounter',
			family: 'production',
			track: 'productive',
			examPart: 'RUE1',
			subskillCodes: ['RUE1.PHRV'],
			verb: 'encountered',
			response: {
				nowYou: 'A new problem came up at work.',
				personalSentence: 'My own sentence with the new phrase.'
			},
			occurredAt: TUE_8
		});
		expect(outcome.attempt.result).toEqual({
			firstEncounter: true,
			stateBefore: 'captured',
			stateAfter: 'noticed',
			nowYouAttempts: 2,
			copied: false,
			personalSentence: 'My own sentence with the new phrase.',
			pendingEvaluation: false
		});
		// BD: 1 Attempt, 0 ReviewLog (no reprograma FSRS).
		const rows = await attemptRows(learnerId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			id: attemptId,
			learner_item_id: itemId,
			activity_type: 'first_encounter',
			family: 'production',
			track: 'productive',
			exam_part: 'RUE1',
			verb: 'encountered'
		});
		expect(rows[0]!.subskill_codes).toEqual(['RUE1.PHRV']);
		expect(await reviewLogCount(learnerId)).toBe(0);
		expect(await learner.listReviewLogs(learnerId, { itemId })).toEqual([]);
		// No queda pendiente de evaluación; el intento es legible por la API de H-201.
		expect(await learner.listPendingEvaluationItemIds(learnerId)).toEqual([]);
		const found = await learner.getAttempt(learnerId, attemptId);
		expect(found).toMatchObject({
			attempt: { id: attemptId, activityType: 'first_encounter', family: 'production' },
			reviewLog: null
		});
		const listed = await learner.listAttempts(learnerId, { itemIds: [itemId] });
		expect(listed.map((attempt) => attempt.activityType)).toEqual(['first_encounter']);
	});

	it('idempotencia: mismo attemptId → duplicate, 1 Attempt, el ítem no se vuelve a tocar', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
		const itemId = seeded.item.id;
		const attemptId = randomUUID();
		const first = await learner.recordFirstEncounter(
			learnerId,
			input(itemId, { attemptId, nowYouAttempts: 3, copied: true, personalSentence: 'Mine.' })
		);
		expect(first.duplicate).toBe(false);
		expect(first.item.masteryState).toBe('noticed');

		const repeat = await learner.recordFirstEncounter(
			learnerId,
			input(itemId, { attemptId, nowYouAttempts: 3, copied: true, personalSentence: 'Mine.' })
		);
		expect(repeat.duplicate).toBe(true);
		expect(repeat.attemptId).toBe(attemptId);
		expect(repeat.stateAfter).toBe('noticed');
		expect(repeat.nowYouAttempts).toBe(3);
		expect(repeat.copied).toBe(true);
		// Sin segunda transición ni reprogramación: mismo ítem (incluida la tarjeta).
		expect(repeat.item).toEqual(first.item);
		expect(await attemptRows(learnerId)).toHaveLength(1);
		expect(await reviewLogCount(learnerId)).toBe(0);

		// Reutilizar el id con otro ítem → conflicto, no crea nada.
		const otherSense = await createSenseFixture();
		const other = await learner.seedCapturedItem(learnerId, {
			senseId: otherSense,
			now: new Date(MON_8)
		});
		await expect(
			learner.recordFirstEncounter(learnerId, input(other.item.id, { attemptId }))
		).rejects.toMatchObject({ code: 'attempt_conflict' });
		expect(await attemptRows(learnerId)).toHaveLength(1);
	});

	it('copiada tras 2 fallos (nowYouAttempts=3, copied=true) y frase propia opcional (null si se omite)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
		const copied = await learner.recordFirstEncounter(
			learnerId,
			input(seeded.item.id, {
				nowYou: 'A new problem came up at work.',
				nowYouAttempts: 3,
				copied: true,
				personalSentence: null
			})
		);
		expect(copied).toMatchObject({ copied: true, nowYouAttempts: 3, personalSentence: null });
		expect(copied.attempt.response).toEqual({
			nowYou: 'A new problem came up at work.',
			personalSentence: null
		});
		expect(copied.attempt.result).toMatchObject({
			firstEncounter: true,
			copied: true,
			nowYouAttempts: 3,
			personalSentence: null
		});
		// Frase propia en blanco → null (no se guarda contexto vacío).
		const otherSense = await createSenseFixture();
		const other = await learner.seedCapturedItem(learnerId, {
			senseId: otherSense,
			now: new Date(MON_8)
		});
		const blank = await learner.recordFirstEncounter(
			learnerId,
			input(other.item.id, { personalSentence: '   ', now: new Date(WED_8) })
		);
		expect(blank.personalSentence).toBeNull();
		expect(blank.attempt.result).toMatchObject({ personalSentence: null });
	});

	it('validaciones: ítem no captured → invalid_state_transition; intento mal formado → invalid_attempt; no muta nada', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
		const itemId = seeded.item.id;

		const malformed = [
			{ nowYou: '   ' },
			{ nowYouAttempts: 4 as unknown as 1 },
			{ nowYouAttempts: 3 as const, copied: false },
			{ nowYouAttempts: 2 as const, copied: true },
			{ personalSentence: 'x'.repeat(301) },
			{ attemptId: 'no-es-uuid' },
			{ learnerItemId: 'no-es-uuid' }
		];
		for (const overrides of malformed) {
			await expect(
				learner.recordFirstEncounter(learnerId, input(itemId, overrides as never))
			).rejects.toMatchObject({ code: 'invalid_attempt' });
		}
		// Ítem inexistente.
		await expect(
			learner.recordFirstEncounter(learnerId, input(randomUUID()))
		).rejects.toMatchObject({ code: 'item_not_found' });
		// Nada se movió.
		expect((await learner.getLearnerItem(learnerId, itemId))!.masteryState).toBe('captured');
		expect(await attemptRows(learnerId)).toHaveLength(0);

		// Completar una vez y reintentar con id nuevo sobre el ítem ya noticed → invalid_state_transition.
		await learner.recordFirstEncounter(learnerId, input(itemId));
		await expect(learner.recordFirstEncounter(learnerId, input(itemId))).rejects.toMatchObject({
			code: 'invalid_state_transition'
		});
		expect(await attemptRows(learnerId)).toHaveLength(1);

		// H-201 no admite first_encounter ni practicar captured.
		const otherSense = await createSenseFixture();
		const other = await learner.seedCapturedItem(learnerId, {
			senseId: otherSense,
			now: new Date(MON_8)
		});
		await expect(
			learner.recordAttempt(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: other.item.id,
				activityType: 'first_encounter',
				family: 'first_encounter' as never,
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				response: 'x',
				occurredAt: MON_8,
				result: { correct: true }
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		await expect(
			learner.recordAttempt(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: other.item.id,
				activityType: 'recognition',
				family: 'recognition',
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				response: 'x',
				occurredAt: MON_8,
				result: { correct: true }
			})
		).rejects.toMatchObject({ code: 'item_not_practicable' });
	});

	it('H-307: frase propia de 300 caracteres se acepta; 301 → invalid_attempt (sin Attempt)', async () => {
		const sentence300 = 'a'.repeat(300);
		const first = await createLearnerUser();
		const sense300 = await createSenseFixture();
		const seeded300 = await learner.seedCapturedItem(first.learnerId, {
			senseId: sense300,
			now: new Date(MON_8)
		});
		const ok = await learner.recordFirstEncounter(
			first.learnerId,
			input(seeded300.item.id, { personalSentence: sentence300 })
		);
		expect(ok.personalSentence).toBe(sentence300);
		expect(ok.personalSentence?.length).toBe(300);
		expect((await attemptRows(first.learnerId))[0]?.response).toMatchObject({
			personalSentence: sentence300
		});

		const second = await createLearnerUser();
		const sense301 = await createSenseFixture();
		const seeded301 = await learner.seedCapturedItem(second.learnerId, {
			senseId: sense301,
			now: new Date(MON_8)
		});
		await expect(
			learner.recordFirstEncounter(
				second.learnerId,
				input(seeded301.item.id, { personalSentence: 'a'.repeat(301) })
			)
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		expect(await attemptRows(second.learnerId)).toHaveLength(0);
	});

	it('#190: deleteLearnerData borra el intento first_encounter; no hay tabla nueva de learner', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
		await learner.recordFirstEncounter(learnerId, input(seeded.item.id));
		expect(await attemptRows(learnerId)).toHaveLength(1);
		const deleted = await learner.deleteLearnerData(learnerId);
		expect(deleted).toMatchObject({ attempts: 1, reviewLogs: 0 });
		expect(await attemptRows(learnerId)).toEqual([]);
	});
});
