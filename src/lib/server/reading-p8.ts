/**
 * H-808/CU-63 · Reading Parte 8 con artículo pegado (nota 45).
 * Composition root: artículo privado, generación IA `reading-p8-v1`, set de
 * 10 preguntas, respuestas con evidencia y Attempts RUE8 (sin estimación ni
 * H-411). Las tablas nuevas viven en content/learner; este root las orquesta
 * como H-501; el contenido/prompt/validador vive en el módulo content.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { pool } from './db/client';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { createExamTarget } from './modules/activities/domain/exam-target';
import {
	READING_P8_LIMITS,
	READING_P8_SECTION_KEYS,
	READING_P8_TASK_ID,
	buildReadingP8Prompt,
	countWords,
	fakeReadingP8Output,
	validateReadingP8ArticleInput,
	validateReadingP8Output,
	type ReadingP8ArticleInput,
	type ReadingP8Question,
	type ReadingP8Section,
	type ReadingP8SectionKey
} from './modules/content/domain/reading-p8';
import { loadReadingP8Prompt } from './modules/content/infrastructure/reading-p8-content';
import type { LlmPurpose } from './ports/ai';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAILURE_CODE = 'reading_p8_generation_failed';
const PURPOSE: LlmPurpose = 'reading_p8';

export class ReadingP8Error extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'ReadingP8Error';
		this.code = code;
		this.status = status;
	}
}

export type ReadingP8State =
	| 'input'
	| 'invalid'
	| 'consent'
	| 'generating'
	| 'generation_failed'
	| 'answering'
	| 'feedback'
	| 'error';

export interface ReadingP8ArticleView {
	id: string;
	title: string;
	sourceUrl: string | null;
	sections: ReadingP8Section[];
	wordCount: number;
}

export interface ReadingP8QuestionView {
	index: number;
	prompt: string;
}

export interface ReadingP8AnswerView {
	questionIndex: number;
	chosenSection: ReadingP8SectionKey;
	verdict: 'correct' | 'incorrect';
	correctSection: ReadingP8SectionKey;
	evidence: { section: ReadingP8SectionKey; quote: string };
}

export interface ReadingP8PageData {
	state: ReadingP8State;
	aiAvailable: boolean;
	article: ReadingP8ArticleView | null;
	questions: ReadingP8QuestionView[];
	answers: ReadingP8AnswerView[];
	/** Copia devuelta por `?/answer` (solo tras responder). */
	feedback: ReadingP8AnswerView | null;
}

interface ArticleRow {
	id: string;
	learner_id: string;
	fingerprint: string;
	title: string;
	source_url: string | null;
	sections: ReadingP8Section[];
	word_count: number;
}

interface SetRow {
	id: string;
	learner_id: string;
	article_id: string;
	status: 'ready' | 'failed';
	questions: ReadingP8Question[];
	generation_attempts: number;
	failure_code: string | null;
}

interface AnswerRow {
	question_index: number;
	chosen_section: ReadingP8SectionKey;
	verdict: 'correct' | 'incorrect';
	evidence_section: ReadingP8SectionKey;
	evidence_quote: string;
}

