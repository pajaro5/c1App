/**
 * Punto 51/55 · lógica pura de significado y decisión de repaso del lector.
 *
 * El servidor (`POST /api/v1/reading/meanings` y `/meaning/check`) es la fuente
 * de verdad de POS, `review`, `phraseOffer`, `correct`/`why` y del reinicio SRS.
 * Aquí solo se mapean estados/resultados y se conserva el mapeo legacy de
 * `triage_*` para pintar capturas antiguas; no se recalculan umbrales ni se
 * detecta una expresión más larga.
 */
export type ReviewChoice = 'review' | 'skip';
export type ReviewReason = 'looked_up' | 'book_specific' | 'rare_word' | 'user';
export type MeaningStatus = 'verified' | 'unverified' | 'reported';
export type MeaningOutcome = 'fit' | 'not_fit' | 'not_fit_final' | 'not_authorized' | 'unavailable';
export type MeaningCheckUiState =
	| 'idle'
	| 'checking'
	| 'fit'
	| 'not_fit'
	| 'not_fit_final'
	| 'not_authorized'
	| 'unavailable'
	| 'error';

export interface ReviewDecision {
	choice: ReviewChoice;
	reason: ReviewReason;
}

/** Mapeo de capturas legacy (`triage_final`) a la decisión nueva. */
export function reviewFromLegacyTriage(triage: string | null | undefined): ReviewDecision {
	if (triage === 'high_value') return { choice: 'review', reason: 'looked_up' };
	if (triage === 'book_only') return { choice: 'skip', reason: 'book_specific' };
	if (triage === 'low_frequency') return { choice: 'skip', reason: 'rare_word' };
	return { choice: 'review', reason: 'looked_up' };
}

export interface CaptureReviewFields {
	reviewChoice?: string | null;
	reviewReason?: string | null;
	triageFinal?: string | null;
}

/** Decisión efectiva de una captura: campos nuevos y, si faltan, legacy. */
export function captureReviewDecision(capture: CaptureReviewFields): ReviewDecision {
	const legacy = reviewFromLegacyTriage(capture.triageFinal);
	const choice: ReviewChoice =
		capture.reviewChoice === 'review' || capture.reviewChoice === 'skip'
			? capture.reviewChoice
			: legacy.choice;
	const reason: ReviewReason =
		capture.reviewReason === 'looked_up' ||
		capture.reviewReason === 'book_specific' ||
		capture.reviewReason === 'rare_word' ||
		capture.reviewReason === 'user'
			? capture.reviewReason
			: legacy.reason;
	return { choice, reason };
}

/** Dos significados son el mismo si comparten sentido; si no hay, por glosa. */
export function isSameMeaning(
	a: { senseId?: string | null; gloss: string },
	b: { senseId?: string | null; gloss: string }
): boolean {
	if (a.senseId && b.senseId) return a.senseId === b.senseId;
	return a.gloss.trim() === b.gloss.trim();
}

/** Estado de UI tras la respuesta de `/meaning/check`. */
export function checkStateFromOutcome(outcome: string): MeaningCheckUiState {
	switch (outcome) {
		case 'fit':
			return 'fit';
		case 'not_fit':
			return 'not_fit';
		case 'not_fit_final':
			return 'not_fit_final';
		case 'not_authorized':
			return 'not_authorized';
		case 'unavailable':
			return 'unavailable';
		default:
			return 'error';
	}
}

/** ¿El veredicto permite guardar el significado como verificado? */
export function isVerifiedState(state: MeaningCheckUiState): boolean {
	return state === 'fit' || state === 'not_fit_final';
}

/** ¿Se puede guardar como no verificado (sin IA/red/fallo)? */
export function isUnverifiedState(state: MeaningCheckUiState): boolean {
	return (
		state === 'idle' ||
		state === 'not_authorized' ||
		state === 'unavailable' ||
		state === 'error'
	);
}

/** El guardado verificado usa el correcto revelado en el 2.º fallo. */
export function shouldSaveCorrectMeaning(state: MeaningCheckUiState): boolean {
	return state === 'not_fit_final';
}
