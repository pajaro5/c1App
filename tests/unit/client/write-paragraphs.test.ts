/**
 * 56 · unit de párrafos de Write (cambio 3): estructura del plan/género,
 * añadir/quitar, serialización `\n\n` sin párrafos fantasma, `Insert starter`
 * sin pisar/duplicar, layout local (solo funciones) y fallback.
 */
import { describe, expect, it } from 'vitest';
import {
	WRITE_EXTRA_FUNCTION,
	activeTemplate,
	buildParagraphs,
	extraParagraphFor,
	insertStarterText,
	layoutStorageKey,
	parseStoredFunctions,
	serializeParagraphs,
	splitDraftText
} from '../../../src/lib/client/write-paragraphs';

function view(overrides: Record<string, unknown> = {}) {
	return {
		weekStart: '2026-12-28',
		genre: 'essay',
		plan: null,
		planSkipped: false,
		scaffolding: {
			genre: 'essay',
			what: 'Essay',
			reader: 'Reader',
			purpose: 'Purpose',
			level: 'full' as const,
			templates: [
				{
					id: 'essay-balanced',
					label: 'Two points, then your choice',
					task: '',
					example: [],
					paragraphs: [
						{ function: 'introduction', guide: 'Intro guide', starter: 'Intro starter' },
						{ function: 'point_1', guide: 'Point 1 guide', starter: 'Point 1 starter' },
						{ function: 'point_2', guide: 'Point 2 guide', starter: 'Point 2 starter' },
						{ function: 'conclusion', guide: 'Conclusion guide', starter: 'Conclusion starter' }
					]
				},
				{
					id: 'essay-other',
					label: 'Other',
					task: '',
					example: [],
					paragraphs: [
						{ function: 'introduction', guide: 'Other intro', starter: null },
						{ function: 'conclusion', guide: 'Other conclusion', starter: null }
					]
				}
			]
		},
		draft: { text: '' },
		...overrides
	};
}

