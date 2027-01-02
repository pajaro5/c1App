/**
 * H-207 Â· C-08: validaciÃ³n (`content:validate`) y script `content:images`.
 *
 * Sin BD. Lee `content/phave/encounters/band-*.yaml` y la PHaVE List en runtime;
 * los fixtures mutan copias temporales. No copia Ã­tems/claves a este archivo.
 *
 * Cubre:
 * - el content/ actual valida (27 archivos en H-305: 12 + 6 bandas C-08 + 2 notifications + 4 legales + 3 C-07; 77 con H-410);
 * - C-08: 288 fichas, una por acepciÃ³n, `unreviewed`/`ai`, 146 con metÃ¡fora,
 *   `now_you` con un hueco (282 full / 6 verb_only), imagen opcional pendiente;
 * - fixtures: definiciÃ³n > 15 palabras, partners, now_you (hueco/lemas/gap/fuga),
 *   metÃ¡fora en idiomatic, status/validaciÃ³n, imagen, campos de clave
 *   desconocidos, coherencia PHaVE (definition_list/example/usage/form/band/id),
 *   cobertura/duplicados y banda ausente;
 * - `content:images`: sin imÃ¡genes o sin alt no falla, no sube nada y no toca
 *   las fichas.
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
	validateEncounterCardsDir
} from '../../../src/lib/server/modules/content/infrastructure/validate';
import { runContentImages } from '../../../scripts/content-images';

const CONTENT_DIR = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	'../../../content'
);
const ENCOUNTERS_DIR = path.join(CONTENT_DIR, 'phave', 'encounters');
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

interface Card {
	id: string;
	form: string;
	sense: number;
	rank: number;
	band: number;
	definition: string;
	definition_list: string;
	usage_pct: number;
	example_context: string;
	example_other_register: string;
	partners: string[];
	family: string[];
	metaphor: string | null;
	now_you: { sentence: string; gap: 'full' | 'verb_only'; accepted_lemmas: string[] };
	image?: {
		source: 'gemini' | 'pexels';
		prompt?: string | null;
		search?: string | null;
		key?: string | null;
		alt?: string | null;
		status: 'pending' | 'generated' | 'reported';
	} | null;
	audio_key?: string | null;
	ipa?: string | null;
	learnability?: 'directional' | 'aspectual' | 'idiomatic' | null;
	status: string;
	source: string;
	validated_by?: string | null;
	validated_at?: string | null;
	[key: string]: unknown;
}
interface BandDoc {
	version: string;
	band: number;
	cards: Card[];
	[key: string]: unknown;
}

function readBand(dir: string, band: number): BandDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, `band-${band}.yaml`), 'utf8')) as BandDoc;
}

function writeBand(dir: string, band: number, doc: BandDoc): void {
	fs.writeFileSync(path.join(dir, `band-${band}.yaml`), YAML.stringify(doc));
}

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

/** Copia a un temporal todo lo que valida content:validate (incluidas las bandas C-08). */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h207-');
	for (const sub of ['subskills', 'guided-tasks', 'practice', 'placement', 'phave/encounters']) {
		fs.mkdirSync(path.join(dir, sub), { recursive: true });
	}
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
	for (const entry of fs.readdirSync(ENCOUNTERS_DIR)) {
		if (!/^band-\d+\.yaml$/.test(entry)) continue;
		fs.copyFileSync(path.join(ENCOUNTERS_DIR, entry), path.join(dir, 'phave', 'encounters', entry));
	}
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

function encountersDirOf(copy: string): string {
	return path.join(copy, 'phave', 'encounters');
}

function messagesFor(result: { errors: Array<{ file: string; itemId: string | null; message: string }> }, itemId: string): string[] {
	return result.errors
		.filter((error) => error.file.replace(/\\/g, '/').includes('phave/encounters/') && error.itemId === itemId)
		.map((error) => error.message);
}

function firstCard(dir: string): { band: number; doc: BandDoc; card: Card } {
	for (const band of [1, 2, 3, 4, 5, 6]) {
		const doc = readBand(dir, band);
		if (doc.cards.length > 0) return { band, doc, card: doc.cards[0]! };
	}
	throw new Error('sin fichas');
}

