/**
 * H-614 · Aprendibilidad automática (`tutor-ia.md` §6, `reparto-papeles.md` §6,
 * `srs.md` §4.2, RN-55). Dominio puro: sin BD, sin LLM, sin red.
 *
 * Regla (agregado de todos los aprendices para una acepción):
 * - 20 intentos productivos o más;
 * - primer acierto (first-try success: `good`/`easy`) < 45 % y más de 4 repasos
 *   hasta `produced_cued` (With cue) → `idiomatic`;
 * - primer acierto > 70 % → `directional`;
 * - en los umbrales exactos (45 % / 70 %) o sin evidencia suficiente → no asigna.
 *
 * La regla no pisa una etiqueta puesta por el curador (`author_kind='admin'`);
 * solo asigna sobre `null` o sobre una etiqueta previa de `system` (y es
 * idempotente si coincide). Nunca escribe en `learner.learner_items`.
 *
 * "Repasos hasta With cue" = repasos productivos (ReviewLogs productivos) hasta
 * el primero con `state_after='produced_cued'`, contando ese; se promedia solo
 * entre los ítems que llegaron a With cue. Si ninguno llegó, no hay evidencia
 * para el umbral de >4 y no se asigna `idiomatic`.
 */
export const LEARNABILITY_VALUES = ['directional', 'aspectual', 'idiomatic'] as const;
export type Learnability = (typeof LEARNABILITY_VALUES)[number];
export type LearnabilityAuthorKind = 'system' | 'admin';

export const LEARNABILITY_MIN_PRODUCTIVE_ATTEMPTS = 20;
export const LEARNABILITY_MAX_FIRST_TRY_PCT = 45;
export const LEARNABILITY_DIRECTIONAL_MIN_FIRST_TRY_PCT = 70;
export const LEARNABILITY_MAX_REVIEWS_TO_WITH_CUE = 4;

export interface LearnabilityEvidence {
	senseId: string;
	/** Aprendices distintos con al menos un repaso productivo de la acepción. */
	students: number;
	/** ReviewLogs productivos (intentos productivos calificados) de la acepción. */
	productiveAttempts: number;
	/** Repasos productivos con nota `good` o `easy` (acierto al primer intento). */
	firstTrySuccesses: number;
	/** Ítems del aprendiz que llegaron a `produced_cued` (With cue). */
	itemsReachedWithCue: number;
	/** Suma de repasos productivos hasta el primer `produced_cued` (incluido). */
	reviewsToWithCueTotal: number;
}

export interface LearnabilityRuleDecision {
	learnability: Learnability;
	/** Motivo auditable (solo cifras agregadas; sin PII ni textos). */
	reason: string;
	firstTrySuccessPct: number;
	avgReviewsToWithCue: number | null;
}

export function isLearnability(value: unknown): value is Learnability {
	return value === 'directional' || value === 'aspectual' || value === 'idiomatic';
}

export function isLearnabilityAuthorKind(value: unknown): value is LearnabilityAuthorKind {
	return value === 'system' || value === 'admin';
}

function coherentEvidence(evidence: LearnabilityEvidence): boolean {
	const numbers = [
		evidence.students,
		evidence.productiveAttempts,
		evidence.firstTrySuccesses,
		evidence.itemsReachedWithCue,
		evidence.reviewsToWithCueTotal
	];
	if (numbers.some((value) => !Number.isInteger(value) || value < 0)) return false;
	if (evidence.firstTrySuccesses > evidence.productiveAttempts) return false;
	if (evidence.productiveAttempts < evidence.firstTrySuccesses) return false;
	return true;
}

/** % de acierto al primer intento; null sin intentos productivos. */
export function firstTrySuccessPct(evidence: LearnabilityEvidence): number | null {
	if (evidence.productiveAttempts <= 0) return null;
	return (evidence.firstTrySuccesses / evidence.productiveAttempts) * 100;
}

