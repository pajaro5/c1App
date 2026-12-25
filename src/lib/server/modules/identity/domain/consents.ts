/**
 * Dominio puro de consentimientos (H-306; privacidad.md §3; modelo-datos §3.1;
 * RN-69; CU-01/CU-24; ADR-041 — la evaluación IA es definitiva, sin tutor).
 *
 * Un consentimiento nunca se edita: se concede (fila nueva), se revoca
 * (`revoked_at`) y volver a darlo crea otra fila. La evidencia es el historial:
 * `document_version` es la versión exacta del texto aceptado.
 */

export const CONSENT_KINDS = ['privacy_notice', 'llm_transfer', 'voice_recording'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];

export function isConsentKind(value: unknown): value is ConsentKind {
	return typeof value === 'string' && (CONSENT_KINDS as readonly string[]).includes(value);
}

/** Longitud máxima de `document_version` (p. ej. `privacy-notice-v1`). */
export const MAX_DOCUMENT_VERSION_LENGTH = 120;

/**
 * Normaliza la versión del documento aceptado: recorta y exige una etiqueta
 * corta y estable (`[A-Za-z0-9][A-Za-z0-9._-]*`). Devuelve null si no es válida.
 */
export function normalizeDocumentVersion(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_DOCUMENT_VERSION_LENGTH) return null;
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) return null;
	return trimmed;
}

/** `subject_id` reservado en el MVP: null o UUID; cualquier otra cosa es inválida. */
export function normalizeConsentSubjectId(value: unknown): string | null | undefined {
	if (value === undefined || value === null) return null;
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return null;
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
		return undefined;
	}
	return trimmed;
}
