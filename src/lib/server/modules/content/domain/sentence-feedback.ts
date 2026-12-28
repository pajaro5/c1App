/**
 * H-307/H-309 · Corrección de la frase propia del primer encuentro (CU-31,
 * RN-97/RN-99, `primer-encuentro.md` §5.5, `ajustes-pruebas-r2.md` §1–2).
 * Dominio puro: sin BD, sin LLM, sin red.
 *
 * - El prompt activo `sentence-feedback-v2` se renderiza con chunk, acepción,
 *   definición y la frase del alumno dentro de `<learner_sentence>` como datos.
 * - Antes del prompt se redactan emails y teléfonos (`[email]`/`[phone]`); el
 *   modelo nunca debe reconstruirlos ni repetirlos.
 * - Salida v2 `{verdict:'correct'|'minor'|'incorrect', explanation ≤240,
 *   example ≤160|null, tip: null | {fragment ≤5 palabras copiadas de la frase,
 *   note ≤160}}`; la explicación empieza por el chunk y es 1–2 frases B2.
 * - Guard de no reescritura: `explanation`/`example`/`tip.note` no pueden
 *   repetir **5+ palabras seguidas** de la frase del alumno (las citas de 1–4
 *   palabras sí se permiten; una secuencia de 5+ nunca cabe en una cita).
 * - `fragment` debe ser una secuencia literal (normalizada) de 1–5 palabras de
 *   la frase; el prompt pide 1–4 y el validador admite hasta 5 (R2 §2).
 * - `example` es opcional; mismo patrón/otro tema es regla de prompt/calidad;
 *   aquí se comprueban límites, PII y no reescritura. `tip` no cambia el
 *   veredicto y puede aparecer con `correct`.
 * - `fakeOutput` es determinista y solo para `AI_MODE=fake`/tests; no sustituye
 *   al modelo real.
 */
import { z } from 'zod';

export const SENTENCE_FEEDBACK_VERSION = 'sentence-feedback-v2' as const;
export const SENTENCE_FEEDBACK_OUTPUT_SCHEMA = 'sentence-feedback-v2' as const;
export const SENTENCE_FEEDBACK_LEGACY_VERSION = 'sentence-feedback-v1' as const;
export const SENTENCE_FEEDBACK_TEMPERATURE = 0.2;
export const SENTENCE_FEEDBACK_MAX_SENTENCE_CHARS = 300;
export const SENTENCE_FEEDBACK_MAX_EXPLANATION_CHARS = 240;
export const SENTENCE_FEEDBACK_MAX_EXAMPLE_CHARS = 160;
export const SENTENCE_FEEDBACK_MIN_REPEATED_WORDS = 5;
export const SENTENCE_FEEDBACK_MAX_QUOTE_WORDS = 4;
export const SENTENCE_FEEDBACK_MAX_TIP_FRAGMENT_WORDS = 5;
export const SENTENCE_FEEDBACK_MAX_TIP_NOTE_CHARS = 160;
export const SENTENCE_FEEDBACK_MAX_RETRIES = 2;

/** System fijo y corto; las reglas completas van en el prompt de usuario. */
export const SENTENCE_FEEDBACK_SYSTEM_PROMPT =
	'You are an English tutor for a B2 learner. You check one sentence and reply only with JSON.';

export const SENTENCE_FEEDBACK_VERDICTS = ['correct', 'minor', 'incorrect'] as const;
export type SentenceFeedbackVerdict = (typeof SENTENCE_FEEDBACK_VERDICTS)[number];

export const SENTENCE_FEEDBACK_FAKE_PROFILES = [
	'correct',
	'minor',
	'incorrect',
	'example',
	'tip',
	'rewrite',
	'invalid',
	'pii',
	'start',
	'too_long'
] as const;
export type SentenceFeedbackFakeProfile = (typeof SENTENCE_FEEDBACK_FAKE_PROFILES)[number];

export interface SentenceFeedbackTip {
	fragment: string;
	note: string;
}

export interface SentenceFeedbackOutput {
	verdict: SentenceFeedbackVerdict;
	explanation: string;
	example: string | null;
	tip: SentenceFeedbackTip | null;
}

