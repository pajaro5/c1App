/**
 * H-107 · Soporte de contenido C-01: `routing-stage1.yaml` y `stage2-*.yaml`.
 *
 * Sin BD: se valida el banco y el validador (`content:validate`) con fixtures
 * copiados a un temporal. Nunca se imprimen ítems, opciones ni claves; los
 * datos se leen en runtime de `content/placement/`.
 *
 * Contrato de calificación que garantiza el validador (H-107):
 * - Part 1 y 5: opción múltiple, 4 opciones, `answer` = índice entero 0-based,
 *   sin `answer_text`; Part 5 referencia un pasaje de `passages`.
 * - Part 2, 3 y 4: abiertas con `answer_text` (lista de aceptadas no vacía), sin
 *   `options` ni `answer`; Part 4 con ≥2 aceptadas.
 * - Aceptadas únicas tras `normalizeAnswerForComparison` (NFKC, apóstrofos
 *   rectos, espacios colapsados, minúsculas): H-107 normaliza igual al comparar.
 * - 12 ítems que cubren UoE 1–4 y Reading 5; `routing_threshold` 1–12 (8 en el
 *   banco actual); `part4_instructions`; `stage` en etapa 2; ítems `validated`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { normalizeAnswerForComparison } from '../../../src/lib/server/modules/content/domain/answers';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface PracticeItem {
	id: string;
	part: number;
	subskill?: string;
	options?: string[];
	answer?: unknown;
	answer_text?: string[];
	passage?: string;
	status?: string;
	[key: string]: unknown;
}

interface PracticeDoc {
	routing_threshold?: unknown;
	stage?: unknown;
	part4_instructions?: unknown;
	passages?: Array<{ id?: unknown; title?: unknown; text?: unknown }>;
	items: PracticeItem[];
	[key: string]: unknown;
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal solo lo que valida content:validate. */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h107-');
	fs.mkdirSync(path.join(dir, 'subskills'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'guided-tasks'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'practice'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'placement'), { recursive: true });
	fs.copyFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), path.join(dir, 'exam-parts.yaml'));
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'subskills', 'subskills.yaml'),
		path.join(dir, 'subskills', 'subskills.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'guided-tasks', 'guided-tasks.yaml'),
		path.join(dir, 'guided-tasks', 'guided-tasks.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'practice', 'phave-practice.yaml'),
		path.join(dir, 'practice', 'phave-practice.yaml')
	);
	for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'placement'))) {
		if (!entry.endsWith('.yaml')) continue;
		fs.copyFileSync(
			path.join(CONTENT_DIR, 'placement', entry),
			path.join(dir, 'placement', entry)
		);
	}
	// H-401: el validador de listening comprueba que el audio C-02 existe.
	fs.cpSync(
		path.join(CONTENT_DIR, 'placement', 'audio'),
		path.join(dir, 'placement', 'audio'),
		{ recursive: true }
	);
	return dir;
}

function readPractice(dir: string, file: string): PracticeDoc {
	return YAML.parse(
		fs.readFileSync(path.join(dir, 'placement', file), 'utf8')
	) as PracticeDoc;
}

function writePractice(dir: string, file: string, doc: PracticeDoc): void {
	fs.writeFileSync(path.join(dir, 'placement', file), YAML.stringify(doc));
}

function validate(dir: string): ContentValidationError[] {
	return validateContentDir(dir).errors;
}

function hits(
	errors: ContentValidationError[],
	filePart: string,
	itemId?: string
): ContentValidationError[] {
	return errors.filter(
		(error) =>
			error.file.replace(/\\/g, '/').includes(filePart) &&
			(itemId === undefined || error.itemId === itemId)
	);
}

function itemOf(doc: PracticeDoc, predicate: (item: PracticeItem) => boolean): PracticeItem {
	const item = doc.items.find(predicate);
	if (!item) throw new Error('El fixture no encontró el ítem esperado');
	return item;
}

