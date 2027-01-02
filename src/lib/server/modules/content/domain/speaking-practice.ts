/**
 * Nota DEV 44 · Feedback de contenido de Speaking P1 en la app (H-807/CU-62;
 * `speaking-guiado.md` §2, `libreta.md` §2). Dominio puro: sin BD, sin LLM,
 * sin red.
 *
 * - Prompt `speaking-practice-v1`: evalúa una transcripción de `speak-01` con
 *   la pregunta de la tarea. Correo/teléfono se redactan antes de enviar.
 * - Salida `{strengths: 1–2 × ≤160, nextSteps: 1–3 × ≤200}` en inglés; sin
 *   nota/banda/CEFR/estimación; sin reescribir ni dictar la respuesta.
 * - Guard de no reescritura: ningún texto repite 5+ palabras seguidas del
 *   transcript; se rechaza afirmar que se ha oído la voz/tono o hablar de
 *   acento/pronunciación (la pronunciación solo la mide H-412).
 * - Fake determinista (`AI_MODE=fake`/tests): `SPEAKING_PRACTICE_FAKE` =
 *   `ok|invalid|error|timeout` (por defecto `ok`); no toca `LLM_FAKE_PROFILE`.
 */
import { z } from 'zod';

export const SPEAKING_PRACTICE_VERSION = 'speaking-practice-v1' as const;
export const SPEAKING_PRACTICE_TEMPERATURE = 0.3;
export const SPEAKING_PRACTICE_MAX_STRENGTHS = 2;
export const SPEAKING_PRACTICE_MAX_NEXT_STEPS = 3;
export const SPEAKING_PRACTICE_MAX_STRENGTH_CHARS = 160;
export const SPEAKING_PRACTICE_MAX_NEXT_STEP_CHARS = 200;
export const SPEAKING_PRACTICE_MIN_REPEATED_WORDS = 5;

export const SPEAKING_PRACTICE_SYSTEM_PROMPT =
	'You are a C1 Advanced speaking tutor. You give brief, practical feedback on a short spoken answer and reply only with JSON.';

export const SPEAKING_PRACTICE_FAKE_PROFILES = ['ok', 'invalid', 'error', 'timeout'] as const;
export type SpeakingPracticeFakeProfile = (typeof SPEAKING_PRACTICE_FAKE_PROFILES)[number];

export interface SpeakingPracticeOutput {
	strengths: string[];
	nextSteps: string[];
}

export type SpeakingPracticeValidationReason =
	| 'schema'
	| 'strengths_count'
	| 'next_steps_count'
	| 'strength_too_long'
	| 'next_step_too_long'
	| 'no_rewrite_5_words'
	| 'voice_or_pronunciation_claim'
	| 'score_or_band'
	| 'pii_in_output';

export type SpeakingPracticeValidationResult =
	| { ok: true; output: SpeakingPracticeOutput }
	| { ok: false; reasons: SpeakingPracticeValidationReason[] };

export interface SpeakingPracticePromptContent {
	version: typeof SPEAKING_PRACTICE_VERSION;
	promptVersion: string;
	outputSchema: typeof SPEAKING_PRACTICE_VERSION;
	temperature: number;
	template: string;
}

export interface SpeakingPracticeRequestInput {
	question: string;
	transcript: string;
}

export interface SpeakingPracticeRequestOk {
	ok: true;
	systemPrompt: string;
	userPrompt: string;
	promptVersion: string;
	outputSchema: typeof SPEAKING_PRACTICE_VERSION;
	temperature: number;
	redacted: { question: string; transcript: string };
	piiRedacted: boolean;
}

export type SpeakingPracticeRequestResult =
	| SpeakingPracticeRequestOk
	| { ok: false; reason: 'invalid_input' | 'question_required' | 'transcript_required' };

export const SPEAKING_PRACTICE_PLACEHOLDERS = ['question', 'transcript'] as const;

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const SCORE_RE =
	/\b(?:band|score|scores|scored|grade|grades|cefr|pass|passed|fail|failed|a1|a2|b1|b2|c1|c2|estimate|estimation)\b/i;
const VOICE_CLAIM_RE =
	/\b(?:i|we)\s+(?:can\s+|could\s+)?(?:hear|heard)\b|\byou\s+(?:sound|sounded|sounds)\b|\byour\s+(?:tone\s+of\s+voice|accent|pronunciation|voice)\b|\bpronunciation\s+(?:was|is|seems|sounds)\b/i;

export function redactSpeakingPracticePii(text: string): { text: string; redacted: boolean } {
	const withEmails = text.replace(EMAIL_RE, '[email]');
	const withPhones = withEmails.replace(PHONE_RE, '[phone]');
	return { text: withPhones, redacted: withPhones !== text };
}

export function containsSpeakingPracticePii(text: string): boolean {
	return (
		/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) ||
		/\+?\d[\d\s().-]{7,}\d/.test(text)
	);
}

