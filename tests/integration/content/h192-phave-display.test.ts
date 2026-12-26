/**
 * #191/#192 · PHaVE de reconocimiento: forma a mostrar (`display_verb`) y reglas
 * deterministas de `content:validate`.
 *
 * Los ítems y claves NO se copian a este archivo: se leen en runtime de
 * `content/placement/phave-recognition.yaml` y de la PHaVE List oficial
 * (`docs/referencias/phave/phave-list-2014.json`); los fixtures se construyen
 * mutando una copia temporal. Sin BD.
 *
 * Reglas que se ejercitan:
 * - `verb` = verbo PHaVE base de 2 palabras, coherente con `(rank, verb, sense, band)`;
 * - `display_verb` opcional = `verb` + 1 partícula; obligatorio si la acepción
 *   PHaVE lleva marcador `(+ X)` (p. ej. `(+ with)`), y la frase debe usar la
 *   forma completa; prohibido si la acepción no tiene marcador;
 * - la frase no puede usar una partícula extra no mostrada; las preposiciones
 *   normales declaradas (p. ej. `to`, `by`, `in`) quedan exentas;
 * - 4 opciones únicas, 3 distractores definiciones PHaVE de la misma banda,
 *   sin fórmulas de exclamación ("Said to …", "!"), sin filtrar la clave en
 *   campos visibles, answer en rango.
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
const PHAVE_FILE = 'placement/phave-recognition.yaml';
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface PhaveItem {
	id: string;
	verb: string;
	display_verb?: string;
	sense: number;
	rank: number;
	band: number;
	context: string;
	options: string[];
	answer: number;
	status: string;
}

interface PhaveDoc {
	version: string;
	status: string;
	validated_by?: string;
	validated_at?: string;
	instructions?: string;
	items: PhaveItem[];
	[key: string]: unknown;
}

interface RefSense {
	sense: number;
	definition: string;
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

function readRef(): RefFile {
	return JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as RefFile;
}

function readDoc(dir: string): PhaveDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, PHAVE_FILE), 'utf8')) as PhaveDoc;
}

function writeDoc(dir: string, doc: PhaveDoc): void {
	fs.writeFileSync(path.join(dir, PHAVE_FILE), YAML.stringify(doc));
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal solo lo que valida content:validate. */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h192-');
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

function validate(dir: string): ContentValidationError[] {
	return validateContentDir(dir).errors;
}

function hits(errors: ContentValidationError[], itemId: string): ContentValidationError[] {
	return errors.filter(
		(error) => error.file.replace(/\\/g, '/').includes('phave-recognition.yaml') && error.itemId === itemId
	);
}

/** Mutación sobre una copia temporal del YAML. */
function mutate(change: (doc: PhaveDoc) => void): string {
	const dir = copyValidatedContent();
	const doc = readDoc(dir);
	change(doc);
	writeDoc(dir, doc);
	return dir;
}

