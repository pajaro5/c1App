/** H-810 · dominio puro de ejercicios generados (fixtures sintéticos). */
import { describe, expect, it } from 'vitest';
import {
	fakeGeneratedExercise,
	hasCopiedNgram,
	validateBlindSolution,
	validateGeneratedFormat
} from '../../../src/lib/server/modules/content/domain/generated-exercise';

function ok(kind: 'uoe' | 'listening' | 'speaking_question', part: number) {
	const raw = fakeGeneratedExercise(kind, part);
	const format = validateGeneratedFormat(kind, part, raw);
	expect(format.ok).toBe(true);
	return { raw, format };
}

describe('H-810 · validación de formato', () => {
	it('UoE 1–4, Listening 1/3 y P2 (8 huecos), Speaking P1 fake válidos', () => {
		for (const [kind, part] of [['uoe', 1], ['uoe', 2], ['uoe', 3], ['uoe', 4], ['listening', 1], ['listening', 3], ['listening', 2], ['speaking_question', 1]] as const) {
			const { format } = ok(kind, part);
			if (kind === 'uoe' && part === 2 && format.ok) expect(format.answers).toEqual(['opened']);
			if (kind === 'listening' && part === 2 && format.ok) expect(format.answers).toHaveLength(8);
		}
	});
	it('rechaza formato inválido por tipo/parte', () => {
		const p2 = fakeGeneratedExercise('uoe', 2);
		expect(validateGeneratedFormat('uoe', 2, { ...p2, items: [] }).ok).toBe(false);
		const p1 = fakeGeneratedExercise('uoe', 1);
		expect(validateGeneratedFormat('uoe', 1, { ...p1, items: [{ number: 1, options: ['a', 'b'], answerIndex: 0 }] }).ok).toBe(false);
		const l2 = fakeGeneratedExercise('listening', 2);
		expect(validateGeneratedFormat('listening', 2, { ...l2, items: (l2.items as unknown[]).slice(0, 7) }).ok).toBe(false);
		const l1 = fakeGeneratedExercise('listening', 1);
		expect(validateGeneratedFormat('listening', 1, { ...l1, questions: [{ number: 1, prompt: 'x', options: ['a', 'a', 'b', 'c'], answerIndex: 0 }] }).ok).toBe(false);
		expect(validateGeneratedFormat('uoe', 1, { ...fakeGeneratedExercise('uoe', 1), kind: 'uoe', part: 2 }).ok).toBe(false);
	});
});

describe('H-810 · validador ciego y originalidad', () => {
	it('acepta coincidencia + evidencia literal; rechaza ambigua, sin evidencia y copia de 12-gramas', () => {
		const { raw, format } = ok('uoe', 2);
		if (!format.ok) throw new Error('format');
		const evidence = String((raw.passage as string).split(/\s+/).slice(0, 5).join(' '));
		const good = validateBlindSolution({ kind: 'uoe', part: 2, payload: format.payload, generatedAnswers: format.answers, blind: { valid: true, solution: { answers: ['opened'], evidence: [evidence], explanation: 'x' }, reasons: [] }, sources: [] });
		expect(good.ok).toBe(true);
		const ambiguous = validateBlindSolution({ kind: 'uoe', part: 2, payload: format.payload, generatedAnswers: format.answers, blind: { valid: false, reasons: ['ambiguous_answer'] }, sources: [] });
		expect(ambiguous).toEqual({ ok: false, reason: 'ambiguous_answer' });
		const mismatch = validateBlindSolution({ kind: 'uoe', part: 2, payload: format.payload, generatedAnswers: format.answers, blind: { valid: true, solution: { answers: ['other'], evidence: [evidence] }, reasons: [] }, sources: [] });
		expect(mismatch.ok).toBe(false);
		const noEvidence = validateBlindSolution({ kind: 'uoe', part: 2, payload: format.payload, generatedAnswers: format.answers, blind: { valid: true, solution: { answers: ['opened'], evidence: ['not in this synthetic text'] }, reasons: [] }, sources: [] });
		expect(noEvidence).toEqual({ ok: false, reason: 'no_evidence' });
		// La copia de 12-gramas se prueba con un texto largo (el passage fake es corto).
		const copied = validateBlindSolution({ kind: 'uoe', part: 2, payload: { ...format.payload, passage: Array.from({ length: 14 }, (_, i) => `word${i}`).join(' ') }, generatedAnswers: format.answers, blind: { valid: true, solution: { answers: ['opened'], evidence: ['word0 word1 word2'] }, reasons: [] }, sources: [Array.from({ length: 14 }, (_, i) => `word${i}`).join(' ')] });
		expect(copied).toEqual({ ok: false, reason: 'copyright_suspected' });
		expect(hasCopiedNgram('one two three four five six seven eight nine ten eleven twelve', ['one two three four five six seven eight nine ten eleven twelve'])).toBe(true);
		expect(hasCopiedNgram('a short original line', ['unrelated words only'])).toBe(false);
	});
	it('Speaking P1 no exige literal y el fake del ciego coincide', () => {
		const { raw, format } = ok('speaking_question', 1);
		if (!format.ok) throw new Error('format');
		const blind = { valid: true, solution: { answers: [String(raw.question)], evidence: ['evidence'], explanation: 'x' }, reasons: [] };
		expect(validateBlindSolution({ kind: 'speaking_question', part: 1, payload: format.payload, generatedAnswers: format.answers, blind, sources: [] }).ok).toBe(true);
	});
});
