/**
 * H-410 · Ledger real (`ai.usage_ledger`) y presupuesto por aprendiz.
 * BD c1_test; limpieza de las tablas H-410 en beforeAll/afterAll.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { acquireTestLock, closeAll, pool } from '../learner/helpers';
import * as aiSchema from '../../../src/lib/server/modules/ai/infrastructure/schema';
import { createUsageRepository } from '../../../src/lib/server/modules/ai/infrastructure/usage-repository';
import { computeBudgetState, monthRangeUtc } from '../../../src/lib/server/modules/ai/domain/eval';

const db = drizzle(pool, { schema: aiSchema });
const repo = createUsageRepository(db);
const LEARNER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LEARNER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-03-15T12:00:00.000Z');

beforeAll(async () => {
	await acquireTestLock();
	await pool.query('TRUNCATE TABLE ai.usage_ledger, assessment.calibration_runs');
});
afterAll(async () => {
	await pool.query('TRUNCATE TABLE ai.usage_ledger, assessment.calibration_runs');
	await closeAll();
});
beforeEach(async () => {
	await pool.query('TRUNCATE TABLE ai.usage_ledger');
});

async function record(overrides: Partial<Parameters<typeof repo.record>[0]> = {}) {
	await repo.record({
		learnerId: LEARNER_A,
		purpose: 'writing_eval',
		provider: 'deepseek',
		model: 'deepseek-flash',
		promptVersion: 'writing-eval@v1+aaaa1111',
		rubricVersion: 'writing-v2',
		promptTokens: 1000,
		completionTokens: 500,
		totalTokens: 1500,
		costUsd: 0.00045,
		latencyMs: 800,
		attempts: 1,
		status: 'ok',
		errorCode: null,
		at: NOW,
		...overrides
	});
}

describe('H-410 · ai.usage_ledger (BD real)', () => {
	it('registra filas append-only (ok y error) con tokens/coste/versiones; nunca texto', async () => {
		await record();
		await record({ status: 'error', errorCode: 'http', promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0, learnerId: LEARNER_B });
		await record({ purpose: 'chunk', learnerId: null, model: 'fake', provider: 'fake', costUsd: 0 });
		expect(await repo.count()).toBe(3);
		const rows = await pool.query<{
			learner_id: string | null;
			purpose: string;
			provider: string;
			model: string;
			prompt_version: string | null;
			rubric_version: string | null;
			prompt_tokens: number;
			completion_tokens: number;
			total_tokens: number;
			cost_usd: string;
			status: string;
			error_code: string | null;
			attempts: number;
		}>('select * from ai.usage_ledger order by at, status');
		expect(rows.rows).toHaveLength(3);
		const ok = rows.rows.find((row) => row.status === 'ok' && row.purpose === 'writing_eval')!;
		expect(ok).toMatchObject({
			learner_id: LEARNER_A,
			provider: 'deepseek',
			model: 'deepseek-flash',
			prompt_version: 'writing-eval@v1+aaaa1111',
			rubric_version: 'writing-v2',
			prompt_tokens: 1000,
			completion_tokens: 500,
			total_tokens: 1500,
			attempts: 1
		});
		expect(Number(ok.cost_usd)).toBeCloseTo(0.00045, 6);
		const error = rows.rows.find((row) => row.status === 'error')!;
		expect(error).toMatchObject({ learner_id: LEARNER_B, error_code: 'http', cost_usd: '0.000000' });
		// No hay columnas de texto/prompt/respuesta en el ledger.
		const columns = Object.keys(rows.rows[0]!);
		for (const forbidden of ['text', 'prompt', 'response', 'content', 'email', 'body', 'key']) {
			expect(columns, forbidden).not.toContain(forbidden);
		}
	});
	it('suma coste por aprendiz/mes (rango UTC) y calcula el presupuesto 80 %/100 % sin bloquear', async () => {
		const { start, end, month } = monthRangeUtc(NOW);
		expect(month).toBe('2026-03');
		await record({ costUsd: 0.6 });
		await record({ costUsd: 0.25 });
		await record({ learnerId: LEARNER_B, costUsd: 0.5 });
		// Fuera de mes: no cuenta en marzo.
		await record({ costUsd: 0.9, at: new Date('2026-02-28T23:59:59.000Z') });
		await record({ costUsd: 0.9, at: new Date('2026-04-01T00:00:00.000Z') });
		expect(await repo.sumCostForLearner(LEARNER_A, start, end)).toBeCloseTo(0.85, 6);
		expect(await repo.sumCostForLearner(LEARNER_B, start, end)).toBeCloseTo(0.5, 6);

		const at85 = computeBudgetState({ spentUsd: 0.85, budgetUsd: 1, at: NOW });
		expect(at85).toMatchObject({ month: '2026-03', warning80: true, exceeded: false, evaluationBlocked: false });

		const monthly = await repo.monthlyCostsByLearner(start, end);
		expect(monthly).toHaveLength(2);
		expect(monthly.find((row) => row.learnerId === LEARNER_A)?.costUsd).toBeCloseTo(0.85, 6);
		const warnings = monthly.map((row) => computeBudgetState({ spentUsd: row.costUsd, budgetUsd: 1, at: NOW }));
		expect(warnings.filter((state) => state.warning80)).toHaveLength(1);
		expect(warnings.filter((state) => state.exceeded)).toHaveLength(0);

		await record({ costUsd: 0.2 });
		const over = computeBudgetState({
			spentUsd: await repo.sumCostForLearner(LEARNER_A, start, end),
			budgetUsd: 1,
			at: NOW
		});
		expect(over).toMatchObject({ warning80: true, exceeded: true, evaluationBlocked: false });
	});
});
