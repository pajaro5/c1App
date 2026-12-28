/**
 * H-313 · unidad: turnos de la transcripción de Listening review.
 * El nombre completo sale de `voices[].name` (contenido, inventado); si falta,
 * `name` queda null y la UI conserva la etiqueta actual (`speaker`). Solo se
 * construyen turnos para la revisión (el llamador decide; nunca en el bloque).
 */
import { describe, expect, it } from 'vitest';
import {
	transcriptTurnsOf,
	type ListeningVoice
} from '../../../src/lib/server/modules/assessment/domain/listening-transcript';
import { normalizeListening } from '../../../src/lib/client/placement-block2';

describe('H-313 · transcriptTurnsOf', () => {
	it('asigna el nombre completo por speaker y conserva orden y texto', () => {
		const voices: ListeningVoice[] = [
			{ speaker: 'M', name: 'Daniel Brooks' },
			{ speaker: 'F', name: 'Megan Carter' }
		];
		const turns = transcriptTurnsOf(
			[
				{ speaker: 'M', text: 'First line.' },
				{ speaker: 'F', text: 'Second line.' },
				{ speaker: 'M', text: 'Third line.' }
			],
			voices
		);
		expect(turns).toEqual([
			{ speaker: 'M', name: 'Daniel Brooks', text: 'First line.' },
			{ speaker: 'F', name: 'Megan Carter', text: 'Second line.' },
			{ speaker: 'M', name: 'Daniel Brooks', text: 'Third line.' }
		]);
	});

	it('sin nombre (voz ausente, null, vacío o solo espacios) → name null (etiqueta actual)', () => {
		expect(transcriptTurnsOf([{ speaker: 'M', text: 'A.' }], undefined)).toEqual([
			{ speaker: 'M', name: null, text: 'A.' }
		]);
		expect(transcriptTurnsOf([{ speaker: 'M', text: 'A.' }], [])).toEqual([
			{ speaker: 'M', name: null, text: 'A.' }
		]);
		expect(
			transcriptTurnsOf([{ speaker: 'M', text: 'A.' }, { speaker: 'F', text: 'B.' }], [
				{ speaker: 'M', name: '   ' },
				{ speaker: 'F', name: null }
			])
		).toEqual([
			{ speaker: 'M', name: null, text: 'A.' },
			{ speaker: 'F', name: null, text: 'B.' }
		]);
		// Voz de otro speaker no se reutiliza; nombres con espacios se recortan.
		expect(
			transcriptTurnsOf([{ speaker: 'H', text: 'C.' }], [{ speaker: 'I', name: 'Martin Ellis' }])
		).toEqual([{ speaker: 'H', name: null, text: 'C.' }]);
		expect(
			transcriptTurnsOf([{ speaker: 'I', text: 'D.' }], [{ speaker: 'I', name: '  Martin Ellis  ' }])
		).toEqual([{ speaker: 'I', name: 'Martin Ellis', text: 'D.' }]);
	});

	it('un diálogo sin voces conserva todas las etiquetas actuales; no muta la entrada', () => {
		const script = [
			{ speaker: 'M', text: 'One.' },
			{ speaker: 'F', text: 'Two.' }
		];
		const voices: ListeningVoice[] = [{ speaker: 'M', name: 'Daniel Brooks' }];
		const before = JSON.stringify({ script, voices });
		const turns = transcriptTurnsOf(script, voices);
		expect(turns.map((turn) => turn.name)).toEqual(['Daniel Brooks', null]);
		expect(JSON.stringify({ script, voices })).toBe(before);
	});
});

describe('H-313 · normalizeListening · turnos (cliente)', () => {
	const review = (overrides: Record<string, unknown>) => ({
		state: 'review',
		extracts: [
			{
				id: 'LX1',
				part: 1,
				transcript: 'M: One.\nF: Two.',
				audioUrl: 'data:audio/mpeg;base64,AA==',
				items: [],
				answers: {},
				...overrides
			}
		],
		progress: { current: 1, total: 1 },
		continueHref: null
	});

	it('review conserva `turns` con nombre completo o null (etiqueta actual)', () => {
		const view = normalizeListening(
			review({
				turns: [
					{ speaker: 'M', name: 'Alex Doe', text: 'One.' },
					{ speaker: 'F', name: null, text: 'Two.' }
				]
			})
		);
		expect(view.extracts[0]!.turns).toEqual([
			{ speaker: 'M', name: 'Alex Doe', text: 'One.' },
			{ speaker: 'F', name: null, text: 'Two.' }
		]);
	});

	it('review sin `turns` cae a `transcript` con etiqueta actual (name null)', () => {
		const view = normalizeListening(review({}));
		expect(view.extracts[0]!.turns).toEqual([
			{ speaker: 'M', name: null, text: 'One.' },
			{ speaker: 'F', name: null, text: 'Two.' }
		]);
	});

	it('bloque: nunca expone turnos aunque el payload los traiga', () => {
		const view = normalizeListening({
			state: 'block',
			extracts: [
				{
					id: 'LX1',
					part: 1,
					transcript: null,
					turns: [{ speaker: 'M', name: 'Alex Doe', text: 'One.' }],
					audioUrl: null,
					items: [],
					answers: {},
					playsUsed: 0,
					playsLeft: 2
				}
			],
			currentExtract: 'LX1',
			progress: { current: 1, total: 1 }
		});
		expect(view.extracts[0]!.turns).toBeNull();
		expect(view.extracts[0]!.transcript).toBeNull();
	});
});
