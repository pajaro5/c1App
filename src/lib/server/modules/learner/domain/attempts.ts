/**
 * Dominio puro de intentos (H-201; srs.md §3.2–§3.3, RN-04/61/62/63).
 *
 * Reutiliza la máquina de estados de `learner.ts` (H-102): aquí solo se
 * añade qué familia es válida en cada estado, qué notas admite cada familia y
 * los efectos sobre las tarjetas (crear la productiva al llegar a `recognized`,
 * retirarla al volver a `noticed`). Sin FSRS ni imports externos: la revisión
 * FSRS la aplica la capa de aplicación con `src/lib/shared/fsrs/scheduling`.
 */
import {
	advanceOnAgain,
	advanceOnHard,
	advanceOnSuccess,
	applyTransferDetection,
	type ConsecutiveAgain,
	type MasteryState,
	type ProgressionFamily,
	type ProgressionResult,
	type ProgressionState,
	type Track,
	MASTERY_ORDER
} from './learner';

export const ATTEMPT_GRADES = ['again', 'hard', 'good', 'easy'] as const;
export type AttemptGrade = (typeof ATTEMPT_GRADES)[number];

export type AttemptFamily = ProgressionFamily;

export function isAttemptGrade(value: unknown): value is AttemptGrade {
	return typeof value === 'string' && (ATTEMPT_GRADES as readonly string[]).includes(value);
}

/**
 * ¿Puede practicarse esta familia en este estado? (srs.md §3.3)
 * - `captured`: ninguna (primer encuentro; H-207).
 * - `noticed`: recognition.
 * - `recognized`: recognition | cued_recall.
 * - `produced_cued`: recognition | cued_recall | production.
 * - `produced_free`, `transferred`: recognition | production | free_production.
 */
export function isFamilyAllowedForState(state: MasteryState, family: AttemptFamily): boolean {
	if (state === 'captured') return false;
	switch (family) {
		case 'recognition':
			return true;
		case 'cued_recall':
			return state === 'recognized' || state === 'produced_cued';
		case 'production':
			return (
				state === 'produced_cued' || state === 'produced_free' || state === 'transferred'
			);
		case 'free_production':
			return state === 'produced_free' || state === 'transferred';
	}
}

/** ¿Es admisible esta nota para la familia? (`easy` solo en production/free_production). */
export function isGradeAllowedForFamily(family: AttemptFamily, grade: AttemptGrade): boolean {
	if (family === 'free_production') return grade === 'good';
	if (family === 'recognition' || family === 'cued_recall') return grade !== 'easy';
	return true;
}

export interface AttemptProgression extends ProgressionResult {
	/** La transición noticed→recognized crea la tarjeta productiva (nueva, vence hoy). */
	createProductiveCard: boolean;
	/** La transición recognized→noticed retira la tarjeta productiva (vuelve a not noticed). */
	clearProductiveCard: boolean;
}

/**
 * Aplica un intento calificado a la progresión del ítem.
 * - `recognition` → receptiva; `cued_recall`/`production`/`free_production` →
 *   productiva (RN-36).
 * - `free_production` (detección) no es un éxito de familia: `produced_free` →
 *   `transferred` (RN-63) y la racha productiva se pone a 0; en `transferred`
 *   se mantiene y también se limpia la racha.
 * - `hard` no suma ni reinicia el avance; `again` en la familia que avanza
 *   vacía `advance_days`; dos `again` seguidos en la misma pista bajan un
 *   nivel (RN-62), nunca por debajo de `noticed`.
 */
export function applyAttemptProgression(
	current: ProgressionState,
	family: AttemptFamily,
	grade: AttemptGrade,
	localDay: string
): AttemptProgression {
	let result: ProgressionResult;
	if (family === 'free_production') {
		if (current.masteryState === 'produced_free') {
			result = applyTransferDetection(current);
		} else {
			// `transferred`: la detección se mantiene; un éxito productivo limpia la racha.
			result = {
				masteryState: current.masteryState,
				advanceDays: [...current.advanceDays],
				consecutiveAgain: { ...current.consecutiveAgain, productive: 0 },
				stateChanged: false
			};
		}
	} else if (grade === 'again') {
		result = advanceOnAgain(current, family);
	} else if (grade === 'hard') {
		result = advanceOnHard(current, family);
	} else {
		result = advanceOnSuccess(current, family, localDay);
	}
	const consecutiveAgain: ConsecutiveAgain = { ...result.consecutiveAgain };
	return {
		masteryState: result.masteryState,
		advanceDays: [...result.advanceDays],
		consecutiveAgain,
		stateChanged: result.stateChanged,
		createProductiveCard:
			current.masteryState === 'noticed' && result.masteryState === 'recognized',
		clearProductiveCard:
			current.masteryState === 'recognized' && result.masteryState === 'noticed'
	};
}

/**
 * Pista que se practica cuando vencen las dos (srs.md §3.3): en `recognized` o
 * superior se practica solo la productiva (la receptiva se considera revisada
 * con la nota del intento, con tope `good`). Devuelve null si no vence ninguna.
 */
export function practiceTrackForDueTracks(
	state: MasteryState,
	due: { receptive: boolean; productive: boolean }
): Track | null {
	if (state === 'captured') return null;
	if (due.receptive && due.productive) {
		return MASTERY_ORDER[state] >= MASTERY_ORDER.recognized ? 'productive' : 'receptive';
	}
	if (due.productive) return 'productive';
	if (due.receptive) return 'receptive';
	return null;
}

// ---------------------------------------------------------------------------
// H-205 PR3 · evaluación de intentos pending (srs.md §4.4; llm.md)
// ---------------------------------------------------------------------------

export type EvaluationCategoryValue =
	| 'blocking_error'
	| 'minor_error'
	| 'correct'
	| 'correct_with_variation';

export const EVALUATION_CATEGORIES: readonly EvaluationCategoryValue[] = [
	'blocking_error',
	'minor_error',
	'correct',
	'correct_with_variation'
];

export function isEvaluationCategory(value: unknown): value is EvaluationCategoryValue {
	return typeof value === 'string' && (EVALUATION_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Categoría del evaluador → nota:
 * `blocking_error` → `again`, `minor_error` → `hard`, `correct` → `good`,
 * `correct_with_variation` → `easy` (srs.md §4.4).
 * En `free_production`, la detección manda: `detected=true` → `good`
 * (transferencia); `detected=false` → `again` (fallo productivo, sin transferir).
 */
export function gradeForEvaluation(
	family: AttemptFamily,
	category: EvaluationCategoryValue,
	detected?: boolean
): AttemptGrade {
	if (family === 'free_production') return detected === true ? 'good' : 'again';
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