function normalizeDef(value: string): string {
	return value
		.toLowerCase()
		.replace(/\([^)]*\)/g, ' ')
		.replace(/[^a-z0-9 ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Partícula marcada en una definición PHaVE: `(+ with)` → `with`. */
function markerOf(definition: string): string | null {
	const match = definition.match(/\(\+\s*([A-Za-z]+)\)/);
	return match?.[1] ? match[1].toLowerCase() : null;
}

function refForItem(ref: RefFile, item: PhaveItem): { verb: RefVerb; marker: string | null } {
	const verb = ref.verbs.find((candidate) => candidate.rank === item.rank);
	if (!verb) throw new Error(`El ítem ${item.id} no tiene verbo en la PHaVE List`);
	const sense = verb.senses.find((candidate) => candidate.sense === item.sense);
	if (!sense) throw new Error(`El ítem ${item.id} no tiene acepción en la PHaVE List`);
	return { verb, marker: markerOf(sense.definition) };
}

function itemById(doc: PhaveDoc, id: string): PhaveItem {
	const item = doc.items.find((candidate) => candidate.id === id);
	if (!item) throw new Error(`No se encontró el ítem ${id}`);
	return item;
}

function firstDisplayItem(doc: PhaveDoc): PhaveItem {
	const item = doc.items.find((candidate) => candidate.display_verb !== undefined);
	if (!item) throw new Error('El banco debe tener al menos un ítem con display_verb');
	return item;
}

function firstPlainItem(doc: PhaveDoc): PhaveItem {
	const item = doc.items.find((candidate) => candidate.display_verb === undefined);
	if (!item) throw new Error('El banco debe tener ítems sin display_verb');
	return item;
}

/** Ítem sin display_verb cuya partícula aparece una sola vez en la frase. */
function itemWithUniqueParticle(doc: PhaveDoc): { item: PhaveItem; particle: string } {
	for (const item of doc.items) {
		if (item.display_verb !== undefined) continue;
		const particle = item.verb.split(/\s+/)[1] ?? '';
		if (!particle) continue;
		const matches = item.context.match(new RegExp(`\\b${particle}\\b`, 'gi')) ?? [];
		if (matches.length === 1) return { item, particle };
	}
	throw new Error('No hay ítem sin display_verb con partícula única en la frase');
}

describe('#191/#192 · PHaVE de reconocimiento (YAML v1.1.0)', () => {
	it('el banco actual valida y coincide con la PHaVE List (verb/sense/rank/band)', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toContain('content/placement/phave-recognition.yaml');

		const doc = readDoc(CONTENT_DIR);
		const ref = readRef();
		expect(doc.version).toBe('1.1.0');
		expect(doc.status).toBe('validated');
		expect(typeof doc.validated_by).toBe('string');
		expect(typeof doc.validated_at).toBe('string');
		expect(doc.items).toHaveLength(20);
		expect(new Set(doc.items.map((item) => item.id)).size).toBe(20);

		const perBand = new Map<number, number>();
		const perAnswer = new Map<number, number>();
		for (const item of doc.items) {
			perBand.set(item.band, (perBand.get(item.band) ?? 0) + 1);
			perAnswer.set(item.answer, (perAnswer.get(item.answer) ?? 0) + 1);
			expect(item.status).toBe('validated');
			expect(item.options).toHaveLength(4);
			expect(new Set(item.options.map(normalizeDef)).size).toBe(4);
			expect(Number.isInteger(item.answer)).toBe(true);
			expect(item.answer).toBeGreaterThanOrEqual(0);
			expect(item.answer).toBeLessThan(4);

			const { verb, marker } = refForItem(ref, item);
			expect(verb.verb, `${item.id}: verb de 2 palabras de la PHaVE List`).toBe(item.verb);
			expect(verb.verb.split(/\s+/)).toHaveLength(2);
			expect(item.band, `${item.id}: banda = ceil(rank/25)`).toBe(Math.ceil(item.rank / 25));
			expect(verb.band).toBe(Math.ceil(verb.rank / 25));

			// display_verb: exactamente en las acepciones con marcador "(+ X)".
			if (marker) {
				expect(item.display_verb, `${item.id}: display_verb obligatorio`).toBe(
					`${item.verb} ${marker}`
				);
				// La frase usa la forma completa (partícula + marcador contiguos).
				const baseParticle = item.verb.split(/\s+/)[1] ?? '';
				const fullForm = new RegExp(`\\b${baseParticle}\\s+${marker}\\b`, 'i');
				expect(fullForm.test(item.context), `${item.id}: la frase usa la forma completa`).toBe(
					true
				);
			} else {
				expect(item.display_verb, `${item.id}: sin marcador no hay display_verb`).toBeUndefined();
			}
		}
		expect(perBand.get(1)).toBe(10);
		expect(perBand.get(2)).toBe(10);
		// 5 respuestas correctas en cada posición (0..3).
		expect([perAnswer.get(0), perAnswer.get(1), perAnswer.get(2), perAnswer.get(3)]).toEqual([
			5, 5, 5, 5
		]);

		// Distractores: definiciones de la PHaVE List de la misma banda, distintas
		// de la correcta; nada de fórmulas de exclamación; la clave no está en
		// campos visibles.
		const byBand = new Map<number, Set<string>>();
		for (const v of ref.verbs) {
			const band = Math.ceil(v.rank / 25);
			if (!byBand.has(band)) byBand.set(band, new Set());
			for (const s of v.senses) byBand.get(band)?.add(normalizeDef(s.definition));
		}
		const visibleText = normalizeDef(doc.instructions ?? '');
		for (const item of doc.items) {
			const bandDefs = byBand.get(item.band) ?? new Set<string>();
			item.options.forEach((option, index) => {
				expect(option).not.toMatch(/^said to\b/i);
				expect(option).not.toContain('!');
				if (index === item.answer) return;
				expect(
					bandDefs.has(normalizeDef(option)),
					`${item.id}: distractor ${index} debe ser definición PHaVE de la banda ${item.band}`
				).toBe(true);
				expect(normalizeDef(option)).not.toBe(normalizeDef(item.options[item.answer]!));
			});
			const correct = normalizeDef(item.options[item.answer]!);
			if (correct.length >= 12) {
				for (const visible of [
					item.verb,
					item.display_verb ?? '',
					item.context,
					visibleText
				]) {
					expect(normalizeDef(visible).includes(correct)).toBe(false);
				}
			}
		}

		// El banco ejerce la excepción de preposición normal (p. ej. "to be", "by …", "in …").
		expect(
			doc.items.some((item) => {
				if (item.display_verb !== undefined) return false;
				const particle = item.verb.split(/\s+/)[1] ?? '';
				return new RegExp(`\\b${particle}\\s+(to|by|in|on|at|from)\\b`, 'i').test(item.context);
			})
		).toBe(true);
	});
});

describe('#191/#192 · display_verb: obligatorio, coherente y sin sobrar', () => {
	it('quitar display_verb en una acepción con partícula marcada falla con archivo e id', () => {
		let id = '';
		let marker = '';
		const dir = mutate((doc) => {
			const item = firstDisplayItem(doc);
			id = item.id;
			const ref = refForItem(readRef(), item);
			marker = ref.marker ?? '';
			delete item.display_verb;
		});
		const errors = hits(validate(dir), id);
		const required = errors.find((error) => error.message.startsWith('display_verb: is required'));
		expect(required).toBeDefined();
		expect(required?.message).toContain('(+ ' + marker + ')');
		expect(formatContentValidationError(required!)).toContain(`· ${id} · display_verb: is required`);
	});

	it('display_verb con otra partícula o mal formado falla', () => {
		// Otra palabra (coherente con verb en forma, pero no la que marca la acepción).
		let id = '';
		let expected = '';
		const wrongExtra = mutate((doc) => {
			const item = firstDisplayItem(doc);
			id = item.id;
			const ref = refForItem(readRef(), item);
			expected = `${item.verb} ${ref.marker ?? ''}`;
			item.display_verb = `${item.verb} zzz`;
		});
		expect(
			hits(validate(wrongExtra), id).map((error) => error.message)
		).toContain(
			`display_verb: must be "${expected}": the PHaVE sense at rank ${itemRank(wrongExtra, id)}#${itemSense(wrongExtra, id)} is marked "(+ ${expected.split(' ').pop()})"`
		);

		// Prefijo incorrecto / más de una palabra extra.
		let badId = '';
		const incoherent = mutate((doc) => {
			const item = firstDisplayItem(doc);
			badId = item.id;
			item.display_verb = `${item.verb} extra word`;
		});
		expect(
			hits(validate(incoherent), badId).map((error) => error.message).some((message) =>
				message.startsWith('display_verb: must be "') && message.includes('exactly one particle')
			)
		).toBe(true);

		let spacesId = '';
		const badSpaces = mutate((doc) => {
			const item = firstDisplayItem(doc);
			spacesId = item.id;
			item.display_verb = `${item.verb}  with`;
		});
		expect(hits(validate(badSpaces), spacesId).map((error) => error.message)).toContain(
			'display_verb: must not contain leading, trailing or repeated spaces'
		);
	});

	it('display_verb en una acepción sin partícula marcada falla', () => {
		let id = '';
		const dir = mutate((doc) => {
			const item = firstPlainItem(doc);
			id = item.id;
			item.display_verb = `${item.verb} to`;
		});
		expect(hits(validate(dir), id).map((error) => error.message).some((message) =>
			message.startsWith('display_verb: must not be set')
		)).toBe(true);
	});
});

function itemRank(dir: string, id: string): number {
	return itemById(readDoc(dir), id).rank;
}
function itemSense(dir: string, id: string): number {
	return itemById(readDoc(dir), id).sense;
}

describe('#191/#192 · frase: forma completa, partícula extra y preposición normal', () => {
	it('la frase debe usar la forma completa que exige la acepción', () => {
		let id = '';
		let marker = '';
		const dir = mutate((doc) => {
			const item = firstDisplayItem(doc);
			id = item.id;
			marker = refForItem(readRef(), item).marker ?? '';
			// Quitar la partícula marcada de la frase (sigue habiendo verbo + partícula base).
			item.context = item.context.replace(new RegExp(`\\b${marker}\\b`, 'i'), 'there');
		});
		expect(hits(validate(dir), id).map((error) => error.message).some((message) =>
			message.startsWith('context: does not use the full form')
		)).toBe(true);
	});

	it('una partícula extra no mostrada en la frase falla (p. ej. "… back")', () => {
		let id = '';
		let verb = '';
		const dir = mutate((doc) => {
			const { item, particle } = itemWithUniqueParticle(doc);
			id = item.id;
			verb = item.verb;
			item.context = item.context.replace(
				new RegExp(`\\b${particle}\\b`, 'i'),
				`${particle} back`
			);
		});
		const errors = hits(validate(dir), id);
		const hit = errors.find((error) => error.message.startsWith('context: uses the particle "back"'));
		expect(hit).toBeDefined();
		expect(hit?.message).toContain(`after "${verb}"`);
		expect(hit?.message).toContain(`set display_verb to "${verb} back"`);
	});

	it('una preposición normal declarada tras la forma mostrada queda exenta', () => {
		let id = '';
		const dir = mutate((doc) => {
			const { item, particle } = itemWithUniqueParticle(doc);
			id = item.id;
			item.context = item.context.replace(
				new RegExp(`\\b${particle}\\b`, 'i'),
				`${particle} by`
			);
		});
		expect(validate(dir)).toEqual([]);
		expect(hits(validate(dir), id)).toEqual([]);
	});
});

describe('#191/#192 · coherencia con la PHaVE List y opciones', () => {
	it('verb/sense/band incoherentes con la PHaVE List fallan con archivo e id', () => {
		let id = '';
		const badVerb = mutate((doc) => {
			const item = firstPlainItem(doc);
			id = item.id;
			item.verb = 'zzz zzz';
		});
		expect(
			hits(validate(badVerb), id).map((error) => error.message).some((message) =>
				message.startsWith('verb: must be the PHaVE verb at rank')
			)
		).toBe(true);

		let threeWordsId = '';
		const threeWords = mutate((doc) => {
			const item = firstPlainItem(doc);
			threeWordsId = item.id;
			item.verb = 'come up with';
		});
		expect(hits(validate(threeWords), threeWordsId).map((error) => error.message)).toContain(
			'verb: must be exactly 2 words (the PHaVE base verb, e.g. "come up")'
		);

		let senseId = '';
		const badSense = mutate((doc) => {
			const item = doc.items.find((candidate) => {
				const ref = refForItem(readRef(), candidate);
				return ref.verb.senses.length < 4;
			});
			if (!item) throw new Error('No hay ítem con menos de 4 acepciones');
			senseId = item.id;
			item.sense = 4;
		});
		expect(
			hits(validate(badSense), senseId).map((error) => error.message).some((message) =>
				message.startsWith('sense: 4 does not exist in the PHaVE list')
			)
		).toBe(true);

		let bandId = '';
		const badBand = mutate((doc) => {
			const item = firstPlainItem(doc);
			bandId = item.id;
			item.band = item.band === 1 ? 2 : 1;
		});
		expect(
			hits(validate(badBand), bandId).map((error) => error.message).some((message) =>
				message.startsWith('band: must be')
			)
		).toBe(true);
	});

	it('opciones: exactamente 4, únicas, answer en rango y sin claves en campos visibles', () => {
		// 3 opciones
		let countId = '';
		const threeOptions = mutate((doc) => {
			const item = doc.items.find((candidate) => candidate.answer !== 3);
			if (!item) throw new Error('No hay ítem con answer distinto de 3');
			countId = item.id;
			item.options.pop();
		});
		expect(hits(validate(threeOptions), countId).map((error) => error.message)).toContain(
			'options: must have exactly 4 options (1 correct definition + 3 distractors)'
		);

		// Opciones repetidas (dos distractores iguales; la correcta queda intacta)
		let dupId = '';
		const duplicate = mutate((doc) => {
			const item = firstPlainItem(doc);
			dupId = item.id;
			const distractors = [0, 1, 2, 3].filter((index) => index !== item.answer);
			const target = distractors[0];
			const source = distractors[1];
			if (target === undefined || source === undefined) throw new Error('Faltan distractores');
			item.options[target] = item.options[source] ?? '';
		});
		expect(hits(validate(duplicate), dupId).map((error) => error.message)).toContain(
			'options: option texts must be unique'
		);

		// answer fuera de rango
		let answerId = '';
		const answerOut = mutate((doc) => {
			const item = firstPlainItem(doc);
			answerId = item.id;
			item.answer = 4;
		});
		expect(hits(validate(answerOut), answerId).map((error) => error.message)).toContain(
			'answer: index 4 is out of range (4 options)'
		);

		// La definición correcta no puede aparecer en la frase (campo visible).
		let leakId = '';
		const leak = mutate((doc) => {
			const item = firstPlainItem(doc);
			leakId = item.id;
			item.context = `${item.context} ${item.options[item.answer] ?? ''}`;
		});
		expect(
			hits(validate(leak), leakId).map((error) => error.message).some((message) =>
				message.startsWith('context: must not contain the correct answer text')
			)
		).toBe(true);
	});

	it('distractores: definiciones PHaVE de la misma banda, sin fórmulas de exclamación', () => {
		// Definición inventada (no está en la PHaVE List).
		let inventedId = '';
		const invented = mutate((doc) => {
			const item = firstPlainItem(doc);
			inventedId = item.id;
			const target = item.options.findIndex((_option, index) => index !== item.answer);
			item.options[target] = 'A totally invented definition';
		});
		expect(
			hits(validate(invented), inventedId).map((error) => error.message).some((message) =>
				message.startsWith('options[') && message.includes('distractor must be a PHaVE List definition from band')
			)
		).toBe(true);

		// Definición de otra banda.
		const ref = readRef();
		let otherBandId = '';
		const otherBand = mutate((doc) => {
			const item = firstPlainItem(doc);
			otherBandId = item.id;
			const sameBand = new Set<string>();
			for (const v of ref.verbs) {
				if (Math.ceil(v.rank / 25) !== item.band) continue;
				for (const s of v.senses) sameBand.add(normalizeDef(s.definition));
			}
			const foreign = ref.verbs
				.filter((v) => Math.ceil(v.rank / 25) !== item.band)
				.flatMap((v) => v.senses.map((s) => s.definition))
				.find((definition) => !sameBand.has(normalizeDef(definition)));
			if (!foreign) throw new Error('No se encontró una definición de otra banda');
			const target = item.options.findIndex((_option, index) => index !== item.answer);
			item.options[target] = foreign;
		});
		expect(
			hits(validate(otherBand), otherBandId).map((error) => error.message).some((message) =>
				message.startsWith('options[') && message.includes('distractor must be a PHaVE List definition from band')
			)
		).toBe(true);

		// Fórmula de exclamación / acto de habla (defecto #191).
		let exclamationId = '';
		const exclamation = mutate((doc) => {
			const item = firstPlainItem(doc);
			exclamationId = item.id;
			const target = item.options.findIndex((_option, index) => index !== item.answer);
			item.options[target] = 'Said to encourage SB to try harder';
		});
		expect(
			hits(validate(exclamation), exclamationId).map((error) => error.message).some((message) =>
				message.includes('must be a verb-phrase definition, not a speech-act/exclamation formula')
			)
		).toBe(true);
	});
});
