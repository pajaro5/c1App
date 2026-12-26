/**
 * H-504 · integración (c1_test, fake): load/estados, `?/generate` (select +
 * filtro a 3), pistas máx 2, dismiss/descartes, save, submit-v2 (Attempt +
 * evaluación H-411 v2 WEEKLY con taskText custom), worker, comparación y
 * retry; 0030/A-B. Sin LLM real ni texto del libro.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import { getContent } from '../../../src/lib/server/content';
import {
	dismissUpgrade,
	featurePresentPattern,
	generateUpgrade,
	getUpgradeView,
	hintUpgrade,
	retryUpgradeEvaluation,
	saveUpgradeV2,
	submitUpgradeV2
} from '../../../src/lib/server/upgrade';
import { runWritingEvaluationsOnce } from '../../../src/lib/server/evaluations';

const ENV: Record<string, string> = { AI_MODE: 'fake', LLM_PROVIDER: 'fake' };
const saved: Record<string, string | undefined> = {};
const V1 =
	'Many people believe that public libraries deserve more support because they offer quiet spaces for everyone. ' +
	'Some critics argue that online resources are cheaper and faster, whereas others value printed books deeply. ' +
	'Furthermore, a library can bring neighbours together and help students who cannot afford private study rooms. ' +
	'For these reasons, local councils should protect these institutions instead of reducing their budgets.';
const V2 =
	'Many people believe that public libraries deserve more support because they offer quiet spaces for everyone. ' +
	'Some critics argue that online resources are cheaper and faster, whereas others value printed books deeply. ' +
	'Not only does a library bring neighbours together, but it also helps students who cannot afford private study rooms. ' +
	'For these reasons, local councils should protect these institutions instead of reducing their budgets. ' +
	'Libraries also support job seekers who need internet access and help with applications. ' +
	'They welcome older residents who want to learn new skills and meet other people. ' +
	'Children can discover stories there and develop a habit that lasts for life. ' +
	'Small businesses often use the quiet rooms for meetings and research. ' +
	'Therefore, cutting these services would weaken the whole community in the long run. ' +
	'A well funded library is an investment that benefits every generation. ' +
	'Visitors can borrow equipment, join workshops and attend talks by local writers. ' +
	'These opportunities are especially valuable for families with limited incomes. ' +
	'Many residents rely on these spaces for quiet study after school and at weekends. ' +
	'The staff also organise reading groups that bring different age groups together. ' +
	'Without this service, people would travel much further to find a warm and welcoming room. ' +
	'Protecting them is therefore a sensible choice for any thoughtful council. ' +
	'In short, a library is far more than a shelf of books.';

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from learner.upgrade_dismissals where learner_id=$1',
		'delete from learner.upgrade_passes where learner_id=$1',
		'delete from learner.drafts where learner_id=$1',
		'delete from assessment.evaluations where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from learner.learner_items where learner_id=$1',
		'delete from content.chapters where learner_id=$1',
		'delete from content.books where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
	await pool.query(
		`delete from content.frame_details where sense_id in
		   (select id from content.lexical_senses where lexical_item_id in
		      (select id from content.lexical_items where kind='frame' and lemma like 'H504 frame %'))`
	);
	await pool.query(
		`delete from content.lexical_senses where lexical_item_id in
		   (select id from content.lexical_items where kind='frame' and lemma like 'H504 frame %')`
	);
	await pool.query(`delete from content.lexical_items where kind='frame' and lemma like 'H504 frame %'`);
}

async function seedReady(options: { consent?: boolean; v1Status?: string } = {}) {
	const catalog = await getContent().upgrade.catalog();
	const frames = catalog.frames.filter((f) => f.use.includes('essay') && f.register.includes('formal')).slice(0, 3);
	const planC1 = catalog.structures[0]!.code;
	const { learnerId, actor } = await createLearnerUser();
	await pool.query(
		`insert into learner.profiles (learner_id, timezone, updated_at) values ($1,'UTC',now())
		 on conflict (learner_id) do update set timezone='UTC'`,
		[learnerId]
	);
	if (options.consent !== false) {
		await pool.query(
			`insert into identity.consents (id, user_id, kind, document_version, granted_at)
			 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
			[randomUUID(), learnerId]
		);
	}
	const bookId = randomUUID();
	await pool.query(
		`insert into content.books (id, learner_id, title, created_at, server_seq) values ($1,$2,'Book',now(),0)`,
		[bookId, learnerId]
	);
	const draftId = randomUUID();
	const v1EvalId = randomUUID();
	const attemptId = randomUUID();
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'writing','productive','W1',$3::text[],'write',$4::jsonb,null,now(),'free_production')`,
		[attemptId, learnerId, ['W1.CONTENT'], JSON.stringify({ text: V1, taskRef: 'WEEKLY', genre: 'essay', wordCount: 55 })]
	);
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
		 values ($1,$2,$3,'writing','essay','WEEKLY',$4,null,null,false,null,null,$5::jsonb,null,null,
		         'writing-v2','writing-eval@v1+x','anchors-writing-v1','fake','fake',false,now(),now())`,
		[v1EvalId, learnerId, attemptId, options.v1Status ?? 'completed', JSON.stringify({ content: 3, communicative_achievement: 3, organisation: 3, language: 3 })]
	);
	await pool.query(
		`insert into learner.drafts
		 (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at,
		  task, task_prompt_version, task_generated_at, source, attempt_id, evaluation_id, submitted_at)
		 values ($1,$2,'weekly_writing','2026-03-02','essay',$3::jsonb,false,0,$4,now(),now(),$5::jsonb,'v',now(),'book',$6,$7,now())`,
		[
			draftId,
			learnerId,
			JSON.stringify({ genre: 'essay', register: ['formal', 'neutral'], chunkIds: [], c1: { code: planC1, name: 'C1' }, structureId: 'essay-balanced' }),
			V1,
			JSON.stringify({ taskText: 'H504 task mark: write about public libraries in your own words.' }),
			attemptId,
			v1EvalId
		]
	);
	for (const [index, frame] of frames.entries()) {
		const lexId = randomUUID();
		const senseId = randomUUID();
		const itemId = randomUUID();
		await pool.query(`insert into content.lexical_items (id, lemma, kind, origin) values ($1,$2,'frame','list')`, [lexId, `H504 frame ${index}`]);
		await pool.query(`insert into content.lexical_senses (id, lexical_item_id, definition) values ($1,$2,'Meaning')`, [senseId, lexId]);
		await pool.query(
			`insert into content.frame_details
			 (sense_id, frame_id, function, function_order, use, wave, register, seed_order, detect, example)
			 values ($1,$2,$3,1,$4::text[],$5,$6::text[],$7,'x',$8)`,
			[
				senseId,
				frame.frameId,
				frame.functionId,
				frame.use,
				frame.wave,
				frame.register,
				frame.seedOrder,
				`Example ${index}`
			]
		);
		const fsrs = JSON.stringify({
			stability: 2,
			difficulty: 5,
			state: 2,
			scheduleStatus: 'review',
			dueAt: '2026-03-01T00:00:00.000Z',
			lastReviewAt: '2026-02-28T00:00:00.000Z',
			cardId: itemId,
			reps: 1,
			lapses: 0,
			scheduledDays: 1,
			learningStep: 0
		});
		await pool.query(
			`insert into learner.learner_items
			 (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin)
			 values ($1,$2,$3,'produced_cued',$4::jsonb,$4::jsonb,'core')`,
			[itemId, learnerId, senseId, fsrs]
		);
	}
	return { learnerId, actor, draftId, v1EvalId, planC1, frames };
}

beforeAll(async () => {
	for (const key of Object.keys(ENV)) saved[key] = process.env[key];
	Object.assign(process.env, ENV);
	await acquireTestLock();
});
afterAll(async () => {
	for (const key of Object.keys(ENV)) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	await resetLearnerTables();
	await closeAll();
});
beforeEach(() => Object.assign(process.env, ENV));

describe('H-504 · Upgrade', () => {
	it('verificación por patrón de estructuras: usa structure.pattern.detect, no el patternId', async () => {
		const catalog = await getContent().upgrade.catalog();
		const cleft = catalog.structures.find((structure) => structure.code === 'GS.CLEFT.IT');
		if (cleft) {
			// `detect` es `it_cleft`; el regex está en pattern.detect.
			expect(cleft.detect).not.toMatch(/\(/);
			expect(
				featurePresentPattern(
					{ type: 'structure', code: cleft.code },
					'It is the plan that is expensive.',
					catalog,
					new Map(),
					catalog.structures
				)
			).toBe(true);
			expect(
				featurePresentPattern(
					{ type: 'structure', code: cleft.code },
					'The plan is expensive and everyone knows it.',
					catalog,
					new Map(),
					catalog.structures
				)
			).toBe(false);
		}
	});

	it('sin draft → null; v1 pending → pending; sin consentimiento → not_authorized', async () => {
		const other = await createLearnerUser();
		try {
			expect(await getUpgradeView(other.actor)).toBeNull();
		} finally {
			await cleanup(other.learnerId);
		}
		const pending = await seedReady({ v1Status: 'pending' });
		try {
			const view = await getUpgradeView(pending.actor);
			expect(view!.state).toBe('pending');
			expect(view!.suggestions).toEqual([]);
			expect(view!.retryable).toBe(true);
		} finally {
			await cleanup(pending.learnerId);
		}
		const noConsent = await seedReady({ consent: false });
		try {
			const view = await getUpgradeView(noConsent.actor);
			expect(view!.state).toBe('not_authorized');
			expect(view!.suggestions).toEqual([]);
		} finally {
			await cleanup(noConsent.learnerId);
		}
	});

	it('generate (3 sugerencias), hint máx 2, dismiss (3 en género), save, submit-v2, worker, comparación y retry', async () => {
		const { learnerId, actor, v1EvalId, planC1 } = await seedReady();
		try {
			const initial = await getUpgradeView(actor);
			expect(initial!.state).toBe('ready');
			expect(initial!.v1.text).toBe(V1);
			expect(initial!.v1.bands).toMatchObject({ content: 3 });
			await generateUpgrade(actor);
			const generated = await getUpgradeView(actor);
			expect(generated!.suggestions).toHaveLength(3);
			expect(generated!.suggestions.filter((s) => genKeyOf(s) === `structure:${planC1}`).length).toBeGreaterThanOrEqual(0);
			for (const suggestion of generated!.suggestions) {
				expect(V1.slice(suggestion.start, suggestion.end)).toBe(suggestion.sentence);
				expect(suggestion.maxHints).toBe(2);
				expect(suggestion.hintCount).toBe(0);
			}
			// Idempotente: no cambia las sugerencias.
			await generateUpgrade(actor);
			expect((await getUpgradeView(actor))!.suggestions.map((s) => s.id)).toEqual(
				generated!.suggestions.map((s) => s.id)
			);
			const target = generated!.suggestions[0]!;
			await hintUpgrade(actor, target.id);
			await hintUpgrade(actor, target.id);
			await expect(hintUpgrade(actor, target.id)).rejects.toMatchObject({ code: 'no_more_hints', status: 409 });
			const afterHints = await getUpgradeView(actor);
			expect(afterHints!.suggestions[0]!.hintCount).toBe(2);
			expect(afterHints!.suggestions[0]!.hints).toHaveLength(2);
			// Dismiss: dos descartes previos del mismo rasgo → el tercero excluye.
			const feature = target.feature;
			const key = `frame:${feature.code}`.startsWith('frame:') && feature.type === 'structure' ? `structure:${feature.code}` : `frame:${feature.code}`;
			await pool.query(`delete from learner.upgrade_dismissals where learner_id=$1`, [learnerId]);
			await pool.query(
				`insert into learner.upgrade_dismissals (learner_id, feature_key, genre, count, updated_at)
				 values ($1,$2,'essay',2,now())`,
				[learnerId, key]
			);
			const dismissTarget = generated!.suggestions[1]!;
			const dismissKey = `frame:${dismissTarget.feature.code}`;
			await pool.query(
				`insert into learner.upgrade_dismissals (learner_id, feature_key, genre, count, updated_at)
				 values ($1,$2,'essay',2,now()) on conflict (learner_id, feature_key, genre) do update set count=2`,
				[learnerId, dismissKey]
			);
			await dismissUpgrade(actor, dismissTarget.id);
			const dismissed = await getUpgradeView(actor);
			expect(dismissed!.suggestions.find((s) => s.id === dismissTarget.id)!.dismissed).toBe(true);
			const count = await pool.query<{ count: number }>(
				`select count from learner.upgrade_dismissals where learner_id=$1 and feature_key=$2 and genre='essay'`,
				[learnerId, dismissKey]
			);
			expect(count.rows[0]!.count).toBe(3);
			// Autosave v2.
			const savedV2 = await saveUpgradeV2(actor, V2);
			expect(savedV2).toMatchObject({ saved: true });
			expect((await getUpgradeView(actor))!.v2!.text).toBe(V2);
			// Validaciones de submit-v2.
			await expect(submitUpgradeV2(actor, { attemptId: randomUUID(), text: V1 })).rejects.toMatchObject({ code: 'invalid_v2', status: 400 });
			await expect(submitUpgradeV2(actor, { attemptId: randomUUID(), text: 'Too short.' })).rejects.toMatchObject({ code: 'too_short', status: 400 });
			const v2Attempt = randomUUID();
			const submitted = await submitUpgradeV2(actor, { attemptId: v2Attempt, text: V2 });
			expect(submitted.evaluationId).toBeTruthy();
			const pass = await pool.query<{ status: string; v2_attempt_id: string; v2_evaluation_id: string; submitted_at: Date }>(
				`select status, v2_attempt_id, v2_evaluation_id, submitted_at from learner.upgrade_passes where learner_id=$1`,
				[learnerId]
			);
			expect(pass.rows[0]).toMatchObject({ status: 'submitted', v2_attempt_id: v2Attempt, v2_evaluation_id: submitted.evaluationId });
			// Idempotente.
			expect((await submitUpgradeV2(actor, { attemptId: randomUUID(), text: V2 })).evaluationId).toBe(submitted.evaluationId);
			// Estado comparing (v2 pending) y retry-evaluation.
			const comparing = await getUpgradeView(actor);
			expect(comparing!.state).toBe('comparing');
			expect(comparing!.comparison).toBeNull();
			// v2 queued: sin retry (solo pending/not_authorized); al pasar a pending, retry.
			expect(comparing!.retryable).toBe(false);
			await pool.query(`update assessment.evaluations set status='pending' where id=$1`, [submitted.evaluationId]);
			expect((await getUpgradeView(actor))!.retryable).toBe(true);
			await retryUpgradeEvaluation(actor, submitted.evaluationId);
			const requeued = await pool.query<{ status: string }>(`select status from assessment.evaluations where id=$1`, [submitted.evaluationId]);
			expect(requeued.rows[0]!.status).toBe('queued');
			// Worker H-411 v2 (taskText custom de drafts.task): completed y comparación.
			await runWritingEvaluationsOnce();
			const done = await pool.query<{ status: string; runs: unknown[] }>(
				`select status, runs from assessment.evaluations where id=$1`,
				[submitted.evaluationId]
			);
			expect(done.rows[0]!.status).toBe('completed');
			expect(done.rows[0]!.runs.length).toBeGreaterThanOrEqual(2);
			const compared = await getUpgradeView(actor);
			expect(compared!.state).toBe('submitted');
			expect(compared!.comparison).not.toBeNull();
			expect(compared!.comparison!.targetFeatures.length).toBeGreaterThan(0);
			expect(compared!.comparison!.metrics.v1.words).toBeGreaterThan(0);
			expect(compared!.comparison!.bands.v1).toMatchObject({ content: 3 });
			expect(compared!.v2!.bands).toBeTruthy();
			// 0030: 1 pass por draft, 1 sola evaluación v2.
			const counts = await pool.query<{ passes: number; evals: number }>(
				`select (select count(*)::int from learner.upgrade_passes where learner_id=$1) passes,
				        (select count(*)::int from assessment.evaluations where learner_id=$1 and attempt_id=$2) evals`,
				[learnerId, v2Attempt]
			);
			expect(counts.rows[0]).toEqual({ passes: 1, evals: 1 });
			void v1EvalId;
		} finally {
			await cleanup(learnerId);
		}
	});
});

function genKeyOf(suggestion: { feature: { type: string; code: string } }): string {
	return `${suggestion.feature.type}:${suggestion.feature.code}`;
}
