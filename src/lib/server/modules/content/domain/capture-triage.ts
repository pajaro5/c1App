/**
 * H-303 · Triage determinista `triage-v1` (CU-30; `primer-encuentro.md` §4.1,
 * v1.3; docs-v0.8.47; task-84/#207).
 *
 * Reglas en orden; gana la primera que se cumple:
 * 1. Núcleo: selección/lema en PHaVE o en `content.lexical_items` **con
 *    `origin='list'`** (las runtime `origin='capture'` no cuentan) → high /
 *    `core_list`.
 * 2. Chunk frecuente (solo selección de varias palabras con propuesta de chunk
 *    válida o chunk aceptado): el chunk es/contiene un verbo PHaVE o un marco
 *    C-07 detectado en la frase, **o** coincide con una entrada de núcleo
 *    (`origin='list'`, kind chunk/frame/word), **o** todas sus palabras de
 *    contenido (lematizadas C-11) tienen Zipf ≥ 3,5; si falta el dato de
 *    alguna, no es frecuente → high / `useful_chunk`.
 * 3. Zipf (lema C-11; multi-palabra sin propuesta frecuente: mínimo de sus
 *    palabras de contenido) ≥ 3,5 → high / `common_exam`.
 * 4. Zipf 2,5–3,5 → high si C1+ (Reading ≥180; si no hay Reading, global ≥180
 *    con estimaciones; sin estimación no C1+) / si no low; `less_common`.
 * 5. Zipf < 2,5 o sin dato, y la selección va en mayúscula o no está en el
 *    diccionario C-11 → book_only / `book_specific`.
 * 6. Cualquier otro caso → low / `rare_word`.
 *
 * `frameCapture` indica que la selección (o el chunk aceptado) es/contiene un
 * marco C-07 detectado en la frase: si el triage final es `high_value`, la
 * captura queda `triaged` sin ítem/acepción hasta H-305.
 *
 * C-11: el Zipf y la glosa se buscan en el **lema** (nunca en la flexión);
 * dominio puro (sin BD/red); sin LLM.
 */
import {
	computeGloss,
	findReaderChunks,
	lemmatizeSelection,
	normalizeSelection,
	resolveSingleLemma,
	type ReferenceData,
	type ReferenceFrameDetector
} from './captures';
import { normalizeChunkText } from './capture-chunk';

export const TRIAGE_RULES_VERSION = 'triage-v1' as const;
export const TRIAGE_ZIPF_HIGH = 3.5;
export const TRIAGE_ZIPF_LOW = 2.5;
/** RN-14: aviso cuando el capítulo supera 15 capturas `high_value` confirmadas. */
export const OVERLOAD_HIGH_VALUE_PER_CHAPTER = 15;

export const TRIAGE_REASONS = [
	'core_list',
	'useful_chunk',
	'common_exam',
	'less_common',
	'book_specific',
	'rare_word'
] as const;
export type TriageReason = (typeof TRIAGE_REASONS)[number];

export const TRIAGE_VALUES = ['high_value', 'low_frequency', 'book_only'] as const;
export type TriageValue = (typeof TRIAGE_VALUES)[number];

export interface TriageCoreEntry {
	lemma: string;
	kind: string;
}

export interface TriageContext {
	reference: ReferenceData;
	/** Verbos PHaVE (lemas, p. ej. `go on`). */
	phaveVerbs: readonly string[];
	/** Entradas de `content.lexical_items` con `origin='list'` (núcleo). */
	coreEntries: readonly TriageCoreEntry[];
	/** Marcos C-07 (detectores runtime; H-302). */
	frames: readonly ReferenceFrameDetector[];
	c1Plus: boolean;
}

export interface TriageInput {
	selection: string;
	sentence: string | null;
	proposedChunk: string | null;
	chunkAccepted: boolean;
}