describe('H-207 Â· C-08 actual', () => {
	it('el content/ actual valida (81 archivos) y C-08 tiene 288 fichas coherentes', () => {
		const result = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(result.errors).toEqual([]);
		expect(result.filesChecked).toHaveLength(95);
		expect(result.filesChecked).toContain('content/notifications/n-l1-reminder.yaml');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v1.es.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.md');
		expect(result.filesChecked).toContain('content/legal/privacy-notice-v2.es.md');
		for (const band of [1, 2, 3, 4, 5, 6]) {
			expect(result.filesChecked).toContain(`content/phave/encounters/band-${band}.yaml`);
		}
		const only = validateEncounterCardsDir(ENCOUNTERS_DIR);
		expect(only.errors).toEqual([]);
		expect(only.filesChecked).toHaveLength(6);

		const cards = [1, 2, 3, 4, 5, 6].flatMap((band) => readBand(ENCOUNTERS_DIR, band).cards);
		expect(cards).toHaveLength(288);
		expect(new Set(cards.map((card) => card.id)).size).toBe(288);
		expect(new Set(cards.map((card) => `${card.rank}:${card.sense}`)).size).toBe(288);
		expect(cards.filter((card) => card.status === 'unreviewed')).toHaveLength(288);
		expect(cards.filter((card) => card.source === 'ai')).toHaveLength(288);
		expect(cards.filter((card) => Boolean(card.metaphor))).toHaveLength(146);
		expect(cards.filter((card) => card.now_you.gap === 'full')).toHaveLength(282);
		expect(cards.filter((card) => card.now_you.gap === 'verb_only')).toHaveLength(6);
		for (const card of cards) {
			expect(card.partners).toHaveLength(3);
			expect(card.image?.status).toBe('pending');
			expect(card.image?.key ?? null).toBeNull();
			expect(card.image?.alt ?? null).toBeNull();
			expect(card.audio_key ?? null).toBeNull();
			expect(card.ipa ?? null).toBeNull();
			expect(card.learnability ?? null).toBeNull();
			expect((card.now_you.sentence.match(/____/g) ?? []).length).toBe(1);
		}
	});
});

