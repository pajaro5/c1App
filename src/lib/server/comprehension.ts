/**
 * H-501 · Preguntas del capítulo (`lectura-escritura.md` §3; CU-32/CU-42).
 *
 * - Generación síncrona con `comprehension-v1` (2–3 literales, 2 inferencia
 *   Reading Part 5, 1 crítica); reordenar 4–5 párrafos (Reading Part 7) se
 *   añade de forma determinista en pasajes largos (≥1200 palabras, ≥4
 *   párrafos). El flujo 1b (Reading Part 6) queda fuera de H-501: el
 *   `ExamTarget` de la historia es Reading 5/7/8 y no hay prompt de Part 6.
 * - Validador RN-16: evidencia literal en el pasaje + segundo respondedor
 *   ciego sin clave (`comprehension-check-v1`); RN-17: 12-gramas. Se regenera
 *   una sola vez lo que falta; con <3 válidas se registra
 *   `comprehension_generation_failed` y se ofrece el banco.
 * - Respuestas: inferencia y reordenar deterministas; literales las corrige
 *   el LLM (`grade_literal`); crítica no se puntúa (follow-up + contraarg).
 *   Cada respuesta es un `Attempt` con `ExamTarget`; las preguntas son
 *   práctica sin tiempo, así que no mueven la estimación de Reading (sí
 *   dejan el intento con sus subdestrezas para el dominio).
 * - El pasaje es privado (ADR-010): solo viaja al LLM con `llm_transfer`;
 *   la vista de la página nunca envía claves/evidencia antes de responder.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { createExamTarget } from './modules/activities/domain/exam-target';
import type { LlmPurpose } from './ports/ai';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BANK_HREF = '/app/practice/session';
const FAILURE_CODE = 'comprehension_generation_failed';
const TARGET_COUNTS = { literal: 2, inference: 2, critical: 1 } as const;
const LONG_PASSAGE_WORDS = 1200;

export class ComprehensionError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'ComprehensionError';
		this.code = code;
		this.status = status;
	}
}

export type ComprehensionQuestionType = 'literal' | 'inference' | 'critical' | 'reorder';
export type ComprehensionVerdict = 'correct' | 'partial' | 'incorrect' | 'ungraded';

interface StoredQuestion {
	id: string;
	type: ComprehensionQuestionType;
	stem: string;
	answerKey: string;
	evidence: string[];
	examTarget: string;
	options?: string[];
	why?: string;
	followUp?: string;
	counterpoint?: string;
	paragraphs?: Array<{ id: string; text: string }>;
}

interface DiscardedQuestion {
	index: number;
	type?: string;
	reasons: string[];
}

interface RawQuestion {
	type: ComprehensionQuestionType;
	stem: string;
	options?: string[];
	answer_key?: string;
	evidence?: string[];
	exam_target?: string;
	why?: string;
	follow_up?: string;
	counterpoint?: string;
}

interface SetRow {
	id: string;
	passage_hash: string;
	status: 'ready' | 'failed';
	questions: StoredQuestion[];
	discarded: DiscardedQuestion[];
	generation_attempts: number;
	failure_code: string | null;
}

export interface ComprehensionQuestionView {
	index: number;
	type: ComprehensionQuestionType;
	stem: string;
	examLabel: string;
	options?: string[];
	paragraphs?: Array<{ id: string; text: string }>;
}

export interface ComprehensionAnswerView {
	questionIndex: number;
	verdict: ComprehensionVerdict;
	answer: string;
	evidence: string[];
	explanation: string;
	followUp?: string;
	counterpoint?: string;
	correctOrder?: string[];
}

export interface ComprehensionData {
	chapter: { id: string; bookId: string; number: number; title: string | null };
	state: 'needs_consent' | 'needs_generation' | 'ready' | 'failed';
	questions: ComprehensionQuestionView[];
	answers: ComprehensionAnswerView[];
	bankHref: string;
}

export type ComprehensionPageResult =
	| { kind: 'not_found' }
	| { kind: 'not_finished'; chapterId: string; bookId: string }
	| { kind: 'ok'; data: ComprehensionData };

interface ChapterContext {
	bookId: string;
	chapterId: string;
	number: number;
	title: string | null;
	passage: string;
}

function sha256(value: string): string {
	return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

async function chapterContext(
	learnerId: string,
	bookId: string,
	chapterId: string
): Promise<ChapterContext | null> {
	if (!UUID_RE.test(bookId) || !UUID_RE.test(chapterId)) return null;
	const chapter = await getContent().reading.getChapter(learnerId, chapterId);
	if (!chapter || chapter.bookId !== bookId) return null;
	const passage = chapter.passage.trim();
	if (passage.length === 0) return null;
	return {
		bookId,
		chapterId,
		number: chapter.number,
		title: chapter.title,
		passage
	};
}

async function chapterFinished(learnerId: string, chapterId: string): Promise<boolean> {
	const result = await pool.query(
		`select 1 from learner.chapter_finishes
		 where learner_id = $1 and chapter_id = $2 limit 1`,
		[learnerId, chapterId]
	);
	return (result.rowCount ?? 0) > 0;
}

async function hasLlmTransfer(learnerId: string): Promise<boolean> {
	const result = await pool.query(
		`select 1 from identity.consents
		 where user_id = $1 and kind = 'llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return (result.rowCount ?? 0) > 0;
}

async function getSet(learnerId: string, chapterId: string): Promise<SetRow | null> {
	const result = await pool.query<SetRow>(
		`select id, passage_hash, status, questions, discarded, generation_attempts, failure_code
		 from learner.comprehension_sets
		 where learner_id = $1 and chapter_id = $2`,
		[learnerId, chapterId]
	);
	return result.rows[0] ?? null;
}

function toQuestionView(question: StoredQuestion, index: number): ComprehensionQuestionView {
	const view: ComprehensionQuestionView = {
		index,
		type: question.type,
		stem: question.stem,
		examLabel: examLabelFor(question.type)
	};
	if (question.type === 'inference') view.options = question.options ?? [];
	if (question.type === 'reorder') view.paragraphs = question.paragraphs ?? [];
	return view;
}

function examLabelFor(type: ComprehensionQuestionType): string {
	if (type === 'inference') return 'Reading · Part 5';
	if (type === 'literal') return 'Reading · Part 8';
	if (type === 'reorder') return 'Reading · Part 7';
	return 'Writing · practice';
}

interface AnswerRow {
	question_index: number;
	answer: string;
	verdict: ComprehensionVerdict;
	evidence: string[];
	explanation: string;
	follow_up: string | null;
	counterpoint: string | null;
	correct_order: string[] | null;
}

async function getAnswers(setId: string): Promise<AnswerRow[]> {
	const result = await pool.query<AnswerRow>(
		`select question_index, answer, verdict, evidence, explanation, follow_up, counterpoint, correct_order
		 from learner.comprehension_answers where set_id = $1 order by question_index`,
		[setId]
	);
	return result.rows;
}

function toAnswerView(row: AnswerRow): ComprehensionAnswerView {
	const view: ComprehensionAnswerView = {
		questionIndex: row.question_index,
		verdict: row.verdict,
		answer: row.answer,
		evidence: Array.isArray(row.evidence) ? row.evidence : [],
		explanation: row.explanation
	};
	if (row.follow_up) view.followUp = row.follow_up;
	if (row.counterpoint) view.counterpoint = row.counterpoint;
	if (Array.isArray(row.correct_order)) view.correctOrder = row.correct_order;
	return view;
}

/** Load de `/app/read/[bookId]/[chapterId]/questions` (sin LLM ni escrituras). */
export async function getComprehensionPage(
	learnerId: string,
	bookId: string,
	chapterId: string
): Promise<ComprehensionPageResult> {
	const context = await chapterContext(learnerId, bookId, chapterId);
	if (!context) return { kind: 'not_found' };
	if (!(await chapterFinished(learnerId, chapterId))) {
		return { kind: 'not_finished', chapterId, bookId };
	}
	const chapter = {
		id: context.chapterId,
		bookId: context.bookId,
		number: context.number,
		title: context.title
	};
	const base: ComprehensionData = {
		chapter,
		state: 'needs_generation',
		questions: [],
		answers: [],
		bankHref: BANK_HREF
	};
	if (!(await hasLlmTransfer(learnerId))) {
		// Encargo tanda 2: sin `llm_transfer` no es un problema de conexión; la
		// UI pide activar AI feedback (enlace a `/consent/llm?returnTo=…`).
		return { kind: 'ok', data: { ...base, state: 'needs_consent' } };
	}
	const hash = sha256(context.passage);
	const set = await getSet(learnerId, chapterId);
	if (!set || set.passage_hash !== hash) {
		return { kind: 'ok', data: base };
	}
	if (set.status === 'failed') {
		return { kind: 'ok', data: { ...base, state: 'failed' } };
	}
	const questions = Array.isArray(set.questions) ? set.questions : [];
	const answers = (await getAnswers(set.id)).map(toAnswerView);
	return {
		kind: 'ok',
		data: {
			...base,
			state: 'ready',
			questions: questions.map((question, index) => toQuestionView(question, index)),
			answers
		}
	};
}