export interface TriageResult {
	triageSuggested: TriageValue;
	reason: TriageReason;
	rulesVersion: typeof TRIAGE_RULES_VERSION;
	/** La selección (o el chunk aceptado) es/contiene un marco C-07 detectado. */
	frameCapture: boolean;
}

/**
 * Palabras de función (determinantes, preposiciones, pronombres, conjunciones
 * y auxiliares): no cuentan como "palabras de contenido" en la regla 2 ni en
 * el Zipf mínimo de multi-palabra. Se incluyen formas flexionadas frecuentes.
 */
const FUNCTION_WORDS = new Set([
	// determinantes / artículos / cuantificadores
	'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its',
	'our', 'their', 'some', 'any', 'no', 'every', 'each', 'either', 'neither', 'much', 'many',
	'more', 'most', 'few', 'little', 'all', 'both', 'half', 'such', 'another', 'enough',
	// preposiciones / partículas
	'in', 'on', 'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through',
	'during', 'before', 'after', 'above', 'below', 'to', 'from', 'of', 'off', 'out', 'up', 'down',
	'over', 'under', 'again', 'then', 'once', 'upon', 'within', 'without', 'across', 'along',
	'around', 'behind', 'beyond', 'despite', 'except', 'inside', 'outside', 'since', 'toward',
	'towards', 'until', 'via', 'per', 'as', 'than', 'among', 'amongst', 'beside', 'besides',
	'onto', 'throughout', 'underneath', 'versus', 'while', 'where', 'when', 'why', 'how',
	// pronombres
	'i', 'me', 'mine', 'myself', 'you', 'yours', 'yourself', 'yourselves', 'he', 'him', 'himself',
	'she', 'hers', 'herself', 'it', 'its', 'itself', 'we', 'us', 'ours', 'ourselves', 'they',
	'them', 'theirs', 'themselves', 'who', 'whom', 'whose', 'which', 'what', 'someone',
	'somebody', 'anyone', 'anybody', 'everyone', 'everybody', 'nobody', 'nothing', 'something',
	'anything', 'everything', 'none', 'one', 'oneself', 'each other',
	// conjunciones
	'and', 'or', 'but', 'nor', 'so', 'yet', 'because', 'although', 'though', 'whereas', 'if',
	'unless', 'whether', 'both', 'not', 'also', 'too', 'very', 'just', 'only', 'even',
	// auxiliares / modales
	'be', 'am', 'is', 'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had', 'having',
	'do', 'does', 'did', 'done', 'doing', 'will', 'would', 'shall', 'should', 'can', 'could',
	'may', 'might', 'must', 'ought', "i'm", "you're", "we're", "they're", "he's", "she's",
	"it's", "that's", "there's", "what's", "who's", "isn't", "aren't", "wasn't", "weren't",
	"don't", "doesn't", "didn't", "haven't", "hasn't", "hadn't", "won't", "wouldn't",
	"can't", "couldn't", "shouldn't", "mustn't", "i've", "you've", "we've", "they've",
	"i'll", "you'll", "we'll", "they'll", "i'd", "you'd", "we'd", "they'd", 'there', 'here'
]);

