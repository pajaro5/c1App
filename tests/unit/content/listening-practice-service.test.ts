/**
 * Nota 43 · servicio de Listening guiado (sin BD/IA): vista segura de 8 huecos,
 * normalización/aceptación de variantes, canónica solo tras responder,
 * `finish` con 8 respuestas y transcripción, Part 1/3 intacto. Lee el contenido
 * real en runtime; no copia guion/preguntas/respuestas a fixtures ni mensajes.
 */
import { describe, expect, it } from 'vitest';
import {
	checkListeningPracticeAnswer,
	finishListeningPractice,
	getListeningPracticeView,
	listListeningPracticeTaskIds,
	loadListeningPracticeContent,
	normalizeGapAnswer
} from '../../../src/lib/server/listening-practice';

const content = loadListeningPracticeContent();
if (!content) throw new Error('listening-practice real no disponible/validado');

const gapExtract = content.extracts.find((extract) => extract.part === 2);
if (!gapExtract) throw new Error('falta extracto Part 2');
const gapTask = gapExtract.guided_task;
const gapItems = gapExtract.items.filter((item) => item.kind === 'gap');
const choiceExtract = content.extracts.find((extract) => extract.part === 1);
if (!choiceExtract) throw new Error('falta extracto Part 1');
const choiceTask = choiceExtract.guided_task;
const choiceItems = choiceExtract.items.filter((item) => item.kind === 'choice');

const FORBIDDEN_VIEW_KEYS = ['accepted', 'explanation', 'script', 'answer', 'options'];
const FORBIDDEN_GAP_KEYS = ['accepted', 'explanation', 'script', 'answer', 'options', 'correctAnswer'];

describe('Nota 43 · vista de práctica y Today (getListeningPracticeView)', () => {
	it('listListeningPracticeTaskIds incluye listen-03 (Part 2) y listen-02 (Part 1); Today puede enlazar la práctica', () => {
		const ids = listListeningPracticeTaskIds();
		expect(ids).toEqual(expect.arrayContaining(['listen-03', 'listen-02', 'listen-01']));
		expect(ids).toContain(gapTask);
		expect(ids).toContain(choiceTask);
	});

	it('listen-03: 8 preguntas gap, solo id/kind/prompt, sin claves ni transcripción', () => {
		const view = getListeningPracticeView(gapTask);
		expect(view).not.toBeNull();
		if (!view) return;
		expect(view.extract.part).toBe(2);
		expect(view.questions).toHaveLength(8);
		expect(view.transcript).toBeNull();
		expect(gapItems).toHaveLength(8);
		for (const question of view.questions) {
			expect(question.kind).toBe('gap');
			expect(Object.keys(question).sort()).toEqual(['id', 'kind', 'prompt']);
			for (const key of FORBIDDEN_GAP_KEYS) expect(Object.hasOwn(question, key)).toBe(false);
			expect(typeof question.prompt).toBe('string');
			expect((question.prompt.match(/_{3,}/g) ?? []).length).toBe(1);
		}
		expect(view.questions.map((question) => question.id)).toEqual(gapItems.map((item) => item.id));
		// El objeto completo no lleva accepted/explanation/script/answer como claves.
		const serialized = JSON.stringify(view);
		for (const key of FORBIDDEN_VIEW_KEYS) expect(serialized).not.toContain(`"${key}"`);
	});

	it('listen-02 (Part 1): 2 choice con 4 opciones, sin answer/transcripción; Part 3 también intacto', () => {
		const view = getListeningPracticeView(choiceTask);
		expect(view).not.toBeNull();
		if (!view) return;
		expect(view.extract.part).toBe(1);
		expect(view.questions).toHaveLength(2);
		expect(view.transcript).toBeNull();
		for (const question of view.questions) {
			expect(question.kind).toBe('choice');
			if (question.kind !== 'choice') continue;
			expect(Object.keys(question).sort()).toEqual(['id', 'kind', 'options', 'prompt']);
			expect(question.options).toHaveLength(4);
			expect(new Set(question.options).size).toBe(4);
			expect(Object.hasOwn(question, 'answer')).toBe(false);
		}
		const part3 = content.extracts.find((extract) => extract.part === 3);
		expect(part3).toBeTruthy();
		const view3 = getListeningPracticeView(part3?.guided_task ?? '');
		expect(view3?.questions).toHaveLength(2);
		expect(view3?.questions.every((question) => question.kind === 'choice')).toBe(true);
	});

	it('transcriptUnlocked revela los turnos; tarea desconocida → null', () => {
		const locked = getListeningPracticeView(gapTask);
		const unlocked = getListeningPracticeView(gapTask, { transcriptUnlocked: true });
		expect(locked?.transcript).toBeNull();
		expect(unlocked?.transcript).toHaveLength(gapExtract.script.length);
		const firstTurn = unlocked?.transcript?.[0];
		expect(typeof firstTurn?.speaker).toBe('string');
		expect(typeof firstTurn?.text).toBe('string');
		expect(getListeningPracticeView('no-existe-43')).toBeNull();
	});
});

