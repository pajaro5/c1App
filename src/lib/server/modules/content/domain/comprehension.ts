/**
 * H-501 · Preguntas del capítulo (`lectura-escritura.md` §3, CU-32/CU-42,
 * RN-16/RN-17/RN-88). Dominio puro: sin BD, sin LLM, sin red.
 *
 * - `comprehension-v1`: 2–3 literales abiertas, 2 de inferencia (4 opciones
 *   A–D) y 1 crítica; 5–6 preguntas; evidencia 1–3 spans literales del pasaje;
 *   `exam_target` string.
 * - `validateComprehensionQuestion` valida UNA pregunta (schema de su tipo +
 *   evidencia literal + RN-17 12-gramas normalizados en `stem`, `options`,
 *   `why`, `follow_up`, `counterpoint`; **no** en `answer_key`/`evidence`).
 *   `parseComprehensionOutput` valida pregunta a pregunta y devuelve las
 *   válidas + `invalid` para que el servicio conserve/regenerar solo lo que
 *   falta. `validateGenerateOutput` es el validador global (además exige
 *   conteos y 5–6 preguntas).
 * - `comprehension-check-v1` (`blind_answer`/`grade_literal`): `results`
 *   parciales; `validateCheckOutput` exige `choice` en blind y `verdict` en
 *   grade, índices únicos ≥0, evidencia/reason; el cruce por `question_index`
 *   es del servicio.
 * - Ningún texto del pasaje/alumno se devuelve en `reasons` ni se registra.
 */
import { z } from 'zod';

export const COMPREHENSION_SCHEMA_VERSION = 'comprehension-v1' as const;
export const COMPREHENSION_CHECK_SCHEMA_VERSION = 'comprehension-check-v1' as const;
export const COMPREHENSION_TEMPERATURE = 0.4;
export const COMPREHENSION_CHECK_TEMPERATURE = 0;
export const COMPREHENSION_MIN_REPEATED_WORDS = 12;
export const COMPREHENSION_MIN_QUESTIONS = 5;
export const COMPREHENSION_MAX_QUESTIONS = 6;
export const COMPREHENSION_MIN_LITERAL = 2;
export const COMPREHENSION_MAX_LITERAL = 3;
export const COMPREHENSION_INFERENCE_COUNT = 2;
export const COMPREHENSION_CRITICAL_COUNT = 1;
export const COMPREHENSION_EVIDENCE_MIN_CHARS = 3;
export const COMPREHENSION_EVIDENCE_MAX_CHARS = 300;

export type ComprehensionQuestionType = 'literal' | 'inference' | 'critical';
export type ComprehensionCheckMode = 'blind_answer' | 'grade_literal';
export type ComprehensionCheckVerdict = 'correct' | 'partial' | 'incorrect';
export type ComprehensionChoice = 'A' | 'B' | 'C' | 'D';

export interface ComprehensionPromptContent {
	version: typeof COMPREHENSION_SCHEMA_VERSION | typeof COMPREHENSION_CHECK_SCHEMA_VERSION;
	promptVersion: string;
	outputSchema: typeof COMPREHENSION_SCHEMA_VERSION | typeof COMPREHENSION_CHECK_SCHEMA_VERSION;
	temperature: number;
	template: string;
}

export interface ComprehensionPromptBundle {
	generatePrompt: ComprehensionPromptContent;
	checkPrompt: ComprehensionPromptContent;
	defaultSubskills: string[];
}

export interface ComprehensionGeneratePromptInput {
	/** Pasaje del alumno (dato; nunca se registra). */
	passage: string;
	/** Códigos/etiquetas de subdestreza; si falta, se usan las de content. */
	subskills?: string[];
}

export interface ComprehensionCheckPromptInput {
	mode: ComprehensionCheckMode;
	/** Preguntas ya renderizadas por el llamador: sin claves (blind) o con clave/evidencia (grade). */
	questions: string;
	/** Pasaje del alumno (dato). */
	passage: string;
	/** Respuesta del alumno; vacía/omitida en blind_answer. */
	learnerAnswer?: string;
}

export interface ComprehensionRenderedPrompt {
	prompt: string;
	promptVersion: string;
	outputSchemaVersion: typeof COMPREHENSION_SCHEMA_VERSION;
	temperature: number;
}

export interface ComprehensionCheckRenderedPrompt {
	prompt: string;
	promptVersion: string;
	outputSchemaVersion: typeof COMPREHENSION_CHECK_SCHEMA_VERSION;
	temperature: number;
}

