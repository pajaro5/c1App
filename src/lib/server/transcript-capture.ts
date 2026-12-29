/**
 * Captura de palabras/chunks desde una transcripción de Listening (H-314).
 *
 * Extraído de H-401 (`placement2.ts`) para que H-314 (review de placement) y
 * H-801 (transcripción de Listening auténtico) compartan el mismo camino:
 * selección C-11, deduplicación por (selección, frase), `capture` con
 * `origin='listening'`/`chapter_id=null`, triage sugerido `triage-v1`,
 * propuesta de chunk y gateway content→learner (H-303). Los wrappers de cada
 * pantalla deciden cuándo se permite capturar (review/tras entregar); este
 * módulo no conoce la sesión.
 */
import { getContent } from './content';
import type { CaptureView } from './ports/content';
import { listeningSelectionAt } from '$lib/shared/listening-words';

export class TranscriptCaptureError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string) {
		super(code);
		this.name = 'TranscriptCaptureError';
		this.status = status;
		this.code = code;
	}
}

export interface TranscriptCaptureInput {
	sentence: string;
	start: unknown;
	end: unknown;
}

export interface TranscriptCaptureUpdateInput {
	captureId: string;
	triageFinal?: 'high_value' | 'low_frequency' | 'book_only';
	senseId?: string | null;
	chunkAccepted?: boolean;
}

/** Guarda una palabra/chunk de una frase de transcripción (dueño, idempotente). */
export async function saveTranscriptWord(
	learnerId: string,
	input: TranscriptCaptureInput
): Promise<{ captureId: string; created: boolean }> {
	const sentence = typeof input?.sentence === 'string' ? input.sentence : '';
	const selection = listeningSelectionAt(sentence, input?.start, input?.end);
	if (!selection) throw new TranscriptCaptureError(400, 'invalid_selection');
	const gateway = getContent().captures;
	const existing = (await gateway.listCaptures(learnerId, { origin: 'listening' })).find(
		(entry) => entry.selection === selection && entry.sentence === sentence
	);
	// Idempotente por (selección, frase): volver a guardar la misma palabra no
	// duplica la captura. Mismo criterio que H-314.
	if (existing) return { captureId: existing.id, created: false };
	const created = await gateway.createCapture(learnerId, {
		origin: 'listening',
		chapterId: null,
		selection,
		sentence,
		channel: 'manual'
	});
	if (!created.ok) throw new TranscriptCaptureError(502, 'capture_failed');
	const capture = created.capture;
	let current = capture;
	if (capture.triageSuggested) {
		// Mismo triage del lector: se aplica la sugerencia para que la palabra
		// guardada siga el camino a primer encuentro; high_value con varias
		// acepciones queda pendiente de elegir sentido (como en el Reader).
		const now = new Date();
		await gateway.applyCaptureUpdated(learnerId, {
			captureId: capture.id,
			fields: {
				triageFinal: capture.triageSuggested,
				...(capture.triageSuggested === 'high_value' ? { senseId: null } : {})
			},
			updatedAt: now,
			deviceId: 'listening-review',
			receivedAt: now,
			clockSkew: false
		});
		current = (await gateway.getCapture(learnerId, capture.id)) ?? capture;
	}
	return { captureId: current.id, created: true };
}

/** Confirma/cambia triage, acepción o propuesta de chunk de una captura listening. */
export async function updateTranscriptWord(
	learnerId: string,
	input: TranscriptCaptureUpdateInput
): Promise<CaptureView> {
	const captureId = typeof input?.captureId === 'string' ? input.captureId.trim() : '';
	if (!captureId) throw new TranscriptCaptureError(400, 'invalid_capture');
	const gateway = getContent().captures;
	const capture = await gateway.getCapture(learnerId, captureId);
	if (!capture || capture.origin !== 'listening') {
		throw new TranscriptCaptureError(404, 'invalid_capture');
	}
	const triageFinal = input.triageFinal;
	if (
		triageFinal !== undefined &&
		triageFinal !== 'high_value' &&
		triageFinal !== 'low_frequency' &&
		triageFinal !== 'book_only'
	) {
		throw new TranscriptCaptureError(400, 'invalid_triage');
	}
	const fields: {
		triageFinal?: 'high_value' | 'low_frequency' | 'book_only';
		senseId?: string | null;
		chunkAccepted?: boolean;
	} = {};
	if (triageFinal !== undefined) fields.triageFinal = triageFinal;
	if (input.senseId !== undefined) {
		if (input.senseId !== null && typeof input.senseId !== 'string') {
			throw new TranscriptCaptureError(400, 'invalid_triage');
		}
		fields.senseId = input.senseId;
	}
	if (input.chunkAccepted !== undefined) {
		if (typeof input.chunkAccepted !== 'boolean') {
			throw new TranscriptCaptureError(400, 'invalid_triage');
		}
		fields.chunkAccepted = input.chunkAccepted;
	}
	if (Object.keys(fields).length === 0) throw new TranscriptCaptureError(400, 'invalid_triage');
	const now = new Date();
	const outcome = await gateway.applyCaptureUpdated(learnerId, {
		captureId,
		fields,
		updatedAt: now,
		deviceId: 'listening-review',
		receivedAt: now,
		clockSkew: false
	});
	if (outcome.status === 'rejected') {
		if (outcome.reason === 'capture_not_found') {
			throw new TranscriptCaptureError(404, 'invalid_capture');
		}
		if (outcome.reason === 'invalid_payload') {
			throw new TranscriptCaptureError(400, 'invalid_triage');
		}
		throw new TranscriptCaptureError(409, 'triage_failed');
	}
	const updated = await gateway.getCapture(learnerId, captureId);
	if (!updated) throw new TranscriptCaptureError(404, 'invalid_capture');
	return updated;
}
