/**
 * H-206 · Repertoire: conteo de `LearnerItem` por estado (CU-19).
 *
 * Integración con BD real: usa la API de aplicación de learner
 * (`getRepertoireCounts`) y estados sembrados con los métodos públicos
 * (`seedCapturedItem`/`completeFirstEncounter`/`seedRecognizedFromPlacement`).
 * Datos SINTÉTICOS (sentidos de prueba), sin ítems ni claves de content.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner,
	resetLearnerTables
} from './helpers';

const MON_8 = '2026-12-21T13:00:00.000Z';

const ZERO = {
	captured: 0,
	noticed: 0,
	recognized: 0,
	produced_cued: 0,
	produced_free: 0,
	transferred: 0
};

describe('H-206 · Repertoire: conteo por estado (getRepertoireCounts)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetLearnerTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('aprendiz sin ítems: los seis estados vienen a 0', async () => {
		const { learnerId } = await createLearnerUser();
		expect(await learner.getRepertoireCounts(learnerId)).toEqual(ZERO);
	});

	it('3 noticed + 2 recognized (Gherkin H-206): cuenta exacta y captured incluido; resto a 0', async () => {
		const { learnerId } = await createLearnerUser();

		// 3 ítems en noticed: captured → primer encuentro completado.
		for (let i = 0; i < 3; i += 1) {
			const senseId = await createSenseFixture();
			const captured = await learner.seedCapturedItem(learnerId, { senseId, now: new Date(MON_8) });
			await learner.completeFirstEncounter(learnerId, captured.item.id, { now: new Date(MON_8) });
		}
		// 2 ítems en recognized: siembra por evaluación inicial (PHaVE reconocida).
		const recognizedSenses = [await createSenseFixture(), await createSenseFixture()];
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, recognizedSenses, {
			now: new Date(MON_8)
		});
		expect(seeded.createdIds).toHaveLength(2);

		// 1 ítem en captured (no debe confundirse con noticed/recognized).
		const capturedSense = await createSenseFixture();
		await learner.seedCapturedItem(learnerId, { senseId: capturedSense, now: new Date(MON_8) });

		expect(await learner.getRepertoireCounts(learnerId)).toEqual({
			captured: 1,
			noticed: 3,
			recognized: 2,
			produced_cued: 0,
			produced_free: 0,
			transferred: 0
		});
	});

	it('cada aprendiz ve solo sus ítems (aislamiento por learner)', async () => {
		const first = await createLearnerUser();
		const second = await createLearnerUser();
		const firstSense = await createSenseFixture();
		const secondSense = await createSenseFixture();

		await learner.seedRecognizedFromPlacement(
			first.learnerId,
			[await createSenseFixture(), await createSenseFixture()],
			{ now: new Date(MON_8) }
		);
		const captured = await learner.seedCapturedItem(first.learnerId, {
			senseId: firstSense,
			now: new Date(MON_8)
		});
		await learner.completeFirstEncounter(first.learnerId, captured.item.id, {
			now: new Date(MON_8)
		});
		await learner.seedRecognizedFromPlacement(second.learnerId, [secondSense], {
			now: new Date(MON_8)
		});

		expect(await learner.getRepertoireCounts(first.learnerId)).toEqual({
			...ZERO,
			noticed: 1,
			recognized: 2
		});
		expect(await learner.getRepertoireCounts(second.learnerId)).toEqual({
			...ZERO,
			recognized: 1
		});
	});

	it('estados avanzados: produced_cued / produced_free se cuentan en su estado actual', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;

		// recognized → produced_cued con dos éxitos de cued_recall en días distintos.
		await learner.recordAttempt(learnerId, {
			attemptId: '00000000-0000-4000-8000-00000000c101',
			learnerItemId: itemId,
			activityType: 'fill_blanks',
			family: 'cued_recall',
			examPart: 'RUE2',
			subskillCodes: ['RUE2.FIXED'],
			response: 'synthetic',
			result: { correct: true, latencyMs: 5000 },
			occurredAt: '2026-12-21T13:00:00.000Z'
		});
		const cued = await learner.recordAttempt(learnerId, {
			attemptId: '00000000-0000-4000-8000-00000000c102',
			learnerItemId: itemId,
			activityType: 'fill_blanks',
			family: 'cued_recall',
			examPart: 'RUE2',
			subskillCodes: ['RUE2.FIXED'],
			response: 'synthetic',
			result: { correct: true, latencyMs: 5000 },
			occurredAt: '2026-12-22T13:00:00.000Z'
		});
		expect(cued.stateAfter).toBe('produced_cued');
		expect(await learner.getRepertoireCounts(learnerId)).toEqual({
			...ZERO,
			produced_cued: 1
		});

		// produced_cued → produced_free con dos éxitos de production en días distintos.
		await learner.recordAttempt(learnerId, {
			attemptId: '00000000-0000-4000-8000-00000000c103',
			learnerItemId: itemId,
			activityType: 'write_definition',
			family: 'production',
			examPart: 'RUE4',
			subskillCodes: ['RUE4.PHRV'],
			response: 'synthetic',
			result: { correct: true, latencyMs: 12000 },
			occurredAt: '2026-12-23T13:00:00.000Z'
		});
		const free = await learner.recordAttempt(learnerId, {
			attemptId: '00000000-0000-4000-8000-00000000c104',
			learnerItemId: itemId,
			activityType: 'write_definition',
			family: 'production',
			examPart: 'RUE4',
			subskillCodes: ['RUE4.PHRV'],
			response: 'synthetic',
			result: { correct: true, latencyMs: 12000 },
			occurredAt: '2026-12-24T13:00:00.000Z'
		});
		expect(free.stateAfter).toBe('produced_free');
		expect(await learner.getRepertoireCounts(learnerId)).toEqual({
			...ZERO,
			produced_free: 1
		});
	});
});
