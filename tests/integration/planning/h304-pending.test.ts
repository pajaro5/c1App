/**
 * H-304 · RN-01 pending de FirstEncounter (learner real, BD c1_test; migración
 * 0020 `learner.first_encounter_pending`): completar con pendingFor registra el
 * Attempt `first_encounter` y deja el ítem `captured` (sin FSRS/noticed);
 * idempotente por attemptId; la promoción con cupo pasa a `noticed` + receptiva
 * `good` y borra la fila pending.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner as learnerService,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import type { LearnerService } from '../../../src/lib/server/modules/learner/application/service';

const learner = learnerService as LearnerService;
const TODAY = '2026-03-02';
const TOMORROW = '2026-03-03';
const NOW = new Date('2026-03-02T15:00:00.000Z');
const NEXT = new Date('2026-03-03T15:00:00.000Z');

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

async function capturedItem(learnerId: string): Promise<{ itemId: string; senseId: string }> {
	const senseId = await createSenseFixture();
	const seeded = await learner.seedCapturedItem(learnerId, { senseId, origin: 'core', now: NOW });
	return { itemId: seeded.item.id, senseId };
}

const INPUT = {
	nowYou: 'They ____ the meeting.',
	nowYouAttempts: 1 as const,
	copied: false,
	now: NOW
};

describe('H-304 · first_encounter_pending (learner real)', () => {
	it('pendingFor: registra Attempt first_encounter, ítem sigue captured, sin FSRS; idempotente; promoción → noticed + receptiva + borra pending', async () => {
		const { learnerId } = await createLearnerUser();
		const { itemId } = await capturedItem(learnerId);
		const attemptId = randomUUID();
		const first = await learner.recordFirstEncounter(learnerId, {
			...INPUT,
			attemptId,
			learnerItemId: itemId,
			pendingFor: TOMORROW
		});
		expect(first).toMatchObject({
			duplicate: false,
			pendingTomorrow: true,
			pendingFor: TOMORROW,
			stateBefore: 'captured',
			stateAfter: 'captured'
		});
		expect(first.item).not.toBeNull();
		if (!first.item) return;
		expect(first.item.masteryState).toBe('captured');
		expect(first.item.receptiveFsrs).toBeNull();
		expect(first.attempt.activityType).toBe('first_encounter');
		const pending = await learner.listPendingFirstEncounters(learnerId);
		expect(pending).toHaveLength(1);
		expect(pending[0]!).toMatchObject({ learnerItemId: itemId, attemptId, pendingFor: TOMORROW });

		// Idempotente: mismo attemptId → duplicate, sin fila/Attempt extra.
		const again = await learner.recordFirstEncounter(learnerId, {
			...INPUT,
			attemptId,
			learnerItemId: itemId,
			pendingFor: TOMORROW
		});
		expect(again.duplicate).toBe(true);
		expect(again.pendingTomorrow).toBe(true);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(1);
		const attempts = await pool.query<{ n: number }>(
			'select count(*)::int as n from learner.attempts where learner_item_id = $1',
			[itemId]
		);
		expect(attempts.rows[0]?.n).toBe(1);
		// No se promueve antes de `pending_for`.
		expect(
			(await learner.promotePendingFirstEncounters(learnerId, { localDay: TODAY, maxCount: 5, now: NOW }))
				.promoted
		).toBe(0);
		const beforePromotion = await learner.getLearnerItem(learnerId, itemId);
		expect(beforePromotion).not.toBeNull();
		expect(beforePromotion?.masteryState).toBe('captured');

		// Mañana con cupo: noticed + receptiva good; pending se borra; idempotente.
		const promoted = await learner.promotePendingFirstEncounters(learnerId, {
			localDay: TOMORROW,
			maxCount: 5,
			now: NEXT
		});
		expect(promoted).toEqual({ promoted: 1, itemIds: [itemId] });
		const item = await learner.getLearnerItem(learnerId, itemId);
		expect(item).not.toBeNull();
		if (!item) return;
		expect(item.masteryState).toBe('noticed');
		expect(item.productiveFsrs).toBeNull();
		expect(item.receptiveFsrs?.reps).toBeGreaterThan(0);
		expect(item.advanceDays).toEqual([]);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(0);
		expect(
			(await learner.promotePendingFirstEncounters(learnerId, { localDay: TOMORROW, maxCount: 5, now: NEXT }))
				.promoted
		).toBe(0);
	});

	it('maxCount respeta el cupo: dos pending, solo uno se promueve hoy; el otro queda para el día siguiente; reset borra pending', async () => {
		const { learnerId } = await createLearnerUser();
		const a = await capturedItem(learnerId);
		const b = await capturedItem(learnerId);
		await learner.recordFirstEncounter(learnerId, {
			...INPUT,
			attemptId: randomUUID(),
			learnerItemId: a.itemId,
			pendingFor: TOMORROW
		});
		await learner.recordFirstEncounter(learnerId, {
			...INPUT,
			attemptId: randomUUID(),
			learnerItemId: b.itemId,
			pendingFor: TOMORROW
		});
		const promoted = await learner.promotePendingFirstEncounters(learnerId, {
			localDay: TOMORROW,
			maxCount: 1,
			now: NEXT
		});
		expect(promoted.promoted).toBe(1);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(1);
		const second = await learner.promotePendingFirstEncounters(learnerId, {
			localDay: '2026-03-04',
			maxCount: 1,
			now: new Date('2026-03-04T15:00:00.000Z')
		});
		expect(second.promoted).toBe(1);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(0);

		// Reset #190: borra pending además de ítems/intentos.
		const c = await capturedItem(learnerId);
		await learner.recordFirstEncounter(learnerId, {
			...INPUT,
			attemptId: randomUUID(),
			learnerItemId: c.itemId,
			pendingFor: TOMORROW
		});
		await learner.deleteLearnerData(learnerId);
		expect(await learner.listPendingFirstEncounters(learnerId)).toHaveLength(0);
	});
});
