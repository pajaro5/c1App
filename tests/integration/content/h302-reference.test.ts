/**
 * H-302 · C-11 y chunks (sin BD): lematización antes de consultar,
 * glosa contextual ≤15 palabras (WordNet; PHaVE si WordNet no tiene), límites
 * de captura, LWW por campo y chunks PHaVE/C-07 (rangos exactos, sin solape).
 *
 * Los datos C-11 (`content/reference`) y los marcos C-07
 * (`content/functions/frames.yaml`) se leen en runtime; no se copian ítems ni
 * claves de examen. La atribución (wordfreq 3.1.1 CC BY-SA 4.0; Open English
 * WordNet 2026 CC BY 4.0) vive en `content/reference/README.md` y se pinta en
 * la UI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';
import {
	CAPTURE_LIMITS,
	applyCaptureFieldLww,
	computeGloss,
	findReaderChunks,
	initialFieldVersions,
	lemmatizeSelection,
	lemmatizeWord,
	normalizeSelection,
	normalizeSentence,
	validateCaptureCreate,
	validateCaptureFields,
	wordCount,
	type ReferenceData
} from '../../../src/lib/server/modules/content/domain/captures';
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REFERENCE_DIR = path.join(REPO_ROOT, 'content', 'reference');
const CONTENT_DIR = path.join(REPO_ROOT, 'content');
const PHAVE_JSON = path.join(REPO_ROOT, 'docs', 'referencias', 'phave', 'phave-list-2014.json');

async function loadReference(): Promise<ReferenceData> {
	const source = createReferenceSource({ referenceDir: REFERENCE_DIR, contentDir: CONTENT_DIR });
	return (await source.load()).reference;
}

interface FrameSample {
	id: string;
	function: string;
	detect: string;
	example: string;
}

function readFrameSamples(): FrameSample[] {
	const doc = YAML.parse(
		fs.readFileSync(path.join(CONTENT_DIR, 'functions', 'frames.yaml'), 'utf8')
	) as { frames: Array<Record<string, unknown>> };
	return doc.frames
		.filter(
			(frame) =>
				typeof frame.id === 'string' &&
				typeof frame.function === 'string' &&
				typeof frame.detect === 'string' &&
				typeof frame.example === 'string'
		)
		.map((frame) => ({
			id: String(frame.id),
			function: String(frame.function),
			detect: String(frame.detect),
			example: String(frame.example)
		}));
}

function readPhaveVerbs(): string[] {
	const doc = JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as {
		verbs: Array<{ verb: string }>;
	};
	return doc.verbs.map((entry) => entry.verb);
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `word${index + 1}`).join(' ');
}

describe('H-302 · lematización C-11 (antes de consultar; nunca flexión como atajo)', () => {
	it('irregulares, plurales, verbos -ed/-ing, -ly y protecciones', () => {
		expect(lemmatizeWord('children')).toBe('child');
		expect(lemmatizeWord('went')).toBe('go');
		expect(lemmatizeWord('was')).toBe('be');
		// -ed/-ing de verbos en -e: `computeGloss` resuelve el lema con -e cuando
		// existe en C-11 (hesitated → hesitate, glanced → glance, making → make).
		expect(lemmatizeWord('hesitated')).toBe('hesitat');
		expect(lemmatizeWord('glanced')).toBe('glanc');
		expect(lemmatizeWord('running')).toBe('run');
		expect(lemmatizeWord('stopped')).toBe('stop');
		expect(lemmatizeWord('making')).toBe('make');
		expect(lemmatizeWord('studies')).toBe('study');
		expect(lemmatizeWord('studied')).toBe('study');
		expect(lemmatizeWord('reluctantly')).toBe('reluctant');
		expect(lemmatizeWord('odds')).toBe('odds'); // pluralia tantum: no se recorta
		expect(lemmatizeWord('news')).toBe('news');
		expect(lemmatizeWord('reluctant')).toBe('reluctant');
		expect(lemmatizeSelection('  Turned   Down ')).toBe('turn down');
	});
});

describe('H-302 · glosa C-11 (lema → zipf/glosses; ≤15 palabras; PHaVE si WordNet no tiene)', () => {
	it('formas flexionadas usan el lema (no la flexión); glosa WordNet presente', async () => {
		const reference = await loadReference();
		// children: zipf-en tiene también la flexión (5.47); C-11 usa el lema child (5.3).
		const children = computeGloss('children', reference);
		expect(children.lemma).toBe('child');
		expect(children.zipf).toBe(reference.zipf.child);
		expect(children.zipf).not.toBe(reference.zipf.children);
		expect(children.gloss).toBeTruthy();
		expect(children.source).toBe('wordnet');
		expect(wordCount(children.gloss!)).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);

		for (const [selection, lemma] of [
			['hesitated', 'hesitate'],
			['glanced', 'glance'],
			['reluctant', 'reluctant'],
			['odds', 'odds']
		] as const) {
			const result = computeGloss(selection, reference);
			expect(result.lemma, selection).toBe(lemma);
			expect(result.zipf, selection).toBe(reference.zipf[lemma] ?? null);
			expect(result.gloss, selection).toBeTruthy();
			expect(result.source, selection).toBe('wordnet');
			expect(wordCount(result.gloss!), selection).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);
		}
		// Expresión verbal de WordNet (categoría v), lematizando el verbo.
		const turnedDown = computeGloss('turned down', reference);
		expect(turnedDown.lemma).toBe('turn down');
		expect(turnedDown.gloss).toBeTruthy();
		expect(turnedDown.source).toBe('wordnet');
		// -e restaurada: making → mak → make (si make existe en C-11).
		expect(computeGloss('making', reference).lemma).toBe('make');
	});

	it('sin datos C-11 → lemma normalizado, zipf/gloss null y source none', async () => {
		const reference = await loadReference();
		const unknown = computeGloss('qah302zzz', reference);
		expect(unknown.lemma).toBe('qah302zzz');
		expect(unknown.zipf).toBeNull();
		expect(unknown.gloss).toBeNull();
		expect(unknown.source).toBe('none');
	});

	it('fallback PHaVE: si WordNet no tiene glosa y la expresión es PHaVE, usa su definición', async () => {
		const reference = await loadReference();
		const result = computeGloss('qah302 up', reference, [
			{ verb: 'qah302 up', definition: 'a synthetic phave definition' }
		]);
		expect(result.source).toBe('phave');
		expect(result.gloss).toBe('a synthetic phave definition');
		expect(wordCount(result.gloss!)).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);
		// Encargo tanda 2: PHaVE va primero cuando la expresión está en la lista;
		// WordNet sigue siendo el respaldo si no hay entrada PHaVE.
		const phaveFirst = computeGloss('reluctant', reference, [
			{ verb: 'reluctant', definition: 'should not be used' }
		]);
		expect(phaveFirst.source).toBe('phave');
		expect(phaveFirst.gloss).toBe('should not be used');
		expect(phaveFirst.meanings[0]).toMatchObject({ source: 'phave', gloss: 'should not be used' });
		const wordnet = computeGloss('reluctant', reference, []);
		expect(wordnet.source).toBe('wordnet');
		expect(wordnet.gloss).toBeTruthy();
		expect(wordnet.gloss).not.toBe('should not be used');
	});

	it('meanings 2–3 con PHaVE primero (going over → go over) sin duplicar definiciones', async () => {
		const reference = await loadReference();
		const result = computeGloss('going over', reference, [
			{ verb: 'go over', definition: 'examine or review something', senseId: '01900000-0000-7000-8000-000000000291' },
			{ verb: 'go over', definition: 'move towards and reach a place', senseId: '01900000-0000-7000-8000-000000000292' }
		]);
		expect(result.lemma).toBe('go over');
		expect(result.meanings.length).toBeGreaterThanOrEqual(2);
		expect(result.meanings.length).toBeLessThanOrEqual(3);
		expect(result.meanings[0]).toMatchObject({
			source: 'phave',
			gloss: 'examine or review something',
			senseId: '01900000-0000-7000-8000-000000000291'
		});
		expect(result.meanings[1]).toMatchObject({
			source: 'phave',
			gloss: 'move towards and reach a place'
		});
		expect(result.source).toBe('phave');
		expect(result.gloss).toBe(result.meanings[0]!.gloss);
		expect(new Set(result.meanings.map((meaning) => meaning.gloss)).size).toBe(result.meanings.length);
	});
});

describe('H-302 · límites y validación de capturas', () => {
	it('selection 1..200; sentence ≤40 palabras y ≤500 chars o null; canales', () => {
		expect(normalizeSelection('  reluctant  ')).toEqual({ ok: true, value: 'reluctant' });
		expect(normalizeSelection('')).toEqual({ ok: false, error: 'invalid_payload' });
		expect(normalizeSelection('   ')).toEqual({ ok: false, error: 'invalid_payload' });
		expect(normalizeSelection('x'.repeat(200)).ok).toBe(true);
		expect(normalizeSelection('x'.repeat(201)).ok).toBe(false);
		expect(normalizeSelection(42)).toEqual({ ok: false, error: 'invalid_payload' });

		expect(normalizeSentence(null)).toEqual({ ok: true, value: null });
		expect(normalizeSentence('')).toEqual({ ok: true, value: null });
		expect(normalizeSentence('  She was reluctant.  ')).toEqual({
			ok: true,
			value: 'She was reluctant.'
		});
		expect(normalizeSentence(Array.from({ length: 40 }, (_, i) => `w${i + 1}`).join(' ')).ok).toBe(
			true
		);
		expect(normalizeSentence(Array.from({ length: 41 }, (_, i) => `w${i + 1}`).join(' ')).ok).toBe(
			false
		);
		expect(normalizeSentence('x'.repeat(500)).ok).toBe(true);
		expect(normalizeSentence('x'.repeat(501)).ok).toBe(false);
	});

	it('validateCaptureCreate: UUID de captura/capítulo, canal, selection y sentence', () => {
		const base = {
			captureId: '11111111-1111-4111-8111-111111111111',
			chapterId: '22222222-2222-4222-8222-222222222222',
			selection: '  reluctant ',
			sentence: 'She was reluctant to speak.',
			channel: 'manual'
		};
		expect(validateCaptureCreate(base)).toEqual({
			ok: true,
			value: {
				captureId: base.captureId,
				chapterId: base.chapterId,
				selection: 'reluctant',
				sentence: 'She was reluctant to speak.',
				channel: 'manual',
				gloss: null,
				senseId: null
			}
		});
		expect(validateCaptureCreate({ ...base, captureId: 'nope' }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, chapterId: 'nope' }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, channel: 'reader' }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, selection: '' }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, sentence: 'x '.repeat(41) }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, sentence: null }).ok).toBe(true);
		// Encargo tanda 2: el Reader guarda glosa/elegida y senseId PHaVE en capture.created.
		const senseId = '01900000-0000-7000-8000-000000000302';
		expect(
			validateCaptureCreate({ ...base, gloss: '  unwilling to do something  ', senseId })
		).toEqual({
			ok: true,
			value: {
				captureId: base.captureId,
				chapterId: base.chapterId,
				selection: 'reluctant',
				sentence: 'She was reluctant to speak.',
				channel: 'manual',
				gloss: 'unwilling to do something',
				senseId
			}
		});
		expect(validateCaptureCreate({ ...base, gloss: '   ' }) ).toMatchObject({ ok: true, value: { gloss: null } });
		expect(validateCaptureCreate({ ...base, gloss: 'x'.repeat(CAPTURE_LIMITS.glossMaxChars + 1) }).ok).toBe(false);
		expect(validateCaptureCreate({ ...base, senseId: 'nope' }).ok).toBe(false);
	});

	it('validateCaptureFields: solo campos editables válidos; selection no puede ser null', () => {
		expect(validateCaptureFields({ sentence: '  New sentence.  ' })).toEqual({
			ok: true,
			value: { sentence: 'New sentence.' }
		});
		expect(validateCaptureFields({ triageFinal: 'book_only', chunkAccepted: true })).toEqual({
			ok: true,
			value: { triageFinal: 'book_only', chunkAccepted: true }
		});
		expect(validateCaptureFields({ triageFinal: null, proposedChunk: '  turn down ' })).toEqual({
			ok: true,
			value: { triageFinal: null, proposedChunk: 'turn down' }
		});
		expect(validateCaptureFields({ selection: null }).ok).toBe(false);
		expect(validateCaptureFields({ triageFinal: 'maybe' }).ok).toBe(false);
		expect(validateCaptureFields({ chunkAccepted: 'yes' }).ok).toBe(false);
		expect(validateCaptureFields({ proposedChunk: 'one two three four five six seven eight nine' }).ok).toBe(
			false
		);
		expect(validateCaptureFields({ proposedChunk: 'x'.repeat(201) }).ok).toBe(false);
		expect(validateCaptureFields(null).ok).toBe(false);
		expect(validateCaptureFields([]).ok).toBe(false);
	});
});

describe('H-302 · LWW por campo (capture.updated)', () => {
	it('aplica si updatedAt ≥ versión guardada; empate decide deviceId; perdedor no-op', () => {
		const createdAt = new Date('2026-12-24T17:00:00.000Z');
		const existing = { createdAt, fieldVersions: initialFieldVersions(createdAt) };
		const newer = new Date('2026-12-24T17:03:00.000Z');
		const first = applyCaptureFieldLww({
			fields: { sentence: 'Corrected.', triageFinal: 'book_only' },
			existing,
			updatedAt: newer,
			deviceId: 'device-a'
		});
		expect(first.applied).toEqual({ sentence: 'Corrected.', triageFinal: 'book_only' });
		expect(first.fieldVersions.sentence).toEqual({
			updatedAt: newer.toISOString(),
			deviceId: 'device-a'
		});
		// Antigua: no pisa.
		const stale = applyCaptureFieldLww({
			fields: { sentence: 'Old.' },
			existing: { createdAt, fieldVersions: first.fieldVersions },
			updatedAt: new Date('2026-12-24T17:02:00.000Z'),
			deviceId: 'device-z'
		});
		expect(stale.applied).toEqual({});
		expect(stale.fieldVersions.sentence).toEqual(first.fieldVersions.sentence);
		// Empate: deviceId mayor gana; menor pierde.
		const tieWin = applyCaptureFieldLww({
			fields: { sentence: 'Tie winner.' },
			existing: { createdAt, fieldVersions: first.fieldVersions },
			updatedAt: newer,
			deviceId: 'device-b'
		});
		expect(tieWin.applied).toEqual({ sentence: 'Tie winner.' });
		const tieLose = applyCaptureFieldLww({
			fields: { sentence: 'Tie loser.' },
			existing: { createdAt, fieldVersions: first.fieldVersions },
			updatedAt: newer,
			deviceId: 'device-a'
		});
		expect(tieLose.applied).toEqual({});
		// Campos no presentes no se tocan; campo sin versión previa compara con createdAt.
		const onlyChunk = applyCaptureFieldLww({
			fields: { chunkAccepted: true },
			existing,
			updatedAt: new Date('2026-12-24T17:00:00.500Z'),
			deviceId: null
		});
		expect(onlyChunk.applied).toEqual({ chunkAccepted: true });
	});
});

describe('H-302 · chunks PHaVE + marcos C-07 (sin LLM; offsets exactos; sin solape)', () => {
	it('detecta un verbo PHaVE (con inflexión) y un marco C-07 en el pasaje; rangos válidos y ordenados', async () => {
		const source = createReferenceSource({ referenceDir: REFERENCE_DIR, contentDir: CONTENT_DIR });
		const loaded = await source.load();
		const frame = readFrameSamples().find((entry) => !/\\b(?:while|it)\\b/.test(entry.detect));
		expect(frame).toBeTruthy();
		const phaveVerbs = readPhaveVerbs();
		const verb = phaveVerbs.find((entry) => entry.trim().split(/\s+/).length >= 2);
		expect(verb).toBeTruthy();
		const passage = `${filler(150)} ${verb}. ${frame!.example}`;
		const chunks = findReaderChunks(passage, { phaveVerbs, frames: loaded.frames });
		expect(chunks.length).toBeGreaterThanOrEqual(2);
		for (const chunk of chunks) {
			expect(chunk.end).toBeGreaterThan(chunk.start);
			expect(passage.slice(chunk.start, chunk.end)).toBe(chunk.text);
			expect(chunk.text.trim().length).toBeGreaterThan(0);
			expect(['phave', 'frame']).toContain(chunk.kind);
		}
		for (let index = 1; index < chunks.length; index += 1) {
			expect(chunks[index]!.start).toBeGreaterThanOrEqual(chunks[index - 1]!.end);
		}
		const phaveChunk = chunks.find((chunk) => chunk.kind === 'phave');
		expect(phaveChunk).toBeTruthy();
		expect(phaveChunk!.label).toBeNull();
		expect(phaveChunk!.text.toLowerCase()).toBe(verb!.toLowerCase());
		const frameChunk = chunks.find((chunk) => chunk.kind === 'frame');
		expect(frameChunk).toBeTruthy();
		expect(frameChunk!.label).toBe(frame!.function);
	});

	it('inflexiones del verbo PHaVE (verbo sintético) y prioridad del más largo; sin falsos positivos', () => {
		const passage = 'She zibbled up the hill. Then he zibbles up again.';
		const chunks = findReaderChunks(passage, { phaveVerbs: ['zibble up'], frames: [] });
		expect(chunks.map((chunk) => chunk.text)).toEqual(['zibbled up', 'zibbles up']);
		for (const chunk of chunks) {
			expect(passage.slice(chunk.start, chunk.end)).toBe(chunk.text);
			expect(chunk.kind).toBe('phave');
		}
		// Palabra que solo contiene la secuencia no debe coincidir (límites de palabra).
		expect(findReaderChunks('zibbled upstairs', { phaveVerbs: ['zibble up'], frames: [] })).toEqual(
			[]
		);
		// Si compiten, gana el más largo; empate → PHaVE.
		const overlap = findReaderChunks('admittedly', {
			phaveVerbs: [],
			frames: [
				{ id: 'f1', function: 'frame-short', pattern: /admit/gi },
				{ id: 'f2', function: 'frame-long', pattern: /admittedly/gi }
			]
		});
		expect(overlap).toHaveLength(1);
		expect(overlap[0]!.text).toBe('admittedly');
		expect(overlap[0]!.label).toBe('frame-long');
		const tie = findReaderChunks('zibble up', {
			phaveVerbs: ['zibble up'],
			frames: [{ id: 'f', function: 'frame', pattern: /zibble up/gi }]
		});
		expect(tie).toHaveLength(1);
		expect(tie[0]!.kind).toBe('phave');
		expect(findReaderChunks('nothing here', { phaveVerbs: ['zibble up'], frames: [] })).toEqual([]);
	});
});