function openItems(doc: PracticeDoc): PracticeItem[] {
	return doc.items.filter((item) => item.part === 2 || item.part === 3 || item.part === 4);
}

function mcItems(doc: PracticeDoc): PracticeItem[] {
	return doc.items.filter((item) => item.part === 1 || item.part === 5);
}

/** Mutación sobre una copia temporal de `placement/<file>`. */
function mutate(file: string, change: (doc: PracticeDoc) => void): string {
	const dir = copyValidatedContent();
	const doc = readPractice(dir, file);
	change(doc);
	writePractice(dir, file, doc);
	return dir;
}

describe('H-107 · normalización de respuestas abiertas', () => {
	it('normaliza mayúsculas y espacios (Gherkin: mayúscula + doble espacio)', () => {
		expect(normalizeAnswerForComparison('  Quite   WELL  ')).toBe('quite well');
		expect(normalizeAnswerForComparison("I'D   KNOWN")).toBe("i'd known");
		expect(normalizeAnswerForComparison("i'd known")).toBe("i'd known");
	});

	it('unifica apóstrofos tipográficos, NFKC y no hace corrección parcial', () => {
		expect(normalizeAnswerForComparison('I\u2019d   known')).toBe(
			normalizeAnswerForComparison("i'd known")
		);
		expect(normalizeAnswerForComparison("I\u2018d known")).toBe("i'd known");
		expect(normalizeAnswerForComparison('  ﬁnish\tit\nnow ')).toBe('finish it now');
		expect(normalizeAnswerForComparison('quite well')).not.toBe(
			normalizeAnswerForComparison('quite')
		);
	});
});

