/**
 * H-103 Â· `content:validate` (validaciÃ³n con Zod de C-01/C-02/C-03 y, desde
 * H-305, C-07: 27 archivos; con H-410: 81 archivos).
 *
 * Gherkin:
 * - Ã­tem sin subskill â†’ falla y nombra archivo e id;
 * - Ã­tem de RUE3 con RUE1.COLLOC â†’ falla con
 *   `subskill RUE1.COLLOC does not belong to RUE3`.
 *
 * Los fixtures se hacen copiando a un temporal los YAML validados y mutando la
 * copia; nunca se imprimen Ã­tems, opciones ni claves. Se prueba la funciÃ³n
 * (`validateContentDir`) y el formato de error; el CLI real lo cubre QA.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	formatContentValidationError,
	validateContentDir,
	type ContentValidationResult
} from '../../../src/lib/server/modules/content/infrastructure/validate';

// Sin helpers de BD: content:validate no necesita base de datos.
const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal solo lo que valida content:validate. */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-validate-');
	fs.mkdirSync(path.join(dir, 'subskills'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'guided-tasks'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'practice'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'placement'), { recursive: true });
	// H-305: C-07 (marcos, estructuras y patrones).
	fs.mkdirSync(path.join(dir, 'functions'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'grammar'), { recursive: true });
	fs.copyFileSync(path.join(CONTENT_DIR, 'functions', 'frames.yaml'), path.join(dir, 'functions', 'frames.yaml'));
	fs.copyFileSync(path.join(CONTENT_DIR, 'grammar', 'structures.yaml'), path.join(dir, 'grammar', 'structures.yaml'));
	fs.copyFileSync(path.join(CONTENT_DIR, 'grammar', 'patterns.yaml'), path.join(dir, 'grammar', 'patterns.yaml'));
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

function readYaml(dir: string, relative: string): Record<string, unknown> {
	return YAML.parse(fs.readFileSync(path.join(dir, relative), 'utf8')) as Record<string, unknown>;
}

function writeYaml(dir: string, relative: string, data: unknown): void {
	fs.writeFileSync(path.join(dir, relative), YAML.stringify(data));
}

function errorsFor(result: ContentValidationResult, filePart: string, itemId?: string) {
	return result.errors.filter(
		(error) =>
			error.file.replace(/\\/g, '/').includes(filePart) &&
			(itemId === undefined || error.itemId === itemId)
	);
}

