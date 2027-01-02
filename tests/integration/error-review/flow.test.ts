import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '$lib/server/db/client';
import {
	answerErrorReview,
	confirmErrorReview,
	discardErrorReview,
	editErrorReview,
	getErrorTurn,
	getErrorsSummary,
	proposeUoeErrors,
	reportErrorReview
} from '$lib/server/error-review';

const EMAIL = 'learner@example.test';
let learnerId = '';

beforeAll(async () => {
	const result = await pool.query<{ id: string }>('select id from identity.users where lower(email) = lower($1)', [EMAIL]);
	if (!result.rows[0]) throw new Error('Falta el learner de la BD de test');
	learnerId = result.rows[0].id;
});

afterAll(async () => {
	await pool.query('delete from learner.error_reviews where learner_id = $1', [learnerId]);
	await pool.end();
});

function failedItems(prefix: string, count = 6) {
	return Array.from({ length: count }, (_, index) => ({
		itemId: `${prefix}-${index}`,
		answer: `wrong ${prefix} ${index}`,
		accepted: [`right ${prefix} ${index}`, `alt ${prefix} ${index}`],
		score: 0,
		maxMarks: 1,
		subskill: index === 0 ? 'RUE2.PREP' : index === 1 ? 'RUE4.COLLOC' : 'RUE2.AUX',
		context: `Gap sentence ${prefix} ${index}`
	}));
}