/** Media de repasos productivos hasta With cue; null si ningún ítem llegó. */
export function avgReviewsToWithCue(evidence: LearnabilityEvidence): number | null {
	if (evidence.itemsReachedWithCue <= 0) return null;
	return evidence.reviewsToWithCueTotal / evidence.itemsReachedWithCue;
}

function roundOne(value: number): number {
	return Math.round(value * 10) / 10;
}

/** Texto de cifras para la UI admin (sin PII). */
export function formatFirstTrySuccessPct(evidence: LearnabilityEvidence): string {
	const pct = firstTrySuccessPct(evidence);
	return pct === null ? '—' : `${roundOne(pct)}%`;
}

export function formatAvgReviewsToWithCue(evidence: LearnabilityEvidence): string {
	const avg = avgReviewsToWithCue(evidence);
	return avg === null ? '—' : roundOne(avg).toFixed(1);
}

/**
 * Evalúa la regla. Devuelve la etiqueta y su motivo, o null si no procede.
 * Los umbrales se comparan con enteros (sin errores de coma flotante):
 * `< 45 %` ⇔ successes*100 < 45*attempts; `> 70 %` ⇔ successes*100 > 70*attempts;
 * `> 4` repasos ⇔ reviewsTotal > 4*itemsReached.
 */
export function evaluateLearnabilityRule(
	evidence: LearnabilityEvidence
): LearnabilityRuleDecision | null {
	if (!coherentEvidence(evidence)) return null;
	if (evidence.productiveAttempts < LEARNABILITY_MIN_PRODUCTIVE_ATTEMPTS) return null;
	const pct = firstTrySuccessPct(evidence);
	if (pct === null) return null;
	const attempts = evidence.productiveAttempts;
	const successes = evidence.firstTrySuccesses;
	const pctText = `${roundOne(pct)}%`;
	const idiomatic =
		successes * 100 < LEARNABILITY_MAX_FIRST_TRY_PCT * attempts &&
		evidence.itemsReachedWithCue > 0 &&
		evidence.reviewsToWithCueTotal >
			LEARNABILITY_MAX_REVIEWS_TO_WITH_CUE * evidence.itemsReachedWithCue;
	if (idiomatic) {
		const avg = roundOne(evidence.reviewsToWithCueTotal / evidence.itemsReachedWithCue).toFixed(1);
		return {
			learnability: 'idiomatic',
			reason: `Rule: ${attempts} productive attempts, first-try success ${pctText} (<45%), ${avg} reviews to With cue (>4).`,
			firstTrySuccessPct: pct,
			avgReviewsToWithCue: evidence.reviewsToWithCueTotal / evidence.itemsReachedWithCue
		};
	}
	if (successes * 100 > LEARNABILITY_DIRECTIONAL_MIN_FIRST_TRY_PCT * attempts) {
		return {
			learnability: 'directional',
			reason: `Rule: ${attempts} productive attempts, first-try success ${pctText} (>70%).`,
			firstTrySuccessPct: pct,
			avgReviewsToWithCue: avgReviewsToWithCue(evidence)
		};
	}
	return null;
}

/**
 * ¿Puede la regla escribir sobre la etiqueta actual? Sí si no hay etiqueta o si
 * la puso `system`; nunca sobre `admin` (ni sobre legado sin author_kind con
 * etiqueta, que se trata como curado).
 */
export function canRuleAssign(current: {
	learnability: Learnability | null;
	authorKind: LearnabilityAuthorKind | null;
}): boolean {
	if (current.learnability === null) return true;
	return current.authorKind === 'system';
}

/** Resumen para el motivo/UI; solo cifras agregadas. */
export function evidenceSummary(evidence: LearnabilityEvidence): string {
	return `${evidence.students} students, ${evidence.productiveAttempts} productive attempts, first-try success ${formatFirstTrySuccessPct(evidence)}, ${formatAvgReviewsToWithCue(evidence)} reviews to With cue`;
}
