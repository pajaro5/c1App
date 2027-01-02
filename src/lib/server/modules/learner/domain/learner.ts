/**
 * Modelo de ítems y progresión de estados (srs.md §1 y §3; H-102).
 *
 * Dominio puro: sin imports externos. La programación FSRS vive en
 * `src/lib/shared/fsrs` y se aplica en la capa de aplicación; aquí están las
 * reglas de estado, `advance_days` y `consecutive_again`:
 * - RN-61: dos éxitos en días locales distintos hacen avanzar un nivel.
 * - RN-04: el reconocimiento solo puede llevar hasta `recognized`.
 * - RN-62: fallo repetido (2 `again` seguidos en la misma pista) baja
 *   exactamente un nivel, nunca por debajo de `noticed`.
 * - RN-63: `transferred` no es terminal; un fallo repetido lo devuelve a
 *   `produced_free` (la evidencia de transferencia queda en el historial).
 * - `hard` no suma ni reinicia el avance; un éxito o un `hard` ponen a 0 la
 *   racha de fallos de su pista.
 */

export const MASTERY_STATES = [
	'captured',
	'noticed',
	'recognized',
	'produced_cued',
	'produced_free',
	'transferred'
] as const;
export type MasteryState = (typeof MASTERY_STATES)[number];

/** H-206 · Repertoire: número de `LearnerItem` del aprendiz por estado (todos los estados presentes). */
export type RepertoireCounts = Record<MasteryState, number>;

/** Orden total de estados (srs.md §1). */
export const MASTERY_ORDER: Record<MasteryState, number> = {
	captured: 0,
	noticed: 1,
	recognized: 2,
	produced_cued: 3,
	produced_free: 4,
	transferred: 5
};

export const TRACKS = ['receptive', 'productive'] as const;
export type Track = (typeof TRACKS)[number];

export const ITEM_ORIGINS = [
	'capture',
	'core',
	'placement',
	'tutor',
	'error_review',
	'dictogloss'
] as const;
export type ItemOrigin = (typeof ITEM_ORIGINS)[number];

export const PROGRESSION_FAMILIES = [
	'recognition',
	'cued_recall',
	'production',
	'free_production'
] as const;
export type ProgressionFamily = (typeof PROGRESSION_FAMILIES)[number];

export interface ConsecutiveAgain {
	receptive: number;
	productive: number;
}

export const ZERO_CONSECUTIVE_AGAIN: ConsecutiveAgain = { receptive: 0, productive: 0 };

export interface ProgressionState {
	masteryState: MasteryState;
	advanceDays: readonly string[];
	consecutiveAgain: ConsecutiveAgain;
}

export interface ProgressionResult extends ProgressionState {
	stateChanged: boolean;
}

export function isMasteryState(value: unknown): value is MasteryState {
	return typeof value === 'string' && (MASTERY_STATES as readonly string[]).includes(value);
}

export function isItemOrigin(value: unknown): value is ItemOrigin {
	return typeof value === 'string' && (ITEM_ORIGINS as readonly string[]).includes(value);
}

export function isProgressionFamily(value: unknown): value is ProgressionFamily {
	return typeof value === 'string' && (PROGRESSION_FAMILIES as readonly string[]).includes(value);
}

/** `recognition` actualiza la pista receptiva; el resto, la productiva (srs.md §2). */
export function familyTrack(family: ProgressionFamily): Track {
	return family === 'recognition' ? 'receptive' : 'productive';
}

/** Familia que hace avanzar el estado actual (srs.md §3.2). */
export function advancingFamily(state: MasteryState): ProgressionFamily | null {
	switch (state) {
		case 'noticed':
			return 'recognition';
		case 'recognized':
			return 'cued_recall';
		case 'produced_cued':
			return 'production';
		default:
			return null;
	}
}

/** Estado siguiente al completar los dos días de avance en la familia que avanza. */
function nextStateAfterAdvance(state: MasteryState): MasteryState {
	switch (state) {
		case 'noticed':
			return 'recognized';
		case 'recognized':
			return 'produced_cued';
		case 'produced_cued':
			return 'produced_free';
		default:
			return state;
	}
}

/** Estado tras un fallo repetido: exactamente un nivel abajo, nunca por debajo de `noticed`. */
export function stateAfterRepeatedFailure(state: MasteryState): MasteryState {
	switch (state) {
		case 'transferred':
			return 'produced_free';
		case 'produced_free':
			return 'produced_cued';
		case 'produced_cued':
			return 'recognized';
		case 'recognized':
			return 'noticed';
		default:
			return state;
	}
}

