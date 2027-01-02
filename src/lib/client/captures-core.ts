/**
 * H-302 · lógica pura de capturas en el cliente (sin Dexie ni Svelte).
 *
 * - Captura desde el Reader: `selection` 1..200 caracteres; `sentence` privada
 *   ≤40 palabras y ≤500 caracteres (null si no hay); `channel` manual|ocr|kindle.
 * - Payloads de sync:
 *   - `capture.created`: `{capture:{id, chapter_id, selection, sentence, channel}}`
 *     (la glosa/lema/triage **no** los manda el cliente: los calcula content al
 *     aplicar; `id` es UUID v7 del cliente).
 *   - `capture.updated`: `{capture_id, fields:{selection?,sentence?,triage_final?,
 *     chunk_accepted?,proposed_chunk?}, updated_at, device_id}` (LWW por campo
 *     en content; `sentence` privada).
 * - Registro local/pull `SyncCaptureRecord` (camelCase, misma forma que el pull).
 *
 * La `sentence` es privada (ADR-010): nunca debe ir a URLs, logs ni analytics.
 */

export const CAPTURE_CHANNELS = ['manual', 'ocr', 'kindle'] as const;
export type CaptureChannel = (typeof CAPTURE_CHANNELS)[number];

export const CAPTURE_TRIAGE_VALUES = ['high_value', 'low_frequency', 'book_only'] as const;
export type CaptureTriage = (typeof CAPTURE_TRIAGE_VALUES)[number];
export type CaptureStatus = 'new' | 'triaged' | 'resolved';

export const CAPTURE_LIMITS = {
	selectionMax: 200,
	sentenceMaxWords: 40,
	sentenceMaxChars: 500,
	glossMaxChars: 500,
	proposedChunkMax: 200
} as const;

/** Captura tal como la guarda Dexie y la devuelve el pull (camelCase). */
export interface SyncCaptureRecord {
	id: string;
	chapterId: string | null;
	/** H-808: artículo privado (solo origin reading_p8). */
	articleId?: string | null;
	origin?: 'reading' | 'listening' | 'reading_p8';
	selection: string;
	/** Frase privada del libro; null si no se aportó. Nunca sale del dispositivo salvo al propio servidor. */
	sentence: string | null;
	channel: CaptureChannel;
	lemma: string | null;
	zipf: number | null;
	triageSuggested: CaptureTriage | null;
	triageFinal: CaptureTriage | null;
	triageRulesVersion: string | null;
	proposedChunk: string | null;
	chunkAccepted: boolean | null;
	senseId: string | null;
	learnerItemId: string | null;
	gloss: string | null;
	/** Puntos 51/55 · campos nuevos (pull aditivo; legacy se mapea en servidor). */
	reviewChoice?: 'review' | 'skip' | null;
	reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
	meaningStatus?: 'verified' | 'unverified' | 'reported';
	meaningCheckedAt?: string | null;
	reportedAt?: string | null;
	reviewLegacyMapped?: boolean;
	status: CaptureStatus;
	createdAt: string;
	serverSeq?: number | null;
	// H-303 (los añade content en `CaptureView`; el pull es passthrough y se
	// conservan tal cual en Dexie/`listChapterCaptures`).
	/** Código estable del motivo de la sugerencia (`core_list`, `useful_chunk`, ...). */
	triageReason?: string | null;
	/** Acepciones candidatas (PHaVE + runtime; solo `{senseId, definition}`). */
	senseCandidates?: Array<{ senseId: string; definition: string }>;
	/** RN-14: aviso de sobrecarga (>15 high_value confirmadas en el capítulo). */
	overloadWarning?: boolean;
	/** RN-14: nº de capturas confirmadas high_value del capítulo (derivado). */
	chapterHighValueCount?: number;
	[key: string]: unknown;
}

