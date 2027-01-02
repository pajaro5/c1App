import { describe, expect, it } from 'vitest';
import {
	buildUoeCandidates,
	classifyUoeSubskill,
	copiesStudentWords,
	dedupeKey,
	ERROR_REVIEW_LIMITS,
	fakeErrorReviewOutput,
	validateWritingCandidates
} from '$lib/shared/error-review';

describe('48 · dominio puro errores→repaso', () => {
	it('clasifica los subskills de los 5 tipos y deja fuera los desconocidos', () => {
		expect(classifyUoeSubskill('RUE2.PREP')).toBe('preposition');
		expect(classifyUoeSubskill('RUE4.COLLOC')).toBe('collocation');
		expect(classifyUoeSubskill('RUE3.FORM')).toBe('word_form');
		expect(classifyUoeSubskill('RUE2.AUX')).toBe('structure');
		expect(classifyUoeSubskill('RUE4.PHRV')).toBe('expression');
		expect(classifyUoeSubskill('RUE9.UNKNOWN')).toBeNull();
	});

	it('UoE: solo fallos, máx. 5, orden, aceptadas y contexto ≤200', () => {
		const items = Array.from({ length: 7 }, (_, index) => ({
			itemId: `i${index}`,
			answer: `wrong${index}`,
			accepted: [`right${index}`, `also${index}`],
			score: 0,
			maxMarks: 1,
			subskill: index === 0 ? 'RUE2.PREP' : index === 1 ? 'RUE4.COLLOC' : index === 2 ? 'RUE3.FORM' : 'RUE2.AUX',
			context: `Sentence with gap ${index} ${'x'.repeat(250)}`
		}));
		items.push({ itemId: 'ok', answer: 'right', accepted: ['right'], score: 1, maxMarks: 1, subskill: 'RUE2.PREP', context: 'ok' });
		const out = buildUoeCandidates(items);
		expect(out).toHaveLength(ERROR_REVIEW_LIMITS.maxUoe);
		expect(out[0]).toMatchObject({ type: 'preposition', original: 'wrong0', correction: 'right0', allowed: ['also0'], correctionSource: 'practice_key' });
		expect(out[1].type).toBe('collocation');
		expect(out[2].type).toBe('word_form');
		expect(out[3].type).toBe('structure');
		expect(out[0].context!.length).toBeLessThanOrEqual(200);
		const unknown = buildUoeCandidates([{ itemId: 'x', answer: 'a', accepted: ['b'], score: 0, maxMarks: 1, subskill: 'RUE9.X' }]);
		expect(unknown).toHaveLength(0);
	});

	it('dedupe normaliza corrección/patrón', () => {
		expect(dedupeKey({ type: 'preposition', correction: 'depend On.', pattern: 'verb + prep' })).toBe(
			dedupeKey({ type: 'preposition', correction: '  depend   on ', pattern: 'VERB + PREP' })
		);
	});

	it('Writing: quote literal, límites, sin copiar 6+ palabras y máx. 2', () => {
		const text = 'She was very happy about the plan and she decided to go there quickly.';
		expect(copiesStudentWords(text, 'was very happy about the plan')).toBe(true);
		expect(copiesStudentWords(text, 'was delighted about the plan')).toBe(false);
		const valid = validateWritingCandidates(
			[
				{ type: 'collocation', quote: 'very happy', correction: 'delighted', pattern: 'adjective + about', confidence: 0.7 },
				{ type: 'preposition', quote: 'about the plan', correction: 'with the plan', pattern: 'preposition', confidence: 0.5 },
				{ type: 'structure', quote: 'decided to go', correction: 'decided going', pattern: 'verb pattern' }
			],
			{ text, improvements: [] }
		);
		expect(valid).toHaveLength(2);
		const bad = validateWritingCandidates(
			[
				{ type: 'collocation', quote: 'not in text', correction: 'x', pattern: 'p' },
				{ type: 'collocation', quote: 'very happy', correction: 'was very happy about the plan', pattern: 'p' },
				{ type: 'nope', quote: 'very happy', correction: 'x', pattern: 'p' }
			],
			{ text, improvements: [] }
		);
		expect(bad).toHaveLength(0);
	});

	it('fake determinista: default/empty/invalid/error', () => {
		const input = {
			text: 'She was very happy about the plan.',
			improvements: [{ quote: 'very happy', suggestion: 'delighted' }, { quote: 'about the plan', suggestion: 'with the plan' }, { quote: 'the plan', suggestion: 'the project' }]
		};
		expect(Array.isArray((fakeErrorReviewOutput(input, 'default') as { candidates: unknown[] }).candidates)).toBe(true);
		expect((fakeErrorReviewOutput(input, 'default') as { candidates: unknown[] }).candidates).toHaveLength(2);
		expect(fakeErrorReviewOutput(input, 'empty')).toEqual({ candidates: [] });
		expect(() => fakeErrorReviewOutput(input, 'error')).toThrow();
	});
});
