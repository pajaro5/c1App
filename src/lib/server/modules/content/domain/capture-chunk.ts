/**
 * H-303 · Propuesta de chunk (CU-30a; `primer-encuentro.md` §4.3, v1.3).
 *
 * - Valida la salida del `ChunkProposer`: 2–8 palabras, canónico (minúsculas,
 *   espacios colapsados, sin puntuación de borde), contiene el lema de la
 *   selección (C-11) y **no copia más de 8 palabras seguidas** de la frase
 *   original (RN-17). Si falla → no se propone nada (`null`).
 * - **Fake determinista** (`AI_MODE=fake`, dev/CI/e2e; sin red): (1) selección
 *   multi-palabra 2–8 → propone la selección normalizada; (2) selección de una
 *   palabra y la frase contiene un chunk PHaVE/C-07 detectado por H-302
 *   (`findReaderChunks`) que la incluye → propone ese chunk; (3) si no → null.
 *   Con `AI_MODE=real` el adaptador es no-op hasta H-410.
 * - El guard `llm_transfer` y el timeout síncrono (2 s, sin reintento) viven
 *   en la aplicación (el puerto `ChunkProposer` no llama a la red aquí).
 * - Nunca se registra la frase ni la selección; la propuesta no se impone.
 */
import {
	findReaderChunks,
	lemmatizeSelection,
	resolveSingleLemma,
	type ReferenceData,
	type ReferenceFrameDetector
} from './captures';

export const CHUNK_PROPOSAL_PROMPT_VERSION = 'capture-chunk-v1' as const;
export const CHUNK_PROPOSAL_TIMEOUT_MS = 2_000;

export const CHUNK_LIMITS = {
	minWords: 2,
	maxWords: 8,
	maxCopiedWordsFromSentence: 8
} as const;

export interface NormalizedChunk {
	/** Texto canónico: minúsculas, espacios simples, sin puntuación de borde. */
	text: string;
	words: string[];
}

