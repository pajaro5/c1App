/**
 * H-302 · Capturas del lector + Reader (servicio + BD de tests).
 *
 * Cubre: `0013_captures` (columnas, trigger `server_seq` INSERT/UPDATE,
 * `field_versions`, índices, FK sin cascade), C-11 real (lematización y glosa
 * ≤15 palabras; `children`→`child`, `hesitated`→`hesitate`, `glanced`→
 * `glance`; PHaVE si WordNet no tiene), captura online y sync (`applyCaptureCreated`
 * idempotencia/conflicto/capítulo ajeno/validación; `applyCaptureUpdated` LWW
 * por campo y `server_seq`; `listChangedCaptures` cursor/límite/orden),
 * A/B y privacidad de `sentence` (solo dueño), `readerChapter` (solo dueño,
 * pasaje privado, chunks PHaVE/C-07 server-side sin LLM, offsets exactos, sin
 * solape; sin `sentence`) y `gloss` C-11. Sin ítems/claves; no imprime pasajes
 * ni frases.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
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
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';
import { CAPTURE_LIMITS } from '../../../src/lib/server/modules/content/domain/captures';
import type { CaptureView, ReaderChapterView } from '../../../src/lib/server/ports/content';

interface Learner {
	id: string;
	email: string;
}

const createdEmails: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h302-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`H302 ${label}`
	]);
	createdEmails.push(email);
	return { id, email };
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `w${index + 1}`).join(' ');
}

function wordCount(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

async function bookAndChapter(
	learnerId: string,
	passage = `${filler(150)} h302marker.`
): Promise<{ bookId: string; chapterId: string }> {
	const svc = contentService().reading;
	const book = await svc.createBook(learnerId, { title: 'Capture book', author: 'Author' });
	if (!book.ok) throw new Error('expected book');
	const chapter = await svc.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'Capture chapter',
		passage
	});
	if (!chapter.ok) throw new Error('expected chapter');
	return { bookId: book.book.id, chapterId: chapter.chapter.id };
}

function readPhaveVerb(): string {
	const doc = JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as { verbs: Array<{ verb: string }> };
	const verb = doc.verbs.map((entry) => entry.verb).find((value) => value.trim().split(/\s+/).length >= 2);
	if (!verb) throw new Error('no multiword PHaVE verb');
	return verb;
}

function readFrameSample(): { id: string; function: string; example: string } {
	const doc = YAML.parse(fs.readFileSync(`${CONTENT_DIR}/functions/frames.yaml`, 'utf8')) as {
		frames: Array<Record<string, unknown>>;
	};
	const frame = doc.frames.find(
		(entry) =>
			typeof entry.id === 'string' &&
			typeof entry.function === 'string' &&
			typeof entry.example === 'string' &&
			typeof entry.detect === 'string'
	);
	if (!frame) throw new Error('no frame with detect/example');
	return {
		id: String(frame.id),
		function: String(frame.function),
		example: String(frame.example)
	};
}

async function captureRow(id: string): Promise<{
	id: string;
	learner_id: string;
	chapter_id: string;
	selection: string;
	sentence: string | null;
	channel: string;
	lemma: string | null;
	zipf: string | null;
	triage_suggested: string | null;
	triage_final: string | null;
	triage_rules_version: string | null;
	triage_reason: string | null;
	proposed_chunk: string | null;
	chunk_accepted: boolean | null;
	sense_id: string | null;
	learner_item_id: string | null;
	gloss: string | null;
	status: string;
	created_at: string;
	field_versions: Record<string, { updatedAt: string; deviceId: string | null }>;
	server_seq: string;
}> {
	const { rows } = await pool.query(
		`select id, learner_id, chapter_id, selection, sentence, channel, lemma, zipf,
		        triage_suggested, triage_final, triage_rules_version, triage_reason, proposed_chunk,
		        chunk_accepted, sense_id, learner_item_id, gloss, status, created_at,
		        field_versions, server_seq
		   from content.captures where id = $1`,
		[id]
	);
	if (!rows[0]) throw new Error('capture row missing');
	return rows[0] as never;
}

let learnerA: Learner;
let learnerB: Learner;

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	learnerA = await makeLearner('a');
	learnerB = await makeLearner('b');
});

afterAll(async () => {
	try {
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		if (createdEmails.length > 0) {
			await pool.query('delete from identity.users where email = any($1::text[])', [createdEmails]);
		}
		await closeContentTest();
	}
});

describe('H-302 · 0013_captures: schema, trigger server_seq y restricciones', () => {
	it('28 columnas (0013 + triage_reason de 0014 + origin de H-314 + 0039 + article_id de H-808), field_versions default {}, trigger INSERT/UPDATE, índices y FK sin cascade', async () => {
		const cols = await pool.query<{ column_name: string; column_default: string | null }>(
			`select column_name, column_default from information_schema.columns
			  where table_schema = 'content' and table_name = 'captures' order by ordinal_position`
		);
		expect(cols.rows).toHaveLength(28); // 0013 (20) + 0014 triage_reason + H-314 0032 origin + 0039 (5) + H-808 article_id
	expect(cols.rows.some((row) => row.column_name === 'origin')).toBe(true);
		const defaults = Object.fromEntries(cols.rows.map((row) => [row.column_name, row.column_default]));
		expect(defaults.field_versions).toContain("'{}'::jsonb");
		expect(cols.rows.some((row) => row.column_name === 'server_seq')).toBe(true);

		const triggers = await pool.query<{ tgname: string }>(
			`select tgname from pg_trigger where tgrelid = 'content.captures'::regclass and not tgisinternal`
		);
		expect(triggers.rows.map((row) => row.tgname)).toContain('captures_set_server_seq');

		const indexes = await pool.query<{ indexname: string }>(
			`select indexname from pg_indexes where schemaname = 'content' and tablename = 'captures'`
		);
		const names = indexes.rows.map((row) => row.indexname);
		expect(names).toContain('captures_learner_seq');
		expect(names).toContain('captures_learner_chapter');

		const fks = await pool.query<{ confdeltype: string; column_name: string }>(
			`select c.confdeltype, a.attname as column_name
			   from pg_constraint c
			   join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
			  where c.contype = 'f' and c.conrelid = 'content.captures'::regclass`
		);
		const chapterFk = fks.rows.find((row) => row.column_name === 'chapter_id');
		expect(chapterFk).toBeTruthy();
		// 'a' = NO ACTION (sin cascade); borrar un capítulo con capturas falla.
		expect(chapterFk!.confdeltype).toBe('a');
		const senseFk = fks.rows.find((row) => row.column_name === 'sense_id');
		expect(senseFk).toBeTruthy();
		expect(fks.rows.some((row) => row.column_name === 'learner_id')).toBe(false);

		// CHECK de channel/status; el trigger asigna server_seq en INSERT y UPDATE.
		const { chapterId } = await bookAndChapter(learnerA.id);
		const id = randomUUID();
		await pool.query(
			`insert into content.captures (id, learner_id, chapter_id, selection, channel, status, created_at)
			 values ($1, $2, $3, 'reluctant', 'manual', 'new', now())`,
			[id, learnerA.id, chapterId]
		);
		const inserted = await captureRow(id);
		const firstSeq = Number(inserted.server_seq);
		expect(firstSeq).toBeGreaterThan(0);
		expect(inserted.field_versions).toEqual({});
		await pool.query(`update content.captures set gloss = 'x' where id = $1`, [id]);
		const updated = await captureRow(id);
		expect(Number(updated.server_seq)).toBeGreaterThan(firstSeq);
		await expect(
			pool.query(
				`insert into content.captures (id, learner_id, chapter_id, selection, channel, status, created_at)
				 values ($1, $2, $3, 'x', 'reader', 'new', now())`,
				[randomUUID(), learnerA.id, chapterId]
			)
		).rejects.toMatchObject({ code: '23514' });
		await expect(
			pool.query(
				`insert into content.captures (id, learner_id, chapter_id, selection, channel, status, created_at)
				 values ($1, $2, $3, 'x', 'manual', 'done', now())`,
				[randomUUID(), learnerA.id, chapterId]
			)
		).rejects.toMatchObject({ code: '23514' });
		// FK sin cascade: borrar el capítulo con una captura falla; borrar la captura lo permite.
		await expect(pool.query('delete from content.chapters where id = $1', [chapterId])).rejects.toMatchObject(
			{ code: '23503' }
		);
		await pool.query('delete from content.captures where id = $1', [id]);
		await pool.query('delete from content.chapters where id = $1', [chapterId]);
	});
});

describe('H-302 · captura online (create/list/get) con C-11 real', () => {
	it('crea con lemma/zipf/gloss calculados; A/B; list/get propios; validaciones', async () => {
		const captures = contentService({ now: new Date('2026-12-24T17:00:00.000Z') }).captures;
		const { chapterId } = await bookAndChapter(learnerA.id, `${filler(150)} reluctant.`);
		const { chapterId: chapterB } = await bookAndChapter(learnerB.id);

		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: '  reluctant ',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const capture = created.capture;
		expect(capture).toMatchObject({
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual',
			lemma: 'reluctant',
			zipf: 3.81,
			// H-303: triage determinista al crear (sugerido; final solo al confirmar).
			triageSuggested: 'high_value',
			triageFinal: null,
			triageRulesVersion: 'triage-v1',
			triageReason: 'common_exam',
			proposedChunk: null,
			chunkAccepted: null,
			senseId: null,
			learnerItemId: null,
			senseCandidates: [],
			overloadWarning: false,
			chapterHighValueCount: 0,
			status: 'triaged',
			createdAt: '2026-12-24T17:00:00.000Z'
		});
		expect(capture.gloss).toBeTruthy();
		expect(wordCount(capture.gloss!)).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);
		expect(capture.serverSeq).toBeGreaterThan(0);
		expect(capture.id).toMatch(/^[0-9a-f-]{36}$/);

		// C-11 real: lematiza antes de consultar (hesitated → hesitate 3.79;
		// children → child 5.3, no la flexión 5.47) y glosa presente.
		const hesitated = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'hesitated',
			sentence: null,
			channel: 'manual'
		});
		expect(hesitated.ok && hesitated.capture).toMatchObject({
			selection: 'hesitated',
			lemma: 'hesitate',
			zipf: 3.79,
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			status: 'triaged'
		});
		expect(hesitated.ok && hesitated.capture.gloss).toBeTruthy();
		const children = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'children',
			channel: 'manual'
		});
		expect(children.ok && children.capture).toMatchObject({ selection: 'children', lemma: 'child', zipf: 5.3 });
		expect(children.ok && children.capture.gloss).toBeTruthy();
		const unknown = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'qah302zzz',
			channel: 'manual'
		});
		expect(unknown.ok && unknown.capture).toMatchObject({
			selection: 'qah302zzz',
			lemma: 'qah302zzz',
			zipf: null,
			gloss: null,
			triageSuggested: 'book_only',
			triageReason: 'book_specific',
			status: 'triaged'
		});

		// Filas reales: id, dueño, capítulo, sentence privada, glosa y triage sugerido (H-303).
		const row = await captureRow(capture.id);
		expect(row).toMatchObject({
			id: capture.id,
			learner_id: learnerA.id,
			chapter_id: chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual',
			lemma: 'reluctant',
			triage_suggested: 'high_value',
			triage_final: null,
			triage_rules_version: 'triage-v1',
			triage_reason: 'common_exam',
			proposed_chunk: null,
			chunk_accepted: null,
			sense_id: null,
			learner_item_id: null,
			status: 'triaged'
		});
		expect(row.gloss).toBeTruthy();
		expect(Number(row.zipf)).toBe(3.81);
		expect(row.field_versions.selection.updatedAt).toBe('2026-12-24T17:00:00.000Z');
		expect(row.field_versions.sentence.updatedAt).toBe('2026-12-24T17:00:00.000Z');

		// Listado propio (capítulo/orden), get propio; B no ve nada de A.
		const listA = await captures.listCaptures(learnerA.id);
		expect(listA.map((item) => item.id)).toContain(capture.id);
		expect(listA).toHaveLength(4);
		expect((await captures.listCaptures(learnerA.id, { chapterId })).length).toBe(4);
		expect(await captures.listCaptures(learnerA.id, { chapterId: chapterB })).toEqual([]);
		expect(await captures.listCaptures(learnerB.id)).toEqual([]);
		expect(await captures.getCapture(learnerA.id, capture.id)).toMatchObject({ id: capture.id });
		expect(await captures.getCapture(learnerB.id, capture.id)).toBeNull();
		expect(await captures.getCapture(learnerA.id, randomUUID())).toBeNull();
		expect(await captures.getCapture(learnerA.id, 'not-a-uuid')).toBeNull();

		// Validaciones de la API online.
		expect(
			await captures.createCapture(learnerA.id, { chapterId, selection: '', channel: 'manual' })
		).toEqual({ ok: false, error: { code: 'invalid_payload' } });
		expect(
			await captures.createCapture(learnerA.id, {
				chapterId,
				selection: 'x',
				sentence: 'w '.repeat(41).trim(),
				channel: 'manual'
			})
		).toEqual({ ok: false, error: { code: 'invalid_payload' } });
		expect(
			await captures.createCapture(learnerA.id, {
				chapterId,
				selection: 'x',
				channel: 'reader' as never
			})
		).toEqual({ ok: false, error: { code: 'invalid_payload' } });
		// Capítulo ajeno/inexistente → chapter_not_found (sin revelar).
		expect(
			await captures.createCapture(learnerA.id, {
				chapterId: chapterB,
				selection: 'reluctant',
				channel: 'manual'
			})
		).toEqual({ ok: false, error: { code: 'chapter_not_found' } });
		expect(
			await captures.createCapture(learnerA.id, {
				chapterId: randomUUID(),
				selection: 'reluctant',
				channel: 'manual'
			})
		).toEqual({ ok: false, error: { code: 'chapter_not_found' } });
	});
});

describe('H-302 · sync de capturas (create/update/listChanged) y LWW real', () => {
	it('created: idempotencia/conflicto/capítulo ajeno/validación; pull por cursor y página; A/B', async () => {
		const captureSvc = contentService().captures;
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { chapterId: chapterB } = await bookAndChapter(learnerB.id);
		const occurredAt = new Date('2026-12-24T17:00:00.000Z');
		const base = {
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual' as const,
			occurredAt,
			receivedAt: new Date(),
			clockSkew: false
		};
		const captureId = randomUUID();
		expect(await captureSvc.applyCaptureCreated(learnerA.id, { ...base, captureId })).toEqual({
			status: 'accepted'
		});
		// Mismo id + mismo contenido → duplicate; mismo id + otro contenido → conflict.
		expect(await captureSvc.applyCaptureCreated(learnerA.id, { ...base, captureId })).toEqual({
			status: 'duplicate'
		});
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, {
				...base,
				captureId,
				sentence: 'Other sentence.'
			})
		).toEqual({ status: 'rejected', reason: 'capture_conflict' });
		// Otro learner con el id de A → capture_conflict (sin revelar); capítulo de A → chapter_not_found.
		expect(
			await captureSvc.applyCaptureCreated(learnerB.id, {
				...base,
				captureId,
				chapterId: chapterB,
				sentence: 'Other sentence.'
			})
		).toEqual({ status: 'rejected', reason: 'capture_conflict' });
		expect(
			await captureSvc.applyCaptureCreated(learnerB.id, {
				...base,
				captureId: randomUUID(),
				chapterId
			})
		).toEqual({ status: 'rejected', reason: 'chapter_not_found' });

		// Validación (sync normaliza en auth, pero content revalida).
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, { ...base, captureId: 'nope' })
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, {
				...base,
				captureId: randomUUID(),
				selection: 'x'.repeat(201)
			})
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, {
				...base,
				captureId: randomUUID(),
				sentence: 'w '.repeat(41).trim()
			})
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, {
				...base,
				captureId: randomUUID(),
				channel: 'kindle' as const
			})
		).toEqual({ status: 'accepted' }); // canal válido

		// Pull propio: glosa/lemma/zipf/sentence/serverSeq; B no ve nada de A.
		const pull = await captureSvc.listChangedCaptures(learnerA.id, { cursor: 0, limit: 10 });
		const view = pull.captures.find((item) => item.id === captureId) as CaptureView;
		expect(view).toMatchObject({
			id: captureId,
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual',
			status: 'triaged',
			lemma: 'reluctant',
			zipf: 3.81,
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			triageFinal: null
		});
		expect(view.gloss).toBeTruthy();
		expect(view.serverSeq).toBeGreaterThan(0);
		expect(pull.hasMore).toBe(false);
		expect(JSON.stringify(view)).toContain('She was reluctant to speak.');
		const pullB = await captureSvc.listChangedCaptures(learnerB.id, { cursor: 0, limit: 10 });
		expect(pullB.captures).toEqual([]);
		expect(JSON.stringify(pullB)).not.toContain(captureId);
		expect(JSON.stringify(pullB)).not.toContain('She was reluctant to speak.');

		// Página: 3 capturas nuevas → limit 2 = 2 + hasMore; cursor siguiente trae el resto.
		const moreIds = [randomUUID(), randomUUID(), randomUUID()];
		for (const id of moreIds) {
			expect(
				await captureSvc.applyCaptureCreated(learnerA.id, {
					...base,
					captureId: id,
					selection: 'reluctant'
				})
			).toEqual({ status: 'accepted' });
		}
		const page1 = await captureSvc.listChangedCaptures(learnerA.id, { cursor: 0, limit: 2 });
		expect(page1.captures).toHaveLength(2);
		expect(page1.hasMore).toBe(true);
		const cursor1 = page1.captures[1]!.serverSeq;
		const page2 = await captureSvc.listChangedCaptures(learnerA.id, { cursor: cursor1, limit: 2 });
		expect(page2.captures).toHaveLength(2);
		expect(page2.hasMore).toBe(true); // hay 5 en total (captureId + kindle + 3)
		const page3 = await captureSvc.listChangedCaptures(learnerA.id, {
			cursor: page2.captures.at(-1)!.serverSeq,
			limit: 2
		});
		expect(page3.captures).toHaveLength(1);
		expect(page3.hasMore).toBe(false);
		const allSequences = [...page1.captures, ...page2.captures, ...page3.captures].map(
			(item) => item.serverSeq
		);
		expect(allSequences).toEqual([...allSequences].sort((a, b) => a - b));
		expect(new Set(allSequences).size).toBe(5);
		const beyond = await captureSvc.listChangedCaptures(learnerA.id, {
			cursor: page3.captures.at(-1)!.serverSeq,
			limit: 10
		});
		expect(beyond.captures).toEqual([]);
	});

	it('updated: LWW por campo (nueva gana, vieja no pisa, empate por deviceId), trigger y privacidad', async () => {
		const captureSvc = contentService().captures;
		const { chapterId } = await bookAndChapter(learnerA.id);
		const captureId = randomUUID();
		const occurredAt = new Date('2026-12-24T17:00:00.000Z');
		expect(
			await captureSvc.applyCaptureCreated(learnerA.id, {
				captureId,
				chapterId,
				selection: 'reluctant',
				sentence: 'She was reluctant to speak.',
				channel: 'manual',
				occurredAt,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		const created = await captureRow(captureId);
		const seqAfterCreate = Number(created.server_seq);

		// Actualización nueva: frase + triage_final + chunk_accepted + proposed_chunk.
		const updatedAt = new Date('2026-12-24T17:03:00.000Z');
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: {
					sentence: 'A corrected private sentence.',
					triageFinal: 'book_only',
					chunkAccepted: true,
					proposedChunk: 'turn down'
				},
				updatedAt,
				deviceId: 'device-a',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		const row1 = await captureRow(captureId);
		expect(row1).toMatchObject({
			sentence: 'A corrected private sentence.',
			triage_final: 'book_only',
			chunk_accepted: true,
			proposed_chunk: 'turn down'
		});
		expect(Number(row1.server_seq)).toBeGreaterThan(seqAfterCreate);
		expect(row1.field_versions.sentence).toEqual({
			updatedAt: updatedAt.toISOString(),
			deviceId: 'device-a'
		});
		// El pull incremental trae la captura actualizada.
		const delta = await captureSvc.listChangedCaptures(learnerA.id, {
			cursor: seqAfterCreate,
			limit: 10
		});
		expect(delta.captures.find((item) => item.id === captureId)).toMatchObject({
			sentence: 'A corrected private sentence.',
			triageFinal: 'book_only',
			chunkAccepted: true,
			proposedChunk: 'turn down'
		});

		// Actualización antigua: no pisa (accepted, sin cambios ni bump de seq).
		const seqBeforeStale = Number(row1.server_seq);
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { sentence: 'Old stale sentence.' },
				updatedAt: new Date('2026-12-24T17:02:00.000Z'),
				deviceId: 'device-z',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		expect((await captureRow(captureId)).sentence).toBe('A corrected private sentence.');
		expect(Number((await captureRow(captureId)).server_seq)).toBe(seqBeforeStale);

		// Empate de updatedAt: gana deviceId mayor; menor no pisa; igual no pisa.
		const tieAt = new Date('2026-12-24T17:05:00.000Z');
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { sentence: 'Tie device-a.' },
				updatedAt: tieAt,
				deviceId: 'device-a',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		expect((await captureRow(captureId)).sentence).toBe('Tie device-a.');
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { sentence: 'Tie device-b.' },
				updatedAt: tieAt,
				deviceId: 'device-b',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		expect((await captureRow(captureId)).sentence).toBe('Tie device-b.');
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { sentence: 'Tie device-a late.' },
				updatedAt: tieAt,
				deviceId: 'device-a',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		expect((await captureRow(captureId)).sentence).toBe('Tie device-b.');
		// Campos no presentes no se tocan (otro campo con versión inicial createdAt).
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { selection: 'hesitated' },
				updatedAt: new Date('2026-12-24T17:04:00.000Z'),
				deviceId: 'device-c',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'accepted' });
		const afterSelection = await captureRow(captureId);
		expect(afterSelection.selection).toBe('hesitated');
		expect(afterSelection.lemma).toBe('hesitate'); // H-303: al editar selection se recalculan glosa/lema/triage
		expect(afterSelection.triage_suggested).toBe('high_value');
		expect(afterSelection.triage_reason).toBe('common_exam');

		// Dueño: B no actualiza la captura de A; id inexistente → capture_not_found.
		expect(
			await captureSvc.applyCaptureUpdated(learnerB.id, {
				captureId,
				fields: { sentence: 'hijack' },
				updatedAt: new Date('2026-12-24T18:00:00.000Z'),
				deviceId: 'device-b',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'capture_not_found' });
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId: randomUUID(),
				fields: { sentence: 'x' },
				updatedAt: new Date('2026-12-24T18:00:00.000Z'),
				deviceId: null,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'capture_not_found' });
		// Validación de campos.
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { selection: null } as never,
				updatedAt: new Date('2026-12-24T18:00:00.000Z'),
				deviceId: null,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { sentence: 'w '.repeat(41).trim() },
				updatedAt: new Date('2026-12-24T18:00:00.000Z'),
				deviceId: null,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			await captureSvc.applyCaptureUpdated(learnerA.id, {
				captureId,
				fields: { proposedChunk: 'one two three four five six seven eight nine' },
				updatedAt: new Date('2026-12-24T18:00:00.000Z'),
				deviceId: null,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'invalid_payload' });

		// B no ve la captura ni su frase en su pull.
		const pullB = await captureSvc.listChangedCaptures(learnerB.id, { cursor: 0, limit: 10 });
		expect(pullB.captures).toEqual([]);
		expect(JSON.stringify(pullB)).not.toContain(captureId);
		expect(JSON.stringify(pullB)).not.toContain('Tie device-b.');
	});
});

describe('H-302 · Reader: capítulo privado + chunks PHaVE/C-07 (sin LLM) y glosa C-11', () => {
	it('readerChapter solo dueño; pasaje privado; chunks con offsets exactos, ordenados y sin solape; sin sentence', async () => {
		const captureSvc = contentService().captures;
		const frame = readFrameSample();
		const verb = readPhaveVerb();
		const passage = `${filler(150)} ${verb} ${frame.example} ${filler(20)}.`;
		const { bookId, chapterId } = await bookAndChapter(learnerA.id, passage);
		const { bookId: bookB, chapterId: chapterB } = await bookAndChapter(learnerB.id, passage);

		const view = (await captureSvc.readerChapter(learnerA.id, bookId, chapterId)) as ReaderChapterView;
		expect(view).not.toBeNull();
		expect(view.chapter).toEqual({
			id: chapterId,
			bookId,
			number: 1,
			title: 'Capture chapter',
			bookTitle: 'Capture book',
			author: 'Author'
		});
		expect(view.passage).toBe(passage);
		expect(view.chunks.length).toBeGreaterThanOrEqual(2);
		const phave = view.chunks.find((chunk) => chunk.kind === 'phave');
		const frameChunk = view.chunks.find((chunk) => chunk.kind === 'frame');
		expect(phave).toBeTruthy();
		expect(frameChunk).toBeTruthy();
		expect(phave!.label).toBeNull();
		expect(frameChunk!.label).toBe(frame.function);
		expect(phave!.text.toLowerCase()).toContain(verb.split(/\s+/)[0]!.toLowerCase());
		for (const chunk of view.chunks) {
			expect(chunk.end).toBeGreaterThan(chunk.start);
			expect(chunk.start).toBeGreaterThanOrEqual(0);
			expect(chunk.end).toBeLessThanOrEqual(passage.length);
			expect(passage.slice(chunk.start, chunk.end)).toBe(chunk.text);
		}
		for (let index = 1; index < view.chunks.length; index += 1) {
			expect(view.chunks[index]!.start).toBeGreaterThanOrEqual(view.chunks[index - 1]!.end);
		}
		// El load del Reader no incluye `sentence` (ni capturas).
		expect(view).not.toHaveProperty('captures');
		expect(JSON.stringify(view)).not.toContain('sentence');

		// Ajeno / inexistente / libro que no corresponde → null (la ruta da 404).
		expect(await captureSvc.readerChapter(learnerB.id, bookId, chapterId)).toBeNull();
		expect(await captureSvc.readerChapter(learnerA.id, bookB, chapterId)).toBeNull();
		expect(await captureSvc.readerChapter(learnerA.id, bookId, chapterB)).toBeNull();
		expect(await captureSvc.readerChapter(learnerA.id, bookId, randomUUID())).toBeNull();
		expect(await captureSvc.readerChapter(learnerA.id, 'nope', chapterId)).toBeNull();
		expect(await captureSvc.readerChapter(learnerA.id, bookId, 'nope')).toBeNull();
	});

	it('gloss C-11: lematiza (hesitated/glanced/children), expresión verbal, desconocido y sin LLM', async () => {
		const captureSvc = contentService().captures;
		const hesitated = await captureSvc.gloss('hesitated');
		expect(hesitated.lemma).toBe('hesitate');
		expect(hesitated.zipf).toBe(3.79);
		expect(hesitated.gloss).toBeTruthy();
		expect(hesitated.source).toBe('wordnet');
		const glanced = await captureSvc.gloss('glanced');
		expect(glanced.lemma).toBe('glance');
		expect(glanced.zipf).toBe(3.91);
		expect(glanced.gloss).toBeTruthy();
		expect(glanced.source).toBe('wordnet');
		const children = await captureSvc.gloss('children');
		expect(children.lemma).toBe('child');
		expect(children.zipf).toBe(5.3);
		expect(children.zipf).not.toBe(5.47);
		const reluctant = await captureSvc.gloss('reluctant');
		expect(reluctant).toMatchObject({ lemma: 'reluctant', zipf: 3.81, source: 'wordnet' });
		expect(reluctant.gloss).toBeTruthy();
		const phrase = await captureSvc.gloss('turned down');
		expect(phrase.lemma).toBe('turn down');
		expect(phrase.gloss).toBeTruthy();
		expect(phrase.source).toBe('phave');
		expect(phrase.meanings.length).toBeGreaterThanOrEqual(2);
		expect(phrase.meanings.length).toBeLessThanOrEqual(3);
		expect(phrase.meanings[0]?.source).toBe('phave');
		expect(phrase.gloss).toBe(phrase.meanings[0]?.gloss);
		// STH/SB solo se expanden al mostrar; el dato guardado no cambia.
		for (const meaning of phrase.meanings) expect(meaning.gloss).not.toMatch(/\b(?:STH|SB)\b/);
		for (const result of [glanced, reluctant, phrase]) {
			expect(wordCount(result.gloss!)).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);
		}
		expect(await captureSvc.gloss('qah302zzz')).toEqual({
			lemma: 'qah302zzz',
			zipf: null,
			gloss: null,
			source: 'none',
			meanings: []
		});
		// Encargo tanda 2 · "going over" (the conversation) → "go over": PHaVE
		// primero y 2–3 significados para que el estudiante elija el del contexto.
		const goingOver = await captureSvc.gloss('going over');
		expect(goingOver.lemma).toBe('go over');
		expect(goingOver.source).toBe('phave');
		expect(goingOver.meanings.length).toBeGreaterThanOrEqual(2);
		expect(goingOver.meanings.length).toBeLessThanOrEqual(3);
		expect(goingOver.meanings[0]).toMatchObject({ source: 'phave' });
		expect(goingOver.meanings[0]?.senseId).toBeTruthy();
		expect(goingOver.gloss).toBe(goingOver.meanings[0]!.gloss);
		expect(new Set(goingOver.meanings.map((meaning) => meaning.gloss)).size).toBe(goingOver.meanings.length);

		// La glosa no toca BD ni requiere dueño/capítulo; no devuelve sentence.
		expect(JSON.stringify(await captureSvc.gloss('reluctant'))).not.toContain('sentence');

		// El fallback PHaVE usa los sentidos PHaVE reales (importados en beforeEach):
		// una expresión PHaVE sin glosa WordNet recibe su definición como glosa.
		const source = createReferenceSource();
		const loaded = await source.load();
		const phaveWithoutWordnet = [...new Set((await contentService().phave.list()).map((sense) => sense.verb))].find(
			(verb) => !loaded.reference.glosses[verb]
		);
		if (phaveWithoutWordnet) {
			const fallback = await captureSvc.gloss(phaveWithoutWordnet);
			expect(fallback.lemma).toBeTruthy();
			expect(fallback.source === 'phave' || fallback.source === 'none').toBe(true);
			if (fallback.source === 'phave') {
				expect(fallback.gloss).toBeTruthy();
				expect(wordCount(fallback.gloss!)).toBeLessThanOrEqual(CAPTURE_LIMITS.glossMaxWords);
			}
		}
	});
});