/* ------------------------------------------------------------------ */
/* Fake determinista (AI_MODE=fake; sin red ni claves reales)          */
/* ------------------------------------------------------------------ */

function passageSentences(passage: string): string[] {
	const matches = passage.match(/[^.!?\n]+[.!?]+/g) ?? [];
	const sentences = matches.map((sentence) => sentence.trim()).filter((sentence) => sentence.length >= 3);
	if (sentences.length > 0) return sentences;
	return [passage.slice(0, 300)];
}

function clip(text: string, max: number): string {
	return text.length <= max ? text : text.slice(0, max);
}

function fakeGeneration(passage: string, attempt: number): RawQuestion[] {
	const sentences = passageSentences(passage);
	const first = clip(sentences[0] ?? passage.slice(0, 300), 300);
	const second = clip(sentences[1] ?? sentences[0] ?? passage.slice(0, 300), 300);
	const third = clip(sentences[2] ?? sentences[1] ?? sentences[0] ?? passage.slice(0, 300), 300);
	const fail = passage.includes('H501_FAIL');
	const discardOnce = passage.includes('H501_DISCARD_ONCE') && attempt === 1;
	const discardAlways = passage.includes('H501_ALWAYS_DISCARD');
	const markFirst = discardOnce || discardAlways;
	const markSecond = discardAlways;
	const badEvidence = fail ? 'This span does not appear in the passage.' : '';
	return [
		{
			type: 'literal',
			stem: 'What is the first detail the passage gives about its main topic?',
			answer_key: first,
			evidence: fail ? [badEvidence] : [first],
			exam_target: 'RUE8.DETAIL'
		},
		{
			type: 'literal',
			stem: 'What second detail does the passage add about the topic?',
			answer_key: second,
			evidence: fail ? [badEvidence] : [second],
			exam_target: 'RUE8.SPECIFIC'
		},
		...(fail
			? []
			: [
					{
						type: 'literal' as const,
						stem: 'Which further point does the passage make?',
						answer_key: third,
						evidence: [third],
						exam_target: 'RUE8.DETAIL'
					}
				]),
		{
			type: 'inference',
			stem: `${markFirst ? 'H501_BLIND_MISMATCH ' : ''}What is the writer's attitude in the first part?`,
			options: ['A calm refusal', 'B cautious hope', 'C open anger', 'D complete indifference'],
			answer_key: 'B',
			why: 'The writer describes a small positive step without promising success.',
			evidence: fail ? [badEvidence] : [first],
			exam_target: 'RUE5.OPINION'
		},
		{
			type: 'inference',
			stem: `${markSecond ? 'H501_BLIND_MISMATCH ' : ''}What does the passage suggest about the change?`,
			options: ['A It is unnecessary', 'B It is already complete', 'C It needs time to develop', 'D It will never work'],
			answer_key: 'C',
			why: 'The passage says the change is gradual and unfinished.',
			evidence: fail ? [badEvidence] : [second],
			exam_target: 'RUE5.IMPLIC'
		},
		{
			type: 'critical',
			stem: 'Which idea in the passage is most convincing to you, and why?',
			follow_up: 'What evidence from the passage would change your mind?',
			counterpoint: 'Another reader might give more weight to a different idea in the passage.',
			evidence: fail ? [badEvidence] : [first],
			exam_target: 'W1.CONTENT'
		}
	];
}

