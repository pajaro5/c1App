/**
 * H-107 · Etapa 1 de Use of English y Reading (CU-02d, RN-44).
 *
 * Datos SINTÉTICOS: no se copian ítems ni claves del banco. Los e2e y los tests
 * de contenido leen `content/placement/routing-stage1.yaml` en runtime.
 */
import { describe, expect, it } from 'vitest';
import {
	STAGE1_DEFAULT_THRESHOLD,
	gradeStage1,
	isStage1AnswerCorrect,
	isValidStage1AnswerFormat,
	normalizeStage1Answer,
	stage2RouteForScore,
	type Stage1ItemDefinition
} from '../../../src/lib/server/modules/assessment/domain/stage1';

function choice(id: string, part: 1 | 5, answerIndex: number, marks: number): Stage1ItemDefinition {
	return {
		id,
		part,
		subskill: `RUE${part}.TEST`,
		examPart: `RUE${part}`,
		difficulty: 2,
		prompt: `synthetic prompt ${id}`,
		scoreSection: 'reading',
		marks,
		options: ['option a', 'option b', 'option c', 'option d'],
		answerIndex
	};
}

function open(
	id: string,
	part: 2 | 3 | 4,
	accepted: readonly string[],
	scoreSection: 'reading' | 'use_of_english'
): Stage1ItemDefinition {
	return {
		id,
		part,
		subskill: `RUE${part}.TEST`,
		examPart: `RUE${part}`,
		difficulty: 2,
		prompt: `synthetic prompt ${id}`,
		scoreSection,
		marks: part === 4 ? 2 : 1,
		acceptedAnswers: accepted
	};
}

/**
 * Banco sintético con la forma del C-01: 12 ítems.
 * Part 1: 3 (×1), Part 2: 2 (×1), Part 3: 2 (×1), Part 4: 2 (×2), Part 5: 3 (×2).
 * Reading = Part 1 + Part 5 (9 marcas); UoE = Parts 2–4 (8 marcas).
 */
const ITEMS: Stage1ItemDefinition[] = [
	choice('S1-01', 1, 0, 1),
	choice('S1-02', 1, 1, 1),
	choice('S1-03', 1, 2, 1),
	open('S1-04', 2, ['had gone'], 'use_of_english'),
	open('S1-05', 2, ['would have'], 'use_of_english'),
	open('S1-06', 3, ['reluctance'], 'use_of_english'),
	open('S1-07', 3, ['unlikely'], 'use_of_english'),
	open('S1-08', 4, ['I had gone', "I'd gone"], 'use_of_english'),
	open('S1-09', 4, ['not only did she', 'not only she did'], 'use_of_english'),
	choice('S1-10', 5, 1, 2),
	choice('S1-11', 5, 0, 2),
	choice('S1-12', 5, 3, 2)
];

function allCorrect(): Record<string, string> {
	return {
		'S1-01': '0',
		'S1-02': '1',
		'S1-03': '2',
		'S1-04': 'had gone',
		'S1-05': 'would have',
		'S1-06': 'reluctance',
		'S1-07': 'unlikely',
		'S1-08': 'I had gone',
		'S1-09': 'not only did she',
		'S1-10': '1',
		'S1-11': '0',
		'S1-12': '3'
	};
}

describe('H-107 · normalización y calificación de respuestas abiertas', () => {
	it('normaliza mayúsculas, espacios y apóstrofos tipográficos; no quita puntuación', () => {
		expect(normalizeStage1Answer("  Wish I'd   studied  ")).toBe("wish i'd studied");
		expect(normalizeStage1Answer('Wish I\u2019d  studied')).toBe("wish i'd studied");
		expect(normalizeStage1Answer('  NOT   ONLY  did she ')).toBe('not only did she');
		expect(normalizeStage1Answer('well-known, wasn’t it?')).toBe("well-known, wasn't it?");
	});

	it('acepta variantes de mayúsculas/espacios/contracción de la lista; fuera de lista es incorrecta (sin parcial)', () => {
		const part4 = ITEMS.find((item) => item.id === 'S1-08')!;
		expect(isStage1AnswerCorrect(part4, "I'D  GONE")).toBe(true);
		expect(isStage1AnswerCorrect(part4, 'I HAD GONE')).toBe(true);
		expect(isStage1AnswerCorrect(part4, 'I had gone away')).toBe(false);
		expect(isStage1AnswerCorrect(part4, 'I went')).toBe(false);
		expect(isStage1AnswerCorrect(part4, '   ')).toBe(false);

		const item = ITEMS.find((candidate) => candidate.id === 'S1-09')!;
		expect(isStage1AnswerCorrect(item, 'Not only did she')).toBe(true);
		expect(isStage1AnswerCorrect(item, 'not only she did')).toBe(true);
		expect(isStage1AnswerCorrect(item, 'not only did she go')).toBe(false);
	});

	it('opción múltiple: índice 0-based; formato fuera de rango inválido y nunca cuenta como acierto', () => {
		const item = ITEMS[0]!;
		expect(isStage1AnswerCorrect(item, '0')).toBe(true);
		expect(isStage1AnswerCorrect(item, '01')).toBe(false); // índice 1, no la correcta (0)
		expect(isStage1AnswerCorrect(item, '1')).toBe(false);
		expect(isStage1AnswerCorrect(item, '4')).toBe(false);
		expect(isStage1AnswerCorrect(item, 'a')).toBe(false);
		expect(isValidStage1AnswerFormat(item, '3')).toBe(true);
		expect(isValidStage1AnswerFormat(item, '4')).toBe(false);
		expect(isValidStage1AnswerFormat(ITEMS[3]!, '   ')).toBe(false);
		expect(isValidStage1AnswerFormat(ITEMS[3]!, 'x')).toBe(true);
	});
});

