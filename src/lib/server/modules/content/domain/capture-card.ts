/**
 * H-304 · Ficha de primer encuentro generada para una captura sin ficha
 * (`primer-encuentro.md` §5.1 y §6). Dominio puro: prompt/schema versionados,
 * validador determinista y constructores de la ficha mínima.
 *
 * Seguridad del texto privado (ADR-010):
 * - La entrada del LLM es SOLO `{chunk, definition, category}`; nunca la frase
 *   del libro, el título, el learner ni ids.
 * - El validador recibe `bookTitle` solo para comprobar que no aparece en la
 *   salida; no lo guarda ni lo devuelve en los motivos.
 * - La ficha compartida no tiene frase del libro; la mínima la lleva solo para
 *   el dueño y no se persiste en content.
 */
import { z } from 'zod';

export const CAPTURE_CARD_PROMPT_VERSION = 'capture-card-v1' as const;
export const CAPTURE_CARD_CONTENT_VERSION = 'capture-card-v1' as const;
export const CAPTURE_CARD_OUTPUT_SCHEMA = 'capture-card-v1' as const;
export const CAPTURE_CARD_GAP = '____';
export const CAPTURE_CARD_DEFINITION_MAX_WORDS = 15;
export const CAPTURE_CARD_PARTNERS_MIN = 2;
export const CAPTURE_CARD_PARTNERS_MAX = 3;

export type CaptureCardGap = 'full' | 'verb_only';

export interface CaptureCardLlmInput {
	chunk: string;
	definition: string;
	category: string;
}

export interface CaptureCardNowYou {
	sentence: string;
	gap: CaptureCardGap;
	acceptedLemmas: string[];
}

export interface GeneratedCaptureCard {
	form: string;
	/** H-304 no pide IPA al LLM: la ficha generada lo deja null (§6.1). */
	ipa: null;
	definition: string;
	exampleOtherRegister: string;
	partners: string[];
	family: string[];
	metaphor: string | null;
	nowYou: CaptureCardNowYou;
}

export type MinimalCardReason = 'no_consent' | 'reported' | 'llm_unavailable' | 'not_ready';

export const MINIMAL_CARD_NO_SENTENCE_TEXT =
	'Write the word or chunk that matches the definition above: ____.';

export interface MinimalCaptureCardSeed {
	minimal: true;
	cardSource: 'minimal';
	cardStatus: null;
	minimalReason: MinimalCardReason;
	form: string;
	definition: string;
	/** Frase del libro (privada; solo dueño); null si no hay frase. */
	exampleContext: string | null;
	nowYou: CaptureCardNowYou;
	cardId: null;
	learnability: 'none';
}

export type CaptureCardValidationResult =
	| { ok: true; card: GeneratedCaptureCard }
	| { ok: false; reasons: string[] };

/**
 * Salida JSON del LLM (§5.1, sin campos de PHaVE ni de la app):
 * `form`, `ipa?`, `definition`, `example_other_register`, `partners` (2–3),
 * `family` (0+), `metaphor?`, `now_you { sentence, gap, accepted_lemmas }`.
 * `.strict()`: cualquier campo extra (p. ej. `example_context`, `usage_pct`,
 * `status`, `source`) se rechaza; el texto del libro nunca puede colarse.
 */
export const captureCardOutputSchema = z
	.object({
		form: z.string().trim().min(1),
		definition: z.string().trim().min(1),
		example_other_register: z.string().trim().min(1),
		partners: z
			.array(z.string().trim().min(1))
			.min(CAPTURE_CARD_PARTNERS_MIN)
			.max(CAPTURE_CARD_PARTNERS_MAX),
		family: z.array(z.string().trim().min(1)),
		metaphor: z.string().trim().min(1).nullable().optional(),
		now_you: z
			.object({
				sentence: z.string().trim().min(1),
				gap: z.enum(['full', 'verb_only']),
				accepted_lemmas: z.array(z.string().trim().min(1)).min(1)
			})
			.strict()
	})
	.strict();

export type CaptureCardOutput = z.infer<typeof captureCardOutputSchema>;

