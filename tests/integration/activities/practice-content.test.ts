/**
 * H-203 · Fuente de práctica: C-08 + C-20 vía content (registrado en
 * `content/phave/encounters` + `content/practice/phave-practice.yaml`) y
 * generación con fichas reales en runtime. No se copian definiciones,
 * contextos ni claves al test.
 */
import { describe, expect, it } from 'vitest';
import {
	buildActivity,
	expectedAnswerFor,
	gradeActivity,
	type ActivityKind,
	type PracticeCard,
	type PracticeItemState
} from '../../../src/lib/server/modules/activities/domain/activity';
import { createPracticeContentGateway } from '../../../src/lib/server/modules/activities/infrastructure/practice-content';
import { createPracticeCardSource } from '../../../src/lib/server/modules/content/infrastructure/practice-cards';

type ContentServiceLike = Parameters<typeof createPracticeContentGateway>[0]['content'];

async function realCards(): Promise<PracticeCard[]> {
	const source = createPracticeCardSource();
	const data = await source.listCards();
	const content = {
		phave: {
			async listPracticeCards() {
				return data.map((card) => ({
					...card,
					senseId: `sense-${card.rank}:${card.sense}`
				}));
			},
			async findCardBySenseId(senseId: string) {
				const match = data.find((card) => `sense-${card.rank}:${card.sense}` === senseId);
				return match ? { ...match, senseId } : null;
			}
		}
	} as unknown as ContentServiceLike;
	return [...(await createPracticeContentGateway({ content }).listCards())];
}

function item(card: PracticeCard, state: PracticeItemState['state']): PracticeItemState {
	return {
		learnerItemId: 'learner-item-test',
		cardId: card.cardId,
		state,
		receptiveDue: state === 'noticed' || state === 'recognized',
		productiveDue: state !== 'noticed'
	};
}