export interface CaptureDraft {
	chapterId: string;
	selection: string;
	sentence?: string | null;
	channel: CaptureChannel;
	/** Encargo tanda 2 · significado elegido en la glosa (presentación); opcional. */
	gloss?: string | null;
	/** Encargo tanda 2 · acepción PHaVE elegida; opcional. */
	senseId?: string | null;
	/** Puntos 51/55 (opcionales; se envían en capture.created). */
	reviewChoice?: 'review' | 'skip' | null;
	reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: string | null;
}

export interface NormalizedCaptureDraft {
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
	gloss?: string | null;
	senseId?: string | null;
	reviewChoice?: 'review' | 'skip' | null;
	reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: string | null;
}

export type CaptureValidationError =
	| 'capture_chapter_required'
	| 'capture_selection_required'
	| 'capture_selection_too_long'
	| 'capture_sentence_too_long'
	| 'capture_channel_invalid'
	| 'capture_gloss_invalid'
	| 'capture_update_empty'
	| 'capture_triage_invalid'
	| 'capture_chunk_invalid'
	| 'capture_sense_invalid';

/** Campos editables en local (camelCase); el payload los mapea a snake_case. */
export interface CaptureUpdateFields {
	selection?: string;
	sentence?: string | null;
	triageFinal?: CaptureTriage | null;
	chunkAccepted?: boolean | null;
	proposedChunk?: string | null;
	/** H-303: acepción elegida (UUID|null) → `sense_id`; LWW en content. */
	senseId?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCaptureChannel(value: unknown): value is CaptureChannel {
	return typeof value === 'string' && (CAPTURE_CHANNELS as readonly string[]).includes(value);
}

export function isCaptureTriage(value: unknown): value is CaptureTriage {
	return typeof value === 'string' && (CAPTURE_TRIAGE_VALUES as readonly string[]).includes(value);
}

/** Recorta la selección; null si vacía o >200. */
export function normalizeCaptureSelection(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > CAPTURE_LIMITS.selectionMax) return null;
	return trimmed;
}

/**
 * Normaliza la frase: `null` si vacía/ausente; ≤40 palabras y ≤500 caracteres.
 * Devuelve `undefined` si es inválida (demasiado larga o no es texto).
 */
export function normalizeCaptureSentence(value: unknown): string | null | undefined {
	if (value === null || value === undefined) return null;
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length > CAPTURE_LIMITS.sentenceMaxChars) return undefined;
	const words = trimmed.split(/\s+/).filter((word) => word.length > 0);
	if (words.length > CAPTURE_LIMITS.sentenceMaxWords) return undefined;
	return trimmed;
}

export type CaptureValidationResult =
	| { ok: true; value: NormalizedCaptureDraft }
	| { ok: false; error: CaptureValidationError };

/** Valida y normaliza una captura antes de guardarla offline/encolarla. */
export function validateCaptureDraft(input: CaptureDraft): CaptureValidationResult {
	const chapterId = typeof input.chapterId === 'string' ? input.chapterId.trim() : '';
	if (chapterId.length === 0) return { ok: false, error: 'capture_chapter_required' };
	const selection = normalizeCaptureSelection(input.selection);
	if (selection === null) {
		return {
			ok: false,
			error:
				typeof input.selection === 'string' && input.selection.trim().length > CAPTURE_LIMITS.selectionMax
					? 'capture_selection_too_long'
					: 'capture_selection_required'
		};
	}
	if (!isCaptureChannel(input.channel)) return { ok: false, error: 'capture_channel_invalid' };
	const sentence = normalizeCaptureSentence(input.sentence);
	if (sentence === undefined) return { ok: false, error: 'capture_sentence_too_long' };
	let gloss: string | null = null;
	if (input.gloss !== undefined && input.gloss !== null) {
		if (typeof input.gloss !== 'string') return { ok: false, error: 'capture_gloss_invalid' };
		const trimmed = input.gloss.trim();
		if (trimmed.length > CAPTURE_LIMITS.glossMaxChars) {
			return { ok: false, error: 'capture_gloss_invalid' };
		}
		gloss = trimmed.length > 0 ? trimmed : null;
	}
	let senseId: string | null = null;
	if (input.senseId !== undefined && input.senseId !== null) {
		if (typeof input.senseId !== 'string' || !UUID_RE.test(input.senseId.trim())) {
			return { ok: false, error: 'capture_sense_invalid' };
		}
		senseId = input.senseId.trim();
	}
	const reviewChoice = input.reviewChoice ?? null;
	if (reviewChoice !== null && reviewChoice !== 'review' && reviewChoice !== 'skip') {
		return { ok: false, error: 'capture_triage_invalid' };
	}
	const reviewReason = input.reviewReason ?? null;
	if (
		reviewReason !== null &&
		!['looked_up', 'book_specific', 'rare_word', 'user'].includes(reviewReason)
	) {
		return { ok: false, error: 'capture_triage_invalid' };
	}
	const meaningStatus = input.meaningStatus ?? 'unverified';
	if (meaningStatus !== 'verified' && meaningStatus !== 'unverified') {
		return { ok: false, error: 'capture_gloss_invalid' };
	}
	const meaningCheckedAt = input.meaningCheckedAt ?? null;
	if (meaningCheckedAt !== null && (typeof meaningCheckedAt !== 'string' || Number.isNaN(new Date(meaningCheckedAt).getTime()))) {
		return { ok: false, error: 'capture_gloss_invalid' };
	}
	return {
		ok: true,
		value: {
			chapterId,
			selection,
			sentence,
			channel: input.channel,
			gloss,
			senseId,
			reviewChoice,
			reviewReason,
			meaningStatus,
			meaningCheckedAt
		}
	};
}

