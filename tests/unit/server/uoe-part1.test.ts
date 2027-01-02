/**
 * H-702/59 · UoE Part 1 (multiple-choice cloze, RUE1): fixture sintético
 * all-validated. Cubre validador de contenido, loader (sin claves en la vista),
 * grading 0–8, normalización A–D, 1 punto/ítem, Attempt RUE1 sin FSRS y que
 * Partes 2–4 siguen sin ofrecerse si faltan sus bancos.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	UOE_PRACTICE_PARTS,
	gradeUoeAnswer,
	isUoePart,
	normalizeUoeAnswer
} from '../../../src/lib/server/modules/exam-practice/domain/uoe';
import { loadUoeBank } from '../../../src/lib/server/modules/exam-practice/infrastructure/content-loader';
import {
	createUoePracticeService,
	type UoeAttemptRecord
} from '../../../src/lib/server/modules/exam-practice/application/service';
import { validateUoePart1BankContent } from '../../../src/lib/server/modules/content/infrastructure/uoe-bank-content';

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writePart1(dir: string, overrides: { status?: 'draft' | 'validated'; validatedBy?: string | null; answer?: number } = {}): void {
	const status = overrides.status ?? 'validated';
	const lines: string[] = [
		'version: 0.1.0',
		`status: ${status}`,
		...(status === 'validated' && overrides.validatedBy !== null
			? [`validated_by: ${overrides.validatedBy ?? 'ai:item-review-v1'}`, "validated_at: '2027-01-02'"]
			: []),
		'source: ai',
		'license: CC BY 4.0 (proyecto)',
		'part: 1',
		'tasks:'
	];
	for (let t = 1; t <= 4; t += 1) {
		const text = `This is fixture task ${t}. ` + Array.from({ length: 8 }, (_, i) => `(${i + 1}) ___`).join(' and ') + '. End of fixture.';
		lines.push(`  - id: FX1-T${t}`, `    title: Fixture task ${t}`, '    exam_target: {part: RUE1}', `    text: ${JSON.stringify(text)}`, '    items:');
		for (let i = 0; i < 8; i += 1) {
			const answer = t === 1 && i === 0 && overrides.answer !== undefined ? overrides.answer : i % 4;
			lines.push(
				`      - id: FX1-T${t}-${String(i + 1).padStart(2, '0')}`,
				`        gap: ${i + 1}`,
				`        options: [alpha${i}, beta${i}, gamma${i}, delta${i}]`,
				`        answer: ${answer}`,
				'        subskill: RUE1.PRECIS',
				`        difficulty: ${(i % 3) + 1}`,
				`        explanation: Fixture explanation T${t}-${i + 1}.`,
				'        status: validated'
			);
		}
	}
	const file = path.join(dir, 'bank', 'uoe', 'part1.yaml');
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, lines.join('\n') + '\n');
}

function makeFixtureDir(overrides: { status?: 'draft' | 'validated'; validatedBy?: string | null; answer?: number } = {}): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uoe-part1-'));
	dirs.push(dir);
	fs.mkdirSync(path.join(dir, 'strategies'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'subskills'), { recursive: true });
	fs.writeFileSync(
		path.join(dir, 'subskills', 'subskills.yaml'),
		[
			'version: 1.0.0',
			'status: validated',
			'subskills:',
			...['IDIOM', 'COLLOC', 'FIXED', 'COMPL', 'PHRV', 'PRECIS'].map(
				(code) => `  - {code: RUE1.${code}, part: 1, score_section: reading, status: validated}`
			),
			''
		].join('\n')
	);
	fs.writeFileSync(
		path.join(dir, 'exam-parts.yaml'),
		[
			'version: 0.1.0',
			'status: draft',
			'sections:',
			'  reading_and_use_of_english:',
			'    parts:',
			'      - {part: 1, score_section: reading, task: multiple_choice_cloze, items: 8, marks_per_item: 1, recommended_minutes: 8}',
			'      - {part: 2, score_section: use_of_english, task: open_cloze, items: 8, marks_per_item: 1, recommended_minutes: 8}',
			'      - {part: 4, score_section: use_of_english, task: key_word_transformation, items: 6, marks_per_item: 2, recommended_minutes: 12}',
			''
		].join('\n')
	);
	fs.writeFileSync(
		path.join(dir, 'strategies', 'rue-1.yaml'),
		[
			'id: STR-RUE-1',
			'part: Reading and Use of English · Part 1',
			'task: Multiple-choice cloze',
			'status: validated',
			'steps:',
			'  - Read the whole text first.',
			''
		].join('\n')
	);
	writePart1(dir, overrides);
	return dir;
}

/**
 * Construye un fixture válido directamente sobre un contenido temporal; la
 * vista de Part 1 debe mostrar las 4 opciones pero NUNCA answerIndex,
 * accepted ni explanation antes de enviar.
 */
