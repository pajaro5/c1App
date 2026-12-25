/**
 * H-305 · C-07 marcos funcionales y estructuras C1: constantes de dominio,
 * copy de función para “Spot it” y detección determinista de marcos en un
 * pasaje (sin LLM; `funciones-estructuras.md` §2–6; ADR-010/RN-87).
 *
 * La detección no conoce al estudiante ni persiste nada: recibe el pasaje
 * (solo dueño, en servidor) y los detectores ya resueltos (del catálogo C-07
 * importado) y devuelve los marcos detectados con la frase que los contiene y
 * los offsets del match relativos a esa frase.
 */
export const FRAME_FUNCTIONS = [
	'concession',
	'contrast',
	'addition',
	'emphasis',
	'hedging',
	'cause',
	'result',
	'example',
	'recommendation',
	'summary'
] as const;

export type FrameFunction = (typeof FRAME_FUNCTIONS)[number];

/**
 * Copy canónica de “Spot it” por función (inglés, fragmento en minúscula con
 * punto final). La UI antepone `Spot it: `; el texto es el mismo en API,
 * tests y e2e. `primer-encuentro`/`funciones-estructuras` fija el ejemplo de
 * concesión (“this writer concedes a point before arguing.”).
 */
export const FRAME_FUNCTION_LABELS: Record<FrameFunction, string> = {
	concession: 'this writer concedes a point before arguing.',
	contrast: 'this writer contrasts two ideas.',
	addition: 'this writer adds a point.',
	emphasis: 'this writer emphasises a point.',
	hedging: 'this writer hedges a claim.',
	cause: 'this writer gives a reason.',
	result: 'this writer states a result.',
	example: 'this writer gives an example.',
	recommendation: 'this writer makes a recommendation.',
	summary: 'this writer sums up.'
};

/**
 * Etiqueta de función para el turno de reconocimiento (`frame_recognition`,
 * `funciones-estructuras.md` §7.1): inglés, mayúscula inicial, sin “this
 * writer” ni punto final. Es el `prompt` del ítem C-07; la UI/activities no
 * inventa copy de función. `functionLabel` (Spot it) es distinto: minúscula,
 * “this writer …” y punto final.
 */
export const FRAME_FUNCTION_PROMPTS: Record<FrameFunction, string> = {
	concession: 'Concede a point before arguing',
	contrast: 'Contrast two ideas',
	addition: 'Add a point',
	emphasis: 'Emphasise a point',
	hedging: 'Hedge a claim',
	cause: 'Give a reason',
	result: 'State a result',
	example: 'Give an example',
	recommendation: 'Make a recommendation',
	summary: 'Sum up'
};

export function functionPromptFor(functionId: FrameFunction): string {
	return FRAME_FUNCTION_PROMPTS[functionId];
}

/** Hash FNV-1a de 32 bits (determinista; opciones C-07 fijas, sin RNG). */
export function stableC07Hash(input: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < input.length; index += 1) {
		hash ^= input.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash >>> 0;
}

/**
 * Elección determinista de `count` elementos (copia barajada con LCG sembrado
 * por `seed`). Se usa para fijar distractores y posición de la correcta de los
 * ítems C-07: mismos datos → mismas opciones y mismo índice, sin pista
 * posicional (la correcta no va siempre en la misma posición).
 */
export function deterministicC07Pick<T>(
	items: readonly T[],
	count: number,
	seed: string
): T[] {
	const copy = [...items];
	let state = stableC07Hash(seed) || 1;
	for (let index = copy.length - 1; index > 0; index -= 1) {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		const swap = state % (index + 1);
		const current = copy[index];
		copy[index] = copy[swap];
		copy[swap] = current;
	}
	return copy.slice(0, Math.max(0, Math.min(count, copy.length)));
}

export function c07OptionSlot(seed: string, optionCount = 4): number {
	return stableC07Hash(seed) % optionCount;
}

export const FRAME_USE_VALUES = [
	'essay',
	'report_proposal',
	'review',
	'email_letter',
	'speaking'
] as const;
export type FrameUse = (typeof FRAME_USE_VALUES)[number];

export const FRAME_REGISTER_VALUES = ['formal', 'neutral', 'informal'] as const;
export type FrameRegister = (typeof FRAME_REGISTER_VALUES)[number];

export const C07_FRAME_COUNT = 40;
export const C07_STRUCTURE_COUNT = 19;
export const C07_PATTERN_COUNT = 13;
export const C07_FRAMES_VERSION = '0.2.0';
export const C07_STRUCTURES_VERSION = '0.2.0';
export const C07_PATTERNS_VERSION = '0.1.0';

export const STRUCTURE_GROUP_VALUES = [1, 2, 3, 4] as const;
export type StructureGroup = (typeof STRUCTURE_GROUP_VALUES)[number];

