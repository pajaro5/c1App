/**
 * H-809/CU-64 · dominio puro de errores → repaso (48).
 * Sin BD/red: clasificación UoE, candidatos, dedupe y validación de Writing.
 */
export const ERROR_TYPES = [
	'expression',
	'preposition',
	'collocation',
	'word_form',
	'structure'
] as const;
export type ErrorType = (typeof ERROR_TYPES)[number];
export const ERROR_TYPE_COPY: Record<ErrorType, string> = {
	expression: 'Expression',
	preposition: 'Preposition',
	collocation: 'Collocation',
	word_form: 'Word form',
	structure: 'Structure'
};

const UOE_SUBSKILL: Record<string, ErrorType> = {
	'RUE2.FIXED': 'expression',
	'RUE4.PHRV': 'expression',
	'RUE4.LEX': 'expression',
	'RUE2.PREP': 'preposition',
	'RUE4.COLLOC': 'collocation',
	'RUE3.FORM': 'word_form',
	'RUE3.PREFIX': 'word_form',
	'RUE3.SUFFIX': 'word_form',
	'RUE3.COMPOUND': 'word_form',
	'RUE3.INTERNAL': 'word_form',
	'RUE2.AUX': 'structure',
	'RUE2.DET': 'structure',
	'RUE2.PRON': 'structure',
	'RUE2.LINK': 'structure',
	'RUE4.GRAM': 'structure'
};

export function classifyUoeSubskill(subskill: string): ErrorType | null {
	return UOE_SUBSKILL[subskill.trim()] ?? null;
}

export interface UoeFeedbackItem {
	itemId: string;
	answer?: string;
	accepted?: string[];
	correct?: boolean;
	partial?: boolean;
	score?: number;
	maxMarks?: number;
	subskill?: string;
	context?: string | null;
}

export interface ErrorCandidate {
	type: ErrorType;
	original: string;
	correction: string;
	allowed: string[];
	pattern: string;
	context: string | null;
	subskill: string | null;
	correctionSource: 'practice_key' | 'ai';
	aiPromptVersion?: string | null;
	aiModel?: string | null;
}