export type SentenceFeedbackValidationReason =
	| 'schema'
	| 'explanation_too_long'
	| 'example_too_long'
	| 'explanation_start_chunk'
	| 'tip_fragment_too_long'
	| 'tip_fragment_not_in_sentence'
	| 'tip_note_too_long'
	| 'no_rewrite_5_words'
	| 'quote_too_long'
	| 'pii_in_output';

export type SentenceFeedbackValidationResult =
	| { ok: true; output: SentenceFeedbackOutput }
	| { ok: false; reasons: SentenceFeedbackValidationReason[] };

export interface SentenceFeedbackPromptContent {
	version: typeof SENTENCE_FEEDBACK_VERSION | typeof SENTENCE_FEEDBACK_LEGACY_VERSION;
	promptVersion: string;
	outputSchema: typeof SENTENCE_FEEDBACK_OUTPUT_SCHEMA | typeof SENTENCE_FEEDBACK_LEGACY_VERSION;
	temperature: number;
	template: string;
}

export interface SentenceFeedbackRequestInput {
	chunk: string;
	sense: string;
	definition: string;
	sentence: string;
}

export interface SentenceFeedbackRequestOk {
	ok: true;
	systemPrompt: string;
	userPrompt: string;
	promptVersion: string;
	outputSchema: typeof SENTENCE_FEEDBACK_OUTPUT_SCHEMA | typeof SENTENCE_FEEDBACK_LEGACY_VERSION;
	temperature: number;
	input: { chunk: string; sense: string; definition: string };
	/** Frase que va al prompt (PII redactada); la original sigue en auth. */
	redactedSentence: string;
	piiRedacted: boolean;
}

export type SentenceFeedbackRequestResult =
	| SentenceFeedbackRequestOk
	| { ok: false; reason: 'invalid_input' | 'sentence_too_long' };

export const SENTENCE_FEEDBACK_PLACEHOLDERS = [
	'chunk',
	'sense',
	'definition',
	'learner_sentence'
] as const;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Teléfonos con separadores o +: al menos 7 caracteres de dígito/separador.
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;

/** Redacta emails y teléfonos de la frase; conserva el resto tal cual. */
export function redactSentencePii(sentence: string): { text: string; redacted: boolean } {
	const withEmails = sentence.replace(EMAIL_RE, '[email]');
	const withPhones = withEmails.replace(PHONE_RE, '[phone]');
	return { text: withPhones, redacted: withPhones !== sentence };
}

/** ¿Hay un email o teléfono en el texto (para no repetir PII en la salida)? */
export function containsPii(text: string): boolean {
	return /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) || /\+?\d[\d\s().-]{7,}\d/.test(text);
}

/** Palabras en minúsculas; los signos no cuentan. `don't`/`don’t` = `don't`. */
export function wordsOf(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

/** ¿`fragment` es una secuencia consecutiva de 1–5 palabras de `sentence`? */
export function tipFragmentMatchesSentence(fragment: string, sentence: string): boolean {
	const fragmentWords = wordsOf(fragment);
	const sentenceWords = wordsOf(sentence);
	if (fragmentWords.length === 0 || fragmentWords.length > SENTENCE_FEEDBACK_MAX_TIP_FRAGMENT_WORDS) {
		return false;
	}
	if (fragmentWords.length > sentenceWords.length) return false;
	for (let start = 0; start + fragmentWords.length <= sentenceWords.length; start += 1) {
		if (fragmentWords.every((word, index) => sentenceWords[start + index] === word)) return true;
	}
	return false;
}

function hasLongQuote(outputText: string, maxWords: number = SENTENCE_FEEDBACK_MAX_QUOTE_WORDS): boolean {
	const quotePattern = /"([^"]+)"|“([^”]+)”|‘([^’]+)’|'([^']+)'/g;
	for (const match of outputText.matchAll(quotePattern)) {
		const quoted = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
		if (wordsOf(quoted).length > maxWords) return true;
	}
	return false;
}

function hasRepeatedRun(
	outputText: string,
	sentenceWords: readonly string[],
	minRun: number = SENTENCE_FEEDBACK_MIN_REPEATED_WORDS
): boolean {
	const outputWords = wordsOf(outputText);
	if (outputWords.length < minRun || sentenceWords.length < minRun) return false;
	const sentenceRuns = new Set<string>();
	for (let i = 0; i + minRun <= sentenceWords.length; i += 1) {
		sentenceRuns.add(sentenceWords.slice(i, i + minRun).join(' '));
	}
	for (let i = 0; i + minRun <= outputWords.length; i += 1) {
		if (sentenceRuns.has(outputWords.slice(i, i + minRun).join(' '))) return true;
	}
	return false;
}