/** Códigos de las 3 estructuras de cohesión invisible (`layer: cohesion`, RN-96). */
export const COHESION_STRUCTURE_CODES = [
	'GS.COH.REF',
	'GS.COH.SUBST',
	'GS.COH.ELLIPSIS'
] as const;

/** Ejemplo canónico del Gherkin: la función de concesión. */
export const SPOT_IT_PREFIX = 'Spot it: ';

export function functionLabelFor(functionId: FrameFunction): string {
	return FRAME_FUNCTION_LABELS[functionId];
}

/** Detector ya resuelto de un marco (regex sin flags; se compila `gi`). */
export interface FrameDetector {
	frameId: string;
	functionId: FrameFunction;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	pattern: RegExp;
}

/** Detección de un marco en el pasaje: frase contenedora + offsets relativos. */
export interface FrameDetection {
	frameId: string;
	/** Posición absoluta del match en el pasaje (solo para ordenar; no se expone). */
	absoluteStart: number;
	phrase: string;
	match: { start: number; end: number };
	matchedText: string;
}

const SENTENCE_TERMINATORS = new Set(['.', '!', '?', '\n', '\r']);

/**
 * Frase que contiene el match: desde el terminador anterior (`.`, `!`, `?`,
 * salto de línea) hasta el siguiente, incluido si es `.`/`!`/`?`; se recorta
 * el espacio de los bordes y los offsets se ajustan a la frase recortada.
 * Determinista y sin abreviaturas especiales (mismo criterio para todos).
 */
export function sentenceAround(
	passage: string,
	start: number,
	end: number
): { phrase: string; match: { start: number; end: number } } {
	const safeStart = Math.max(0, Math.min(start, passage.length));
	const safeEnd = Math.max(safeStart, Math.min(end, passage.length));
	let sentenceStart = safeStart;
	while (sentenceStart > 0 && !SENTENCE_TERMINATORS.has(passage[sentenceStart - 1] ?? '')) {
		sentenceStart -= 1;
	}
	let sentenceEnd = safeEnd;
	while (
		sentenceEnd < passage.length &&
		!SENTENCE_TERMINATORS.has(passage[sentenceEnd] ?? '')
	) {
		sentenceEnd += 1;
	}
	if (sentenceEnd < passage.length) {
		const terminator = passage[sentenceEnd] ?? '';
		if (terminator === '.' || terminator === '!' || terminator === '?') sentenceEnd += 1;
	}
	const raw = passage.slice(sentenceStart, sentenceEnd);
	const leading = raw.length - raw.trimStart().length;
	const phrase = raw.trim();
	const phraseStart = sentenceStart + leading;
	if (safeStart >= phraseStart && safeEnd <= phraseStart + phrase.length) {
		return { phrase, match: { start: safeStart - phraseStart, end: safeEnd - phraseStart } };
	}
	// Caso defensivo (match que cruza un terminador): la frase es el propio match.
	return {
		phrase: passage.slice(safeStart, safeEnd),
		match: { start: 0, end: safeEnd - safeStart }
	};
}

/**
 * Detecta marcos C-07 en un pasaje.
 * - Un resultado por marco (primera aparición no vacía); dos marcos distintos
 *   en la misma frase producen dos resultados con la misma `phrase`.
 * - Orden estable por posición absoluta del match; empate → `seedOrder`.
 * - Sin límite adicional (como máximo un resultado por cada marco del catálogo).
 * - Solo marcos: las estructuras y patrones no se detectan por sí mismos.
 */
export function detectFramesInPassage(
	passage: string,
	detectors: readonly FrameDetector[]
): FrameDetection[] {
	interface Candidate extends FrameDetection {
		seedOrder: number;
	}
	const candidates: Candidate[] = [];
	for (const detector of detectors) {
		const flags = detector.pattern.flags.includes('g')
			? detector.pattern.flags
			: `${detector.pattern.flags}g`;
		let regex: RegExp;
		try {
			regex = new RegExp(detector.pattern.source, flags);
		} catch {
			continue;
		}
		let match: RegExpExecArray | null;
		while ((match = regex.exec(passage)) !== null) {
			if (match[0].length === 0) {
				regex.lastIndex += 1;
				continue;
			}
			if (!match[0].trim()) continue;
			const start = match.index;
			const end = start + match[0].length;
			const { phrase, match: relative } = sentenceAround(passage, start, end);
			candidates.push({
				frameId: detector.frameId,
				absoluteStart: start,
				phrase,
				match: relative,
				matchedText: match[0],
				seedOrder: detector.seedOrder
			});
			break;
		}
	}
	candidates.sort(
		(a, b) =>
			a.absoluteStart - b.absoluteStart ||
			a.seedOrder - b.seedOrder ||
			a.frameId.localeCompare(b.frameId)
	);
	return candidates.map((candidate) => ({
		frameId: candidate.frameId,
		absoluteStart: candidate.absoluteStart,
		phrase: candidate.phrase,
		match: candidate.match,
		matchedText: candidate.matchedText
	}));
}