function fakeBlindResults(questions: StoredQuestion[]): {
	schema_version: 'comprehension-check-v1';
	mode: 'blind_answer';
	results: Array<{
		question_index: number;
		choice: 'A' | 'B' | 'C' | 'D';
		evidence: string;
		reason: string;
	}>;
} {
	const results = questions.map((question, index) => {
		const key = (question.answerKey || 'B') as 'A' | 'B' | 'C' | 'D';
		const wrong = key === 'C' ? 'D' : 'C';
		const marked = question.stem.includes('H501_BLIND_MISMATCH');
		return {
			question_index: index,
			choice: marked ? wrong : key,
			evidence: question.evidence[0] ?? '',
			reason: marked ? 'The passage points to a different option.' : 'The passage supports this option.'
		};
	});
	return { schema_version: 'comprehension-check-v1', mode: 'blind_answer', results };
}

function normalizeWords(text: string): string[] {
	return text
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9\s]/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
}

function fakeGrade(question: StoredQuestion, answer: string): {
	verdict: 'correct' | 'partial' | 'incorrect';
	evidence: string;
	reason: string;
} {
	const answerWords = normalizeWords(answer);
	const keyWords = normalizeWords(question.answerKey);
	const significantKey = keyWords.filter((word) => word.length >= 5);
	const shared = significantKey.filter((word) => answerWords.includes(word));
	const normalizedAnswer = answerWords.join(' ');
	const normalizedKey = keyWords.join(' ');
	let verdict: 'correct' | 'partial' | 'incorrect' = 'incorrect';
	if (normalizedAnswer.length > 0 && normalizedAnswer === normalizedKey) {
		verdict = 'correct';
	} else if (shared.length >= 2 && shared.length >= Math.ceil(significantKey.length / 2)) {
		verdict = 'partial';
	}
	return {
		verdict,
		evidence: question.evidence[0] ?? '',
		reason:
			verdict === 'correct'
				? 'Your answer matches the key idea.'
				: verdict === 'partial'
					? 'Your answer is on the right track but misses part of the key idea.'
					: 'Your answer does not match the key idea in the passage.'
	};
}