function answersFor(loaded: { task: { items: Array<{ id: string; gap?: number }> } }, correct: boolean): Record<string, string> {
	const out: Record<string, string> = {};
	for (const item of loaded.task.items) {
		const index = (item.gap ?? 1) - 1;
		const correctIndex = index % 4;
		const chosen = correct ? correctIndex : (correctIndex + 1) % 4;
		out[item.id] = String.fromCharCode(65 + chosen);
	}
	return out;
}

describe('59 · UoE Part 1 · dominio', () => {
	it('isUoePart acepta 1–4; Part 1 puntúa 1, normaliza A–D y acepta letra o texto', () => {
		expect(UOE_PRACTICE_PARTS).toEqual([1, 2, 3, 4]);
		for (const part of [1, 2, 3, 4]) expect(isUoePart(part)).toBe(true);
		expect(isUoePart(0)).toBe(false);
		expect(isUoePart(5)).toBe(false);
		expect(normalizeUoeAnswer(' b ')).toBe('b');
		expect(gradeUoeAnswer(1, 'B', ['B', 'beta'])).toMatchObject({ marks: 1, maxMarks: 1, correct: true });
		expect(gradeUoeAnswer(1, 'b', ['B', 'beta'])).toMatchObject({ marks: 1, correct: true });
		expect(gradeUoeAnswer(1, 'beta', ['B', 'beta'])).toMatchObject({ marks: 1, correct: true });
		expect(gradeUoeAnswer(1, 'A', ['B', 'beta'])).toMatchObject({ marks: 0, maxMarks: 1, correct: false });
		expect(gradeUoeAnswer(1, '', ['B', 'beta'])).toMatchObject({ marks: 0, correct: false });
	});
});

describe('59 · UoE Part 1 · validador de part1.yaml', () => {
	it('fixture all-validated: 0 errores, 1 archivo; draft sin validated_by también es válido', () => {
		const validated = makeFixtureDir();
		const ok = validateUoePart1BankContent({
			contentDir: validated,
			displayFile: (absolute) => path.relative(validated, absolute).replaceAll('\\', '/')
		});
		expect(ok.errors).toEqual([]);
		expect(ok.filesChecked).toHaveLength(1);
		const draftDir = makeFixtureDir({ status: 'draft' });
		const draft = validateUoePart1BankContent({
			contentDir: draftDir,
			displayFile: (absolute) => path.relative(draftDir, absolute).replaceAll('\\', '/')
		});
		expect(draft.errors).toEqual([]);
	});
	it('rechaza answer fuera de 0–3 y validated sin validated_by', () => {
		const badAnswer = makeFixtureDir({ answer: 9 });
		const bad = validateUoePart1BankContent({
			contentDir: badAnswer,
			displayFile: (absolute) => path.relative(badAnswer, absolute).replaceAll('\\', '/')
		});
		expect(bad.errors.some((error) => error.message.includes('answer'))).toBe(true);
		const missingBy = makeFixtureDir({ validatedBy: null });
		const missing = validateUoePart1BankContent({
			contentDir: missingBy,
			displayFile: (absolute) => path.relative(missingBy, absolute).replaceAll('\\', '/')
		});
		expect(missing.errors.some((error) => error.message.includes('validated_by'))).toBe(true);
	});
});