function isFunctionWord(token: string): boolean {
	const cleaned = token
		.toLowerCase()
		.replace(/’/g, "'")
		.replace(/^[^a-z']+|[^a-z']+$/g, '')
		.replace(/'s$/, '');
	if (!cleaned) return true;
	if (FUNCTION_WORDS.has(cleaned)) return true;
	return FUNCTION_WORDS.has(cleaned.replace(/'/g, ''));
}

function surfaceTokens(text: string): string[] {
	return text.match(/[A-Za-z][A-Za-z'’-]*/g) ?? [];
}

function normalizePhrase(text: string): string {
	return text
		.toLowerCase()
		.replace(/’/g, "'")
		.replace(/^["'`«»]+|["'`«»]+$/g, '')
		.replace(/[.,;:!?]+$/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function zipfOfLemma(lemma: string, reference: ReferenceData): number | null {
	if (!lemma) return null;
	const value = reference.zipf[lemma];
	if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100;
	return null;
}

function inDictionary(lemma: string, reference: ReferenceData): boolean {
	if (!lemma) return false;
	const entry = reference.glosses[lemma];
	if (!entry) return false;
	return (['n', 'v', 'a', 'r'] as const).some(
		(category) => typeof entry[category] === 'string' && entry[category].trim().length > 0
	);
}

function contentWordLemmas(
	tokens: readonly string[],
	reference: ReferenceData
): { token: string; lemma: string }[] {
	const result: { token: string; lemma: string }[] = [];
	for (const token of tokens) {
		if (isFunctionWord(token)) continue;
		const cleaned = normalizePhrase(token);
		if (!cleaned) continue;
		const lemma = resolveSingleLemma(cleaned, reference) || cleaned;
		result.push({ token: cleaned, lemma });
	}
	return result;
}

function chunkIsFrequent(input: {
	chunk: string;
	chunkWords: readonly string[];
	sentence: string | null;
	context: TriageContext;
}): boolean {
	const { chunk, chunkWords, sentence, context } = input;
	const chunkNorm = normalizePhrase(chunk);
	if (!chunkNorm) return false;

	// (1a) es o contiene un verbo PHaVE del núcleo (con inflexiones comunes).
	if (findReaderChunks(chunk, { phaveVerbs: context.phaveVerbs, frames: [] }).some(
		(part) => part.kind === 'phave'
	)) {
		return true;
	}

	// (1b) contiene un marco C-07 detectado en la frase (detección de H-302).
	if (sentence && sentence.trim()) {
		const frameChunks = findReaderChunks(sentence, {
			phaveVerbs: [],
			frames: context.frames
		});
		for (const frame of frameChunks) {
			const frameNorm = normalizePhrase(frame.text);
			if (frameNorm && chunkNorm.includes(frameNorm)) return true;
		}
	}

	// (2) coincide con una entrada de núcleo `origin='list'` (chunk/frame/word).
	const chunkLemmaNorm = normalizePhrase(lemmatizeSelection(chunkNorm));
	for (const entry of context.coreEntries) {
		const lemmaNorm = normalizePhrase(entry.lemma);
		if (!lemmaNorm) continue;
		const entryLemmaNorm = normalizePhrase(lemmatizeSelection(lemmaNorm));
		if (
			lemmaNorm === chunkNorm ||
			entryLemmaNorm === chunkNorm ||
			lemmaNorm === chunkLemmaNorm ||
			entryLemmaNorm === chunkLemmaNorm
		) {
			return true;
		}
	}

	// (3) todas sus palabras de contenido tienen Zipf ≥ 3,5 (dato presente).
	const content = contentWordLemmas(chunkWords, context.reference);
	if (content.length === 0) return false;
	for (const word of content) {
		const zipf = zipfOfLemma(word.lemma, context.reference);
		if (zipf === null || zipf < TRIAGE_ZIPF_HIGH) return false;
	}
	return true;
}

/** Aplica `triage-v1` a una captura (selección + frase + propuesta). */
export function computeTriage(input: TriageInput, context: TriageContext): TriageResult {
	const { reference } = context;
	const normalizedSelection = normalizeSelection(input.selection);
	const selectionText =
		normalizedSelection.ok && normalizedSelection.value ? normalizedSelection.value : input.selection.trim();
	const rawTokens = surfaceTokens(selectionText);
	const tokens = rawTokens.map((token) => normalizePhrase(token)).filter(Boolean);
	const cleanedSelection = tokens.join(' ') || normalizePhrase(selectionText);
	const multiword = tokens.length > 1;
	const capitalized = rawTokens.some((token) => /^[A-Z]/.test(token));

	const glossResult = computeGloss(cleanedSelection, reference);
	const selectionLemma = multiword
		? lemmatizeSelection(cleanedSelection)
		: resolveSingleLemma(tokens[0] ?? cleanedSelection, reference) ||
			(glossResult.lemma ?? lemmatizeSelection(cleanedSelection));
	const content = contentWordLemmas(tokens, reference);
	const contentZipfs = content.map((word) => zipfOfLemma(word.lemma, reference));
	const minContentZipf =
		content.length > 0 && contentZipfs.every((value) => value !== null)
			? Math.min(...contentZipfs.filter((value): value is number => value !== null))
			: null;
	const singleZipf = multiword
		? null
		: zipfOfLemma(selectionLemma, reference);
	const effectiveZipf = multiword ? minContentZipf : singleZipf;
	const dictionary = multiword
		? glossResult.gloss !== null ||
			(content.length > 0 && content.every((word) => inDictionary(word.lemma, reference)))
		: glossResult.gloss !== null;

	// Marcos C-07 detectados en la frase (para regla 2 y `frameCapture`).
	const frameChunks =
		input.sentence && input.sentence.trim()
			? findReaderChunks(input.sentence, { phaveVerbs: [], frames: context.frames })
			: [];
	const proposedNormalized = input.proposedChunk ? normalizeChunkText(input.proposedChunk) : null;
	const acceptedChunk = input.chunkAccepted ? (proposedNormalized?.text ?? null) : null;
	const rule2ChunkText = multiword ? (proposedNormalized?.text ?? null) : null;
	const targetForFrame = acceptedChunk ?? normalizePhrase(cleanedSelection);
	const frameCapture = frameChunks.some((frame) => {
		const frameNorm = normalizePhrase(frame.text);
		return frameNorm.length > 0 && targetForFrame.includes(frameNorm);
	});

	const result = (
		triageSuggested: TriageValue,
		reason: TriageReason
	): TriageResult => ({
		triageSuggested,
		reason,
		rulesVersion: TRIAGE_RULES_VERSION,
		frameCapture
	});

	// Regla 1 · núcleo (PHaVE o lexical_items origin='list').
	const selectionLemmaNorm = normalizePhrase(selectionLemma);
	const phaveMatch =
		selectionLemmaNorm.length > 0 &&
		context.phaveVerbs.some((verb) => normalizePhrase(verb) === selectionLemmaNorm);
	const coreEntryMatch =
		selectionLemmaNorm.length > 0 &&
		context.coreEntries.some((entry) => {
			if (!['phrasal_verb', 'word', 'chunk', 'frame'].includes(entry.kind)) return false;
			const lemmaNorm = normalizePhrase(entry.lemma);
			return lemmaNorm === selectionLemmaNorm || normalizePhrase(lemmatizeSelection(lemmaNorm)) === selectionLemmaNorm;
		});
	if (phaveMatch || coreEntryMatch) return result('high_value', 'core_list');

	// Regla 2 · chunk frecuente (solo multi-palabra con propuesta válida/aceptada).
	if (rule2ChunkText) {
		const chunkNormalized = normalizeChunkText(rule2ChunkText);
		if (
			chunkNormalized &&
			chunkIsFrequent({
				chunk: chunkNormalized.text,
				chunkWords: chunkNormalized.words,
				sentence: input.sentence,
				context
			})
		) {
			return result('high_value', 'useful_chunk');
		}
	}

	// Reglas 3–4 · Zipf (lema; multi-palabra = mínimo de palabras de contenido).
	if (effectiveZipf !== null && effectiveZipf >= TRIAGE_ZIPF_HIGH) {
		return result('high_value', 'common_exam');
	}
	if (effectiveZipf !== null && effectiveZipf >= TRIAGE_ZIPF_LOW) {
		return result(context.c1Plus ? 'high_value' : 'low_frequency', 'less_common');
	}

	// Regla 5 · sin dato / raro + mayúscula o fuera del diccionario.
	if (capitalized || !dictionary) return result('book_only', 'book_specific');

	// Regla 6 · cualquier otro caso.
	return result('low_frequency', 'rare_word');
}
