/**
 * Puntos 51/55 · SRS real en `learner` (BD):
 * - Review crea/reutiliza ítem y contexto; Don't review retira con `retired_at`
 *   sin borrar ítem/contexto; intentos/review_logs intactos.
 * - Compartido: se conserva mientras otra captura lo referencia; al dejar de
 *   estar compartido se retira (nunca se borra la fila).
 * - Cambiar significado: nuevo sentido con tarjetas vacías/captured, anterior
 *   retirado si no se comparte, historial intacto; mismo sentido no reinicia.
 * - Filtros `retired_at is null`: cola/repaso, count y pull; historial sigue
 *   accesible; primer encuentro/repaso rechazan retirados.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	db,
	learner,
	resetLearnerTables
} from './helpers';

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

async function itemRow(itemId: string) {
	const result = await db.execute<{
		id: string;
		mastery_state: string;
		origin: string;
		capture_id: string | null;
		sense_id: string | null;
		retired_at: string | null;
		receptive_fsrs: unknown;
		productive_fsrs: unknown;
		advance_days: unknown;
		consecutive_again: unknown;
	}>(sql`select id, mastery_state, origin, capture_id, sense_id, retired_at, receptive_fsrs,
	               productive_fsrs, advance_days, consecutive_again
	          from learner.learner_items where id = ${itemId}`);
	return result.rows[0] ?? null;
}

async function attemptsCount(itemId: string): Promise<number> {
	const result = await db.execute<{ total: string }>(
		sql`select count(*)::text as total from learner.attempts where learner_item_id = ${itemId}`
	);
	return Number(result.rows[0]?.total ?? 0);
}

async function reviewLogsCount(itemId: string): Promise<number> {
	const result = await db.execute<{ total: string }>(
		sql`select count(*)::text as total from learner.review_logs where learner_item_id = ${itemId}`
	);
	return Number(result.rows[0]?.total ?? 0);
}

async function contextsCount(itemId: string): Promise<number> {
	const result = await db.execute<{ total: string }>(
		sql`select count(*)::text as total from learner.contexts where learner_item_id = ${itemId}`
	);
	return Number(result.rows[0]?.total ?? 0);
}

async function insertHistory(learnerId: string, itemId: string): Promise<void> {
	const attemptId = randomUUID();
	await db.execute(
		sql`insert into learner.attempts
		      (id, learner_id, learner_item_id, activity_type, exam_part, subskill_codes, verb, response, occurred_at, family)
		    values (${attemptId}, ${learnerId}, ${itemId}, 'meaning_test', 'reading', ARRAY['MEANING'], 'test',
		            ${'{}'}::jsonb, now(), 'first_encounter')`
	);
	await db.execute(
		sql`insert into learner.review_logs
		      (id, attempt_id, learner_item_id, track, grade, state_before, state_after, fsrs_before, fsrs_after,
		       mapping_version, params_version, fsrs_lib_version, reviewed_at)
		    values (${randomUUID()}, ${attemptId}, ${itemId}, 'productive', 'good', 'recognized', 'produced_cued',
		            '{}'::jsonb, '{}'::jsonb, 'map-v1', 'fsrs-params-v1', '6.0.1', now())`
	);
}

const cap = (): string => randomUUID();

describe('Punto 55 · Review / Don\'t review con retired_at', () => {
	it('Review crea ítem captured + contexto; Don\'t review retira sin borrar y conserva historial', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = cap();
		const sentence = 'The bridge was too narrow for two cars.';
		const reviewed = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'review',
			senseId,
			sentence
		});
		expect(reviewed.created).toBe(true);
		expect(reviewed.learnerItemId).not.toBeNull();
		const itemId = reviewed.learnerItemId as string;
		expect(await contextsCount(itemId)).toBe(1);
		expect((await itemRow(itemId))?.retired_at).toBeNull();
		expect((await learner.listLearnerItems(learnerId)).map((item) => item.id)).toContain(itemId);

		await insertHistory(learnerId, itemId);
		const skipped = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'skip',
			senseId,
			sentence
		});
		expect(skipped.learnerItemId).toBeNull();
		expect(skipped.retiredItemId).toBe(itemId);
		const row = await itemRow(itemId);
		expect(row).not.toBeNull();
		expect(row?.retired_at).not.toBeNull();
		expect(await attemptsCount(itemId)).toBe(1);
		expect(await reviewLogsCount(itemId)).toBe(1);
		expect(await contextsCount(itemId)).toBe(1);

		// Filtros: fuera de cola/repaso, count y pull; historial accesible.
		expect((await learner.listLearnerItems(learnerId)).map((item) => item.id)).not.toContain(itemId);
		const counts = await learner.getRepertoireCounts(learnerId);
		expect(counts.captured).toBe(0);
		const pulled = await learner.listChangedItemsSince(learnerId, { cursor: 0, limit: 500 });
		expect(pulled.items.map((item) => item.id)).not.toContain(itemId);
		expect((await learner.getLearnerItem(learnerId, itemId))?.id).toBe(itemId);
		expect(await learner.getItemSchedule(learnerId, itemId)).toBeNull();
		expect((await itemRow(itemId))?.mastery_state).toBe('captured');
	});

	it('Review reutiliza el ítem retirado del mismo sentido (no crea otro; conserva tarjetas)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = cap();
		const first = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'review',
			senseId,
			sentence: null
		});
		const itemId = first.learnerItemId as string;
		await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'skip',
			senseId,
			sentence: null
		});
		const again = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'review',
			senseId,
			sentence: 'A new sentence.'
		});
		expect(again.created).toBe(false);
		expect(again.learnerItemId).toBe(itemId);
		expect((await itemRow(itemId))?.retired_at).toBeNull();
		expect((await learner.listLearnerItems(learnerId)).filter((item) => item.senseId === senseId)).toHaveLength(1);
	});

	it('compartido se conserva mientras otra captura lo referencia; al dejar de compartirse se retira', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureA = cap();
		const captureB = cap();
		const first = await learner.applyCaptureReview(learnerId, {
			captureId: captureA,
			reviewChoice: 'review',
			senseId,
			sentence: 'First context.'
		});
		const itemId = first.learnerItemId as string;
		const second = await learner.applyCaptureReview(learnerId, {
			captureId: captureB,
			reviewChoice: 'review',
			senseId,
			sentence: 'Second context.'
		});
		expect(second.learnerItemId).toBe(itemId);
		expect(second.shared).toBe(true);
		expect(await contextsCount(itemId)).toBe(2);

		// A deja de revisar: B aún referencia → no se retira.
		const skipA = await learner.applyCaptureReview(learnerId, {
			captureId: captureA,
			reviewChoice: 'skip',
			senseId,
			sentence: 'First context.',
			itemReferencedByOtherCapture: true
		});
		expect(skipA.retiredItemId).toBeNull();
		expect(skipA.learnerItemId).toBe(itemId);
		expect((await itemRow(itemId))?.retired_at).toBeNull();

		// B deja de revisar: ya nadie lo referencia → retired_at (fila conservada).
		const skipB = await learner.applyCaptureReview(learnerId, {
			captureId: captureB,
			reviewChoice: 'skip',
			senseId,
			sentence: 'Second context.',
			itemReferencedByOtherCapture: false
		});
		expect(skipB.retiredItemId).toBe(itemId);
		expect(await attemptsCount(itemId)).toBe(0);
		expect(await contextsCount(itemId)).toBe(2);
		expect((await itemRow(itemId))?.retired_at).not.toBeNull();
	});
});

describe('Punto 51 · cambiar significado reinicia SRS del nuevo sentido', () => {
	it('cambia a un sentido nuevo: captured vacío, anterior retirado, historial intacto', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const captureId = cap();
		const review = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'review',
			senseId: senseA,
			sentence: 'An old context.'
		});
		const oldItem = review.learnerItemId as string;
		await insertHistory(learnerId, oldItem);

		const changed = await learner.changeCaptureMeaning(learnerId, {
			captureId,
			senseId: senseB,
			sentence: 'An old context.',
			previousSenseId: senseA,
			previousLearnerItemId: oldItem
		});
		expect(changed.created).toBe(true);
		expect(changed.reset).toBe(true);
		expect(changed.retiredItemId).toBe(oldItem);
		const newItem = changed.learnerItemId as string;
		expect(newItem).not.toBe(oldItem);
		const newRow = await itemRow(newItem);
		expect(newRow?.mastery_state).toBe('captured');
		expect(newRow?.receptive_fsrs).toBeNull();
		expect(newRow?.productive_fsrs).toBeNull();
		expect(newRow?.advance_days).toBe('{}');
		expect(newRow?.retired_at).toBeNull();
		expect(await contextsCount(newItem)).toBe(1);
		expect(await attemptsCount(oldItem)).toBe(1);
		expect(await reviewLogsCount(oldItem)).toBe(1);
		expect(await contextsCount(oldItem)).toBe(0);
		expect((await itemRow(oldItem))?.retired_at).not.toBeNull();
		expect((await learner.listLearnerItems(learnerId)).map((item) => item.id)).not.toContain(oldItem);
	});

	it('nuevo sentido ya existente (compartido): reinicia tarjetas y avisa shared; el anterior se conserva si otra captura lo usa', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const capture1 = cap();
		const capture2 = cap();
		const a = await learner.applyCaptureReview(learnerId, {
			captureId: capture1,
			reviewChoice: 'review',
			senseId: senseA,
			sentence: 'Context A.'
		});
		const oldItem = a.learnerItemId as string;
		const b = await learner.applyCaptureReview(learnerId, {
			captureId: capture2,
			reviewChoice: 'review',
			senseId: senseB,
			sentence: 'Context B.'
		});
		const target = b.learnerItemId as string;
		// Simula progreso SRS en el sentido B (para comprobar el reinicio).
		await db.execute(
			sql`update learner.learner_items
			       set mastery_state = 'recognized', receptive_fsrs = ${'{"due":"2027-01-01T00:00:00.000Z"}'}::jsonb,
			           productive_fsrs = ${'{"due":"2027-01-02T00:00:00.000Z"}'}::jsonb, advance_days = ARRAY['2027-01-01']::date[],
			           consecutive_again = ${'{"receptive":2,"productive":1}'}::jsonb
			     where id = ${target}`
		);
		const changed = await learner.changeCaptureMeaning(learnerId, {
			captureId: capture1,
			senseId: senseB,
			sentence: 'Context A.',
			previousSenseId: senseA,
			previousLearnerItemId: oldItem,
			itemReferencedByOtherCapture: true
		});
		expect(changed.learnerItemId).toBe(target);
		expect(changed.created).toBe(false);
		expect(changed.reset).toBe(true);
		expect(changed.shared).toBe(true);
		expect(changed.retiredItemId).toBeNull();
		const targetRow = await itemRow(target);
		expect(targetRow?.mastery_state).toBe('captured');
		expect(targetRow?.receptive_fsrs).toBeNull();
		expect(targetRow?.productive_fsrs).toBeNull();
		expect(targetRow?.advance_days).toBe('{}');
		const oldRow = await itemRow(oldItem);
		expect(oldRow?.retired_at).toBeNull();
	});

	it('mismo sentido: no reinicia ni retira; solo actualiza el estado de comprobación', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = cap();
		const review = await learner.applyCaptureReview(learnerId, {
			captureId,
			reviewChoice: 'review',
			senseId,
			sentence: 'Same meaning.'
		});
		const itemId = review.learnerItemId as string;
		await db.execute(
			sql`update learner.learner_items set advance_days = ARRAY['2027-01-01']::date[] where id = ${itemId}`
		);
		const same = await learner.changeCaptureMeaning(learnerId, {
			captureId,
			senseId,
			sentence: 'Same meaning.',
			previousSenseId: senseId,
			previousLearnerItemId: itemId
		});
		expect(same.reset).toBe(false);
		expect(same.retiredItemId).toBeNull();
		expect(same.learnerItemId).toBe(itemId);
		expect((await itemRow(itemId))?.mastery_state).toBe('captured');
		expect((await itemRow(itemId))?.advance_days).not.toEqual([]);
	});
});