describe('Nota 43 · corrección de huecos (checkListeningPracticeAnswer)', () => {
	it('normaliza trim/minúsculas/espacios/puntuación final y apóstrofos tipográficos', () => {
		expect(normalizeGapAnswer('  Hello   World.  ')).toBe('hello world');
		expect(normalizeGapAnswer('It’s fine!')).toBe("it's fine");
		expect(normalizeGapAnswer('Ｆｏｏ')).toBe('foo');
		expect(normalizeGapAnswer('   ')).toBeNull();
		expect(normalizeGapAnswer(null)).toBeNull();
	});

	it('acepta la canónica y todas las variantes accepted con mayúsculas/espacios/puntuación; devuelve canónica y kind gap', () => {
		for (const item of gapItems) {
			expect(item.kind).toBe('gap');
			if (item.kind !== 'gap') continue;
			const canonical = item.accepted[0]?.trim() ?? '';
			expect(canonical.length).toBeGreaterThan(0);
			for (const accepted of item.accepted) {
				const variant = `  ${accepted.toUpperCase().replace(/ /g, '   ')}.  `;
				const outcome = checkListeningPracticeAnswer(gapTask, item.id, { answer: variant });
				expect(outcome).toMatchObject({
					ok: true,
					questionId: item.id,
					kind: 'gap',
					correct: true,
					correctAnswer: canonical
				});
				if (outcome.ok) {
					expect('correctIndex' in outcome).toBe(false);
					expect('correctLetter' in outcome).toBe(false);
					expect(typeof outcome.explanation).toBe('string');
					expect(outcome.explanation.length).toBeGreaterThan(0);
				}
			}
		}
	});

	it('fallo devuelve correct:false y la canónica (solo tras responder); vacío → invalid_answer; errores de id/task', () => {
		const first = gapItems[0];
		if (!first || first.kind !== 'gap') throw new Error('gap item');
		const canonical = first.accepted[0]?.trim() ?? '';
		const wrong = checkListeningPracticeAnswer(gapTask, first.id, { answer: 'zzz-not-an-answer' });
		expect(wrong).toMatchObject({
			ok: true,
			questionId: first.id,
			kind: 'gap',
			correct: false,
			correctAnswer: canonical
		});
		expect(checkListeningPracticeAnswer(gapTask, first.id, { answer: '   ' })).toEqual({
			ok: false,
			error: 'invalid_answer'
		});
		expect(checkListeningPracticeAnswer(gapTask, 'NO-EXISTE', { answer: canonical })).toEqual({
			ok: false,
			error: 'invalid_question'
		});
		expect(checkListeningPracticeAnswer('no-existe-43', first.id, { answer: canonical })).toEqual({
			ok: false,
			error: 'not_found'
		});
		// Compatibilidad con el alias crudo del tercer argumento.
		expect(checkListeningPracticeAnswer(gapTask, first.id, canonical)).toMatchObject({
			ok: true,
			kind: 'gap',
			correct: true
		});
	});

	it('Part 1/3 sigue con option/índice y correctLetter; opción inválida → invalid_option', () => {
		const first = choiceItems[0];
		if (!first || first.kind !== 'choice') throw new Error('choice item');
		const correct = checkListeningPracticeAnswer(choiceTask, first.id, { option: first.answer });
		expect(correct).toMatchObject({
			ok: true,
			questionId: first.id,
			kind: 'choice',
			correct: true,
			correctIndex: first.answer,
			correctLetter: String.fromCharCode(65 + first.answer)
		});
		if (correct.ok) {
			expect('correctAnswer' in correct).toBe(false);
			expect(typeof correct.explanation).toBe('string');
		}
		const wrongIndex = (first.answer + 1) % 4;
		const wrong = checkListeningPracticeAnswer(choiceTask, first.id, { option: wrongIndex });
		expect(wrong).toMatchObject({ ok: true, correct: false, correctIndex: first.answer });
		expect(checkListeningPracticeAnswer(choiceTask, first.id, { option: 4 })).toEqual({
			ok: false,
			error: 'invalid_option'
		});
		expect(checkListeningPracticeAnswer(choiceTask, first.id, { option: 'x' })).toEqual({
			ok: false,
			error: 'invalid_option'
		});
	});
});

