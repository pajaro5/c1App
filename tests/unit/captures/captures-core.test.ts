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
	reconcileCaptureContexts,
	selectContextRemovalIds,
	validateCaptureDraft,
	validateCaptureUpdateFields,
	type CaptureUpdateFields
} from '../../../src/lib/client/captures-core';

describe('H-302 · captures-core (cliente)', () => {
	it('valida la captura: selección 1..200, frase ≤40 palabras/≤500 chars (null si vacía), canal manual|ocr|kindle, capítulo', () => {
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: '  reluctant  ', sentence: '  She was reluctant.  ', channel: 'manual' })).toEqual({
			ok: true,
			value: {
				chapterId: 'ch1',
				selection: 'reluctant',
				sentence: 'She was reluctant.',
				channel: 'manual',
				gloss: null,
				senseId: null
			}
		});
		expect(validateCaptureDraft({ chapterId: 'ch1', selection: 'word', channel: 'kindle' })).toEqual({
			ok: true,
			value: {
				chapterId: 'ch1',
				selection: 'word',
				sentence: null,
				channel: 'kindle',
				gloss: null,
				senseId: null
			}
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
			value: { chapterId: 'ch1', selection: 'word', sentence: null, channel: 'manual', gloss: null, senseId: null }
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

	it('H-302/H-303: la captura del Reader guarda gloss y senseId (PHaVE) en capture.created y los valida', () => {
		const senseId = '01900000-0000-7000-8000-000000000302';
		expect(
			validateCaptureDraft({
				chapterId: 'ch1',
				selection: 'going over',
				sentence: 'She kept going over the same point.',
				channel: 'manual',
				gloss: '  examine or review something again  ',
				senseId
			})
		).toEqual({
			ok: true,
			value: {
				chapterId: 'ch1',
				selection: 'going over',
				sentence: 'She kept going over the same point.',
				channel: 'manual',
				gloss: 'examine or review something again',
				senseId
			}
		});
		// Sin elección: null explícito (la UI no preselecciona radios; Save se deshabilita hasta elegir).
		expect(
			validateCaptureDraft({ chapterId: 'ch1', selection: 'going over', channel: 'manual', gloss: '   ', senseId: null })
		).toEqual({
			ok: true,
			value: {
				chapterId: 'ch1',
				selection: 'going over',
				sentence: null,
				channel: 'manual',
				gloss: null,
				senseId: null
			}
		});
		expect(
			validateCaptureDraft({ chapterId: 'ch1', selection: 'going over', channel: 'manual', senseId: 'nope' }).ok
		).toBe(false);
		expect(
			validateCaptureDraft({ chapterId: 'ch1', selection: 'going over', channel: 'manual', gloss: 42 as never }).ok
		).toBe(false);

		const payload = buildCaptureCreatedPayload({
			id: 'cap-2',
			chapterId: 'ch-1',
			selection: 'going over',
			sentence: 'She kept going over the same point.',
			channel: 'manual',
			gloss: 'examine or review something again',
			senseId
		});
		expect(payload.capture).toMatchObject({
			gloss: 'examine or review something again',
			sense_id: senseId
		});
		// Sin glosa/senseId el payload retrocompatible sigue igual (sin claves).
		const plain = buildCaptureCreatedPayload({
			id: 'cap-3',
			chapterId: 'ch-1',
			selection: 'reluctant',
			sentence: null,
			channel: 'kindle'
		});
		expect(plain.capture).toEqual({
			id: 'cap-3',
			chapter_id: 'ch-1',
			selection: 'reluctant',
			sentence: null,
			channel: 'kindle'
		});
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

	it('H-303: senseId se valida (UUID|null), viaja como sense_id y se aplica en local', () => {
		const senseId = '01900000-0000-7000-8000-000000000301';
		expect(validateCaptureUpdateFields({ senseId })).toEqual({
			ok: true,
			value: { senseId }
		});
		expect(validateCaptureUpdateFields({ senseId: null })).toEqual({
			ok: true,
			value: { senseId: null }
		});
		expect(validateCaptureUpdateFields({ senseId: 'not-a-uuid' })).toEqual({
			ok: false,
			error: 'capture_sense_invalid'
		});
		expect(validateCaptureUpdateFields({ senseId: 42 as never })).toEqual({
			ok: false,
			error: 'capture_sense_invalid'
		});
		const fields: CaptureUpdateFields = { triageFinal: 'high_value', senseId };
		expect(
			buildCaptureUpdatePayload({
				captureId: 'cap-1',
				fields,
				updatedAt: '2026-12-24T17:02:00.000Z',
				deviceId: 'device-a'
			})
		).toMatchObject({
			capture_id: 'cap-1',
			fields: { triage_final: 'high_value', sense_id: senseId }
		});
		// `senseId: null` (quitar acepción) también viaja.
		expect(
			buildCaptureUpdatePayload({
				captureId: 'cap-1',
				fields: { senseId: null },
				updatedAt: '2026-12-24T17:02:00.000Z'
			}).fields
		).toEqual({ sense_id: null });
		const local = localCaptureFromDraft({
			id: 'cap-1',
			draft: { chapterId: 'ch-1', selection: 'reluctant', sentence: null, channel: 'manual' },
			createdAt: '2026-12-24T17:00:00.000Z'
		});
		expect(applyCaptureUpdate(local, { triageFinal: 'high_value', senseId })).toMatchObject({
			triageFinal: 'high_value',
			senseId
		});
		expect(applyCaptureUpdate(local, { senseId: null }).senseId).toBeNull();
		expect(applyCaptureUpdate(local, { chunkAccepted: true }).senseId).toBeNull();
	});

	it('H-303: reconciliación de contextos al aplicar el pull (aprobado A)', () => {
		const itemA = '01900000-0000-7000-8000-000000000401';
		const itemB = '01900000-0000-7000-8000-000000000402';
		const senseId = '01900000-0000-7000-8000-000000000301';
		const capId = '01900000-0000-7000-8000-000000000101';

		// (i) learnerItemId local X → null: ítem borrado por re-triage → borrar X y sus contexts.
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: itemA },
				{ id: capId, learnerItemId: null, triageFinal: 'book_only', senseId: null }
			)
		).toEqual({ deleteItemId: itemA, removeSourceContextCaptureId: null });
		// También high_value sin sense con learnerItemId null (C-07): ítem borrado/no hay.
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: itemA },
				{ id: capId, learnerItemId: null, triageFinal: 'high_value', senseId: null }
			)
		).toEqual({ deleteItemId: itemA, removeSourceContextCaptureId: null });

		// (ii) ítem conservado con historial: book_only/low/high sin sense + learnerItemId no nulo
		// → borrar SOLO el context source=captureId; el ítem local se queda.
		for (const triageFinal of ['book_only', 'low_frequency', 'high_value'] as const) {
			expect(
				reconcileCaptureContexts(
					{ learnerItemId: itemA },
					{ id: capId, learnerItemId: itemA, triageFinal, senseId: null }
				)
			).toEqual({ deleteItemId: null, removeSourceContextCaptureId: capId });
		}
		// high_value con sense + ítem: el context se conserva (llega en el delta).
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: itemA },
				{ id: capId, learnerItemId: itemA, triageFinal: 'high_value', senseId }
			)
		).toEqual({ deleteItemId: null, removeSourceContextCaptureId: null });
		// high_value low? (no aplica) — book_only con ítem null (no había/nunca): sin ítem que borrar,
		// se retira el context source por si quedó algo local.
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: null },
				{ id: capId, learnerItemId: null, triageFinal: 'book_only', senseId: null }
			)
		).toEqual({ deleteItemId: null, removeSourceContextCaptureId: capId });
		// high_value + sense pero ítem null (no esperado): conservador, retira source.
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: null },
				{ id: capId, learnerItemId: null, triageFinal: 'high_value', senseId }
			)
		).toEqual({ deleteItemId: null, removeSourceContextCaptureId: capId });

		// high→high con cambio de ítem A→B: no se borra nada (A sigue; context sigue en A;
		// el context nuevo/actualizado de B llegará si existe).
		expect(
			reconcileCaptureContexts(
				{ learnerItemId: itemA },
				{ id: capId, learnerItemId: itemB, triageFinal: 'high_value', senseId }
			)
		).toEqual({ deleteItemId: null, removeSourceContextCaptureId: null });

		// Captura nueva en el pull local (sin previa): no se borra nada.
		expect(
			reconcileCaptureContexts(undefined, {
				id: capId,
				learnerItemId: null,
				triageFinal: 'book_only',
				senseId: null
			})
		).toEqual({ deleteItemId: null, removeSourceContextCaptureId: null });
	});

	it('H-303: selección de contexts locales a borrar (por source=captureId con ítem conservado / por ítem borrado)', () => {
		const itemA = 'item-a';
		const itemB = 'item-b';
		const cap1 = 'cap-1';
		const cap2 = 'cap-2';
		const contexts = [
			{ id: 'ctx-a-cap1', learnerItemId: itemA, source: cap1 }, // contexto de esta captura en el ítem conservado
			{ id: 'ctx-a-now-you', learnerItemId: itemA, source: 'now_you' }, // otro contexto del ítem conservado
			{ id: 'ctx-a-null', learnerItemId: itemA, source: null }, // otro contexto (source null)
			{ id: 'ctx-b-cap2', learnerItemId: itemB, source: cap2 }, // otro ítem/captura (no se toca)
			{ id: 'ctx-b-cap1', learnerItemId: itemB, source: cap1 } // mismo source en otro ítem (se va con source)
		];

		// Ítem conservado (tenía intentos/preexistía): solo se borra el context source=captureId.
		const kept = reconcileCaptureContexts(
			{ learnerItemId: itemA },
			{ id: cap1, learnerItemId: itemA, triageFinal: 'book_only', senseId: null }
		);
		expect(kept).toEqual({ deleteItemId: null, removeSourceContextCaptureId: cap1 });
		expect(selectContextRemovalIds(contexts, kept).sort()).toEqual(['ctx-a-cap1', 'ctx-b-cap1']);
		// El ítem NO se borra: la selección no incluye contexts de otros sources.
		expect(selectContextRemovalIds(contexts, kept)).not.toContain('ctx-a-now-you');
		expect(selectContextRemovalIds(contexts, kept)).not.toContain('ctx-a-null');
		expect(selectContextRemovalIds(contexts, kept)).not.toContain('ctx-b-cap2');

		// Ítem borrado por re-triage (prístino): todos sus contexts caen; los del otro ítem se quedan.
		const deleted = reconcileCaptureContexts(
			{ learnerItemId: itemA },
			{ id: cap1, learnerItemId: null, triageFinal: 'book_only', senseId: null }
		);
		expect(deleted).toEqual({ deleteItemId: itemA, removeSourceContextCaptureId: null });
		// Orden-independiente (el orden de `.sort()` con locale/ICU no es contrato).
		const removedIds = selectContextRemovalIds(contexts, deleted);
		expect(removedIds).toHaveLength(3);
		expect(new Set(removedIds)).toEqual(new Set(['ctx-a-cap1', 'ctx-a-null', 'ctx-a-now-you']));
		expect(removedIds).not.toContain('ctx-b-cap2');
		expect(removedIds).not.toContain('ctx-b-cap1');

		// Sin cambios que aplicar: no se borra nada.
		expect(
			selectContextRemovalIds(contexts, {
				deleteItemId: null,
				removeSourceContextCaptureId: null
			})
		).toEqual([]);
		// Pull de alta (sin previa): reconciliación vacía.
		expect(
			selectContextRemovalIds(contexts, {
				deleteItemId: null,
				removeSourceContextCaptureId: null
			})
		).toEqual([]);
	});
});
