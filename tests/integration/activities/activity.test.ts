/**
 * H-203 · Dominio puro de actividades (CU-11.2/11.3, srs.md §2/§3.3/§4.3).
 *
 * Datos SINTÉTICOS: no se copian fichas PHaVE ni claves de content; los tests
 * de contenido/DB leen `content/phave/encounters` en runtime.
 */
import { describe, expect, it } from 'vitest';
import {
	ACTIVITY_META,
	buildActivity,
	expectedAnswerFor,
	generateActivity,
	gradeActivity,
	normalizePracticeText,
	orderTurns,
	selectActivityKind,
	stateMovedUp,
	type ActivityKind,
	type PracticeCard,
	type PracticeItemState
} from '../../../src/lib/server/modules/activities/domain/activity';

function card(
	form: string,
	overrides: Partial<PracticeCard> & {
		accepted?: string[];
		gap?: 'full' | 'verb_only';
		sentence?: string;
		answer?: string;
		acceptedVerbs?: string[];
	} = {}
): PracticeCard {
	const {
		accepted = [form],
		gap = 'full',
		sentence = `Practice sentence with ____ for ${form}.`,
		answer = accepted[0] ?? form,
		acceptedVerbs = [form],
		...rest
	} = overrides;
	const short = form.replace(/\s+/g, '-');
	return {
		cardId: `PHV-T-${short}`,
		form,
		sense: 1,
		rank: 100,
		band: 1,
		definition: `definition of ${form}`,
		exampleContext: `Example context using ${form} in a sentence.`,
		exampleOtherRegister: `Other register example using ${form}.`,
		practice: {
			sentence,
			answer,
			gap,
			lemmas: accepted,
			source: 'now_you'
		},
		acceptedVerbs,
		...rest
	};
}

const LIBRARY: PracticeCard[] = [
	card('set off'),
	card('come up'),
	card('hold back', { accepted: ['hold'], gap: 'verb_only', sentence: 'Fear can ____ you back.' }),
	card('look after'),
	card('put off'),
	card('give in')
];

function item(state: PracticeItemState['state'], receptiveDue: boolean, productiveDue: boolean): PracticeItemState {
	return {
		learnerItemId: 'learner-item-1',
		cardId: 'PHV-T-go-on',
		state,
		receptiveDue,
		productiveDue
	};
}

const GO_ON = card('go on', {
	sentence: 'The meeting will ____ after lunch.',
	definition: 'continue doing something'
});

