/**
 * H-203 Â· Contenido de prÃ¡ctica (C-08 + `content/practice/phave-practice.yaml`).
 *
 * Sin BD. Lee en runtime `content/phave/encounters/band-*.yaml`,
 * `content/practice/phave-practice.yaml` y la PHaVE List oficial; los fixtures
 * mutan copias temporales. No copia Ã­tems ni claves a este archivo.
 *
 * Cubre:
 * - C-08: 288 fichas (una por acepciÃ³n PHaVE), `id` `PHV-<rank3>-<sense>`,
 *   coherencia form/rank/sense/band, `example_context` = ejemplo oficial,
 *   `now_you` con un hueco y lemas base; todas las acepciones de
 *   `phave-recognition.yaml` tienen ficha (no hace falta fallback).
 * - PrÃ¡ctica: 288 entradas con un hueco `____`; 271 derivadas del ejemplo
 *   oficial (respuesta = forma superficial; reconstruye el ejemplo; 13 con
 *   partÃ­cula marcada visible tras el hueco) y 17 de `now_you` (verbos
 *   separables; 5 con `gap: verb_only`); `lemmas` = lema base.
 * - Validador: reglas deterministas y mensajes exactos para respuesta que no
 *   reconstruye el ejemplo, hueco ausente/doble, gap incorrecto, partÃ­cula
 *   marcada oculta, lemas, banda/verbo, duplicados y cobertura.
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
	type ContentValidationError
} from '../../../src/lib/server/modules/content/infrastructure/validate';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const PHAVE_JSON = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../docs/referencias/phave/phave-list-2014.json'
);
const ENCOUNTERS_DIR = path.join(CONTENT_DIR, 'phave', 'encounters');
const PRACTICE_REL = 'practice/phave-practice.yaml';
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface RefSense {
	sense: number;
	definition: string;
	example: string;
}
interface RefVerb {
	rank: number;
	band: number;
	verb: string;
	senses: RefSense[];
}
interface RefFile {
	verbs: RefVerb[];
}
interface Card {
	id: string;
	form: string;
	sense: number;
	rank: number;
	band: number;
	definition: string;
	definition_list: string;
	example_context: string;
	example_other_register: string;
	now_you: { sentence: string; gap: 'full' | 'verb_only'; accepted_lemmas: string[] };
}
interface PracticeItem {
	verb: string;
	sense: number;
	rank: number;
	band: number;
	context: string;
	answer: string;
	gap: 'full' | 'verb_only';
	lemmas: string[];
	source: 'phave_example' | 'now_you';
}
interface PracticeDoc {
	version: string;
	status: string;
	validated_by?: string;
	validated_at?: string;
	source_list?: string;
	citation?: string;
	license?: string;
	items: PracticeItem[];
}

function readRef(): RefFile {
	return JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as RefFile;
}

function readCards(): Card[] {
	const cards: Card[] = [];
	for (const band of [1, 2, 3, 4, 5, 6]) {
		const doc = YAML.parse(
			fs.readFileSync(path.join(ENCOUNTERS_DIR, `band-${band}.yaml`), 'utf8')
		) as { cards: Card[] };
		cards.push(...doc.cards);
	}
	return cards;
}

function readPractice(dir = CONTENT_DIR): PracticeDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, PRACTICE_REL), 'utf8')) as PracticeDoc;
}

function writePractice(dir: string, doc: PracticeDoc): void {
	fs.writeFileSync(path.join(dir, PRACTICE_REL), YAML.stringify(doc));
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal solo lo que valida content:validate. */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h203-');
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
	// H-305: C-07 (marcos, estructuras y patrones).
	fs.mkdirSync(path.join(dir, 'functions'), { recursive: true });
	fs.mkdirSync(path.join(dir, 'grammar'), { recursive: true });
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'functions', 'frames.yaml'),
		path.join(dir, 'functions', 'frames.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'grammar', 'structures.yaml'),
		path.join(dir, 'grammar', 'structures.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'grammar', 'patterns.yaml'),
		path.join(dir, 'grammar', 'patterns.yaml')
	);
	return dir;
}