/* ------------------------------------------------------------------ */
/* Generación y validación RN-16/RN-17                                 */
/* ------------------------------------------------------------------ */

async function recordUsage(params: {
	learnerId: string;
	purpose: LlmPurpose;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string | null;
	usage: { promptTokens: number; completionTokens: number; totalTokens: number };
	latencyMs: number;
	attempts: number;
	at: Date;
}): Promise<void> {
	await recordAiUsage({
		learnerId: params.learnerId,
		purpose: params.purpose,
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
		status: 'ok',
		errorCode: null,
		at: params.at
	}).catch(() => undefined);
}

interface GeneratedRaw {
	questions: RawQuestion[];
	invalid: DiscardedQuestion[];
	discarded: DiscardedQuestion[];
	error?: string;
}

async function generateRaw(
	learnerId: string,
	passage: string,
	attempt: number
): Promise<GeneratedRaw> {
	const content = getContent().comprehension;
	const rendered = await content.renderGeneratePrompt({ passage });
	if (!rendered) throw new ComprehensionError('generation_unavailable', 503);
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	let rawOutput: unknown;
	if (fake) {
		rawOutput = {
			schema_version: 'comprehension-v1',
			questions: fakeGeneration(passage, attempt)
		};
	} else {
		const client = createDeepSeekClient({ config });
		const at = new Date();
		try {
			const result = await client.completeJson<unknown>({
				purpose: 'comprehension',
				messages: [
					{
						role: 'system',
						content:
							'You are an experienced C1 Advanced tutor writing reading comprehension questions. Reply only with JSON.'
					},
					{ role: 'user', content: rendered.prompt }
				],
				temperature: rendered.temperature,
				timeoutMs: 20_000,
				maxRetries: 0,
				maxInvalidRetries: 0,
				validate: (data) => ({ ok: true, value: data })
			});
			rawOutput = result.data;
			await recordUsage({
				learnerId,
				purpose: 'comprehension',
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				usage: result.usage,
				latencyMs: result.latencyMs,
				attempts: result.attempts,
				at
			});
		} catch {
			// Un fallo de red/JSON se trata como salida inválida: se regenera una
			// vez y, si tampoco sale, se ofrece el banco.
			return { questions: [], invalid: [], discarded: [], error: 'provider_error' };
		}
	}
	const parsed = content.parseComprehensionOutput({ output: rawOutput, passage });
	const invalid = parsed.invalid.map((entry) => ({
		index: entry.index,
		reasons: entry.reasons
	}));
	return {
		questions: parsed.questions ?? [],
		invalid,
		discarded: []
	};
}

function normalizeRawQuestion(raw: RawQuestion): StoredQuestion {
	const base: StoredQuestion = {
		id: '',
		type: raw.type,
		stem: raw.stem,
		answerKey: raw.answer_key ?? '',
		evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
		examTarget: raw.exam_target ?? ''
	};
	if (raw.type === 'inference') {
		base.options = raw.options ?? [];
		base.why = raw.why ?? '';
	}
	if (raw.type === 'literal') {
		base.answerKey = raw.answer_key ?? '';
	}
	if (raw.type === 'critical') {
		base.followUp = raw.follow_up ?? '';
		base.counterpoint = raw.counterpoint ?? '';
	}
	return base;
}

