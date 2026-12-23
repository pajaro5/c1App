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

/**
 * `assessment.placement_sessions.result` (columna extra documentada, JSONB).
 *
 * Se rellena de forma incremental con cada `?/answer`:
 * - `wordAnswers`: palabra → true/false (las 80 palabras del banco; orden estable).
 * - `phaveAnswers`: id de ítem → opción elegida (0–3) (los 20 ítems).
 * - `vocabulary`: puntuación completa cuando están las 80 respuestas.
 * - `phave`: resumen cuando están las 20 respuestas (y se sembraron las reconocidas).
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

export const PLACEMENT_BLOCKS = [
	{ block: 1, durationMinutes: 20 },
	{ block: 2, durationMinutes: 20 },
	{ block: 3, durationMinutes: 25 }
] as const;

export type PlacementBlockNumber = 1 | 2 | 3;
export type PlacementBlockStatus = 'not_started' | 'in_progress' | 'completed' | 'skipped';
export type PlacementOverallStatus = 'not_started' | 'in_progress' | 'completed';
export type PlacementStepKey = 'profile' | 'vocabulary' | 'phave';
/** Destino del CTA de `/app` (contrato con UI): 'vocab' agrupa vocabulario + PHaVE. */
export type PlacementNextStep = 'profile' | 'vocab' | 'stage1' | null;

export interface PlacementSteps {
	profile: 'pending' | 'done';
	vocabulary: 'pending' | 'done';
	phave: 'pending' | 'done';
}

export interface PlacementBlockState {
	block: PlacementBlockNumber;
	status: PlacementBlockStatus;
	durationMinutes: number;
	startedAt: string | null;
	completedAt: string | null;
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
 * Siguiente paso de R1 en el hub. Tras H-106 queda `stage1` (H-107 no está en
 * este hito): el bloque 1 NO se da por completado hasta que exista la etapa 1.
 */
export function computeNextStep(input: {
	profileComplete: boolean;
	vocabularyDone: boolean;
	phaveDone: boolean;
	block1Completed: boolean;
}): PlacementNextStep {
	if (input.block1Completed) return null;
	if (!input.profileComplete) return 'profile';
	if (!input.vocabularyDone || !input.phaveDone) return 'vocab';
	return 'stage1';
}

/** Estado global de la evaluación inicial (solo con lo que conoce R1). */
export function computeOverallStatus(input: {
	hasSession: boolean;
	profileComplete: boolean;
	anyResult: boolean;
	block1Completed: boolean;
}): PlacementOverallStatus {
	if (input.block1Completed) return 'completed';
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