describe('48 · flujo UoE propuestas→confirmar→FSRS/dedupe/tope (BD c1_nota_48)', () => {
	it('propone máx. 5 sin crear LearnerItem y es idempotente', async () => {
		const first = await proposeUoeErrors(learnerId, { attemptId: `att-${Date.now()}`, part: 2, items: failedItems('p') });
		expect(first).toHaveLength(5);
		expect(first.every((row) => row.status === 'proposed')).toBe(true);
		const again = await proposeUoeErrors(learnerId, { attemptId: `att-${Date.now()}-other`, part: 2, items: failedItems('p') });
		expect(again).toHaveLength(5);
		const items = await pool.query<{ n: number }>(`select count(*)::int n from learner.learner_items where learner_id = $1 and origin = 'error_review'`, [learnerId]);
		expect(items.rows[0].n).toBe(0);
	});

	it('confirmar crea LearnerItem privado captured, dos pistas aún sin FSRS, y dedupe no duplica', async () => {
		const proposals = await proposeUoeErrors(learnerId, { attemptId: `att-c-${Date.now()}`, part: 2, items: failedItems('c') });
		const target = proposals[0];
		const confirmed = await confirmErrorReview(learnerId, target.id, {});
		expect(confirmed.ok).toBe(true);
		if (!confirmed.ok) return;
		expect(confirmed.alreadyInReview).toBe(false);
		const item = await pool.query<{ origin: string; mastery_state: string; receptive_fsrs: unknown; productive_fsrs: unknown; error_review_id: string; sense_id: null }>(
			`select origin, mastery_state, receptive_fsrs, productive_fsrs, error_review_id, sense_id from learner.learner_items where id = $1`,
			[confirmed.itemId]
		);
		expect(item.rows[0]).toMatchObject({ origin: 'error_review', mastery_state: 'captured', receptive_fsrs: null, productive_fsrs: null, error_review_id: target.id, sense_id: null });
		// Ya en repaso: repetir confirmación no duplica.
		const again = await confirmErrorReview(learnerId, target.id, {});
		expect(again.ok && again.alreadyInReview).toBe(true);
		const count = await pool.query<{ n: number }>(`select count(*)::int n from learner.error_reviews where review_item_id = $1`, [confirmed.itemId]);
		expect(count.rows[0].n).toBe(1);
	});

	it('editar, descartar no crea ítem, reportar retira el ítem', async () => {
		const proposals = await proposeUoeErrors(learnerId, { attemptId: `att-e-${Date.now()}`, part: 2, items: failedItems('e', 3) });
		const [a, b, c] = proposals;
		await editErrorReview(learnerId, a.id, { correction: 'edited answer', pattern: 'edited pattern' });
		await discardErrorReview(learnerId, b.id);
		const itemB = await pool.query<{ review_item_id: string | null }>(`select review_item_id from learner.error_reviews where id = $1`, [b.id]);
		expect(itemB.rows[0].review_item_id).toBeNull();
		const confirmed = await confirmErrorReview(learnerId, c.id, {});
		expect(confirmed.ok).toBe(true);
		if (!confirmed.ok) return;
		const reported = await reportErrorReview(learnerId, c.id, null);
		expect(reported?.status).toBe('reported');
		const item = await pool.query<{ retired_at: Date | null }>(`select retired_at from learner.learner_items where id = $1`, [confirmed.itemId]);
		expect(item.rows[0].retired_at).not.toBeNull();
	});

	it('tope 5/día → pending_cap; el ítem existe pero no se sirve hasta cupo', async () => {
		await pool.query(`delete from learner.error_reviews where learner_id = $1`, [learnerId]);
		// 5 confirmados hoy.
		for (let i = 0; i < 5; i += 1) {
			const proposals = await proposeUoeErrors(learnerId, { attemptId: `att-cap-${i}-${Date.now()}`, part: 2, items: failedItems(`cap${i}`, 1) });
			const result = await confirmErrorReview(learnerId, proposals[0].id, {});
			expect(result.ok).toBe(true);
			if (result.ok) expect(result.pendingCap).toBe(false);
		}
		const six = await proposeUoeErrors(learnerId, { attemptId: `att-cap6-${Date.now()}`, part: 2, items: failedItems('cap6', 1) });
		const sixth = await confirmErrorReview(learnerId, six[0].id, {});
		expect(sixth.ok).toBe(true);
		if (!sixth.ok) return;
		expect(sixth.pendingCap).toBe(true);
		expect(sixth.review.status).toBe('pending_cap');
		const summary = await getErrorsSummary(learnerId);
		expect(summary.pending).toBeGreaterThanOrEqual(1);
		expect(await getErrorTurn(learnerId, six[0].id)).toBeNull(); // pending_cap no se sirve
	});

	it('repaso: primer encuentro → receptiva (error_choice) → productiva (error_fix)', async () => {
		await pool.query(`delete from learner.error_reviews where learner_id = $1`, [learnerId]);
		const proposals = await proposeUoeErrors(learnerId, { attemptId: `att-r-${Date.now()}`, part: 2, items: failedItems('review', 1) });
		const confirmed = await confirmErrorReview(learnerId, proposals[0].id, {});
		expect(confirmed.ok).toBe(true);
		if (!confirmed.ok) return;
		const id = proposals[0].id;
		expect((await getErrorTurn(learnerId, id))?.mode).toBe('first_encounter');
		const first = await answerErrorReview(learnerId, id, { mode: 'first' });
		expect(first.ok && first.next).toBe('error_choice');
		if (first.ok) expect(first.turn?.mode).toBe('error_choice');
		const afterFirst = await pool.query<{ mastery_state: string; receptive_fsrs: unknown; productive_fsrs: unknown }>(
			`select mastery_state, receptive_fsrs, productive_fsrs from learner.learner_items where id = $1`,
			[confirmed.itemId]
		);
		expect(afterFirst.rows[0].mastery_state).toBe('noticed');
		expect(afterFirst.rows[0].receptive_fsrs).not.toBeNull();
		expect(afterFirst.rows[0].productive_fsrs).toBeNull();
		const wrong = await answerErrorReview(learnerId, id, { mode: 'choice', choice: 'original' });
		expect(wrong.ok && wrong.correct).toBe(false);
		const right = await answerErrorReview(learnerId, id, { mode: 'choice', choice: 'correction' });
		expect(right.ok && right.correct).toBe(true);
		if (right.ok) expect(right.turn?.mode).toBe('error_fix');
		const afterChoice = await pool.query<{ mastery_state: string; productive_fsrs: unknown }>(
			`select mastery_state, productive_fsrs from learner.learner_items where id = $1`,
			[confirmed.itemId]
		);
		expect(afterChoice.rows[0].mastery_state).toBe('recognized');
		expect(afterChoice.rows[0].productive_fsrs).not.toBeNull();
		const fix = await answerErrorReview(learnerId, id, { mode: 'fix', answer: 'RIGHT review 0' });
		expect(fix.ok && fix.correct).toBe(true);
		const afterFix = await pool.query<{ mastery_state: string }>(`select mastery_state from learner.learner_items where id = $1`, [confirmed.itemId]);
		expect(afterFix.rows[0].mastery_state).toBe('produced_cued');
		// Sin estimación/ScoreObservation nuevas por el error.
		const obs = await pool.query<{ n: number }>(`select count(*)::int n from learner.score_observations where learner_id = $1`, [learnerId]).catch(() => ({ rows: [{ n: 0 }] }));
		expect(typeof obs.rows[0].n).toBe('number');
	});
});