describe('H-107 · banco C-01/C-02 actual', () => {
	it('routing-stage1: 12 ítems, UoE 1–4 + Reading 5, threshold 8 y respuestas calificables', () => {
		expect(validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) }).errors).toEqual(
			[]
		);
		const doc = readPractice(CONTENT_DIR, 'routing-stage1.yaml');
		expect(doc.items).toHaveLength(12);
		expect([...new Set(doc.items.map((item) => item.part))].sort()).toEqual([1, 2, 3, 4, 5]);
		expect(doc.routing_threshold).toBe(8);
		expect(typeof doc.part4_instructions).toBe('string');
		expect(String(doc.part4_instructions).trim().length).toBeGreaterThan(0);

		const passages = doc.passages ?? [];
		expect(Array.isArray(passages)).toBe(true);
		const passageIds = new Set(passages.map((passage) => String(passage.id)));
		expect(passageIds.size).toBeGreaterThan(0);

		for (const item of doc.items) {
			expect(item.status).toBe('validated');
			// El ExamTarget del ítem: subskill de la misma parte (RUE{part}).
			expect(item.subskill?.startsWith(`RUE${item.part}.`)).toBe(true);
		}

		for (const item of mcItems(doc)) {
			expect(item.options, `${item.id} debe tener 4 opciones`).toHaveLength(4);
			expect(Number.isInteger(item.answer)).toBe(true);
			expect(item.answer as number).toBeGreaterThanOrEqual(0);
			expect(item.answer as number).toBeLessThan(4);
			expect(item.answer_text).toBeUndefined();
			if (item.part === 5) {
				expect(typeof item.passage).toBe('string');
				expect(passageIds.has(String(item.passage))).toBe(true);
			}
		}

		const open = openItems(doc);
		expect(open.length).toBeGreaterThan(0);
		for (const item of open) {
			expect(Array.isArray(item.answer_text)).toBe(true);
			expect((item.answer_text ?? []).length).toBeGreaterThan(0);
			expect(item.options).toBeUndefined();
			expect(item.answer).toBeUndefined();
			const normalized = (item.answer_text ?? []).map(normalizeAnswerForComparison);
			expect(new Set(normalized).size).toBe(normalized.length);
			// Cada aceptada sobrevive a mayúsculas + doble espacio.
			for (const accepted of item.answer_text ?? []) {
				expect(
					normalizeAnswerForComparison(accepted.toUpperCase().replace(/ /g, '  '))
				).toBe(normalizeAnswerForComparison(accepted));
				expect(normalizeAnswerForComparison(accepted).length).toBeGreaterThan(0);
			}
		}

		// Gherkin H-107: Part 4 con varias aceptadas (p. ej. forma expandida y
		// contraída). Se comprueba sin copiar las claves al test.
		const part4 = open.filter((item) => item.part === 4);
		expect(part4.length).toBeGreaterThan(0);
		for (const item of part4) {
			expect((item.answer_text ?? []).length).toBeGreaterThanOrEqual(2);
		}
		expect(
			part4.some((item) => (item.answer_text ?? []).some((accepted) => accepted.includes("'")))
		).toBe(true);
	});

	it('H-108: las marcas de C-03 sobre la etapa 1 dan Reading 9 y UoE 8 posibles', () => {
		const examParts = YAML.parse(
			fs.readFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), 'utf8')
		) as {
			sections: { reading_and_use_of_english: { parts: Array<{ part: number; marks_per_item?: number }> } };
		};
		const marksByPart = new Map<number, number>();
		for (const part of examParts.sections.reading_and_use_of_english.parts) {
			expect(Number.isInteger(part.marks_per_item)).toBe(true);
			marksByPart.set(part.part, part.marks_per_item ?? 0);
		}
		const doc = readPractice(CONTENT_DIR, 'routing-stage1.yaml');
		const possible = (targetParts: readonly number[]) =>
			doc.items
				.filter((item) => targetParts.includes(item.part))
				.reduce((total, item) => total + (marksByPart.get(item.part) ?? 0), 0);
		// Reading: P1 (×1) + P5 (×2); Use of English: P2 (×1) + P3 (×1) + P4 (×2).
		expect(possible([1, 5])).toBe(9);
		expect(possible([2, 3, 4])).toBe(8);
	});

	it('exam-parts: marks_per_item es obligatorio en las partes de Reading/UoE', () => {
		const dir = copyValidatedContent();
		const examParts = YAML.parse(
			fs.readFileSync(path.join(dir, 'exam-parts.yaml'), 'utf8')
		) as {
			sections: { reading_and_use_of_english: { parts: Array<{ part: number; marks_per_item?: number }> } };
		};
		const part5 = examParts.sections.reading_and_use_of_english.parts.find(
			(part) => part.part === 5
		);
		if (!part5) throw new Error('exam-parts.yaml debe tener la parte 5');
		delete part5.marks_per_item;
		fs.writeFileSync(path.join(dir, 'exam-parts.yaml'), YAML.stringify(examParts));
		expect(hits(validate(dir), 'exam-parts.yaml').map((error) => error.message)).toContain(
			'sections.reading_and_use_of_english.parts[4].marks_per_item: is required for reading_and_use_of_english parts'
		);
	});

	it('stage2-easy y stage2-hard: stage y partes coherentes, 12–16 ítems calificables', () => {
		for (const [file, stage] of [
			['stage2-easy.yaml', 'easy'],
			['stage2-hard.yaml', 'hard']
		] as const) {
			const doc = readPractice(CONTENT_DIR, file);
			expect(doc.stage).toBe(stage);
			expect(doc.items.length).toBeGreaterThanOrEqual(12);
			expect(doc.items.length).toBeLessThanOrEqual(16);
			expect([...new Set(doc.items.map((item) => item.part))].sort()).toEqual([1, 2, 3, 4, 5]);
			expect(doc.items.every((item) => item.status === 'validated')).toBe(true);

			for (const item of mcItems(doc)) {
				expect(item.options).toHaveLength(4);
				expect(Number.isInteger(item.answer)).toBe(true);
				expect(item.answer_text).toBeUndefined();
			}
			for (const item of openItems(doc)) {
				expect((item.answer_text ?? []).length).toBeGreaterThan(0);
				expect(item.options).toBeUndefined();
				expect(item.answer).toBeUndefined();
			}
			for (const item of doc.items.filter((candidate) => candidate.part === 4)) {
				expect((item.answer_text ?? []).length).toBeGreaterThanOrEqual(2);
			}
			for (const item of doc.items.filter((candidate) => candidate.part === 5)) {
				expect(typeof item.passage).toBe('string');
				expect((doc.passages ?? []).map((passage) => passage.id)).toContain(item.passage);
			}
		}
	});
});

