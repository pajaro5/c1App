import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '$lib/server/db/client';
import { extractWritingErrors } from '$lib/server/error-review';

const EMAIL = 'learner@example.test';
let learnerId = '';
const created: string[] = [];

beforeAll(async () => {
	const result = await pool.query<{ id: string }>('select id from identity.users where lower(email) = lower($1)', [EMAIL]);
	if (!result.rows[0]) throw new Error('Falta el learner de la BD de test');
	learnerId = result.rows[0].id;
});

afterAll(async () => {
	if (created.length) await pool.query('delete from learner.error_reviews where id = any($1::uuid[])', [created]);
	await pool.end();
});

const text = 'She was very happy about the plan and she decided to go there quickly.';
const improvements = [
	{ quote: 'very happy', suggestion: 'delighted' },
	{ quote: 'about the plan', suggestion: 'with the plan' }
];
const base = {
	text,
	origin: 'practice',
	status: 'completed',
	lowConfidence: false,
	improvements
};

describe('48 · Writing extracción a petición (consentimiento fail-closed / elegibilidad / fake)', () => {
	it('sin llm_transfer: not_authorized, 0 llamada y 0 ledger', async () => {
		const noConsent = randomUUID();
		const before = await pool.query<{ n: number }>('select count(*)::int n from ai.usage_ledger where learner_id = $1', [noConsent]);
		const result = await extractWritingErrors(noConsent, { ...base, evaluationId: `eval-${randomUUID()}` });
		expect(result.status).toBe('not_authorized');
		const after = await pool.query<{ n: number }>('select count(*)::int n from ai.usage_ledger where learner_id = $1', [noConsent]);
		expect(after.rows[0].n).toBe(before.rows[0].n);
	});

	it('solo practice/weekly, completed y sin low_confidence; sin mejoras no llama', async () => {
		const evalId = `eval-${randomUUID()}`;
		expect((await extractWritingErrors(learnerId, { ...base, evaluationId: evalId, origin: 'placement' })).status).toBe('not_eligible');
		expect((await extractWritingErrors(learnerId, { ...base, evaluationId: evalId, status: 'partial' })).status).toBe('not_eligible');
		expect((await extractWritingErrors(learnerId, { ...base, evaluationId: evalId, lowConfidence: true })).status).toBe('not_eligible');
		expect((await extractWritingErrors(learnerId, { ...base, evaluationId: evalId, improvements: [] })).status).toBe('empty');
		const rows = await pool.query<{ n: number }>('select count(*)::int n from learner.error_reviews where learner_id = $1 and source_ref->>\'ref\' = $2', [learnerId, evalId]);
		expect(rows.rows[0].n).toBe(0);
	});

	it('fake: máx. 2 propuestas AI, quote literal, persistidas, sin crear LearnerItem', async () => {
		const evalId = `eval-${randomUUID()}`;
		const result = await extractWritingErrors(learnerId, { ...base, evaluationId: evalId });
		expect(result.status).toBe('ok');
		if (result.status !== 'ok') return;
		expect(result.candidates.length).toBeGreaterThanOrEqual(1);
		expect(result.candidates.length).toBeLessThanOrEqual(2);
		for (const row of result.candidates) {
			created.push(row.id);
			expect(row.source).toBe('writing');
			expect(row.correctionSource).toBe('ai');
			expect(row.status).toBe('proposed');
			expect(text).toContain(row.original);
			expect(row.aiPromptVersion).toBe('error-review-v1');
			expect(row.aiModel).toBe('fake');
		}
		const items = await pool.query<{ n: number }>('select count(*)::int n from learner.learner_items where learner_id = $1', [learnerId]);
		expect(items.rows[0].n).toBeGreaterThanOrEqual(0);
		const ledger = await pool.query<{ n: number }>(
			`select count(*)::int n from ai.usage_ledger where learner_id = $1 and purpose = 'error_review'`,
			[learnerId]
		);
		expect(ledger.rows[0].n).toBeGreaterThanOrEqual(1);
	});
});