describe('59 · UoE Part 1 · loader/servicio', () => {
	it('carga part1.yaml validado: 4 tareas/8 ítems, opciones sin claves; Partes 2–4 ausentes no se ofrecen', () => {
		const dir = makeFixtureDir();
		const bank = loadUoeBank(dir);
		expect(bank.parts[1]).toMatchObject({ available: true, reason: 'ok', recommendedMinutes: 8 });
		expect(bank.parts[1].tasks).toHaveLength(4);
		expect(bank.parts[1].tasks[0]!.items).toHaveLength(8);
		expect(bank.parts[1].tasks[0]!.items[0]).toMatchObject({ options: ['alpha0', 'beta0', 'gamma0', 'delta0'], answerIndex: 0 });
		expect(bank.parts[1].strategy?.id).toBe('STR-RUE-1');
		for (const part of [2, 3, 4] as const) {
			expect(bank.parts[part].available).toBe(false);
		}
	});
	it('draft no se ofrece (part1 no validado); la vista no expone answerIndex/accepted/explanation', async () => {
		const draftBank = loadUoeBank(makeFixtureDir({ status: 'draft' }));
		expect(draftBank.parts[1].available).toBe(false);
		const dir = makeFixtureDir();
		const bank = loadUoeBank(dir);
		let lastAttempt: Parameters<Parameters<typeof createUoePracticeService>[0]['learner']['recordUoePracticeAttempt']>[1] | null = null;
		let attempts: UoeAttemptRecord[] = [];
		const service = createUoePracticeService({
			bank,
			now: () => new Date('2027-01-02T10:00:00Z'),
			learner: {
				listAttempts: async () => attempts,
				recordUoePracticeAttempt: async (_learnerId, input) => {
					lastAttempt = input;
					attempts = [
						...attempts,
						{
							id: input.attemptId,
							activityType: 'uoe_practice',
							examPart: `RUE${input.part}`,
							response: { taskId: input.taskId, part: input.part, answers: input.answers },
							result: { uoePractice: { taskId: input.taskId, part: input.part } },
							occurredAt: '2027-01-02T10:00:00.000Z',
							subskillCodes: input.subskillCodes
						}
					];
					return { id: input.attemptId, duplicate: false };
				}
			}
		});
		expect((await service.parts()).map((part) => part.part)).toEqual([1, 2, 3, 4]);
		expect((await service.parts())[0]).toMatchObject({ part: 1, available: true, recommendedMinutes: 8 });
		expect((await service.parts())[1]).toMatchObject({ part: 2, available: false });
		const loaded = await service.load('learner-1', 1, 'untimed');
		expect(loaded).not.toBeNull();
		expect(loaded!.examPart).toBe('RUE1');
		expect(loaded!.recommendedMinutes).toBe(8);
		expect(loaded!.task.items[0]).toMatchObject({ options: ['alpha0', 'beta0', 'gamma0', 'delta0'] });
		const viewJson = JSON.stringify(loaded);
		expect(viewJson).not.toContain('answerIndex');
		expect(viewJson).not.toContain('accepted');
		expect(viewJson).not.toContain('Fixture explanation');
		// Part 1 no genera propuestas de error (eso es de la ruta/48).
		const allCorrect = await service.submit('learner-1', {
			attemptId: '11111111-1111-4111-8111-111111111111',
			taskId: loaded!.task.id,
			part: 1,
			mode: 'untimed',
			answers: answersFor(loaded!, true)
		});
		expect(allCorrect.status).toBe('ok');
		if (allCorrect.status !== 'ok') return;
		expect(allCorrect.feedback).toMatchObject({ part: 1, rawScore: 8, maxRawScore: 8, score: 1, countsForEstimate: true });
		expect(allCorrect.feedback.items).toHaveLength(8);
		expect(allCorrect.feedback.items[0]!.accepted).toEqual(['A', 'alpha0']);
		expect(allCorrect.feedback.items[0]!.explanation).toContain('Fixture explanation');
		expect(lastAttempt).toMatchObject({ part: 1, rawScore: 8, maxRawScore: 8 });
		expect(lastAttempt!.subskillCodes).toEqual(['RUE1.PRECIS']);
	});

	it('grading 0–8: 1 punto por acierto, sin parcial; normaliza A–D; intento con RUE1 y sin ReviewLog (servicio)', async () => {
		const bank = loadUoeBank(makeFixtureDir());
		const recorded: Array<{ part: number; rawScore: number; maxRawScore: number; timed: boolean; countsForEstimate: boolean }> = [];
		const service = createUoePracticeService({
			bank,
			now: () => new Date('2027-01-02T10:00:00Z'),
			learner: {
				listAttempts: async () => [],
				recordUoePracticeAttempt: async (_learnerId, input) => {
					recorded.push({ part: input.part, rawScore: input.rawScore, maxRawScore: input.maxRawScore, timed: input.timed, countsForEstimate: input.countsForEstimate });
					return { id: input.attemptId, duplicate: false };
				}
			}
		});
		const loaded = await service.load('learner-1', 1, 'untimed');
		expect(loaded).not.toBeNull();
		const wrong = await service.submit('learner-1', {
			attemptId: '22222222-2222-4222-8222-222222222222',
			taskId: loaded!.task.id,
			part: 1,
			mode: 'untimed',
			answers: answersFor(loaded!, false)
		});
		// Los distractores elegidos pueden coincidir en algún ítem; el máximo es 8
		// y no hay puntuación parcial (todos marks 0 o 1).
		expect(wrong.status).toBe('ok');
		if (wrong.status !== 'ok') return;
		expect(wrong.feedback.maxRawScore).toBe(8);
		expect(wrong.feedback.items.every((item) => item.marks === 0 || item.marks === 1)).toBe(true);
		expect(wrong.feedback.items.every((item) => item.maxMarks === 1)).toBe(true);
		expect(wrong.feedback.items.some((item) => !item.correct)).toBe(true);
		expect(recorded[0]).toMatchObject({ part: 1, maxRawScore: 8, timed: false, countsForEstimate: true });
		// Se acepta también el texto de la opción (normalización), no solo A–D.
		const correctText: Record<string, string> = {};
		for (const item of loaded!.task.items) {
			const index = (item.gap ?? 1) - 1;
			correctText[item.id] = ['alpha', 'beta', 'gamma', 'delta'][index % 4] + String(index);
		}
		const textAnswer = await service.submit('learner-1', {
			attemptId: '33333333-3333-4333-8333-333333333333',
			taskId: loaded!.task.id,
			part: 1,
			mode: 'timed',
			answers: correctText
		});
		expect(textAnswer.status).toBe('ok');
		if (textAnswer.status === 'ok') {
			expect(textAnswer.feedback.rawScore).toBe(8);
			expect(textAnswer.feedback.timed).toBe(true);
		}
	});
});