/** `capture.created` payload (snake_case). */
export function buildCaptureCreatedPayload(input: {
	id: string;
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
	gloss?: string | null;
	senseId?: string | null;
	reviewChoice?: 'review' | 'skip' | null;
	reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: string | null;
}): {
	capture: {
		id: string;
		chapter_id: string;
		selection: string;
		sentence: string | null;
		channel: CaptureChannel;
		gloss?: string;
		sense_id?: string;
		review_choice?: 'review' | 'skip';
		review_reason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user';
		meaning_status?: 'verified' | 'unverified';
		meaning_checked_at?: string;
	};
} {
	return {
		capture: {
			id: input.id,
			chapter_id: input.chapterId,
			selection: input.selection,
			sentence: input.sentence,
			channel: input.channel,
			...(input.gloss ? { gloss: input.gloss } : {}),
			...(input.senseId ? { sense_id: input.senseId } : {}),
			...(input.reviewChoice ? { review_choice: input.reviewChoice } : {}),
			...(input.reviewReason ? { review_reason: input.reviewReason } : {}),
			...(input.meaningStatus ? { meaning_status: input.meaningStatus } : {}),
			...(input.meaningCheckedAt ? { meaning_checked_at: input.meaningCheckedAt } : {})
		}
	};
}

export type CaptureUpdateValidationResult =
	| { ok: true; value: CaptureUpdateFields }
	| { ok: false; error: CaptureValidationError };