describe('H-203 · estado → actividad', () => {
	it('captured no tiene actividad (H-207 fuera de alcance)', () => {
		expect(selectActivityKind(item('captured', true, false))).toBeNull();
		expect(selectActivityKind(item('captured', false, true))).toBeNull();
		expect(generateActivity({ item: item('captured', true, false), card: GO_ON, library: LIBRARY, turnId: 't' })).toBeNull();
	});

	it('noticed: Drag the Words o Multiple Choice con contexto (receptiva)', () => {
		const kind = selectActivityKind(item('noticed', true, false));
		expect(kind).toBe('drag_words');
		const view = generateActivity({
			item: item('noticed', true, false),
			card: GO_ON,
			library: LIBRARY,
			turnId: 'turn-1'
		});
		expect(view?.kind).toBe('drag_words');
		expect(view?.family).toBe('recognition');
		expect(view?.examTarget).toEqual({ examPart: 'RUE1', subskills: ['RUE1.PHRV'] });
		expect(view?.context).toContain('[[gap]]');
		expect(view?.definition).toBeNull();
		expect(view?.hint).toBeNull();
	});

	it('noticed sin pista receptiva vencida: sin actividad', () => {
		expect(selectActivityKind(item('noticed', false, false))).toBeNull();
	});

	it('recognized: Fill in the Blanks con pista si vence la productiva; si vencen las dos, solo productiva', () => {
		expect(selectActivityKind(item('recognized', false, true))).toBe('fill_blanks');
		expect(selectActivityKind(item('recognized', true, true))).toBe('fill_blanks');
		expect(selectActivityKind(item('recognized', true, false))).toBe('drag_words');
	});

	it('produced_cued: cued_recall o production (la usada menos recientemente)', () => {
		const it = item('produced_cued', false, true);
		expect(selectActivityKind(it)).toBe('fill_blanks');
		// fill usada hace más tiempo que write → fill
		expect(
			selectActivityKind(it, {
				lastUsed: { fill_blanks: '2026-12-20T10:00:00Z', write_definition: '2026-12-22T10:00:00Z' }
			})
		).toBe('fill_blanks');
		// write usada hace más tiempo → write
		expect(
			selectActivityKind(it, {
				lastUsed: { fill_blanks: '2026-12-22T10:00:00Z', write_definition: '2026-12-20T10:00:00Z' }
			})
		).toBe('write_definition');
		// si la menos reciente es la del turno anterior y hay alternativa, se evita
		expect(
			selectActivityKind(it, {
				lastUsed: { fill_blanks: '2026-12-20T10:00:00Z', write_definition: '2026-12-22T10:00:00Z' },
				previousKind: 'fill_blanks'
			})
		).toBe('write_definition');
		// solo receptiva vencida → recognition
		expect(selectActivityKind(item('produced_cued', true, false))).toBe('drag_words');
	});

	it('produced_free y transferred: Write it from the definition', () => {
		for (const state of ['produced_free', 'transferred'] as const) {
			expect(selectActivityKind(item(state, false, true))).toBe('write_definition');
			expect(selectActivityKind(item(state, true, true))).toBe('write_definition');
			expect(selectActivityKind(item(state, true, false))).toBe('drag_words');
			const view = generateActivity({
				item: item(state, false, true),
				card: GO_ON,
				library: LIBRARY,
				turnId: `turn-${state}`
			});
			expect(view?.kind).toBe('write_definition');
			expect(view?.family).toBe('production');
			expect(view?.definition).toBe(GO_ON.definition);
			expect(view?.hint).toBeNull();
			expect(view?.context).toBeNull();
			expect(view?.options).toBeNull();
			expect(view?.chunks).toBeNull();
		}
	});

	it('familia pedida por H-204 restringe la actividad válida', () => {
		// En recognized con productiva vencida, producción no es válida (solo cued_recall).
		const it = item('recognized', false, true);
		expect(selectActivityKind(it, { allowedFamilies: ['production'] })).toBeNull();
		expect(selectActivityKind(it, { allowedFamilies: ['cued_recall'] })).toBe('fill_blanks');
		// En produced_cued, recognition no es válida si vence productiva.
		expect(selectActivityKind(item('produced_cued', false, true), { allowedFamilies: ['recognition'] })).toBeNull();
		expect(selectActivityKind(item('produced_cued', false, true), { allowedFamilies: ['production'] })).toBe('write_definition');
	});
});

