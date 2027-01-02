/**
 * Punto 51 · Comprobación del significado elegido (meaning-check-v1).
 *
 * Dominio puro: prompt render, validación de la salida, fake determinista y
 * decisión por defecto de Review/Don't review (punto 55). No llama a red/BD.
 *
 * - Salida de la IA: `{fits, hint?, why?, correct?}`. Si `fits:false`, `why`
 *   y `correct` son obligatorios: `correct` debe ser un candidato real de la
 *   misma POS y distinto del elegido. Único fallback: exactamente 2 candidatos
 *   → el otro; con >2 o POS ambigua, si `correct` falta/no valida se rechaza
 *   (el servidor responde `unavailable`, no inventa).
 * - Sin PII en la salida; no se reescribe la frase; no se guarda el feedback.
 * - `hint` ≤200 y `why` ≤240 caracteres.
 */
export const MEANING_CHECK_VERSION = 'meaning-check-v1' as const;
export const MEANING_CHECK_TIMEOUT_MS = 15_000;

export const MEANING_CHECK_LIMITS = {
	selectionMax: 200,
	sentenceMaxChars: 500,
	sentenceMaxWords: 40,
	glossMaxChars: 500,
	hintMaxChars: 200,
	whyMaxChars: 240,
	reportReasonMaxChars: 300
} as const;

export type MeaningSource = 'phave' | 'wordnet';
export type ReviewChoice = 'review' | 'skip';
export type ReviewReason = 'looked_up' | 'book_specific' | 'rare_word' | 'user';

export interface MeaningCandidate {
	senseId: string | null;
	gloss: string;
	pos: string | null;
	source: MeaningSource;
	canonical: boolean;
}

export interface MeaningSelected {
	senseId?: string | null;
	gloss: string;
}

export interface MeaningCheckRequestInput {
	word: string;
	sentence: string;
	pos: string | null;
	selected: MeaningSelected;
	candidates: readonly MeaningCandidate[];
}

export interface MeaningCheckPromptContent {
	version: typeof MEANING_CHECK_VERSION;
	promptVersion: string;
	outputSchema: typeof MEANING_CHECK_VERSION;
	temperature: number;
	template: string;
}

export interface MeaningCheckRequestOk {
	ok: true;
	systemPrompt: string;
	userPrompt: string;
	promptVersion: string;
	temperature: number;
	redactedSentence: string;
	piiRedacted: boolean;
}

export interface MeaningCheckRequestRejected {
	ok: false;
	reason: 'invalid_input';
}

export type MeaningCheckRequestResult = MeaningCheckRequestOk | MeaningCheckRequestRejected;

export interface MeaningCheckCorrectRef {
	senseId: string | null;
	gloss: string;
	pos: string | null;
}

export interface MeaningCheckOutput {
	fits: boolean;
	hint: string | null;
	why: string | null;
	correct: MeaningCheckCorrectRef | null;
}

export type MeaningCheckValidationResult =
	| { ok: true; output: MeaningCheckOutput }
	| { ok: false; reasons: string[] };

export const MEANING_CHECK_FAKE_PROFILES = ['default', 'fit', 'not_fit', 'invalid', 'error'] as const;
export type MeaningCheckFakeProfile = (typeof MEANING_CHECK_FAKE_PROFILES)[number];