async function blindCheck(
	learnerId: string,
	passage: string,
	inferences: StoredQuestion[]
): Promise<{ ok: boolean; choices: Array<{ choice: string; evidence: string }> }> {
	if (inferences.length === 0) return { ok: true, choices: [] };
	const content = getContent().comprehension;
	const questionsText = JSON.stringify(
		inferences.map((question, index) => ({
			question_index: index,
			stem: question.stem,
			options: (question.options ?? []).map((text, optionIndex) => ({
				key: String.fromCharCode(65 + optionIndex),
				text
			}))
		}))
	);
	const rendered = await content.renderCheckPrompt({
		mode: 'blind_answer',
		questions: questionsText,
		passage,
		learnerAnswer: ''
	});
	if (!rendered) throw new ComprehensionError('generation_unavailable', 503);
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	let output: unknown;
	if (fake) {
		output = fakeBlindResults(inferences);
	} else {
		const client = createDeepSeekClient({ config });
		const at = new Date();
		try {
			const result = await client.completeJson<unknown>({
				purpose: 'comprehension_check',
				messages: [
					{
						role: 'system',
						content: 'You are an experienced C1 Advanced tutor checking reading questions. Reply only with JSON.'
					},
					{ role: 'user', content: rendered.prompt }
				],
				temperature: rendered.temperature,
				timeoutMs: 20_000,
				maxRetries: 0,
				maxInvalidRetries: 0,
				validate: (data) => ({ ok: true, value: data })
			});
			output = result.data;
			await recordUsage({
				learnerId,
				purpose: 'comprehension_check',
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				usage: result.usage,
				latencyMs: result.latencyMs,
				attempts: result.attempts,
				at
			});
		} catch {
			return { ok: false, choices: [] };
		}
	}
	const validated = content.validateCheckOutput({ output, mode: 'blind_answer' });
	if (!validated.ok) return { ok: false, choices: [] };
	const results = validated.output.results;
	const byIndex = new Map<number, { choice: string; evidence: string }>();
	for (const result of results) {
		if (result.question_index === undefined || result.choice === undefined) continue;
		byIndex.set(result.question_index, {
			choice: result.choice,
			evidence: result.evidence ?? ''
		});
	}
	const choices: Array<{ choice: string; evidence: string }> = [];
	for (let index = 0; index < inferences.length; index += 1) {
		const found = byIndex.get(index);
		if (!found) return { ok: false, choices: [] };
		choices.push(found);
	}
	return { ok: true, choices };
}

function validTypesAndCounts(questions: StoredQuestion[]): Record<'literal' | 'inference' | 'critical', number> {
	const counts = { literal: 0, inference: 0, critical: 0 };
	for (const question of questions) {
		if (question.type === 'literal' || question.type === 'inference' || question.type === 'critical') {
			counts[question.type] += 1;
		}
	}
	return counts;
}

function missingCounts(counts: Record<'literal' | 'inference' | 'critical', number>): {
	literal: number;
	inference: number;
	critical: number;
} {
	return {
		literal: Math.max(0, TARGET_COUNTS.literal - counts.literal),
		inference: Math.max(0, TARGET_COUNTS.inference - counts.inference),
		critical: Math.max(0, TARGET_COUNTS.critical - counts.critical)
	};
}

interface CoreResult {
	questions: StoredQuestion[];
	discarded: DiscardedQuestion[];
	attempts: number;
	validCount: number;
}

async function generateCore(learnerId: string, passage: string): Promise<CoreResult> {
	const discarded: DiscardedQuestion[] = [];
	let valid: StoredQuestion[] = [];
	let attempts = 0;
	for (let attempt = 1; attempt <= 2; attempt += 1) {
		attempts = attempt;
		const raw = await generateRaw(learnerId, passage, attempt);
		if (raw.error) {
			discarded.push({ index: -1, reasons: [raw.error] });
			continue;
		}
		for (const entry of raw.invalid) {
			discarded.push({ index: entry.index, reasons: entry.reasons });
		}
		const normalized = raw.questions.map(normalizeRawQuestion);
		const invalidTypes = raw.questions
			.filter((question) => question.type !== 'literal' && question.type !== 'inference' && question.type !== 'critical')
			.map((question) => ({
				index: -1,
				type: String(question.type),
				reasons: ['unexpected_question_type']
			}));
		discarded.push(...invalidTypes);
		const core = normalized.filter(
			(question) => question.type === 'literal' || question.type === 'inference' || question.type === 'critical'
		);
		// Blind second responder only for inference questions.
		const inferenceCandidates = core.filter((question) => question.type === 'inference');
		let inferenceValid: boolean[] = inferenceCandidates.map(() => true);
		if (inferenceCandidates.length > 0) {
			try {
				const blind = await blindCheck(learnerId, passage, inferenceCandidates);
				if (!blind.ok) {
					inferenceValid = inferenceCandidates.map(() => false);
				} else {
					inferenceValid = inferenceCandidates.map((question, index) => {
						const result = blind.choices[index];
						return Boolean(result && result.choice === question.answerKey);
					});
				}
			} catch {
				inferenceValid = inferenceCandidates.map(() => false);
			}
		}
		let inferenceCursor = 0;
		const accepted: StoredQuestion[] = [];
		for (const question of core) {
			if (question.type === 'inference') {
				const ok = inferenceValid[inferenceCursor] ?? false;
				inferenceCursor += 1;
				if (!ok) {
					discarded.push({ index: -1, type: 'inference', reasons: ['blind_answer_mismatch'] });
					continue;
				}
			}
			accepted.push(question);
		}
		if (attempt === 1) {
			valid = accepted;
			const missing = missingCounts(validTypesAndCounts(valid));
			if (missing.literal === 0 && missing.inference === 0 && missing.critical === 0) break;
			continue;
		}
		// Segunda generación: sólo se añade lo que falta por tipo; nunca se
		// duplica una pregunta ya aceptada.
		const missing = missingCounts(validTypesAndCounts(valid));
		const known = new Set(valid.map((question) => `${question.type}:${question.stem}`));
		for (const question of accepted) {
			if (question.type !== 'literal' && question.type !== 'inference' && question.type !== 'critical') continue;
			if (missing[question.type] <= 0) continue;
			const key = `${question.type}:${question.stem}`;
			if (known.has(key)) continue;
			known.add(key);
			valid.push(question);
			missing[question.type] -= 1;
		}
		break;
	}
	valid = valid.map((question, index) => ({ ...question, id: `q${index}` }));
	return {
		questions: valid,
		discarded,
		attempts,
		validCount: valid.length
	};
}

