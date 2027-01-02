/**
 * CU-07a · captura manual del lector ("Type a word").
 *
 * La validación real sigue siendo `validateCaptureDraft` (captures-core); aquí
 * solo se mapea el error a la clave de copy y la decisión inicial de repaso.
 */
import type { ReviewReason } from './reader-meaning';

export type ManualErrorKey =
	| 'selectionRequired'
	| 'selectionTooLong'
	| 'sentenceTooLong'
	| 'saveError';

export function manualErrorKey(error: string): ManualErrorKey {
	switch (error) {
		case 'capture_selection_too_long':
			return 'selectionTooLong';
		case 'capture_sentence_too_long':
			return 'sentenceTooLong';
		case 'capture_selection_required':
			return 'selectionRequired';
		default:
			return 'saveError';
	}
}

/** La captura manual no es una búsqueda: su razón es `user` (la escribió el alumno).
 *  Por defecto entra en Review; Don't review también lleva `user`. */
export function manualReviewReason(): ReviewReason {
	return 'user';
}