export interface ComprehensionLiteralQuestion {
	type: 'literal';
	stem: string;
	answer_key: string;
	evidence: string[];
	exam_target: string;
}

export interface ComprehensionInferenceQuestion {
	type: 'inference';
	stem: string;
	options: string[];
	answer_key: ComprehensionChoice;
	why: string;
	evidence: string[];
	exam_target: string;
}

export interface ComprehensionCriticalQuestion {
	type: 'critical';
	stem: string;
	follow_up: string;
	counterpoint: string;
	evidence: string[];
	exam_target: string;
}

export type ComprehensionQuestion =
	| ComprehensionLiteralQuestion
	| ComprehensionInferenceQuestion
	| ComprehensionCriticalQuestion;

export interface ComprehensionOutput {
	schema_version: typeof COMPREHENSION_SCHEMA_VERSION;
	questions: ComprehensionQuestion[];
}

export interface ComprehensionInvalidQuestion {
	/** Índice en `questions`; -1 si el sobre de la salida no es válido. */
	index: number;
	reasons: string[];
}

export interface ComprehensionParseResult {
	schema_version: typeof COMPREHENSION_SCHEMA_VERSION;
	questions: ComprehensionQuestion[];
	invalid: ComprehensionInvalidQuestion[];
}

export interface ComprehensionCheckResult {
	question_index: number;
	choice?: ComprehensionChoice;
	verdict?: ComprehensionCheckVerdict;
	evidence: string;
	reason: string;
}

export interface ComprehensionCheckOutput {
	schema_version: typeof COMPREHENSION_CHECK_SCHEMA_VERSION;
	mode: ComprehensionCheckMode;
	results: ComprehensionCheckResult[];
}

export type ComprehensionGenerateValidationResult =
	| { ok: true; output: ComprehensionOutput }
	| { ok: false; reasons: string[] };

export type ComprehensionQuestionValidationResult =
	| { ok: true; question: ComprehensionQuestion }
	| { ok: false; reasons: string[] };

export type ComprehensionCheckValidationResult =
	| { ok: true; output: ComprehensionCheckOutput }
	| { ok: false; reasons: string[] };

export interface ComprehensionEvidenceValidationResult {
	ok: boolean;
	reasons: string[];
}

const spanSchema = z
	.string()
	.min(COMPREHENSION_EVIDENCE_MIN_CHARS)
	.max(COMPREHENSION_EVIDENCE_MAX_CHARS);

const literalSchema = z
	.strictObject({
		type: z.literal('literal'),
		stem: z.string().min(1).max(200),
		answer_key: z.string().min(1).max(200),
		evidence: z.array(spanSchema).min(1).max(3),
		exam_target: z.string().min(1)
	})
	.strict();

const inferenceSchema = z
	.strictObject({
		type: z.literal('inference'),
		stem: z.string().min(1).max(200),
		options: z.array(z.string().min(1).max(120)).length(4),
		answer_key: z.enum(['A', 'B', 'C', 'D']),
		why: z.string().min(1).max(240),
		evidence: z.array(spanSchema).min(1).max(3),
		exam_target: z.string().min(1)
	})
	.strict();

const criticalSchema = z
	.strictObject({
		type: z.literal('critical'),
		stem: z.string().min(1).max(200),
		follow_up: z.string().min(1).max(200),
		counterpoint: z.string().min(1).max(240),
		evidence: z.array(spanSchema).min(1).max(3),
		exam_target: z.string().min(1)
	})
	.strict();

const questionSchema = z.discriminatedUnion('type', [literalSchema, inferenceSchema, criticalSchema]);

const checkResultSchema = z
	.strictObject({
		question_index: z.number().int().min(0),
		choice: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
		verdict: z.enum(['correct', 'partial', 'incorrect']).nullable().optional(),
		evidence: z.string().min(1).max(300),
		reason: z.string().min(1).max(200)
	})
	.strict();

const checkOutputSchema = z
	.strictObject({
		schema_version: z.literal(COMPREHENSION_CHECK_SCHEMA_VERSION),
		mode: z.enum(['blind_answer', 'grade_literal']),
		results: z.array(checkResultSchema)
	})
	.strict();

const topLevelSchema = z
	.strictObject({
		schema_version: z.literal(COMPREHENSION_SCHEMA_VERSION),
		questions: z.array(z.unknown())
	})
	.strict();