function reorderQuestion(passage: string): StoredQuestion | null {
	const words = passage.trim().split(/\s+/).filter(Boolean).length;
	if (words < LONG_PASSAGE_WORDS) return null;
	const paragraphs = passage
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter((paragraph) => paragraph.length > 0);
	if (paragraphs.length < 4) return null;
	const chosen = paragraphs.slice(0, Math.min(5, paragraphs.length));
	const ids = chosen.map((_, index) => `p${index}`);
	const shuffled = seededShuffle(ids, sha256(passage));
	if (shuffled.join(',') === ids.join(',')) {
		shuffled.push(shuffled.shift() as string);
	}
	const byId = new Map(ids.map((id, index) => [id, { id, text: chosen[index] }]));
	return {
		id: '',
		type: 'reorder',
		stem: 'Put the paragraphs in the order they appear in the passage.',
		answerKey: ids.join(','),
		evidence: [],
		examTarget: 'RUE7.ORG',
		paragraphs: shuffled.map((id) => byId.get(id) as { id: string; text: string })
	};
}

function seededShuffle<T>(items: T[], seed: string): T[] {
	const copy = [...items];
	let state = 2166136261;
	for (let index = 0; index < seed.length; index += 1) {
		state ^= seed.charCodeAt(index);
		state = Math.imul(state, 16777619) >>> 0;
	}
	const next = (): number => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		state >>>= 0;
		return state;
	};
	for (let index = copy.length - 1; index > 0; index -= 1) {
		const swap = next() % (index + 1);
		[copy[index], copy[swap]] = [copy[swap], copy[index]];
	}
	return copy;
}

interface BuiltSet {
	status: 'ready' | 'failed';
	questions: StoredQuestion[];
	discarded: DiscardedQuestion[];
	attempts: number;
	failureCode: string | null;
}

async function buildSet(learnerId: string, passage: string): Promise<BuiltSet> {
	const core = await generateCore(learnerId, passage);
	if (core.validCount < 3) {
		return {
			status: 'failed',
			questions: core.questions,
			discarded: core.discarded,
			attempts: core.attempts,
			failureCode: FAILURE_CODE
		};
	}
	const questions = [...core.questions];
	const reorder = reorderQuestion(passage);
	if (reorder) questions.push(reorder);
	return {
		status: 'ready',
		questions: questions.map((question, index) => ({ ...question, id: `q${index}` })),
		discarded: core.discarded,
		attempts: core.attempts,
		failureCode: null
	};
}