export function parseMeaningCheckFakeProfile(raw: string | undefined): MeaningCheckFakeProfile {
	const value = (raw ?? '').trim().toLowerCase();
	return (MEANING_CHECK_FAKE_PROFILES as readonly string[]).includes(value)
		? (value as MeaningCheckFakeProfile)
		: 'default';
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/;

/** Redacta emails/teléfonos de la frase antes de enviarla al LLM. */
export function redactMeaningPii(sentence: string): { text: string; redacted: boolean } {
	const withEmails = sentence.replace(new RegExp(EMAIL_RE.source, 'g'), '[email]');
	const withPhones = withEmails.replace(new RegExp(PHONE_RE.source, 'g'), '[phone]');
	return { text: withPhones, redacted: withPhones !== sentence };
}

function normalizeText(value: string): string {
	return value
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[^a-z0-9' ]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function normalizeGlossForMatch(value: string): string {
	return value
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[.,;:!?]+$/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function wordCount(value: string): number {
	return value.trim().split(/\s+/).filter(Boolean).length;
}

/** Busca el candidato elegido por senseId (si viene) o por glosa normalizada. */
export function findSelectedCandidate(
	candidates: readonly MeaningCandidate[],
	selected: MeaningSelected
): MeaningCandidate | null {
	const wantedSenseId =
		typeof selected.senseId === 'string' && selected.senseId.trim().length > 0
			? selected.senseId.trim()
			: null;
	if (wantedSenseId) {
		const byId = candidates.find((candidate) => candidate.senseId === wantedSenseId);
		if (byId) return byId;
	}
	const wantedGloss = normalizeGlossForMatch(selected.gloss ?? '');
	if (!wantedGloss) return null;
	return candidates.find((candidate) => normalizeGlossForMatch(candidate.gloss) === wantedGloss) ?? null;
}

function sameMeaning(a: { senseId: string | null; gloss: string }, b: { senseId: string | null; gloss: string }): boolean {
	if (a.senseId && b.senseId) return a.senseId === b.senseId;
	return normalizeGlossForMatch(a.gloss) === normalizeGlossForMatch(b.gloss);
}

function candidateRef(candidate: MeaningCandidate): MeaningCheckCorrectRef {
	return { senseId: candidate.senseId, gloss: candidate.gloss, pos: candidate.pos };
}

export function renderMeaningCheckPrompt(
	template: string,
	input: MeaningCheckRequestInput,
	redactedSentence: string
): string {
	const candidates = input.candidates
		.map((candidate, index) => {
			const id = candidate.senseId ?? '-';
			return `${index + 1}. id: ${id} | class: ${candidate.pos ?? 'unknown'} | gloss: ${candidate.gloss}`;
		})
		.join('\n');
	return `${template.trim()}\n\n## Input for this check\n<word>${input.word}</word>\n<sentence>${redactedSentence}</sentence>\n<word_class>${input.pos ?? 'unknown'}</word_class>\n<chosen_meaning>${input.selected.gloss}</chosen_meaning>\n<candidates>\n${candidates}\n</candidates>\n`;
}

export function buildMeaningCheckRequest(
	input: MeaningCheckRequestInput,
	prompt: MeaningCheckPromptContent
): MeaningCheckRequestResult {
	const word = typeof input.word === 'string' ? input.word.trim() : '';
	const sentence = typeof input.sentence === 'string' ? input.sentence.replace(/\s+/g, ' ').trim() : '';
	if (!word || word.length > MEANING_CHECK_LIMITS.selectionMax) return { ok: false, reason: 'invalid_input' };
	if (!sentence || sentence.length > MEANING_CHECK_LIMITS.sentenceMaxChars) {
		return { ok: false, reason: 'invalid_input' };
	}
	if (wordCount(sentence) > MEANING_CHECK_LIMITS.sentenceMaxWords) {
		return { ok: false, reason: 'invalid_input' };
	}
	const selectedGloss = typeof input.selected?.gloss === 'string' ? input.selected.gloss.trim() : '';
	if (!selectedGloss || selectedGloss.length > MEANING_CHECK_LIMITS.glossMaxChars) {
		return { ok: false, reason: 'invalid_input' };
	}
	const candidates = input.candidates ?? [];
	if (!Array.isArray(candidates) || candidates.length === 0) return { ok: false, reason: 'invalid_input' };
	if (!findSelectedCandidate(candidates, input.selected)) return { ok: false, reason: 'invalid_input' };

	const redacted = redactMeaningPii(sentence);
	return {
		ok: true,
		systemPrompt: prompt.template.trim(),
		userPrompt: renderMeaningCheckPrompt(prompt.template, input, redacted.text),
		promptVersion: prompt.promptVersion,
		temperature: prompt.temperature,
		redactedSentence: redacted.text,
		piiRedacted: redacted.redacted
	};
}

function hasForbiddenOutput(value: string, sentence: string): boolean {
	if (EMAIL_RE.test(value) || PHONE_RE.test(value)) return true;
	const normalizedValue = normalizeText(value);
	const normalizedSentence = normalizeText(sentence);
	// No reproducir la frase completa (reescritura/dictado); frases muy cortas
	// no se comprueban para no rechazar coincidencias legítimas.
	if (normalizedSentence.length >= 20 && normalizedValue.includes(normalizedSentence)) return true;
	return false;
}

function optionalText(raw: unknown, max: number, field: string, reasons: string[]): string | null {
	if (raw === undefined || raw === null) return null;
	if (typeof raw !== 'string') {
		reasons.push(`${field}_invalid`);
		return null;
	}
	const trimmed = raw.replace(/\s+/g, ' ').trim();
	if (!trimmed) return null;
	if (trimmed.length > max) {
		reasons.push(`${field}_too_long`);
		return null;
	}
	return trimmed;
}

/**
 * Valida y normaliza la salida de la IA. `candidates`/`selected` son la lista
 * cerrada y la elección ya resueltas por content (misma POS).
 */
export function validateMeaningCheckOutput(
	raw: unknown,
	input: { candidates: readonly MeaningCandidate[]; selected: MeaningSelected; sentence: string }
): MeaningCheckValidationResult {
	const reasons: string[] = [];
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return { ok: false, reasons: ['not_object'] };
	}
	const object = raw as Record<string, unknown>;
	const allowed = new Set(['fits', 'hint', 'why', 'correct']);
	for (const key of Object.keys(object)) {
		if (!allowed.has(key)) reasons.push(`unexpected_field:${key}`);
	}
	if (typeof object.fits !== 'boolean') reasons.push('fits_invalid');
	const hint = optionalText(object.hint, MEANING_CHECK_LIMITS.hintMaxChars, 'hint', reasons);
	const why = optionalText(object.why, MEANING_CHECK_LIMITS.whyMaxChars, 'why', reasons);
	if (reasons.length > 0) return { ok: false, reasons };

	const selectedCandidate = findSelectedCandidate(input.candidates, input.selected);
	if (!selectedCandidate) return { ok: false, reasons: ['selected_not_candidate'] };

	if (object.fits === true) {
		// En acierto el correcto es el elegido; hint/why/correct se ignoran.
		return {
			ok: true,
			output: { fits: true, hint: null, why: null, correct: candidateRef(selectedCandidate) }
		};
	}

	if (!why) reasons.push('why_required');
	if (hint && hasForbiddenOutput(hint, input.sentence)) reasons.push('hint_unsafe');
	if (why && hasForbiddenOutput(why, input.sentence)) reasons.push('why_unsafe');

	let correctCandidate: MeaningCandidate | null = null;
	const rawCorrect = object.correct;
	if (rawCorrect !== undefined && rawCorrect !== null) {
		if (typeof rawCorrect !== 'object' || Array.isArray(rawCorrect)) {
			reasons.push('correct_invalid');
		} else {
			const c = rawCorrect as Record<string, unknown>;
			const allowedCorrect = new Set(['senseId', 'gloss']);
			for (const key of Object.keys(c)) {
				if (!allowedCorrect.has(key)) reasons.push(`correct_unexpected_field:${key}`);
			}
			const gloss = typeof c.gloss === 'string' ? c.gloss.trim() : '';
			if (!gloss || gloss.length > MEANING_CHECK_LIMITS.glossMaxChars) reasons.push('correct_gloss_invalid');
			const senseId = typeof c.senseId === 'string' && c.senseId.trim() ? c.senseId.trim() : null;
			if (c.senseId !== undefined && c.senseId !== null && typeof c.senseId !== 'string') {
				reasons.push('correct_sense_invalid');
			}
			if (gloss) {
				if (senseId) {
					correctCandidate =
						input.candidates.find((candidate) => candidate.senseId === senseId) ?? null;
				} else {
					correctCandidate =
						input.candidates.find(
							(candidate) => normalizeGlossForMatch(candidate.gloss) === normalizeGlossForMatch(gloss)
						) ?? null;
				}
				if (!correctCandidate) reasons.push('correct_not_candidate');
				else if (correctCandidate.pos !== selectedCandidate.pos) reasons.push('correct_wrong_pos');
				else if (sameMeaning(correctCandidate, selectedCandidate)) reasons.push('correct_same_as_selected');
			}
		}
	}
	// Fallback determinista SOLO si hay exactamente 2 candidatos de la POS.
	if (!correctCandidate && input.candidates.length === 2 && reasons.length === 0) {
		const other = input.candidates.find((candidate) => !sameMeaning(candidate, selectedCandidate));
		if (other && other.pos === selectedCandidate.pos) correctCandidate = other;
	}
	if (!correctCandidate) {
		if (!reasons.includes('correct_not_candidate') && !reasons.some((r) => r.startsWith('correct_'))) {
			reasons.push('correct_required');
		}
	}
	if (reasons.length > 0) return { ok: false, reasons };
	if (!why || !correctCandidate) return { ok: false, reasons: ['correct_required'] };
	return {
		ok: true,
		output: { fits: false, hint, why, correct: candidateRef(correctCandidate) }
	};
}

/** Fake determinista (`AI_MODE=fake`): sin red; perfiles para dev/tests. */
export function fakeMeaningCheckOutput(
	input: MeaningCheckRequestInput,
	profile: MeaningCheckFakeProfile = 'default'
): unknown {
	const selected = findSelectedCandidate(input.candidates, input.selected);
	const others = input.candidates.filter(
		(candidate) => !selected || !sameMeaning(candidate, selected)
	);
	if (profile === 'error') throw new Error('meaning_check_fake_error');
	if (profile === 'invalid') return { fits: 'maybe', extra: true };
	if (profile === 'fit') return { fits: true, hint: null, why: null, correct: null };
	const first = input.candidates[0] ?? null;
	const isFit = profile === 'default' && selected !== null && first !== null && sameMeaning(selected, first);
	if (isFit) return { fits: true, hint: null, why: null, correct: null };
	const correct = others[0] ?? (profile === 'not_fit' ? first : null);
	return {
		fits: false,
		hint: 'Look again at how the word is used in this sentence.',
		why: 'Another meaning fits this sentence better.',
		correct: correct ? { senseId: correct.senseId, gloss: correct.gloss } : null
	};
}

export interface MeaningReviewDefault {
	choice: ReviewChoice;
	reason: Exclude<ReviewReason, 'user'>;
}

/**
 * Decisión por defecto (punto 55): lo buscado entra a Review salvo nombre/
 * término propio del libro (`book_only`/`book_specific`) o palabra muy rara
 * (`low_frequency` + `rare_word`). `low_frequency`/`less_common` no es "muy
 * rara": entra a Review (el umbral es el de H-303/Zipf).
 */
export function defaultMeaningReview(triage: {
	triageSuggested: 'high_value' | 'low_frequency' | 'book_only';
	triageReason: string | null;
}): MeaningReviewDefault {
	if (triage.triageSuggested === 'book_only') {
		return { choice: 'skip', reason: 'book_specific' };
	}
	if (triage.triageSuggested === 'low_frequency' && triage.triageReason === 'rare_word') {
		return { choice: 'skip', reason: 'rare_word' };
	}
	return { choice: 'review', reason: 'looked_up' };
}

/** Mapeo de capturas legacy (sin `review_choice`) a la decisión nueva. */
export function legacyMeaningReview(triageFinal: string | null): MeaningReviewDefault {
	if (triageFinal === 'low_frequency') return { choice: 'skip', reason: 'rare_word' };
	if (triageFinal === 'book_only') return { choice: 'skip', reason: 'book_specific' };
	return { choice: 'review', reason: 'looked_up' };
}