function errorsFor(result: { errors: ContentValidationError[] }, itemId: string) {
	return result.errors.filter(
		(error) => error.file.replace(/\\/g, '/').endsWith(PRACTICE_REL) && error.itemId === itemId
	);
}

function itemId(item: PracticeItem): string {
	return `${item.verb}#${item.sense}`;
}

function messagesFor(result: { errors: ContentValidationError[] }, id: string): string[] {
	return errorsFor(result, id).map((error) => error.message);
}

describe('H-203 Â· contenido de prÃ¡ctica actual', () => {
	it('el content/ actual valida (81 archivos: 27 base/C-07 + 50 H-410 + 2 H-304 + 1 H-411) y las fichas C-08 cubren las 288 acepciones', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(result.filesChecked).toContain('content/practice/phave-practice.yaml');
		expect(result.filesChecked).toContain('content/placement/phave-recognition.yaml');
		expect(result.filesChecked).toContain('content/phave/encounters/band-1.yaml');
		expect(result.filesChecked).toContain('content/phave/encounters/band-6.yaml');
		expect(result.filesChecked).toContain('content/notifications/n-l1-reminder.yaml');
		expect(result.filesChecked).toContain('content/notifications/weekly-review.yaml');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.es.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.es.md');

		const official = readRef();
		const refByKey = new Map(
			official.verbs.flatMap((verb) =>
				verb.senses.map(
					(sense) =>
						[
							`${verb.rank}:${sense.sense}`,
							{ verb: verb.verb, band: verb.band, definition: sense.definition, example: sense.example }
						] as const
				)
			)
		);
		const cards = readCards();
		expect(cards).toHaveLength(288);
		expect(new Set(cards.map((card) => card.id)).size).toBe(288);
		expect(new Set(cards.map((card) => `${card.rank}:${card.sense}`)).size).toBe(288);
		let verbOnly = 0;
		for (const card of cards) {
			const reference = refByKey.get(`${card.rank}:${card.sense}`);
			expect(reference).toBeDefined();
			expect(card.id).toBe(`PHV-${String(card.rank).padStart(3, '0')}-${card.sense}`);
			expect(card.form).toBe(reference!.verb);
			expect(card.band).toBe(reference!.band);
			expect(card.definition.trim().length).toBeGreaterThan(0);
			expect(card.definition_list).toBe(reference!.definition);
			expect(card.example_context).toBe(reference!.example);
			expect(card.example_other_register.trim().length).toBeGreaterThan(0);
			expect((card.now_you.sentence.match(/____/g) ?? []).length).toBe(1);
			expect(['full', 'verb_only']).toContain(card.now_you.gap);
			expect(card.now_you.accepted_lemmas).toHaveLength(1);
			const firstWord = card.form.split(' ')[0]!;
			expect(card.now_you.accepted_lemmas[0]).toBe(
				card.now_you.gap === 'full' ? card.form : firstWord
			);
			if (card.now_you.gap === 'verb_only') {
				verbOnly += 1;
				const particle = card.form.split(' ')[1]!;
				expect(new RegExp(`\\b${particle}\\b`, 'i').test(card.now_you.sentence)).toBe(true);
			}
		}
		expect(verbOnly).toBe(6);

		// Todas las acepciones PHaVE del reconocimiento (20) tienen ficha: no falta fallback.
		const recognition = YAML.parse(
			fs.readFileSync(path.join(CONTENT_DIR, 'placement', 'phave-recognition.yaml'), 'utf8')
		) as { items: Array<{ rank: number; sense: number }> };
		expect(recognition.items).toHaveLength(20);
		for (const item of recognition.items) {
			expect(cards.some((card) => card.rank === item.rank && card.sense === item.sense)).toBe(true);
		}

		// 13 definiciones sencillas marcan partÃ­cula "(+ X)" (14 si se cuenta "(+ well/badly)");
		// 4 grupos comparten definiciÃ³n sencilla.
		const markerPattern = /\(\+\s*([A-Za-z]+)\)/;
		expect(cards.filter((card) => markerPattern.test(card.definition))).toHaveLength(13);
		const normalize = (value: string) =>
			value
				.toLowerCase()
				.replace(/\([^)]*\)/g, ' ')
				.replace(/[^a-z0-9 ]/g, ' ')
				.replace(/\s+/g, ' ')
				.trim();
		const byDefinition = new Map<string, Set<string>>();
		for (const card of cards) {
			const key = normalize(card.definition);
			const forms = byDefinition.get(key) ?? new Set<string>();
			forms.add(card.form);
			byDefinition.set(key, forms);
		}
		expect([...byDefinition.values()].filter((forms) => forms.size > 1)).toHaveLength(4);
	});

	it('practice/phave-practice.yaml: 288 entradas, una por acepciÃ³n, con hueco Ãºnico y respuesta superficial', () => {
		const doc = readPractice();
		expect(doc.version).toBe('1.0.0');
		expect(doc.status).toBe('validated');
		expect(doc.source_list).toBe('phave-list-2014');
		expect(doc.items).toHaveLength(288);
		const official = readRef();
		const examples = new Map<string, string>(
			official.verbs.flatMap((verb) =>
				verb.senses.map((sense) => [`${verb.rank}:${sense.sense}`, sense.example] as const)
			)
		);
		const cards = new Map<string, Card>(
			readCards().map((card) => [`${card.form}#${card.sense}`, card] as const)
		);
		const seen = new Set<string>();
		let exampleItems = 0;
		let nowYouItems = 0;
		let fullItems = 0;
		let verbOnlyItems = 0;
		for (const item of doc.items) {
			const key = `${item.rank}:${item.sense}`;
			expect(seen.has(key)).toBe(false);
			seen.add(key);
			expect(item.band).toBe(Math.ceil(item.rank / 25));
			expect((item.context.match(/____/g) ?? []).length).toBe(1);
			expect(item.answer.trim().length).toBeGreaterThan(0);
			expect(item.answer.includes('____')).toBe(false);
			expect(['full', 'verb_only']).toContain(item.gap);
			expect(item.lemmas.length).toBeGreaterThan(0);
			if (item.source === 'phave_example') {
				exampleItems += 1;
				expect(item.gap).toBe('full');
				expect(item.context.replace('____', item.answer)).toBe(examples.get(key));
				expect(item.answer.split(/\s+/)).toHaveLength(2);
				expect(item.lemmas).toEqual([item.verb]);
			} else {
				nowYouItems += 1;
				const card = cards.get(`${item.verb}#${item.sense}`);
				expect(card).toBeDefined();
				expect(item.context).toBe(card!.now_you.sentence);
				if (item.gap === 'full') {
					fullItems += 1;
					expect(item.answer.split(/\s+/).pop()).toBe(item.verb.split(' ')[1]);
					expect(item.lemmas).toEqual([item.verb]);
				} else {
					verbOnlyItems += 1;
					expect(item.answer.split(/\s+/)).toHaveLength(1);
					expect(item.lemmas).toEqual([item.verb.split(' ')[0]]);
					const particle = item.verb.split(' ')[1]!;
					const afterGap = item.context.split('____')[1] ?? '';
					expect(new RegExp(`\\b${particle}\\b`, 'i').test(afterGap)).toBe(true);
				}
			}
		}
		expect(seen.size).toBe(288);
		expect(exampleItems).toBe(271);
		expect(nowYouItems).toBe(17);
		expect(fullItems).toBe(12);
		expect(verbOnlyItems).toBe(5);
		expect(doc.items.filter((item) => item.gap === 'full')).toHaveLength(283);
	});

	it('la pista de Fill in the Blanks se deriva de la respuesta superficial (no del lema base)', () => {
		const doc = readPractice();
		const derivedHint = (item: PracticeItem) =>
			item.answer
				.split(/\s+/)
				.map((word) => `${word[0]!.toLowerCase()}â€¦`)
				.join(' ');
		// Al menos una entrada por fuente tiene respuesta flexionada (respuesta â‰  lema base):
		// la pista debe salir de `answer`.
		const exampleItems = doc.items.filter((item) => item.source === 'phave_example');
		expect(exampleItems.some((item) => item.answer.toLowerCase() !== item.verb)).toBe(true);
		for (const item of doc.items) {
			const hint = derivedHint(item);
			expect(hint.length).toBeGreaterThan(0);
			// La pista nunca es la palabra completa cuando la respuesta es de una letra.
			expect(hint).not.toBe(item.answer.toLowerCase());
		}
	});
});