describe('H-107 · reglas de calificación en content:validate (fixtures)', () => {
	it('opción múltiple: answer fuera de rango, answer_text indebido, 3 opciones y answer no numérico', () => {
		const outOfRange = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 1);
			item.answer = 4;
		});
		const outHits = hits(validate(outOfRange), 'routing-stage1.yaml', 'R1-01');
		expect(outHits.map((error) => error.message)).toContain(
			'answer: must be an integer index between 0 and 3'
		);

		const both = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 1);
			item.answer_text = ['something'];
		});
		const bothItem = itemOf(readPractice(both, 'routing-stage1.yaml'), (candidate) => candidate.part === 1);
		expect(
			hits(validate(both), 'routing-stage1.yaml', bothItem.id).map((error) => error.message)
		).toContain(
			'answer_text: must not be present for multiple-choice items (use options + answer)'
		);

		const threeOptions = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 5);
			item.options = (item.options ?? []).slice(0, 3);
			item.answer = 0;
		});
		const threeId = itemOf(readPractice(threeOptions, 'routing-stage1.yaml'), (candidate) => candidate.part === 5).id;
		expect(
			hits(validate(threeOptions), 'routing-stage1.yaml', threeId).map((error) => error.message)
		).toContain('options: Part 1 and Part 5 items have exactly 4 options (A–D)');

		const letterAnswer = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 1);
			item.answer = 'A';
		});
		const letterId = itemOf(readPractice(letterAnswer, 'routing-stage1.yaml'), (candidate) => candidate.part === 1).id;
		const letterHits = hits(validate(letterAnswer), 'routing-stage1.yaml', letterId);
		expect(letterHits.length).toBeGreaterThan(0);
		expect(letterHits.every((error) => error.message.startsWith('answer:'))).toBe(true);
	});

	it('abiertas: sin options/answer, aceptadas únicas tras normalizar y Part 4 con ≥2', () => {
		const withOptions = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 4);
			item.options = ['a', 'b', 'c', 'd'];
			item.answer = 0;
		});
		const optionsItem = itemOf(readPractice(withOptions, 'routing-stage1.yaml'), (candidate) => candidate.part === 4);
		const optionMessages = hits(validate(withOptions), 'routing-stage1.yaml', optionsItem.id).map(
			(error) => error.message
		);
		expect(optionMessages).toContain(
			'options: must not be present for open items (use answer_text)'
		);
		expect(optionMessages).toContain('answer: must not be present for open items (use answer_text)');

		const duplicateAccepted = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 2);
			const accepted = item.answer_text ?? [];
			accepted.push(accepted[0]!.toUpperCase());
			item.answer_text = accepted;
		});
		const duplicateId = itemOf(readPractice(duplicateAccepted, 'routing-stage1.yaml'), (candidate) => candidate.part === 2).id;
		expect(
			hits(validate(duplicateAccepted), 'routing-stage1.yaml', duplicateId).map(
				(error) => error.message
			)
		).toContain(
			'answer_text: accepted answers are ambiguous after normalization (two variants are equivalent)'
		);

		const singleVariant = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 4);
			item.answer_text = [(item.answer_text ?? ['x'])[0]!];
		});
		const singleId = itemOf(readPractice(singleVariant, 'routing-stage1.yaml'), (candidate) => candidate.part === 4).id;
		expect(
			hits(validate(singleVariant), 'routing-stage1.yaml', singleId).map((error) => error.message)
		).toContain('answer_text: Part 4 items need at least 2 accepted answers (list of variants)');

		const noAccepted = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 3);
			delete item.answer_text;
		});
		const noAcceptedId = itemOf(readPractice(noAccepted, 'routing-stage1.yaml'), (candidate) => candidate.part === 3).id;
		expect(
			hits(validate(noAccepted), 'routing-stage1.yaml', noAcceptedId).map((error) => error.message)
		).toContain('answer_text: is required for open items (non-empty list of accepted answers)');
	});

	it('pasajes, umbral, instrucciones de Part 4, stage, status y cobertura de partes', () => {
		const noPassage = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 5);
			delete item.passage;
		});
		const noPassageId = itemOf(readPractice(noPassage, 'routing-stage1.yaml'), (candidate) => candidate.part === 5).id;
		expect(
			hits(validate(noPassage), 'routing-stage1.yaml', noPassageId).map((error) => error.message)
		).toContain('passage: Part 5 items must reference a passage declared in passages');

		const badPassage = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 5);
			item.passage = 'NOPE';
		});
		const badPassageId = itemOf(readPractice(badPassage, 'routing-stage1.yaml'), (candidate) => candidate.part === 5).id;
		expect(
			hits(validate(badPassage), 'routing-stage1.yaml', badPassageId).map((error) => error.message)
		).toContain('passage: "NOPE" does not reference a declared passage');

		const badThreshold = mutate('routing-stage1.yaml', (doc) => {
			doc.routing_threshold = 13;
		});
		expect(hits(validate(badThreshold), 'routing-stage1.yaml').map((error) => error.message)).toContain(
			'routing_threshold: must be an integer between 1 and 12'
		);

		const noInstructions = mutate('routing-stage1.yaml', (doc) => {
			delete doc.part4_instructions;
		});
		expect(
			hits(validate(noInstructions), 'routing-stage1.yaml').map((error) => error.message)
		).toContain('part4_instructions: must be a non-empty string');

		const draftItem = mutate('routing-stage1.yaml', (doc) => {
			itemOf(doc, (candidate) => candidate.part === 1).status = 'draft';
		});
		expect(
			hits(validate(draftItem), 'routing-stage1.yaml', 'R1-01').map((error) => error.message)
		).toContain('status: must be "validated" for placement items (found "draft")');

		const noPart4 = mutate('routing-stage1.yaml', (doc) => {
			doc.items = doc.items.filter((item) => item.part !== 4);
		});
		expect(hits(validate(noPart4), 'routing-stage1.yaml').map((error) => error.message)).toContain(
			'items: expected at least one item of part 4 (UoE 1–4 / Reading 5)'
		);

		const wrongStage = mutate('stage2-easy.yaml', (doc) => {
			doc.stage = 'hard';
		});
		expect(hits(validate(wrongStage), 'stage2-easy.yaml').map((error) => error.message)).toContain(
			'stage: must be "easy"'
		);

		const badPart = mutate('routing-stage1.yaml', (doc) => {
			itemOf(doc, (candidate) => candidate.part === 1).part = 6;
		});
		const badPartHits = hits(validate(badPart), 'routing-stage1.yaml', 'R1-01');
		expect(badPartHits.some((error) => error.message.startsWith('part:'))).toBe(true);

		const duplicateOptions = mutate('routing-stage1.yaml', (doc) => {
			const item = itemOf(doc, (candidate) => candidate.part === 1);
			const options = item.options ?? [];
			options[1] = options[0]!;
			item.options = options;
			item.answer = 0;
		});
		expect(
			hits(validate(duplicateOptions), 'routing-stage1.yaml', 'R1-01').map(
				(error) => error.message
			)
		).toContain('options: option texts must be unique');
	});
});