describe('H-107 · enrutamiento por ítems y marcas por sección', () => {
	it('umbral RN-44: 8/12 → difícil; 7/12 → fácil', () => {
		expect(STAGE1_DEFAULT_THRESHOLD).toBe(8);
		expect(stage2RouteForScore(8, 8)).toBe('hard');
		expect(stage2RouteForScore(12, 8)).toBe('hard');
		expect(stage2RouteForScore(7, 8)).toBe('easy');
		expect(stage2RouteForScore(0, 8)).toBe('easy');
	});

	it('12/12: Reading 9/9 marcas y UoE 8/8; ruta difícil; por ítems 12/12', () => {
		const grade = gradeStage1(ITEMS, allCorrect(), 8);
		expect(grade.completed).toBe(true);
		expect(grade.route).toBe('hard');
		expect(grade.correct).toBe(12);
		expect(grade.total).toBe(12);
		expect(grade.sections.reading).toEqual({
			correctItems: 6,
			totalItems: 6,
			marksEarned: 9,
			marksPossible: 9
		});
		expect(grade.sections.use_of_english).toEqual({
			correctItems: 6,
			totalItems: 6,
			marksEarned: 8,
			marksPossible: 8
		});
	});

	it('la ruta cuenta ítems (8 de 12) aunque las marcas sean distintas; Part 4 y Part 5 valen 2 si aciertan', () => {
		// 8 ítems correctos: todos menos S1-10, S1-11, S1-12 (Part 5, 2 marcas cada uno)
		// y S1-09 (Part 4, 2 marcas). Aciertan Part 1 (3×1), Part 2 (2×1), Part 3 (2×1),
		// S1-08 (2 marcas) y ningún otro: 8 ítems, pero solo 5+2+2=9 marcas de 17.
		const answers = allCorrect();
		answers['S1-09'] = 'not only she did go'; // incorrecta
		answers['S1-10'] = '3'; // incorrecta
		answers['S1-11'] = '2'; // incorrecta
		answers['S1-12'] = '1'; // incorrecta
		const grade = gradeStage1(ITEMS, answers, 8);
		expect(grade.correct).toBe(8);
		expect(grade.route).toBe('hard'); // 8 ítems → difícil
		expect(grade.sections.reading).toEqual({
			correctItems: 3,
			totalItems: 6,
			marksEarned: 3,
			marksPossible: 9
		});
		expect(grade.sections.use_of_english).toEqual({
			correctItems: 5,
			totalItems: 6,
			marksEarned: 6,
			marksPossible: 8
		});

		// 7 ítems correctos → ruta fácil, aunque las marcas sean mayores que el caso anterior.
		answers['S1-12'] = '3'; // ahora 9 ítems... restamos uno:
		answers['S1-05'] = 'not the answer'; // 8 ítems
		answers['S1-01'] = '3'; // 7 ítems
		const easy = gradeStage1(ITEMS, answers, 8);
		expect(easy.correct).toBe(7);
		expect(easy.route).toBe('easy');
	});

	it('sin las 12 respuestas no hay ruta y la calificación es parcial; las respuestas ausentes cuentan como incorrectas', () => {
		const answers = allCorrect();
		delete answers['S1-12'];
		const partial = gradeStage1(ITEMS, answers, 8);
		expect(partial.completed).toBe(false);
		expect(partial.route).toBeNull();
		expect(partial.answered).toBe(11);
		expect(partial.correct).toBe(11);
		expect(partial.items['S1-12']).toBe(false);

		const empty = gradeStage1(ITEMS, {}, 8);
		expect(empty.completed).toBe(false);
		expect(empty.correct).toBe(0);
		expect(empty.route).toBeNull();
	});
});