function wordsOf(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

/** ¿Algún 12-grama normalizado de `text` aparece en `passage`? */
function hasPassageTwelveGram(text: string, passage: string): boolean {
	const output = wordsOf(text);
	const source = wordsOf(passage);
	const size = COMPREHENSION_MIN_REPEATED_WORDS;
	if (output.length < size || source.length < size) return false;
	const runs = new Set<string>();
	for (let i = 0; i + size <= source.length; i += 1) {
		runs.add(source.slice(i, i + size).join(' '));
	}
	for (let i = 0; i + size <= output.length; i += 1) {
		if (runs.has(output.slice(i, i + size).join(' '))) return true;
	}
	return false;
}

function schemaReasons(issues: readonly z.ZodIssue[]): string[] {
	return [
		...new Set(
			issues.map(
				(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
			)
		)
	];
}

/** Evidencia literal: un span (≥3, ≤300) debe existir tal cual en el pasaje. */
export function isEvidenceLiteral(span: string, passage: string): boolean {
	return (
		typeof span === 'string' &&
		span.length >= COMPREHENSION_EVIDENCE_MIN_CHARS &&
		span.length <= COMPREHENSION_EVIDENCE_MAX_CHARS &&
		typeof passage === 'string' &&
		passage.length > 0 &&
		passage.includes(span)
	);
}

/** Valida una lista de spans (1–3) contra el pasaje; razones sin texto. */
export function validateEvidenceSpans(input: {
	evidence: readonly string[];
	passage: string;
}): ComprehensionEvidenceValidationResult {
	const reasons: string[] = [];
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	const hasPassage = passage.trim().length > 0;
	if (!hasPassage) reasons.push('passage: missing');
	const evidence = Array.isArray(input?.evidence) ? input.evidence : null;
	if (!evidence || evidence.length < 1 || evidence.length > 3) {
		reasons.push('evidence: must have 1 to 3 spans');
		return { ok: false, reasons };
	}
	evidence.forEach((span, index) => {
		if (typeof span !== 'string' || span.length < COMPREHENSION_EVIDENCE_MIN_CHARS || span.length > COMPREHENSION_EVIDENCE_MAX_CHARS) {
			reasons.push(`evidence.${index}: invalid span`);
			return;
		}
		if (hasPassage && !isEvidenceLiteral(span, passage)) {
			reasons.push(`evidence.${index}: not_literal`);
		}
	});
	return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}

/** Campos sujetos a RN-17 (12-gramas): no incluye `answer_key` ni `evidence`. */
function rn17Fields(question: ComprehensionQuestion): Array<{ field: string; text: string }> {
	if (question.type === 'literal') {
		return [{ field: 'stem', text: question.stem }];
	}
	if (question.type === 'inference') {
		return [
			{ field: 'stem', text: question.stem },
			...question.options.map((option, index) => ({ field: `options.${index}`, text: option })),
			{ field: 'why', text: question.why }
		];
	}
	return [
		{ field: 'stem', text: question.stem },
		{ field: 'follow_up', text: question.follow_up },
		{ field: 'counterpoint', text: question.counterpoint }
	];
}

/**
 * Valida UNA pregunta: schema de su tipo + evidencia literal en el pasaje +
 * RN-17 (12-gramas normalizados en stem/options/why/follow_up/counterpoint;
 * nunca en answer_key/evidence). Sin exigir conteos ni 5–6 preguntas.
 */
export function validateComprehensionQuestion(input: {
	question: unknown;
	passage: string;
}): ComprehensionQuestionValidationResult {
	const reasons: string[] = [];
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	const hasPassage = passage.trim().length > 0;
	if (!hasPassage) reasons.push('passage: missing');
	const parsed = questionSchema.safeParse(input?.question);
	if (!parsed.success) {
		reasons.push(...schemaReasons(parsed.error.issues));
		return { ok: false, reasons: [...new Set(reasons)] };
	}
	const question = parsed.data;
	const evidenceCheck = validateEvidenceSpans({ evidence: question.evidence, passage });
	if (!evidenceCheck.ok) reasons.push(...evidenceCheck.reasons);
	for (const entry of rn17Fields(question)) {
		if (hasPassage && hasPassageTwelveGram(entry.text, passage)) {
			reasons.push(`rn17_12gram:${entry.field}`);
		}
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return { ok: true, question };
}

function parseRawOutput(output: unknown): { value: unknown; jsonError: boolean } {
	if (typeof output !== 'string') return { value: output, jsonError: false };
	try {
		return { value: JSON.parse(output) as unknown, jsonError: false };
	} catch {
		return { value: null, jsonError: true };
	}
}

/**
 * Parser tolerante por pregunta: valida el sobre (`schema_version` y
 * `questions` array) y cada pregunta por separado; devuelve las válidas y
 * `invalid` con índice/razones para que el servicio conserve/regenerar.
 * `questions` vacío + `invalid[{index:-1}]` si el sobre no es válido.
 */
export function parseComprehensionOutput(input: {
	output: unknown;
	passage: string;
}): ComprehensionParseResult {
	const base: ComprehensionParseResult = {
		schema_version: COMPREHENSION_SCHEMA_VERSION,
		questions: [],
		invalid: []
	};
	const { value, jsonError } = parseRawOutput(input?.output);
	if (jsonError) {
		return { ...base, invalid: [{ index: -1, reasons: ['json: invalid'] }] };
	}
	const top = topLevelSchema.safeParse(value);
	if (!top.success) {
		return {
			...base,
			invalid: [{ index: -1, reasons: schemaReasons(top.error.issues) }]
		};
	}
	const questions: ComprehensionQuestion[] = [];
	const invalid: ComprehensionInvalidQuestion[] = [];
	top.data.questions.forEach((raw, index) => {
		const checked = validateComprehensionQuestion({
			question: raw,
			passage: typeof input?.passage === 'string' ? input.passage : ''
		});
		if (checked.ok) questions.push(checked.question);
		else invalid.push({ index, reasons: checked.reasons });
	});
	return { ...base, questions, invalid };
}

/**
 * Validador global de `comprehension-v1`: además de schema/evidencia/RN-17
 * exige 5–6 preguntas, 2–3 literales, 2 de inferencia y 1 crítica.
 */
export function validateGenerateOutput(input: {
	output: unknown;
	passage: string;
}): ComprehensionGenerateValidationResult {
	const parsed = parseComprehensionOutput(input);
	const reasons: string[] = [];
	if (parsed.invalid.some((entry) => entry.index === -1)) {
		reasons.push(...parsed.invalid.flatMap((entry) => entry.reasons));
	} else {
		for (const entry of parsed.invalid) {
			for (const reason of entry.reasons) reasons.push(`questions.${entry.index}: ${reason}`);
		}
	}
	if (reasons.length === 0) {
		const questions = parsed.questions;
		const literal = questions.filter((question) => question.type === 'literal').length;
		const inference = questions.filter((question) => question.type === 'inference').length;
		const critical = questions.filter((question) => question.type === 'critical').length;
		if (questions.length < COMPREHENSION_MIN_QUESTIONS || questions.length > COMPREHENSION_MAX_QUESTIONS) {
			reasons.push(`counts.questions: must be ${COMPREHENSION_MIN_QUESTIONS} to ${COMPREHENSION_MAX_QUESTIONS}`);
		}
		if (literal < COMPREHENSION_MIN_LITERAL || literal > COMPREHENSION_MAX_LITERAL) {
			reasons.push(`counts.literal: must be ${COMPREHENSION_MIN_LITERAL} to ${COMPREHENSION_MAX_LITERAL}`);
		}
		if (inference !== COMPREHENSION_INFERENCE_COUNT) {
			reasons.push(`counts.inference: must be ${COMPREHENSION_INFERENCE_COUNT}`);
		}
		if (critical !== COMPREHENSION_CRITICAL_COUNT) {
			reasons.push(`counts.critical: must be ${COMPREHENSION_CRITICAL_COUNT}`);
		}
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return {
		ok: true,
		output: { schema_version: COMPREHENSION_SCHEMA_VERSION, questions: parsed.questions }
	};
}

/**
 * Valida `comprehension-check-v1` (`blind_answer` o `grade_literal`). Admite
 * `results` parciales (0..N) y no exige todos los índices; exige
 * `question_index` únicos ≥0, `choice` en blind y `verdict` en grade; no
 * permite el campo del otro modo. `evidence`/`reason` no se contrastan con el
 * pasaje aquí (el servicio puede usar `isEvidenceLiteral` si lo necesita).
 */
export function validateCheckOutput(input: {
	output: unknown;
	mode: ComprehensionCheckMode;
}): ComprehensionCheckValidationResult {
	const mode = input?.mode;
	if (mode !== 'blind_answer' && mode !== 'grade_literal') {
		return { ok: false, reasons: ['mode: invalid'] };
	}
	const parsed = checkOutputSchema.safeParse(input?.output);
	if (!parsed.success) return { ok: false, reasons: schemaReasons(parsed.error.issues) };
	const reasons: string[] = [];
	if (parsed.data.mode !== mode) reasons.push('schema.mode: does not match request mode');
	const seen = new Set<number>();
	const results: ComprehensionCheckResult[] = [];
	parsed.data.results.forEach((result, index) => {
		const prefix = `results.${index}`;
		if (seen.has(result.question_index)) reasons.push(`${prefix}.question_index: duplicated`);
		seen.add(result.question_index);
		const choice = result.choice ?? null;
		const verdict = result.verdict ?? null;
		if (mode === 'blind_answer') {
			if (!choice) reasons.push(`${prefix}.choice: missing`);
			if (verdict !== null) reasons.push(`${prefix}.verdict: not_allowed_in_blind_answer`);
			if (choice) {
				results.push({
					question_index: result.question_index,
					choice,
					evidence: result.evidence,
					reason: result.reason
				});
			}
		} else {
			if (!verdict) reasons.push(`${prefix}.verdict: missing`);
			if (choice !== null) reasons.push(`${prefix}.choice: not_allowed_in_grade_literal`);
			if (verdict) {
				results.push({
					question_index: result.question_index,
					verdict,
					evidence: result.evidence,
					reason: result.reason
				});
			}
		}
	});
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return {
		ok: true,
		output: { schema_version: COMPREHENSION_CHECK_SCHEMA_VERSION, mode, results }
	};
}

function replaceTemplate(template: string, values: Record<string, string>): string | null {
	for (const match of template.matchAll(/\{\{(\w+)\}\}/g)) {
		if (!Object.prototype.hasOwnProperty.call(values, match[1])) return null;
	}
	return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => values[key] ?? '');
}

/**
 * Renderiza `comprehension-v1`: `{{subskills}}` (lista del llamador o por
 * defecto) y `{{passage}}` (dato en `<passage>`). `null` si falta entrada,
 * subskills o si la plantilla tiene un placeholder desconocido.
 */
export function renderGeneratePrompt(
	prompt: ComprehensionPromptContent,
	defaultSubskills: readonly string[],
	input: ComprehensionGeneratePromptInput
): ComprehensionRenderedPrompt | null {
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	if (passage.trim().length === 0) return null;
	const provided = Array.isArray(input?.subskills)
		? input.subskills
				.map((value) => (typeof value === 'string' ? value.trim() : ''))
				.filter((value) => value.length > 0)
		: [];
	const subskills =
		provided.length > 0
			? provided
			: defaultSubskills
					.map((value) => (typeof value === 'string' ? value.trim() : ''))
					.filter((value) => value.length > 0);
	if (subskills.length === 0) return null;
	const rendered = replaceTemplate(prompt.template, {
		subskills: subskills.map((value) => `- ${value}`).join('\n'),
		passage
	});
	if (rendered === null) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		outputSchemaVersion: COMPREHENSION_SCHEMA_VERSION,
		temperature: prompt.temperature
	};
}

/**
 * Renderiza `comprehension-check-v1`: `{{mode}}`, preguntas ya renderizadas,
 * `{{passage}}` y `{{learner_answer}}` (dato; vacío en blind). El llamador
 * garantiza que en `blind_answer` las preguntas no llevan clave.
 */
export function renderCheckPrompt(
	prompt: ComprehensionPromptContent,
	input: ComprehensionCheckPromptInput
): ComprehensionCheckRenderedPrompt | null {
	const mode = input?.mode;
	if (mode !== 'blind_answer' && mode !== 'grade_literal') return null;
	const questions = typeof input?.questions === 'string' ? input.questions : '';
	if (questions.trim().length === 0) return null;
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	if (passage.trim().length === 0) return null;
	const learnerAnswer = typeof input?.learnerAnswer === 'string' ? input.learnerAnswer : '';
	const rendered = replaceTemplate(prompt.template, {
		mode,
		questions_without_keys_or_with_key_for_grading: questions,
		passage,
		learner_answer: learnerAnswer
	});
	if (rendered === null) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		outputSchemaVersion: COMPREHENSION_CHECK_SCHEMA_VERSION,
		temperature: prompt.temperature
	};
}