describe('H-203 · vista sin claves, huecos, pista y distractores', () => {
	it('Multiple Choice: contexto PHaVE + 4 definiciones de la misma banda; sin índice correcto', () => {
		const view = generateActivity({
			item: item('noticed', true, false),
			card: GO_ON,
			library: LIBRARY,
			turnId: 'mc-1',
			lastUsed: { drag_words: new Date() } // fuerza Multiple Choice (drag usada más recientemente)
		});
		expect(view?.kind).toBe('multiple_choice');
		expect(view?.context).toBe(GO_ON.exampleContext);
		expect(view?.gaps).toBeNull();
		expect(view?.options).toHaveLength(4);
		expect(new Set(view?.options ?? []).size).toBe(4);
		expect(view?.options).toContain(GO_ON.definition);
		const others = (view?.options ?? []).filter((option) => option !== GO_ON.definition);
		for (const option of others) {
			expect(LIBRARY.some((candidate) => candidate.band === GO_ON.band && candidate.definition === option)).toBe(true);
		}
		expect(view?.hint).toBeNull();
		expect(view?.chunks).toBeNull();
		expect(view?.definition).toBeNull();
		const json = JSON.stringify(view);
		expect(json).not.toMatch(/"(answer|answerIndex|correctIndex|form|verb|accepted|expected|explanation)"/);
	});

	it('Drag the Words: un hueco por palabra, banco con distractores y sin marcar; respuesta = índices', () => {
		const view = generateActivity({ item: item('noticed', true, false), card: GO_ON, library: LIBRARY, turnId: 'drag-1' });
		expect(view?.kind).toBe('drag_words');
		expect(view?.gaps).toBe(2);
		expect(view?.context?.match(/\[\[gap\]\]/g)).toHaveLength(2);
		expect(view?.context).not.toContain(GO_ON.form);
		expect(view?.chunks?.filter((chunk) => chunk === 'go' || chunk === 'on')).toHaveLength(2);
		expect(view?.chunks?.length).toBeGreaterThanOrEqual(5);
		for (const chunk of view?.chunks ?? []) {
			expect(['go', 'on', ...LIBRARY.flatMap((c) => c.form.split(' '))]).toContain(chunk);
		}
		expect(view?.options).toBeNull();
		expect(view?.hint).toBeNull();
		const json = JSON.stringify(view);
		expect(json).not.toMatch(/"(answer|correctIndex|form|verb|accepted|expected|explanation)"/);
		// Respuesta correcta: índices de 'go' y 'on' en orden.
		const chunks = view?.chunks ?? [];
		const indices = ['go', 'on'].map((word) => chunks.indexOf(word));
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: JSON.stringify(indices), chunks })).toMatchObject({
			correct: true,
			errorKind: 'none'
		});
	});

	it('Fill in the Blanks: un hueco + pista de primeras letras (sin palabra completa)', () => {
		const hold = LIBRARY[2]!;
		const view = generateActivity({
			item: {
				learnerItemId: 'li-hold',
				cardId: hold.cardId,
				state: 'recognized',
				receptiveDue: false,
				productiveDue: true
			},
			card: hold,
			library: LIBRARY,
			turnId: 'fill-1'
		});
		expect(view?.kind).toBe('fill_blanks');
		expect(view?.gaps).toBe(1);
		expect(view?.context).toContain('[[gap]]');
		expect(view?.context).toContain('Fear can');
		expect(view?.hint).toBe('h___');
		expect(view?.hint).not.toContain('hold');
		expect(view?.options).toBeNull();
		expect(view?.chunks).toBeNull();
		expect(view?.definition).toBeNull();
		const json = JSON.stringify(view);
		expect(json).not.toMatch(/"(answer|form|verb|accepted|expected|explanation)"/);
	});

	it('Write it from the definition: definición, sin primera letra, sin contexto ni pista', () => {
		const view = generateActivity({ item: item('produced_free', false, true), card: GO_ON, library: LIBRARY, turnId: 'write-1' });
		expect(view?.definition).toBe(GO_ON.definition);
		expect(view?.hint).toBeNull();
		expect(view?.context).toBeNull();
		expect(view?.gaps).toBeNull();
		const json = JSON.stringify(view);
		expect(json).not.toMatch(/"(answer|form|verb|accepted|expected|explanation)"/);
		expect(json).not.toContain('go on');
	});

	it('metadatos: ExamTarget UoE 1/2/4 y etiquetas', () => {
		expect(ACTIVITY_META.drag_words.examTarget).toEqual({ examPart: 'RUE1', subskills: ['RUE1.PHRV'] });
		expect(ACTIVITY_META.multiple_choice.examTarget).toEqual({ examPart: 'RUE1', subskills: ['RUE1.PHRV'] });
		expect(ACTIVITY_META.fill_blanks.examTarget).toEqual({ examPart: 'RUE2', subskills: ['RUE2.FIXED'] });
		expect(ACTIVITY_META.write_definition.examTarget).toEqual({ examPart: 'RUE4', subskills: ['RUE4.PHRV'] });
		const labels = Object.fromEntries(
			Object.entries(ACTIVITY_META).map(([kind, meta]) => [kind, meta.examLabel])
		) as Record<ActivityKind, string>;
		expect(labels.drag_words).toBe('Use of English · Part 1');
		expect(labels.multiple_choice).toBe('Use of English · Part 1');
		expect(labels.fill_blanks).toBe('Use of English · Part 2');
		expect(labels.write_definition).toBe('Use of English · Part 4');
	});
});