export function normalizeKeyPart(value: string): string {
	return value
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/[.,;:!?]+$/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function dedupeKey(input: { type: string; correction: string; pattern: string }): string {
	return `${input.type}|${normalizeKeyPart(input.correction)}|${normalizeKeyPart(input.pattern)}`;
}

export function shortPattern(type: ErrorType, original: string, correction: string): string {
	const pair = `${normalizeKeyPart(original)} → ${normalizeKeyPart(correction)}`;
	return `${ERROR_TYPE_COPY[type]}: ${pair}`.slice(0, 200);
}

/** Candidatos UoE deterministas (máx. 5; orden de los ítems fallados). */
export function buildUoeCandidates(items: readonly UoeFeedbackItem[]): ErrorCandidate[] {
	const out: ErrorCandidate[] = [];
	for (const item of items) {
		const score = item.score ?? 0;
		const maxMarks = item.maxMarks ?? 1;
		if (score >= maxMarks) continue;
		const type = classifyUoeSubskill(item.subskill ?? '');
		if (!type) continue;
		const original = (item.answer ?? '').trim();
		const accepted = (item.accepted ?? []).map((value) => value.trim()).filter(Boolean);
		if (!original || accepted.length === 0) continue;
		out.push({
			type,
			original,
			correction: accepted[0],
			allowed: accepted.slice(1),
			pattern: shortPattern(type, original, accepted[0]),
			context: (item.context ?? '').trim().slice(0, 200) || null,
			subskill: item.subskill ?? null,
			correctionSource: 'practice_key'
		});
		if (out.length >= 5) break;
	}
	return out;
}

export interface RawWritingCandidate {
	type?: unknown;
	quote?: unknown;
	correction?: unknown;
	pattern?: unknown;
	confidence?: unknown;
}
export interface WritingExtractionInput {
	text: string;
	improvements: Array<{ quote?: string; suggestion?: string }>;
}
export interface WritingCandidate {
	type: ErrorType;
	original: string;
	correction: string;
	pattern: string;
	confidence: number | null;
}
const WRITING_LIMITS = { correction: 120, pattern: 80 };

function normalizeForQuote(value: string): string {
	return value
		.replace(/[“”]/g, '"')
		.replace(/[‘’]/g, "'")
		.replace(/\s+/g, ' ')
		.trim();
}

function words(value: string): string[] {
	return value
		.toLowerCase()
		.replace(/[^a-z0-9' ]+/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
}

/** ¿`correction` copia 6+ palabras seguidas del texto del alumno? (ADR-016). */
export function copiesStudentWords(text: string, correction: string): boolean {
	const textWords = words(text);
	const corr = words(correction);
	if (corr.length < 6) {
		// Una corrección corta no debe ser literalmente una tirada de 6+ del texto.
		for (let i = 0; i + 6 <= textWords.length; i += 1) {
			if (corr.join(' ') === textWords.slice(i, i + 6).join(' ')) return true;
		}
		return false;
	}
	for (let i = 0; i + 6 <= corr.length; i += 1) {
		const run = corr.slice(i, i + 6).join(' ');
		for (let j = 0; j + 6 <= textWords.length; j += 1) {
			if (run === textWords.slice(j, j + 6).join(' ')) return true;
		}
	}
	return false;
}

/** Valida y normaliza candidatos de Writing (máx. 2; inválidos se descartan). */
export function validateWritingCandidates(
	raw: readonly RawWritingCandidate[],
	input: WritingExtractionInput
): WritingCandidate[] {
	const out: WritingCandidate[] = [];
	const textNorm = normalizeForQuote(input.text);
	for (const item of raw) {
		const type = typeof item.type === 'string' && (ERROR_TYPES as readonly string[]).includes(item.type)
			? (item.type as ErrorType)
			: null;
		const quote = typeof item.quote === 'string' ? item.quote.trim() : '';
		const correction = typeof item.correction === 'string' ? item.correction.trim() : '';
		const pattern = typeof item.pattern === 'string' ? item.pattern.trim() : '';
		if (!type || !quote || !correction || !pattern) continue;
		if (normalizeForQuote(quote).length < 1 || !textNorm.includes(normalizeForQuote(quote))) continue;
		if (correction.length > WRITING_LIMITS.correction || pattern.length > WRITING_LIMITS.pattern) continue;
		if (copiesStudentWords(input.text, correction)) continue;
		if (correction.split(/\n+/).length > 1 || /[.!?]\s+\S/.test(correction)) continue; // no reescribe oraciones
		const confidence = typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : null;
		out.push({ type, original: quote, correction, pattern, confidence });
		if (out.length >= 2) break;
	}
	return out;
}

export type ErrorReviewFakeProfile = 'default' | 'empty' | 'invalid' | 'error' | 'no_fit';
export function parseErrorReviewFakeProfile(raw: string | undefined): ErrorReviewFakeProfile {
	const value = (raw ?? '').trim().toLowerCase();
	return (['default', 'empty', 'invalid', 'error', 'no_fit'] as const).includes(value as ErrorReviewFakeProfile)
		? (value as ErrorReviewFakeProfile)
		: 'default';
}

/** Fake determinista (`ERROR_REVIEW_FAKE`): propone como máximo 2 mejoras. */
export function fakeErrorReviewOutput(
	input: WritingExtractionInput,
	profile: ErrorReviewFakeProfile = 'default'
): unknown {
	if (profile === 'error') throw new Error('error_review_fake_error');
	if (profile === 'empty') return { candidates: [] };
	if (profile === 'invalid') return { candidates: [{ type: 'nope', quote: 'not-in-text', correction: '', pattern: '' }] };
	const improvements = input.improvements.slice(0, 2);
	return {
		candidates: improvements.map((improvement, index) => ({
			type: index === 0 ? 'collocation' : 'preposition',
			quote: improvement.quote ?? '',
			correction: (improvement.suggestion ?? '').slice(0, WRITING_LIMITS.correction),
			pattern: index === 0 ? 'collocation' : 'verb + preposition',
			confidence: 0.6
		}))
	};
}

export const ERROR_REVIEW_LIMITS = {
	maxUoe: 5,
	maxWriting: 2,
	maxPerDay: 5,
	correction: WRITING_LIMITS.correction,
	pattern: WRITING_LIMITS.pattern
} as const;
