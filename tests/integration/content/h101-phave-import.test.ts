/**
 * H-101 · Importación PHaVE (integración del módulo content).
 *
 * Cubre los Gherkin contra la base de tests:
 * - importación completa: 150 LexicalItem + 288 LexicalSense con origen PHaVE,
 *   versión y cita (RN-27);
 * - importación repetida: no duplica y conserva los UUID;
 * - archivo con errores (sin definición, rango repetido, banda mala,
 *   learnability informada, conteo incorrecto): no se importa nada y el error
 *   nombra fila y campo;
 * - learnability nula y sin autor (RN-55), y reimport que no pisa la inferida;
 * - `phave.resolveSenses()` para H-106 (resuelve (rank, sense) → senseId).
 *
 * El JSON oficial se lee en runtime; los fixtures temporales se mutan sobre una
 * copia y nunca se imprimen definiciones, ejemplos ni ítems.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, count, eq } from 'drizzle-orm';
import {
	lexicalItems,
	lexicalSenses,
	referenceLists
} from '../../../src/lib/server/modules/content/infrastructure/schema';
import {
	importPhaveFromFile,
	PhaveImportError
} from '../../../src/lib/server/modules/content/infrastructure/phave';
import { phaveBand } from '../../../src/lib/server/modules/content/domain/phave';
import {
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	PHAVE_JSON,
	pool,
	resetContentTables
} from './helpers';

interface PhaveSenseJson {
	sense: number;
	definition: string;
	example: string;
	usage_pct: number;
	learnability: string | null;
}

interface PhaveVerbJson {
	rank: number;
	band: number;
	verb: string;
	senses: PhaveSenseJson[];
}

interface PhaveFileJson {
	meta: { id: string; name: string; version: string; citation: string; counts: { verbs: number; senses: number } };
	verbs: PhaveVerbJson[];
}

function readOfficial(): PhaveFileJson {
	return JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as PhaveFileJson;
}

const tempDirs: string[] = [];

function writeFixture(mutate: (data: PhaveFileJson) => void): string {
	const data = readOfficial();
	mutate(data);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-content-h101-'));
	tempDirs.push(dir);
	const file = path.join(dir, 'phave-list-2014.json');
	fs.writeFileSync(file, JSON.stringify(data));
	return file;
}

async function tableCounts(): Promise<{ items: number; senses: number; lists: number }> {
	const [items] = await db.select({ value: count() }).from(lexicalItems);
	const [senses] = await db.select({ value: count() }).from(lexicalSenses);
	const [lists] = await db.select({ value: count() }).from(referenceLists);
	return { items: items?.value ?? 0, senses: senses?.value ?? 0, lists: lists?.value ?? 0 };
}

async function captureImportError(filePath: string): Promise<PhaveImportError> {
	try {
		await importPhaveFromFile({ db, filePath });
	} catch (error) {
		expect(error).toBeInstanceOf(PhaveImportError);
		return error as PhaveImportError;
	}
	throw new Error('La importación debía fallar y no falló');
}

describe('H-101 · importación PHaVE', () => {
	beforeAll(async () => {
		await acquireContentTestLock();
	});

	beforeEach(async () => {
		await resetContentTables();
	});

	afterAll(async () => {
		try {
			await resetContentTables();
		} finally {
			await closeContentTest();
			for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it('la banda PHaVE es ceil(rank / 25)', () => {
		expect(phaveBand(1)).toBe(1);
		expect(phaveBand(25)).toBe(1);
		expect(phaveBand(26)).toBe(2);
		expect(phaveBand(51)).toBe(3);
		expect(phaveBand(126)).toBe(6);
		expect(phaveBand(150)).toBe(6);
	});

	it('importa 150 verbos y 288 acepciones con versión, cita y learnability nula', async () => {
		const official = readOfficial();
		const now = new Date('2026-12-23T12:00:00.000Z');
		const result = await importPhaveFromFile({ db, filePath: PHAVE_JSON, now });
		expect(result.verbs).toBe(150);
		expect(result.senses).toBe(288);
		expect(result.referenceListId).toBe('phave-list-2014');

		expect(await tableCounts()).toEqual({ items: 150, senses: 288, lists: 1 });

		const items = await db.select().from(lexicalItems);
		expect(items).toHaveLength(150);
		expect(items.every((item) => item.kind === 'phrasal_verb')).toBe(true);
		expect(items.every((item) => item.lemma.trim().length > 0)).toBe(true);
		expect(new Set(items.map((item) => item.lemma)).size).toBe(150);

		const [list] = await db.select().from(referenceLists);
		expect(list).toMatchObject({
			id: 'phave-list-2014',
			title: official.meta.name,
			version: official.meta.version,
			citation: official.meta.citation,
			importedAt: now
		});
		// RN-27: la cita de la lista no está vacía y viaja con cada acepción vía source_list_id.
		expect(list?.citation.length).toBeGreaterThan(40);

		const senses = await db.select().from(lexicalSenses);
		expect(senses).toHaveLength(288);

		const expected = new Map<string, PhaveSenseJson>();
		for (const verb of official.verbs) {
			for (const sense of verb.senses) expected.set(`${verb.rank}:${sense.sense}`, sense);
		}

		for (const sense of senses) {
			expect(sense.sourceListId).toBe('phave-list-2014');
			expect(sense.sourceRank).not.toBeNull();
			expect(sense.sourceSenseNo).not.toBeNull();
			expect(sense.definition.length).toBeGreaterThan(0);
			expect(sense.example?.length ?? 0).toBeGreaterThan(0);
			// RN-55: learnability nula y sin autor/fecha/motivo.
			expect(sense.learnability).toBeNull();
			expect(sense.learnabilitySetBy).toBeNull();
			expect(sense.learnabilitySetAt).toBeNull();
			expect(sense.learnabilityReason).toBeNull();

			const source = expected.get(`${sense.sourceRank}:${sense.sourceSenseNo}`);
			expect(source).toBeDefined();
			expect(sense.definition).toBe(source?.definition);
			expect(sense.example).toBe(source?.example);
			expect(Number(sense.usagePct)).toBe(source?.usage_pct);
		}
		expect(new Set(senses.map((sense) => sense.sourceRank)).size).toBe(150);
		expect(new Set(senses.map((sense) => `${sense.sourceRank}:${sense.sourceSenseNo}`)).size).toBe(
			288
		);
		// Los rangos cubren 1..150.
		const ranks = senses.map((sense) => sense.sourceRank ?? 0).sort((a, b) => a - b);
		expect(new Set(ranks).size).toBe(150);
		expect(ranks[0]).toBe(1);
		expect(ranks[ranks.length - 1]).toBe(150);
	});

	it('reimportar no duplica y conserva los UUID de ítems y acepciones', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const itemsBefore = await db
			.select({ id: lexicalItems.id, lemma: lexicalItems.lemma })
			.from(lexicalItems)
			.orderBy(lexicalItems.lemma);
		const sensesBefore = await db
			.select({
				id: lexicalSenses.id,
				rank: lexicalSenses.sourceRank,
				sense: lexicalSenses.sourceSenseNo
			})
			.from(lexicalSenses)
			.orderBy(lexicalSenses.sourceRank, lexicalSenses.sourceSenseNo);

		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });

		const itemsAfter = await db
			.select({ id: lexicalItems.id, lemma: lexicalItems.lemma })
			.from(lexicalItems)
			.orderBy(lexicalItems.lemma);
		const sensesAfter = await db
			.select({
				id: lexicalSenses.id,
				rank: lexicalSenses.sourceRank,
				sense: lexicalSenses.sourceSenseNo
			})
			.from(lexicalSenses)
			.orderBy(lexicalSenses.sourceRank, lexicalSenses.sourceSenseNo);

		expect(itemsAfter).toEqual(itemsBefore);
		expect(sensesAfter).toEqual(sensesBefore);
		expect(await tableCounts()).toEqual({ items: 150, senses: 288, lists: 1 });
	});

	it('reimportar no pisa la learnability que infirió el tutor (RN-55/RN-08)', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const [target] = await db
			.select()
			.from(lexicalSenses)
			.where(and(eq(lexicalSenses.sourceRank, 1), eq(lexicalSenses.sourceSenseNo, 1)));
		expect(target).toBeDefined();
		if (!target) return;

		const authorId = randomUUID();
		const email = `content-test-${authorId}@example.test`;
		await pool.query(
			`insert into identity.users (id, email, display_name, status, created_at)
			 values ($1, $2, 'Content Test Teacher', 'active', now())`,
			[authorId, email]
		);
		try {
			const setAt = new Date('2026-12-23T10:00:00.000Z');
			await db
				.update(lexicalSenses)
				.set({
					learnability: 'idiomatic',
					learnabilitySetBy: authorId,
					learnabilitySetAt: setAt,
					learnabilityReason: 'test reason'
				})
				.where(eq(lexicalSenses.id, target.id));

			await importPhaveFromFile({ db, filePath: PHAVE_JSON });

			const [after] = await db
				.select()
				.from(lexicalSenses)
				.where(eq(lexicalSenses.id, target.id));
			expect(after).toMatchObject({
				id: target.id,
				learnability: 'idiomatic',
				learnabilitySetBy: authorId,
				learnabilitySetAt: setAt,
				learnabilityReason: 'test reason'
			});
			// Los datos de la lista sí se refrescan.
			expect(after?.definition).toBe(target.definition);
			expect(await tableCounts()).toEqual({ items: 150, senses: 288, lists: 1 });

			// Limpieza: sin autor no se puede borrar el usuario (FK).
			await db
				.update(lexicalSenses)
				.set({
					learnability: null,
					learnabilitySetBy: null,
					learnabilitySetAt: null,
					learnabilityReason: null
				})
				.where(eq(lexicalSenses.id, target.id));
		} finally {
			await pool.query('delete from identity.users where id = $1', [authorId]);
		}
	});

	it('acepción sin definición: no importa nada y el error nombra fila y campo', async () => {
		const file = writeFixture((data) => {
			const verb = data.verbs.find((candidate) => candidate.senses.length >= 2);
			if (!verb) throw new Error('El JSON oficial debe tener un verbo con 2+ acepciones');
			delete (verb.senses[1] as Partial<PhaveSenseJson>).definition;
		});

		const error = await captureImportError(file);
		const issue = error.issues.find((candidate) => candidate.field === 'definition');
		expect(issue).toBeDefined();
		expect(issue?.row).toBeGreaterThan(0);
		expect(issue?.sense).toBe(2);
		expect(error.message).toMatch(/fila \d+ \(rank \d+, sense 2\): campo "definition"/);
		expect(await tableCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
	});

	it('rango repetido: no importa nada y el error nombra fila y campo', async () => {
		const file = writeFixture((data) => {
			const duplicate = data.verbs[5];
			const original = data.verbs[2];
			if (!duplicate || !original) throw new Error('El JSON oficial debe tener 150 verbos');
			duplicate.rank = original.rank;
		});

		const error = await captureImportError(file);
		const issue = error.issues.find((candidate) => candidate.field === 'rank');
		expect(issue).toBeDefined();
		expect(issue?.message).toMatch(/^duplicate rank \d+ \(first used at fila \d+\)$/);
		expect(error.message).toMatch(/fila \d+ \(rank \d+\): campo "rank": duplicate rank \d+/);
		expect(await tableCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
	});

	it('banda incorrecta y learnability informada: se rechazan con fila y campo', async () => {
		const file = writeFixture((data) => {
			const verb = data.verbs[30];
			const firstSense = data.verbs[0]?.senses[0];
			if (!verb || !firstSense) throw new Error('El JSON oficial debe tener 150 verbos');
			verb.band = 1;
			firstSense.learnability = 'idiomatic';
		});

		const error = await captureImportError(file);
		expect(error.issues.some((issue) => issue.field === 'band' && issue.row !== null)).toBe(true);
		expect(error.issues.some((issue) => issue.field === 'learnability' && issue.row !== null)).toBe(
			true
		);
		expect(error.message).toMatch(/campo "band": must be \d+ \(ceil\(\d+\/25\)\), found 1/);
		expect(error.message).toMatch(/campo "learnability": must be null/);
		expect(await tableCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
	});

	it('conteo incorrecto: falla con el mensaje expected y no importa nada', async () => {
		const file = writeFixture((data) => {
			data.verbs.pop();
		});
		const error = await captureImportError(file);
		expect(error.message).toContain('expected 150 verbs and 288 senses, found 149 verbs and 287 senses');
		expect(await tableCounts()).toEqual({ items: 0, senses: 0, lists: 0 });
	});

	it('resuelve (rank, sense) → senseId para H-106 sin filtrar datos', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const official = readOfficial();
		const refs = official.verbs.slice(0, 5).flatMap((verb) =>
			verb.senses.slice(0, 2).map((sense) => ({ rank: verb.rank, sense: sense.sense }))
		);
		const missing = { rank: 999, sense: 1 };

		const service = contentService();
		const resolved = await service.phave.resolveSenses([...refs, missing]);
		expect(resolved).toHaveLength(refs.length + 1);
		expect(resolved.at(-1)).toEqual({
			rank: 999,
			sense: 1,
			senseId: null,
			lexicalItemId: null,
			lemma: null
		});

		const dbRows = await pool.query<{
			id: string;
			lexical_item_id: string;
			source_rank: number;
			source_sense_no: number;
			lemma: string;
		}>(
			`select ls.id, ls.lexical_item_id, ls.source_rank, ls.source_sense_no, li.lemma
			   from content.lexical_senses ls
			   join content.lexical_items li on li.id = ls.lexical_item_id`
		);
		const byKey = new Map(
			dbRows.rows.map((row) => [
				`${row.source_rank}:${row.source_sense_no}`,
				row
			])
		);
		for (const [index, ref] of refs.entries()) {
			const expected = byKey.get(`${ref.rank}:${ref.sense}`);
			const got = resolved[index];
			expect(got).toBeDefined();
			expect(got).toMatchObject({ rank: ref.rank, sense: ref.sense });
			expect(got?.senseId).toBe(expected?.id ?? null);
			expect(got?.lexicalItemId).toBe(expected?.lexical_item_id ?? null);
			expect(got?.lemma).toBe(expected?.lemma ?? null);
		}
	});
});