function sha256(value: string): string {
	return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function isArticleSection(value: unknown): value is ReadingP8Section {
	return (
		typeof value === 'object' &&
		value !== null &&
		READING_P8_SECTION_KEYS.includes((value as ReadingP8Section).key) &&
		typeof (value as ReadingP8Section).text === 'string'
	);
}

function articleView(row: ArticleRow): ReadingP8ArticleView {
	const sections = Array.isArray(row.sections) ? row.sections.filter(isArticleSection) : [];
	return {
		id: row.id,
		title: row.title,
		sourceUrl: row.source_url,
		sections,
		wordCount: row.word_count
	};
}

async function hasLlmTransfer(learnerId: string): Promise<boolean> {
	const result = await pool.query(
		`select 1 from identity.consents where user_id = $1 and kind = 'llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return (result.rowCount ?? 0) > 0;
}

/** Ids de tareas guiadas con práctica P8 en la app (Today). Solo read-03. */
export function listReadingP8TaskIds(): string[] {
	return [READING_P8_TASK_ID];
}

export function isReadingP8Task(taskId: string): boolean {
	return taskId === READING_P8_TASK_ID;
}

async function latestArticle(learnerId: string): Promise<ArticleRow | null> {
	const result = await pool.query<ArticleRow>(
		`select id, learner_id, fingerprint, title, source_url, sections, word_count
		   from content.practice_articles where learner_id = $1
		  order by created_at desc, id desc limit 1`,
		[learnerId]
	);
	return result.rows[0] ?? null;
}

async function getSet(learnerId: string, articleId: string): Promise<SetRow | null> {
	const result = await pool.query<SetRow>(
		`select id, learner_id, article_id, status, questions, generation_attempts, failure_code
		   from learner.reading_p8_sets where learner_id = $1 and article_id = $2 limit 1`,
		[learnerId, articleId]
	);
	return result.rows[0] ?? null;
}

async function getAnswers(setId: string): Promise<ReadingP8AnswerView[]> {
	const result = await pool.query<AnswerRow>(
		`select question_index, chosen_section, verdict, evidence_section, evidence_quote
		   from learner.reading_p8_answers where set_id = $1 order by question_index asc`,
		[setId]
	);
	return result.rows.map((row) => ({
		questionIndex: row.question_index,
		chosenSection: row.chosen_section,
		verdict: row.verdict,
		correctSection: row.evidence_section,
		evidence: { section: row.evidence_section, quote: row.evidence_quote }
	}));
}

/**
 * Guarda el artículo validado una sola vez por (learner, fingerprint). El
 * fingerprint excluye la URL (mismo artículo con otra URL → mismo artículo).
 */
export async function saveReadingP8Article(
	learnerId: string,
	input: ReadingP8ArticleInput
): Promise<{ article: ReadingP8ArticleView; created: boolean }> {
	const validated = validateReadingP8ArticleInput(input);
	if (!validated.ok) {
		throw new ReadingP8Error(
			validated.error === 'too_short'
				? 'article_too_short'
				: validated.error === 'too_long'
					? 'article_too_long'
					: validated.error === 'missing_section'
						? 'missing_section'
						: 'invalid_article',
			400
		);
	}
	const fingerprint = sha256(validated.fingerprintSource);
	const inserted = await pool.query<ArticleRow>(
		`insert into content.practice_articles (learner_id, fingerprint, title, source_url, sections, word_count)
		 values ($1, $2, $3, $4, $5::jsonb, $6)
		 on conflict (learner_id, fingerprint) do nothing
		 returning id, learner_id, fingerprint, title, source_url, sections, word_count`,
		[
			learnerId,
			fingerprint,
			validated.title,
			validated.sourceUrl,
			JSON.stringify(validated.sections),
			validated.wordCount
		]
	);
	if (inserted.rows[0]) return { article: articleView(inserted.rows[0]), created: true };
	const existing = await pool.query<ArticleRow>(
		`select id, learner_id, fingerprint, title, source_url, sections, word_count
		   from content.practice_articles where learner_id = $1 and fingerprint = $2 limit 1`,
		[learnerId, fingerprint]
	);
	if (!existing.rows[0]) throw new ReadingP8Error('article_save_failed', 500);
	return { article: articleView(existing.rows[0]), created: false };
}

/** Vista de la práctica: nunca incluye answerSection/evidence antes de responder. */
export async function getReadingP8Page(
	learnerId: string,
	taskId: string,
	options: { feedback?: ReadingP8AnswerView | null } = {}
): Promise<ReadingP8PageData | null> {
	if (!isReadingP8Task(taskId)) return null;
	const [article, aiAvailable] = await Promise.all([
		latestArticle(learnerId),
		hasLlmTransfer(learnerId)
	]);
	const base: ReadingP8PageData = {
		state: aiAvailable ? 'input' : 'consent',
		aiAvailable,
		article: article ? articleView(article) : null,
		questions: [],
		answers: [],
		feedback: options.feedback ?? null
	};
	if (!article) return base;
	const set = await getSet(learnerId, article.id);
	if (!set) return base;
	const answers = await getAnswers(set.id);
	if (set.status === 'failed') {
		return { ...base, state: 'generation_failed', answers };
	}
	const questions = (Array.isArray(set.questions) ? set.questions : [])
		.filter(
			(question): question is ReadingP8Question =>
				typeof question === 'object' &&
				question !== null &&
				typeof question.index === 'number' &&
				typeof question.prompt === 'string'
		)
		.map((question) => ({ index: question.index, prompt: question.prompt }));
	return {
		...base,
		state: answers.length > 0 || options.feedback ? 'feedback' : 'answering',
		questions,
		answers,
		feedback: options.feedback ?? null
	};
}

async function recordUsage(params: {
	learnerId: string;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string;
	usage: { promptTokens: number; completionTokens: number; totalTokens: number };
	latencyMs: number;
	attempts: number;
	status: 'ok' | 'error';
	errorCode: string | null;
	at: Date;
}): Promise<void> {
	await recordAiUsage({
		learnerId: params.learnerId,
		purpose: PURPOSE,
		provider: params.provider,
		model: params.model,
		promptVersion: params.promptVersion,
		rubricVersion: null,
		promptTokens: params.usage.promptTokens,
		completionTokens: params.usage.completionTokens,
		totalTokens: params.usage.totalTokens,
		costUsd: estimateLlmCostUsd({
			provider: params.provider,
			model: params.model,
			promptTokens: params.usage.promptTokens,
			completionTokens: params.usage.completionTokens,
			at: params.at
		}),
		latencyMs: params.latencyMs,
		attempts: params.attempts,
		status: params.status,
		errorCode: params.errorCode,
		at: params.at
	}).catch(() => undefined);
}

type GeneratedAttempt =
	| { ok: true; questions: ReadingP8Question[] }
	| { ok: false; errorCode: string };

async function generateOnce(
	learnerId: string,
	article: ReadingP8ArticleView,
	attempt: number
): Promise<GeneratedAttempt> {
	const prompt = loadReadingP8Prompt();
	if (!prompt) return { ok: false, errorCode: 'prompt_unavailable' };
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const startedAt = Date.now();
	const zero = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
	if (fake) {
		const profile = (process.env.READING_P8_FAKE ?? '').trim().toLowerCase();
		let raw: unknown;
		if (profile === 'invalid') raw = { questions: [] };
		else if (profile === 'error') raw = null;
		else raw = fakeReadingP8Output({ title: article.title, sections: article.sections });
		const validated = validateReadingP8Output(raw, article.sections);
		await recordUsage({
			learnerId,
			provider: 'fake',
			model: 'fake',
			promptVersion: prompt.promptVersion,
			usage: zero,
			latencyMs: Date.now() - startedAt,
			attempts: attempt,
			status: validated.ok ? 'ok' : 'error',
			errorCode: validated.ok ? null : 'reading_p8_invalid',
			at: new Date()
		});
		return validated.ok
			? { ok: true, questions: validated.questions }
			: { ok: false, errorCode: 'reading_p8_invalid' };
	}
	const rendered = buildReadingP8Prompt(prompt.template, {
		title: article.title,
		sections: article.sections
	});
	const at = new Date();
	try {
		const client = createDeepSeekClient({ config });
		const result = await client.completeJson<unknown>({
			purpose: PURPOSE,
			messages: [
				{
					role: 'system',
					content: 'You are an experienced C1 Advanced Reading Part 8 item writer. Reply only with JSON.'
				},
				{ role: 'user', content: rendered }
			],
			temperature: prompt.temperature,
			timeoutMs: 15_000,
			maxRetries: 0,
			maxInvalidRetries: 0,
			validate: (data) => ({ ok: true, value: data })
		});
		const validated = validateReadingP8Output(result.data, article.sections);
		await recordUsage({
			learnerId,
			provider: result.provider,
			model: result.model,
			promptVersion: prompt.promptVersion,
			usage: result.usage,
			latencyMs: result.latencyMs,
			attempts: attempt,
			status: validated.ok ? 'ok' : 'error',
			errorCode: validated.ok ? null : 'reading_p8_invalid',
			at
		});
		return validated.ok
			? { ok: true, questions: validated.questions }
			: { ok: false, errorCode: 'reading_p8_invalid' };
	} catch {
		await recordUsage({
			learnerId,
			provider: 'deepseek',
			model: config.model ?? 'deepseek',
			promptVersion: prompt.promptVersion,
			usage: zero,
			latencyMs: Date.now() - startedAt,
			attempts: attempt,
			status: 'error',
			errorCode: 'reading_p8_provider_error',
			at
		});
		return { ok: false, errorCode: 'reading_p8_provider_error' };
	}
}

/**
 * `?/generate`: valida artículo → consentimiento (si no, no guarda ni llama) →
 * guarda/reutiliza artículo (fingerprint) → set ready/failed. Un reintento;
 * si falla, set `failed` sin preguntas inventadas. Un set `ready` es idempotente.
 */
export async function generateReadingP8(
	learnerId: string,
	input: ReadingP8ArticleInput
): Promise<{ article: ReadingP8ArticleView; set: SetRow }> {
	const validated = validateReadingP8ArticleInput(input);
	if (!validated.ok) {
		throw new ReadingP8Error(
			validated.error === 'too_short'
				? 'article_too_short'
				: validated.error === 'too_long'
					? 'article_too_long'
					: validated.error === 'missing_section'
						? 'missing_section'
						: 'invalid_article',
			400
		);
	}
	if (!(await hasLlmTransfer(learnerId))) throw new ReadingP8Error('not_authorized', 403);
	const { article } = await saveReadingP8Article(learnerId, input);
	const existing = await getSet(learnerId, article.id);
	if (existing && existing.status === 'ready') return { article, set: existing };

	let lastError = 'reading_p8_generation_failed';
	let questions: ReadingP8Question[] | null = null;
	let attempts = 0;
	for (let attempt = 1; attempt <= 2; attempt += 1) {
		attempts = attempt;
		const generated = await generateOnce(learnerId, article, attempt);
		if (generated.ok) {
			questions = generated.questions;
			break;
		}
		lastError = generated.errorCode;
	}
	const status = questions ? 'ready' : 'failed';
	const failureCode = questions ? null : lastError || FAILURE_CODE;
	const upserted = await pool.query<SetRow>(
		`insert into learner.reading_p8_sets
		 (learner_id, article_id, status, questions, generation_attempts, failure_code)
		 values ($1, $2, $3, $4::jsonb, $5, $6)
		 on conflict (learner_id, article_id) do update set
		   status = excluded.status,
		   questions = excluded.questions,
		   generation_attempts = excluded.generation_attempts,
		   failure_code = excluded.failure_code,
		   updated_at = now()
		 returning id, learner_id, article_id, status, questions, generation_attempts, failure_code`,
		[
			learnerId,
			article.id,
			status,
			JSON.stringify(questions ?? []),
			attempts,
			failureCode
		]
	);
	const set = upserted.rows[0];
	if (!set) throw new ReadingP8Error('generation_failed', 500);
	return { article, set };
}

function subskillForQuestion(questionIndex: number): 'RUE8.DETAIL' | 'RUE8.SPECIFIC' {
	// Regla determinista (índice 1-based): impares → DETAIL (detalle puntual),
	// pares → SPECIFIC (información específica). Sin ambigüedad; 5 y 5.
	return questionIndex % 2 === 1 ? 'RUE8.DETAIL' : 'RUE8.SPECIFIC';
}

/**
 * `?/answer`: corrige por sección (determinista), registra Attempt RUE8 y
 * respuesta; idempotente por (set, pregunta). La evidencia solo se devuelve
 * aquí tras responder. Sin FSRS/ReviewLog/estimación/H-411.
 */
export async function answerReadingP8(
	learnerId: string,
	taskId: string,
	input: {
		questionIndex: number;
		chosenSection: string;
		attemptId: string;
	}
): Promise<ReadingP8AnswerView> {
	if (!isReadingP8Task(taskId)) throw new ReadingP8Error('not_found', 404);
	const questionIndex = Number(input.questionIndex);
	if (!Number.isInteger(questionIndex) || questionIndex < 1 || questionIndex > 10) {
		throw new ReadingP8Error('invalid_question', 400);
	}
	const chosenSection = input.chosenSection;
	if (!READING_P8_SECTION_KEYS.includes(chosenSection as ReadingP8SectionKey)) {
		throw new ReadingP8Error('invalid_answer', 400);
	}
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new ReadingP8Error('invalid_attempt', 400);
	const article = await latestArticle(learnerId);
	if (!article) throw new ReadingP8Error('not_ready', 409);
	const set = await getSet(learnerId, article.id);
	if (!set || set.status !== 'ready') throw new ReadingP8Error('not_ready', 409);
	const questions = Array.isArray(set.questions) ? set.questions : [];
	const question = questions.find((candidate) => candidate.index === questionIndex);
	if (!question) throw new ReadingP8Error('invalid_question', 400);

	const existing = await pool.query<AnswerRow>(
		`select question_index, chosen_section, verdict, evidence_section, evidence_quote
		   from learner.reading_p8_answers where set_id = $1 and question_index = $2 limit 1`,
		[set.id, questionIndex]
	);
	if (existing.rows[0]) {
		const row = existing.rows[0];
		return {
			questionIndex: row.question_index,
			chosenSection: row.chosen_section,
			verdict: row.verdict,
			correctSection: row.evidence_section,
			evidence: { section: row.evidence_section, quote: row.evidence_quote }
		};
	}
	const priorAttempt = await pool.query(
		'select 1 from learner.reading_p8_answers where attempt_id = $1 limit 1',
		[attemptId]
	);
	if ((priorAttempt.rowCount ?? 0) > 0) throw new ReadingP8Error('duplicate_attempt', 409);

	const correct = chosenSection === question.answerSection;
	const verdict: 'correct' | 'incorrect' = correct ? 'correct' : 'incorrect';
	const subskill = subskillForQuestion(questionIndex);
	const examTarget = createExamTarget({ examPart: 'RUE8', subskills: [subskill] });
	const now = new Date();
	const client = await pool.connect();
	try {
		await client.query('begin');
		const lock = await client.query(
			'select id from learner.reading_p8_sets where id = $1 for update',
			[set.id]
		);
		if ((lock.rowCount ?? 0) === 0) throw new ReadingP8Error('not_ready', 409);
		const already = await client.query(
			'select question_index, chosen_section, verdict, evidence_section, evidence_quote from learner.reading_p8_answers where set_id = $1 and question_index = $2',
			[set.id, questionIndex]
		);
		if (already.rows[0]) {
			await client.query('rollback');
			const row = already.rows[0] as AnswerRow;
			return {
				questionIndex: row.question_index,
				chosenSection: row.chosen_section,
				verdict: row.verdict,
				correctSection: row.evidence_section,
				evidence: { section: row.evidence_section, quote: row.evidence_quote }
			};
		}
		await client.query(
			`insert into learner.attempts
			 (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part,
			  subskill_codes, verb, response, result, occurred_at, received_at, exam_item_id,
			  family, clock_skew)
			 values ($1, $2, null, null, 'reading_p8', 'receptive', $3, $4, 'answer', $5::jsonb, $6::jsonb,
			  $7, $7, null, null, false)`,
			[
				attemptId,
				learnerId,
				examTarget.examPart,
				examTarget.subskills,
				JSON.stringify({ questionIndex, chosenSection }),
				JSON.stringify({ correct, verdict }),
				now
			]
		);
		await client.query(
			`insert into learner.reading_p8_answers
			 (set_id, question_index, attempt_id, chosen_section, verdict, evidence_section, evidence_quote, answered_at)
			 values ($1, $2, $3, $4, $5, $6, $7, $8)`,
			[
				set.id,
				questionIndex,
				attemptId,
				chosenSection,
				verdict,
				question.evidence.section,
				question.evidence.quote,
				now
			]
		);
		await client.query('commit');
		return {
			questionIndex,
			chosenSection: chosenSection as ReadingP8SectionKey,
			verdict,
			correctSection: question.evidence.section,
			evidence: { section: question.evidence.section, quote: question.evidence.quote }
		};
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		if (error instanceof ReadingP8Error) throw error;
		const already = await pool.query<AnswerRow>(
			`select question_index, chosen_section, verdict, evidence_section, evidence_quote from learner.reading_p8_answers where set_id = $1 and question_index = $2`,
			[set.id, questionIndex]
		);
		if (already.rows[0]) {
			const row = already.rows[0];
			return {
				questionIndex: row.question_index,
				chosenSection: row.chosen_section,
				verdict: row.verdict,
				correctSection: row.evidence_section,
				evidence: { section: row.evidence_section, quote: row.evidence_quote }
			};
		}
		throw error;
	} finally {
		client.release();
	}
}

/** Cuenta de palabras de una sección para la UI (`{n} words`). */
export function articleWordCount(sections: Array<{ text: string }>): number {
	return sections.reduce((sum, section) => sum + countWords(section.text), 0);
}

export { READING_P8_LIMITS };