/** Normaliza para comparar: minúsculas, espacios colapsados. */
export function normalizeCapturePhrase(value: string): string {
	return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function countWords(value: string): number {
	return value.trim().split(/\s+/).filter(Boolean).length;
}

/** Categoría legible para el LLM a partir de `pos` C-11 y `kind` runtime. */
export function captureCardCategory(pos: string | null, kind: 'word' | 'chunk'): string {
	switch (pos) {
		case 'n':
			return 'noun';
		case 'v':
			return 'verb';
		case 'a':
			return 'adjective';
		case 'r':
			return 'adverb';
		default:
			return kind === 'chunk' ? 'multi-word chunk' : 'word';
	}
}

const GAP_RE = /_{3,}/g;

/**
 * Valida la salida del LLM (§6), de forma determinista y sin volcar texto
 * privado. Motivos estables: `schema.<campo>`, `form_mismatch`,
 * `definition_too_long`, `now_you_no_gap`, `now_you_multiple_gaps`,
 * `now_you_lemma_mismatch`, `book_title_in_output`.
 */
export function validateCaptureCardOutput(args: {
	output: unknown;
	input: CaptureCardLlmInput;
	bookTitle?: string | null;
}): CaptureCardValidationResult {
	const parsed = captureCardOutputSchema.safeParse(args.output);
	if (!parsed.success) {
		const reasons = [
			...new Set(
				parsed.error.issues.map(
					(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
				)
			)
		];
		return { ok: false, reasons };
	}
	const data = parsed.data;
	const reasons: string[] = [];
	const chunk = normalizeCapturePhrase(args.input.chunk);
	if (normalizeCapturePhrase(data.form) !== chunk) reasons.push('form_mismatch');
	if (countWords(data.definition) > CAPTURE_CARD_DEFINITION_MAX_WORDS) {
		reasons.push('definition_too_long');
	}
	const gaps = data.now_you.sentence.match(GAP_RE) ?? [];
	if (gaps.length === 0) reasons.push('now_you_no_gap');
	else if (gaps.length > 1) reasons.push('now_you_multiple_gaps');
	const accepted = data.now_you.accepted_lemmas.map(normalizeCapturePhrase);
	const chunkWords = chunk.split(' ').filter(Boolean);
	if (data.now_you.gap === 'full') {
		if (!accepted.includes(chunk)) reasons.push('now_you_lemma_mismatch');
	} else {
		const verb = chunkWords[0] ?? '';
		if (!verb || !accepted.includes(verb)) reasons.push('now_you_lemma_mismatch');
		// `verb_only`: la frase ya trae la partícula; el hueco es solo el verbo.
		const firstGap = gaps[0];
		if (chunkWords.length > 1 && firstGap && chunksHaveParticle(chunkWords, data.now_you.sentence, firstGap)) {
			// particle present after the gap → ok
		} else if (chunkWords.length > 1) {
			reasons.push('now_you_lemma_mismatch');
		}
	}
	const title = normalizeCapturePhrase(args.bookTitle ?? '');
	if (title.length >= 3) {
		const surface = [
			data.form,
			data.definition,
			data.example_other_register,
			data.metaphor ?? '',
			data.now_you.sentence,
			...data.partners,
			...data.family,
			...data.now_you.accepted_lemmas
		]
			.map(normalizeCapturePhrase)
			.join(' ');
		if (surface.includes(title)) reasons.push('book_title_in_output');
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return {
		ok: true,
		card: {
			form: data.form.trim(),
			ipa: null,
			definition: data.definition.trim(),
			exampleOtherRegister: data.example_other_register.trim(),
			partners: data.partners.map((partner) => partner.trim()),
			family: data.family.map((entry) => entry.trim()),
			metaphor: data.metaphor?.trim() ?? null,
			nowYou: {
				sentence: data.now_you.sentence.trim(),
				gap: data.now_you.gap,
				acceptedLemmas: data.now_you.accepted_lemmas.map((lemma) => lemma.trim())
			}
		}
	};
}

/** `verb_only`: la partícula (última palabra del chunk) debe ir después del hueco. */
function chunksHaveParticle(
	chunkWords: readonly string[],
	sentence: string,
	firstGap: string
): boolean {
	const after = normalizeCapturePhrase(sentence.slice(sentence.indexOf(firstGap) + firstGap.length));
	const particle = normalizeCapturePhrase(chunkWords[chunkWords.length - 1] ?? '');
	return particle.length > 0 && new RegExp(`(^|[^a-z])${escapeRegExp(particle)}([^a-z]|$)`).test(after);
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ficha mínima (§6.2): definición, frase del libro (privada; null si no hay) y
 * `now_you` con hueco+lema. Sin frase, `nowYou.sentence` es la frase genérica
 * de §6.2. No se persiste; el servicio añade `senseId` y `captureId`.
 */
export function buildMinimalCaptureCard(args: {
	form: string;
	definition: string;
	minimalReason: MinimalCardReason;
	sentence?: string | null;
	selection?: string | null;
}): MinimalCaptureCardSeed {
	const sentence = typeof args.sentence === 'string' ? args.sentence.trim() : '';
	const form = args.form.trim();
	let gapped = MINIMAL_CARD_NO_SENTENCE_TEXT;
	if (sentence.length > 0) {
		const candidates = [args.selection, form]
			.map((value) => (typeof value === 'string' ? value.trim() : ''))
			.filter((value, index, all) => value.length > 0 && all.indexOf(value) === index);
		for (const candidate of candidates) {
			const words = candidate.split(/\s+/).map(escapeRegExp).join('\\s+');
			const pattern = new RegExp(`(?<![A-Za-z])${words}(?![A-Za-z])`, 'i');
			if (pattern.test(sentence)) {
				gapped = sentence.replace(pattern, CAPTURE_CARD_GAP);
				break;
			}
		}
		if (gapped === MINIMAL_CARD_NO_SENTENCE_TEXT) gapped = `${sentence} ${CAPTURE_CARD_GAP}`;
	}
	return {
		minimal: true,
		cardSource: 'minimal',
		cardStatus: null,
		minimalReason: args.minimalReason,
		form,
		definition: args.definition.trim(),
		exampleContext: sentence.length > 0 ? sentence : null,
		nowYou: {
			sentence: gapped,
			gap: 'full',
			acceptedLemmas: [form]
		},
		cardId: null,
		learnability: 'none'
	};
}