/** Valida/normaliza un parche de captura (solo campos editables; LWW por campo). */
export function validateCaptureUpdateFields(input: CaptureUpdateFields): CaptureUpdateValidationResult {
	const out: CaptureUpdateFields = {};
	let count = 0;
	if (input.selection !== undefined) {
		const selection = normalizeCaptureSelection(input.selection);
		if (selection === null) {
			return {
				ok: false,
				error:
					typeof input.selection === 'string' && input.selection.trim().length > CAPTURE_LIMITS.selectionMax
						? 'capture_selection_too_long'
						: 'capture_selection_required'
			};
		}
		out.selection = selection;
		count += 1;
	}
	if (input.sentence !== undefined) {
		const sentence = normalizeCaptureSentence(input.sentence);
		if (sentence === undefined) return { ok: false, error: 'capture_sentence_too_long' };
		out.sentence = sentence;
		count += 1;
	}
	if (input.triageFinal !== undefined) {
		if (input.triageFinal !== null && !isCaptureTriage(input.triageFinal)) {
			return { ok: false, error: 'capture_triage_invalid' };
		}
		out.triageFinal = input.triageFinal;
		count += 1;
	}
	if (input.chunkAccepted !== undefined) {
		if (input.chunkAccepted !== null && typeof input.chunkAccepted !== 'boolean') {
			return { ok: false, error: 'capture_update_empty' };
		}
		out.chunkAccepted = input.chunkAccepted;
		count += 1;
	}
	if (input.proposedChunk !== undefined) {
		if (input.proposedChunk === null) {
			out.proposedChunk = null;
		} else if (typeof input.proposedChunk === 'string') {
			const chunk = input.proposedChunk.trim();
			if (chunk.length === 0 || chunk.length > CAPTURE_LIMITS.proposedChunkMax) {
				return { ok: false, error: 'capture_chunk_invalid' };
			}
			out.proposedChunk = chunk;
		} else {
			return { ok: false, error: 'capture_chunk_invalid' };
		}
		count += 1;
	}
	if (input.senseId !== undefined) {
		if (input.senseId === null) {
			out.senseId = null;
		} else if (typeof input.senseId === 'string' && UUID_RE.test(input.senseId.trim())) {
			out.senseId = input.senseId.trim();
		} else {
			return { ok: false, error: 'capture_sense_invalid' };
		}
		count += 1;
	}
	if (count === 0) return { ok: false, error: 'capture_update_empty' };
	return { ok: true, value: out };
}

/** `capture.updated` payload (snake_case; solo campos presentes). */
export function buildCaptureUpdatePayload(input: {
	captureId: string;
	fields: CaptureUpdateFields;
	updatedAt: string;
	deviceId?: string | null;
}): {
	capture_id: string;
	fields: {
		selection?: string;
		sentence?: string | null;
		triage_final?: CaptureTriage | null;
		chunk_accepted?: boolean | null;
		proposed_chunk?: string | null;
		sense_id?: string | null;
	};
	updated_at: string;
	device_id?: string;
} {
	const fields: {
		selection?: string;
		sentence?: string | null;
		triage_final?: CaptureTriage | null;
		chunk_accepted?: boolean | null;
		proposed_chunk?: string | null;
		sense_id?: string | null;
	} = {};
	if (input.fields.selection !== undefined) fields.selection = input.fields.selection;
	if (input.fields.sentence !== undefined) fields.sentence = input.fields.sentence;
	if (input.fields.triageFinal !== undefined) fields.triage_final = input.fields.triageFinal;
	if (input.fields.chunkAccepted !== undefined) fields.chunk_accepted = input.fields.chunkAccepted;
	if (input.fields.proposedChunk !== undefined) fields.proposed_chunk = input.fields.proposedChunk;
	if (input.fields.senseId !== undefined) fields.sense_id = input.fields.senseId;
	return {
		capture_id: input.captureId,
		fields,
		updated_at: input.updatedAt,
		...(input.deviceId ? { device_id: input.deviceId } : {})
	};
}

/** Aplica un parche ya normalizado al registro local (optimista; el pull manda). */
export function applyCaptureUpdate(
	capture: SyncCaptureRecord,
	fields: CaptureUpdateFields
): SyncCaptureRecord {
	return {
		...capture,
		...(fields.selection !== undefined ? { selection: fields.selection } : {}),
		...(fields.sentence !== undefined ? { sentence: fields.sentence } : {}),
		...(fields.triageFinal !== undefined ? { triageFinal: fields.triageFinal } : {}),
		...(fields.chunkAccepted !== undefined ? { chunkAccepted: fields.chunkAccepted } : {}),
		...(fields.proposedChunk !== undefined ? { proposedChunk: fields.proposedChunk } : {}),
		...(fields.senseId !== undefined ? { senseId: fields.senseId } : {})
	};
}