/**
 * Éxito (nota `good` o `easy`) en una familia.
 * - Solo la familia que avanza el estado actual suma `advance_days`; dos días
 *   locales distintos hacen avanzar un nivel y vacían el contador.
 * - Un éxito posterior a `recognized` en `recognition` no cambia el estado
 *   (RN-04); sí actualiza la pista receptiva, que es cosa del llamador.
 */
export function advanceOnSuccess(
	current: ProgressionState,
	family: ProgressionFamily,
	localDay: string
): ProgressionResult {
	const track = familyTrack(family);
	const consecutiveAgain: ConsecutiveAgain = { ...current.consecutiveAgain, [track]: 0 };
	const advancing = advancingFamily(current.masteryState);
	if (advancing !== family) {
		return {
			masteryState: current.masteryState,
			advanceDays: [...current.advanceDays],
			consecutiveAgain,
			stateChanged: false
		};
	}
	const advanceDays = current.advanceDays.includes(localDay)
		? [...current.advanceDays]
		: [...current.advanceDays, localDay].sort();
	if (advanceDays.length >= 2) {
		const next = nextStateAfterAdvance(current.masteryState);
		return {
			masteryState: next,
			advanceDays: [],
			consecutiveAgain,
			stateChanged: next !== current.masteryState
		};
	}
	return {
		masteryState: current.masteryState,
		advanceDays,
		consecutiveAgain,
		stateChanged: false
	};
}

/** `hard`: no suma ni reinicia el avance; pone a 0 la racha de fallos de su pista. */
export function advanceOnHard(
	current: ProgressionState,
	family: ProgressionFamily
): ProgressionResult {
	const track = familyTrack(family);
	return {
		masteryState: current.masteryState,
		advanceDays: [...current.advanceDays],
		consecutiveAgain: { ...current.consecutiveAgain, [track]: 0 },
		stateChanged: false
	};
}

/**
 * Fallo (`again`) en una familia:
 * - Un fallo en la familia que avanza el estado vacía `advance_days`.
 * - La racha de la pista sube; al llegar a 2, el estado baja un nivel (nunca
 *   por debajo de `noticed`), se vacía `advance_days` y la racha se consume.
 */
export function advanceOnAgain(
	current: ProgressionState,
	family: ProgressionFamily
): ProgressionResult {
	const track = familyTrack(family);
	const advancing = advancingFamily(current.masteryState);
	let advanceDays = advancing === family ? [] : [...current.advanceDays];
	const consecutiveAgain: ConsecutiveAgain = {
		...current.consecutiveAgain,
		[track]: current.consecutiveAgain[track] + 1
	};
	if (consecutiveAgain[track] >= 2) {
		consecutiveAgain[track] = 0;
		const next = stateAfterRepeatedFailure(current.masteryState);
		advanceDays = [];
		return {
			masteryState: next,
			advanceDays,
			consecutiveAgain,
			stateChanged: next !== current.masteryState
		};
	}
	return {
		masteryState: current.masteryState,
		advanceDays,
		consecutiveAgain,
		stateChanged: false
	};
}

/**
 * Detección de transferencia (CU-10, `free_production`): uso correcto y no
 * pedido en `produced_free` → `transferred` (RN-63). No es un éxito de familia:
 * se registra como revisión productiva `good` en el llamador.
 */
export function applyTransferDetection(current: ProgressionState): ProgressionResult {
	if (current.masteryState !== 'produced_free') {
		return {
			masteryState: current.masteryState,
			advanceDays: [...current.advanceDays],
			consecutiveAgain: { ...current.consecutiveAgain },
			stateChanged: false
		};
	}
	return {
		masteryState: 'transferred',
		advanceDays: [],
		consecutiveAgain: { ...current.consecutiveAgain, productive: 0 },
		stateChanged: true
	};
}

/** ¿La tarjeta productiva debe existir en este estado? (CHECK de la tabla; srs.md §3.2) */
export function requiresProductiveCard(state: MasteryState): boolean {
	return MASTERY_ORDER[state] >= MASTERY_ORDER.recognized;
}

/** ¿La tarjeta receptiva debe existir en este estado? (CHECK de la tabla) */
export function requiresReceptiveCard(state: MasteryState): boolean {
	return state !== 'captured';
}
