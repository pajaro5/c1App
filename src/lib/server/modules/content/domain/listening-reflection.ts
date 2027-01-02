/**
 * Nota DEV 42 · Feedback con IA de la reflexión del Listening guiado
 * (`listening-guiado.md` §2, CU-61, H-321). Dominio puro: sin BD, sin LLM,
 * sin red.
 *
 * - Prompt `listening-reflection-v1`: evalúa la respuesta del aprendiz contra
 *   la transcripción del extracto. Pregunta, transcripción y respuesta(s) van
 *   dentro de etiquetas de datos; se redactan emails/teléfonos antes de
 *   enviarlas.
 * - Salida `{verdict, strengths, gaps, where}` (≤240 cada texto): sin nota,
 *   banda ni campo de respuesta corregida.
 * - Guard de no reescritura: `strengths`/`gaps`/`where` no repiten 5+ palabras
 *   seguidas de la respuesta actual ni de la primera respuesta; citas cortas
 *   (1–4 palabras) sí se permiten.
 * - Voz: solo se dispone de texto; se rechaza que el feedback afirme haber
 *   oído o escuchado el tono/voz o que describa cómo sonaba. Sí puede decir
 *   qué palabras de la transcripción sugieren una actitud.
 * - El fake es determinista y solo para `AI_MODE=fake`/tests.
 */
import { z } from 'zod';

export const LISTENING_REFLECTION_VERSION = 'listening-reflection-v1' as const;
export const LISTENING_REFLECTION_OUTPUT_SCHEMA = 'listening-reflection-v1' as const;
export const LISTENING_REFLECTION_TEMPERATURE = 0.2;
export const LISTENING_REFLECTION_MAX_TEXT_CHARS = 240;
export const LISTENING_REFLECTION_MAX_REFLECTION_CHARS = 280;
export const LISTENING_REFLECTION_MIN_REPEATED_WORDS = 5;

export const LISTENING_REFLECTION_SYSTEM_PROMPT =
	'You are a C1 Advanced listening tutor. You evaluate a learner reflection against a transcript and reply only with JSON.';

export const LISTENING_REFLECTION_VERDICTS = ['supported', 'partly', 'not_supported'] as const;
export type ListeningReflectionVerdict = (typeof LISTENING_REFLECTION_VERDICTS)[number];

export const LISTENING_REFLECTION_FAKE_PROFILES = [
	'supported',
	'partly',
	'not_supported',
	'rewrite',
	'invalid',
	'error',
	'timeout'
] as const;
export type ListeningReflectionFakeProfile = (typeof LISTENING_REFLECTION_FAKE_PROFILES)[number];

export type ListeningReflectionRound = 1 | 2;

export interface ListeningReflectionOutput {
	verdict: ListeningReflectionVerdict;
	strengths: string;
	gaps: string;
	where: string;
}

export type ListeningReflectionValidationReason =
	| 'schema'
	| 'strengths_too_long'
	| 'gaps_too_long'
	| 'where_too_long'
	| 'no_rewrite_5_words'
	| 'heard_tone_claim'
	| 'pii_in_output';

export type ListeningReflectionValidationResult =
	| { ok: true; output: ListeningReflectionOutput }
	| { ok: false; reasons: ListeningReflectionValidationReason[] };

export interface ListeningReflectionPromptContent {
	version: typeof LISTENING_REFLECTION_VERSION;
	promptVersion: string;
	outputSchema: typeof LISTENING_REFLECTION_OUTPUT_SCHEMA;
	temperature: number;
	template: string;
}

export interface ListeningReflectionRequestInput {
	question: string;
	transcript: string;
	reflection: string;
	previousReflection?: string | null;
	round: ListeningReflectionRound;
}

export interface ListeningReflectionRequestOk {
	ok: true;
	systemPrompt: string;
	userPrompt: string;
	promptVersion: string;
	outputSchema: typeof LISTENING_REFLECTION_OUTPUT_SCHEMA;
	temperature: number;
	redacted: {
		question: string;
		transcript: string;
		reflection: string;
		previousReflection: string;
	};
	piiRedacted: boolean;
}

export type ListeningReflectionRequestResult =
	| ListeningReflectionRequestOk
	| {
			ok: false;
			reason:
				| 'invalid_input'
				| 'reflection_required'
				| 'reflection_too_long'
				| 'previous_required'
				| 'previous_too_long';
	  };

