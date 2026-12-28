/**
 * H-501 · integración de servicio (`lectura-escritura.md` §3, CU-32/CU-42,
 * RN-16/RN-17/RN-88; task-176). Verificación independiente del backend con
 * `AI_MODE=fake` y BD de test (`c1_test`), sin HTTP, sin 5173 y sin `c1`.
 *
 * Cubre: load sin claves/evidencia, generación fake (6; reorder en pasaje
 * largo), respuestas y Attempts (RUE5/RUE8/RUE7/W1), idempotencia, RN-88
 * (`H501_DISCARD_ONCE` / `H501_ALWAYS_DISCARD`), `H501_FAIL` y
 * `failure_code`, sin `llm_transfer` (needs_connection/not_authorized),
 * capítulo no terminado y acceso de otro aprendiz.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	pool,
	resetLearnerTables
} from './helpers';
import {
	ComprehensionError,
	answerComprehension,
	generateComprehension,
	getComprehensionPage
} from '../../../src/lib/server/comprehension';

// Fake determinista de H-501: sin red ni claves reales.
process.env.AI_MODE = 'fake';

const PASSAGE_SENTENCES = [
	'Mara reads the note by the window and thinks about the plan for the week.',
	'The group meets after lunch to talk about the route and the changing weather.',
	'A neighbour brings a map and marks the bridge that closed after the storm.',
	'They decide to leave early and check the old road before the light fades.',
	'At the corner shop the owner says the path by the river is dry and quiet.',
	'Later they compare the two routes and choose the one with the better view.',
	'The walk takes longer than expected, but everyone agrees it was worth the wait.'
];

function makePassage(
	options: { marker?: 'H501_DISCARD_ONCE' | 'H501_ALWAYS_DISCARD' | 'H501_FAIL'; long?: boolean } = {}
): string {
	const paragraphCount = options.long ? 5 : 4;
	const targetWords = options.long ? 260 : 70;
	const paragraphs: string[] = [];
	for (let paragraph = 0; paragraph < paragraphCount; paragraph += 1) {
		const parts = [`H501INT passage paragraph ${paragraph + 1}.`];
		let words = parts.join(' ').trim().split(/\s+/).length;
		let sentence = 0;
		while (words < targetWords) {
			const next = PASSAGE_SENTENCES[(paragraph * 3 + sentence) % PASSAGE_SENTENCES.length]!;
			parts.push(next);
			words += next.trim().split(/\s+/).length;
			sentence += 1;
		}
		if (paragraph === 0 && options.marker) parts.push(options.marker);
		paragraphs.push(parts.join(' '));
	}
	return paragraphs.join('\n\n');
}

function storedString(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function assertTestDb(): void {
	const url = new URL(process.env.DATABASE_URL ?? '');
	const db = url.pathname.replace(/^\//, '');
	if (!db || db === 'c1') {
		throw new Error('H-501 integración debe usar c1_test (DATABASE_URL/TEST_DATABASE_URL); nunca c1');
	}
}

const learnerIds: string[] = [];

interface Fixture {
	learnerId: string;
	bookId: string;
	chapterId: string;
	passage: string;
}

async function createFixture(
	options: { passage?: string; consent?: boolean; finished?: boolean } = {}
): Promise<Fixture> {
	const { learnerId } = await createLearnerUser();
	learnerIds.push(learnerId);
	const bookId = randomUUID();
	const chapterId = randomUUID();
	const passage = options.passage ?? makePassage();
	await pool.query(
		`insert into content.books (id, learner_id, title, server_seq)
		 values ($1, $2, 'H-501 integration book', nextval('sync.server_seq'))`,
		[bookId, learnerId]
	);
	await pool.query(
		`insert into content.chapters (id, book_id, learner_id, number, title, passage, server_seq)
		 values ($1, $2, $3, 1, 'H-501 integration chapter', $4, nextval('sync.server_seq'))`,
		[chapterId, bookId, learnerId, passage]
	);
	if (options.finished !== false) {
		await pool.query(
			`insert into learner.chapter_finishes (id, learner_id, chapter_id, finished_at, frames)
			 values ($1, $2, $3, now(), '[]'::jsonb)`,
			[randomUUID(), learnerId, chapterId]
		);
	}
	if (options.consent !== false) {
		await pool.query(
			`insert into identity.consents
			   (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
			 values ($1, $2, 'llm_transfer', null, 'h501-test', now(), null)`,
			[randomUUID(), learnerId]
		);
	}
	return { learnerId, bookId, chapterId, passage };
}

interface StoredSet {
	status: 'ready' | 'failed';
	questions: Array<Record<string, unknown>>;
	discarded: Array<Record<string, unknown>>;
	generationAttempts: number;
	failureCode: string | null;
}

async function setRow(learnerId: string, chapterId: string): Promise<StoredSet | null> {
	const { rows } = await pool.query<{
		status: 'ready' | 'failed';
		questions: unknown;
		discarded: unknown;
		generation_attempts: number;
		failure_code: string | null;
	}>(
		`select status, questions, discarded, generation_attempts, failure_code
		   from learner.comprehension_sets
		  where learner_id = $1 and chapter_id = $2`,
		[learnerId, chapterId]
	);
	const row = rows[0];
	if (!row) return null;
	return {
		status: row.status,
		questions: Array.isArray(row.questions) ? (row.questions as Array<Record<string, unknown>>) : [],
		discarded: Array.isArray(row.discarded) ? (row.discarded as Array<Record<string, unknown>>) : [],
		generationAttempts: row.generation_attempts,
		failureCode: row.failure_code
	};
}

async function attemptsFor(learnerId: string): Promise<
	Array<{
		examPart: string;
		activityType: string;
		family: string | null;
		track: string | null;
		subskillCodes: string[];
	}>
> {
	const { rows } = await pool.query<{
		exam_part: string;
		activity_type: string;
		family: string | null;
		track: string | null;
		subskill_codes: string[];
	}>(
		`select exam_part, activity_type, family, track, subskill_codes
		   from learner.attempts where learner_id = $1 order by occurred_at, id`,
		[learnerId]
	);
	return rows.map((row) => ({
		examPart: row.exam_part,
		activityType: row.activity_type,
		family: row.family,
		track: row.track,
		subskillCodes: row.subskill_codes
	}));
}

async function cleanupLearner(learnerId: string): Promise<void> {
	await pool.query(
		`delete from learner.comprehension_answers
		  where set_id in (select id from learner.comprehension_sets where learner_id = $1)`,
		[learnerId]
	);
	await pool.query('delete from learner.comprehension_sets where learner_id = $1', [learnerId]);
	await pool.query(
		`delete from learner.review_logs
		  where learner_item_id in (select id from learner.learner_items where learner_id = $1)`,
		[learnerId]
	);
	await pool.query('delete from learner.attempts where learner_id = $1', [learnerId]);
	await pool.query('delete from learner.chapter_finishes where learner_id = $1', [learnerId]);
	await pool.query('delete from content.books where learner_id = $1', [learnerId]);
	await pool.query('delete from identity.consents where user_id = $1', [learnerId]);
	await pool.query('delete from identity.users where id = $1', [learnerId]);
}

beforeAll(async () => {
	assertTestDb();
	await acquireTestLock();
});

beforeEach(async () => {
	await resetLearnerTables();
});

afterEach(async () => {
	const ids = learnerIds.splice(0);
	for (const id of ids) await cleanupLearner(id);
});

afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});

describe('H-501 · generación y respuestas (servicio, fake, c1_test)', () => {
	it('load needs_generation → generate → ready con 6 preguntas sin claves/evidencia; respuestas y Attempts RUE5/RUE8/W1', async () => {
		const fx = await createFixture();
		const before = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		expect(before).toMatchObject({ kind: 'ok', data: { state: 'needs_generation' } });
		if (before.kind !== 'ok') throw new Error('expected ok');
		expect(before.data.questions).toEqual([]);
		expect(JSON.stringify(before.data)).not.toContain('answerKey');
		expect(JSON.stringify(before.data)).not.toContain('evidence');

		await generateComprehension(fx.learnerId, fx.bookId, fx.chapterId);
		const page = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (page.kind !== 'ok') throw new Error('expected ok');
		expect(page.data.state).toBe('ready');
		expect(page.data.questions).toHaveLength(6);
		const serialized = JSON.stringify(page.data);
		expect(serialized).not.toContain('answerKey');
		expect(serialized).not.toContain('H501_BLIND_MISMATCH');
		const set = await setRow(fx.learnerId, fx.chapterId);
		expect(set).toMatchObject({ status: 'ready', generationAttempts: 1, failureCode: null });
		const inference = set!.questions.find((question) => question.type === 'inference');
		const literal = set!.questions.find((question) => question.type === 'literal');
		const critical = set!.questions.find((question) => question.type === 'critical');
		if (!inference || !literal || !critical) throw new Error('faltan tipos de pregunta');
		const inferenceIndex = set!.questions.indexOf(inference);
		const literalIndex = set!.questions.indexOf(literal);
		const criticalIndex = set!.questions.indexOf(critical);

		// Inferencia incorrecta: determinista; intento idempotente.
		const key = storedString(inference.answerKey);
		const wrong = ['A', 'B', 'C', 'D'].find((letter) => letter !== key) ?? 'A';
		await answerComprehension(fx.learnerId, fx.bookId, fx.chapterId, {
			questionIndex: inferenceIndex,
			answer: wrong
		});
		await answerComprehension(fx.learnerId, fx.bookId, fx.chapterId, {
			questionIndex: inferenceIndex,
			answer: wrong
		});
		// Literal incorrecta: corrección fake + explicación.
		await answerComprehension(fx.learnerId, fx.bookId, fx.chapterId, {
			questionIndex: literalIndex,
			answer: 'Zebra moonlight tractor.'
		});
		// Crítica: sin nota, con follow-up y contraargumento; Writing, no Reading.
		await answerComprehension(fx.learnerId, fx.bookId, fx.chapterId, {
			questionIndex: criticalIndex,
			answer: 'The first idea is convincing because the plan sounds practical.'
		});

		const after = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (after.kind !== 'ok') throw new Error('expected ok');
		expect(after.data.state).toBe('ready');
		expect(after.data.answers).toHaveLength(3);
		const byIndex = new Map(after.data.answers.map((answer) => [answer.questionIndex, answer]));
		expect(byIndex.get(inferenceIndex)).toMatchObject({ verdict: 'incorrect', answer: wrong });
		expect(byIndex.get(inferenceIndex)?.evidence.length).toBeGreaterThan(0);
		expect(byIndex.get(inferenceIndex)?.explanation).toBeTruthy();
		expect(byIndex.get(literalIndex)).toMatchObject({
			verdict: 'incorrect',
			answer: 'Zebra moonlight tractor.'
		});
		expect(byIndex.get(literalIndex)?.evidence.length).toBeGreaterThan(0);
		expect(byIndex.get(literalIndex)?.explanation).toBeTruthy();
		expect(byIndex.get(criticalIndex)).toMatchObject({ verdict: 'ungraded' });
		expect(byIndex.get(criticalIndex)?.followUp).toBeTruthy();
		expect(byIndex.get(criticalIndex)?.counterpoint).toBeTruthy();

		const attempts = await attemptsFor(fx.learnerId);
		expect(attempts).toHaveLength(3);
		expect(attempts.filter((row) => row.activityType === 'comprehension')).toHaveLength(3);
		const inferenceAttempt = attempts.find((row) => row.examPart === 'RUE5');
		const literalAttempt = attempts.find((row) => row.examPart === 'RUE8');
		const criticalAttempt = attempts.find((row) => row.examPart === 'W1');
		expect(inferenceAttempt?.subskillCodes.join(' ')).toContain('RUE5.');
		expect(literalAttempt?.subskillCodes.join(' ')).toContain('RUE8.');
		expect(criticalAttempt).toMatchObject({ activityType: 'comprehension', track: 'productive' });
		expect(criticalAttempt?.examPart).not.toMatch(/^R/);
		expect(attempts.some((row) => row.examPart === 'RUE7'), 'sin reorder en pasaje normal').toBe(false);
	});

	it('pasaje largo (>=1200 palabras, >=4 párrafos): añade reorder de Reading Part 7 (RUE7)', async () => {
		const passage = makePassage({ long: true });
		expect(passage.trim().split(/\s+/).length).toBeGreaterThanOrEqual(1200);
		expect(passage.split(/\n\s*\n/).length).toBeGreaterThanOrEqual(4);
		const fx = await createFixture({ passage });
		await generateComprehension(fx.learnerId, fx.bookId, fx.chapterId);
		const page = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (page.kind !== 'ok') throw new Error('expected ok');
		expect(page.data.questions).toHaveLength(7);
		const reorderView = page.data.questions.find((question) => question.type === 'reorder');
		expect(reorderView?.examLabel).toBe('Reading · Part 7');
		expect(reorderView?.paragraphs?.length).toBeGreaterThanOrEqual(4);
		expect(reorderView?.paragraphs?.every((paragraph) => !('answerKey' in paragraph))).toBe(true);
		const set = await setRow(fx.learnerId, fx.chapterId);
		const reorder = set!.questions.find((question) => question.type === 'reorder');
		const index = set!.questions.indexOf(reorder!);
		await answerComprehension(fx.learnerId, fx.bookId, fx.chapterId, {
			questionIndex: index,
			answer: storedString(reorder!.answerKey)
		});
		const after = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (after.kind !== 'ok') throw new Error('expected ok');
		const answer = after.data.answers.find((entry) => entry.questionIndex === index);
		expect(answer).toMatchObject({ verdict: 'correct' });
		expect(answer?.correctOrder?.length).toBeGreaterThanOrEqual(4);
		const attempts = await attemptsFor(fx.learnerId);
		expect(attempts).toHaveLength(1);
		expect(attempts[0]).toMatchObject({ examPart: 'RUE7', activityType: 'comprehension' });
		expect(attempts[0]!.subskillCodes.join(' ')).toContain('RUE7.');
	});
});

describe('H-501 · RN-88, fallo y acceso (servicio)', () => {
	it('H501_DISCARD_ONCE: descarta una inferencia por el check ciego y regenera una vez; quedan 6', async () => {
		const fx = await createFixture({ passage: makePassage({ marker: 'H501_DISCARD_ONCE' }) });
		await generateComprehension(fx.learnerId, fx.bookId, fx.chapterId);
		const page = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (page.kind !== 'ok') throw new Error('expected ok');
		expect(page.data.state).toBe('ready');
		expect(page.data.questions).toHaveLength(6);
		expect(page.data.questions.filter((question) => question.type === 'inference')).toHaveLength(2);
		expect(JSON.stringify(page.data.questions)).not.toContain('H501_BLIND_MISMATCH');
		const set = await setRow(fx.learnerId, fx.chapterId);
		expect(set).toMatchObject({ status: 'ready', generationAttempts: 2 });
		expect(
			set!.questions
				.filter((question) => question.type === 'inference')
				.map((question) => question.answerKey)
				.sort()
		).toEqual(['B', 'C']);
		expect(
			set!.discarded.some(
				(entry) =>
					entry.type === 'inference' &&
					Array.isArray(entry.reasons) &&
					entry.reasons.includes('blind_answer_mismatch')
			)
		).toBe(true);
	});

	it('H501_ALWAYS_DISCARD: la marcada no aparece; se regenera una vez y quedan 4 válidas', async () => {
		const fx = await createFixture({ passage: makePassage({ marker: 'H501_ALWAYS_DISCARD' }) });
		await generateComprehension(fx.learnerId, fx.bookId, fx.chapterId);
		const page = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (page.kind !== 'ok') throw new Error('expected ok');
		expect(page.data.state).toBe('ready');
		expect(page.data.questions).toHaveLength(4);
		expect(page.data.questions.filter((question) => question.type === 'inference')).toHaveLength(0);
		expect(JSON.stringify(page.data.questions)).not.toContain('H501_BLIND_MISMATCH');
		const set = await setRow(fx.learnerId, fx.chapterId);
		expect(set?.generationAttempts).toBe(2);
		expect(
			set!.discarded.some(
				(entry) =>
					entry.type === 'inference' &&
					Array.isArray(entry.reasons) &&
					entry.reasons.includes('blind_answer_mismatch')
			)
		).toBe(true);
	});

	it('H501_FAIL: sin 3 válidas → failed + failure_code comprehension_generation_failed; sin respuestas', async () => {
		const fx = await createFixture({ passage: makePassage({ marker: 'H501_FAIL' }) });
		await generateComprehension(fx.learnerId, fx.bookId, fx.chapterId);
		const page = await getComprehensionPage(fx.learnerId, fx.bookId, fx.chapterId);
		if (page.kind !== 'ok') throw new Error('expected ok');
		expect(page.data.state).toBe('failed');
		expect(page.data.questions).toHaveLength(0);
		const set = await setRow(fx.learnerId, fx.chapterId);
		expect(set).toMatchObject({
			status: 'failed',
			failureCode: 'comprehension_generation_failed',
			generationAttempts: 2
		});
		expect(set!.questions.length).toBeLessThan(3);
		expect(await attemptsFor(fx.learnerId)).toEqual([]);
	});

	it('sin llm_transfer: needs_connection y generate not_authorized, 0 sets; capítulo no terminado y acceso ajeno', async () => {
		const noConsent = await createFixture({ consent: false });
		const view = await getComprehensionPage(
			noConsent.learnerId,
			noConsent.bookId,
			noConsent.chapterId
		);
		expect(view).toMatchObject({ kind: 'ok', data: { state: 'needs_connection' } });
		await expect(
			generateComprehension(noConsent.learnerId, noConsent.bookId, noConsent.chapterId)
		).rejects.toMatchObject({ code: 'not_authorized', status: 403 });
		expect(await setRow(noConsent.learnerId, noConsent.chapterId)).toBeNull();

		const notFinished = await createFixture({ finished: false });
		expect(
			await getComprehensionPage(notFinished.learnerId, notFinished.bookId, notFinished.chapterId)
		).toMatchObject({ kind: 'not_finished' });
		await expect(
			generateComprehension(notFinished.learnerId, notFinished.bookId, notFinished.chapterId)
		).rejects.toMatchObject({ code: 'not_finished', status: 409 });

		const owner = await createFixture();
		await generateComprehension(owner.learnerId, owner.bookId, owner.chapterId);
		const { learnerId: otherId } = await createLearnerUser();
		learnerIds.push(otherId);
		const otherView = await getComprehensionPage(otherId, owner.bookId, owner.chapterId);
		expect(otherView).toEqual({ kind: 'not_found' });
		await expect(
			generateComprehension(otherId, owner.bookId, owner.chapterId)
		).rejects.toMatchObject({ code: 'not_found', status: 404 });
		expect(await setRow(otherId, owner.chapterId)).toBeNull();
		// El dueño conserva su set; el ajeno no lo altera.
		expect((await setRow(owner.learnerId, owner.chapterId))?.status).toBe('ready');
		expect(ComprehensionError).toBeTruthy();
	});
});
