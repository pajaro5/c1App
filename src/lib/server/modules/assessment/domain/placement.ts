/**
 * Reglas puras de la evaluación inicial (H-104, H-106; CU-02; srs.md §3.2).
 *
 * - Metadatos de los tres bloques (duraciones: propuesta §4.3 y mockup PlacementStart).
 * - "Siguiente paso" del hub `/app`: perfil (H-105) → vocabulario/PHaVE (H-106) →
 *   etapa 1 (H-107, fuera de R1) → null cuando el bloque 1 está completado.
 * - Orden determinista (mezcla real/pseudo) para no revelar qué palabras son
 *   pseudopalabras y para que recargar devuelva el mismo ítem pendiente.
 * - Forma del `result jsonb` que guarda H-106 en `assessment.placement_sessions`
 *   para que H-108 pueda leer la banda inicial y el rango de vocabulario.
 */
import type { PhaveBandScore, VocabularyScore } from './scoring';

export const PLACEMENT_SCORING_VERSION = 'placement-vocab-v1';

/** Resultado PHaVE guardado para H-108 (y para la pantalla de resultado de H-106). */
export interface StoredPhaveResult {
	/** Banda inicial de siembra (1–6; 1/2/3 con el banco de 20 ítems). */
	initialBand: number;
	/** Aciertos por banda evaluada. */
	bands: PhaveBandScore[];
	recognizedCount: number;
	/** Ids de contenido (p. ej. PV-xx) de las acepciones reconocidas. */
	recognizedItemIds: string[];
}

/** Respuesta y target de un ítem de la etapa 1 (H-107). */
export interface Stage1AnswerRecord {
	/** Respuesta cruda enviada por el aprendiz (índice 0..3 o texto). */
	answer: string;
	correct: boolean;
	/** ExamTarget del ítem (ontología, RN-65): parte + subdestreza. */
	examPart: string;
	subskill: string;
}

export interface StoredStage1Section {
	correctItems: number;
	totalItems: number;
	marksEarned: number;
	marksPossible: number;
}

/** Etapa 1 en curso: respuestas guardadas por ítem (retoma en el pendiente). */
export interface StoredStage1Progress {
	answers: Record<string, Stage1AnswerRecord>;
}

/** Etapa 1 completada (H-107) guardada para H-108 y la ruta etapa 2. */
export interface StoredStage1Result extends StoredStage1Progress {
	/** Ítems correctos / total (ruta etapa 2, RN-44). */
	correct: number;
	total: number;
	route: 'easy' | 'hard';
	/** Por sección: ítems y marcas (C-03) para la conversión `150+40p`. */
	sections: {
		reading: StoredStage1Section;
		use_of_english: StoredStage1Section;
	};
	/** Fin de la etapa 1 (occurred_at de la observación de estimación). */
	completedAt: string;
}

/** true si la etapa 1 ya está completada (tiene ruta y resumen). */
export function isStage1Complete(
	stage1: StoredStage1Progress | StoredStage1Result | undefined | null
): stage1 is StoredStage1Result {
	return Boolean(stage1 && 'route' in stage1 && 'sections' in stage1 && 'completedAt' in stage1);
}

/**
 * `assessment.placement_sessions.result` (columna extra documentada, JSONB).
 *
 * Se rellena de forma incremental con cada `?/answer`:
 * - `wordAnswers`: palabra → true/false (las 80 palabras del banco; orden estable).
 * - `phaveAnswers`: id de ítem → opción elegida (0–3) (los 20 ítems).
 * - `vocabulary`: puntuación completa cuando están las 80 respuestas.
 * - `phave`: resumen cuando están las 20 respuestas (y se sembraron las reconocidas).
 * - H-107: `stage1.answers` se rellena por respuesta; al completar la etapa 1 se
 *   añaden `correct`, `total`, `route`, `sections` y `completedAt`.
 *
 * `version`/`scoringVersion` permiten recalcular o migrar sin reescribir filas
 * viejas (modelo-datos §4). Las respuestas crudas son del propio aprendiz y no
 * se exponen en `GET /api/v1/placement/session`.
 */
export interface StoredPlacementResult {
	version: 1;
	scoringVersion: typeof PLACEMENT_SCORING_VERSION;
	wordAnswers: Record<string, boolean>;
	phaveAnswers: Record<string, number>;
	vocabulary?: VocabularyScore;
	phave?: StoredPhaveResult;
	stage1?: StoredStage1Result | StoredStage1Progress;
}

/** `result` vacío al crear la fila de bloque 1 (antes de la primera respuesta). */
export function createEmptyPlacementResult(): StoredPlacementResult {
	return {
		version: 1,
		scoringVersion: PLACEMENT_SCORING_VERSION,
		wordAnswers: {},
		phaveAnswers: {}
	};
}

