/**
 * H-305 Â· C-07 (marcos y estructuras): import a BD, validaciÃ³n,
 * detecciÃ³n determinista de marcos en el pasaje, catÃ¡logo y turno de
 * reconocimiento (`funciones-estructuras.md` Â§1â€“7).
 *
 * Los ejemplos/frases C-07 se leen en runtime de content/functions/frames.yaml
 * y content/grammar/structures.yaml; no se copian aquÃ­. No se imprimen pasajes
 * ni contenido: solo ids/estructura. Sin LLM; sin pg de learner.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	CONTENT_DIR,
	PHAVE_JSON,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	pool,
	resetContentTables
} from './helpers';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import {
	C07ImportError,
	c07FrameItemId,
	c07FrameSenseId,
	c07StructureId,
	importC07FromDir
} from '../../../src/lib/server/modules/content/infrastructure/c07-import';
import { loadC07Content } from '../../../src/lib/server/modules/content/infrastructure/c07-content';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';
import {
	FRAME_FUNCTION_LABELS,
	FRAME_FUNCTION_PROMPTS,
	detectFramesInPassage,
	sentenceAround,
	type FrameDetector
} from '../../../src/lib/server/modules/content/domain/c07';

const tempDirs: string[] = [];
const createdLearners: string[] = [];

beforeAll(async () => {
	await acquireContentTestLock();
});
beforeEach(async () => {
	await resetContentTables();
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	await importC07FromDir({ db, contentDir: CONTENT_DIR });
});
afterAll(async () => {
	try {
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
		if (createdLearners.length > 0) {
			await pool.query('delete from identity.users where id = any($1::uuid[])', [createdLearners]);
		}
	} finally {
		for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
		await closeContentTest();
	}
});

function copyContentDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-h305-c07-'));
	tempDirs.push(dir);
	fs.cpSync(CONTENT_DIR, dir, { recursive: true });
	return dir;
}

function readYaml(dir: string, relative: string): Record<string, unknown> {
	return YAML.parse(fs.readFileSync(path.join(dir, relative), 'utf8')) as Record<string, unknown>;
}

function writeYaml(dir: string, relative: string, data: unknown): void {
	fs.writeFileSync(path.join(dir, relative), YAML.stringify(data));
}

function c07Errors(result: ReturnType<typeof validateContentDir>, filePart: string, itemId?: string) {
	return result.errors.filter(
		(error) =>
			error.file.replace(/\\/g, '/').includes(filePart) &&
			(itemId === undefined || error.itemId === itemId)
	);
}

async function makeLearner(label: string): Promise<string> {
	const id = randomUUID();
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		`h305-${label}-${id.slice(0, 8)}@example.test`,
		`H305 ${label}`
	]);
	createdLearners.push(id);
	return id;
}

async function bookAndChapter(learnerId: string, passage: string): Promise<string> {
	const svc = contentService().reading;
	const book = await svc.createBook(learnerId, { title: 'C07 book' });
	if (!book.ok) throw new Error('book not created');
	const chapter = await svc.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'C07 chapter',
		passage
	});
	if (!chapter.ok) throw new Error('chapter not created');
	return chapter.chapter.id;
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `w${index + 1}`).join(' ');
}

interface ParsedC07Test {
	frames: Array<{
		frameId: string;
		frame: string;
		functionId: keyof typeof FRAME_FUNCTION_LABELS;
		wave: 1 | 2;
		use: string[];
		register: string[];
		example: string;
		detect: string;
		note: string | null;
		seedOrder: number;
	}>;
	structures: Array<{
		code: string;
		name: string;
		pattern: string;
		examples: string[];
		commonError: string | null;
		register: string[];
	}>;
}

function parsed(): ParsedC07Test {
	const loaded = loadC07Content({ contentDir: CONTENT_DIR });
	if (loaded.errors.length > 0) throw new Error('C-07 content invalid');
	return loaded.parsed;
}

describe('H-305 Â· import C-07 (0016/0018) e idempotencia', () => {
	it('0016/0018: columnas y tablas nuevas; 40 marcos + 40 sentidos + 40 frame_details + 19 estructuras + 13 patrones', async () => {
		const frameCols = await pool.query<{ column_name: string; udt_name: string }>(
			`select column_name, udt_name from information_schema.columns
			  where table_schema='content' and table_name='frame_details' order by ordinal_position`
		);
		const frameNames = frameCols.rows.map((row) => row.column_name);
		for (const column of [
			'sense_id',
			'frame_id',
			'function',
			'function_order',
			'use',
			'wave',
			'register',
			'seed_order',
			'detect',
			'structure_code',
			'detect_via',
			'example',
			'note',
			'also_in',
			'exam_target'
		]) {
			expect(frameNames, column).toContain(column);
		}
		expect(frameCols.rows.find((row) => row.column_name === 'register')?.udt_name).toBe('_text');
		const structCols = await pool.query<{ column_name: string }>(
			`select column_name from information_schema.columns
			  where table_schema='content' and table_name='grammar_structures'`
		);
		for (const column of [
			'group_no',
			'seed_order',
			'layer',
			'detect',
			'detect_pattern_id',
			'check_mode',
			'register',
			'frames',
			'also_in',
			'exam_target',
			'common_error',
			'note'
		]) {
			expect(structCols.rows.map((row) => row.column_name), column).toContain(column);
		}
		const patternCols = await pool.query<{ column_name: string }>(
			`select column_name from information_schema.columns
			  where table_schema='content' and table_name='grammar_patterns'`
		);
		expect(patternCols.rows.length).toBeGreaterThanOrEqual(9);
		const counts = await pool.query<{
			frames: number;
			senses: number;
			details: number;
			structures: number;
			patterns: number;
		}>(
			`select
			   (select count(*)::int from content.lexical_items where kind='frame') as frames,
			   (select count(*)::int from content.lexical_senses ls join content.lexical_items li on li.id=ls.lexical_item_id where li.kind='frame') as senses,
			   (select count(*)::int from content.frame_details) as details,
			   (select count(*)::int from content.grammar_structures) as structures,
			   (select count(*)::int from content.grammar_patterns) as patterns`
		);
		expect(counts.rows[0]).toEqual({
			frames: 40,
			senses: 40,
			details: 40,
			structures: 19,
			patterns: 13
		});
		// 150 verbos PHaVE + 40 marcos; origin list; pos null; sin source_*.
		const origin = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='list' and kind='frame'`
		);
		expect(origin.rows[0]?.n).toBe(40);
		const nulls = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.frame_details where detect is null or frame_id is null or seed_order is null`
		);
		expect(nulls.rows[0]?.n).toBe(0);
	});

	it('idempotente: segunda pasada no duplica ni cambia ids; preserva status validated y learnability', async () => {
		const framesBefore = await pool.query<{ frame_id: string; sense_id: string; item_id: string }>(
			`select fd.frame_id, fd.sense_id, li.id as item_id
			   from content.frame_details fd
			   join content.lexical_senses ls on ls.id=fd.sense_id
			   join content.lexical_items li on li.id=ls.lexical_item_id
			  order by fd.seed_order`
		);
		expect(framesBefore.rows).toHaveLength(40);
		expect(framesBefore.rows[0]).toMatchObject({
			frame_id: parsed().frames[0]!.frameId,
			sense_id: c07FrameSenseId(parsed().frames[0]!.frameId),
			item_id: c07FrameItemId(parsed().frames[0]!.frameId)
		});
		const structuresBefore = await pool.query<{ id: string; code: string }>(
			`select id, code from content.grammar_structures order by seed_order`
		);
		expect(structuresBefore.rows[0]?.id).toBe(c07StructureId(structuresBefore.rows[0]!.code));

		const learnerId = await makeLearner('preserve');
		await pool.query(
			`update content.grammar_structures set status='validated' where code='GS.COH.REF'`
		);
		const frameSenseId = c07FrameSenseId(parsed().frames[0]!.frameId);
		await pool.query(
			`update content.lexical_senses set learnability='directional', learnability_set_by=$2, learnability_set_at=now() where id=$1`,
			[frameSenseId, learnerId]
		);

		const second = await importC07FromDir({ db, contentDir: CONTENT_DIR });
		expect(second).toMatchObject({
			frames: 40,
			structures: 19,
			patterns: 13,
			inserted: 0,
			updated: 72,
			contentVersion: '0.2.0'
		});
		const counts = await pool.query<{ frames: number; structures: number; patterns: number }>(
			`select
			   (select count(*)::int from content.frame_details) as frames,
			   (select count(*)::int from content.grammar_structures) as structures,
			   (select count(*)::int from content.grammar_patterns) as patterns`
		);
		expect(counts.rows[0]).toEqual({ frames: 40, structures: 19, patterns: 13 });
		const status = await pool.query<{ status: string }>(
			`select status from content.grammar_structures where code='GS.COH.REF'`
		);
		expect(status.rows[0]?.status).toBe('validated');
		const learnability = await pool.query<{
			learnability: string | null;
			learnability_set_by: string | null;
		}>(
			`select learnability, learnability_set_by from content.lexical_senses where id=$1`,
			[frameSenseId]
		);
		expect(learnability.rows[0]).toMatchObject({
			learnability: 'directional',
			learnability_set_by: learnerId
		});
		const framesAfter = await pool.query<{ frame_id: string; sense_id: string; item_id: string }>(
			`select fd.frame_id, fd.sense_id, li.id as item_id
			   from content.frame_details fd
			   join content.lexical_senses ls on ls.id=fd.sense_id
			   join content.lexical_items li on li.id=ls.lexical_item_id
			  order by fd.seed_order`
		);
		expect(framesAfter.rows).toEqual(framesBefore.rows);
	});

	it('release summary incluye frame_details 40, grammar_structures 19 y grammar_patterns 13', async () => {
		const release = await contentService().releases.ensure();
		expect(release.summary).toMatchObject({
			frame_details: 40,
			grammar_structures: 19,
			grammar_patterns: 13,
			lexical_items: 190,
			lexical_senses: 328
		});
	});

	it('fixture invÃ¡lido (marco sin use): validate falla con archivo+id y el import no escribe nada', async () => {
		const dir = copyContentDir();
		const doc = readYaml(dir, 'functions/frames.yaml');
		const frames = doc.frames as Array<Record<string, unknown>>;
		const target = frames[0]!;
		const id = String(target.id);
		delete target.use;
		writeYaml(dir, 'functions/frames.yaml', doc);

		const validation = validateContentDir(dir, { displayRoot: dir });
		const hits = c07Errors(validation, 'functions/frames.yaml', id);
		expect(hits.some((hit) => hit.message.includes('RN-95'))).toBe(true);
		expect(hits.some((hit) => hit.message.includes('use'))).toBe(true);

		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const before = await pool.query<{ n: number }>(
			`select (select count(*)::int from content.frame_details) + (select count(*)::int from content.grammar_structures) + (select count(*)::int from content.grammar_patterns) as n`
		);
		await expect(importC07FromDir({ db, contentDir: dir })).rejects.toBeInstanceOf(C07ImportError);
		const after = await pool.query<{ n: number }>(
			`select (select count(*)::int from content.frame_details) + (select count(*)::int from content.grammar_structures) + (select count(*)::int from content.grammar_patterns) as n`
		);
		expect(after.rows[0]?.n).toBe(before.rows[0]?.n);
		expect(after.rows[0]?.n).toBe(0);
		// Restaura el estado del beforeEach para el resto de tests del archivo.
		await importC07FromDir({ db, contentDir: CONTENT_DIR });
	});
});

describe('H-305 Â· content:validate C-07 (81 archivos con H-410)', () => {
	it('el content/ real valida 27 sin errores e incluye frames/structures/patterns', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(result.filesChecked).toContain('content/functions/frames.yaml');
		expect(result.filesChecked).toContain('content/grammar/structures.yaml');
		expect(result.filesChecked).toContain('content/grammar/patterns.yaml');
	});

	it('falla si una funciÃ³n no tiene 2+2 olas, si falta una estructura de cohesiÃ³n o un patrÃ³n no compila', () => {
		// 1) olas: un marco de ola 1 pasa a ola 2 â†’ 1/3 en su funciÃ³n.
		const dirWaves = copyContentDir();
		const framesDoc = readYaml(dirWaves, 'functions/frames.yaml');
		const frames = framesDoc.frames as Array<Record<string, unknown>>;
		const target = frames.find((frame) => frame.wave === 1)!;
		const fn = String(target.function);
		target.wave = 2;
		writeYaml(dirWaves, 'functions/frames.yaml', framesDoc);
		const wavesResult = validateContentDir(dirWaves, { displayRoot: dirWaves });
		const waveHits = c07Errors(wavesResult, 'functions/frames.yaml', fn);
		expect(waveHits.some((hit) => hit.message.includes('2 wave 1 and 2 wave 2'))).toBe(true);

		// 2) cohesiÃ³n: GS.COH.SUBST pierde layer: cohesion.
		const dirCohesion = copyContentDir();
		const structuresDoc = readYaml(dirCohesion, 'grammar/structures.yaml');
		const structures = structuresDoc.structures as Array<Record<string, unknown>>;
		const cohesion = structures.find((structure) => structure.code === 'GS.COH.SUBST')!;
		delete cohesion.layer;
		writeYaml(dirCohesion, 'grammar/structures.yaml', structuresDoc);
		const cohesionResult = validateContentDir(dirCohesion, { displayRoot: dirCohesion });
		expect(
			cohesionResult.errors.some((error) => error.message.includes('cohesion: expected exactly'))
		).toBe(true);

		// 3) patrÃ³n con regex invÃ¡lida.
		const dirRegex = copyContentDir();
		const patternsDoc = readYaml(dirRegex, 'grammar/patterns.yaml');
		const patterns = patternsDoc.patterns as Array<Record<string, unknown>>;
		const patternId = String(patterns[0]!.id);
		patterns[0]!.detect = '(';
		writeYaml(dirRegex, 'grammar/patterns.yaml', patternsDoc);
		const regexResult = validateContentDir(dirRegex, { displayRoot: dirRegex });
		const regexHits = c07Errors(regexResult, 'grammar/patterns.yaml', patternId);
		expect(regexHits.some((hit) => hit.message.includes('invalid regular expression'))).toBe(true);
	});
});

describe('H-305 Â· detecciÃ³n determinista de marcos (dominio puro)', () => {
	const detector = (
		frameId: string,
		functionId: FrameDetector['functionId'],
		seedOrder: number,
		pattern: RegExp
	): FrameDetector => ({
		frameId,
		functionId,
		functionOrder: 1,
		seedOrder,
		wave: 1,
		pattern
	});

	it('un resultado por marco (primera apariciÃ³n), dos marcos en la misma frase, orden por posiciÃ³n', () => {
		const detectors = [
			detector('fr-test-while', 'concession', 1, /\bwhile it is true that\b/gi),
			detector('fr-test-whereas', 'contrast', 2, /\bwhereas\b/gi)
		];
		const passage =
			'Alpha beta. While it is true that X, gamma whereas delta. Whereas again.';
		const detected = detectFramesInPassage(passage, detectors);
		expect(detected.map((item) => item.frameId)).toEqual(['fr-test-while', 'fr-test-whereas']);
		// Misma frase contenedora; offsets distintos y coherentes con matchedText.
		expect(detected[0]!.phrase).toBe('While it is true that X, gamma whereas delta.');
		expect(detected[1]!.phrase).toBe(detected[0]!.phrase);
		for (const item of detected) {
			expect(item.phrase.slice(item.match.start, item.match.end)).toBe(item.matchedText);
			expect(item.matchedText.trim().length).toBeGreaterThan(0);
		}
		expect(detected[0]!.matchedText).toBe('While it is true that');
		expect(detected[1]!.matchedText).toBe('whereas');
		expect(detected[0]!.match.start).toBeLessThan(detected[1]!.match.start);
		// El segundo "Whereas" no genera duplicado (un resultado por marco).
		expect(detected).toHaveLength(2);
	});

	it('negativo: sin coincidencias â†’ []; mayÃºsculas/puntuaciÃ³n y frase con offsets tras recortar', () => {
		const detectors = [detector('fr-test-while', 'concession', 1, /\bwhile it is true that\b/gi)];
		expect(detectFramesInPassage('Nothing relevant here.', detectors)).toEqual([]);
		const passage = '  First sentence.  WHILE IT IS TRUE THAT X, Y!  Last sentence.';
		const detected = detectFramesInPassage(passage, detectors);
		expect(detected).toHaveLength(1);
		expect(detected[0]!.phrase).toBe('WHILE IT IS TRUE THAT X, Y!');
		expect(detected[0]!.matchedText).toBe('WHILE IT IS TRUE THAT');
		expect(detected[0]!.phrase.slice(detected[0]!.match.start, detected[0]!.match.end)).toBe(
			'WHILE IT IS TRUE THAT'
		);
	});

	it('sentenceAround: lÃ­mites . ! ? y saltos de lÃ­nea; recorta espacios y ajusta offsets', () => {
		const passage = 'One. Two three! Four? Five\nSix.';
		const second = sentenceAround(passage, passage.indexOf('three'), passage.indexOf('three') + 5);
		expect(second.phrase).toBe('Two three!');
		expect(second.match).toEqual({ start: 4, end: 9 });
		const sixth = sentenceAround(passage, passage.indexOf('Six'), passage.indexOf('Six') + 3);
		expect(sixth.phrase).toBe('Six.');
		expect(sixth.match).toEqual({ start: 0, end: 3 });
	});
});

describe('H-305 Â· detecciÃ³n en el capÃ­tulo (servicio, solo dueÃ±o, sin LLM)', () => {
	it('detecta los 40 marcos de sus ejemplos (incluidos detect_via/estructura), con frase/offsets/etiqueta', async () => {
		const learned = parsed();
		const learnerId = await makeLearner('detect');
		const passage = learned.frames.map((frame) => frame.example).join(' ');
		const chapterId = await bookAndChapter(learnerId, passage);
		const detected = await contentService().c07.detectInChapter(learnerId, chapterId);
		expect(detected).not.toBeNull();
		const list = detected!;
		expect(list).toHaveLength(40);
		const byId = new Map(learned.frames.map((frame) => [frame.frameId, frame]));
		const ids = list.map((item) => item.frameId);
		expect(new Set(ids).size).toBe(40);
		expect([...ids].sort()).toEqual([...byId.keys()].sort());
		const catalog = await contentService().c07.catalog();
		const catalogById = new Map(catalog.frames.map((frame) => [frame.frameId, frame]));
		for (const item of list) {
			const expected = byId.get(item.frameId)!;
			const meta = catalogById.get(item.frameId)!;
			expect(item.functionId).toBe(expected.functionId);
			expect(item.functionLabel).toBe(FRAME_FUNCTION_LABELS[expected.functionId]);
			expect(item.wave).toBe(expected.wave);
			expect(item.seedOrder).toBe(meta.seedOrder);
			expect(item.itemId).toBe(meta.itemId);
			expect(item.senseId).toBe(meta.senseId);
			expect(item.phrase.slice(item.match.start, item.match.end)).toBe(item.matchedText);
			expect(item.phrase.length).toBeGreaterThan(0);
			expect(new RegExp(expected.detect, 'i').test(item.matchedText)).toBe(true);
			expect(item.phrase).toContain(item.matchedText);
		}
		expect(list.some((item) => item.frameId === 'fr-emphasis-it-cleft')).toBe(true);
		expect(list.some((item) => item.frameId === 'fr-contrast-whereas')).toBe(true);
		// No se expone el pasaje completo ni `sentence`; solo marcos (ids fr-â€¦).
		const json = JSON.stringify(list);
		expect(json).not.toContain(passage);
		expect(json).not.toContain('"sentence"');
		expect(list.every((item) => item.frameId.startsWith('fr-'))).toBe(true);
	});

	it('fr-contrast-whereas y fr-cause-given-that: frase del ejemplo, match resaltado y etiqueta', async () => {
		const learned = parsed();
		const where = learned.frames.find((frame) => frame.frameId === 'fr-contrast-whereas')!;
		const given = learned.frames.find((frame) => frame.frameId === 'fr-cause-given-that')!;
		const learnerId = await makeLearner('pair');
		const passage = `${filler(150)}. ${where.example} ${given.example}`;
		const chapterId = await bookAndChapter(learnerId, passage);
		const detected = await contentService().c07.detectInChapter(learnerId, chapterId);
		expect(detected).not.toBeNull();
		const list = detected!;
		const found = list.find((item) => item.frameId === where.frameId)!;
		const foundGiven = list.find((item) => item.frameId === given.frameId)!;
		expect(found).toBeTruthy();
		expect(foundGiven).toBeTruthy();
		expect(found.phrase).toBe(where.example);
		expect(found.functionId).toBe('contrast');
		expect(found.functionLabel).toBe('this writer contrasts two ideas.');
		expect(found.phrase.slice(found.match.start, found.match.end)).toBe(found.matchedText);
		expect(found.matchedText.toLowerCase()).toContain('whereas');
		expect(foundGiven.phrase).toBe(given.example);
		expect(foundGiven.functionId).toBe('cause');
		expect(foundGiven.functionLabel).toBe('this writer gives a reason.');
		expect(foundGiven.matchedText.toLowerCase()).toContain('given that');
		// Orden por posiciÃ³n en el pasaje.
		expect(list.indexOf(found)).toBeLessThan(list.indexOf(foundGiven));
	});

	it('A/B y capÃ­tulo ajeno/inexistente: null (sin revelar pasaje); repeticiÃ³n no duplica el marco', async () => {
		const learned = parsed();
		const example = learned.frames.find((frame) => frame.frameId === 'fr-contrast-whereas')!.example;
		const learnerA = await makeLearner('a');
		const learnerB = await makeLearner('b');
		const passageA = `${filler(150)}. ${example} ${example}`;
		const chapterA = await bookAndChapter(learnerA, passageA);
		const chapterB = await bookAndChapter(learnerB, `${filler(150)}. ${example}`);
		const svc = contentService();
		const owner = await svc.c07.detectInChapter(learnerA, chapterA);
		expect(owner?.filter((item) => item.frameId === 'fr-contrast-whereas')).toHaveLength(1);
		expect(await svc.c07.detectInChapter(learnerB, chapterA)).toBeNull();
		expect(await svc.c07.detectInChapter(learnerA, chapterB)).toBeNull();
		expect(await svc.c07.detectInChapter(learnerA, randomUUID())).toBeNull();
		expect(await svc.c07.detectInChapter(learnerA, 'not-a-uuid')).toBeNull();
		expect(await svc.c07.detectInChapter('not-a-uuid', chapterA)).toBeNull();
		// El pasaje de A no aparece en el resultado del dueÃ±o ni en el null.
		expect(JSON.stringify(owner)).not.toContain(passageA);
	});
});

describe('H-305 Â· catÃ¡logo C-07 (auth/planning)', () => {
	it('40 marcos (orden 1..40; 2+2 olas por funciÃ³n) y 19 estructuras (orden 1..19; grupos 7/4/4/4; 3 cohesiÃ³n)', async () => {
		const catalog = await contentService().c07.catalog();
		const learned = parsed();
		expect(catalog.frames).toHaveLength(40);
		expect(catalog.frames.map((frame) => frame.seedOrder)).toEqual(
			Array.from({ length: 40 }, (_, index) => index + 1)
		);
		expect(catalog.frames.map((frame) => frame.frameId)).toEqual(
			learned.frames.map((frame) => frame.frameId)
		);
		for (const frame of catalog.frames) {
			expect(frame.frameId).toMatch(/^fr-/);
			expect(frame.frameId).not.toBe(frame.itemId);
			expect(frame.frameId).not.toBe(frame.senseId);
			expect(frame.lemma).toBe(frame.frame);
			expect(frame.detect).toBeTruthy();
			expect(frame.functionLabel).toBe(FRAME_FUNCTION_LABELS[frame.functionId]);
			expect(FRAME_FUNCTION_PROMPTS[frame.functionId]).toBeTruthy();
			expect(frame.use.length).toBeGreaterThan(0);
			expect(frame.register.length).toBeGreaterThan(0);
		}
		expect(catalog.frames[0]).toMatchObject({
			frameId: learned.frames[0]!.frameId,
			functionId: learned.frames[0]!.functionId,
			frame: learned.frames[0]!.frame,
			itemId: c07FrameItemId(learned.frames[0]!.frameId),
			senseId: c07FrameSenseId(learned.frames[0]!.frameId)
		});
		expect(catalog.frames[0]!.functionLabel).toBe('this writer concedes a point before arguing.');
		// Por funciÃ³n: 2 de ola 1 y 2 de ola 2.
		for (const functionId of Object.keys(FRAME_FUNCTION_LABELS)) {
			const ofFunction = catalog.frames.filter((frame) => frame.functionId === functionId);
			expect(ofFunction, functionId).toHaveLength(4);
			expect(ofFunction.filter((frame) => frame.wave === 1), functionId).toHaveLength(2);
			expect(ofFunction.filter((frame) => frame.wave === 2), functionId).toHaveLength(2);
			expect(ofFunction.every((frame) => frame.functionOrder === ofFunction[0]!.functionOrder)).toBe(
				true
			);
			// Ola 1 antes que ola 2 dentro de la funciÃ³n.
			const lastWave1 = ofFunction.map((frame) => frame.wave).lastIndexOf(1);
			const firstWave2 = ofFunction.findIndex((frame) => frame.wave === 2);
			expect(firstWave2).toBeGreaterThan(lastWave1);
		}

		expect(catalog.structures).toHaveLength(19);
		expect(catalog.structures.map((structure) => structure.seedOrder)).toEqual(
			Array.from({ length: 19 }, (_, index) => index + 1)
		);
		const groups = catalog.structures.reduce<Record<number, number>>((acc, structure) => {
			acc[structure.group] = (acc[structure.group] ?? 0) + 1;
			return acc;
		}, {});
		expect(groups).toEqual({ 1: 7, 2: 4, 3: 4, 4: 4 });
		const cohesion = catalog.structures.filter((structure) => structure.layer === 'cohesion');
		expect(cohesion.map((structure) => structure.code).sort()).toEqual([
			'GS.COH.ELLIPSIS',
			'GS.COH.REF',
			'GS.COH.SUBST'
		]);
		for (const structure of cohesion) {
			expect(structure.checkMode).toBe('llm');
			expect(structure.detect).toBeNull();
			expect(structure.group).toBe(1);
		}
		const codes = catalog.structures.map((structure) => structure.code);
		expect(new Set(codes).size).toBe(19);
		expect(codes.every((code) => code.startsWith('GS.'))).toBe(true);
		for (const structure of catalog.structures) {
			expect(structure.structureId).toBe(c07StructureId(structure.code));
			expect(structure.structureId).not.toBe(structure.code);
			expect(structure.name.length).toBeGreaterThan(0);
			expect(structure.pattern.length).toBeGreaterThan(0);
			expect(structure.examples.length).toBeGreaterThan(0);
			expect(structure.register.length).toBeGreaterThan(0);
			if (structure.group >= 3) {
				for (const frameId of structure.frames) {
					expect(catalog.frames.find((frame) => frame.frameId === frameId)?.wave).toBe(2);
				}
			}
		}
	});
});

describe('H-305 Â· turno de reconocimiento C-07 (4 opciones fijas; correcta en servidor)', () => {
	it('frame_recognition (40): prompt de funciÃ³n, 4 marcos, 1 correcto + 3 de otras funciones distintas, estable y sin pistas internas', async () => {
		const svc = contentService();
		const catalog = await svc.c07.catalog();
		const byFrameText = new Map(catalog.frames.map((frame) => [frame.frame, frame]));
		const frames = catalog.frames;
		expect(frames).toHaveLength(40);
		const seenSlots = new Set<number>();
		for (const frame of frames) {
			const item = await svc.c07.recognitionItem({
				itemType: 'frame',
				senseId: frame.senseId
			});
			expect(item, frame.frameId).not.toBeNull();
			const recognition = item!;
			expect(recognition).toMatchObject({
				itemType: 'frame',
				kind: 'frame_recognition',
				c07Id: frame.frameId,
				cardId: null,
				senseId: frame.senseId,
				structureId: null,
				itemId: frame.itemId,
				prompt: FRAME_FUNCTION_PROMPTS[frame.functionId],
				functionId: frame.functionId,
				functionLabel: FRAME_FUNCTION_PROMPTS[frame.functionId],
				frame: frame.frame,
				name: null,
				pattern: null,
				example: frame.example,
				explanation: frame.note,
				note: frame.note,
				commonError: null,
				use: frame.use,
				register: frame.register,
				examTarget: frame.examTarget
			});
			expect(recognition.options).toHaveLength(4);
			expect(new Set(recognition.options).size).toBe(4);
			expect(recognition.options[recognition.correctIndex]).toBe(frame.frame);
			expect(recognition.correctOption).toBe(frame.frame);
			expect(recognition.options[recognition.correctIndex]).toBe(recognition.correctOption);
			seenSlots.add(recognition.correctIndex);
			const others = recognition.options.filter((option) => option !== frame.frame);
			expect(others).toHaveLength(3);
			const distractorFunctions = others.map((option) => {
				const distractor = byFrameText.get(option);
				expect(distractor, option).toBeTruthy();
				expect(distractor!.functionId).not.toBe(frame.functionId);
				expect(distractor!.frameId).not.toBe(frame.frameId);
				return distractor!.functionId;
			});
			// Sin dos distractor de la misma funciÃ³n.
			expect(new Set(distractorFunctions).size).toBe(3);
			// Sin pistas internas ni C-08/PHaVE en el Ã­tem.
			const keys = Object.keys(recognition);
			for (const forbidden of ['wave', 'group', 'detect', 'correct', 'nowYou', 'acceptedLemmas']) {
				expect(keys, `${frame.frameId}:${forbidden}`).not.toContain(forbidden);
			}
		}
		// El Ã­ndice correcto no va siempre en la misma posiciÃ³n (hash de content).
		expect(seenSlots.size).toBeGreaterThanOrEqual(2);
		// Estable: dos llamadas devuelven lo mismo (opciones e Ã­ndice).
		const sample = frames[0]!;
		const first = await svc.c07.recognitionItem({ itemType: 'frame', senseId: sample.senseId });
		const second = await svc.c07.recognitionItem({ itemType: 'frame', senseId: sample.senseId });
		expect(second).toEqual(first);
	});

	it('structure_recognition (19): name+pattern como prompt, 4 ejemplos, 1 correcto + 3 de otras estructuras, estable', async () => {
		const svc = contentService();
		const catalog = await svc.c07.catalog();
		const structures = catalog.structures;
		expect(structures).toHaveLength(19);
		const byCode = new Map(structures.map((structure) => [structure.code, structure]));
		const seenSlots = new Set<number>();
		for (const structure of structures) {
			const item = await svc.c07.recognitionItem({
				itemType: 'structure',
				structureId: structure.structureId
			});
			expect(item, structure.code).not.toBeNull();
			const recognition = item!;
			expect(recognition).toMatchObject({
				itemType: 'structure',
				kind: 'structure_recognition',
				c07Id: structure.code,
				cardId: null,
				senseId: null,
				structureId: structure.structureId,
				itemId: null,
				prompt: `${structure.name}: ${structure.pattern}`,
				name: structure.name,
				pattern: structure.pattern,
				frame: null,
				functionId: null,
				functionLabel: null,
				explanation: structure.commonError,
				commonError: structure.commonError,
				example: recognition.correctOption,
				register: structure.register,
				use: [],
				examTarget: structure.examTarget
			});
			expect(recognition.options).toHaveLength(4);
			expect(new Set(recognition.options).size).toBe(4);
			expect(recognition.options[recognition.correctIndex]).toBe(recognition.correctOption);
			expect(recognition.options[recognition.correctIndex]).toBe(recognition.example);
			expect(structure.examples).toContain(recognition.correctOption);
			seenSlots.add(recognition.correctIndex);
			const others = recognition.options.filter(
				(option) => option !== recognition.correctOption
			);
			expect(others).toHaveLength(3);
			for (const other of others) {
				// Cada distractor es un ejemplo de OTRA estructura C-07.
				const owners = structures.filter(
					(candidate) =>
						candidate.code !== structure.code && candidate.examples.includes(other)
				);
				expect(owners.length, other).toBeGreaterThan(0);
			}
			const keys = Object.keys(recognition);
			for (const forbidden of ['wave', 'group', 'detect', 'correct', 'nowYou', 'acceptedLemmas']) {
				expect(keys, `${structure.code}:${forbidden}`).not.toContain(forbidden);
			}
		}
		expect(seenSlots.size).toBeGreaterThanOrEqual(2);
		const sample = structures[0]!;
		const first = await svc.c07.recognitionItem({
			itemType: 'structure',
			structureId: sample.structureId
		});
		const second = await svc.c07.recognitionItem({
			itemType: 'structure',
			structureId: sample.structureId
		});
		expect(second).toEqual(first);
		expect(byCode.size).toBe(19);
	});

	it('no practicable: ids inexistentes/invÃ¡lidos o itemType sin su id â†’ null', async () => {
		const svc = contentService();
		expect(
			await svc.c07.recognitionItem({ itemType: 'frame', senseId: randomUUID() })
		).toBeNull();
		expect(
			await svc.c07.recognitionItem({ itemType: 'structure', structureId: randomUUID() })
		).toBeNull();
		expect(await svc.c07.recognitionItem({ itemType: 'frame', senseId: 'nope' })).toBeNull();
		expect(await svc.c07.recognitionItem({ itemType: 'structure', structureId: 'nope' })).toBeNull();
		expect(await svc.c07.recognitionItem({ itemType: 'frame' })).toBeNull();
		expect(await svc.c07.recognitionItem({ itemType: 'structure' })).toBeNull();
		const catalog = await svc.c07.catalog();
		// Un structureId no sirve para frame ni un senseId para structure.
		expect(
			await svc.c07.recognitionItem({
				itemType: 'frame',
				senseId: catalog.structures[0]!.structureId
			})
		).toBeNull();
		expect(
			await svc.c07.recognitionItem({
				itemType: 'structure',
				structureId: catalog.frames[0]!.senseId
			})
		).toBeNull();
	});
});

