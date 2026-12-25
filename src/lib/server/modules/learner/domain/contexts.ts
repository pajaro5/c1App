/**
 * H-303 · dominio puro de contextos (`learner.contexts`; modelo-datos §3.3;
 * RN-02; ADR-010). Un contexto `book` es la frase privada del libro asociada a
 * un `LearnerItem`; nunca sale del espacio del estudiante (ni banco, tutor,
 * admin, logs).
 *
 * Regla del modelo: todo `LearnerItem` con `mastery_state <> 'captured'` tiene
 * ≥ 1 contexto `authentic` o `book`. Los ítems `captured` creados por captura
 * reciben su contexto `book` al confirmar (H-303); el primer encuentro (H-304)
 * añade lo suyo.
 */

export const CONTEXT_KINDS = ['authentic', 'personal', 'book'] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];

export function isContextKind(value: unknown): value is ContextKind {
	return typeof value === 'string' && (CONTEXT_KINDS as readonly string[]).includes(value);
}

/** `learner.contexts.text`: check `length(text) <= 400`. */
export const MAX_CONTEXT_TEXT_LENGTH = 400;

/** Triage final de una captura (H-303; primer-encuentro.md §4.1). */
export const CAPTURE_TRIAGE_FINALS = ['high_value', 'low_frequency', 'book_only'] as const;
export type CaptureTriageFinal = (typeof CAPTURE_TRIAGE_FINALS)[number];

export function isCaptureTriageFinal(value: unknown): value is CaptureTriageFinal {
	return typeof value === 'string' && (CAPTURE_TRIAGE_FINALS as readonly string[]).includes(value);
}

/**
 * Texto del contexto `book` a partir de la frase de la captura: recorta a
 * ≤400 caracteres **en límite de palabra** (sin partir una palabra; sin
 * elipsis). Si la frase no tiene espacios en los primeros 400, corta a 400.
 * Frase vacía/null → `null` (no se crea contexto).
 */
export function truncateBookContextText(sentence: string | null | undefined): string | null {
	if (typeof sentence !== 'string') return null;
	const trimmed = sentence.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length <= MAX_CONTEXT_TEXT_LENGTH) return trimmed;
	const slice = trimmed.slice(0, MAX_CONTEXT_TEXT_LENGTH);
	const lastSpace = slice.lastIndexOf(' ');
	if (lastSpace > 0) {
		const atWord = slice.slice(0, lastSpace).trimEnd();
		if (atWord.length > 0) return atWord;
	}
	return slice.trimEnd();
}