const tipSchema = z
	.strictObject({
		fragment: z.string(),
		note: z.string()
	})
	.strict();

const outputSchema = z
	.strictObject({
		verdict: z.enum(SENTENCE_FEEDBACK_VERDICTS),
		explanation: z.string(),
		example: z.union([z.string(), z.null()]),
		tip: z.union([tipSchema, z.null()])
	})
	.strict();

/**
 * Valida la salida `sentence-feedback-v2` (Zod + reglas de §5.5/R2 §1–2).
 * Sync; auth la usa en el `validate` de `completeJson` para el reintento único.
 */
export function validateSentenceFeedbackOutput(input: {
	output: unknown;
	sentence: string;
	chunk: string;
}): SentenceFeedbackValidationResult {
	const parsed = outputSchema.safeParse(input.output);
	if (!parsed.success) return { ok: false, reasons: ['schema'] };
	const explanation = parsed.data.explanation.trim();
	const example = parsed.data.example === null ? null : parsed.data.example.trim();
	const tip =
		parsed.data.tip === null
			? null
			: { fragment: parsed.data.tip.fragment.trim(), note: parsed.data.tip.note.trim() };
	const reasons: SentenceFeedbackValidationReason[] = [];
	if (
		explanation.length === 0 ||
		(example !== null && example.length === 0) ||
		(tip !== null && (tip.fragment.length === 0 || tip.note.length === 0))
	) {
		return { ok: false, reasons: ['schema'] };
	}
	if (explanation.length > SENTENCE_FEEDBACK_MAX_EXPLANATION_CHARS) {
		reasons.push('explanation_too_long');
	}
	if (example !== null && example.length > SENTENCE_FEEDBACK_MAX_EXAMPLE_CHARS) {
		reasons.push('example_too_long');
	}
	if (tip !== null) {
		const fragmentWords = wordsOf(tip.fragment);
		if (fragmentWords.length > SENTENCE_FEEDBACK_MAX_TIP_FRAGMENT_WORDS) {
			reasons.push('tip_fragment_too_long');
		} else if (!tipFragmentMatchesSentence(tip.fragment, input.sentence)) {
			reasons.push('tip_fragment_not_in_sentence');
		}
		if (tip.note.length > SENTENCE_FEEDBACK_MAX_TIP_NOTE_CHARS) {
			reasons.push('tip_note_too_long');
		}
	}
	const chunkWords = wordsOf(input.chunk);
	const explanationWords = wordsOf(explanation);
	if (chunkWords.length === 0 || explanationWords.length < chunkWords.length) {
		reasons.push('explanation_start_chunk');
	} else {
		const startsWithChunk = chunkWords.every((word, index) => explanationWords[index] === word);
		if (!startsWithChunk) reasons.push('explanation_start_chunk');
	}
	const sentenceWords = wordsOf(input.sentence);
	if (
		hasRepeatedRun(explanation, sentenceWords) ||
		(example !== null && hasRepeatedRun(example, sentenceWords)) ||
		(tip !== null && hasRepeatedRun(tip.note, sentenceWords))
	) {
		reasons.push('no_rewrite_5_words');
	}
	if (
		hasLongQuote(explanation) ||
		(example !== null && hasLongQuote(example)) ||
		(tip !== null && hasLongQuote(tip.note))
	) {
		reasons.push('quote_too_long');
	}
	if (
		containsPii(explanation) ||
		(example !== null && containsPii(example)) ||
		(tip !== null && containsPii(tip.note))
	) {
		reasons.push('pii_in_output');
	}
	if (reasons.length > 0) return { ok: false, reasons };
	return { ok: true, output: { verdict: parsed.data.verdict, explanation, example, tip } };
}

