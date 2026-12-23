/**
 * H-102 · LearnerItem con dos pistas FSRS: siembra `captured`, primer
 * encuentro → `noticed` + tarjeta receptiva, `recognized` + tarjeta productiva
 * independiente, siembra `recognized` desde la evaluación inicial (H-106) y
 * CHECKs/índices de la tabla (modelo-datos §6).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	createStructureFixture,
	db,
	learner,
	resetLearnerTables,
	sampleAnswers
} from './helpers';
import { LearnerRuleError } from '../../../src/lib/server/modules/learner/application/errors';

const T0 = new Date('2026-01-05T13:00:00.000Z'); // 2026-01-05 08:00 en America/Bogota
const SAME_DAY_LATE = new Date('2026-01-06T02:00:00.000Z'); // 2026-01-05 21:00 en Bogotá
const NEXT_DAY = new Date('2026-01-06T13:00:00.000Z'); // 2026-01-06 08:00 en Bogotá
const DAY_AFTER = new Date('2026-01-07T13:00:00.000Z');
const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

async function expectRule(promise: Promise<unknown>, code: string): Promise<void> {
	await expect(promise).rejects.toBeInstanceOf(LearnerRuleError);
	await expect(promise).rejects.toMatchObject({ code });
}

describe('H-102 · siembra captured y primer encuentro (dos pistas)', () => {
	beforeEach(async () => {
		await resetLearnerTables();
	});

	it('sembrar un ítem del núcleo: captured, sin tarjetas FSRS, origin core; idempotente', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, origin: 'core' });
		expect(seeded.created).toBe(true);
		expect(seeded.item).toMatchObject({
			learnerId,
			senseId,
			structureId: null,
			masteryState: 'captured',
			receptiveFsrs: null,
			productiveFsrs: null,
			advanceDays: [],
			consecutiveAgain: { receptive: 0, productive: 0 },
			origin: 'core',
			version: 1
		});
		expect(seeded.item.id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
		);
		const again = await learner.seedCapturedItem(learnerId, { senseId, origin: 'core' });
		expect(again.created).toBe(false);
		expect(again.item.id).toBe(seeded.item.id);
		expect(again.item.masteryState).toBe('captured');
		expect((await learner.listLearnerItems(learnerId)).length).toBe(1);
	});

	it('siembra por estructura gramatical y valida el objetivo', async () => {
		const { learnerId } = await createLearnerUser();
		const structureId = await createStructureFixture();
		const seeded = await learner.seedCapturedItem(learnerId, {
			structureId,
			origin: 'capture'
		});
		expect(seeded.item).toMatchObject({
			senseId: null,
			structureId,
			masteryState: 'captured',
			origin: 'capture'
		});
		await expectRule(learner.seedCapturedItem(learnerId, {}), 'invalid_target');
		await expectRule(
			learner.seedCapturedItem(learnerId, { senseId: randomUUID(), structureId }),
			'invalid_target'
		);
		await expectRule(learner.seedCapturedItem(learnerId, { senseId: 'no-uuid' }), 'invalid_target');
		await expectRule(
			learner.seedCapturedItem(learnerId, {
				senseId: randomUUID(),
				origin: 'placement' as never
			}),
			'invalid_origin'
		);
	});

	it('primer encuentro: captured → noticed con tarjeta receptiva (good) y productiva nula; idempotente', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(learnerId, { senseId });
		const first = await learner.completeFirstEncounter(learnerId, item.id, { now: T0 });
		expect(first.transitioned).toBe(true);
		expect(first.item.masteryState).toBe('noticed');
		expect(first.item.productiveFsrs).toBeNull();
		expect(first.item.receptiveFsrs).not.toBeNull();
		expect(first.item.receptiveFsrs).toMatchObject({
			state: 2,
			scheduleStatus: 'review',
			reps: 1,
			lapses: 0,
			dueAt: new Date(T0.getTime() + THREE_DAYS).toISOString(),
			lastReviewAt: T0.toISOString(),
			cardId: `${item.id}:receptive`
		});
		expect(first.item.version).toBe(2);
		expect(first.item.advanceDays).toEqual([]);
		expect(first.item.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });

		// Repetir el primer encuentro no reprograma ni duplica tarjetas.
		const retry = await learner.completeFirstEncounter(learnerId, item.id, {
			now: new Date(T0.getTime() + 60_000)
		});
		expect(retry.transitioned).toBe(false);
		expect(retry.item.receptiveFsrs).toEqual(first.item.receptiveFsrs);
		expect(retry.item.version).toBe(2);

		await expectRule(
			learner.completeFirstEncounter(learnerId, randomUUID(), { now: T0 }),
			'item_not_found'
		);
	});

	it('no se puede reconocer un ítem en captured: primero el primer encuentro', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(learnerId, { senseId });
		await expectRule(
			learner.recordRecognitionSuccess(learnerId, item.id, { now: T0 }),
			'invalid_state_transition'
		);
		await expectRule(
			learner.recordRecognitionSuccess(learnerId, randomUUID(), { now: T0 }),
			'item_not_found'
		);
	});

	it('dos días locales distintos en noticed → recognized y nace la productiva (nueva, vence hoy), independiente de la receptiva', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(learnerId, { senseId });
		const afterEncounter = await learner.completeFirstEncounter(learnerId, item.id, { now: T0 });

		// Día 1 en Bogotá (08:00 y 21:00 del mismo día local): sigue noticed, un solo día de avance.
		const day1Morning = await learner.recordRecognitionSuccess(learnerId, item.id, { now: T0 });
		expect(day1Morning.masteryState).toBe('noticed');
		expect(day1Morning.advanceDays).toEqual(['2026-01-05']);
		expect(day1Morning.productiveFsrs).toBeNull();
		expect(day1Morning.receptiveFsrs!.reps).toBe(2);
		const day1Evening = await learner.recordRecognitionSuccess(learnerId, item.id, {
			now: SAME_DAY_LATE
		});
		expect(day1Evening.masteryState).toBe('noticed');
		expect(day1Evening.advanceDays).toEqual(['2026-01-05']);
		expect(day1Evening.productiveFsrs).toBeNull();

		// Día 2 local: segundo día distinto → recognized.
		const day2 = await learner.recordRecognitionSuccess(learnerId, item.id, { now: NEXT_DAY });
		expect(day2.masteryState).toBe('recognized');
		expect(day2.advanceDays).toEqual([]);
		expect(day2.origin).toBe('core');
		expect(day2.version).toBe(day1Evening.version + 1);

		// La productiva nace nueva y vence hoy (dueAt = ahora del segundo día).
		expect(day2.productiveFsrs).not.toBeNull();
		expect(day2.productiveFsrs).toMatchObject({
			state: 0,
			scheduleStatus: 'new',
			reps: 0,
			lapses: 0,
			lastReviewAt: null,
			dueAt: NEXT_DAY.toISOString(),
			cardId: `${item.id}:productive`
		});
		expect(day2.productiveFsrs!.stability).toBe(0);
		// La receptiva es otra tarjeta, con su propia programación (no se toca al nacer la productiva).
		expect(day2.receptiveFsrs).toMatchObject({
			state: 2,
			scheduleStatus: 'review',
			cardId: `${item.id}:receptive`
		});
		expect(day2.receptiveFsrs!.dueAt).not.toBe(day2.productiveFsrs!.dueAt);
		expect(day2.receptiveFsrs!.reps).toBe(day1Evening.receptiveFsrs!.reps + 1);
		expect(day2.receptiveFsrs!.reps).toBeGreaterThan(afterEncounter.item.receptiveFsrs!.reps);

		// Persistido: dos tarjetas distintas en la misma fila.
		const stored = await learner.getLearnerItem(learnerId, item.id);
		expect(stored!.masteryState).toBe('recognized');
		expect(stored!.receptiveFsrs!.cardId).toBe(`${item.id}:receptive`);
		expect(stored!.productiveFsrs!.cardId).toBe(`${item.id}:productive`);
	});

	it('en recognized, tres días de reconocimiento no suben el estado ni tocan la productiva (RN-04)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(learnerId, { senseId });
		await learner.completeFirstEncounter(learnerId, item.id, { now: T0 });
		const recognized = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
			now: T0
		});
		expect(recognized.createdIds).toHaveLength(0);
		// El ítem existente sigue su camino normal: día 1, día 2 → recognized.
		await learner.recordRecognitionSuccess(learnerId, item.id, { now: T0 });
		const day2 = await learner.recordRecognitionSuccess(learnerId, item.id, { now: NEXT_DAY });
		expect(day2.masteryState).toBe('recognized');
		const productiveBefore = day2.productiveFsrs;

		// Tres reconocimientos más en recognized: no sube y la productiva no cambia.
		let current = day2;
		let now = DAY_AFTER;
		for (let i = 0; i < 3; i += 1) {
			current = await learner.recordRecognitionSuccess(learnerId, item.id, { now });
			expect(current.masteryState).toBe('recognized');
			expect(current.productiveFsrs).toEqual(productiveBefore);
			expect(current.advanceDays).toEqual([]);
			now = new Date(now.getTime() + 24 * 60 * 60 * 1000);
		}
		// La receptiva sí se ha reprogramado.
		expect(current.receptiveFsrs!.reps).toBeGreaterThan(day2.receptiveFsrs!.reps);
	});

	it('usa la zona horaria del aprendiz para el "día distinto" (RN-61)', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(learnerId, { senseId });
		await learner.completeFirstEncounter(learnerId, item.id, { now: T0 });
		// 2026-01-06T02:00Z es todavía 2026-01-05 en Bogotá (día 1).
		const first = await learner.recordRecognitionSuccess(learnerId, item.id, {
			now: new Date('2026-01-06T02:00:00.000Z')
		});
		expect(first.masteryState).toBe('noticed');
		expect(first.advanceDays).toEqual(['2026-01-05']);
		// 2026-01-06T13:00Z ya es 2026-01-06 en Bogotá (día 2) → recognized.
		const second = await learner.recordRecognitionSuccess(learnerId, item.id, {
			now: new Date('2026-01-06T13:00:00.000Z')
		});
		expect(second.masteryState).toBe('recognized');
		// Guardar el perfil no cambia la zona por defecto (America/Bogota).
		await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		expect((await learner.getProfile(actor)).timezone).toBe('America/Bogota');
	});

	it('un ítem de estructura gramatical sigue el mismo camino de dos pistas', async () => {
		const { learnerId } = await createLearnerUser();
		const structureId = await createStructureFixture();
		const { item } = await learner.seedCapturedItem(learnerId, {
			structureId,
			origin: 'core'
		});
		await learner.completeFirstEncounter(learnerId, item.id, { now: T0 });
		await learner.recordRecognitionSuccess(learnerId, item.id, { now: T0 });
		const recognized = await learner.recordRecognitionSuccess(learnerId, item.id, {
			now: NEXT_DAY
		});
		expect(recognized).toMatchObject({
			masteryState: 'recognized',
			structureId,
			senseId: null
		});
		expect(recognized.productiveFsrs).not.toBeNull();
		expect(recognized.receptiveFsrs).not.toBeNull();
	});

	it('un ítem solo pertenece a su aprendiz (item_not_found para otro)', async () => {
		const a = await createLearnerUser();
		const b = await createLearnerUser();
		const senseId = await createSenseFixture();
		const { item } = await learner.seedCapturedItem(a.learnerId, { senseId });
		await expectRule(
			learner.completeFirstEncounter(b.learnerId, item.id, { now: T0 }),
			'item_not_found'
		);
		await expectRule(
			learner.recordRecognitionSuccess(b.learnerId, item.id, { now: T0 }),
			'item_not_found'
		);
		expect(await learner.getLearnerItem(b.learnerId, item.id)).toBeNull();
		expect(await learner.getLearnerItem(a.learnerId, item.id)).not.toBeNull();
	});
});

describe('H-106 · siembra recognized desde la evaluación inicial (origin=placement)', () => {
	beforeEach(async () => {
		await resetLearnerTables();
	});

	it('crea recognized con las dos tarjetas: receptiva revisada good y productiva nueva que vence hoy', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const result = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseB], {
			now: T0
		});
		expect(result.createdIds).toHaveLength(2);
		expect(result.skippedSenseIds).toEqual([]);
		const items = await learner.listLearnerItems(learnerId);
		expect(items).toHaveLength(2);
		for (const item of items) {
			expect(item).toMatchObject({
				learnerId,
				masteryState: 'recognized',
				origin: 'placement',
				advanceDays: [],
				consecutiveAgain: { receptive: 0, productive: 0 },
				version: 1
			});
			expect(item.receptiveFsrs).toMatchObject({
				state: 2,
				scheduleStatus: 'review',
				reps: 1,
				dueAt: new Date(T0.getTime() + THREE_DAYS).toISOString(),
				lastReviewAt: T0.toISOString(),
				cardId: `${item.id}:receptive`
			});
			expect(item.productiveFsrs).toMatchObject({
				state: 0,
				scheduleStatus: 'new',
				reps: 0,
				dueAt: T0.toISOString(),
				lastReviewAt: null,
				cardId: `${item.id}:productive`
			});
		}
		expect(new Set(items.map((item) => item.senseId))).toEqual(new Set([senseA, senseB]));
	});

	it('es idempotente: repetir con los mismos sentidos no duplica ni degrada; deduplica la entrada', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const first = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseA, senseB], {
			now: T0
		});
		expect(first.createdIds).toHaveLength(2);
		expect(first.skippedSenseIds).toEqual([]);
		const second = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseB], {
			now: NEXT_DAY
		});
		expect(second.createdIds).toEqual([]);
		expect(second.skippedSenseIds.sort()).toEqual([senseA, senseB].sort());
		const items = await learner.listLearnerItems(learnerId);
		expect(items).toHaveLength(2);
		// No se reescribieron las tarjetas (siguen con las fechas del primer seed).
		expect(items.every((item) => item.receptiveFsrs!.lastReviewAt === T0.toISOString())).toBe(true);
	});

	it('si ya hay un LearnerItem para ese sentido (cualquier estado), lo salta y no lo toca', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const captured = await learner.seedCapturedItem(learnerId, { senseId: senseA });
		const result = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseB], {
			now: T0
		});
		expect(result.createdIds).toHaveLength(1);
		expect(result.skippedSenseIds).toEqual([senseA]);
		const keptA = await learner.getLearnerItem(learnerId, captured.item.id);
		expect(keptA!.masteryState).toBe('captured');
		expect(keptA!.receptiveFsrs).toBeNull();
		expect(keptA!.productiveFsrs).toBeNull();
		const all = await learner.listLearnerItems(learnerId);
		expect(all).toHaveLength(2);
	});

	it('matriz vacía → no-op; sentido inválido → invalid_sense_id; learner inválido → invalid_learner_id', async () => {
		const { learnerId } = await createLearnerUser();
		expect(await learner.seedRecognizedFromPlacement(learnerId, [])).toEqual({
			createdIds: [],
			skippedSenseIds: []
		});
		await expectRule(
			learner.seedRecognizedFromPlacement(learnerId, ['no-uuid']),
			'invalid_sense_id'
		);
		await expectRule(
			learner.seedRecognizedFromPlacement('no-uuid', [randomUUID()]),
			'invalid_learner_id'
		);
	});

	it('es atómico: si un sentido no existe (FK), no se crea ninguno', async () => {
		const { learnerId } = await createLearnerUser();
		const valid = await createSenseFixture();
		await expect(
			learner.seedRecognizedFromPlacement(learnerId, [valid, randomUUID()], { now: T0 })
		).rejects.toThrow();
		expect(await learner.listLearnerItems(learnerId)).toHaveLength(0);
	});
});

describe('H-102 · restricciones de la base (modelo-datos §6)', () => {
	beforeEach(async () => {
		await resetLearnerTables();
	});

	async function insertRawItem(
		learnerId: string,
		fields: {
			senseId?: string | null;
			structureId?: string | null;
			masteryState?: string;
			receptive?: string | null;
			productive?: string | null;
			origin?: string;
		}
	): Promise<void> {
		await db.execute(sql`
			INSERT INTO learner.learner_items
				(id, learner_id, sense_id, structure_id, mastery_state, receptive_fsrs, productive_fsrs, origin)
			VALUES
				(${randomUUID()}, ${learnerId}, ${fields.senseId ?? null}, ${fields.structureId ?? null},
				 ${fields.masteryState ?? 'captured'},
				 ${fields.receptive ?? null}::jsonb, ${fields.productive ?? null}::jsonb,
				 ${fields.origin ?? 'core'})
		`);
	}

	it('exactamente uno de sense_id o structure_id', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const structureId = await createStructureFixture();
		await expect(insertRawItem(learnerId, {})).rejects.toThrow();
		await expect(insertRawItem(learnerId, { senseId, structureId })).rejects.toThrow();
	});

	it('mastery_state y origin válidos; receptiva obligatoria fuera de captured; productiva desde recognized', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const card = JSON.stringify({ state: 0, dueAt: new Date().toISOString() });
		await expect(
			insertRawItem(learnerId, { senseId, masteryState: 'known' })
		).rejects.toThrow();
		await expect(
			insertRawItem(learnerId, { senseId, masteryState: 'noticed', receptive: card, origin: 'otro' })
		).rejects.toThrow();
		// noticed sin receptiva → falla
		await expect(
			insertRawItem(learnerId, { senseId, masteryState: 'noticed', productive: card })
		).rejects.toThrow();
		// recognized sin productiva → falla
		await expect(
			insertRawItem(learnerId, { senseId, masteryState: 'recognized', receptive: card })
		).rejects.toThrow();
		// captured sin tarjetas → OK
		await insertRawItem(learnerId, { senseId, masteryState: 'captured' });
		expect(await learner.listLearnerItems(learnerId)).toHaveLength(1);
	});

	it('un LearnerItem por aprendiz y sentido (índice único parcial); otro aprendiz puede tener el mismo', async () => {
		const a = await createLearnerUser();
		const b = await createLearnerUser();
		const senseId = await createSenseFixture();
		await insertRawItem(a.learnerId, { senseId });
		await expect(insertRawItem(a.learnerId, { senseId })).rejects.toThrow();
		await insertRawItem(b.learnerId, { senseId });
		expect(await learner.listLearnerItems(b.learnerId)).toHaveLength(1);
	});

	it('FK a content.lexical_senses: un sentido inexistente falla', async () => {
		const { learnerId } = await createLearnerUser();
		await expect(insertRawItem(learnerId, { senseId: randomUUID() })).rejects.toThrow();
	});

	it('al borrar la cuenta (identity.users) se borran su perfil y sus ítems (FK on delete cascade)', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const senseId = await createSenseFixture();
		await learner.saveProfile(actor, {
			examDate: null,
			sessionTargetMinutes: 18,
			interests: [],
			selfAssessmentAnswers: sampleAnswers()
		});
		await learner.seedCapturedItem(learnerId, { senseId });
		await db.execute(sql`DELETE FROM identity.users WHERE id = ${learnerId}`);
		const profiles = await db.execute(
			sql`SELECT count(*)::int AS n FROM learner.profiles WHERE learner_id = ${learnerId}`
		);
		const items = await db.execute(
			sql`SELECT count(*)::int AS n FROM learner.learner_items WHERE learner_id = ${learnerId}`
		);
		expect((profiles.rows[0] as { n: number }).n).toBe(0);
		expect((items.rows[0] as { n: number }).n).toBe(0);
	});
});