const WORD_RE = /^[a-z][a-z'’-]*$/;

/** Normaliza un chunk candidato; null si está vacío o tiene tokens raros. */
export function normalizeChunkText(raw: string): NormalizedChunk | null {
	if (typeof raw !== 'string') return null;
	let text = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
	if (!text) return null;
	// Quita comillas/backticks de borde y puntuación final (no apóstrofos internos).
	text = text.replace(/^["'`«»]+/, '').replace(/["'`«»]+$/, '').trim();
	text = text.replace(/[.,;:!?]+$/, '').trim();
	if (!text) return null;
	const rawWords = text.split(' ').filter(Boolean);
	if (rawWords.length === 0) return null;
	const words: string[] = [];
	for (const rawWord of rawWords) {
		const word = rawWord.toLowerCase().replace(/’/g, "'");
		if (!WORD_RE.test(word)) return null;
		words.push(word);
	}
	return { text: words.join(' '), words };
}

function wordTokens(text: string): string[] {
	return (
		text
			.toLowerCase()
			.replace(/’/g, "'")
			.match(/[a-z]+(?:'[a-z]+)*/g) ?? []
	).filter(Boolean);
}

/** Longitud de la secuencia contigua más larga de palabras de `sentence` copiada en `chunk`. */
export function longestCopiedWordRun(chunkWords: readonly string[], sentence: string): number {
	const source = wordTokens(sentence);
	if (chunkWords.length === 0 || source.length === 0) return 0;
	const rows = chunkWords.length + 1;
	const cols = source.length + 1;
	let previous = new Array<number>(cols).fill(0);
	let best = 0;
	for (let i = 1; i < rows; i += 1) {
		const current = new Array<number>(cols).fill(0);
		for (let j = 1; j < cols; j += 1) {
			if (chunkWords[i - 1] === source[j - 1]) {
				const value = previous[j - 1] + 1;
				current[j] = value;
				if (value > best) best = value;
			}
		}
		previous = current;
	}
	return best;
}

function lemmaForToken(
	token: string,
	reference: ReferenceData,
	cache: Map<string, string>
): string {
	const cached = cache.get(token);
	if (cached !== undefined) return cached;
	const lemma = resolveSingleLemma(token, reference) || token;
	cache.set(token, lemma);
	return lemma;
}

function containsSequence(haystack: readonly string[], needle: readonly string[]): boolean {
	if (needle.length === 0 || needle.length > haystack.length) return false;
	for (let start = 0; start + needle.length <= haystack.length; start += 1) {
		let matches = true;
		for (let offset = 0; offset < needle.length; offset += 1) {
			if (haystack[start + offset] !== needle[offset]) {
				matches = false;
				break;
			}
		}
		if (matches) return true;
	}
	return false;
}

export type ChunkProposalValidation =
	| { ok: true; chunk: string }
	| { ok: false; error: 'invalid_chunk' };

/**
 * Valida la propuesta de chunk. `selection`/`sentence` son los de la captura
 * (la frase solo se usa para RN-17; nunca se registra).
 */
export function validateChunkProposal(input: {
	selection: string;
	sentence: string | null;
	proposal: unknown;
	reference: ReferenceData;
}): ChunkProposalValidation {
	if (typeof input.proposal !== 'string') return { ok: false, error: 'invalid_chunk' };
	const normalized = normalizeChunkText(input.proposal);
	if (!normalized) return { ok: false, error: 'invalid_chunk' };
	if (
		normalized.words.length < CHUNK_LIMITS.minWords ||
		normalized.words.length > CHUNK_LIMITS.maxWords
	) {
		return { ok: false, error: 'invalid_chunk' };
	}

	// Contiene el lema de la selección (lematizado con C-11; e restaurada).
	const cache = new Map<string, string>();
	const selectionWords = wordTokens(input.selection);
	if (selectionWords.length === 0) return { ok: false, error: 'invalid_chunk' };
	const proposalLemmas = normalized.words.map((word) =>
		lemmaForToken(word, input.reference, cache)
	);
	const selectionLemmas = selectionWords.map((word) => {
		const base = normalizeChunkText(word)?.words[0] ?? word;
		return lemmaForToken(base, input.reference, cache);
	});
	// Para multi-palabra, el lema de la selección es la secuencia lematizada.
	const selectionLemma = lemmatizeSelection(input.selection);
	const sequenceNeeded =
		selectionWords.length > 1 ? selectionLemma.split(' ').filter(Boolean) : selectionLemmas;
	if (!containsSequence(proposalLemmas, sequenceNeeded)) {
		return { ok: false, error: 'invalid_chunk' };
	}

	// RN-17: no copia más de 8 palabras seguidas de la frase original.
	if (input.sentence && input.sentence.trim()) {
		const copied = longestCopiedWordRun(normalized.words, input.sentence);
		if (copied > CHUNK_LIMITS.maxCopiedWordsFromSentence) {
			return { ok: false, error: 'invalid_chunk' };
		}
	}

	return { ok: true, chunk: normalized.text };
}

/**
 * Fake determinista (`AI_MODE=fake`): no llama a la red ni a un LLM.
 * (1) selección multi-palabra 2–8 → selección normalizada;
 * (2) una palabra dentro de un chunk PHaVE/C-07 detectado en la frase → ese chunk;
 * (3) si no → null.
 */
export function fakeChunkProposal(
	selection: string,
	sentence: string | null,
	context: { phaveVerbs: readonly string[]; frames: readonly ReferenceFrameDetector[] }
): string | null {
	const normalized = normalizeChunkText(selection);
	if (!normalized) return null;
	if (normalized.words.length >= 2 && normalized.words.length <= CHUNK_LIMITS.maxWords) {
		return normalized.text;
	}
	if (normalized.words.length !== 1 || !sentence || !sentence.trim()) return null;
	const word = normalized.words[0];
	if (!word) return null;
	const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const includesWord = new RegExp(`(?:^|[^a-z'])${escaped}(?:[^a-z']|$)`, 'i');
	const chunks = findReaderChunks(sentence, {
		phaveVerbs: context.phaveVerbs,
		frames: context.frames
	});
	const candidates = chunks
		.filter((chunk) => includesWord.test(chunk.text))
		.sort((a, b) => b.text.length - a.text.length || a.start - b.start);
	for (const candidate of candidates) {
		const chunk = normalizeChunkText(candidate.text);
		if (chunk && chunk.words.length >= CHUNK_LIMITS.minWords && chunk.words.length <= CHUNK_LIMITS.maxWords) {
			return chunk.text;
		}
	}
	return null;
}