describe('H-203 · calificación determinista', () => {
	const mcOptions = [GO_ON.definition, 'other a', 'other b', 'other c'];
	const correctIndex = mcOptions.indexOf(GO_ON.definition);

	it('Multiple Choice: índice correcto/incorrecto/fuera de rango/vacío', () => {
		expect(gradeActivity({ card: GO_ON, kind: 'multiple_choice', response: String(correctIndex), options: mcOptions })).toMatchObject({
			correct: true,
			errorKind: 'none'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'multiple_choice', response: String((correctIndex + 1) % 4), options: mcOptions })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'multiple_choice', response: '9', options: mcOptions })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'multiple_choice', response: '   ', options: mcOptions })).toMatchObject({
			correct: false,
			errorKind: 'empty'
		});
	});

	it('Drag the Words: orden correcto; orden incorrecto, JSON inválido o longitud incorrecta son incorrectos', () => {
		const chunks = ['on', 'go', 'set', 'off'];
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: JSON.stringify([1, 0]), chunks })).toMatchObject({
			correct: true,
			errorKind: 'none'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: JSON.stringify([0, 1]), chunks })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: 'go on', chunks })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: JSON.stringify([1]), chunks })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: GO_ON, kind: 'drag_words', response: '   ', chunks })).toMatchObject({
			correct: false,
			errorKind: 'empty'
		});
	});

	it('Fill in the Blanks: mayúsculas/espacios/apóstrofos normalizados; 1 letra o inflexión → minor', () => {
		const fillCard = card('go on', { definition: 'continue' });
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: '  GO   on ' })).toMatchObject({
			correct: true,
			errorKind: 'none'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: 'go onn' })).toMatchObject({
			correct: true,
			errorKind: 'minor'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: 'going on' })).toMatchObject({
			correct: true,
			errorKind: 'minor'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: 'goes on' })).toMatchObject({
			correct: true,
			errorKind: 'minor'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: 'go on with' })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: 'go off' })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: fillCard, kind: 'fill_blanks', response: '  ' })).toMatchObject({
			correct: false,
			errorKind: 'empty'
		});
	});

	it('Write it from the definition: forma base de 2 palabras; sin primera letra; error formal menor → minor', () => {
		const writeCard = card('hold back', { accepted: ['hold'], gap: 'verb_only' });
		expect(expectedAnswerFor(writeCard, 'write_definition')).toBe('hold back');
		expect(gradeActivity({ card: writeCard, kind: 'write_definition', response: 'Hold  Back' })).toMatchObject({
			correct: true,
			errorKind: 'none'
		});
		expect(gradeActivity({ card: writeCard, kind: 'write_definition', response: 'hold backk' })).toMatchObject({
			correct: true,
			errorKind: 'minor'
		});
		expect(gradeActivity({ card: writeCard, kind: 'write_definition', response: 'holding back' })).toMatchObject({
			correct: true,
			errorKind: 'minor'
		});
		expect(gradeActivity({ card: writeCard, kind: 'write_definition', response: 'hold' })).toMatchObject({
			correct: false,
			errorKind: 'incorrect'
		});
		expect(gradeActivity({ card: writeCard, kind: 'write_definition', response: '   ' })).toMatchObject({
			correct: false,
			errorKind: 'empty'
		});
		expect(normalizePracticeText("  I'D   gone  ")).toBe("i'd gone");
	});
});