export const LISTENING_REFLECTION_PLACEHOLDERS = [
	'reflection_question',
	'transcript',
	'learner_reflection',
	'previous_reflection',
	'round'
] as const;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const VOICE_CLAIM_RE =
	/\b(?:i|we)\s+(?:can\s+|could\s+)?(?:hear|heard)\b|\byou\s+(?:sound|sounded|sounds)\b|\byour\s+(?:tone\s+of\s+voice|voice)\b|\b(?:the\s+)?speaker\s+(?:sounded|sounds)\b|\baudibly\b/i;

export function redactListeningReflectionPii(text: string): { text: string; redacted: boolean } {
	const withEmails = text.replace(EMAIL_RE, '[email]');
	const withPhones = withEmails.replace(PHONE_RE, '[phone]');
	return { text: withPhones, redacted: withPhones !== text };
}

export function containsListeningReflectionPii(text: string): boolean {
	return (
		/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) ||
		/\+?\d[\d\s().-]{7,}\d/.test(text)
	);
}

/** Palabras normalizadas; `don't`/`don’t` = `don't`. */
export function listeningReflectionWords(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

/**
 * ¿`text` repite 5+ palabras seguidas de alguna de las respuestas del alumno?
 * Las citas cortas (1–4 palabras) no se bloquean.
 */
export function listeningReflectionHasRepeatedRun(
	text: string,
	answers: readonly string[],
	minRun: number = LISTENING_REFLECTION_MIN_REPEATED_WORDS
): boolean {
	const outputWords = listeningReflectionWords(text);
	if (outputWords.length < minRun) return false;
	const runs = new Set<string>();
	for (const answer of answers) {
		const answerWords = listeningReflectionWords(answer);
		for (let index = 0; index + minRun <= answerWords.length; index += 1) {
			runs.add(answerWords.slice(index, index + minRun).join(' '));
		}
	}
	if (runs.size === 0) return false;
	for (let index = 0; index + minRun <= outputWords.length; index += 1) {
		if (runs.has(outputWords.slice(index, index + minRun).join(' '))) return true;
	}
	return false;
}

export function claimsHeardToneOrVoice(text: string): boolean {
	return VOICE_CLAIM_RE.test(text);
}

const outputSchema = z
	.strictObject({
		verdict: z.enum(LISTENING_REFLECTION_VERDICTS),
		strengths: z.string(),
		gaps: z.string(),
		where: z.string()
	})
	.strict();

/**
 * Valida `listening-reflection-v1` (Zod + límites + no reescritura + no voz +
 * PII). Sync; auth lo usa en el `validate` de `completeJson`.
 */
export function validateListeningReflectionOutput(input: {
	output: unknown;
	reflection: string;
	previousReflection?: string | null;
}): ListeningReflectionValidationResult {
	const parsed = outputSchema.safeParse(input.output);
	if (!parsed.success) return { ok: false, reasons: ['schema'] };
	const strengths = parsed.data.strengths.trim();
	const gaps = parsed.data.gaps.trim();
	const where = parsed.data.where.trim();
	if (strengths.length === 0 || gaps.length === 0 || where.length === 0) {
		return { ok: false, reasons: ['schema'] };
	}
	const reasons: ListeningReflectionValidationReason[] = [];
	if (strengths.length > LISTENING_REFLECTION_MAX_TEXT_CHARS) reasons.push('strengths_too_long');
	if (gaps.length > LISTENING_REFLECTION_MAX_TEXT_CHARS) reasons.push('gaps_too_long');
	if (where.length > LISTENING_REFLECTION_MAX_TEXT_CHARS) reasons.push('where_too_long');
	const answers = [input.reflection];
	if (input.previousReflection && input.previousReflection.trim().length > 0) {
		answers.push(input.previousReflection);
	}
	for (const text of [strengths, gaps, where]) {
		if (listeningReflectionHasRepeatedRun(text, answers)) {
			reasons.push('no_rewrite_5_words');
			break;
		}
	}
	if ([strengths, gaps, where].some((text) => claimsHeardToneOrVoice(text))) {
		reasons.push('heard_tone_claim');
	}
	if ([strengths, gaps, where].some((text) => containsListeningReflectionPii(text))) {
		reasons.push('pii_in_output');
	}
	if (reasons.length > 0) return { ok: false, reasons };
	return { ok: true, output: { verdict: parsed.data.verdict, strengths, gaps, where } };
}

function replacePlaceholders(template: string, values: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
}

/**
 * Construye el request (system/user) con pregunta, transcripción y respuesta(s)
 * redactadas. No llama al LLM; auth lo envía por H-410 con
 * `purpose='listening_reflection'`.
 */
export function buildListeningReflectionRequest(
	input: ListeningReflectionRequestInput,
	prompt: Pick<ListeningReflectionPromptContent, 'template' | 'promptVersion'>
): ListeningReflectionRequestResult {
	const question = typeof input.question === 'string' ? input.question.trim() : '';
	const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
	const reflection = typeof input.reflection === 'string' ? input.reflection.trim() : '';
	const previousReflection =
		typeof input.previousReflection === 'string' ? input.previousReflection.trim() : '';
	const round = input.round === 2 ? 2 : 1;
	if (!question || !transcript) return { ok: false, reason: 'invalid_input' };
	if (reflection.length === 0) return { ok: false, reason: 'reflection_required' };
	if (reflection.length > LISTENING_REFLECTION_MAX_REFLECTION_CHARS) {
		return { ok: false, reason: 'reflection_too_long' };
	}
	if (round === 2 && previousReflection.length === 0) {
		return { ok: false, reason: 'previous_required' };
	}
	if (previousReflection.length > LISTENING_REFLECTION_MAX_REFLECTION_CHARS) {
		return { ok: false, reason: 'previous_too_long' };
	}
	const rq = redactListeningReflectionPii(question);
	const rt = redactListeningReflectionPii(transcript);
	const rr = redactListeningReflectionPii(reflection);
	const rp = redactListeningReflectionPii(previousReflection);
	const values: Record<string, string> = {
		reflection_question: rq.text,
		transcript: rt.text,
		learner_reflection: rr.text,
		previous_reflection: rp.text,
		round: String(round)
	};
	return {
		ok: true,
		systemPrompt: LISTENING_REFLECTION_SYSTEM_PROMPT,
		userPrompt: replacePlaceholders(prompt.template, values),
		promptVersion: prompt.promptVersion,
		outputSchema: LISTENING_REFLECTION_OUTPUT_SCHEMA,
		temperature: LISTENING_REFLECTION_TEMPERATURE,
		redacted: {
			question: rq.text,
			transcript: rt.text,
			reflection: rr.text,
			previousReflection: rp.text
		},
		piiRedacted: rq.redacted || rt.redacted || rr.redacted || rp.redacted
	};
}

/**
 * Salida determinista para `AI_MODE=fake`/tests (no es calidad del modelo):
 * `supported` (ronda 1 y 2), `partly` (ronda 1 partly → ronda 2 supported),
 * `not_supported` (ronda 1 not_supported → ronda 2 supported), `rewrite`
 * (repite 6 palabras de la respuesta → el validador la descarta), `invalid`
 * (schema roto). `error`/`timeout` los resuelve auth antes de construir la
 * salida.
 */
export function fakeListeningReflectionOutput(input: {
	reflection: string;
	previousReflection?: string | null;
	round: ListeningReflectionRound;
	profile?: ListeningReflectionFakeProfile;
}): unknown {
	const profile = input.profile ?? 'supported';
	if (profile === 'invalid') return { verdict: 'unknown', strengths: '', gaps: '', where: '' };
	if (profile === 'rewrite') {
		const firstWords = listeningReflectionWords(input.reflection).slice(0, 6).join(' ');
		return {
			verdict: 'partly',
			strengths: `The answer says ${firstWords} and that point is easy to follow.`,
			gaps: 'Add the words from the transcript that support this point.',
			where: 'Look at the words that show how the speaker feels.'
		};
	}
	if (profile === 'partly' && input.round === 1) {
		return {
			verdict: 'partly',
			strengths: 'There is a clear attempt to answer the question in your own words.',
			gaps: 'The answer does not yet point to specific words from the transcript. Another clue is the word choice that suggests the speaker was unsure.',
			where: 'Look at the lines where the speaker describes the problem and chooses careful words.'
		};
	}
	if (profile === 'not_supported' && input.round === 1) {
		return {
			verdict: 'not_supported',
			strengths: 'The answer is easy to read and stays on the topic.',
			gaps: 'The claim about the speaker is not supported by the transcript. Look for the words that show the attitude instead of guessing it.',
			where: 'Look at the lines where the speaker reacts to the news.'
		};
	}
	if (input.round === 2) {
		return {
			verdict: 'supported',
			strengths: 'The rewrite now points to specific details from the recording and explains how they show the attitude.',
			gaps: 'Nothing important is missing; keep the short quotation tied to your point.',
			where: 'The lines you chose are the right place to look.'
		};
	}
	return {
		verdict: 'supported',
		strengths: 'Your answer is well supported by details from the recording and points to a clear clue.',
		gaps: 'Nothing important is missing; you could add one short quotation if you want.',
		where: 'Look at the lines where the speaker explains the decision.'
	};
}