describe('H-207 Â· validador de C-08 (fixtures)', () => {
	it('definiciÃ³n de mÃ¡s de 15 palabras y ejemplo en otro registro igual al contexto', () => {
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.definition = Array.from({ length: 16 }, () => 'word').join(' ');
		card.example_other_register = card.example_context;
		writeBand(encountersDirOf(dir), band, doc);
		const messages = messagesFor(validateContentDir(dir), card.id);
		expect(messages).toContain('definition: must have 15 words or fewer, found 16');
		expect(messages).toContain('example_other_register: must differ from example_context');
	});

	it('partners: 2â€“3 y Ãºnicos; family Ãºnica', () => {
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.partners = [card.partners[0]!];
		card.family = ['same', 'same'];
		writeBand(encountersDirOf(dir), band, doc);
		const messages = messagesFor(validateContentDir(dir), card.id);
		expect(messages).toContain('partners: must have 2 or 3 items, found 1');
		expect(messages).toContain('family: items must be unique');

		const dir2 = copyValidatedContent();
		const first2 = firstCard(encountersDirOf(dir2));
		first2.card.partners = [
			first2.card.partners[0]!,
			first2.card.partners[0]!,
			first2.card.partners[0]!
		];
		writeBand(encountersDirOf(dir2), first2.band, first2.doc);
		expect(messagesFor(validateContentDir(dir2), first2.card.id)).toContain(
			'partners: items must be unique'
		);
	});

	it('now_you: hueco ausente o doble, lema de gap full, lema de verb_only y fuga de respuesta', () => {
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.now_you = {
			sentence: card.now_you.sentence.replace('____', ''),
			gap: 'full',
			accepted_lemmas: ['wrong lemma', 'other']
		};
		writeBand(encountersDirOf(dir), band, doc);
		const missingGap = messagesFor(validateContentDir(dir), card.id);
		expect(missingGap).toContain('now_you.sentence: must contain exactly one gap "____"');
		expect(missingGap).toContain(
			'now_you.accepted_lemmas: with gap "full" the first accepted lemma must equal the base verb (form)'
		);

		const dir2 = copyValidatedContent();
		const first2 = firstCard(encountersDirOf(dir2));
		first2.card.now_you = {
			sentence: `${first2.card.now_you.sentence} ____`,
			gap: 'full',
			accepted_lemmas: [first2.card.form]
		};
		writeBand(encountersDirOf(dir2), first2.band, first2.doc);
		expect(messagesFor(validateContentDir(dir2), first2.card.id)).toContain(
			'now_you.sentence: must contain exactly one gap "____"'
		);

		// Fuga: la frase contiene el lema aceptado que debe escribir el aprendiz.
		const dir3 = copyValidatedContent();
		const first3 = firstCard(encountersDirOf(dir3));
		first3.card.now_you = {
			sentence: `${first3.card.now_you.sentence} ${first3.card.form}`,
			gap: 'full',
			accepted_lemmas: [first3.card.form]
		};
		writeBand(encountersDirOf(dir3), first3.band, first3.doc);
		expect(messagesFor(validateContentDir(dir3), first3.card.id)).toContain(
			'now_you.sentence: must not contain an accepted answer (the gap is the answer)'
		);

		// gap verb_only: lema sin partÃ­cula; la partÃ­cula debe estar en la frase.
		const dir4 = copyValidatedContent();
		let verbOnly: { band: number; doc: BandDoc; card: Card } | null = null;
		for (const band of [1, 2, 3, 4, 5, 6]) {
			const doc = readBand(encountersDirOf(dir4), band);
			const card = doc.cards.find((candidate) => candidate.now_you.gap === 'verb_only');
			if (card) {
				verbOnly = { band, doc, card };
				break;
			}
		}
		expect(verbOnly).not.toBeNull();
		verbOnly!.card.now_you = {
			sentence: verbOnly!.card.now_you.sentence,
			gap: 'verb_only',
			accepted_lemmas: [verbOnly!.card.form]
		};
		writeBand(encountersDirOf(dir4), verbOnly!.band, verbOnly!.doc);
		expect(messagesFor(validateContentDir(dir4), verbOnly!.card.id)).toContain(
			'now_you.accepted_lemmas: with gap "verb_only" the first accepted lemma must be the base verb without particle'
		);
	});

	it('metÃ¡fora obligatoria con learnability idiomatic; status/validaciÃ³n coherentes', () => {
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.metaphor = null;
		card.learnability = 'idiomatic';
		card.status = 'validated';
		card.validated_by = 'not-a-uuid';
		card.validated_at = null;
		writeBand(encountersDirOf(dir), band, doc);
		const messages = messagesFor(validateContentDir(dir), card.id);
		expect(messages).toContain('metaphor: is required when learnability is "idiomatic"');
		expect(messages).toContain('validated_by: must be the user id (uuid) when status is "validated"');
		expect(messages).toContain('validated_at: is required when status is "validated"');

		// Ficha validated correcta (uuid + fecha) y metÃ¡fora presente: sin errores de ficha.
		const dir2 = copyValidatedContent();
		const first2 = firstCard(encountersDirOf(dir2));
		first2.card.metaphor = first2.card.metaphor ?? 'A mental picture';
		first2.card.learnability = 'idiomatic';
		first2.card.status = 'validated';
		first2.card.validated_by = '11111111-1111-4111-8111-111111111111';
		first2.card.validated_at = '2026-12-23T12:00:00.000Z';
		writeBand(encountersDirOf(dir2), first2.band, first2.doc);
		expect(messagesFor(validateContentDir(dir2), first2.card.id)).toEqual([]);

		// validated_by presente con status unreviewed: no permitido.
		const dir3 = copyValidatedContent();
		const first3 = firstCard(encountersDirOf(dir3));
		first3.card.validated_by = '11111111-1111-4111-8111-111111111111';
		writeBand(encountersDirOf(dir3), first3.band, first3.doc);
		expect(messagesFor(validateContentDir(dir3), first3.card.id)).toContain(
			'validated_by: must be empty unless status is "validated"'
		);
	});

	it('imagen opcional: coherencia de prompt/search, key/alt y alt â‰¤ 15 palabras', () => {
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.image = { source: 'gemini', prompt: null, search: null, status: 'generated' };
		writeBand(encountersDirOf(dir), band, doc);
		const messages = messagesFor(validateContentDir(dir), card.id);
		expect(messages).toContain('image.prompt: is required when image.source is "gemini"');
		expect(messages).toContain('image.key: is required when image.status is "generated"');
		expect(messages).toContain(
			'image.alt: is required when image.status is "generated" (an image without alt is not shown)'
		);

		const dir2 = copyValidatedContent();
		const first2 = firstCard(encountersDirOf(dir2));
		first2.card.image = {
			source: 'pexels',
			prompt: null,
			search: null,
			key: 'phave/PHV-001-1.webp',
			alt: null,
			status: 'pending'
		};
		writeBand(encountersDirOf(dir2), first2.band, first2.doc);
		const messages2 = messagesFor(validateContentDir(dir2), first2.card.id);
		expect(messages2).toContain('image.search: is required when image.source is "pexels"');
		expect(messages2).toContain(
			'image.alt: is required when image.key is set (an image without alt is not shown)'
		);

		// Sin imagen (null) la ficha es vÃ¡lida; alt > 15 palabras falla.
		const dir3 = copyValidatedContent();
		const first3 = firstCard(encountersDirOf(dir3));
		first3.card.image = {
			source: 'pexels',
			search: 'x',
			key: 'phave/x.webp',
			alt: Array.from({ length: 16 }, () => 'word').join(' '),
			status: 'generated'
		};
		writeBand(encountersDirOf(dir3), first3.band, first3.doc);
		expect(messagesFor(validateContentDir(dir3), first3.card.id)).toContain(
			'image.alt: must have 15 words or fewer, found 16'
		);
		const dir4 = copyValidatedContent();
		const first4 = firstCard(encountersDirOf(dir4));
		first4.card.image = null;
		writeBand(encountersDirOf(dir4), first4.band, first4.doc);
		expect(messagesFor(validateContentDir(dir4), first4.card.id)).toEqual([]);
	});

	it('campos de clave desconocidos se rechazan (strict) y coherencia con la PHaVE List', () => {
		// Un campo de clave inesperado (`answer`) invalida la ficha entera (strict).
		const dir = copyValidatedContent();
		const { band, doc, card } = firstCard(encountersDirOf(dir));
		card.answer = 'A';
		writeBand(encountersDirOf(dir), band, doc);
		const strictResult = validateContentDir(dir);
		const strictMessages = messagesFor(strictResult, card.id);
		expect(strictMessages.some((message) => /answer|Unrecognized/i.test(message))).toBe(true);

		// Coherencia con la PHaVE List: definiciÃ³n literal, ejemplo, usage, banda e id.
		const dir2 = copyValidatedContent();
		const first2 = firstCard(encountersDirOf(dir2));
		first2.card.definition_list = 'not the phave definition';
		first2.card.example_context = 'not the phave example';
		first2.card.usage_pct = 1;
		first2.card.band = 6;
		first2.card.id = 'PHV-999-9';
		writeBand(encountersDirOf(dir2), first2.band, first2.doc);
		const messages = messagesFor(validateContentDir(dir2), 'PHV-999-9');
		expect(
			messages.some((message) =>
				message.startsWith('definition_list: must equal the PHaVE definition')
			)
		).toBe(true);
		expect(
			messages.some((message) => message.startsWith('example_context: must equal the PHaVE example'))
		).toBe(true);
		expect(
			messages.some((message) => message.startsWith('usage_pct: must equal the PHaVE usage percentage'))
		).toBe(true);
		expect(messages.some((message) => message.startsWith('band: must be'))).toBe(true);
		expect(messages.some((message) => message.startsWith('id: must be'))).toBe(true);
	});

	it('cobertura: falta una ficha o la banda; duplicado; formato de error estable', () => {
		const dir = copyValidatedContent();
		const band6 = readBand(encountersDirOf(dir), 6);
		const removed = band6.cards.pop()!;
		writeBand(encountersDirOf(dir), 6, band6);
		const result = validateContentDir(dir);
		expect(
			result.errors.some(
				(error) => error.message === 'cards: expected 288 cards (one per PHaVE sense), found 287'
			)
		).toBe(true);
		expect(
			result.errors.some(
				(error) => error.message === 'cards: band 6 must have 53 cards (one per PHaVE sense), found 52'
			)
		).toBe(true);
		expect(result.errors.some((error) => error.message === 'cards: missing cards for 1 PHaVE sense(s)')).toBe(true);

		// Duplicado: se copia una ficha en otra posiciÃ³n (mismo id y misma acepciÃ³n).
		const dir2 = copyValidatedContent();
		const band3 = readBand(encountersDirOf(dir2), 3);
		band3.cards[1] = { ...band3.cards[0]! };
		writeBand(encountersDirOf(dir2), 3, band3);
		const dup = validateContentDir(dir2);
		const dupMessages = dup.errors.map((error) => error.message);
		expect(dupMessages).toContain('cards: duplicate card for the same PHaVE sense');
		expect(dupMessages).toContain('id: duplicate card id');
		expect(dupMessages).toContain('cards: missing cards for 1 PHaVE sense(s)');

		// Banda ausente: se borra band-6.yaml.
		const dir3 = copyValidatedContent();
		fs.rmSync(path.join(encountersDirOf(dir3), 'band-6.yaml'));
		const missing = validateContentDir(dir3);
		expect(
			missing.errors.some(
				(error) =>
					error.file.replace(/\\/g, '/').endsWith('phave/encounters/band-6.yaml') &&
					error.message === 'file is missing'
			)
		).toBe(true);

		// Formato de error: <ruta> Â· <id> Â· <mensaje>.
		const dir4 = copyValidatedContent();
		const first = firstCard(encountersDirOf(dir4));
		first.card.partners = [first.card.partners[0]!];
		writeBand(encountersDirOf(dir4), first.band, first.doc);
		const error = validateContentDir(dir4).errors.find(
			(candidate) => candidate.itemId === first.card.id && candidate.message.startsWith('partners:')
		)!;
		expect(formatContentValidationError(error)).toBe(
			`${error.file} Â· ${first.card.id} Â· partners: must have 2 or 3 items, found 1`
		);
		// `removed` se usa para que el fixture no quede como variable muerta.
		expect(removed.id).toContain('PHV-');
	});
});