describe('Nota 43 · finish exige todas las respuestas y revela la transcripción', () => {
	it('8 huecos: faltan 7 → invalid_answers; una vacía → invalid_answers; 8 no vacías (aunque incorrectas) → transcript', () => {
		const canonicalAnswers = Object.fromEntries(
			gapItems.map((item) => [item.id, item.kind === 'gap' ? item.accepted[0] : ''])
		);
		const firstId = gapItems[0]?.id ?? '';
		const seven = { ...canonicalAnswers };
		delete seven[gapItems[7]?.id ?? ''];
		const sevenOutcome = finishListeningPractice(gapTask, seven);
		expect(sevenOutcome).toEqual({ ok: false, error: 'invalid_answers' });
		expect('transcript' in sevenOutcome).toBe(false);

		const emptyOne = { ...canonicalAnswers, [gapItems[3]?.id ?? '']: '   ' };
		expect(finishListeningPractice(gapTask, emptyOne)).toEqual({
			ok: false,
			error: 'invalid_answers'
		});

		const allWrong = Object.fromEntries(gapItems.map((item) => [item.id, 'wrong-answer-43']));
		const wrongOutcome = finishListeningPractice(gapTask, allWrong);
		expect(wrongOutcome.ok).toBe(true);
		if (wrongOutcome.ok) {
			expect(wrongOutcome.transcript).toHaveLength(gapExtract.script.length);
			const firstWrongTurn = wrongOutcome.transcript[0];
			expect(typeof firstWrongTurn?.speaker).toBe('string');
			expect(typeof firstWrongTurn?.text).toBe('string');
		}

		const goodOutcome = finishListeningPractice(gapTask, canonicalAnswers);
		expect(goodOutcome.ok).toBe(true);
		if (goodOutcome.ok) expect(goodOutcome.transcript.length).toBeGreaterThan(0);
		expect(firstId.length).toBeGreaterThan(0);

		// El contrato §3 solo exige responder (no acertar): 8 huecos no vacíos.
		expect(finishListeningPractice(gapTask, allWrong).ok).toBe(true);
	});

	it('respuestas no objeto/array/null → invalid_answers; tarea desconocida → not_found', () => {
		expect(finishListeningPractice(gapTask, null)).toEqual({ ok: false, error: 'invalid_answers' });
		expect(finishListeningPractice(gapTask, [])).toEqual({ ok: false, error: 'invalid_answers' });
		expect(finishListeningPractice(gapTask, 'texto')).toEqual({
			ok: false,
			error: 'invalid_answers'
		});
		expect(finishListeningPractice('no-existe-43', {})).toEqual({ ok: false, error: 'not_found' });
	});

	it('Part 1: 2 choice con índice; falta una → invalid_answers; completo → transcript', () => {
		const answers = Object.fromEntries(
			choiceItems.map((item) => [item.id, item.kind === 'choice' ? item.answer : 0])
		);
		const incomplete = { ...answers };
		delete incomplete[choiceItems[1]?.id ?? ''];
		expect(finishListeningPractice(choiceTask, incomplete)).toEqual({
			ok: false,
			error: 'invalid_answers'
		});
		const outcome = finishListeningPractice(choiceTask, answers);
		expect(outcome.ok).toBe(true);
		if (outcome.ok) {
			expect(outcome.transcript).toHaveLength(choiceExtract.script.length);
			expect(outcome.transcript.every((turn) => typeof turn.text === 'string')).toBe(true);
		}
	});
});
