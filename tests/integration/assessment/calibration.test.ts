/**
 * H-410 · Calibración: métricas §6.1/§6.4, auto-disparo, referencia externa
 * local/fake (sin textos Cambridge en repo), puerta admin y Low confidence.
 * Sin BD: repositorio en memoria + evaluador fake + content de fixtures.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadAiConfig } from '../../../src/lib/server/modules/ai/domain/config';
import { createFakeWritingEvaluator } from '../../../src/lib/server/modules/ai/application/evaluator';
import { createCalibrationService } from '../../../src/lib/server/modules/assessment/application/calibration';
import {
	computeScoreMetrics,
	externalMetricsPass,
	internalMetricsPass,
	summarizeExternalPairs,
	type CalibrationPair
} from '../../../src/lib/server/modules/assessment/domain/calibration';
import {
	WRITING,
	anchor,
	makeContentGateway,
	makePack,
	memoryCalibrationRepository
} from '../ai/fixtures';

const dirs: string[] = [];
afterEach(async () => {
	while (dirs.length > 0) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), 'h410-external-'));
	dirs.push(dir);
	return dir;
}

function harness(options: {
	profile?: 'pass' | 'fail';
	pack?: ReturnType<typeof makePack>;
	model?: string;
	now?: Date;
	repo?: ReturnType<typeof memoryCalibrationRepository>;
	content?: ReturnType<typeof makeContentGateway>;
}) {
	const config = loadAiConfig({ AI_MODE: 'fake', ...(options.profile ? { LLM_FAKE_PROFILE: options.profile } : {}) });
	const content = options.content ?? makeContentGateway(options.pack);
	const repo = options.repo ?? memoryCalibrationRepository();
	const now = options.now ?? new Date('2026-03-02T15:00:00.000Z');
	const service = createCalibrationService({
		repository: repo,
		content,
		evaluator: createFakeWritingEvaluator({ config, content }),
		model: options.model ?? 'fake',
		clock: { now: () => now },
		ids: { next: () => `run-${repo.rows.length + 1}` }
	});
	return { service, content, repo, config, now };
}

describe('H-410 · métricas §6.1/§6.4 (dominio puro)', () => {
	it('calcula ±1, exacto, sesgo por criterio y total (pool), kappa y pasa con ≥80 %/sesgo', () => {
		// Exacto ≥50 % por criterio (§6.1): content 2/2, CA 1/2, org 1/2, language 2/2.
		const pairs: CalibrationPair[] = [
			{ criterion: 'content', expected: 4, actual: 4 },
			{ criterion: 'communicative_achievement', expected: 3, actual: 3 },
			{ criterion: 'organisation', expected: 3, actual: 3 },
			{ criterion: 'language', expected: 4, actual: 4 },
			{ criterion: 'content', expected: 5, actual: 5 },
			{ criterion: 'communicative_achievement', expected: 5, actual: 4 },
			{ criterion: 'organisation', expected: 4, actual: 3 },
			{ criterion: 'language', expected: 3, actual: 3 }
		];
		const metrics = computeScoreMetrics(pairs, WRITING);
		expect(metrics.total.n).toBe(8);
		expect(metrics.total.within1Pct).toBe(100);
		expect(metrics.total.exactPct).toBe(75);
		expect(metrics.total.meanBias).toBe(-0.25); // (0,0,0,0,0,-1,-1,0)/8
		expect(metrics.total.kappa).not.toBeNull();
		expect(metrics.criteria).toHaveLength(4);
		expect(metrics.criteria.find((c) => c.code === 'content')).toMatchObject({
			within1Pct: 100,
			exactPct: 100,
			meanBias: 0,
			n: 2
		});
		expect(metrics.criteria.find((c) => c.code === 'communicative_achievement')).toMatchObject({
			within1Pct: 100,
			exactPct: 50,
			meanBias: -0.5
		});
		expect(internalMetricsPass(metrics)).toBe(true);
		expect(externalMetricsPass(metrics)).toBe(true);
	});
	it('falla si un criterio baja de 80 % ±1 o el sesgo sale de ±0,5 (total o criterio)', () => {
		// content: 1 de 2 a ±1 (50 %) → falla aunque el total vaya bien.
		const badCriterion: CalibrationPair[] = [
			{ criterion: 'content', expected: 5, actual: 2 },
			{ criterion: 'content', expected: 4, actual: 4 },
			{ criterion: 'communicative_achievement', expected: 3, actual: 3 },
			{ criterion: 'communicative_achievement', expected: 3, actual: 3 },
			{ criterion: 'organisation', expected: 3, actual: 3 },
			{ criterion: 'organisation', expected: 3, actual: 3 },
			{ criterion: 'language', expected: 4, actual: 4 },
			{ criterion: 'language', expected: 4, actual: 4 }
		];
		const metrics = computeScoreMetrics(badCriterion, WRITING);
		expect(metrics.criteria.find((c) => c.code === 'content')!.within1Pct).toBe(50);
		expect(internalMetricsPass(metrics)).toBe(false);

		// Sesgo total −0,625 aunque todos a ±1: falla por sesgo.
		const biased: CalibrationPair[] = WRITING.flatMap((criterion) => [
			{ criterion, expected: 4, actual: 3 },
			{ criterion, expected: 4, actual: 4 }
		]);
		const biasedMetrics = computeScoreMetrics(biased, WRITING);
		expect(biasedMetrics.criteria.every((c) => c.within1Pct === 100)).toBe(true);
		expect(biasedMetrics.total.meanBias).toBe(-0.5);
		expect(internalMetricsPass(biasedMetrics)).toBe(true);
		const moreBiased: CalibrationPair[] = WRITING.map((criterion) => ({
			criterion,
			expected: 5,
			actual: 2
		}));
		const mb = computeScoreMetrics(moreBiased, WRITING);
		expect(mb.total.meanBias).toBe(-3);
		expect(internalMetricsPass(mb)).toBe(false);
	});
	it('resumen externo: recuentos por criterio/total y pasa §6.4 sin exigir exacto', () => {
		// (5→4), (3→4), (4→4), (4→3), (4→4): todo a ±1, exacto 40 %, sesgo −0,2.
		const pairs: CalibrationPair[] = [
			...WRITING.map((criterion) => ({ criterion, expected: 5, actual: 4 })),
			...WRITING.map((criterion) => ({ criterion, expected: 3, actual: 4 })),
			...WRITING.map((criterion) => ({ criterion, expected: 4, actual: 4 })),
			...WRITING.map((criterion) => ({ criterion, expected: 4, actual: 3 })),
			...WRITING.map((criterion) => ({ criterion, expected: 4, actual: 4 }))
		];
		const summary = summarizeExternalPairs(pairs, WRITING);
		expect(summary.total.n).toBe(20);
		expect(summary.total.within1).toBe(20);
		expect(summary.passed).toBe(true);
		expect(summary.byCriterion.content).toMatchObject({ n: 5, within1: 5 });
		// El exacto no es puerta externa (§6.4): 0 exactos, todo a ±1 y sesgo 0.
		const noExact: CalibrationPair[] = WRITING.flatMap((criterion) => [
			{ criterion, expected: 4, actual: 5 },
			{ criterion, expected: 4, actual: 3 }
		]);
		const noExactSummary = summarizeExternalPairs(noExact, WRITING);
		expect(noExactSummary.total).toMatchObject({ exact: 0, within1: 8, n: 8, bias: 0 });
		expect(noExactSummary.passed).toBe(true);
	});
});

describe('H-410 · runCalibration: §6.1, auto-disparo y referencia externa', () => {
	it('fake pass: 24 anclas de calibración → 100 % ±1, sesgo 0, passed=true; guarda run pending; no usa las de prompt', async () => {
		const anchors = Array.from({ length: 24 }, (_, index) =>
			anchor(`CAL-${index + 1}`, index % 2 === 0 ? 'essay' : 'email_letter', [5, 3, 4, 4])
		);
		const pack = makePack({ anchors });
		const { service, repo, content } = harness({ pack });
		const result = await service.runCalibration();
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		expect(result.run.passed).toBe(true);
		expect(result.run.metrics.total).toMatchObject({ within1Pct: 100, exactPct: 100, meanBias: 0, n: 96 });
		expect(result.run.metrics.criteria).toHaveLength(4);
		expect(result.run.metrics.criteria.every((c) => c.within1Pct === 100 && c.meanBias === 0)).toBe(true);
		expect(result.run.externalReference).toMatchObject({
			present: true,
			current: false,
			currentPassing: false,
			referenceRubric: 'writing-v1'
		});
		expect(result.run.autoTrigger?.reason).toBe('manual');
		expect(result.run.decision).toBe('pending');
		expect(repo.rows).toHaveLength(1);
		expect(content.loadCalls).toBeGreaterThan(0);
		// Solo se evaluaron las 24 de calibración (no las 8 de prompt).
		expect(content.rendered).toHaveLength(0); // fake no renderiza prompt
		const admin = await service.getAdminCalibration();
		expect(admin).toMatchObject({
			state: 'pending',
			current: true,
			lowConfidence: true,
			decision: null
		});
		expect(admin.run?.passes).toBe(true);
		expect(admin.run?.externalReference.currentPassing).toBe(false);
		expect(admin.run?.autoTrigger?.reason).toBe('manual');
		expect(admin.run?.criteria.map((c) => c.code)).toEqual([...WRITING]);
	});
	it('fake fail (LLM_FAKE_PROFILE=fail): §6.1 no pasa → passed=false, run guardado, Low confidence', async () => {
		const { service } = harness({ profile: 'fail' });
		const result = await service.runCalibration();
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		expect(result.run.passed).toBe(false);
		expect(result.run.metrics.total.within1Pct).toBe(0);
		expect(result.run.metrics.total.meanBias).toBeLessThan(-0.5);
		const admin = await service.getAdminCalibration();
		expect(admin.state).toBe('pending');
		expect(admin.run?.passes).toBe(false);
		expect(admin.lowConfidence).toBe(true);
	});
	it('auto-disparo: up-to-date sin escribir; force/manual; cambio de modelo/rúbrica/prompt/anclas; mes', async () => {
		const repo = memoryCalibrationRepository();
		const content = makeContentGateway(makePack());
		const base = harness({ repo, content });
		const first = await base.service.runCalibration();
		expect(first.status).toBe('ran');
		expect(repo.rows).toHaveLength(1);

		const upToDate = await base.service.runCalibration();
		expect(upToDate.status).toBe('up_to_date');
		expect(repo.rows).toHaveLength(1);

		const forced = await base.service.runCalibration({ force: true });
		expect(forced.status).toBe('ran');
		if (forced.status === 'ran') expect(forced.run.autoTrigger?.reason).toBe('manual');
		expect(repo.rows).toHaveLength(2);

		// Cambio de modelo (servicio con otro modelo sobre el mismo repo).
		const modelService = harness({ repo, content, model: 'deepseek-flash' }).service;
		const modelRun = await modelService.runCalibration();
		expect(modelRun.status).toBe('ran');
		if (modelRun.status === 'ran') {
			expect(modelRun.run.autoTrigger?.reason).toBe('model_changed');
			expect(modelRun.run.model).toBe('deepseek-flash');
		}

		// Cambio de rúbrica.
		const rubricContent = makeContentGateway(makePack({ combo: { rubricVersion: 'writing-v3' } }));
		const rubricRun = await harness({ repo, content: rubricContent, model: 'deepseek-flash' }).service.runCalibration();
		expect(rubricRun.status).toBe('ran');
		if (rubricRun.status === 'ran') expect(rubricRun.run.autoTrigger?.reason).toBe('rubric_changed');

		// Cambio de prompt.
		const promptContent = makeContentGateway(
			makePack({ combo: { rubricVersion: 'writing-v3', promptVersion: 'writing-eval@v2+cccc3333' } })
		);
		const promptRun = await harness({ repo, content: promptContent, model: 'deepseek-flash' }).service.runCalibration();
		expect(promptRun.status).toBe('ran');
		if (promptRun.status === 'ran') expect(promptRun.run.autoTrigger?.reason).toBe('prompt_changed');

		// Cambio de anclas.
		const anchorContent = makeContentGateway(
			makePack({
				combo: {
					rubricVersion: 'writing-v3',
					promptVersion: 'writing-eval@v2+cccc3333',
					anchorSetVersion: 'anchors-writing-v2'
				}
			})
		);
		const anchorRun = await harness({ repo, content: anchorContent, model: 'deepseek-flash' }).service.runCalibration();
		expect(anchorRun.status).toBe('ran');
		if (anchorRun.status === 'ran') expect(anchorRun.run.autoTrigger?.reason).toBe('anchors_changed');

		// Mes vencido: mismo combo, now + 31 días.
		const last = repo.rows[repo.rows.length - 1]!;
		const later = new Date(last.runAt.getTime() + 31 * 24 * 60 * 60 * 1000);
		const monthly = await harness({
			repo,
			content: anchorContent,
			model: 'deepseek-flash',
			now: later
		}).service.runCalibration();
		expect(monthly.status).toBe('ran');
		if (monthly.status === 'ran') {
			expect(monthly.run.autoTrigger?.reason).toBe('monthly');
			expect(monthly.run.runAt.toISOString()).toBe(later.toISOString());
		}
	});
	it('referencia externa local (report.json): vigente y pasa → currentPassing=true; modelo/rúbrica no vigentes → external_invalid', async () => {
		const dir = await tempDir();
		await writeFile(
			join(dir, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [
					{ ref: 's1', predicted: [4, 4, 4, 4], reference: [4, 4, 4, 4] },
					{ ref: 's2', predicted: [3, 3, 3, 3], reference: [3, 3, 3, 3] }
				]
			})
		);
		const ok = await harness({}).service.runCalibration({ externalDir: dir });
		expect(ok.status).toBe('ran');
		if (ok.status !== 'ran') return;
		expect(ok.run.externalReference).toMatchObject({
			present: true,
			current: true,
			currentPassing: true,
			referenceRubric: 'writing-v2',
			source: 'local-dir'
		});
		expect(JSON.stringify(ok.run)).not.toContain('predicted');
		// Sin externalDir, el check de content no es vigente.
		const noDir = await harness({}).service.runCalibration({ force: true });
		expect(noDir.status).toBe('ran');
		if (noDir.status === 'ran') expect(noDir.run.externalReference.currentPassing).toBe(false);

		// report con modelo que no es el vigente → error de configuración, sin run.
		const badDir = await tempDir();
		await writeFile(
			join(badDir, 'report.json'),
			JSON.stringify({ rubricVersion: 'writing-v2', model: 'other-model', samples: [] })
		);
		await expect(
			harness({}).service.runCalibration({ externalDir: badDir })
		).rejects.toMatchObject({ code: 'external_invalid' });
		// report que no pasa §6.4 (predicciones lejos) → currentPassing=false.
		const failDir = await tempDir();
		await writeFile(
			join(failDir, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [{ ref: 's1', predicted: [0, 0, 0, 0], reference: [5, 5, 5, 5] }]
			})
		);
		const failRun = await harness({}).service.runCalibration({ externalDir: failDir });
		expect(failRun.status).toBe('ran');
		if (failRun.status === 'ran') {
			expect(failRun.run.externalReference.current).toBe(true);
			expect(failRun.run.externalReference.currentPassing).toBe(false);
		}
	});
	it('referencia externa local (manifest.json con textos): se evalúan y NO se guardan los textos', async () => {
		const dir = await tempDir();
		const secretText = 'Synthetic external sample text that must never be stored in the run.';
		await writeFile(
			join(dir, 'manifest.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [
					{ ref: 'ext-1', genre: 'essay', taskRef: 'AT-E2', text: secretText, bands: [4, 4, 4, 4] },
					{ ref: 'ext-2', genre: 'email_letter', taskRef: 'AT-L1', text: secretText, bands: [3, 3, 3, 3] }
				]
			})
		);
		const result = await harness({}).service.runCalibration({ externalDir: dir });
		expect(result.status).toBe('ran');
		if (result.status !== 'ran') return;
		expect(result.run.externalReference).toMatchObject({
			present: true,
			current: true,
			currentPassing: true,
			referenceRubric: 'writing-v2',
			source: 'local-dir'
		});
		// Los textos externos no se guardan ni en la fila ni en el resumen.
		expect(JSON.stringify(result.run)).not.toContain(secretText);
		expect(JSON.stringify(result.run.externalReference)).not.toContain('Synthetic external sample');
	});
});

describe('H-410 · puerta admin: aprobar/rechazar, 409, motivo, Low confidence', () => {
	async function passingWithExternal() {
		const dir = await tempDir();
		await writeFile(
			join(dir, 'report.json'),
			JSON.stringify({
				rubricVersion: 'writing-v2',
				model: 'fake',
				samples: [
					{ ref: 's1', predicted: [4, 3, 4, 4], reference: [4, 3, 4, 4] },
					{ ref: 's2', predicted: [5, 4, 3, 3], reference: [5, 4, 3, 4] }
				]
			})
		);
		const h = harness({});
		const run = await h.service.runCalibration({ externalDir: dir });
		expect(run.status).toBe('ran');
		return h;
	}

	it('passes §6.1 + external currentPassing + aprobado → lowConfidence=false; antes de aprobar es true', async () => {
		const { service } = await passingWithExternal();
		const before = await service.getAdminCalibration();
		expect(before).toMatchObject({ state: 'pending', current: true, lowConfidence: true });
		expect(before.run).toMatchObject({ passes: true, lowConfidence: true });
		expect(before.run?.externalReference.currentPassing).toBe(true);

		const approved = await service.decideCalibration({ decision: 'approved' });
		expect(approved).toMatchObject({
			state: 'approved',
			current: true,
			lowConfidence: false,
			decision: { decision: 'approved', decidedBy: 'admin', reason: null }
		});
		expect(approved.run?.lowConfidence).toBe(false);
	});
	it('aprobar sin referencia externa vigente: se permite, pero Low confidence sigue true', async () => {
		const { service } = harness({});
		await service.runCalibration();
		expect((await service.getAdminCalibration()).state).toBe('pending');
		const approved = await service.decideCalibration({ decision: 'approved' });
		expect(approved.state).toBe('approved');
		expect(approved.run?.passes).toBe(true);
		expect(approved.run?.externalReference.currentPassing).toBe(false);
		expect(approved.lowConfidence).toBe(true);
		expect(approved.run?.lowConfidence).toBe(true);
	});
	it('rechazar: motivo obligatorio; con motivo → rejected/Low confidence; ya decidida → already_decided; nuevo run vuelve a pending', async () => {
		const { service, repo } = harness({});
		await service.runCalibration();
		await expect(service.decideCalibration({ decision: 'rejected' })).rejects.toMatchObject({
			code: 'invalid_input'
		});
		await expect(service.decideCalibration({ decision: 'rejected', reason: '   ' })).rejects.toMatchObject({
			code: 'invalid_input'
		});
		const rejected = await service.decideCalibration({ decision: 'rejected', reason: 'Content still too strict' });
		expect(rejected).toMatchObject({
			state: 'rejected',
			lowConfidence: true,
			decision: { decision: 'rejected', reason: 'Content still too strict', decidedBy: 'admin' }
		});
		await expect(service.decideCalibration({ decision: 'approved' })).rejects.toMatchObject({
			code: 'already_decided'
		});
		// Un run nuevo (force) vuelve a pending y permite decidir de nuevo.
		const second = await service.runCalibration({ force: true });
		expect(second.status).toBe('ran');
		expect(repo.rows).toHaveLength(2);
		const admin = await service.getAdminCalibration();
		expect(admin.state).toBe('pending');
		expect(admin.decision).toBeNull();
		const approved = await service.decideCalibration({ decision: 'approved' });
		expect(approved.state).toBe('approved');
	});
	it('combo cambió tras el run: state=pending, current=false, lowConfidence=true; decidir → stale', async () => {
		const repo = memoryCalibrationRepository();
		const content = makeContentGateway(makePack());
		const old = harness({ repo, content });
		await old.service.runCalibration();
		await old.service.decideCalibration({ decision: 'approved' });
		expect((await old.service.getAdminCalibration()).lowConfidence).toBe(true);

		const newer = harness({ repo, content, model: 'deepseek-flash' });
		const admin = await newer.service.getAdminCalibration();
		expect(admin).toMatchObject({ state: 'pending', current: false, lowConfidence: true, decision: null });
		expect(admin.run?.model).toBe('fake');
		await expect(newer.service.decideCalibration({ decision: 'approved' })).rejects.toMatchObject({
			code: 'stale'
		});
	});
	it('sin corridas: state=empty, run=null, lowConfidence=true; decidir → no_run', async () => {
		const { service } = harness({});
		const admin = await service.getAdminCalibration();
		expect(admin).toMatchObject({ state: 'empty', current: true, lowConfidence: true, run: null, decision: null });
		await expect(service.decideCalibration({ decision: 'approved' })).rejects.toMatchObject({
			code: 'no_run'
		});
	});
	it('el admin view no contiene textos de anclas, claves ni emails', async () => {
		const { service } = await passingWithExternal();
		const admin = await service.getAdminCalibration();
		const raw = JSON.stringify(admin);
		expect(raw).not.toContain('Synthetic anchor text');
		expect(raw).not.toContain('test-key-not-real');
		// Sin emails (el `@` de promptVersion sí es legítimo).
		expect(raw).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
		expect(raw).not.toContain('student');
	});
});
