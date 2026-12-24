/**
 * H-201 · dominio + vectores §7 y servicio `recordAttempt` (BD real).
 *
 * Cubre lo que no cubre qa (`h201-map-v1` / `h201-attempts-service`):
 * vectores de estado/avance/rachas en `src/lib/shared/fsrs/__fixtures__/attempt-vectors.ts`,
 * RN-62/RN-63/transferencia/single-fail, `alsoReviewReceptive` (§3.3),
 * validaciones/errores y pending. Sin ítems ni claves (sentidos sintéticos).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner,
	resetLearnerTables
} from './helpers';
import { ATTEMPT_VECTORS } from '../../../src/lib/shared/fsrs/__fixtures__/attempt-vectors';
import { mapAttemptToGrade, type MappingFamily } from '../../../src/lib/shared/fsrs/mapping';
import {
	applyAttemptProgression,
	isFamilyAllowedForState,
	practiceTrackForDueTracks
} from '../../../src/lib/server/modules/learner/domain/attempts';
import { MASTERY_STATES } from '../../../src/lib/server/modules/learner/domain/learner';
import { localDateInTimezone, localDayEndUtc } from '../../../src/lib/server/modules/learner/domain/dates';

const MON_8 = '2026-12-21T13:00:00.000Z'; // lunes 08:00 Bogotá
const TUE_8 = '2026-12-22T13:00:00.000Z';
const WED_8 = '2026-12-23T13:00:00.000Z';
const THU_8 = '2026-12-24T13:00:00.000Z';
const FRI_8 = '2026-12-25T13:00:00.000Z';
const SAT_8 = '2026-12-26T13:00:00.000Z';
const SUN_8 = '2026-12-27T13:00:00.000Z';

function attempt(
	learnerId: string,
	learnerItemId: string,
	overrides: {
		attemptId?: string;
		family?: 'recognition' | 'cued_recall' | 'production' | 'free_production';
		correct?: boolean;
		latencyMs?: number;
		secondAttempt?: boolean;
		minorErrorAccepted?: boolean;
		detected?: boolean;
		pendingEvaluation?: boolean;
		alsoReviewReceptive?: boolean;
		occurredAt?: string;
		activityType?: string;
		examPart?: string;
		subskillCodes?: string[];
		response?: unknown;
	}
) {
	const family = overrides.family ?? 'recognition';
	const pending = overrides.pendingEvaluation === true;
	return learner.recordAttempt(learnerId, {
		attemptId: overrides.attemptId ?? randomUUID(),
		learnerItemId,
		activityType: overrides.activityType ?? family,
		family,
		examPart: overrides.examPart ?? 'RUE1',
		subskillCodes: overrides.subskillCodes ?? ['RUE1.PHRV'],
		verb: 'answered',
		response: overrides.response ?? { text: 'synthetic response' },
		occurredAt: overrides.occurredAt ?? MON_8,
		...(pending
			? { pendingEvaluation: true }
			: {
					result: {
						correct: overrides.correct ?? true,
						latencyMs: overrides.latencyMs ?? 5_000,
						secondAttempt: overrides.secondAttempt ?? false,
						minorErrorAccepted: overrides.minorErrorAccepted ?? false,
						...(family === 'free_production' ? { detected: overrides.detected ?? true } : {})
					}
				}),
		...(overrides.alsoReviewReceptive ? { alsoReviewReceptive: true } : {})
	});
}

describe('H-201 · vectores §7 (dominio puro + map-v1)', () => {
	it('todos los vectores dan la nota, estado, avance, rachas y efecto en tarjetas esperados', () => {
		for (const vector of ATTEMPT_VECTORS) {
			let current = {
				masteryState: vector.initial.masteryState,
				advanceDays: [...vector.initial.advanceDays],
				consecutiveAgain: { ...vector.initial.consecutiveAgain }
			};
			for (const step of vector.steps) {
				const grade =
					step.family === 'free_production'
						? step.facts.detected === true
							? 'good'
							: 'again'
						: mapAttemptToGrade(step.family as MappingFamily, step.facts);
				const progression = applyAttemptProgression(current, step.family, grade, step.localDay);
				expect(grade, `${vector.name} :: ${step.label} (grade)`).toBe(step.expected.grade);
				expect(progression.masteryState, `${vector.name} :: ${step.label} (state)`).toBe(
					step.expected.masteryState
				);
				expect(progression.advanceDays, `${vector.name} :: ${step.label} (advance)`).toEqual(
					step.expected.advanceDays
				);
				expect(progression.consecutiveAgain, `${vector.name} :: ${step.label} (streak)`).toEqual(
					step.expected.consecutiveAgain
				);
				expect(progression.stateChanged, `${vector.name} :: ${step.label} (changed)`).toBe(
					step.expected.stateChanged
				);
				expect(progression.createProductiveCard, `${vector.name} :: ${step.label}`).toBe(
					step.expected.createProductiveCard
				);
				expect(progression.clearProductiveCard, `${vector.name} :: ${step.label}`).toBe(
					step.expected.clearProductiveCard
				);
				current = {
					masteryState: progression.masteryState,
					advanceDays: [...progression.advanceDays],
					consecutiveAgain: progression.consecutiveAgain
				};
			}
		}
	});

	it('familias válidas por estado (§3.3) y pista a practicar si vencen ambas', () => {
		expect(isFamilyAllowedForState('captured', 'recognition')).toBe(false);
		expect(isFamilyAllowedForState('noticed', 'recognition')).toBe(true);
		expect(isFamilyAllowedForState('noticed', 'cued_recall')).toBe(false);
		expect(isFamilyAllowedForState('recognized', 'recognition')).toBe(true);
		expect(isFamilyAllowedForState('recognized', 'cued_recall')).toBe(true);
		expect(isFamilyAllowedForState('recognized', 'production')).toBe(false);
		expect(isFamilyAllowedForState('produced_cued', 'production')).toBe(true);
		expect(isFamilyAllowedForState('produced_free', 'free_production')).toBe(true);
		expect(isFamilyAllowedForState('recognized', 'free_production')).toBe(false);
		expect(practiceTrackForDueTracks('recognized', { receptive: true, productive: true })).toBe(
			'productive'
		);
		expect(practiceTrackForDueTracks('noticed', { receptive: true, productive: false })).toBe(
			'receptive'
		);
		expect(practiceTrackForDueTracks('produced_free', { receptive: false, productive: true })).toBe(
			'productive'
		);
		expect(practiceTrackForDueTracks('noticed', { receptive: false, productive: false })).toBeNull();
		expect(practiceTrackForDueTracks('captured', { receptive: true, productive: true })).toBeNull();
	});

	it('fechas locales: final del día local y día local de ocurrencia', () => {
		expect(localDateInTimezone(new Date('2026-12-22T02:00:00.000Z'), 'America/Bogota')).toBe(
			'2026-12-21'
		);
		expect(localDateInTimezone(new Date('2026-12-22T05:00:00.000Z'), 'America/Bogota')).toBe(
			'2026-12-22'
		);
		const end = localDayEndUtc('2026-12-21', 'America/Bogota');
		expect(end.toISOString()).toBe('2026-12-22T04:59:59.999Z');
		expect(localDayEndUtc('2026-12-21', 'UTC').toISOString()).toBe('2026-12-21T23:59:59.999Z');
	});

	it('MASTERY_STATES del dominio de intentos cubre los 6 estados', () => {
		expect(MASTERY_STATES).toHaveLength(6);
	});
});

describe('H-201 · recordAttempt con BD real (dominio + FSRS + persistencia)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetLearnerTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('RN-62: produced_free + 2 again productivos → produced_cued (un nivel); racha y avance se limpian; 2 Attempt/2 ReviewLog', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		// recognized → produced_cued (cued_recall en dos días) → produced_free (production en dos días).
		await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
		const cued = await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: TUE_8 });
		expect(cued.stateAfter).toBe('produced_cued');
		await attempt(learnerId, itemId, { family: 'production', occurredAt: WED_8, latencyMs: 12_000 });
		const free = await attempt(learnerId, itemId, {
			family: 'production',
			occurredAt: THU_8,
			latencyMs: 12_000
		});
		expect(free.stateAfter).toBe('produced_free');
		const beforeLogs = await learner.listReviewLogs(learnerId, { itemId });

		// Un solo fallo productivo no baja.
		const oneFail = await attempt(learnerId, itemId, {
			family: 'production',
			correct: false,
			occurredAt: FRI_8
		});
		expect(oneFail).toMatchObject({
			grade: 'again',
			stateBefore: 'produced_free',
			stateAfter: 'produced_free',
			stateChanged: false
		});
		expect(oneFail.item.consecutiveAgain).toEqual({ receptive: 0, productive: 1 });
		expect(oneFail.item.advanceDays).toEqual([]);
		// Segundo fallo seguido: baja exactamente un nivel y consume la racha.
		const secondFail = await attempt(learnerId, itemId, {
			family: 'production',
			correct: false,
			occurredAt: SAT_8
		});
		expect(secondFail).toMatchObject({
			grade: 'again',
			stateBefore: 'produced_free',
			stateAfter: 'produced_cued',
			stateChanged: true
		});
		expect(secondFail.item.advanceDays).toEqual([]);
		expect(secondFail.item.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });
		// La pista productiva se reprograma (again) y la receptiva no cambia.
		expect(secondFail.item.productiveFsrs).not.toEqual(oneFail.item.productiveFsrs);
		expect(secondFail.item.receptiveFsrs).toEqual(free.item.receptiveFsrs);
		const after = await learner.listReviewLogs(learnerId, { itemId });
		expect(after.length).toBe(beforeLogs.length + 2);
		expect(after.at(-1)).toMatchObject({
			track: 'productive',
			grade: 'again',
			stateBefore: 'produced_free',
			stateAfter: 'produced_cued',
			mappingVersion: 'map-v1',
			paramsVersion: 'fsrs-params-v1',
			fsrsLibVersion: '6.0.1'
		});
		expect(after.at(-1)!.reviewedAt).toBe(SAT_8);
	});

	it('RN-63 y detección no pedida: produced_free + free_production detected → transferred; 2 again productivos → produced_free', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
		await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: TUE_8 });
		await attempt(learnerId, itemId, { family: 'production', occurredAt: WED_8, latencyMs: 12_000 });
		await attempt(learnerId, itemId, {
			family: 'production',
			occurredAt: THU_8,
			latencyMs: 12_000
		});
		// Una detección en recognized no es válida (no se salta de nivel).
		const other = await createSenseFixture();
		const otherSeed = await learner.seedRecognizedFromPlacement(learnerId, [other], {
			now: new Date(MON_8)
		});
		await expect(
			attempt(learnerId, otherSeed.createdIds[0]!, {
				family: 'free_production',
				detected: true,
				occurredAt: MON_8
			})
		).rejects.toMatchObject({ code: 'invalid_state_transition' });

		// Detección correcta: produced_free → transferred, revisión productiva good, racha productiva a 0.
		const detected = await attempt(learnerId, itemId, {
			family: 'free_production',
			detected: true,
			correct: true,
			occurredAt: FRI_8
		});
		expect(detected).toMatchObject({
			grade: 'good',
			track: 'productive',
			stateBefore: 'produced_free',
			stateAfter: 'transferred',
			stateChanged: true
		});
		expect(detected.item.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });
		expect(detected.reviewLog).toMatchObject({ track: 'productive', grade: 'good' });
		expect(detected.attempt.result).toMatchObject({
			correct: true,
			detected: true,
			grade: 'good',
			pendingEvaluation: false
		});
		// transferred no es terminal: dos again productivos seguidos → produced_free.
		const firstAgain = await attempt(learnerId, itemId, {
			family: 'production',
			correct: false,
			occurredAt: SAT_8
		});
		expect(firstAgain.stateAfter).toBe('transferred');
		const secondAgain = await attempt(learnerId, itemId, {
			family: 'production',
			correct: false,
			occurredAt: SUN_8
		});
		expect(secondAgain).toMatchObject({
			stateBefore: 'transferred',
			stateAfter: 'produced_free',
			stateChanged: true
		});
		// La evidencia de transferencia queda en el historial.
		const logs = await learner.listReviewLogs(learnerId, { itemId });
		expect(logs.some((log) => log.stateBefore === 'produced_free' && log.stateAfter === 'transferred')).toBe(
			true
		);
	});

	it('hard no suma ni reinicia el avance; un solo fallo + good no baja (produced_cued)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
		const hard = await attempt(learnerId, itemId, {
			family: 'cued_recall',
			secondAttempt: true,
			occurredAt: TUE_8
		});
		expect(hard.grade).toBe('hard');
		expect(hard.stateAfter).toBe('recognized');
		expect(hard.item.advanceDays).toEqual(['2026-12-21']);
		const good = await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: TUE_8 });
		expect(good.stateAfter).toBe('produced_cued');
		expect(good.item.advanceDays).toEqual([]);
		// produced_cued: again una vez y luego good → sigue produced_cued.
		const fail = await attempt(learnerId, itemId, {
			family: 'production',
			correct: false,
			occurredAt: WED_8
		});
		expect(fail.stateAfter).toBe('produced_cued');
		expect(fail.item.consecutiveAgain).toEqual({ receptive: 0, productive: 1 });
		const recover = await attempt(learnerId, itemId, {
			family: 'production',
			occurredAt: THU_8,
			latencyMs: 12_000
		});
		expect(recover.stateAfter).toBe('produced_cued');
		expect(recover.item.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });
		expect(recover.item.advanceDays).toEqual(['2026-12-24']);
	});

	it('alsoReviewReceptive (§3.3): con ambas pistas vencidas y estado ≥ recognized, la receptiva se revisa con tope good', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		const initial = await learner.getLearnerItem(learnerId, itemId);
		const receptiveInitial = initial!.receptiveFsrs;
		// Sin la marca, la receptiva no cambia al practicar la productiva.
		const plain = await attempt(learnerId, itemId, {
			family: 'cued_recall',
			occurredAt: TUE_8
		});
		expect(plain.item.receptiveFsrs).toEqual(receptiveInitial);
		// Con la marca (ambas vencían): la receptiva se revisa con la nota del intento (good).
		const dual = await attempt(learnerId, itemId, {
			family: 'cued_recall',
			occurredAt: WED_8,
			alsoReviewReceptive: true
		});
		expect(dual.item.receptiveFsrs).not.toEqual(plain.item.receptiveFsrs);
		expect(dual.reviewLog).toMatchObject({ track: 'productive' });
		expect(dual.stateAfter).toBe('produced_cued');
		// El día de avance de la productiva es el de WED; la receptiva no añade avance.
		expect(dual.item.advanceDays).toEqual([]);
		expect(dual.stateChanged).toBe(true);
	});

	it('pending_evaluation: guarda solo el intento (sin ReviewLog ni FSRS/estado); listPendingEvaluationItemIds lo incluye', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		const before = await learner.getLearnerItem(learnerId, itemId);
		const pendingAttemptId = randomUUID();
		const pending = await attempt(learnerId, itemId, {
			family: 'production',
			pendingEvaluation: true,
			attemptId: pendingAttemptId,
			occurredAt: TUE_8
		});
		expect(pending).toMatchObject({
			duplicate: false,
			pendingEvaluation: true,
			grade: null,
			stateBefore: 'recognized',
			stateAfter: 'recognized',
			stateChanged: false,
			reviewLog: null
		});
		expect(pending.attempt.result).toEqual({ pendingEvaluation: true });
		expect(pending.item).toEqual(before);
		expect(await learner.listPendingEvaluationItemIds(learnerId)).toEqual([itemId]);
		expect(await learner.listReviewLogs(learnerId, { itemId })).toHaveLength(0);
		// Reenviar el mismo pending: duplicate, sin fila nueva.
		const repeat = await attempt(learnerId, itemId, {
			family: 'production',
			pendingEvaluation: true,
			attemptId: pendingAttemptId,
			occurredAt: TUE_8
		});
		expect(repeat.duplicate).toBe(true);
		expect(repeat.pendingEvaluation).toBe(true);
		expect((await learner.listAttempts(learnerId, { itemIds: [itemId] })).length).toBe(1);
		// Un intento determinado posterior sí se registra y reprograma (pending no bloquea H-201).
		const graded = await attempt(learnerId, itemId, {
			family: 'cued_recall',
			occurredAt: WED_8
		});
		expect(graded.pendingEvaluation).toBe(false);
		expect(graded.grade).toBe('good');
		// El pending sigue excluyendo el ítem de la cola hasta que se evalúe (R2/H-205).
		expect(await learner.listPendingEvaluationItemIds(learnerId)).toEqual([itemId]);
	});

	it('validaciones: captured no se practica; familia/estado incompatible; pending solo production/free_production; intento mal formado', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captured = await learner.seedCapturedItem(learnerId, { senseId });
		await expect(
			attempt(learnerId, captured.item.id, { family: 'recognition', occurredAt: MON_8 })
		).rejects.toMatchObject({ code: 'item_not_practicable' });

		const noticed = await learner.completeFirstEncounter(learnerId, captured.item.id, {
			now: new Date(MON_8)
		});
		// noticed solo admite recognition.
		await expect(
			attempt(learnerId, noticed.item.id, { family: 'cued_recall', occurredAt: MON_8 })
		).rejects.toMatchObject({ code: 'invalid_state_transition' });
		await expect(
			attempt(learnerId, noticed.item.id, {
				family: 'recognition',
				pendingEvaluation: true,
				occurredAt: MON_8
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });

		// Intento mal formado: UUID, response, hechos y family.
		await expect(
			attempt(learnerId, noticed.item.id, {
				family: 'recognition',
				attemptId: 'no-uuid',
				occurredAt: MON_8
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		await expect(
			learner.recordAttempt(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: noticed.item.id,
				activityType: 'recognition',
				family: 'recognition',
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				response: undefined,
				occurredAt: MON_8,
				result: { correct: true }
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		await expect(
			learner.recordAttempt(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: noticed.item.id,
				activityType: 'recognition',
				family: 'recognition',
				examPart: 'RUE1',
				subskillCodes: [],
				response: 'x',
				occurredAt: MON_8,
				result: { correct: true }
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		await expect(
			learner.recordAttempt(learnerId, {
				attemptId: randomUUID(),
				learnerItemId: noticed.item.id,
				activityType: 'recognition',
				family: 'recognition',
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				response: 'x',
				occurredAt: 'no-es-fecha',
				result: { correct: true }
			})
		).rejects.toMatchObject({ code: 'invalid_attempt' });
		await expect(
			attempt(learnerId, randomUUID(), { family: 'recognition', occurredAt: MON_8 })
		).rejects.toMatchObject({ code: 'item_not_found' });
		// free_production requiere detected (no se acepta como "no detectado").
		const producedFree = await learner.seedRecognizedFromPlacement(learnerId, [await createSenseFixture()], {
			now: new Date(MON_8)
		});
		const freeItem = producedFree.createdIds[0]!;
		await expect(
			attempt(learnerId, freeItem, {
				family: 'free_production',
				detected: false,
				occurredAt: MON_8
			})
		).rejects.toMatchObject({ code: 'invalid_state_transition' });
	});

	it('getItemSchedule: vencimiento hasta el final del día local y pista a practicar (§3.3)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: new Date(MON_8)
		});
		const itemId = seeded.createdIds[0]!;
		// El lunes 08:00 local: la productiva nueva vence hoy; la receptiva (good) vence el día 24.
		const monday = await learner.getItemSchedule(learnerId, itemId, {
			now: new Date(MON_8)
		});
		expect(monday).toMatchObject({
			localDay: '2026-12-21',
			dueTracks: ['productive'],
			practiceTrack: 'productive'
		});
		// El lunes 21:00 local: mismo día local; solo la productiva.
		const mondayLate = await learner.getItemSchedule(learnerId, itemId, {
			now: new Date('2026-12-22T02:00:00.000Z')
		});
		expect(mondayLate).toMatchObject({
			localDay: '2026-12-21',
			dueTracks: ['productive']
		});
		// El viernes 25: ambas vencen (receptiva desde el 24; productiva desde el 21) → se practica la productiva.
		const friday = await learner.getItemSchedule(learnerId, itemId, {
			now: new Date(FRI_8)
		});
		expect(friday).toMatchObject({
			localDay: '2026-12-25',
			dueTracks: ['receptive', 'productive'],
			practiceTrack: 'productive'
		});
		// Un ítem sembrado el viernes no vence el lunes anterior (no está vencido antes de tiempo).
		const lateSense = await createSenseFixture();
		const lateSeed = await learner.seedRecognizedFromPlacement(learnerId, [lateSense], {
			now: new Date(FRI_8)
		});
		const notDue = await learner.getItemSchedule(learnerId, lateSeed.createdIds[0]!, {
			now: new Date(MON_8)
		});
		expect(notDue).toMatchObject({ dueTracks: [], practiceTrack: null });
	});
});