function capitalizeFirst(text: string): string {
	return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

/**
 * Construye el request de prompt (system/user) con la frase redactada. No
 * llama al LLM; auth lo envía por H-410 con `purpose='sentence_feedback'`.
 */
export function buildSentenceFeedbackRequest(
	input: SentenceFeedbackRequestInput,
	prompt: Pick<SentenceFeedbackPromptContent, 'template' | 'promptVersion'>
): SentenceFeedbackRequestResult {
	const chunk = typeof input.chunk === 'string' ? input.chunk.trim() : '';
	const sense = typeof input.sense === 'string' ? input.sense.trim() : '';
	const definition = typeof input.definition === 'string' ? input.definition.trim() : '';
	const sentence = typeof input.sentence === 'string' ? input.sentence.trim() : '';
	if (!chunk || !sense || !definition || !sentence) {
		return { ok: false, reason: 'invalid_input' };
	}
	if (sentence.length > SENTENCE_FEEDBACK_MAX_SENTENCE_CHARS) {
		return { ok: false, reason: 'sentence_too_long' };
	}
	const { text: redactedSentence, redacted } = redactSentencePii(sentence);
	const values: Record<string, string> = {
		chunk,
		sense,
		definition,
		learner_sentence: redactedSentence
	};
	// Reemplazo por función: evita que `$` del texto se interprete como patrón.
	const userPrompt = prompt.template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
	return {
		ok: true,
		systemPrompt: SENTENCE_FEEDBACK_SYSTEM_PROMPT,
		userPrompt,
		promptVersion: prompt.promptVersion,
		outputSchema: SENTENCE_FEEDBACK_OUTPUT_SCHEMA,
		temperature: SENTENCE_FEEDBACK_TEMPERATURE,
		input: { chunk, sense, definition },
		redactedSentence,
		piiRedacted: redacted
	};
}

/**
 * Salida determinista para `AI_MODE=fake`/tests (no es calidad del modelo):
 * `correct|minor|incorrect` (example null), `example` (correct con example),
 * `tip` (correct con un tip cuyo fragmento sale de la frase), `rewrite` (5+
 * palabras de la frase → el validador la descarta), `pii` (email en la
 * explicación), `start` (no empieza por el chunk), `too_long` (>240) e
 * `invalid` (schema roto). Auth puede mapear `SENTENCE_FEEDBACK_FAKE` a estos
 * perfiles; el fallo/timeout/HTTP falso es del gateway.
 */
export function fakeSentenceFeedbackOutput(input: {
	chunk: string;
	sentence: string;
	profile?: SentenceFeedbackFakeProfile;
}): unknown {
	const chunk = input.chunk.trim();
	const chunkWord = capitalizeFirst(chunk);
	const sentence = input.sentence.trim();
	switch (input.profile ?? 'correct') {
		case 'minor':
			return {
				verdict: 'minor',
				explanation: `${chunkWord} is used correctly here, but there is a smaller error elsewhere.`,
				example: null,
				tip: null
			};
		case 'incorrect':
			return {
				verdict: 'incorrect',
				explanation: `${chunkWord} is not used correctly in this sentence.`,
				example: null,
				tip: null
			};
		case 'example':
			return {
				verdict: 'correct',
				explanation: `${chunkWord} is used correctly here.`,
				example: 'In another everyday situation, the same pattern appears again.',
				tip: null
			};
		case 'tip': {
			const fragment = sentence.split(/\s+/).filter(Boolean).slice(0, 2).join(' ') || chunk;
			return {
				verdict: 'correct',
				explanation: `${chunkWord} is used correctly here.`,
				example: null,
				tip: { fragment, note: `Try a more natural word for "${fragment}".` }
			};
		}
		case 'rewrite':
			return {
				verdict: 'incorrect',
				explanation: `${chunkWord} — ${sentence}`,
				example: null,
				tip: null
			};
		case 'pii':
			return {
				verdict: 'correct',
				explanation: `${chunkWord} is used correctly; write to student@example.test for help.`,
				example: null,
				tip: null
			};
		case 'start':
			return {
				verdict: 'correct',
				explanation: `The sentence uses ${chunk} correctly.`,
				example: null,
				tip: null
			};
		case 'too_long':
			return {
				verdict: 'correct',
				explanation: `${chunkWord} is used correctly here. ${'This explanation is deliberately longer than the limit. '.repeat(5)}`,
				example: null,
				tip: null
			};
		case 'invalid':
			return { verdict: 'maybe', explanation: '', example: 42 };
		case 'correct':
		default:
			return {
				verdict: 'correct',
				explanation: `${chunkWord} is used correctly here.`,
				example: null,
				tip: null
			};
	}
}
