/**
 * H-202/H-203 · Catálogo PHaVE y fichas de práctica (content API).
 *
 * Cubre contra la base de tests:
 * - `phave.list()` (H-202/H-203): 288 acepciones importadas, orden rank/sense,
 *   `band = ceil(rank/25)`, `displayVerb`, definición/ejemplo/usage/learnability
 *   contra la PHaVE List oficial; y sin importar → [].
 * - `phave.listPracticeCards()` / `phave.findCardBySenseId()` (H-203): 288
 *   fichas C-08 unidas a `lexical_senses` por (rank, sense, verb); `cardId`
 *   `PHV-<rank3>-<sense>`; campos ahora/ejemplo/now_you; `practice` (contexto
 *   con hueco + `answer` superficial); `acceptedVerbs` (base + partícula marcada
 *   + sinónimos de definición compartida); todas las acepciones de los ítems
 *   PHaVE de `phave-recognition.yaml` tienen ficha.
 * - `getContent()` de la app expone la misma API.
 * - Errores de carga claros y sin volcar fichas.
 *
 * No copia ítems ni claves: lee PHaVE/fichas/YAML en runtime y solo comprueba
 * invariantes; los fixtures van a temporales.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import { phaveBand } from '../../../src/lib/server/modules/content/domain/phave';
import { formatPhaveDefinition } from '../../../src/lib/shared/phave-definition';
import { closeContent, getContent } from '../../../src/lib/server/content';
import {
	PHAVE_JSON,
	REPO_ROOT,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	resetContentTables
} from './helpers';

interface PhaveSenseJson {
	sense: number;
	definition: string;
	example: string;
	usage_pct: number;
}

interface PhaveVerbJson {
	rank: number;
	band: number;
	verb: string;
	senses: PhaveSenseJson[];
}

interface PhaveFileJson {
	verbs: PhaveVerbJson[];
}

function readOfficial(): PhaveFileJson {
	return JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as PhaveFileJson;
}

const CONTENT_DIR = path.join(REPO_ROOT, 'content');
const ENCOUNTERS_DIR = path.join(CONTENT_DIR, 'phave', 'encounters');
const PRACTICE_FILE = path.join(CONTENT_DIR, 'practice', 'phave-practice.yaml');

const tempDirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

function copyEncountersAndPractice(): { encountersDir: string; practiceFile: string } {
	const dir = tempDir('c1-content-h202-');
	const encountersDir = path.join(dir, 'encounters');
	fs.mkdirSync(encountersDir, { recursive: true });
	for (const entry of fs.readdirSync(ENCOUNTERS_DIR)) {
		if (/^band-\d+\.yaml$/.test(entry)) {
			fs.copyFileSync(path.join(ENCOUNTERS_DIR, entry), path.join(encountersDir, entry));
		}
	}
	const practiceFile = path.join(dir, 'phave-practice.yaml');
	fs.copyFileSync(PRACTICE_FILE, practiceFile);
	return { encountersDir, practiceFile };
}

function parsePractice(file: string): { items: Array<Record<string, unknown>> } {
	return YAML.parse(fs.readFileSync(file, 'utf8')) as { items: Array<Record<string, unknown>> };
}

function writePractice(file: string, doc: { items: Array<Record<string, unknown>> }): void {
	fs.writeFileSync(file, YAML.stringify(doc));
}

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		// Deja la base de tests como baseline para archivos posteriores (p. ej. R1
		// #190): PHaVE importada + release registrada, igual que `content:import
		// phave`. Así este archivo no depende del orden de la suite.
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContent();
		await closeContentTest();
		for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('H-202/H-203 · catálogo PHaVE (`phave.list`)', () => {
	it('sin PHaVE importada: lista vacía, sin fichas y findCardBySenseId null', async () => {
		const service = contentService();
		expect(await service.phave.list()).toEqual([]);
		expect(await service.phave.listPracticeCards()).toEqual([]);
		expect(await service.phave.findCardBySenseId(randomUUID())).toBeNull();
	});

	it('con PHaVE importada: 288 acepciones ordenadas por rank y sense, con banda, forma, definición y ejemplo oficiales', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const service = contentService();
		const list = await service.phave.list();
		const official = readOfficial();
		const expected: Array<{
			rank: number;
			sense: number;
			verb: string;
			band: number;
			definition: string;
			example: string;
			usagePct: number;
		}> = official.verbs.flatMap((verb) =>
			verb.senses.map((sense) => ({
				rank: verb.rank,
				sense: sense.sense,
				verb: verb.verb,
				band: phaveBand(verb.rank),
				definition: sense.definition,
				example: sense.example,
				usagePct: sense.usage_pct
			}))
		);
		expect(list).toHaveLength(expected.length);
		expect(list).toHaveLength(288);
		expect(list).toHaveLength(official.verbs.reduce((n, verb) => n + verb.senses.length, 0));

		// Orden estable rank ascendente y, dentro, sense ascendente.
		for (let i = 1; i < list.length; i += 1) {
			const previous = list[i - 1]!;
			const current = list[i]!;
			expect(previous.rank < current.rank || (previous.rank === current.rank && previous.sense < current.sense)).toBe(true);
		}

		const byKey = new Map(expected.map((entry) => [`${entry.rank}:${entry.sense}`, entry]));
		const markerPattern = /\(\+\s*([A-Za-z]+)\)/;
		let markerCount = 0;
		const seenSenseIds = new Set<string>();
		const seenKeys = new Set<string>();
		for (const sense of list) {
			const reference = byKey.get(`${sense.rank}:${sense.sense}`);
			expect(reference).toBeDefined();
			expect(sense.verb).toBe(reference!.verb);
			expect(sense.lemma).toBe(reference!.verb);
			expect(sense.band).toBe(reference!.band);
			expect(sense.definition).toBe(formatPhaveDefinition(reference!.definition));
			expect(sense.example).toBe(reference!.example);
			expect(sense.usagePct).toBe(reference!.usagePct);
			expect(sense.learnability).toBeNull();
			expect(typeof sense.senseId).toBe('string');
			expect(sense.senseId.length).toBeGreaterThan(0);
			expect(typeof sense.lexicalItemId).toBe('string');
			seenSenseIds.add(sense.senseId);
			seenKeys.add(`${sense.rank}:${sense.sense}`);

			const marker = reference!.definition.match(markerPattern)?.[1] ?? null;
			if (marker) {
				markerCount += 1;
				expect(sense.displayVerb).toBe(`${reference!.verb} ${marker.toLowerCase()}`);
			} else {
				expect(sense.displayVerb).toBe(reference!.verb);
			}
		}
		expect(seenSenseIds.size).toBe(288);
		expect(seenKeys.size).toBe(288);
		// La lista oficial solo marca partícula "(+ X)" en 13 acepciones (14 si se cuenta "(+ well/badly)").
		expect(markerCount).toBe(13);
	});

	it('`getContent()` de la app expone el mismo catálogo y las mismas fichas', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const app = getContent();
		const appList = await app.phave.list();
		expect(appList).toHaveLength(288);
		const appCards = await app.phave.listPracticeCards();
		expect(appCards).toHaveLength(288);
		const service = contentService();
		const list = await service.phave.list();
		expect(appList.map((sense) => sense.senseId)).toEqual(list.map((sense) => sense.senseId));
		expect(appList[0]).toMatchObject({
			rank: list[0]!.rank,
			sense: list[0]!.sense,
			verb: list[0]!.verb,
			band: list[0]!.band,
			definition: list[0]!.definition,
			example: list[0]!.example
		});
		expect(appCards[0]?.senseId).toBe(appList[0]?.senseId);
	});
});

describe('H-203 · fichas C-08 (`listPracticeCards` / `findCardBySenseId`)', () => {
	it('288 fichas unidas a lexical_senses; cardId, campos y coherencia con la PHaVE List', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const service = contentService();
		const [list, cards] = await Promise.all([
			service.phave.list(),
			service.phave.listPracticeCards()
		]);
		const official = readOfficial();
		const examples = new Map<string, string>(
			official.verbs.flatMap((verb) =>
				verb.senses.map((sense) => [`${verb.rank}:${sense.sense}`, sense.example] as const)
			)
		);
		const senseByKey = new Map<string, (typeof list)[number]>(
			list.map((sense) => [`${sense.rank}:${sense.sense}`, sense] as const)
		);
		const senseIds = new Set(list.map((sense) => sense.senseId));

		expect(cards).toHaveLength(288);
		const seenCards = new Set<string>();
		for (let i = 0; i < cards.length; i += 1) {
			const card = cards[i]!;
			const key = `${card.rank}:${card.sense}`;
			const sense = senseByKey.get(key);
			expect(sense).toBeDefined();
			expect(card.senseId).toBe(sense!.senseId);
			expect(senseIds.has(card.senseId)).toBe(true);
			expect(card.cardId).toBe(
				`PHV-${String(card.rank).padStart(3, '0')}-${card.sense}`
			);
			expect(seenCards.has(card.cardId)).toBe(false);
			seenCards.add(card.cardId);
			expect(card.form).toBe(sense!.verb);
			expect(card.band).toBe(sense!.band);
			expect(card.definition.trim().length).toBeGreaterThan(0);
			expect(card.definitionList).toBe(sense!.definition);
			expect(card.exampleContext).toBe(examples.get(key));
			expect(card.exampleOtherRegister.trim().length).toBeGreaterThan(0);
			expect(card.usagePct).toBe(sense!.usagePct);
			if (i > 0) {
				const previous = cards[i - 1]!;
				expect(previous.rank < card.rank || (previous.rank === card.rank && previous.sense < card.sense)).toBe(true);
			}

			// now_you: un solo hueco ____; gap y lemas base no vacíos.
			expect((card.nowYou.sentence.match(/____/g) ?? []).length).toBe(1);
			expect(['full', 'verb_only']).toContain(card.nowYou.gap);
			expect(card.nowYou.acceptedLemmas.length).toBeGreaterThan(0);
			const baseVerb = card.form.split(' ')[0]!;
			expect(card.nowYou.acceptedLemmas[0]).toBe(
				card.nowYou.gap === 'full' ? card.form : baseVerb
			);

			// practice: un hueco, respuesta superficial y lema base coherentes.
			expect((card.practice.sentence.match(/____/g) ?? []).length).toBe(1);
			expect(card.practice.answer.trim().length).toBeGreaterThan(0);
			expect(['full', 'verb_only']).toContain(card.practice.gap);
			expect(card.practice.lemmas.length).toBeGreaterThan(0);
			expect(['phave_example', 'now_you']).toContain(card.practice.source);
			if (card.practice.source === 'phave_example') {
				// El hueco relleno con la respuesta reproduce el ejemplo oficial (forma superficial).
				expect(card.practice.sentence.replace('____', card.practice.answer)).toBe(
					card.exampleContext
				);
				expect(card.practice.answer.split(/\s+/)).toHaveLength(2);
			} else {
				// Frase now_you de la ficha; la partícula queda visible solo en verb_only.
				expect(card.practice.sentence).toBe(card.nowYou.sentence);
				if (card.practice.gap === 'full') {
					expect(card.practice.answer.split(/\s+/).pop()).toBe(
						card.form.split(' ')[1]
					);
				} else {
					expect(card.practice.answer.split(/\s+/)).toHaveLength(1);
				}
			}

			// acceptedVerbs: base + partícula marcada "(+ X)" si existe.
			expect(card.acceptedVerbs).toContain(card.form);
			const marker = card.definition.match(/\(\+\s*([A-Za-z]+)\)/)?.[1] ?? null;
			if (marker) {
				expect(card.acceptedVerbs).toContain(`${card.form} ${marker.toLowerCase()}`);
			}
		}
		expect(seenCards.size).toBe(288);

		// acceptedVerbs incluye sinónimos de definición sencilla compartida.
		const normalize = (value: string) =>
			value
				.toLowerCase()
				.replace(/\([^)]*\)/g, ' ')
				.replace(/[^a-z0-9 ]/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();
		const byDefinition = new Map<string, string[]>();
		for (const card of cards) {
			const defKey = normalize(card.definition);
			const forms = byDefinition.get(defKey) ?? [];
			forms.push(card.form);
			byDefinition.set(defKey, forms);
		}
		const sharedGroups = [...byDefinition.values()].filter((forms) => new Set(forms).size > 1);
		expect(sharedGroups.length).toBe(4);
		for (const card of cards) {
			for (const sibling of byDefinition.get(normalize(card.definition)) ?? []) {
				expect(card.acceptedVerbs).toContain(sibling);
			}
		}

		// La práctica cubre las 288: 271 derivadas del ejemplo oficial y 17 de now_you.
		expect(cards.filter((card) => card.practice.source === 'phave_example')).toHaveLength(271);
		expect(cards.filter((card) => card.practice.source === 'now_you')).toHaveLength(17);
		expect(cards.filter((card) => card.practice.gap === 'verb_only')).toHaveLength(5);
		expect(cards.filter((card) => card.practice.gap === 'full')).toHaveLength(283);
	});

	it('findCardBySenseId resuelve por senseId (y null si no existe); los ítems PHaVE del placement tienen ficha', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		const service = contentService();
		const cards = await service.phave.listPracticeCards();
		for (const index of [0, 1, 41, 100, 143, 144, 287]) {
			const card = cards[index]!;
			const found = await service.phave.findCardBySenseId(card.senseId);
			expect(found).toEqual(card);
		}
		expect(await service.phave.findCardBySenseId(randomUUID())).toBeNull();

		// Los 20 ítems de reconocimiento PHaVE (H-106) apuntan a acepciones con ficha.
		const recognition = YAML.parse(
			fs.readFileSync(path.join(CONTENT_DIR, 'placement', 'phave-recognition.yaml'), 'utf8')
		) as { items: Array<{ rank: number; sense: number }> };
		const refs = recognition.items.map((item) => ({ rank: item.rank, sense: item.sense }));
		const resolved = await service.phave.resolveSenses(refs);
		expect(resolved).toHaveLength(20);
		for (const sense of resolved) {
			expect(sense.senseId).not.toBeNull();
			const card = await service.phave.findCardBySenseId(sense.senseId!);
			expect(card).not.toBeNull();
			expect(card!.rank).toBe(sense.rank);
			expect(card!.sense).toBe(sense.sense);
		}
	});

	it('errores de carga: ficha con forma inesperada o práctica incompleta fallan sin volcar contenido', async () => {
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });

		// Ficha C-08 malformada: el error nombra archivo y número de problemas, no valores.
		const badCard = copyEncountersAndPractice();
		const band1 = path.join(badCard.encountersDir, 'band-1.yaml');
		const bandDoc = YAML.parse(fs.readFileSync(band1, 'utf8')) as {
			cards: Array<Record<string, unknown>>;
		};
		delete bandDoc.cards[0]!.now_you;
		fs.writeFileSync(band1, YAML.stringify(bandDoc));
		const badService = createContentFor(db, { encountersDir: badCard.encountersDir });
		await expect(badService.phave.listPracticeCards()).rejects.toThrow(
			/^content\/phave\/encounters\/band-1\.yaml: forma inesperada \(\d+ problema\(s\)\)$/
		);

		// Falta una entrada de práctica: error con el número, no con la ficha.
		const missingPractice = copyEncountersAndPractice();
		const practice = parsePractice(missingPractice.practiceFile);
		practice.items.pop();
		writePractice(missingPractice.practiceFile, practice);
		const missingService = createContentFor(db, {
			encountersDir: missingPractice.encountersDir,
			practiceFile: missingPractice.practiceFile
		});
		await expect(missingService.phave.listPracticeCards()).rejects.toThrow(
			/^content\/practice\/phave-practice\.yaml: faltan \d+ entrada\(s\) de práctica$/
		);

		// La práctica no depende de la BD para fallar; el catálogo (DB) sigue bien.
		expect(await contentService().phave.list()).toHaveLength(288);
	});
});