/** Palabras normalizadas (minúsculas, apóstrofos rectos). */
export function speakingPracticeWords(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

function repeatsTranscript(text: string, transcript: string): boolean {
	const words = speakingPracticeWords(text);
	const source = speakingPracticeWords(transcript);
	if (words.length < SPEAKING_PRACTICE_MIN_REPEATED_WORDS || source.length < SPEAKING_PRACTICE_MIN_REPEATED_WORDS) {
		return false;
	}
	for (let start = 0; start <= words.length - SPEAKING_PRACTICE_MIN_REPEATED_WORDS; start += 1) {
		const needle = words.slice(start, start + SPEAKING_PRACTICE_MIN_REPEATED_WORDS).join(' ');
		for (let i = 0; i <= source.length - SPEAKING_PRACTICE_MIN_REPEATED_WORDS; i += 1) {
			if (source.slice(i, i + SPEAKING_PRACTICE_MIN_REPEATED_WORDS).join(' ') === needle) return true;
		}
	}
	return false;
}

const outputSchema = z.object({
	strengths: z.array(z.string()),
	nextSteps: z.array(z.string())
});

/** Valida la salida del LLM (Zod + longitudes + guardas de contenido). */
export function validateSpeakingPracticeOutput(input: {
	output: unknown;
	transcript: string;
}): SpeakingPracticeValidationResult {
	const parsed = outputSchema.safeParse(input.output);
	if (!parsed.success) return { ok: false, reasons: ['schema'] };
	const reasons: SpeakingPracticeValidationReason[] = [];
	const strengths = parsed.data.strengths.map((value) => value.trim()).filter(Boolean);
	const nextSteps = parsed.data.nextSteps.map((value) => value.trim()).filter(Boolean);
	if (strengths.length < 1 || strengths.length > SPEAKING_PRACTICE_MAX_STRENGTHS) {
		reasons.push('strengths_count');
	}
	if (nextSteps.length < 1 || nextSteps.length > SPEAKING_PRACTICE_MAX_NEXT_STEPS) {
		reasons.push('next_steps_count');
	}
	const all = [...strengths, ...nextSteps];
	for (const value of strengths) {
		if (value.length > SPEAKING_PRACTICE_MAX_STRENGTH_CHARS) reasons.push('strength_too_long');
	}
	for (const value of nextSteps) {
		if (value.length > SPEAKING_PRACTICE_MAX_NEXT_STEP_CHARS) reasons.push('next_step_too_long');
	}
	for (const value of all) {
		if (repeatsTranscript(value, input.transcript)) reasons.push('no_rewrite_5_words');
		if (VOICE_CLAIM_RE.test(value)) reasons.push('voice_or_pronunciation_claim');
		if (SCORE_RE.test(value)) reasons.push('score_or_band');
		if (containsSpeakingPracticePii(value)) reasons.push('pii_in_output');
	}
	const unique = [...new Set(reasons)];
	if (unique.length > 0) return { ok: false, reasons: unique };
	return { ok: true, output: { strengths, nextSteps } };
}

/** Fake determinista para `AI_MODE=fake`/tests; no es calidad real. */
export function fakeSpeakingPracticeOutput(input: {
	profile?: SpeakingPracticeFakeProfile;
}): unknown {
	if (input.profile === 'invalid') return { strengths: '', nextSteps: [] };
	return {
		strengths: [
			'You gave a reason for your answer instead of only naming an activity.',
			'You used examples to make your answer easier to follow.'
		],
		nextSteps: [
			'Add one more specific example to support your reason.',
			'Try a wider range of vocabulary for free-time activities.'
		]
	};
}

/** Construye system/user con pregunta y transcripción redactadas. */
export function buildSpeakingPracticeRequest(
	input: SpeakingPracticeRequestInput,
	prompt: SpeakingPracticePromptContent
): SpeakingPracticeRequestResult {
	const question = typeof input.question === 'string' ? input.question.trim() : '';
	const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
	if (!question) return { ok: false, reason: 'question_required' };
	if (!transcript) return { ok: false, reason: 'transcript_required' };
	const redactedQuestion = redactSpeakingPracticePii(question);
	const redactedTranscript = redactSpeakingPracticePii(transcript);
	if (!redactedTranscript.text.trim()) return { ok: false, reason: 'transcript_required' };
	const userPrompt = prompt.template
		.replace(/\{\{question\}\}/g, () => redactedQuestion.text)
		.replace(/\{\{transcript\}\}/g, () => redactedTranscript.text);
	return {
		ok: true,
		systemPrompt: SPEAKING_PRACTICE_SYSTEM_PROMPT,
		userPrompt,
		promptVersion: prompt.promptVersion,
		outputSchema: prompt.outputSchema,
		temperature: prompt.temperature,
		redacted: { question: redactedQuestion.text, transcript: redactedTranscript.text },
		piiRedacted: redactedQuestion.redacted || redactedTranscript.redacted
	};
}