/** `?/generate`: genera (o regenera si cambió el pasaje) y persiste el set. */
export async function generateComprehension(
	learnerId: string,
	bookId: string,
	chapterId: string
): Promise<void> {
	const context = await chapterContext(learnerId, bookId, chapterId);
	if (!context) throw new ComprehensionError('not_found', 404);
	if (!(await chapterFinished(learnerId, chapterId))) throw new ComprehensionError('not_finished', 409);
	if (!(await hasLlmTransfer(learnerId))) throw new ComprehensionError('not_authorized', 403);
	const hash = sha256(context.passage);
	const existing = await getSet(learnerId, chapterId);
	if (existing && existing.passage_hash === hash && existing.status === 'ready') return;
	const built = await buildSet(learnerId, context.passage);
	const client = await pool.connect();
	try {
		await client.query('begin');
		await client.query(
			'delete from learner.comprehension_sets where learner_id = $1 and chapter_id = $2',
			[learnerId, chapterId]
		);
		await client.query(
			`insert into learner.comprehension_sets
			 (learner_id, chapter_id, passage_hash, status, questions, discarded, generation_attempts, failure_code)
			 values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)`,
			[
				learnerId,
				chapterId,
				hash,
				built.status,
				JSON.stringify(built.questions),
				JSON.stringify(built.discarded),
				built.attempts,
				built.failureCode
			]
		);
		await client.query('commit');
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

/* ------------------------------------------------------------------ */
/* Respuestas y corrección                                             */
/* ------------------------------------------------------------------ */

function attemptExamTarget(
	question: StoredQuestion
): { examPart: string; subskills: string[] } {
	const target = question.examTarget;
	if (question.type === 'literal') {
		return {
			examPart: 'RUE8',
			subskills: [target.startsWith('RUE8.') ? target : 'RUE8.DETAIL']
		};
	}
	if (question.type === 'inference') {
		return {
			examPart: 'RUE5',
			subskills: [target.startsWith('RUE5.') ? target : 'RUE5.MAIN']
		};
	}
	if (question.type === 'critical') {
		return {
			examPart: 'W1',
			subskills: [target.startsWith('W1.') ? target : 'W1.CONTENT']
		};
	}
	return { examPart: 'RUE7', subskills: ['RUE7.ORG'] };
}

interface GradeResult {
	verdict: ComprehensionVerdict;
	evidence: string[];
	explanation: string;
	followUp?: string;
	counterpoint?: string;
	correctOrder?: string[];
}

async function gradeLiteral(
	learnerId: string,
	passage: string,
	question: StoredQuestion,
	answer: string
): Promise<GradeResult> {
	const content = getContent().comprehension;
	const rendered = await content.renderCheckPrompt({
		mode: 'grade_literal',
		questions: JSON.stringify([
			{
				question_index: 0,
				type: 'literal',
				stem: question.stem,
				answer_key: question.answerKey,
				evidence: question.evidence
			}
		]),
		passage,
		learnerAnswer: answer
	});
	if (!rendered) throw new ComprehensionError('grading_unavailable', 503);
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	let output: unknown;
	if (fake) {
		const graded = fakeGrade(question, answer);
		output = {
			schema_version: 'comprehension-check-v1',
			mode: 'grade_literal',
			results: [
				{
					question_index: 0,
					verdict: graded.verdict,
					evidence: graded.evidence,
					reason: graded.reason
				}
			]
		};
	} else {
		const client = createDeepSeekClient({ config });
		const at = new Date();
		try {
			const result = await client.completeJson<unknown>({
				purpose: 'comprehension_check',
				messages: [
					{
						role: 'system',
						content: 'You are an experienced C1 Advanced tutor checking reading answers. Reply only with JSON.'
					},
					{ role: 'user', content: rendered.prompt }
				],
				temperature: rendered.temperature,
				timeoutMs: 20_000,
				maxRetries: 0,
				maxInvalidRetries: 0,
				validate: (data) => ({ ok: true, value: data })
			});
			output = result.data;
			await recordUsage({
				learnerId,
				purpose: 'comprehension_check',
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				usage: result.usage,
				latencyMs: result.latencyMs,
				attempts: result.attempts,
				at
			});
		} catch {
			throw new ComprehensionError('grading_failed', 503);
		}
	}
	const validated = content.validateCheckOutput({ output, mode: 'grade_literal' });
	if (!validated.ok) throw new ComprehensionError('grading_failed', 503);
	const result = validated.output.results.find((entry) => entry.question_index === 0);
	if (!result || !result.verdict) throw new ComprehensionError('grading_failed', 503);
	const evidence =
		result.evidence && passage.includes(result.evidence) ? [result.evidence] : question.evidence;
	return {
		verdict: result.verdict,
		evidence,
		explanation: result.reason ?? ''
	};
}

interface AnswerInput {
	questionIndex: number;
	answer: string;
}

/** `?/answer`: valida, corrige, registra Attempt + respuesta (idempotente). */
export async function answerComprehension(
	learnerId: string,
	bookId: string,
	chapterId: string,
	input: AnswerInput
): Promise<void> {
	const context = await chapterContext(learnerId, bookId, chapterId);
	if (!context) throw new ComprehensionError('not_found', 404);
	if (!(await chapterFinished(learnerId, chapterId))) throw new ComprehensionError('not_finished', 409);
	const hash = sha256(context.passage);
	const set = await getSet(learnerId, chapterId);
	if (!set || set.passage_hash !== hash || set.status !== 'ready') {
		throw new ComprehensionError('not_ready', 409);
	}
	const questions = Array.isArray(set.questions) ? set.questions : [];
	const question = questions[input.questionIndex];
	if (!question) throw new ComprehensionError('invalid_question', 400);
	const existing = await pool.query(
		'select 1 from learner.comprehension_answers where set_id = $1 and question_index = $2',
		[set.id, input.questionIndex]
	);
	if ((existing.rowCount ?? 0) > 0) return;
	const rawAnswer = typeof input.answer === 'string' ? input.answer.trim() : '';
	if (rawAnswer.length === 0 || rawAnswer.length > 2000) {
		throw new ComprehensionError('invalid_answer', 400);
	}
	let grade: GradeResult;
	let responseAnswer: string = rawAnswer;
	const target = attemptExamTarget(question);
	const examTarget = createExamTarget(target);
	let track: 'receptive' | 'productive' = 'receptive';
	if (question.type === 'inference') {
		const answer = rawAnswer.toUpperCase();
		if (!['A', 'B', 'C', 'D'].includes(answer)) throw new ComprehensionError('invalid_answer', 400);
		responseAnswer = answer;
		const correct = answer === question.answerKey;
		grade = {
			verdict: correct ? 'correct' : 'incorrect',
			evidence: question.evidence,
			explanation: question.why ?? ''
		};
	} else if (question.type === 'literal') {
		if (!(await hasLlmTransfer(learnerId))) throw new ComprehensionError('not_authorized', 403);
		grade = await gradeLiteral(learnerId, context.passage, question, rawAnswer);
	} else if (question.type === 'critical') {
		track = 'productive';
		grade = {
			verdict: 'ungraded',
			evidence: [],
			explanation: '',
			followUp: question.followUp,
			counterpoint: question.counterpoint
		};
	} else {
		const submitted = rawAnswer
			.split(',')
			.map((id) => id.trim())
			.filter(Boolean);
		const expectedIds = question.answerKey.split(',').map((id) => id.trim());
		const ids = (question.paragraphs ?? []).map((paragraph) => paragraph.id);
		if (
			submitted.length !== expectedIds.length ||
			new Set(submitted).size !== submitted.length ||
			submitted.some((id) => !ids.includes(id))
		) {
			throw new ComprehensionError('invalid_answer', 400);
		}
		const correct = submitted.join(',') === question.answerKey;
		const textById = new Map((question.paragraphs ?? []).map((paragraph) => [paragraph.id, paragraph.text]));
		grade = {
			verdict: correct ? 'correct' : 'incorrect',
			evidence: [],
			explanation: 'The paragraphs follow the order they have in the passage.',
			correctOrder: expectedIds.map((id) => textById.get(id) ?? '')
		};
		responseAnswer = submitted.join(',');
	}
	const now = new Date();
	const attemptId = crypto.randomUUID();
	const client = await pool.connect();
	try {
		await client.query('begin');
		// Bloquea el set para que dos envíos concurrentes no dupliquen Attempt.
		const lock = await client.query(
			'select id from learner.comprehension_sets where id = $1 for update',
			[set.id]
		);
		if ((lock.rowCount ?? 0) === 0) throw new ComprehensionError('not_ready', 409);
		const already = await client.query(
			'select 1 from learner.comprehension_answers where set_id = $1 and question_index = $2',
			[set.id, input.questionIndex]
		);
		if ((already.rowCount ?? 0) > 0) {
			await client.query('rollback');
			return;
		}
		const attemptResult = {
			verdict: grade.verdict,
			correct: grade.verdict === 'correct'
		};
		await client.query(
			`insert into learner.attempts
			 (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part,
			  subskill_codes, verb, response, result, occurred_at, received_at, exam_item_id,
			  family, clock_skew)
			 values ($1, $2, null, null, 'comprehension', $3, $4, $5, 'answer', $6::jsonb, $7::jsonb,
			  $8, $8, null, null, false)`,
			[
				attemptId,
				learnerId,
				track,
				examTarget.examPart,
				examTarget.subskills,
				JSON.stringify({
					questionIndex: input.questionIndex,
					type: question.type,
					answer: responseAnswer
				}),
				JSON.stringify(attemptResult),
				now
			]
		);
		await client.query(
			`insert into learner.comprehension_answers
			 (set_id, question_index, attempt_id, answer, verdict, evidence, explanation,
			  follow_up, counterpoint, correct_order, answered_at)
			 values ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11)`,
			[
				set.id,
				input.questionIndex,
				attemptId,
				JSON.stringify(responseAnswer),
				grade.verdict,
				JSON.stringify(grade.evidence),
				grade.explanation,
				grade.followUp ?? null,
				grade.counterpoint ?? null,
				grade.correctOrder ? JSON.stringify(grade.correctOrder) : null,
				now
			]
		);
		await client.query('commit');
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		if (error instanceof ComprehensionError) throw error;
		// Carrera con otra respuesta: si ya existe, el envío es idempotente.
		const already = await pool.query(
			'select 1 from learner.comprehension_answers where set_id = $1 and question_index = $2',
			[set.id, input.questionIndex]
		);
		if ((already.rowCount ?? 0) > 0) return;
		throw error;
	} finally {
		client.release();
	}
}
