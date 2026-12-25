/**
 * Dominio puro de sync (H-205; sync.md §3.2–3.3, §4, §6; api-eventos §2.1).
 * Sin imports externos.
 */

/** Lote máximo de mutaciones por push (sync.md §3.2). */
export const SYNC_MAX_BATCH = 200;
/** Página máxima de filas del pull (sync.md §3.3). */
export const SYNC_PAGE_SIZE = 500;
/** Retención de `sync.processed_mutations` (sync.md §3.2). */
export const PROCESSED_MUTATION_RETENTION_DAYS = 30;
/** Margen de reloj: `occurred_at` > received_at + 5 min ⇒ clock_skew (§6). */
export const CLOCK_SKEW_MAX_MS = 5 * 60 * 1000;

export const SUPPORTED_MUTATION_TYPES = [
	'attempt.recorded',
	'first_encounter.completed',
	'session.completed',
	// H-302 · capturas del lector (sync.md §2: crear es append; editar es LWW por
	// campo con `updated_at`/`device_id`).
	'capture.created',
	'capture.updated'
] as const;
export type SupportedMutationType = (typeof SUPPORTED_MUTATION_TYPES)[number];

export function isSupportedMutationType(value: unknown): value is SupportedMutationType {
	return typeof value === 'string' && (SUPPORTED_MUTATION_TYPES as readonly string[]).includes(value);
}

/**
 * §6: si `occurred_at` está más de 5 min en el futuro respecto de `received_at`,
 * el servidor usa `received_at` como hora del intento y marca `clock_skew`.
 */
export function effectiveOccurredAt(
	occurredAt: Date,
	receivedAt: Date
): { occurredAt: Date; clockSkew: boolean } {
	if (occurredAt.getTime() > receivedAt.getTime() + CLOCK_SKEW_MAX_MS) {
		return { occurredAt: receivedAt, clockSkew: true };
	}
	return { occurredAt, clockSkew: false };
}

/** Fecha a partir de la cual se podan las mutaciones procesadas (30 días). */
export function processedRetentionCutoff(receivedAt: Date): Date {
	return new Date(receivedAt.getTime() - PROCESSED_MUTATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Motivos de rechazo de una mutación (estables para el cliente). */
export type SyncRejectReason =
	| 'invalid_payload'
	| 'unsupported_type'
	| 'item_not_found'
	| 'invalid_transition'
	| 'attempt_conflict'
	| 'mutation_conflict'
	| 'invalid_chunk'
	| 'invalid_session'
	// H-302 · capturas: `capture_conflict` = mismo id con otro contenido o de
	// otro aprendiz; `chapter_not_found`/`capture_not_found` = no existe o es de
	// otro aprendiz (sin revelar existencia).
	| 'capture_conflict'
	| 'capture_not_found'
	| 'chapter_not_found'
	| 'unknown';

/** ¿La fila `serverSeq` entra en la página del pull (cursor exclusivo)? */
export function isAfterCursor(row: { serverSeq: number }, cursor: number): boolean {
	return row.serverSeq > cursor;
}
