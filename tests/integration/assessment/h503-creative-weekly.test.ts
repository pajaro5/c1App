/**
 * H-503 · integración (c1_test, fake): capítulo H-301, género RN-18, chunks
 * plan+due, `?/generate` idempotente, autosave, `?/submit` (Attempt W1/W2 +
 * evaluación H-411 WEEKLY con taskText custom), uso de chunks/SRS idempotente,
 * worker H-411 y `?/retry-evaluation`. Sin LLM real ni texto del libro en asserts.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import {
	getCreativeView,
	generateCreativeTask,
	saveCreativeDraft,
	submitCreative,
	retryCreativeEvaluation
} from '../../../src/lib/server/creative';
import { runWritingEvaluationsOnce } from '../../../src/lib/server/evaluations';

const ENV: Record<string, string> = { AI_MODE: 'fake', LLM_PROVIDER: 'fake' };
const saved: Record<string, string | undefined> = {};
const PASSAGE =
	'This private passage describes a quiet harbour town where fishing boats return before dawn and the market opens slowly.';

async function cleanup(learnerId: string): Promise<void> {
	for (const statement of [
		'delete from learner.drafts where learner_id=$1',
		'delete from assessment.evaluations where learner_id=$1',
		'delete from assessment.score_observations where learner_id=$1',
		'delete from assessment.estimates where learner_id=$1',
		'delete from learner.attempts where learner_id=$1',
		'delete from learner.learner_items where learner_id=$1',
		'delete from content.chapters where learner_id=$1',
		'delete from content.books where learner_id=$1',
		'delete from identity.consents where user_id=$1',
		'delete from learner.profiles where learner_id=$1'
	]) {
		await pool.query(statement, [learnerId]);
	}
	// Marcos/acepciones sintéticos de este test (sin learner_id); primero frame_details.
	await pool.query(`delete from content.frame_details where frame_id like 'fr-h503-%'`);
	await pool.query(
		`delete from content.lexical_senses where lexical_item_id in
		   (select id from content.lexical_items where kind='frame' and lemma like 'chunk lemma %')`
	);
	await pool.query(`delete from content.lexical_items where kind='frame' and lemma like 'chunk lemma %'`);
}

async function seedChapter(learnerId: string): Promise<void> {
	const bookId = randomUUID();
	const chapterId = randomUUID();
	await pool.query(
		`insert into content.books (id, learner_id, title, created_at, server_seq)
		 values ($1,$2,'A quiet harbour',now(),0)`,
		[bookId, learnerId]
	);
	await pool.query(
		`insert into content.chapters (id, book_id, learner_id, number, title, passage, created_at, server_seq)
		 values ($1,$2,$3,1,'Harbour',$4,now(),0)`,
		[chapterId, bookId, learnerId, PASSAGE]
	);
}

async function seedChunk(
	learnerId: string,
	index: number,
	withLearner = true
): Promise<{ id: string; lemma: string }> {
	const lexId = randomUUID();
	const senseId = randomUUID();
	const itemId = randomUUID();
	const frameId = `fr-h503-${index}`;
	const lemma = `chunk lemma ${index}`;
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
	await pool.query(`insert into content.lexical_items (id, lemma, kind, origin) values ($1,$2,'frame','list')`, [lexId, lemma]);
	await pool.query(`insert into content.lexical_senses (id, lexical_item_id, definition) values ($1,$2,$3)`, [senseId, lexId, `Meaning ${index}`]);
	await pool.query(
		`insert into content.frame_details
		 (sense_id, frame_id, function, function_order, use, wave, register, seed_order, detect, example)
		 values ($1,$2,'addition',1,$3::text[],1,$4::text[],$5,'x',$6)`,
		[senseId, frameId, ['essay', 'email_letter', 'review', 'report_proposal'], ['formal', 'neutral'], index, `Example ${index}`]
	);
	if (withLearner) {
		// El plan H-502 puede traer marcos `recognized`; el SRS debe usar cued_recall.
		const mastery = index === 1 ? 'recognized' : 'produced_cued';
		await pool.query(
			`insert into learner.learner_items
			 (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin)
			 values ($1,$2,$3,$4,$5::jsonb,$5::jsonb,'core')`,
			[itemId, learnerId, senseId, mastery, fsrs]
		);
	}
	return { id: itemId, lemma };
}

function fillerWith(lemmas: string[]): string {
	const sentences = [
		`In my view, ${lemmas[0]} deserves a careful answer because it affects the way we live and learn every day.`,
		`I also want to explain ${lemmas[1]} and show why it matters for a reader who wants a clear opinion.`,
		`Finally, ${lemmas[2]} helps me connect my argument with a concrete example from everyday life.`,
		'This question deserves a careful answer because it affects the way people live and learn every day.'
	];
	let text = sentences.join(' ');
	while (text.split(/\s+/).length < 185) text += ' ' + sentences[3];
	return text;
}

async function seedReady(count = 3): Promise<{
	learnerId: string;
	actor: Awaited<ReturnType<typeof createLearnerUser>>['actor'];
	chunks: Array<{ id: string; lemma: string }>;
}> {
	const { learnerId, actor } = await createLearnerUser();
	await pool.query(
		`insert into learner.profiles (learner_id, timezone, updated_at) values ($1,'UTC',now())
		 on conflict (learner_id) do update set timezone='UTC'`,
		[learnerId]
	);
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
		[randomUUID(), learnerId]
	);
	await seedChapter(learnerId);
	const chunks: Array<{ id: string; lemma: string }> = [];
	for (let i = 1; i <= count; i += 1) chunks.push(await seedChunk(learnerId, i));
	return { learnerId, actor, chunks };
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

describe('H-503 · producción creativa semanal', () => {
	it('load/generate/save/submit: H-411 WEEKLY con taskText custom, chunks/SRS idempotentes y feedback', async () => {
		const { learnerId, actor, chunks } = await seedReady();
		try {
			const view = await getCreativeView(actor);
			expect(view.state).toBe('writing');
			expect(view.genre).toBe('essay');
			expect(view.genreLabel).toBe('Essay');
			expect(view.requiredChunks).toHaveLength(3);
			expect(view.requiredChunks.every((chunk) => chunk.source === 'due')).toBe(true);
			expect(view.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(view.task).toBeNull();
			await generateCreativeTask(actor);
			const generated = await getCreativeView(actor);
			expect(generated.task).toMatchObject({ version: 'creative-task-v1', genre: 'essay' });
			expect(generated.task!.taskText).toContain('two points');
			expect(generated.task!.chunkIds).toEqual(view.requiredChunks.map((chunk) => chunk.id));
			const wordCount = generated.task!.taskText.trim().split(/\s+/).length;
			expect(wordCount).toBeGreaterThanOrEqual(180);
			expect(wordCount).toBeLessThanOrEqual(220);
			// Idempotente: no cambia la consigna ni genera otra.
			const taskBefore = generated.task!.generatedAt;
			await generateCreativeTask(actor);
			expect((await getCreativeView(actor)).task!.generatedAt).toBe(taskBefore);
			// Autosave 200.
			const text = fillerWith(chunks.map((chunk) => chunk.lemma));
			const saved = await saveCreativeDraft(actor, text);
			expect(saved.saved).toBe(true);
			expect(saved.wordCount).toBeGreaterThanOrEqual(180);
			// Submit: Attempt W1 WEEKLY + evaluation H-411 WEEKLY.
			const attemptId = randomUUID();
			const submitted = await submitCreative(actor, { attemptId, text });
			const attempt = await pool.query<{ exam_part: string; response: { text: string; taskRef: string; genre: string; wordCount: number } }>(
				`select exam_part, response from learner.attempts where id=$1`,
				[attemptId]
			);
			expect(attempt.rows[0]!.exam_part).toBe('W1');
			expect(attempt.rows[0]!.response).toMatchObject({ taskRef: 'WEEKLY', genre: 'essay', wordCount: saved.wordCount });
			const evaluation = await pool.query<{ task_ref: string; status: string; genre: string; self_assessment: unknown }>(
				`select task_ref, status, genre, self_assessment from assessment.evaluations where id=$1`,
				[submitted.evaluationId]
			);
			expect(evaluation.rows[0]).toMatchObject({ task_ref: 'WEEKLY', status: 'queued', genre: 'essay', self_assessment: null });
			// Uso de chunks: 3 presentes → LLM fake good; 3 Attempt+ReviewLog SRS; chunk_usage ready.
			const afterSubmit = await getCreativeView(actor);
			expect(afterSubmit.state).toBe('evaluating');
			expect(afterSubmit.chunkFeedback.state).toBe('ready');
			expect(afterSubmit.chunkFeedback.chunks.map((chunk) => chunk.rating)).toEqual(['good', 'good', 'good']);
			expect(afterSubmit.chunkFeedback.chunks.every((chunk) => Boolean(chunk.attemptId) && Boolean(chunk.reviewLogId))).toBe(true);
			expect(afterSubmit.draft.submittedAt).toBeTruthy();
			const usage = await pool.query<{ chunk_usage: { chunks: Array<{ attemptId: string }> } }>(
				`select chunk_usage from learner.drafts where learner_id=$1`,
				[learnerId]
			);
			expect(usage.rows[0]!.chunk_usage.chunks).toHaveLength(3);
			const srsCounts = await pool.query<{ chunk_attempts: number; review_logs: number }>(
				`select (select count(*)::int from learner.attempts where learner_id=$1 and activity_type='chunk_use') chunk_attempts,
				        (select count(*)::int from learner.review_logs r join learner.attempts a on a.id=r.attempt_id
				          where a.learner_id=$1 and a.activity_type='chunk_use') review_logs`,
				[learnerId]
			);
			expect(srsCounts.rows[0]).toEqual({ chunk_attempts: 3, review_logs: 3 });
			// Idempotente por attemptId: no duplica Attempts ni SRS.
			await submitCreative(actor, { attemptId, text });
			const afterRepeat = await pool.query<{ attempts: number; reviews: number }>(
				`select (select count(*)::int from learner.attempts where learner_id=$1) attempts,
				        (select count(*)::int from learner.review_logs r join learner.attempts a on a.id=r.attempt_id
				          where a.learner_id=$1) reviews`,
				[learnerId]
			);
			expect(afterRepeat.rows[0]).toEqual({ attempts: 4, reviews: 3 });
			// Worker H-411: prompt weekly con taskText custom; 2 corridas → completed y bandas.
			await runWritingEvaluationsOnce();
			const completed = await pool.query<{ status: string; bands: Record<string, number>; runs: unknown[] }>(
				`select status, bands, runs from assessment.evaluations where id=$1`,
				[submitted.evaluationId]
			);
			expect(completed.rows[0]!.status).toBe('completed');
			expect(completed.rows[0]!.runs.length).toBeGreaterThanOrEqual(2);
			expect(Object.keys(completed.rows[0]!.bands).sort()).toEqual([
				'communicative_achievement',
				'content',
				'language',
				'organisation'
			]);
			const feedback = await getCreativeView(actor);
			expect(feedback.state).toBe('feedback');
			expect(feedback.evaluation?.evaluationId).toBe(submitted.evaluationId);
			expect(feedback.evaluation?.bands?.content).toBeGreaterThanOrEqual(0);
			expect(feedback.evaluation?.canRetry).toBe(false);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('menos de 3 due: completa con marcos C-07 nuevos (New + ejemplo) sin Attempt/ReviewLog para los nuevos', async () => {
		const { learnerId, actor, chunks } = await seedReady(1);
		try {
			// Catálogo C-07: dos marcos más que no están en el repertorio (no
			// tienen LearnerItem); son los candidatos `new` deterministas.
			await seedChunk(learnerId, 2, false);
			await seedChunk(learnerId, 3, false);
			const view = await getCreativeView(actor);
			expect(view.state).toBe('writing');
			expect(view.requiredChunks).toHaveLength(3);
			expect(view.requiredChunks.filter((chunk) => chunk.source === 'due')).toHaveLength(1);
			const newChunks = view.requiredChunks.filter((chunk) => chunk.source === 'new');
			expect(newChunks).toHaveLength(2);
			for (const chunk of newChunks) {
				expect(chunk.id).toBe(chunk.frameId);
				expect(chunk.example.trim().length).toBeGreaterThan(0);
				expect(chunk.lemma.trim().length).toBeGreaterThan(0);
			}
			expect(new Set(view.requiredChunks.map((chunk) => chunk.id)).size).toBe(3);
			await generateCreativeTask(actor);
			const generated = await getCreativeView(actor);
			expect(generated.task!.chunkIds).toEqual(view.requiredChunks.map((chunk) => chunk.id));
			expect(generated.task!.newChunks?.map((chunk) => chunk.id).sort()).toEqual(
				newChunks.map((chunk) => chunk.id).sort()
			);
			const text = fillerWith(view.requiredChunks.map((chunk) => chunk.lemma));
			const submitted = await submitCreative(actor, { attemptId: randomUUID(), text });
			expect(submitted.evaluationId).toBeTruthy();
			const after = await getCreativeView(actor);
			expect(after.state).toBe('evaluating');
			expect(after.chunkFeedback.state).toBe('ready');
			const dueId = chunks[0]!.id;
			const dueFeedback = after.chunkFeedback.chunks.find((chunk) => chunk.chunkId === dueId);
			expect(dueFeedback, 'el due sí tiene feedback').toBeDefined();
			expect(dueFeedback!.attemptId, 'el due sí crea Attempt SRS').toBeTruthy();
			for (const chunk of newChunks) {
				const feedback = after.chunkFeedback.chunks.find((entry) => entry.chunkId === chunk.id);
				expect(feedback, 'el nuevo se evalúa en chunk_usage').toBeDefined();
				expect(feedback!.attemptId, 'el nuevo no crea Attempt').toBeUndefined();
				expect(feedback!.reviewLogId, 'el nuevo no crea ReviewLog').toBeUndefined();
			}
			const srsCounts = await pool.query<{ chunk_attempts: number; review_logs: number }>(
				`select (select count(*)::int from learner.attempts where learner_id=$1 and activity_type='chunk_use') chunk_attempts,
				        (select count(*)::int from learner.review_logs r join learner.attempts a on a.id=r.attempt_id
				          where a.learner_id=$1 and a.activity_type='chunk_use') review_logs`,
				[learnerId]
			);
			expect(srsCounts.rows[0]).toEqual({ chunk_attempts: 1, review_logs: 1 });
			const usage = await pool.query<{ chunk_usage: { chunks: Array<{ chunkId: string; attemptId?: string }> } }>(
				`select chunk_usage from learner.drafts where learner_id=$1`,
				[learnerId]
			);
			const usageNew = usage.rows[0]!.chunk_usage.chunks.filter((entry) =>
				newChunks.some((chunk) => chunk.id === entry.chunkId)
			);
			expect(usageNew).toHaveLength(2);
			expect(usageNew.every((entry) => entry.attemptId === undefined)).toBe(true);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('retry-evaluation: pending → queued (mismo Attempt/evaluación); sin text del libro en load', async () => {
		const { learnerId, actor, chunks } = await seedReady();
		try {
			await generateCreativeTask(actor);
			const text = fillerWith(chunks.map((chunk) => chunk.lemma));
			const attemptId = randomUUID();
			const { evaluationId } = await submitCreative(actor, { attemptId, text });
			await pool.query(`update assessment.evaluations set status='pending' where id=$1`, [evaluationId]);
			await expect(retryCreativeEvaluation(actor, evaluationId)).resolves.toBeUndefined();
			const row = await pool.query<{ status: string }>(`select status from assessment.evaluations where id=$1`, [evaluationId]);
			expect(row.rows[0]!.status).toBe('queued');
			const view = await getCreativeView(actor);
			expect(JSON.stringify(view)).not.toContain(PASSAGE);
			expect(JSON.stringify(view)).not.toContain('harbour town');
		} finally {
			await cleanup(learnerId);
		}
	});
});