describe('H-203 · intercalado', () => {
	it('reordena para no repetir actividad ni verbo seguidos si hay alternativa', () => {
		const turns = [
			{ kind: 'drag_words' as const, verb: 'go on' },
			{ kind: 'drag_words' as const, verb: 'come up' },
			{ kind: 'multiple_choice' as const, verb: 'set off' }
		];
		const ordered = orderTurns(turns);
		expect(ordered.map((turn) => turn.kind)).toEqual(['drag_words', 'multiple_choice', 'drag_words']);
		expect(ordered.map((turn) => turn.verb)).toEqual(['go on', 'set off', 'come up']);
	});

	it('evita la actividad del turno anterior al empezar si hay alternativa', () => {
		const turns = [
			{ kind: 'drag_words' as const, verb: 'go on' },
			{ kind: 'multiple_choice' as const, verb: 'set off' },
			{ kind: 'multiple_choice' as const, verb: 'come up' }
		];
		const ordered = orderTurns(turns, { kind: 'drag_words', verb: 'hold back' });
		expect(ordered[0]?.kind).toBe('multiple_choice');
		expect(ordered.map((turn) => turn.kind)).toEqual(['multiple_choice', 'drag_words', 'multiple_choice']);
	});

	it('sin alternativa acepta el mejor orden posible (no rompe)', () => {
		const turns = [
			{ kind: 'drag_words' as const, verb: 'go on' },
			{ kind: 'drag_words' as const, verb: 'come up' }
		];
		const ordered = orderTurns(turns);
		expect(ordered).toHaveLength(2);
		expect(ordered.map((turn) => turn.verb).sort()).toEqual(['come up', 'go on']);
	});

	it('stateMovedUp solo true si sube de nivel', () => {
		expect(stateMovedUp('noticed', 'recognized')).toBe(true);
		expect(stateMovedUp('recognized', 'noticed')).toBe(false);
		expect(stateMovedUp('noticed', 'noticed')).toBe(false);
	});
});

describe('H-310 · meaning N of M y definición corta en la actividad', () => {
	it('la actividad PHaVE muestra `form · meaning 2 of 2` y la definición corta (sin claves)', () => {
		const second = { ...GO_ON, sense: 2, cardId: 'PHV-T-go-on-2' };
		const library = [
			GO_ON,
			second,
			{ ...card('take off'), rank: 101 },
			{ ...card('put off'), rank: 102 },
			{ ...card('look after'), rank: 103 },
			{ ...card('give up'), rank: 104 }
		];
		const view = buildActivity({
			item: item('noticed', true, false),
			card: second,
			library,
			kind: 'drag_words',
			turnId: 'turn-h310'
		});
		// drag_words: la forma es la respuesta → no se revela; sí `meaning N of M` y definición corta.
		expect(view.meaningLabel).toBe('meaning 2 of 2');
		expect(view.meaningDefinition).toBe('continue doing something');
		expect(JSON.stringify(view), 'sin la forma del verbo').not.toContain('go on');
		expect(view.definition, 'drag_words no expone definition como respuesta').toBeNull();
	});

	it('write_definition no muestra `form` (sería la respuesta): solo meaning N of M y definición', () => {
		const view = buildActivity({
			item: item('recognized', true, true),
			card: GO_ON,
			library: [GO_ON],
			kind: 'write_definition',
			turnId: 'turn-h310-write'
		});
		expect(view.meaningLabel).toBe('meaning 1 of 1');
		expect(view.meaningDefinition).toBe('continue doing something');
		expect(JSON.stringify(view), 'sin la forma del verbo en la vista').not.toContain('go on');
	});
	it('multiple_choice muestra `form · meaning 2 of 2` sin revelar la definición correcta', () => {
		const second = { ...GO_ON, sense: 2, cardId: 'PHV-T-go-on-2' };
		const library = [GO_ON, second, { ...card('take off'), rank: 101 }, { ...card('put off'), rank: 102 }, { ...card('look after'), rank: 103 }];
		const view = buildActivity({ item: item('noticed', true, false), card: second, library, kind: 'multiple_choice', turnId: 'turn-h310-mc' });
		expect(view.meaningLabel).toBe('go on · meaning 2 of 2');
		expect(view.meaningDefinition).toBeNull();
		expect((view.options ?? []).some((option) => option.includes('continue doing something'))).toBe(true);
	});

});
