/**
 * H-410 · `assessment.calibration_runs` real (BD c1_test): repo + servicio de
 * calibración con evaluador fake/content de fixtures, referencia externa local
 * y puerta admin; sin textos de anclas ni PII en las filas.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { acquireTestLock, closeAll, pool } from '../learner/helpers';
import * as assessmentSchema from '../../../src/lib/server/modules/assessment/infrastructure/schema';
import { createCalibrationRepository } from '../../../src/lib/server/modules/assessment/infrastructure/calibration-repository';
import { createCalibrationService } from '../../../src/lib/server/modules/assessment/application/calibration';
import { loadAiConfig } from '../../../src/lib/server/modules/ai/domain/config';
import { createFakeWritingEvaluator } from '../../../src/lib/server/modules/ai/application/evaluator';
import { makeContentGateway, makePack, WRITING } from '../ai/fixtures';

const db = drizzle(pool, { schema: assessmentSchema });
const repository = createCalibrationRepository(db);
const NOW = new Date('2026-03-02T15:00:00.000Z');
const dirs: string[] = [];

beforeAll(async () => {
	await acquireTestLock();
	await pool.query('TRUNCATE TABLE assessment.calibration_runs, ai.usage_ledger');
});
afterAll(async () => {
	await pool.query('TRUNCATE TABLE assessment.calibration_runs, ai.usage_ledger');
	await closeAll();
});
beforeEach(async () => {
	await pool.query('TRUNCATE TABLE assessment.calibration_runs, ai.usage_ledger');
});
afterEach(async () => {
	while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function externalDir(samples: Array<{ predicted: number[]; reference: number[] }>): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'h410-db-ext-'));
	dirs.push(dir);
	await writeFile(
		join(dir, 'report.json'),
		JSON.stringify({ rubricVersion: 'writing-v2', model: 'fake', samples: samples.map((sample, index) => ({ ref: `s${index + 1}`, ...sample })) })
	);
	return dir;
}

async function runCount(): Promise<number> {
	const result = await pool.query<{ n: number }>(
		'select count(*)::int as n from assessment.calibration_runs'
	);
	return result.rows[0]?.n ?? 0;
}

function makeService(now = NOW) {
	const config = loadAiConfig({ AI_MODE: 'fake' });
	const content = makeContentGateway(makePack());
	const evaluator = createFakeWritingEvaluator({ config, content });
	return {
		service: createCalibrationService({
			repository,
			content,
			evaluator,
			model: 'fake',
			clock: { now: () => now }
		}),
		content
	};
}

describe('H-410 · assessment.calibration_runs (BD real)', () => {
	it('run → fila con combo/métricas/passed/autoTrigger/external; pending; sin textos de anclas; decide persiste y auditable en fila', async () => {
		const dir = await externalDir([
			{ predicted: [4, 4, 4, 4], reference: [4, 4, 4, 4] },
			{ predicted: [3, 3, 3, 3], reference: [3, 3, 3, 3] }
		]);
		const { service, content } = makeService();
		const result = await service.runCalibration({ externalDir: dir });
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		expect(result.run.passed).toBe(true);
		expect(result.run.externalReference.currentPassing).toBe(true);

		const rows = await pool.query<{
			id: string;
			prompt_version: string;
			rubric_version: string;
			anchor_set_version: string;
			model: string;
			metrics: { total: { within1Pct: number; meanBias: number }; criteria: Array<{ code: string; within1Pct: number }> };
			passed: boolean;
			decision: string;
			auto_trigger: { reason: string };
			external_reference: { present: boolean; currentPassing: boolean; summary?: { total?: { n: number } } };
			decided_at: Date | null;
			decision_reason: string | null;
		}>('select * from assessment.calibration_runs');
		expect(rows.rows).toHaveLength(1);
		const row = rows.rows[0]!;
		expect(row).toMatchObject({
			prompt_version: 'writing-eval@v1+aaaa1111',
			rubric_version: 'writing-v2',
			anchor_set_version: 'anchors-writing-v1',
			model: 'fake',
			passed: true,
			decision: 'pending',
			decided_at: null,
			decision_reason: null,
			auto_trigger: { reason: 'manual' }
		});
		expect(row.metrics.total).toMatchObject({ within1Pct: 100, meanBias: 0 });
		expect(row.metrics.criteria.map((c) => c.code)).toEqual([...WRITING]);
		expect(row.external_reference).toMatchObject({ present: true, currentPassing: true });
		// La fila no guarda textos de anclas/muestras.
		const raw = JSON.stringify(rows.rows[0]);
		expect(raw).not.toContain('Synthetic anchor text');
		expect(raw).not.toContain('Synthetic external');
		expect(content.loadCalls).toBeGreaterThan(0);

		const admin = await service.getAdminCalibration();
		expect(admin).toMatchObject({ state: 'pending', current: true, lowConfidence: true });
		const approved = await service.decideCalibration({
			decision: 'approved',
			now: new Date(NOW.getTime() + 60_000),
			decidedBy: 'admin'
		});
		expect(approved).toMatchObject({ state: 'approved', lowConfidence: false });
		const after = await pool.query<{ decision: string; decided_by: string; decided_at: Date; decision_reason: string | null }>(
			'select decision, decided_by, decided_at, decision_reason from assessment.calibration_runs'
		);
		expect(after.rows[0]).toMatchObject({ decision: 'approved', decided_by: 'admin', decision_reason: null });
		expect(new Date(after.rows[0]!.decided_at).toISOString()).toBe(new Date(NOW.getTime() + 60_000).toISOString());
	});

	it('auto-disparo con BD: up-to-date no inserta; force inserta; mes +31 días; nuevo run reinicia decision', async () => {
		const h = makeService();
		expect((await h.service.runCalibration()).status).toBe('ran');
		expect((await h.service.runCalibration()).status).toBe('up_to_date');
		expect((await repository.latest())?.id).toBeTruthy();
		expect(await runCount()).toBe(1);

		const forced = await h.service.runCalibration({ force: true });
		expect(forced.status).toBe('ran');
		expect(await runCount()).toBe(2);
		await h.service.decideCalibration({ decision: 'rejected', reason: 'test reason' });
		expect((await h.service.getAdminCalibration()).state).toBe('rejected');

		const later = new Date(NOW.getTime() + 31 * 24 * 60 * 60 * 1000);
		const monthly = await makeService(later).service.runCalibration();
		expect(monthly.status).toBe('ran');
		if (monthly.status === 'ran') expect(monthly.run.autoTrigger?.reason).toBe('monthly');
		const admin = await h.service.getAdminCalibration();
		// El combo es el mismo (modelo fake), el run vigente es el mensual pending.
		expect(admin.state).toBe('pending');
		expect(await runCount()).toBe(3);
	});

	it('rechazo exige motivo y persiste el motivo en la fila; already_decided en BD; run no vigente → stale', async () => {
		const h = makeService();
		await h.service.runCalibration();
		await expect(h.service.decideCalibration({ decision: 'rejected' })).rejects.toMatchObject({ code: 'invalid_input' });
		await expect(h.service.decideCalibration({ decision: 'rejected', reason: '  ' })).rejects.toMatchObject({ code: 'invalid_input' });
		const rejected = await h.service.decideCalibration({ decision: 'rejected', reason: 'Content not strict enough' });
		expect(rejected).toMatchObject({ state: 'rejected', lowConfidence: true });
		const row = await pool.query<{ decision: string; decision_reason: string | null }>(
			'select decision, decision_reason from assessment.calibration_runs'
		);
		expect(row.rows[0]).toMatchObject({ decision: 'rejected', decision_reason: 'Content not strict enough' });
		await expect(h.service.decideCalibration({ decision: 'approved' })).rejects.toMatchObject({ code: 'already_decided' });

		// Combo distinto (otro modelo) sobre el mismo run: stale, state pending/current false.
		const other = createCalibrationService({
			repository,
			content: makeContentGateway(makePack()),
			evaluator: createFakeWritingEvaluator({ config: loadAiConfig({ AI_MODE: 'fake' }), content: makeContentGateway(makePack()) }),
			model: 'deepseek-flash',
			clock: { now: () => NOW }
		});
		const admin = await other.getAdminCalibration();
		expect(admin).toMatchObject({ state: 'pending', current: false, lowConfidence: true, decision: null });
		await expect(other.decideCalibration({ decision: 'approved' })).rejects.toMatchObject({ code: 'stale' });
	});
});