describe('H-207 Â· content:images sin imÃ¡genes/bucket', () => {
	it('sin archivos o sin alt no falla, no sube nada y no modifica las fichas', async () => {
		const emptyImages = tempDir('c1-images-empty-');
		const before = fs.readFileSync(path.join(ENCOUNTERS_DIR, 'band-1.yaml'), 'utf8');
		const empty = await runContentImages({ imagesDir: emptyImages, contentDir: CONTENT_DIR });
		expect(empty.exitCode).toBe(0);
		expect(empty.filesFound).toBe(0);
		expect(empty.uploaded).toBe(0);
		expect(empty.messages.join('\n')).toContain('0 imÃ¡genes locales');
		expect(fs.readFileSync(path.join(ENCOUNTERS_DIR, 'band-1.yaml'), 'utf8')).toBe(before);

		const imagesDir = tempDir('c1-images-files-');
		// C-08 actual: ninguna ficha tiene alt -> se saltan (no se muestran); un
		// archivo sin ficha tambiÃ©n se salta; nunca se sube ni se toca el YAML.
		fs.writeFileSync(path.join(imagesDir, 'PHV-001-1.png'), 'not-a-real-image');
		fs.writeFileSync(path.join(imagesDir, 'PHV-999-9.png'), 'not-a-real-image');
		const result = await runContentImages({ imagesDir, contentDir: CONTENT_DIR });
		expect(result.exitCode).toBe(0);
		expect(result.filesFound).toBe(2);
		expect(result.ready).toBe(0);
		expect(result.skippedNoAlt).toBe(1);
		expect(result.skippedNoCard).toBe(1);
		expect(result.uploaded).toBe(0);
		expect(result.messages.join('\n')).toContain('sin alt');
		expect(fs.readFileSync(path.join(ENCOUNTERS_DIR, 'band-1.yaml'), 'utf8')).toBe(before);
	});
});