describe('H-103 Â· content:validate', () => {
	it('el content/ actual valida sin errores (C-01, C-02 placement, C-03 y tareas guiadas)', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(101); // 94 main + LP3 (43) + speaking (44) + reading P8 (45) + error-review (48) + part1 (59) + H-810 prompts (47)
		expect(result.filesChecked.every((file) => file.startsWith('content/'))).toBe(true);
		expect(result.filesChecked).toContain('content/exam-parts.yaml');
		expect(result.filesChecked).toContain('content/subskills/subskills.yaml');
		expect(result.filesChecked).toContain('content/guided-tasks/guided-tasks.yaml');
		expect(result.filesChecked).toContain('content/practice/phave-practice.yaml');
		expect(result.filesChecked).toContain('content/notifications/n-l1-reminder.yaml');
		expect(result.filesChecked).toContain('content/notifications/weekly-review.yaml');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.es.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.es.md');
		expect(result.filesChecked).toContain('content/functions/frames.yaml');
		expect(result.filesChecked).toContain('content/grammar/structures.yaml');
		expect(result.filesChecked).toContain('content/grammar/patterns.yaml');
		for (const band of [1, 2, 3, 4, 5, 6]) {
			expect(result.filesChecked).toContain(`content/phave/encounters/band-${band}.yaml`);
		}
		for (const name of [
			'self-assessment.yaml',
			'vocab-yes-no.yaml',
			'phave-recognition.yaml',
			'routing-stage1.yaml',
			'stage2-easy.yaml',
			'stage2-hard.yaml',
			'listening.yaml',
			'production-prompts.yaml'
		]) {
			expect(result.filesChecked).toContain(`content/placement/${name}`);
		}
	});

	it('Ã­tem sin subskill: falla nombrando archivo e id', () => {
		const dir = copyValidatedContent();
		const doc = readYaml(dir, 'placement/routing-stage1.yaml');
		const items = doc.items as Array<Record<string, unknown>>;
		const target = items[0];
		if (!target) throw new Error('routing-stage1.yaml debe tener Ã­tems');
		const id = String(target.id);
		delete target.subskill;
		writeYaml(dir, 'placement/routing-stage1.yaml', doc);

		const result = validateContentDir(dir);
		const hits = errorsFor(result, 'placement/routing-stage1.yaml', id);
		expect(hits).toHaveLength(1);
		expect(hits[0]?.message).toBe('subskill is required');
		expect(formatContentValidationError(hits[0]!)).toBe(
			`${hits[0]?.file} Â· ${id} Â· subskill is required`
		);
	});

	it('subskill de otra parte: mensaje exacto `subskill RUE1.COLLOC does not belong to RUE3`', () => {
		const dir = copyValidatedContent();
		const doc = readYaml(dir, 'placement/routing-stage1.yaml');
		const items = doc.items as Array<Record<string, unknown>>;
		const target = items.find((item) => item.part === 3);
		if (!target) throw new Error('routing-stage1.yaml debe tener un Ã­tem de la parte 3');
		const id = String(target.id);
		target.subskill = 'RUE1.COLLOC';
		writeYaml(dir, 'placement/routing-stage1.yaml', doc);

		const result = validateContentDir(dir);
		const hits = errorsFor(result, 'placement/routing-stage1.yaml', id);
		expect(hits).toHaveLength(1);
		expect(hits[0]?.message).toBe('subskill RUE1.COLLOC does not belong to RUE3');
		expect(formatContentValidationError(hits[0]!)).toContain(
			`Â· ${id} Â· subskill RUE1.COLLOC does not belong to RUE3`
		);
	});

	it('subskill inexistente y subskill no validated se rechazan con archivo e id', () => {
		// Inexistente
		const dir = copyValidatedContent();
		const doc = readYaml(dir, 'placement/stage2-easy.yaml');
		const items = doc.items as Array<Record<string, unknown>>;
		const target = items.find((item) => item.part === 1);
		if (!target) throw new Error('stage2-easy.yaml debe tener un Ã­tem de la parte 1');
		const id = String(target.id);
		target.subskill = 'RUE1.NOPE';
		writeYaml(dir, 'placement/stage2-easy.yaml', doc);
		const missing = validateContentDir(dir);
		const missingHit = errorsFor(missing, 'placement/stage2-easy.yaml', id);
		expect(missingHit).toHaveLength(1);
		expect(missingHit[0]?.message).toBe('subskill RUE1.NOPE does not exist');

		// No validated (RN-66): la subskill pasa a draft en la taxonomÃ­a.
		const dir2 = copyValidatedContent();
		const routing = readYaml(dir2, 'placement/routing-stage1.yaml');
		const routingItems = routing.items as Array<Record<string, unknown>>;
		const first = routingItems[0];
		if (!first) throw new Error('routing-stage1.yaml debe tener Ã­tems');
		const usedCode = String(first.subskill);
		const subskillsDoc = readYaml(dir2, 'subskills/subskills.yaml');
		const subskills = subskillsDoc.subskills as Array<Record<string, unknown>>;
		const subskill = subskills.find((entry) => entry.code === usedCode);
		if (!subskill) throw new Error('La subskill usada debe existir en la taxonomÃ­a');
		subskill.status = 'draft';
		writeYaml(dir2, 'subskills/subskills.yaml', subskillsDoc);
		const draft = validateContentDir(dir2);
		const draftHit = errorsFor(draft, 'placement/routing-stage1.yaml', String(first.id));
		expect(draftHit).toHaveLength(1);
		expect(draftHit[0]?.message).toBe(`subskill ${usedCode} is not validated (status: draft)`);
	});

	it('taxonomÃ­a C-03: cÃ³digo duplicado y parte inexistente fallan con archivo e id', () => {
		const dir = copyValidatedContent();
		const subskillsDoc = readYaml(dir, 'subskills/subskills.yaml');
		const subskills = subskillsDoc.subskills as Array<Record<string, unknown>>;
		const first = subskills[0];
		const second = subskills[1];
		if (!first || !second) throw new Error('subskills.yaml debe tener subskills');
		second.code = String(first.code);
		writeYaml(dir, 'subskills/subskills.yaml', subskillsDoc);

		const dup = validateContentDir(dir);
		const dupErrors = errorsFor(dup, 'subskills/subskills.yaml', String(first.code));
		expect(dupErrors.some((error) => error.message === 'code: duplicate subskill code')).toBe(true);

		const dir2 = copyValidatedContent();
		const doc2 = readYaml(dir2, 'subskills/subskills.yaml');
		const list2 = doc2.subskills as Array<Record<string, unknown>>;
		list2.push({
			code: 'RUE9.X',
			paper: 'reading_use_of_english',
			part: 1,
			score_section: 'reading',
			task_type: 'Multiple-choice cloze',
			name: 'Unknown part',
			source: 'expert',
			status: 'draft'
		});
		writeYaml(dir2, 'subskills/subskills.yaml', doc2);
		const unknown = validateContentDir(dir2);
		const hits = errorsFor(unknown, 'subskills/subskills.yaml', 'RUE9.X');
		expect(hits).toHaveLength(1);
		expect(hits[0]?.message).toBe(
			'code: part code "RUE9" does not exist in content/exam-parts.yaml'
		);
	});

	it('phave-recognition: la subskill del archivo se comprueba por Ã­tem', () => {
		// Quitar el subskill del archivo deja a cada Ã­tem sin subskill.
		const dir = copyValidatedContent();
		const doc = readYaml(dir, 'placement/phave-recognition.yaml');
		const items = doc.items as Array<Record<string, unknown>>;
		const ids = items.map((item) => String(item.id));
		delete doc.subskill;
		writeYaml(dir, 'placement/phave-recognition.yaml', doc);

		const result = validateContentDir(dir);
		const hits = result.errors.filter(
			(error) =>
				error.file.includes('placement/phave-recognition.yaml') &&
				error.message === 'subskill is required'
		);
		expect(hits.map((error) => error.itemId).sort()).toEqual([...ids].sort());

		// exam_target (UoE Part 3) que no casa con la subskill de archivo (RUE1).
		const dir2 = copyValidatedContent();
		const doc2 = readYaml(dir2, 'placement/phave-recognition.yaml');
		doc2.exam_target = 'UoE Part 3';
		writeYaml(dir2, 'placement/phave-recognition.yaml', doc2);
		const mismatch = validateContentDir(dir2);
		const mismatchHit = mismatch.errors.find(
			(error) => error.file.includes('placement/phave-recognition.yaml') && error.itemId === ids[0]
		);
		expect(mismatchHit?.message).toMatch(/^subskill RUE1\.\w+ does not belong to RUE3$/);
	});

	it('exam-parts: una parte que falta en la secciÃ³n se reporta', () => {
		const dir = copyValidatedContent();
		const doc = readYaml(dir, 'exam-parts.yaml');
		const sections = doc.sections as Record<string, { parts: Array<{ part: number }> }>;
		const rue = sections.reading_and_use_of_english;
		if (!rue) throw new Error('exam-parts.yaml debe tener reading_and_use_of_english');
		rue.parts = rue.parts.filter((part) => part.part !== 8);
		writeYaml(dir, 'exam-parts.yaml', doc);

		const result = validateContentDir(dir);
		expect(
			result.errors.some(
				(error) =>
					error.file.includes('exam-parts.yaml') &&
					error.message === 'sections.reading_and_use_of_english: missing part 8'
			)
		).toBe(true);
	});

	it('C-01: pseudopalabras incompletas y descriptores de autoevaluaciÃ³n incompletos fallan', () => {
		const dir = copyValidatedContent();
		const vocab = readYaml(dir, 'placement/vocab-yes-no.yaml');
		const pseudowords = vocab.pseudowords as string[];
		pseudowords.pop();
		writeYaml(dir, 'placement/vocab-yes-no.yaml', vocab);

		const doc = readYaml(dir, 'placement/self-assessment.yaml');
		const descriptors = doc.descriptors as unknown[];
		descriptors.pop();
		writeYaml(dir, 'placement/self-assessment.yaml', doc);

		const result = validateContentDir(dir);
		expect(
			result.errors.some(
				(error) =>
					error.file.includes('placement/vocab-yes-no.yaml') &&
					error.message === 'pseudowords: expected 20 pseudowords, found 19'
			)
		).toBe(true);
		expect(
			result.errors.some(
				(error) =>
					error.file.includes('placement/self-assessment.yaml') &&
					error.message === 'descriptors: expected 10 descriptors, found 9'
			)
		).toBe(true);
	});

	it('no valida bank/ ni otros bancos fuera de R1; un placement desconocido sÃ­ avisa', () => {
		const dir = copyValidatedContent();
		fs.mkdirSync(path.join(dir, 'bank', 'uoe'), { recursive: true });
		// YAML roto en bank/: no estÃ¡ en el alcance de content:validate.
		fs.writeFileSync(path.join(dir, 'bank', 'uoe', 'broken.yaml'), ':\n  - [');
		expect(validateContentDir(dir).errors).toEqual([]);

		fs.writeFileSync(path.join(dir, 'placement', 'nuevo.yaml'), 'version: 1\n');
		const result = validateContentDir(dir);
		const unknown = result.errors.filter((error) => error.file.includes('placement/nuevo.yaml'));
		expect(unknown).toHaveLength(1);
		expect(unknown[0]?.itemId).toBeNull();
		expect(unknown[0]?.message).toMatch(/no validation schema/);
	});
});

