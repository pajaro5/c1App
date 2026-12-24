/**
 * `map-v1` (srs.md §4.3; RN-08; H-201): mapeo intento → nota FSRS.
 *
 * Función pura y versionada; compartida cliente/servidor (ADR-001/H-205).
 * Cambiar umbrales o reglas exige subir `MAPPING_VERSION` y no reescribe el
 * historial (RN-08): cada `ReviewLog` guarda `mapping_version` y cada intento
 * guarda `result.mappingVersion`.
 *
 * Reglas deterministas:
 * - Incorrecto (o sin respuesta) → `again`.
 * - Correcto tras segundo intento, con pista extra o con error formal menor
 *   aceptado (una letra, una inflexión) → `hard`.
 * - Correcto con latencia mayor que el umbral lento de la familia → `hard`.
 * - Correcto, primer intento, sin pistas, y latencia menor que el umbral
 *   rápido (solo `production`) → `easy`.
 * - Resto → `good`.
 *
 * Las actividades abiertas/free_production evaluadas por LLM (R2) mapean su
 * categoría con `mapEvaluationCategory` (blocking_error→again, minor_error→hard,
 * correct→good, correct_with_variation→easy); `free_production` por detección
 * no usa umbrales (se registra como revisión productiva `good`).
 */
import type { FsrsGrade } from './scheduling';

export const MAPPING_VERSION = 'map-v1' as const;
export type MappingVersion = typeof MAPPING_VERSION;

/**
 * Familias con clave/umbrales. `free_production` solo se registra por
 * detección (uso correcto y no pedido): su nota es `good` (o `again` si el
 * hecho `correct` es explícitamente false).
 */
export const MAPPING_FAMILIES = [
	'recognition',
	'cued_recall',
	'production',
	'free_production'
] as const;
export type MappingFamily = (typeof MAPPING_FAMILIES)[number];

export interface MapV1Thresholds {
	/** `recognition`: correcto con latencia > 15 s → `hard`. */
	recognitionSlowMs: number;
	/** `cued_recall`: correcto con latencia > 20 s → `hard`. */
	cuedRecallSlowMs: number;
	/** `production`: correcto < 8 s, primer intento, sin pistas → `easy`. */
	productionFastMs: number;
	/** `production`: correcto con latencia > 30 s → `hard`. */
	productionSlowMs: number;
}

/** Umbrales de `map-v1` (srs.md §4.3; configurables por versión). */
export const MAP_V1_THRESHOLDS: MapV1Thresholds = {
	recognitionSlowMs: 15_000,
	cuedRecallSlowMs: 20_000,
	productionFastMs: 8_000,
	productionSlowMs: 30_000
};

/** Hechos que la actividad envía (no la nota): la nota la decide `map-v1`. */
export interface AttemptFacts {
	correct: boolean;
	/** Latencia en ms desde que el ítem es visible hasta el envío. */
	latencyMs?: number | null;
	/** Pistas extra usadas (la pista de diseño de Fill in the Blanks no cuenta). */
	hintsUsed?: number | null;
	/** Correcto tras un segundo intento. */
	secondAttempt?: boolean | null;
	/** Error formal menor aceptado (una letra, una inflexión regular). */
	minorErrorAccepted?: boolean | null;
	/** Solo `free_production`: uso correcto y no pedido en la tarea (detección). */
	detected?: boolean | null;
}

function slowLimit(family: MappingFamily, thresholds: MapV1Thresholds): number {
	switch (family) {
		case 'recognition':
			return thresholds.recognitionSlowMs;
		case 'cued_recall':
			return thresholds.cuedRecallSlowMs;
		case 'production':
			return thresholds.productionSlowMs;
		case 'free_production':
			return thresholds.productionSlowMs;
	}
}

/**
 * Mapea un intento determinista a nota FSRS (`again`|`hard`|`good`|`easy`).
 * `free_production` no se mapea aquí: su detección se registra como `good`.
 */
export function mapAttemptToGrade(
	family: MappingFamily,
	facts: AttemptFacts,
	thresholds: MapV1Thresholds = MAP_V1_THRESHOLDS
): FsrsGrade {
	if (family === 'free_production') return facts.correct === false ? 'again' : 'good';
	if (!facts.correct) return 'again';
	if (facts.secondAttempt === true) return 'hard';
	if ((facts.hintsUsed ?? 0) > 0) return 'hard';
	if (facts.minorErrorAccepted === true) return 'hard';
	const latency =
		typeof facts.latencyMs === 'number' && Number.isFinite(facts.latencyMs) && facts.latencyMs >= 0
			? facts.latencyMs
			: null;
	if (latency !== null) {
		if (latency > slowLimit(family, thresholds)) return 'hard';
		if (family === 'production' && latency < thresholds.productionFastMs) return 'easy';
	}
	return 'good';
}

/** Categorías del evaluador LLM (R2; srs.md §4.3) → nota FSRS. */
export type EvaluationCategory =
	| 'blocking_error'
	| 'minor_error'
	| 'correct'
	| 'correct_with_variation';

export function mapEvaluationCategory(category: EvaluationCategory): FsrsGrade {
	switch (category) {
		case 'blocking_error':
			return 'again';
		case 'minor_error':
			return 'hard';
		case 'correct':
			return 'good';
		case 'correct_with_variation':
			return 'easy';
	}
}