/**
 * H-405 · ronda de la evaluación: la inicial (C-01/C-02, `initial`) o la
 * reevaluación de la semana 3 (C-10, `reassessment`). Las dos viven en
 * `assessment.placement_sessions` con la misma forma de `result`; la ronda
 * forma parte de la clave (learner, round, block).
 */
export const PLACEMENT_ROUNDS = ['initial', 'reassessment'] as const;
export type PlacementRound = (typeof PLACEMENT_ROUNDS)[number];

export const PLACEMENT_BLOCKS = [
	{ block: 1, durationMinutes: 20 },
	{ block: 2, durationMinutes: 20 },
	{ block: 3, durationMinutes: 25 }
] as const;

export type PlacementBlockNumber = 1 | 2 | 3;
export type PlacementBlockStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';
export type PlacementOverallStatus = 'not_started' | 'in_progress' | 'completed';
export type PlacementStepKey = 'profile' | 'vocabulary' | 'phave' | 'stage1';
/**
 * Destino del CTA de `/app` (contrato con UI):
 * 'vocab' agrupa vocabulario + PHaVE; tras H-106 → 'stage1'; tras H-107 (bloque
 * 1 completo) → 'result' (PlacementResult provisional, H-108).
 */
export type PlacementNextStep =
	| 'profile'
	| 'vocab'
	| 'stage1'
	| 'result'
	| 'stage2'
	| 'listening'
	| 'block3'
	| null;

export interface PlacementSteps {
	profile: 'pending' | 'done';
	vocabulary: 'pending' | 'done';
	phave: 'pending' | 'done';
	stage1: 'pending' | 'done';
}

export interface PlacementBlockState {
	block: PlacementBlockNumber;
	status: PlacementBlockStatus;
	durationMinutes: number;
	startedAt: string | null;
	completedAt: string | null;
	/** Ruta asignada a la etapa 2 (RN-44) al completar el bloque; null si no aplica. */
	stage2Route: 'easy' | 'hard' | null;
}

export interface PlacementState {
	status: PlacementOverallStatus;
	currentBlock: PlacementBlockNumber;
	completedBlocks: number;
	nextStep: PlacementNextStep;
	blocks: PlacementBlockState[];
	steps: PlacementSteps;
}

/**
 * Siguiente paso en el hub: perfil → vocabulario/PHaVE → etapa 1 → resultado.
 * Tras completar la etapa 1 (bloque 1 `completed`) el CTA es 'result'.
 */
export function computeNextStep(input: {
	profileComplete: boolean;
	vocabularyDone: boolean;
	phaveDone: boolean;
	stage1Done: boolean;
	block1Completed: boolean;
}): PlacementNextStep {
	if (input.block1Completed || input.stage1Done) return 'result';
	if (!input.profileComplete) return 'profile';
	if (!input.vocabularyDone || !input.phaveDone) return 'vocab';
	return 'stage1';
}

/**
 * Estado global de la evaluación inicial (bloques 1–3). Solo es `completed`
 * cuando los tres bloques están completados; tras el bloque 1 sigue en curso.
 */
export function computeOverallStatus(input: {
	hasSession: boolean;
	profileComplete: boolean;
	anyResult: boolean;
	allBlocksCompleted: boolean;
}): PlacementOverallStatus {
	if (input.allBlocksCompleted) return 'completed';
	if (input.profileComplete || input.hasSession || input.anyResult) return 'in_progress';
	return 'not_started';
}

/** Primer bloque no completado (1–3); si todos lo están, 3. */
export function currentBlockOf(blocks: readonly { block: number; status: PlacementBlockStatus }[]): PlacementBlockNumber {
	const pending = blocks
		.slice()
		.sort((a, b) => a.block - b.block)
		.find((block) => block.status !== 'completed' && block.status !== 'skipped');
	if (!pending) return 3;
	return pending.block === 1 || pending.block === 2 ? pending.block : 3;
}

/* ------------------------------------------------------------------------- */
/* Orden determinista (mezcla de palabras reales y pseudopalabras)           */
/* ------------------------------------------------------------------------- */

/** FNV-1a de 32 bits: semilla estable para el generador pseudoaleatorio. */
function hashSeed(seed: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < seed.length; i += 1) {
		hash ^= seed.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** mulberry32: PRNG determinista y pequeño (no se usa para seguridad). */
function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Mezcla Fisher–Yates determinista. Mismo `seed` ⇒ mismo orden; sirve para
 * mezclar las 80 palabras (60 reales + 20 pseudopalabras) sin exponer cuáles
 * son pseudo y para que una recarga devuelva el mismo ítem pendiente.
 */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
	const random = mulberry32(hashSeed(seed));
	const result = items.slice();
	for (let i = result.length - 1; i > 0; i -= 1) {
		const j = Math.floor(random() * (i + 1));
		[result[i], result[j]] = [result[j]!, result[i]!];
	}
	return result;
}
