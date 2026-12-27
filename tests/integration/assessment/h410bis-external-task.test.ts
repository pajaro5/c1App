/**
 * H-410 bis (#235) · manifest con consigna/género reales y renderPrompt
 * externo: taskText en el prompt, género real, anclas essay fallback,
 * legacy/skip y currentPassing. c1_test + evaluador fake espía; sin LLM real,
 * sin textos Cambridge y sin tocar runs reales de c1.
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
import type { WritingEvaluationInput } from '../../../src/lib/server/ports/ai';
import { makeContentGateway, makePack } from '../ai/fixtures';
import { getContent } from '../../../src/lib/server/content';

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

async function manifestDir(samples: Array<Record<string, unknown>>): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'h410bis-manifest-'));
	dirs.push(dir);
	await writeFile(
		join(dir, 'manifest.json'),
		JSON.stringify({ rubricVersion: 'writing-v2', model: 'fake', samples })
	);
	return dir;
}

function makeService() {
	const config = loadAiConfig({ AI_MODE: 'fake' });
	const content = makeContentGateway(makePack());
	const fake = createFakeWritingEvaluator({ config, content });
	const calls: WritingEvaluationInput[] = [];
	const evaluator = {
		async evaluateWriting(input: WritingEvaluationInput) {
			calls.push(input);
			return fake.evaluateWriting(input);
		}
	};
	const service = createCalibrationService({
		repository,
		content,
		evaluator,
		model: 'fake',
		clock: { now: () => NOW }
	});
	return { service, calls };
}

const bandList = [4, 4, 4, 4];

describe('H-410 bis · manifest (taskText/género real, legacy/skip)', () => {
	it('taskText + género real van al evaluador (purpose external_reference); report/review/proposal no se fuerzan a essay', async () => {
		const dir = await manifestDir([
			{
				ref: 'synthetic-report',
				genre: 'report',
				taskText: 'Write a report for your manager about a training course.',
				taskRef: 'meta-only',
				text: 'A synthetic report text for tests.',
				bands: bandList
			},
			{
				ref: 'synthetic-review',
				genre: 'review',
				taskText: 'Write a review of a film you have seen recently.',
				text: 'A synthetic review text for tests.',
				bands: bandList
			},
			{
				ref: 'synthetic-email',
				genre: 'email/letter',
				taskText: 'Write an email to a colleague about a meeting.',
				text: 'A synthetic email text for tests.',
				bands: bandList
			}
		]);
		const { service, calls } = makeService();
		const result = await service.runCalibration({ externalDir: dir });
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		// `runCalibration` evalúa también los anclas internos; aquí solo externos.
		const externalCalls = calls.filter((input) => input.purpose === 'external_reference');
		expect(externalCalls).toHaveLength(3);
		expect(externalCalls[0]).toMatchObject({
			genre: 'report',
			taskRef: 'meta-only',
			taskText: 'Write a report for your manager about a training course.',
			purpose: 'external_reference'
		});
		expect(externalCalls[1]).toMatchObject({
			genre: 'review',
			taskRef: 'external',
			taskText: 'Write a review of a film you have seen recently.',
			purpose: 'external_reference'
		});
		expect(externalCalls[2]).toMatchObject({
			genre: 'email_letter',
			taskRef: 'external',
			taskText: 'Write an email to a colleague about a meeting.',
			purpose: 'external_reference'
		});
		expect(result.run.externalReference).toMatchObject({
			current: true,
			currentPassing: true,
			skipped: 0,
			anchorGenre: 'essay'
		});
		expect(result.run.externalReference.note).toContain('essay prompt anchors fallback');
		// Sin textos/consignas en el run persistido.
		const stored = JSON.stringify(result.run);
		expect(stored).not.toContain('A synthetic report text');
		expect(stored).not.toContain('Write a report for your manager');
	});

	it('sin taskText: essay/email_letter con taskRef explícito → legacy; report/review/sin taskRef → skip (0 llamada); skipped>0 → currentPassing=false', async () => {
		const dir = await manifestDir([
			{
				ref: 'legacy-essay',
				genre: 'essay',
				taskRef: 'AT-E2',
				text: 'A synthetic legacy essay text.',
				bands: bandList
			},
			{
				ref: 'no-task-review',
				genre: 'review',
				taskRef: 'AT-E2',
				text: 'A synthetic review without task text.',
				bands: bandList
			},
			{
				ref: 'no-task-ref',
				genre: 'essay',
				text: 'A synthetic sample without taskRef.',
				bands: bandList
			},
			{
				ref: 'no-task-email',
				genre: 'email_letter',
				taskText: '   ',
				text: 'A synthetic email with blank taskText.',
				bands: bandList
			}
		]);
		const { service, calls } = makeService();
		const result = await service.runCalibration({ externalDir: dir });
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		const externalCalls = calls.filter((input) => input.purpose === 'external_reference');
		expect(externalCalls).toHaveLength(1);
		expect(externalCalls[0]).toMatchObject({ genre: 'essay', taskRef: 'AT-E2', purpose: 'external_reference' });
		expect(externalCalls[0]!.taskText).toBeUndefined();
		expect(result.run.externalReference).toMatchObject({
			current: true,
			currentPassing: false,
			skipped: 3,
			legacyTaskRef: ['AT-E2']
		});
		expect(result.run.externalReference.anchorGenre ?? null).toBeNull();
		expect(result.run.externalReference.note).toContain('skipped 3 without taskText');
		expect(result.run.externalReference.note).not.toContain('no-task-review');
	});

	it('sin ninguna muestra evaluable → external_invalid; genre ausente/desconocido o taskText >2000 → external_invalid sin llamada', async () => {
		const scenarios: Array<{ samples: Array<Record<string, unknown>>; why: string }> = [
			{
				why: 'solo review sin consigna',
				samples: [{ ref: 'r', genre: 'review', text: 'x', bands: bandList }]
			},
			{
				why: 'genre ausente',
				samples: [{ ref: 'r', genre: '', taskText: 'task', text: 'x', bands: bandList }]
			},
			{
				why: 'genre long_turn',
				samples: [{ ref: 'r', genre: 'long_turn', taskText: 'task', text: 'x', bands: bandList }]
			},
			{
				why: 'taskText > 2000',
				samples: [{ ref: 'r', genre: 'essay', taskText: 'x'.repeat(2001), text: 'x', bands: bandList }]
			}
		];
		for (const scenario of scenarios) {
			const dir = await manifestDir(scenario.samples);
			const { service, calls } = makeService();
			await expect(service.runCalibration({ externalDir: dir }), scenario.why).rejects.toMatchObject({
				code: 'external_invalid'
			});
			expect(
				calls.filter((input) => input.purpose === 'external_reference'),
				scenario.why
			).toHaveLength(0);
		}
	});

	it('fail-fast: externalDir inválido no evalúa las 24 anclas internas (0 LLM/0 ledger/0 run/0 escrituras)', async () => {
		const runCount = async (): Promise<number> =>
			(await pool.query<{ n: number }>('select count(*)::int n from assessment.calibration_runs')).rows[0]!.n;
		const ledgerCount = async (): Promise<number> =>
			(await pool.query<{ n: number }>('select count(*)::int n from ai.usage_ledger')).rows[0]!.n;
		const scenarios: Array<{ name: string; samples: Array<Record<string, unknown>> }> = [
			{
				name: 'genre desconocido',
				samples: [{ ref: 'a', genre: 'memo', taskText: 'Task', text: 'x', bands: bandList }]
			},
			{
				name: 'taskText >2000',
				samples: [{ ref: 'a', genre: 'essay', taskText: 'x'.repeat(2001), text: 'x', bands: bandList }]
			},
			{
				name: 'bands inválidas',
				samples: [{ ref: 'a', genre: 'essay', taskText: 'Task', text: 'x', bands: [4, 4] }]
			},
			{
				name: 'todas skip',
				samples: [{ ref: 'a', genre: 'report', text: 'x', bands: bandList }]
			}
		];
		for (const scenario of scenarios) {
			const dir = await manifestDir(scenario.samples);
			const { service, calls } = makeService();
			await expect(service.runCalibration({ externalDir: dir, force: true }), scenario.name).rejects.toMatchObject({
				code: 'external_invalid'
			});
			expect(calls, `${scenario.name}: 0 llamadas (ni internas ni externas)`).toHaveLength(0);
			expect(await runCount(), `${scenario.name}: 0 runs`).toBe(0);
			expect(await ledgerCount(), `${scenario.name}: 0 ledger`).toBe(0);
		}
		// report.json inválido (bandas/combo) → también fail-fast, 0 llamadas.
		const badReport = await mkdtemp(join(tmpdir(), 'h410bis-bad-report-'));
		dirs.push(badReport);
		await writeFile(
			join(badReport, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v1',
				model: 'fake',
				samples: [{ ref: 's1', predicted: [4, 4, 4, 4], reference: [4, 4, 4, 4] }]
			})
		);
		const { service, calls } = makeService();
		await expect(service.runCalibration({ externalDir: badReport, force: true })).rejects.toMatchObject({
			code: 'external_invalid'
		});
		expect(calls).toHaveLength(0);
		expect(await runCount()).toBe(0);
		expect(await ledgerCount()).toBe(0);
	});

	it('válido con skipped>0: 24 internas + solo evaluables; report.json válido: 24 internas y 0 externas', async () => {
		const skippedDir = await manifestDir([
			{ ref: 'a', genre: 'report', text: 'synthetic report', bands: bandList },
			{ ref: 'b', genre: 'essay', taskRef: 'AT-E2', text: 'synthetic legacy', bands: bandList },
			{ ref: 'c', genre: 'review', taskText: 'Write a review.', text: 'synthetic review', bands: bandList }
		]);
		const first = makeService();
		const result = await first.service.runCalibration({ externalDir: skippedDir, force: true });
		expect(result.status).toBe('ran');
		if (result.status === 'ran') {
			expect(result.run.externalReference).toMatchObject({ skipped: 1, currentPassing: false });
		}
		const internal = first.calls.filter((input) => input.purpose === 'calibration');
		const external = first.calls.filter((input) => input.purpose === 'external_reference');
		// El pack de fixtures tiene 4 anclas internas (el pack real de content: 24);
		// lo importante es que se evalúen TODAS las internas antes de las externas.
		expect(internal).toHaveLength(makePack().writing.calibrationAnchors.length);
		expect(external).toHaveLength(2);
		expect(external.map((input) => input.genre).sort()).toEqual(['essay', 'review']);

		const reportDir = await mkdtemp(join(tmpdir(), 'h410bis-ok-report-'));
		dirs.push(reportDir);
		await writeFile(
			join(reportDir, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [{ ref: 's1', predicted: [4, 4, 4, 4], reference: [4, 4, 4, 4] }]
			})
		);
		const second = makeService();
		await second.service.runCalibration({ externalDir: reportDir, force: true });
		expect(second.calls.filter((input) => input.purpose === 'calibration')).toHaveLength(
			makePack().writing.calibrationAnchors.length
		);
		expect(second.calls.filter((input) => input.purpose === 'external_reference')).toHaveLength(0);
	});

	it('report.json sigue funcionando sin cambios (sin taskText/género)', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'h410bis-report-'));
		dirs.push(dir);
		await writeFile(
			join(dir, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [{ ref: 's1', predicted: [4, 4, 4, 4], reference: [4, 4, 4, 4] }]
			})
		);
		const { service, calls } = makeService();
		const result = await service.runCalibration({ externalDir: dir });
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		expect(calls.filter((input) => input.purpose === 'external_reference')).toHaveLength(0);
		expect(result.run.externalReference).toMatchObject({
			current: true,
			currentPassing: true,
			skipped: 0
		});
	});
});

describe('H-410 bis · renderPrompt externo (content real)', () => {
	it('external_reference usa taskText y género real; nunca AT-E2; report/review → anclas essay', async () => {
		const pack = await getContent().evaluation.calibrationPack();
		const atE2Task = pack.writing.taskTexts['AT-E2'] ?? '';
		const pw1Task = pack.writing.taskTexts['PW-1'] ?? '';
		expect(atE2Task.length).toBeGreaterThan(0);
		const taskText = 'Write a report for your manager about a training course.';
		const report = await getContent().evaluation.renderPrompt({
			kind: 'writing',
			genre: 'report',
			taskGenre: 'report',
			taskText,
			taskRef: 'external',
			purpose: 'external_reference',
			learnerText: 'This is a synthetic learner report for the test.'
		});
		expect(report).not.toBeNull();
		expect(report).toMatchObject({
			genre: 'essay',
			anchorGenre: 'essay',
			taskGenre: 'report',
			taskRef: 'external'
		});
		expect(report!.prompt).toContain(taskText);
		expect(report!.prompt).toContain('Genre: report');
		expect(report!.prompt).not.toContain(atE2Task);
		if (pw1Task.length > 0) expect(report!.prompt).not.toContain(pw1Task);
		// Anclas essay: el prompt lleva los anclas de essay (4 bloques).
		expect(report!.prompt).toContain('Anchor');

		const email = await getContent().evaluation.renderPrompt({
			kind: 'writing',
			genre: 'email_letter',
			taskGenre: 'email_letter',
			taskText: 'Write an email to a colleague about a meeting.',
			taskRef: 'external',
			purpose: 'external_reference',
			learnerText: 'Dear colleague, this is a synthetic email.'
		});
		expect(email).toMatchObject({ genre: 'email_letter', anchorGenre: 'email_letter', taskGenre: 'email_letter' });
		expect(email!.prompt).toContain('Genre: email_letter');
		expect(email!.prompt).not.toContain(atE2Task);
	});

	it('interno/placement sin purpose external: taskText se ignora y el prompt sigue siendo el de content (AT-E2/PW-1 intactos)', async () => {
		const pack = await getContent().evaluation.calibrationPack();
		const atE2Task = pack.writing.taskTexts['AT-E2'] ?? '';
		const externalTask = 'Write a report for your manager about a training course.';
		const internal = await getContent().evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'AT-E2',
			learnerText: 'A synthetic internal essay for the renderer test.',
			// Aunque se cuele taskText sin purpose external, el render interno manda.
			taskText: externalTask
		});
		expect(internal).not.toBeNull();
		expect(internal).toMatchObject({ genre: 'essay', anchorGenre: 'essay', taskGenre: 'essay' });
		expect(internal!.prompt).toContain(atE2Task);
		expect(internal!.prompt).not.toContain(externalTask);

		const placement = await getContent().evaluation.renderPrompt({
			kind: 'writing',
			genre: 'essay',
			taskRef: 'PW-1',
			learnerText: 'A synthetic placement essay for the renderer test.'
		});
		expect(placement).toMatchObject({ genre: 'essay', anchorGenre: 'essay', taskGenre: 'essay' });
		expect(placement!.prompt).toContain(pack.writing.taskTexts['PW-1'] ?? '');
	});
});
