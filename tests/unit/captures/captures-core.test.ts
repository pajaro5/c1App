/**
 * H-302 · lógica pura de capturas del cliente (`captures-core`): validación de
 * la captura/parche, payloads snake_case del outbox, actualización optimista y
 * registro local (sin glosa/triage; se completan al sincronizar).
 */
import { describe, expect, it } from 'vitest';
import {
	applyCaptureUpdate,
	buildCaptureCreatedPayload,
	buildCaptureUpdatePayload,
	localCaptureFromDraft,
	normalizeCaptureSentence,
	normalizeCaptureSelection,
	validateCaptureDraft,
	validateCaptureUpdateFields,
	type CaptureUpdateFields
} from '../../../src/lib/client/captures-core';

describe('H-302 · captures-core (cliente)', () => {
	it('valida la captura: selección 1..200, frase ≤40 palabras/≤500 chars (null si vacía), canal manual|ocr|kindle, capítulo', () => {
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: '  reluctant  ', sentence: '  She was reluctant.  ', channel: 'manual' })).toEqual({
			ok: true,
			value: { chapterId: 'ch1', selection: 'reluctant', sentence: 'She was reluctant.', channel: 'manual' }
		});
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'word', channel: 'kindle' })).toEqual({
			ok: true,
			value: { chapterId: 'ch1', selection: 'word', sentence: null, channel: 'kindle' }
		});
		expect(validateCaptureDraft({ chapterId: '', selection: 'word', channel: 'manual' })).toEqual({
			ok: false,
			error: 'capture_chapter_required'
		});
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: '   ', channel: 'manual' })).toEqual({
			ok: false,
			error: 'capture_selection_required'
		});
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'x'.repeat(201), channel: 'manual' })).toEqual({
			ok: false,
			error: 'capture_selection_too_long'
		});
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'word', channel: 'photo' as never })).toEqual({
			ok: false,
			error: 'capture_channel_invalid'
		});
		// 40 palabras justas: válida; 41: inválida.
		const words40 = Array.from({ length: 40 }, () => 'word').join(' ');
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'word', sentence: words40, channel: 'ocr' }).ok).toBe(true);
		expect(
			validateCaptureDraft({
				chapterId: 'ch1',
				selection: 'word',
				sentence: Array.from({ length: 41 }, () => 'word').join(' '),
				channel: 'ocr'
			})
		).toEqual({ ok: false, error: 'capture_sentence_too_long' });
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'word', sentence: '   ', channel: 'manual' })).toEqual({
			ok: true,
			value: { chapterId: 'ch1', selection: 'word', sentence: null, channel: 'manual' }
		});
		expect(normalizeCaptureSelection('  a  ')).toBe('a');
		expect(normalizeCaptureSentence('')).toBeNull();
		expect(normalizeCaptureSentence(null)).toBeNull();
		expect(normalizeCaptureSentence('x '.repeat(41))).toBeUndefined();
	});

	it('payload capture.created: {capture:{id, chapter_id, selection, sentence, channel}} (sin glosa/triage del cliente)', () => {
		const payload = buildCaptureCreatedPayload({
			id: 'cap-1',
			chapterId: 'ch-1',
			selection: 'reluctant',
			sentence: 'She was reluctant.',
			channel: 'manual'
		});
		expect(payload).toEqual({
			capture: {
				id: 'cap-1',
				chapter_id: 'ch-1',
				selection: 'reluctant',
				sentence: 'She was reluctant.',
				channel: 'manual'
			}
		});
		expect(Object.keys(payload.capture).sort()).toEqual([
			'channel',
			'chapter_id',
			'id',
			'selection',
			'sentence'
		]);
	});

	it('parches capture.updated: valida/normaliza solo campos editables y mapea a snake_case con updated_at/device_id', () => {
		const valid = validateCaptureUpdateFields({
			sentence: '  A new sentence.  ',
			triageFinal: 'book_only',
			chunkAccepted: true,
			proposedChunk: "  the odds are in someone's favour  "
		});
		expect(valid).toEqual({
			ok: true,
			value: {
				sentence: 'A new sentence.',
				triageFinal: 'book_only',
				chunkAccepted: true,
				proposedChunk: "the odds are in someone's favour"
			}
		});
		if (!valid.ok) throw new Error('expected valid');
		expect(
			buildCaptureUpdatePayload({
				captureId: 'cap-1',
				fields: valid.value,
				updatedAt: '2026-12-24T17:02:00.000Z',
				deviceId: 'device-a'
			})
		).toEqual({
			capture_id: 'cap-1',
			fields: {
				sentence: 'A new sentence.',
				triage_final: 'book_only',
				chunk_accepted: true,
				proposed_chunk: "the odds are in someone's favour"
			},
			updated_at: '2026-12-24T17:02:00.000Z',
			device_id: 'device-a'
		});
		// Sin device_id no se incluye la clave.
		const p = buildCaptureUpdatePayload({
			captureId: 'cap-1',
			fields: { triageFinal: null },
			updatedAt: '2026-12-24T17:02:00.000Z'
		});
		expect(p.fields).toEqual({ triage_final: null });
		expect('device_id' in p).toBe(false);

		expect(validateCaptureUpdateFields({})).toEqual({ ok: false, error: 'capture_update_empty' });
		expect(validateCaptureUpdateFields({ triageFinal: 'maybe' as never })).toEqual({
			ok: false,
			error: 'capture_triage_invalid'
		});
		expect(validateCaptureUpdateFields({ sentence: 'x '.repeat(41) })).toEqual({
			ok: false,
			error: 'capture_sentence_too_long'
		});
		expect(validateCaptureUpdateFields({ proposedChunk: '   ' })).toEqual({
			ok: false,
			error: 'capture_chunk_invalid'
		});
		expect(validateCaptureUpdateFields({ selection: 'x'.repeat(201) })).toEqual({
			ok: false,
			error: 'capture_selection_too_long'
		});
		// `sentence: null` es válido (borra la frase); `chunkAccepted: null` también.
		expect(validateCaptureUpdateFields({ sentence: null, chunkAccepted: null })).toEqual({
			ok: true,
			value: { sentence: null, chunkAccepted: null }
		});
	});

	it('registro local sin glosa ni triage y actualización optimista por campos', () => {
		const local = localCaptureFromDraft({
			id: 'cap-1',
			draft: { chapterId: 'ch-1', selection: 'reluctant', sentence: 'She was reluctant.', channel: 'manual' },
			createdAt: '2026-12-24T17:00:00.000Z'
		});
		expect(local).toMatchObject({
			id: 'cap-1',
			chapterId: 'ch-1',
			selection: 'reluctant',
			sentence: 'She was reluctant.',
			channel: 'manual',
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
			createdAt: '2026-12-24T17:00:00.000Z',
			serverSeq: null
		});
		const fields: CaptureUpdateFields = {
			sentence: 'Corrected.',
			triageFinal: 'high_value',
			chunkAccepted: false,
			proposedChunk: 'take the plunge',
			selection: 'plunge'
		};
		const updated = applyCaptureUpdate(local, fields);
		expect(updated).toMatchObject({
			selection: 'plunge',
			sentence: 'Corrected.',
			triageFinal: 'high_value',
			chunkAccepted: false,
			proposedChunk: 'take the plunge',
			gloss: null,
			status: 'new'
		});
		expect(local.selection).toBe('reluctant'); // no muta el original
		// Parche parcial: solo cambia lo presente.
		expect(applyCaptureUpdate(local, { chunkAccepted: true })).toMatchObject({
			selection: 'reluctant',
			sentence: 'She was reluctant.',
			triageFinal: null,
			chunkAccepted: true
		});
	});
});