/**
 * H-303 (aprobado A): reconciliación de contextos al aplicar un pull. El pull
 * de `contexts` es delta por cursor y no tiene tombstones; los borrados se
 * deducen de la captura actualizada:
 * - `learnerItemId` local X → `null`: el ítem X se borró por re-triage
 *   (prístino) → borrar el ítem local X y TODOS sus contexts.
 * - la captura deja de ser `high_value` + sense + ítem (book_only /
 *   low_frequency / high sin sense; ítem conservado o sin ítem) → borrar solo
 *   el context `source=captureId`.
 * - `high_value` + sense + ítem: no se borra nada (el context llega en el delta
 *   y se conserva).
 * Devuelve ids a borrar (null si no aplica); función pura para test unitario.
 */
export interface CaptureContextReconciliation {
	deleteItemId: string | null;
	removeSourceContextCaptureId: string | null;
}

export function reconcileCaptureContexts(
	previous: Pick<SyncCaptureRecord, 'learnerItemId'> | null | undefined,
	incoming: Pick<SyncCaptureRecord, 'id' | 'learnerItemId' | 'triageFinal' | 'senseId'>
): CaptureContextReconciliation {
	if (!previous) return { deleteItemId: null, removeSourceContextCaptureId: null };
	const previousItemId =
		typeof previous.learnerItemId === 'string' && previous.learnerItemId.length > 0
			? previous.learnerItemId
			: null;
	const nextItemId =
		typeof incoming.learnerItemId === 'string' && incoming.learnerItemId.length > 0
			? incoming.learnerItemId
			: null;
	if (previousItemId && nextItemId === null) {
		// Ítem borrado por re-triage: sus contextos caen con él (cascada).
		return { deleteItemId: previousItemId, removeSourceContextCaptureId: null };
	}
	const hasSense = typeof incoming.senseId === 'string' && incoming.senseId.length > 0;
	const keepsContext = incoming.triageFinal === 'high_value' && hasSense && nextItemId !== null;
	return {
		deleteItemId: null,
		removeSourceContextCaptureId: keepsContext ? null : incoming.id
	};
}

/**
 * H-303: ids de contextos locales a borrar según la reconciliación anterior.
 * - `deleteItemId`: todos los contexts de ese ítem (ítem borrado por re-triage).
 * - `removeSourceContextCaptureId`: contexts con ese `source` (contexto retirado
 *   de un ítem conservado; `source` NO es índice Dexie, se filtra en memoria).
 * Función pura: la usa `applyPullPage` y se testea sin IndexedDB.
 */
export function selectContextRemovalIds(
	contexts: ReadonlyArray<{ id: string; learnerItemId?: string | null; source?: string | null }>,
	reconciliation: CaptureContextReconciliation
): string[] {
	const ids = new Set<string>();
	if (reconciliation.deleteItemId) {
		for (const context of contexts) {
			if (context.learnerItemId === reconciliation.deleteItemId) ids.add(context.id);
		}
	}
	if (reconciliation.removeSourceContextCaptureId) {
		for (const context of contexts) {
			if (context.source === reconciliation.removeSourceContextCaptureId) ids.add(context.id);
		}
	}
	return [...ids];
}

/** Captura local nueva (sin glosa ni triage: se completan al sincronizar). */
export function localCaptureFromDraft(input: {
	id: string;
	draft: NormalizedCaptureDraft;
	createdAt: string;
}): SyncCaptureRecord {
	return {
		id: input.id,
		chapterId: input.draft.chapterId,
		selection: input.draft.selection,
		sentence: input.draft.sentence,
		channel: input.draft.channel,
		lemma: null,
		zipf: null,
		triageSuggested: null,
		triageFinal: null,
		triageRulesVersion: null,
		proposedChunk: null,
		chunkAccepted: null,
		senseId: input.draft.senseId ?? null,
		learnerItemId: null,
		gloss: input.draft.gloss ?? null,
		reviewChoice: input.draft.reviewChoice ?? null,
		reviewReason: input.draft.reviewReason ?? null,
		meaningStatus: input.draft.meaningStatus ?? 'unverified',
		meaningCheckedAt: input.draft.meaningCheckedAt ?? null,
		reportedAt: null,
		reviewLegacyMapped: false,
		status: 'new',
		createdAt: input.createdAt,
		serverSeq: null
	};
}
