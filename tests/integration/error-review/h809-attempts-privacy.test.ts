/**
 * Nota DEV 48 · integración propia: Attempt/ReviewLog append-only de las
 * actividades de error, H-608 (error_reviews.json + erase) y reset #190.
 * Texto sintético; sin ítems/claves del banco; sin audio.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '$lib/server/db/client';
import {
	answerErrorReview,
	confirmErrorReview,
	getErrorTurn,
	proposeUoeErrors
} from '$lib/server/error-review';

interface Learner {
	id: string;
	email: string;
}
const createdEmails: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h809-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1,$2,$3)', [
		id,
		email,
		`H809 ${label}`
	]);
	createdEmails.push(email);
	return { id, email };
}

function failedItems(prefix: string) {
	return Array.from({ length: 3 }, (_, index) => ({
		itemId: `${prefix}-${index}`,
		answer: `wrong ${prefix} ${index}`,
		accepted: [`right ${prefix} ${index}`, `alt ${prefix} ${index}`],
		score: 0,
		maxMarks: 1,
		subskill: index === 0 ? 'RUE2.PREP' : index === 1 ? 'RUE4.COLLOC' : 'RUE2.AUX',
		context: `Synthetic gap ${prefix} ${index}`
	}));
}

async function confirmedError(learnerId: string, prefix: string): Promise<{ id: string; itemId: string; correction: string }> {
	const proposals = await proposeUoeErrors(learnerId, {
		attemptId: `att-${prefix}-${randomUUID()}`,
		part: 2,
		items: failedItems(prefix)
	});
	const target = proposals[0];
	if (!target) throw new Error('expected proposal');
	const confirmed = await confirmErrorReview(learnerId, target.id, {});
	if (!confirmed.ok || !confirmed.itemId) throw new Error('expected confirmed error');
	return { id: target.id, itemId: confirmed.itemId, correction: target.correction };
}

beforeAll(async () => {
	// Sin lock de content: este archivo solo usa learner/identity.
});

afterAll(async () => {
	if (createdEmails.length > 0) {
		await pool.query('delete from identity.users where email = any($1::text[])', [createdEmails]);
	}
	await pool.end();
});

describe('Nota DEV 48 · Attempt/ReviewLog de error_fix/error_choice/first_encounter', () => {
	it('registra Attempts append-only y ReviewLogs de las pistas receptiva/productiva', async () => {
		const learner = await makeLearner('attempts');
		const { id, itemId, correction } = await confirmedError(learner.id, 'a');
		const first = await answerErrorReview(learner.id, id, { mode: 'first', now: new Date() });
		expect(first.ok).toBe(true);
		const choice = await answerErrorReview(learner.id, id, { mode: 'choice', choice: 'correction', now: new Date() });
		expect(choice.ok && choice.correct).toBe(true);
		const fix = await answerErrorReview(learner.id, id, { mode: 'fix', answer: correction, now: new Date() });
		expect(fix.ok && fix.correct).toBe(true);

		const attempts = await pool.query<{
			activity_type: string;
			track: string | null;
			family: string | null;
			verb: string;
			response: unknown;
			result: unknown;
			exam_part: string;
			subskill_codes: string[];
		}>(
			`select activity_type, track, family, verb, response, result, exam_part, subskill_codes
			   from learner.attempts where learner_id=$1 and learner_item_id=$2 order by occurred_at, activity_type`,
			[learner.id, itemId]
		);
		expect(attempts.rows.map((row) => row.activity_type).sort()).toEqual([
			'error_choice',
			'error_fix',
			'first_encounter'
		]);
		for (const row of attempts.rows) {
			expect(row.exam_part).toBe('RUE2');
			expect(row.subskill_codes.length).toBeGreaterThanOrEqual(1);
			expect(row.result).not.toBeNull();
		}
		const choiceAttempt = attempts.rows.find((row) => row.activity_type === 'error_choice');
		expect(choiceAttempt).toMatchObject({ track: 'receptive', family: 'recognition', verb: 'choose' });
		const fixAttempt = attempts.rows.find((row) => row.activity_type === 'error_fix');
		expect(fixAttempt).toMatchObject({ track: 'productive', family: 'production', verb: 'answer' });
		const firstAttempt = attempts.rows.find((row) => row.activity_type === 'first_encounter');
		expect(firstAttempt).toMatchObject({ track: null, family: 'first_encounter' });

		const logs = await pool.query<{
			track: string;
			grade: string;
			state_before: string;
			state_after: string;
			fsrs_after: unknown;
		}>(
			`select track, grade, state_before, state_after, fsrs_after
			   from learner.review_logs where learner_item_id=$1 order by reviewed_at, track`,
			[itemId]
		);
		// first encounter no genera ReviewLog; choice (receptiva) y fix (productiva) sí.
		expect(logs.rows).toHaveLength(2);
		expect(logs.rows.map((row) => row.track).sort()).toEqual(['productive', 'receptive']);
		expect(logs.rows.every((row) => row.grade === 'good')).toBe(true);
		expect(logs.rows.every((row) => row.fsrs_after !== null)).toBe(true);
		const item = await pool.query<{ mastery_state: string; productive_fsrs: unknown; receptive_fsrs: unknown }>(
			`select mastery_state, productive_fsrs, receptive_fsrs from learner.learner_items where id=$1`,
			[itemId]
		);
		expect(item.rows[0]?.mastery_state).toBe('produced_cued');
		expect(item.rows[0]?.productive_fsrs).not.toBeNull();
		expect(item.rows[0]?.receptive_fsrs).not.toBeNull();
		// Idempotencia del turno ya completado: no hay turno al que responder.
		expect(await getErrorTurn(learner.id, id)).not.toBeNull();
	});

	it('QA 48 · Edit→Save→Add: confirmar con edición guarda corrección/patrón/tipo editados', async () => {
		const learner = await makeLearner('edit');
		const proposals = await proposeUoeErrors(learner.id, {
			attemptId: `att-edit-${randomUUID()}`,
			part: 2,
			items: failedItems('edit')
		});
		const target = proposals[0]!;
		const confirmed = await confirmErrorReview(learner.id, target.id, {
			type: 'collocation',
			correction: 'edited correction QA',
			pattern: 'edited pattern QA'
		});
		expect(confirmed.ok).toBe(true);
		if (!confirmed.ok) return;
		const saved = await pool.query<{
			type: string;
			correction: string;
			pattern: string;
			status: string;
			review_item_id: string | null;
			dedupe_key: string;
		}>(
			`select type, correction, pattern, status, review_item_id, dedupe_key
			   from learner.error_reviews where id=$1`,
			[target.id]
		);
		expect(saved.rows[0]).toMatchObject({
			type: 'collocation',
			correction: 'edited correction QA',
			pattern: 'edited pattern QA',
			status: 'confirmed',
			review_item_id: confirmed.itemId
		});
		// El ítem privado se crea con la revisión ya editada; no queda el original.
		expect(saved.rows[0]?.dedupe_key).not.toBe(target.dedupeKey);
		const item = await pool.query<{ id: string }>(
			`select id from learner.learner_items where id=$1 and learner_id=$2`,
			[confirmed.itemId, learner.id]
		);
		expect(item.rows).toHaveLength(1);
	});

	it('propuestas UoE propuestas sobreviven a recarga (listErrorReviews del load)', async () => {
		const learner = await makeLearner('reload');
		const proposals = await proposeUoeErrors(learner.id, {
			attemptId: `att-reload-${randomUUID()}`,
			part: 2,
			items: failedItems('reload')
		});
		expect(proposals.length).toBeGreaterThanOrEqual(1);
		const { listErrorReviews } = await import('$lib/server/error-review');
		// Lo que devuelve el load de /app/practice/uoe/[part] tras recargar.
		const reloaded = await listErrorReviews(learner.id, {
			source: 'uoe_practice',
			statuses: ['proposed']
		});
		expect(reloaded.map((row) => row.id).sort()).toEqual(proposals.map((row) => row.id).sort());
		expect(reloaded.every((row) => row.status === 'proposed')).toBe(true);
		// Confirmar una la saca de proposed; recargar no la resucita.
		const confirmed = await confirmErrorReview(learner.id, proposals[0]!.id, {});
		expect(confirmed.ok).toBe(true);
		const after = await listErrorReviews(learner.id, {
			source: 'uoe_practice',
			statuses: ['proposed']
		});
		expect(after.some((row) => row.id === proposals[0]!.id)).toBe(false);
		expect(after).toHaveLength(proposals.length - 1);
	});

	it('H-608: export error_reviews + items/attempts/reviewLogs; erase sin dejar huérfanos', async () => {
		const learner = await makeLearner('privacy');
		const { id, itemId, correction } = await confirmedError(learner.id, 'p');
		await answerErrorReview(learner.id, id, { mode: 'first', now: new Date() });
		await answerErrorReview(learner.id, id, { mode: 'choice', choice: 'correction', now: new Date() });
		await answerErrorReview(learner.id, id, { mode: 'fix', answer: correction, now: new Date() });
		const { exportLearnerPrivacy, eraseLearnerPrivacy } = await import(
			'../../../src/lib/server/modules/learner/infrastructure/privacy'
		);
		const exported = await exportLearnerPrivacy(pool, learner.id);
		// Se exportan también las propuestas (proposed + confirmed) del aprendiz.
		expect(exported.errorReviews).toHaveLength(3);
		const reviewRows = exported.errorReviews as Array<{ id: string; review_item_id: string | null }>;
		expect(reviewRows.some((row) => row.id === id && row.review_item_id === itemId)).toBe(true);
		expect(exported.learnerItems?.length ?? 0).toBeGreaterThanOrEqual(1);
		expect(exported.attempts).toHaveLength(3);
		expect(exported.reviewLogs).toHaveLength(2);
		const serialized = JSON.stringify(exported.errorReviews?.[0] ?? {});
		expect(serialized).not.toContain('audio');
		const erased = await eraseLearnerPrivacy(pool, learner.id);
		expect(erased.error_reviews).toBe(3);
		expect(erased.attempts).toBe(3);
		expect(erased.review_logs).toBe(2);
		const remaining = await pool.query<{ n: number }>(
			`select count(*)::int as n from learner.error_reviews where learner_id=$1`,
			[learner.id]
		);
		expect(remaining.rows[0]?.n).toBe(0);
		const items = await pool.query<{ n: number }>(
			`select count(*)::int as n from learner.learner_items where learner_id=$1`,
			[learner.id]
		);
		expect(items.rows[0]?.n).toBe(0);

		// Reset #190: crea otro error confirmado y comprueba que también se borra.
		const second = await confirmedError(learner.id, 'r');
		expect(second.id).toBeTruthy();
		const { getLearner } = await import('../../../src/lib/server/learner');
		await getLearner().deleteLearnerData(learner.id);
		const afterReset = await pool.query<{ n: number }>(
			`select count(*)::int as n from learner.error_reviews where learner_id=$1`,
			[learner.id]
		);
		expect(afterReset.rows[0]?.n).toBe(0);
	});
});