describe('56 · párrafos por género/plan y añadir/quitar', () => {
	it('sin plan/saltado usa la plantilla por defecto del género', () => {
		const info = activeTemplate(view() as never);
		expect(info?.id).toBe('essay-balanced');
		expect(info?.paragraphs.map((p) => p.function)).toEqual([
			'introduction',
			'point_1',
			'point_2',
			'conclusion'
		]);
	});
	it('con plan guardado usa la estructura elegida (no la primera)', () => {
		const info = activeTemplate(view({ plan: { structureId: 'essay-other' } }) as never);
		expect(info?.id).toBe('essay-other');
		expect(info?.paragraphs.map((p) => p.function)).toEqual(['introduction', 'conclusion']);
	});
	it('el añadido copia el último párrafo de cuerpo; sin cuerpo usa Extra paragraph', () => {
		const essay = extraParagraphFor(view() as never);
		expect(essay).toEqual({ function: 'point_2', guide: 'Point 2 guide', starter: 'Point 2 starter' });
		const noBody = extraParagraphFor(view({ plan: { structureId: 'essay-other' } }) as never);
		expect(noBody).toEqual({ function: WRITE_EXTRA_FUNCTION, guide: '', starter: null });
	});
	it('draft existente se reparte por líneas en blanco; bloques extra -> añadidos', () => {
		const paragraphs = buildParagraphs(
			view({ draft: { text: 'One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.' } }) as never
		);
		expect(paragraphs.map((p) => p.text)).toEqual(['One.', 'Two.', 'Three.', 'Four.', 'Five.']);
		expect(paragraphs.map((p) => p.function)).toEqual([
			'introduction',
			'point_1',
			'point_2',
			'conclusion',
			'point_2'
		]);
	});
	it('texto con doble salto interno no crea párrafos fantasma al serializar', () => {
		const paragraphs = buildParagraphs(
			view({ draft: { text: 'One.\n\nTwo.' } }) as never
		);
		paragraphs[0]!.text = 'First line.\n\nSecond line.';
		const text = serializeParagraphs(paragraphs);
		expect(text).toBe('First line.\nSecond line.\n\nTwo.');
		expect(splitDraftText(text)).toEqual(['First line.\nSecond line.', 'Two.']);
	});
	it('párrafos vacíos interiores/primero/último sobreviven al round-trip', () => {
		const paragraphs = buildParagraphs(
			view({ draft: { text: 'A.\n\n\n\nC.' } }) as never
		);
		// `A.\n\n\n\nC.` = A, vacío, C (tres bloques).
		expect(paragraphs.map((p) => p.text)).toEqual(['A.', '', 'C.']);
		const text = serializeParagraphs(paragraphs);
		expect(text).toBe('A.\n\n\n\nC.');
		expect(splitDraftText(text)).toEqual(['A.', '', 'C.']);
		// Primero y último vacíos.
		expect(splitDraftText(serializeParagraphs([{ text: '' }, { text: 'B.' }, { text: '' }]))).toEqual([
			'',
			'B.',
			''
		]);
	});
	it('layout local (solo funciones) reconstruye orden/funciones si encaja con los bloques', () => {
		const base = view({ draft: { text: 'Intro.\n\nBody.\n\nEnd.' } });
		const paragraphs = buildParagraphs(base as never, ['introduction', 'point_2', 'conclusion']);
		expect(paragraphs.map((p) => p.function)).toEqual(['introduction', 'point_2', 'conclusion']);
		expect(paragraphs.map((p) => p.text)).toEqual(['Intro.', 'Body.', 'End.']);
		// Layout de otra forma (longitud distinta) se ignora y no pierde texto.
		const fallback = buildParagraphs(base as never, ['introduction', 'conclusion']);
		expect(fallback.map((p) => p.text)).toEqual(['Intro.', 'Body.', 'End.']);
		expect(fallback.map((p) => p.function)).toEqual(['introduction', 'point_1', 'point_2']);
	});
	it('más de 6 bloques no pierde texto: se fusionan en el último', () => {
		const paragraphs = buildParagraphs(
			view({ draft: { text: ['1', '2', '3', '4', '5', '6', '7'].join('\n\n') } }) as never
		);
		expect(paragraphs).toHaveLength(6);
		expect(paragraphs[5]!.text).toBe('6\n\n7');
	});
	it('texto vacío usa los párrafos por defecto vacíos', () => {
		const paragraphs = buildParagraphs(view() as never);
		expect(paragraphs).toHaveLength(4);
		expect(paragraphs.every((p) => p.text === '')).toBe(true);
	});
	it('parseStoredFunctions valida JSON, longitud y strings', () => {
		expect(parseStoredFunctions(null)).toBeNull();
		expect(parseStoredFunctions('not-json')).toBeNull();
		expect(parseStoredFunctions('[]')).toBeNull();
		expect(parseStoredFunctions('["a","b","c","d","e","f","g"]')).toBeNull();
		expect(parseStoredFunctions('["introduction", "point_2"]')).toEqual(['introduction', 'point_2']);
	});
	it('la clave de layout incluye tarea/estructura/género, no solo la semana', () => {
		const a = layoutStorageKey(view({ task: { generatedAt: 't1' } }) as never);
		const b = layoutStorageKey(view({ task: { generatedAt: 't2' } }) as never);
		const c = layoutStorageKey(view({ plan: { structureId: 'essay-other' }, task: { generatedAt: 't1' } }) as never);
		expect(a).not.toBe(b);
		expect(a).not.toBe(c);
		expect(a).toContain('2026-12-28');
		expect(a).toContain('essay');
	});
});

describe('56 · Insert starter', () => {
	it('vacío -> solo el inicio', () => {
		expect(insertStarterText('', 'In recent years, ...')).toBe('In recent years, ...');
	});
	it('con texto -> antepone el inicio con espacio, sin pisar el texto', () => {
		expect(insertStarterText('my own sentence', 'In recent years,')).toBe(
			'In recent years, my own sentence'
		);
	});
	it('si ya está al principio no duplica (trim/case-insensitive)', () => {
		expect(insertStarterText('In recent years, I think so.', ' in recent years, ')).toBe(
			'In recent years, I think so.'
		);
	});
	it('sin starter no toca el texto', () => {
		expect(insertStarterText('keep me', null)).toBe('keep me');
	});
});