describe('H-203 · fichas de práctica (C-08 + C-20) vía content', () => {
	it('288 fichas con hueco, forma superficial y respuestas aceptadas; sin claves de examen en la ficha de práctica', async () => {
		const all = await realCards();
		expect(all).toHaveLength(288);
		expect(new Set(all.map((card) => card.cardId)).size).toBe(288);
		expect(new Set(all.map((card) => card.band))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
		for (const card of all) {
			expect(card.form.trim().split(/\s+/)).toHaveLength(2);
			expect(card.definition.length).toBeGreaterThan(0);
			expect(card.exampleContext.length).toBeGreaterThan(0);
			expect(card.practice.sentence).toMatch(/_{2,}/);
			expect(['full', 'verb_only']).toContain(card.practice.gap);
			expect(card.practice.answer.length).toBeGreaterThan(0);
			expect(card.practice.lemmas.length).toBeGreaterThan(0);
			expect(card.acceptedVerbs.length).toBeGreaterThan(0);
			expect(card.acceptedVerbs).toContain(card.form);
			// La ficha de práctica no arrastra opciones ni claves de examen.
			expect(Object.keys(card)).not.toContain('answer');
			expect(Object.keys(card)).not.toContain('options');
		}
	});

	it('genera las 4 actividades con una ficha real y no expone answer/form/verb/accepted/expected', async () => {
		const all = await realCards();
		const card = all[0];
		if (!card) throw new Error('expected at least one practice card');
		const library = all.filter((candidate) => candidate.band === card.band);
		const cases: Array<{ kind: ActivityKind; state: PracticeItemState['state'] }> = [
			{ kind: 'multiple_choice', state: 'noticed' },
			{ kind: 'drag_words', state: 'noticed' },
			{ kind: 'fill_blanks', state: 'recognized' },
			{ kind: 'write_definition', state: 'produced_free' }
		];
		for (const testCase of cases) {
			const view = buildActivity({
				item: item(card, testCase.state),
				card,
				library,
				kind: testCase.kind,
				turnId: `turn-${testCase.kind}`
			});
			expect(view.kind).toBe(testCase.kind);
			expect(view.cardId).toBe(card.cardId);
			expect(view.attemptNumber).toBe(1);
			const json = JSON.stringify(view);
			expect(json).not.toMatch(/"(answer|answerIndex|correctIndex|form|verb|accepted|acceptedVerbs|expected|explanation)"/);
			if (testCase.kind === 'multiple_choice') {
				expect(view.options).toHaveLength(4);
				expect(new Set(view.options).size).toBe(4);
				expect(view.options).toContain(card.definition);
				expect(view.context).toBe(card.exampleContext);
			}
			if (testCase.kind === 'drag_words') {
				expect(view.context).toContain('[[gap]]');
				const answerWords = card.practice.answer.split(/\s+/);
				expect(view.gaps).toBe(answerWords.length);
				expect(view.context?.match(/\[\[gap\]\]/g)).toHaveLength(answerWords.length);
				for (const word of answerWords) expect(view.chunks).toContain(word);
			}
			if (testCase.kind === 'fill_blanks') {
				expect(view.context).toContain('[[gap]]');
				expect(view.gaps).toBe(1);
				expect(view.hint).toBeTruthy();
				expect(view.hint?.length).toBeGreaterThanOrEqual(card.practice.answer.length);
				for (const word of card.practice.answer.split(/\s+/)) {
					expect(view.hint).not.toContain(word);
				}
				expect(view.options).toBeNull();
			}
			if (testCase.kind === 'write_definition') {
				expect(view.definition).toBe(card.definition);
				expect(view.hint).toBeNull();
				expect(view.context).toBeNull();
				expect(expectedAnswerFor(card, 'write_definition')).toBe(card.acceptedVerbs[0]);
			}
		}
	});

	it('la respuesta correcta (C-20 / acceptedVerbs) se califica como acierto (ficha real, sin copiar claves)', async () => {
		const all = await realCards();
		const card = all[0];
		if (!card) throw new Error('expected at least one practice card');
		const library = all.filter((candidate) => candidate.band === card.band);

		const drag = buildActivity({
			item: item(card, 'noticed'),
			card,
			library,
			kind: 'drag_words',
			turnId: 'turn-drag'
		});
		const targetWords = card.practice.answer.split(/\s+/);
		const used = new Set<number>();
		const indices = targetWords.map((word) => {
			const index = (drag.chunks ?? []).findIndex((chunk, i) => chunk === word && !used.has(i));
			used.add(index);
			return index;
		});
		expect(
			gradeActivity({
				card,
				kind: 'drag_words',
				response: JSON.stringify(indices),
				chunks: drag.chunks
			})
		).toMatchObject({ correct: true, errorKind: 'none' });

		const fill = buildActivity({
			item: item(card, 'recognized'),
			card,
			library,
			kind: 'fill_blanks',
			turnId: 'turn-fill'
		});
		expect(
			gradeActivity({
				card,
				kind: 'fill_blanks',
				response: card.practice.answer.toUpperCase().replace(/\s+/g, '   '),
				chunks: fill.chunks,
				options: fill.options
			})
		).toMatchObject({ correct: true, errorKind: 'none' });

		const write = buildActivity({
			item: item(card, 'produced_free'),
			card,
			library,
			kind: 'write_definition',
			turnId: 'turn-write'
		});
		for (const accepted of card.acceptedVerbs) {
			expect(
				gradeActivity({
					card,
					kind: 'write_definition',
					response: accepted,
					chunks: write.chunks,
					options: write.options
				})
			).toMatchObject({ correct: true, errorKind: 'none' });
		}

		const mc = buildActivity({
			item: item(card, 'noticed'),
			card,
			library,
			kind: 'multiple_choice',
			turnId: 'turn-mc'
		});
		const correctIndex = (mc.options ?? []).indexOf(card.definition);
		expect(correctIndex).toBeGreaterThanOrEqual(0);
		expect(
			gradeActivity({
				card,
				kind: 'multiple_choice',
				response: String(correctIndex),
				options: mc.options
			})
		).toMatchObject({ correct: true, errorKind: 'none' });
	});
});
