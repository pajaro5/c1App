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
	proposedChunkMax: 200
} as const;

/** Captura tal como la guarda Dexie y la devuelve el pull (camelCase). */
export interface SyncCaptureRecord {
	id: string;
	chapterId: string;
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
	status: CaptureStatus;
	createdAt: string;
	serverSeq?: number | null;
	[key: string]: unknown;
}

export interface CaptureDraft {
	chapterId: string;
	selection: string;
	sentence?: string | null;
	channel: CaptureChannel;
}

export interface NormalizedCaptureDraft {
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
}

export type CaptureValidationError =
	| 'capture_chapter_required'
	| 'capture_selection_required'
	| 'capture_selection_too_long'
	| 'capture_sentence_too_long'
	| 'capture_channel_invalid'
	| 'capture_update_empty'
	| 'capture_triage_invalid'
	| 'capture_chunk_invalid';

/** Campos editables en local (camelCase); el payload los mapea a snake_case. */
export interface CaptureUpdateFields {
	selection?: string;
	sentence?: string | null;
	triageFinal?: CaptureTriage | null;
	chunkAccepted?: boolean | null;
	proposedChunk?: string | null;
}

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
	return { ok: true, value: { chapterId, selection, sentence, channel: input.channel } };
}

/** `capture.created` payload (snake_case). */
export function buildCaptureCreatedPayload(input: {
	id: string;
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
}): { capture: { id: string; chapter_id: string; selection: string; sentence: string | null; channel: CaptureChannel } } {
	return {
		capture: {
			id: input.id,
			chapter_id: input.chapterId,
			selection: input.selection,
			sentence: input.sentence,
			channel: input.channel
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
	} = {};
	if (input.fields.selection !== undefined) fields.selection = input.fields.selection;
	if (input.fields.sentence !== undefined) fields.sentence = input.fields.sentence;
	if (input.fields.triageFinal !== undefined) fields.triage_final = input.fields.triageFinal;
	if (input.fields.chunkAccepted !== undefined) fields.chunk_accepted = input.fields.chunkAccepted;
	if (input.fields.proposedChunk !== undefined) fields.proposed_chunk = input.fields.proposedChunk;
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
		...(fields.proposedChunk !== undefined ? { proposedChunk: fields.proposedChunk } : {})
	};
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
		senseId: null,
		learnerItemId: null,
		gloss: null,
		status: 'new',
		createdAt: input.createdAt,
		serverSeq: null
	};
}