describe('H-203 Â· validador de practice (mensajes deterministas)', () => {
	it('respuesta que no reconstruye el ejemplo oficial', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const item = doc.items.find((candidate) => candidate.source === 'phave_example')!;
		item.answer = `${item.answer}x`;
		writePractice(dir, doc);
		const result = validateContentDir(dir);
		expect(result.errors.length).toBeGreaterThan(0);
		expect(messagesFor(result, itemId(item))).toContain(
			'context/answer: inserting the answer into the gap must reproduce the PHaVE example of this sense'
		);
	});

	it('contexto sin hueco o con dos huecos', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const item = doc.items.find((candidate) => candidate.source === 'phave_example')!;
		item.context = item.context.replace('____', '');
		writePractice(dir, doc);
		expect(messagesFor(validateContentDir(dir), itemId(item))).toContain(
			'context: must contain exactly one gap "____"'
		);

		const dir2 = copyValidatedContent();
		const doc2 = readPractice(dir2);
		const item2 = doc2.items.find((candidate) => candidate.source === 'phave_example')!;
		item2.context = item2.context.replace('____', '____ ____');
		writePractice(dir2, doc2);
		expect(messagesFor(validateContentDir(dir2), itemId(item2))).toContain(
			'context: must contain exactly one gap "____"'
		);
	});

	it('gap incorrecto, lemas y partÃ­cula marcada que debe quedar visible', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const item = doc.items.find((candidate) => candidate.source === 'phave_example')!;
		item.gap = 'verb_only';
		item.lemmas = ['zzz'];
		writePractice(dir, doc);
		const messages = messagesFor(validateContentDir(dir), itemId(item));
		expect(messages).toContain('gap: must be "full" for entries derived from the PHaVE example');
		expect(messages).toContain(`lemmas: must be ["${item.verb}"]`);

		// AcepciÃ³n con partÃ­cula marcada "(+ X)": si X no queda visible tras el hueco, falla.
		const referenceByKey = new Map(
			readRef().verbs.flatMap((verb) =>
				verb.senses.map(
					(sense) => [`${verb.rank}:${sense.sense}`, sense.definition] as const
				)
			)
		);
		const markerItem = doc.items.find(
			(candidate) =>
				candidate.source === 'phave_example' &&
				/\(\+\s*([A-Za-z]+)\)/.test(
					referenceByKey.get(`${candidate.rank}:${candidate.sense}`) ?? ''
				)
		)!;
		expect(markerItem).toBeDefined();
		const marker = markerItem.context
			.split('____')[1]!
			.trim()
			.split(/\s+/)[0]!
			.toLowerCase();
		markerItem.context = markerItem.context.replace(
			new RegExp(`____\\s+${marker}\\b`, 'i'),
			'____'
		);
		writePractice(dir, doc);
		const markerMessages = messagesFor(validateContentDir(dir), itemId(markerItem));
		expect(
			markerMessages.some((message) =>
				message.startsWith(`context: the particle "${marker}" marked by PHaVE must stay visible`)
			)
		).toBe(true);
	});

	it('entradas now_you: gap full sin partÃ­cula, verb_only que no es forma del verbo y lemas', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const fullItem = doc.items.find(
			(candidate) => candidate.source === 'now_you' && candidate.gap === 'full'
		)!;
		fullItem.answer = fullItem.verb.split(' ')[0]!;
		writePractice(dir, doc);
		const fullMessages = messagesFor(validateContentDir(dir), itemId(fullItem));
		expect(
			fullMessages.some((message) =>
				message.startsWith('answer: with gap "full" it must end with the base particle')
			)
		).toBe(true);

		const dir2 = copyValidatedContent();
		const doc2 = readPractice(dir2);
		const verbOnlyItem = doc2.items.find(
			(candidate) => candidate.source === 'now_you' && candidate.gap === 'verb_only'
		)!;
		verbOnlyItem.answer = 'zzz';
		verbOnlyItem.lemmas = [verbOnlyItem.verb];
		writePractice(dir2, doc2);
		const verbOnlyMessages = messagesFor(validateContentDir(dir2), itemId(verbOnlyItem));
		expect(verbOnlyMessages).toContain(
			`answer: "zzz" is not a form of "${verbOnlyItem.verb.split(' ')[0]}"`
		);
		expect(verbOnlyMessages).toContain(
			`lemmas: with gap "verb_only" it must be ["${verbOnlyItem.verb.split(' ')[0]}"]`
		);
	});

	it('cobertura: falta una entrada o hay una duplicada', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		doc.items.pop();
		writePractice(dir, doc);
		const missing = validateContentDir(dir);
		expect(missing.errors.some((error) => error.file.endsWith(PRACTICE_REL))).toBe(true);
		expect(missing.errors.some((error) => error.message === 'items: expected 288 entries (one per PHaVE sense), found 287')).toBe(true);

		const dir2 = copyValidatedContent();
		const doc2 = readPractice(dir2);
		doc2.items[1] = { ...doc2.items[0]! };
		writePractice(dir2, doc2);
		const duplicated = validateContentDir(dir2);
		expect(duplicated.errors.some((error) => error.message === 'items: duplicate entry for the same PHaVE sense')).toBe(true);
		expect(duplicated.errors.some((error) => error.message === 'items: missing entries for 1 PHaVE sense(s)')).toBe(true);
	});

	it('verb/rank/band incoherentes con la PHaVE List y metadatos obligatorios', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const item = doc.items[0]!;
		item.verb = 'zzz';
		item.band = 6;
		doc.source_list = 'otra-lista';
		writePractice(dir, doc);
		const messages = messagesFor(validateContentDir(dir), itemId(item));
		expect(messages.some((message) => message.startsWith('verb: must be the PHaVE verb at rank'))).toBe(true);
		expect(
			messages.some((message) =>
				message.startsWith(`band: must be ${Math.ceil(item.rank / 25)} for rank ${item.rank}`)
			)
		).toBe(true);
		const fileErrors = validateContentDir(dir).errors.filter(
			(error) => error.itemId === null && error.file.endsWith(PRACTICE_REL)
		);
		expect(fileErrors.map((error) => error.message)).toContain('source_list: must be "phave-list-2014"');
	});

	it('formato de error estable: <ruta> Â· <id> Â· <mensaje>', () => {
		const dir = copyValidatedContent();
		const doc = readPractice(dir);
		const item = doc.items.find((candidate) => candidate.source === 'phave_example')!;
		item.context = item.context.replace('____', '');
		writePractice(dir, doc);
		const error = errorsFor(validateContentDir(dir), itemId(item))[0]!;
		expect(formatContentValidationError(error)).toBe(
			`${error.file} Â· ${itemId(item)} Â· context: must contain exactly one gap "____"`
		);
	});
});


