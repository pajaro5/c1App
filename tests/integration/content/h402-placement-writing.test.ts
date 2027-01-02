/**
 * H-402 Â· Writing reducido (placement): PW-1 y estructuras C1 usadas/evitadas.
 *
 * Sin BD: lee `content/` en runtime y valida fixtures copiados a un temporal.
 * **No imprime Ã­tems, opciones, notas, claves ni ejemplos de estructuras**; solo
 * estructura, conteos, cÃ³digos C-07 (no son Ã­tems del banco) y mensajes por campo.
 *
 * Contrato docs/h402-placement-writing (`placement.md` Â§7):
 * - PW-1: essay, 150â€“180 palabras, 25 min, consigna + notas; sin claves/feedback.
 * - Estructuras: universo = 13 C-07 con regex `detect`; 6 fuera (3 cohesiÃ³n
 *   `check:'llm'`/null + 3 C1 null); `used` = detectadas; `avoided` = de las 13
 *   con `exam_target.part`/`also_in` W1 (11) no detectadas; orden `seed_order`;
 *   salida `{code,name,group,seedOrder}`; sin LLM ni cambio de H-411.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	validateContentDir,
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import { loadC07Content } from '../../../src/lib/server/modules/content/infrastructure/c07-content';
import { createC1StructureSource } from '../../../src/lib/server/modules/content/infrastructure/c1-structure-content';
import {
	detectC1Structures,
	type C1StructureDefinition,
	type C1StructuresResult
} from '../../../src/lib/server/modules/content/domain/c1-structures';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const FORBIDDEN_PROMPT_MARKER = 'H402-SECRET-VALUE';

interface WritingPromptDoc {
	id?: string;
	part?: number;
	genre?: string;
	subskills?: string[];
	words?: { min?: number; max?: number };
	time_minutes?: number;
	instructions?: string;
	notes?: { title?: string; methods?: string[]; opinions?: string[] };
	[key: string]: unknown;
}
interface ProductionPromptsDoc {
	writing: WritingPromptDoc;
	speaking: {
		long_turn?: Record<string, unknown>;
		discussion?: Record<string, unknown>;
		criteria?: unknown;
		[key: string]: unknown;
	};
	[key: string]: unknown;
}
interface RawPattern {
	id: string;
	detect: string;
	example: string;
	not_example?: string;
}

function tempContentCopy(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h402-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function readProduction(dir: string): ProductionPromptsDoc {
	return YAML.parse(
		fs.readFileSync(path.join(dir, 'placement', 'production-prompts.yaml'), 'utf8')
	) as ProductionPromptsDoc;
}

function writeProduction(dir: string, doc: ProductionPromptsDoc): void {
	fs.writeFileSync(
		path.join(dir, 'placement', 'production-prompts.yaml'),
		YAML.stringify(doc),
		'utf8'
	);
}

function errorsFor(
	result: { errors: ContentValidationError[] },
	file: string,
	fragment: string
): ContentValidationError[] {
	return result.errors.filter(
		(error) => error.file.replace(/\\/g, '/').includes(file) && error.message.includes(fragment)
	);
}

function keysOf(match: unknown): string[] {
	return Object.keys(match as Record<string, unknown>).sort();
}

async function definitions(): Promise<C1StructureDefinition[]> {
	return createC1StructureSource({ contentDir: CONTENT_DIR }).list();
}

describe('H-402 Â· PW-1 (C-02) y sin claves/feedback', () => {
	it('content:validate real = 80; PW-1 essay 150â€“180 / 25 min / notas; sin answer/feedback', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);

		const doc = readProduction(CONTENT_DIR);
		expect(doc.writing).toMatchObject({
			id: 'PW-1',
			part: 1,
			genre: 'essay',
			words: { min: 150, max: 180 },
			time_minutes: 25
		});
		expect(doc.writing.subskills).toEqual(
			expect.arrayContaining(['W1.CONTENT', 'W1.CA', 'W1.ORG', 'W1.LANG'])
		);
		expect(typeof doc.writing.instructions === 'string' && doc.writing.instructions.trim()).toBeTruthy();
		expect(typeof doc.writing.notes?.title).toBe('string');
		expect(Array.isArray(doc.writing.notes?.methods)).toBe(true);
		expect(Array.isArray(doc.writing.notes?.opinions)).toBe(true);
		expect((doc.writing.notes?.methods ?? []).length).toBeGreaterThan(0);
		expect((doc.writing.notes?.opinions ?? []).length).toBeGreaterThan(0);

		// El prompt de Writing/Speaking no lleva claves ni feedback; las notas son
		// la consigna (no respuestas). No se copian valores al test.
		const forbidden = [
			'answer',
			'answers',
			'answer_text',
			'feedback',
			'key',
			'keys',
			'score',
			'scores',
			'rubric',
			'correction'
		];
		for (const field of forbidden) {
			expect(doc.writing, `writing.${field}`).not.toHaveProperty(field);
			expect(doc.speaking, `speaking.${field}`).not.toHaveProperty(field);
			expect(doc.speaking.long_turn ?? {}, `speaking.long_turn.${field}`).not.toHaveProperty(field);
			expect(doc.speaking.discussion ?? {}, `speaking.discussion.${field}`).not.toHaveProperty(field);
		}
	});
});

describe('H-402 Â· Negativos de validaciÃ³n PW-1 (fixtures temporales, sin volcar valores)', () => {
	it('words/time/genre/notes/id y answer/feedback en writing/speaking fallan por campo y sin filtrar valores', () => {
		const cases: Array<{
			label: string;
			fragment: string;
			mutate: (doc: ProductionPromptsDoc) => void;
		}> = [
			{
				label: 'words.min',
				fragment: 'words: must be { min: 150, max: 180 }',
				mutate: (doc) => {
					doc.writing.words = { min: 100, max: 180 };
				}
			},
			{
				label: 'words.max',
				fragment: 'words: must be { min: 150, max: 180 }',
				mutate: (doc) => {
					doc.writing.words = { min: 150, max: 250 };
				}
			},
			{
				label: 'time_minutes',
				fragment: 'time_minutes: must be 25',
				mutate: (doc) => {
					doc.writing.time_minutes = 20;
				}
			},
			{
				label: 'genre',
				fragment: 'genre: must be "essay"',
				mutate: (doc) => {
					doc.writing.genre = 'email_letter';
				}
			},
			{
				label: 'id',
				fragment: 'id: must be "PW-1"',
				mutate: (doc) => {
					doc.writing.id = 'PW-2';
				}
			},
			{
				label: 'notes',
				fragment: 'notes: must include title, methods[] and opinions[]',
				mutate: (doc) => {
					delete doc.writing.notes;
				}
			},
			{
				label: 'writing.answer',
				fragment: 'writing.answer: not allowed',
				mutate: (doc) => {
					doc.writing.answer = FORBIDDEN_PROMPT_MARKER;
				}
			},
			{
				label: 'writing.feedback',
				fragment: 'writing.feedback: not allowed',
				mutate: (doc) => {
					doc.writing.feedback = FORBIDDEN_PROMPT_MARKER;
				}
			},
			{
				label: 'speaking.long_turn.answer_text',
				fragment: 'speaking.long_turn.answer_text: not allowed',
				mutate: (doc) => {
					doc.speaking.long_turn = { ...(doc.speaking.long_turn ?? {}), answer_text: [FORBIDDEN_PROMPT_MARKER] };
				}
			},
			{
				label: 'speaking.rubric',
				fragment: 'speaking.rubric: not allowed',
				mutate: (doc) => {
					doc.speaking.rubric = FORBIDDEN_PROMPT_MARKER;
				}
			}
		];
		for (const testCase of cases) {
			const dir = tempContentCopy();
			const doc = readProduction(dir);
			testCase.mutate(doc);
			writeProduction(dir, doc);
			const result = validateContentDir(dir, { displayRoot: dir });
			expect(
				errorsFor(result, 'placement/production-prompts.yaml', testCase.fragment).length,
				testCase.label
			).toBeGreaterThan(0);
			const messages = result.errors.map((error) => error.message).join('\n');
			expect(messages, `${testCase.label}: no filtra el valor`).not.toContain(FORBIDDEN_PROMPT_MARKER);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe('H-402 Â· Estructuras C1: fuente C-07 y detecciÃ³n determinista', () => {
	it('C-07: 19 estructuras; 13 con regex (g1 4, g2 3, g3 4, g4 2); 6 fuera; W1 = 11', async () => {
		const c07 = loadC07Content({ contentDir: CONTENT_DIR });
		expect(c07.errors).toEqual([]);
		const all = c07.parsed.structures;
		expect(all).toHaveLength(19);
		const withRegex = all.filter((structure) => structure.detect !== null);
		expect(withRegex).toHaveLength(13);
		const byGroup = new Map<number, number>();
		for (const structure of withRegex) {
			byGroup.set(structure.group, (byGroup.get(structure.group) ?? 0) + 1);
		}
		expect([...byGroup.entries()].sort((a, b) => a[0] - b[0])).toEqual([
			[1, 4],
			[2, 3],
			[3, 4],
			[4, 2]
		]);
		const excluded = all.filter((structure) => structure.detect === null);
		expect(excluded).toHaveLength(6);
		expect(excluded.filter((structure) => structure.checkMode === 'llm')).toHaveLength(3);
		expect(excluded.filter((structure) => structure.layer === 'cohesion')).toHaveLength(3);

		const defs = await definitions();
		expect(defs).toHaveLength(13);
		expect(defs.map((def) => def.seedOrder)).toEqual([...defs.map((def) => def.seedOrder)].sort((a, b) => a - b));
		const w1 = defs.filter(
			(def) => def.examTarget.part === 'W1' || def.alsoIn.includes('W1')
		);
		expect(w1).toHaveLength(11);
		// Los 13 con regex tienen patrÃ³n C-07, detect y exclude resueltos; los 6 sin
		// regex nunca aparecen en las definiciones.
		const defCodes = new Set(defs.map((def) => def.code));
		for (const structure of excluded) expect(defCodes.has(structure.code)).toBe(false);
		expect(new Set(defs.map((def) => def.code)).size).toBe(13);
	});

	it('texto vacÃ­o: used=[]; avoided = las 11 W1 en orden de siembra; sin campos extra ni 6 fuera', async () => {
		const defs = await definitions();
		const result = detectC1Structures('', defs);
		expect(result.used).toEqual([]);
		expect(result.avoided).toHaveLength(11);
		const w1Seeds = defs
			.filter((def) => def.examTarget.part === 'W1' || def.alsoIn.includes('W1'))
			.sort((a, b) => a.seedOrder - b.seedOrder)
			.map((def) => def.seedOrder);
		expect(result.avoided.map((match) => match.seedOrder)).toEqual(w1Seeds);
		for (const match of result.avoided) {
			expect(keysOf(match)).toEqual(['code', 'group', 'name', 'seedOrder']);
			expect(match.name.length).toBeGreaterThan(0);
			expect([1, 2, 3, 4]).toContain(match.group);
			expect(match.seedOrder).toBeGreaterThan(0);
		}
	});
});

describe('H-402 Â· detectC1Structures: used/avoided, exclude y no-W1', () => {
	it('cada example detecta su estructura; not_example con exclude no la detecta; salida exacta y ordenada', async () => {
		const defs = await definitions();
		const patterns = (
			YAML.parse(fs.readFileSync(path.join(CONTENT_DIR, 'grammar', 'patterns.yaml'), 'utf8')) as {
				patterns: RawPattern[];
			}
		).patterns;
		const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]));
		const structures = loadC07Content({ contentDir: CONTENT_DIR }).parsed.structures;
		const byCode = new Map(defs.map((def) => [def.code, def]));

		for (const structure of structures) {
			if (typeof structure.detect !== 'string') continue;
			const pattern = structure.detectPatternId
				? patternById.get(structure.detectPatternId)
				: undefined;
			expect(pattern, structure.code).toBeTruthy();
			const result = detectC1Structures(pattern!.example, defs);
			expect(result.used.some((match) => match.code === structure.code), structure.code).toBe(true);
			// Salida exacta: {code,name,group,seedOrder}; sin regex/examTarget/evidencia.
			for (const match of result.used) {
				expect(keysOf(match)).toEqual(['code', 'group', 'name', 'seedOrder']);
				expect(match.name).toBe(byCode.get(match.code)?.name);
				expect(match.group).toBe(byCode.get(match.code)?.group);
			}
			// used y avoided nunca se solapan; avoided solo W1 no usadas.
			const usedCodes = new Set(result.used.map((match) => match.code));
			for (const match of result.avoided) {
				expect(usedCodes.has(match.code), `${structure.code}: avoided solapado`).toBe(false);
				const def = byCode.get(match.code);
				expect(
					def !== undefined &&
						(def.examTarget.part === 'W1' || def.alsoIn.includes('W1')),
					match.code
				).toBe(true);
			}
			// Orden de siembra en ambas listas.
			const seeds = result.used.map((match) => match.seedOrder);
			expect(seeds).toEqual([...seeds].sort((a, b) => a - b));
			const avoidedSeeds = result.avoided.map((match) => match.seedOrder);
			expect(avoidedSeeds).toEqual([...avoidedSeeds].sort((a, b) => a - b));

			// exclude de patterns.yaml: si coincide, el rasgo NO cuenta.
			if (pattern!.not_example) {
				const notResult = detectC1Structures(pattern!.not_example, defs);
				expect(
					notResult.used.some((match) => match.code === structure.code),
					`${structure.code}: not_example`
				).toBe(false);
				if (defs.find((def) => def.code === structure.code && (def.examTarget.part === 'W1' || def.alsoIn.includes('W1')))) {
					expect(notResult.avoided.some((match) => match.code === structure.code)).toBe(true);
				}
			}
		}
	});

	it('usÃ³ incluye estructuras no-W1 detectadas; evitÃ³ solo W1 no detectadas (11, nunca no-W1)', async () => {
		const defs = await definitions();
		const patterns = (
			YAML.parse(fs.readFileSync(path.join(CONTENT_DIR, 'grammar', 'patterns.yaml'), 'utf8')) as {
				patterns: RawPattern[];
			}
		).patterns;
		const structures = loadC07Content({ contentDir: CONTENT_DIR }).parsed.structures;
		const nonW1 = structures.filter(
			(structure) =>
				typeof structure.detect === 'string' &&
				structure.examTarget.part !== 'W1' &&
				!structure.alsoIn.includes('W1')
		);
		expect(nonW1.length).toBe(2);
		for (const structure of nonW1) {
			const pattern = patterns.find((entry) => entry.id === structure.detectPatternId);
			expect(pattern, structure.code).toBeTruthy();
			const result: C1StructuresResult = detectC1Structures(pattern!.example, defs);
			expect(result.used.some((match) => match.code === structure.code), structure.code).toBe(true);
			expect(result.avoided.some((match) => match.code === structure.code)).toBe(false);
			// El texto del example no-W1 no detecta ninguna W1: avoided = las 11.
			expect(result.avoided).toHaveLength(11);
		}
	});
});

