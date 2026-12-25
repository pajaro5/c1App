/**
 * H-303 · Triage, propuesta de chunk, acepción PHaVE/runtime, RN-14 y
 * re-triage (servicio + BD; gateway learner fake en memoria).
 *
 * Cubre: migración `0014` (`captures.triage_reason`, `lexical_items.origin`),
 * reglas 1–6 en `createCapture`/`applyCaptureCreated` (offline solo sugiere),
 * propuesta con guard `llm_transfer`/fake/inyectada/timeout/validación,
 * `chunk_accepted` (selection → chunk; no fija triage_final), `senseCandidates`
 * PHaVE (sin marcar; sin claves), confirmación → `applyCaptureTriage`: ítem
 * `captured` + contexto `book`, reutilización sin duplicar, no-PHaVE runtime
 * `word|chunk` (definición = glosa C-11; sin frase; origin capture; la fila
 * runtime no cuenta como núcleo), C-07 → `triaged` sin ítem (H-305), RN-14
 * (15 confirmadas; aviso 16.ª; al bajar deja de contar), retiro conservador
 * (borra solo si lo creó la captura, captured, sin intentos y sin otra captura/
 * contexto; si no, conserva ítem y quita contexto), `learnerItemId` hint,
 * reintento/idempotencia, LWW de `senseId`, A/B y privacidad de `sentence`.
 * Sin ítems/claves; no imprime pasajes/frases/definiciones.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { createReferenceSource } from '../../../src/lib/server/modules/content/infrastructure/reference-source';
import { findReaderChunks, type ReferenceData } from '../../../src/lib/server/modules/content/domain/captures';
import type {
	CaptureLearnerGateway,
	CaptureLearnerGatewayInput,
	CaptureView,
	ChunkProposer
} from '../../../src/lib/server/ports/content';

const BASE = new Date('2026-12-24T17:00:00.000Z');
const at = (minutes: number): Date => new Date(BASE.getTime() + minutes * 60_000);

interface Learner {
	id: string;
	email: string;
}
const createdEmails: string[] = [];
const createdLearners: string[] = [];

async function makeLearner(label: string): Promise<Learner> {
	const id = randomUUID();
	const email = `h303-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`H303 ${label}`
	]);
	createdEmails.push(email);
	createdLearners.push(id);
	return { id, email };
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `w${index + 1}`).join(' ');
}

async function bookAndChapter(
	learnerId: string,
	passage = `${filler(150)} h303marker.`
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

// ---------------------------------------------------------------------------
// Fake learner (mismo contrato que auth: captured, 1 dueño por captura, retiro conservador)
// ---------------------------------------------------------------------------
interface FakeItem {
	id: string;
	learnerId: string;
	senseId: string | null;
	captureId: string | null;
	masteryState: 'captured' | 'noticed';
	attempts: number;
	reviewLogs: number;
	contexts: Array<{ source: string | null; text: string }>;
}

function createFakeLearner(): {
	gateway: CaptureLearnerGateway;
	items: Map<string, FakeItem>;
	calls: CaptureLearnerGatewayInput[];
	failNext: () => void;
} {
	const items = new Map<string, FakeItem>();
	const calls: CaptureLearnerGatewayInput[] = [];
	let failNextCall = false;
	const gateway: CaptureLearnerGateway = {
		async applyCaptureTriage(learnerId, input) {
			calls.push({ ...input });
			if (failNextCall) {
				failNextCall = false;
				throw new Error('learner down');
			}
			const contextItem =
				[...items.values()].find(
					(item) =>
						item.learnerId === learnerId &&
						item.contexts.some((context) => context.source === input.captureId)
				) ?? null;
			if (input.triageFinal === 'high_value' && input.senseId) {
				let item =
					[...items.values()].find(
						(candidate) => candidate.learnerId === learnerId && candidate.senseId === input.senseId
					) ?? null;
				if (!item) {
					if (contextItem && contextItem.senseId !== input.senseId) {
						// Edge high→high: contexto en A y sense nuevo sin ítem → no crea B.
						return {
							learnerItemId: contextItem.id,
							senseId: contextItem.senseId,
							created: false,
							contextAdded: false,
							removedItem: false,
							removedContext: false
						};
					}
					item = {
						id: randomUUID(),
						learnerId,
						senseId: input.senseId,
						captureId: input.captureId,
						masteryState: 'captured',
						attempts: 0,
						reviewLogs: 0,
						contexts: []
					};
					items.set(item.id, item);
					let contextAdded = false;
					if (input.sentence && input.sentence.trim()) {
						item.contexts.push({ source: input.captureId, text: input.sentence });
						contextAdded = true;
					}
					return {
						learnerItemId: item.id,
						senseId: item.senseId,
						created: true,
						contextAdded,
						removedItem: false,
						removedContext: false
					};
				}
				let contextAdded = false;
				if (input.sentence && input.sentence.trim() && !item.contexts.some((c) => c.source === input.captureId)) {
					item.contexts.push({ source: input.captureId, text: input.sentence });
					contextAdded = true;
				}
				return {
					learnerItemId: item.id,
					senseId: item.senseId,
					created: false,
					contextAdded,
					removedItem: false,
					removedContext: false
				};
			}
			// Retiro (book_only/low_frequency/high sin sense/null).
			const target =
				contextItem ??
				(input.learnerItemId ? items.get(input.learnerItemId) ?? null : null) ??
				[...items.values()].find(
					(item) => item.learnerId === learnerId && item.captureId === input.captureId
				) ??
				null;
			if (!target) {
				return {
					learnerItemId: null,
					senseId: null,
					created: false,
					contextAdded: false,
					removedItem: false,
					removedContext: false
				};
			}
			const hadContext = target.contexts.some((context) => context.source === input.captureId);
			if (hadContext) target.contexts = target.contexts.filter((c) => c.source !== input.captureId);
			const referenced = input.itemReferencedByOtherCapture === true;
			const deletable =
				!referenced &&
				target.captureId === input.captureId &&
				target.masteryState === 'captured' &&
				target.attempts === 0 &&
				target.reviewLogs === 0 &&
				target.contexts.length === 0;
			if (deletable) {
				items.delete(target.id);
				return {
					learnerItemId: null,
					senseId: null,
					created: false,
					contextAdded: false,
					removedItem: true,
					removedContext: hadContext
				};
			}
			return {
				learnerItemId: target.id,
				senseId: target.senseId,
				created: false,
				contextAdded: false,
				removedItem: false,
				removedContext: hadContext
			};
		}
	};
	return { gateway, items, calls, failNext: () => (failNextCall = true) };
}

interface ServiceOptions {
	proposer?: ChunkProposer;
	mode?: 'fake' | 'noop';
	consent?: boolean;
	c1Plus?: boolean;
	learner?: ReturnType<typeof createFakeLearner>;
}
function makeService(options: ServiceOptions = {}) {
	const learner = options.learner ?? createFakeLearner();
	const service = createContentFor(db, {
		releaseRef: { id: 'docs-v0.8.41', commitSha: '26d631bc2d67f86dc5fdf6ca0a819fbc0af63d9d' },
		clock: { now: () => BASE },
		chunkProposerMode: options.mode ?? 'noop',
		...(options.proposer ? { chunkProposer: options.proposer } : {}),
		llmConsent: { hasConsent: async () => options.consent ?? false },
		captureLearner: learner.gateway,
		captureLevel: { isC1Plus: async () => options.c1Plus ?? false }
	});
	return { service, learner, captures: service.captures };
}

async function captureRow(id: string): Promise<{
	id: string;
	selection: string;
	sentence: string | null;
	lemma: string | null;
	zipf: string | null;
	gloss: string | null;
	triage_suggested: string | null;
	triage_final: string | null;
	triage_rules_version: string | null;
	triage_reason: string | null;
	proposed_chunk: string | null;
	chunk_accepted: boolean | null;
	sense_id: string | null;
	learner_item_id: string | null;
	status: string;
	field_versions: Record<string, { updatedAt: string; deviceId: string | null }>;
	server_seq: string;
}> {
	const { rows } = await pool.query(
		`select id, selection, sentence, lemma, zipf, gloss, triage_suggested, triage_final,
		        triage_rules_version, triage_reason, proposed_chunk, chunk_accepted, sense_id,
		        learner_item_id, status, field_versions, server_seq
		   from content.captures where id = $1`,
		[id]
	);
	if (!rows[0]) throw new Error('capture row missing');
	return rows[0] as never;
}

async function captureView(
	captures: ReturnType<typeof createContentFor>['captures'],
	learnerId: string,
	captureId: string
): Promise<CaptureView> {
	const view = await captures.getCapture(learnerId, captureId);
	if (!view) throw new Error('capture view missing');
	return view;
}

async function confirm(
	captures: ReturnType<typeof createContentFor>['captures'],
	learnerId: string,
	captureId: string,
	fields: { triageFinal: 'high_value' | 'low_frequency' | 'book_only'; senseId?: string | null },
	minute = 10,
	deviceId = 'device-a'
): Promise<void> {
	const outcome = await captures.applyCaptureUpdated(learnerId, {
		captureId,
		fields,
		updatedAt: at(minute),
		deviceId,
		receivedAt: new Date(),
		clockSkew: false
	});
	expect(outcome, JSON.stringify(fields)).toEqual({ status: 'accepted' });
}

let learnerA: Learner;
let learnerB: Learner;
let reference: ReferenceData;
let phaveVerbs: string[];
let frames: ReturnType<typeof createReferenceSource> extends never ? never : Awaited<ReturnType<ReturnType<typeof createReferenceSource>['load']>>['frames'];

beforeAll(async () => {
	await acquireContentTestLock();
	const source = createReferenceSource({ referenceDir: path.join(CONTENT_DIR, 'reference'), contentDir: CONTENT_DIR });
	const loaded = await source.load();
	reference = loaded.reference;
	frames = loaded.frames;
	const phave = JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as { verbs: Array<{ verb: string }> };
	phaveVerbs = phave.verbs.map((entry) => entry.verb);
	// C-11 pesa ~9 MB y se parsea en la suite completa; margen de hook.
}, 60_000);

beforeEach(async () => {
	await resetContentTables();
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	learnerA = await makeLearner('a');
	learnerB = await makeLearner('b');
}, 30_000);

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
}, 60_000);

describe('H-303 · 0014: triage_reason y lexical_items.origin', () => {
	it('columnas/checks: origin list por defecto (PHaVE), capture permitido; triage_reason 6 códigos o null', async () => {
		const cols = await pool.query<{ column_name: string }>(
			`select column_name from information_schema.columns
			  where table_schema='content' and table_name='captures' and column_name='triage_reason'`
		);
		expect(cols.rows).toHaveLength(1);
		const origin = await pool.query<{ column_default: string | null; is_nullable: string }>(
			`select column_default, is_nullable from information_schema.columns
			  where table_schema='content' and table_name='lexical_items' and column_name='origin'`
		);
		expect(origin.rows[0]).toEqual({ column_default: "'list'::text", is_nullable: 'NO' });
		const phaveOrigin = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='list'`
		);
		expect(phaveOrigin.rows[0]!.n).toBe(150);
		await expect(
			pool.query(`insert into content.lexical_items (id, lemma, kind, origin) values ($1, 'h303bad', 'word', 'otro')`, [
				randomUUID()
			])
		).rejects.toMatchObject({ code: '23514' });
		const { chapterId } = await bookAndChapter(learnerA.id);
		await expect(
			pool.query(
				`insert into content.captures (id, learner_id, chapter_id, selection, channel, status, created_at, triage_reason)
				 values ($1, $2, $3, 'x', 'manual', 'triaged', now(), 'inventado')`,
				[randomUUID(), learnerA.id, chapterId]
			)
		).rejects.toMatchObject({ code: '23514' });
	});
});

describe('H-303 · createCapture: triage determinista (C-11) y sin auto-final', () => {
	it('reglas 3/5 y estados: high_value/common_exam y book_only/book_specific; status triaged; sin ítem', async () => {
		const { service, learner, captures } = makeService();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: '  reluctant ',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const view = created.capture;
		expect(view).toMatchObject({
			selection: 'reluctant',
			lemma: 'reluctant',
			zipf: 3.81,
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			triageRulesVersion: 'triage-v1',
			triageFinal: null,
			proposedChunk: null,
			chunkAccepted: null,
			senseId: null,
			learnerItemId: null,
			status: 'triaged',
			overloadWarning: false,
			chapterHighValueCount: 0
		});
		expect(view.gloss).toBeTruthy();
		expect(view.senseCandidates).toEqual([]);
		const row = await captureRow(view.id);
		expect(row).toMatchObject({
			triage_suggested: 'high_value',
			triage_final: null,
			triage_rules_version: 'triage-v1',
			triage_reason: 'common_exam',
			status: 'triaged',
			sense_id: null,
			learner_item_id: null
		});
		// Sin confirmar: no se llama al gateway ni se crea ítem.
		expect(learner.calls).toEqual([]);
		expect(learner.items.size).toBe(0);

		for (const [selection, reason] of [
			['Tesserae', 'book_specific'],
			['qah303zzz', 'book_specific']
		] as const) {
			const result = await captures.createCapture(learnerA.id, {
				chapterId,
				selection,
				sentence: null,
				channel: 'manual'
			});
			expect(result.ok, selection).toBe(true);
			if (!result.ok) continue;
			expect(result.capture, selection).toMatchObject({
				triageSuggested: 'book_only',
				triageReason: reason,
				status: 'triaged',
				triageFinal: null
			});
		}
		expect(learner.calls).toEqual([]);
		expect(learner.items.size).toBe(0);
		// El servicio expone `releases` y `captures` en el mismo arreglo.
		expect(typeof service.releases.ensure).toBe('function');
	});

	it('regla 4 · C1+ inyectado: 2,5–3,5 → high_value/less_common; sin C1+ → low_frequency/less_common', async () => {
		const word = Object.keys(reference.zipf)
			.sort()
			.find((candidate) => {
				if (!/^[a-z]{3,}$/.test(candidate)) return false;
				if (phaveVerbs.includes(candidate)) return false;
				const zipf = reference.zipf[candidate]!;
				if (zipf < 2.5 || zipf >= 3.5) return false;
				const entry = reference.glosses[candidate];
				return Boolean(entry && (['n', 'v', 'a', 'r'] as const).some((key) => entry[key]?.trim()));
			});
		expect(word).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const c1 = makeService({ c1Plus: true });
		const high = await c1.captures.createCapture(learnerA.id, {
			chapterId,
			selection: word!,
			channel: 'manual'
		});
		expect(high.ok && high.capture).toMatchObject({
			triageSuggested: 'high_value',
			triageReason: 'less_common'
		});
		const noC1 = makeService({ c1Plus: false });
		const low = await noC1.captures.createCapture(learnerA.id, {
			chapterId,
			selection: word!,
			channel: 'manual'
		});
		expect(low.ok && low.capture).toMatchObject({
			triageSuggested: 'low_frequency',
			triageReason: 'less_common'
		});
	});
});

describe('H-303 · propuesta de chunk: guard, fake, validación y aceptar/rechazar', () => {
	it('sin consentimiento no se llama al ChunkProposer; con consentimiento se valida (9 palabras → null)', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const sentence = 'may the odds be ever in your favour';
		let calls = 0;
		const proposer: ChunkProposer = {
			async propose() {
				calls += 1;
				return 'one two three four five six seven eight nine';
			}
		};
		const noConsent = makeService({ proposer, consent: false });
		const a = await noConsent.captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'odds',
			sentence,
			channel: 'manual'
		});
		expect(a.ok && a.capture).toMatchObject({ proposedChunk: null, triageFinal: null });
		expect(calls).toBe(0);

		const consent = makeService({ proposer, consent: true });
		const b = await consent.captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'odds',
			sentence,
			channel: 'manual'
		});
		expect(calls).toBe(1);
		expect(b.ok && b.capture).toMatchObject({ proposedChunk: null });
	});

	it('propuesta válida inyectada; aceptar actualiza selection → chunk y re-triagea sin fijar triage_final; rechazar conserva', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const sentence = 'may the odds be ever in your favour';
		const proposer: ChunkProposer = {
			async propose({ selection }) {
				return selection === 'odds' ? "the odds are in someone's favour" : null;
			}
		};
		const { captures, learner } = makeService({ proposer, consent: true });
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'odds',
			sentence,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		expect(created.capture).toMatchObject({
			selection: 'odds',
			proposedChunk: "the odds are in someone's favour",
			chunkAccepted: null,
			// Single-word "odds" + propuesta: regla 2 no aplica (solo multi-palabra) → regla 3.
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			status: 'triaged'
		});

		// Rechazar: selection no cambia; proposed se conserva; triage no cambia; sin final.
		await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { chunkAccepted: false },
			updatedAt: at(5),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		let row = await captureRow(id);
		expect(row).toMatchObject({
			selection: 'odds',
			proposed_chunk: "the odds are in someone's favour",
			chunk_accepted: false,
			triage_suggested: 'high_value',
			triage_reason: 'common_exam',
			triage_final: null
		});

		// Aceptar: selection = chunk normalizado; regla 2 useful_chunk; triage_final sigue null.
		const accepted = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { chunkAccepted: true },
			updatedAt: at(6),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(accepted).toEqual({ status: 'accepted' });
		row = await captureRow(id);
		expect(row).toMatchObject({
			selection: "the odds are in someone's favour",
			proposed_chunk: "the odds are in someone's favour",
			chunk_accepted: true,
			triage_suggested: 'high_value',
			triage_reason: 'useful_chunk',
			triage_final: null,
			status: 'triaged'
		});
		const view = await captureView(captures, learnerA.id, id);
		expect(view).toMatchObject({
			selection: "the odds are in someone's favour",
			triageSuggested: 'high_value',
			triageReason: 'useful_chunk',
			triageFinal: null,
			chunkAccepted: true
		});
		// Aceptar no auto-confirma: no hay gateway/ítem todavía.
		expect(learner.calls).toEqual([]);
		expect(learner.items.size).toBe(0);
	});

	it('fake AI_MODE=fake: single word dentro de PHaVE → propone el chunk; aceptar lleva a regla 1 core_list', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService({ mode: 'fake', consent: true });
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'give',
			sentence: 'She decided to give up.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture).toMatchObject({
			selection: 'give',
			proposedChunk: 'give up',
			triageSuggested: 'high_value',
			triageReason: 'common_exam'
		});
		await captures.applyCaptureUpdated(learnerA.id, {
			captureId: created.capture.id,
			fields: { chunkAccepted: true },
			updatedAt: at(5),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		const row = await captureRow(created.capture.id);
		expect(row).toMatchObject({
			selection: 'give up',
			proposed_chunk: 'give up',
			chunk_accepted: true,
			triage_suggested: 'high_value',
			triage_reason: 'core_list',
			triage_final: null
		});
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view.senseCandidates.map((c) => c.senseId).length).toBeGreaterThanOrEqual(1);
		// Confirmar high sin senseId: 1 candidata PHaVE → se elige sola; ítem captured + contexto.
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' });
		const resolved = await captureView(captures, learnerA.id, created.capture.id);
		expect(resolved).toMatchObject({
			triageFinal: 'high_value',
			status: 'resolved',
			learnerItemId: expect.any(String) as string,
			senseId: expect.any(String) as string
		});
		expect(learner.items.size).toBe(1);
		const item = [...learner.items.values()][0]!;
		expect(item).toMatchObject({ masteryState: 'captured', captureId: created.capture.id });
		expect(item.contexts).toEqual([
			{ source: created.capture.id, text: 'She decided to give up.' }
		]);
	});
});

describe('H-303 · PHaVE: elegir acepción, alta del ítem y contexto; reutilizar sin duplicar', () => {
	it('varias acepciones: sin senseId queda triaged; al elegir crea captured+contexto; segunda captura reutiliza', async () => {
		const phave = await contentService().phave.list();
		const counts = new Map<string, number>();
		for (const sense of phave) counts.set(sense.verb, (counts.get(sense.verb) ?? 0) + 1);
		const multi = [...counts.entries()].find(([, count]) => count >= 2)?.[0];
		expect(multi).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const sentence = `They said the show would ${multi}.`;
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: multi!,
			sentence,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		expect(created.capture).toMatchObject({
			triageSuggested: 'high_value',
			triageReason: 'core_list',
			triageFinal: null,
			status: 'triaged'
		});
		expect(created.capture.senseCandidates.length).toBeGreaterThanOrEqual(2);
		for (const candidate of created.capture.senseCandidates) {
			expect(Object.keys(candidate).sort()).toEqual(['definition', 'senseId']);
			expect(candidate.definition.trim().length).toBeGreaterThan(0);
		}
		const chosen = created.capture.senseCandidates[0]!;

		// Confirmar high sin senseId con varias candidatas → triaged, sin ítem/contexto.
		await confirm(captures, learnerA.id, id, { triageFinal: 'high_value' });
		let view = await captureView(captures, learnerA.id, id);
		expect(view).toMatchObject({
			triageFinal: 'high_value',
			status: 'triaged',
			senseId: null,
			learnerItemId: null,
			overloadWarning: false,
			chapterHighValueCount: 1
		});
		expect(learner.items.size).toBe(0);

		// Elegir acepción: ensure → captured + contexto book; resolved.
		await confirm(captures, learnerA.id, id, {
			triageFinal: 'high_value',
			senseId: chosen.senseId
		}, 11, 'device-b');
		view = await captureView(captures, learnerA.id, id);
		expect(view).toMatchObject({
			triageFinal: 'high_value',
			status: 'resolved',
			senseId: chosen.senseId,
			learnerItemId: expect.any(String) as string
		});
		const itemId = view.learnerItemId!;
		expect(learner.items.size).toBe(1);
		const item = learner.items.get(itemId)!;
		expect(item).toMatchObject({
			masteryState: 'captured',
			captureId: id,
			senseId: chosen.senseId
		});
		expect(item.contexts).toEqual([{ source: id, text: sentence }]);
		expect(learner.calls.at(-1)).toMatchObject({
			triageFinal: 'high_value',
			senseId: chosen.senseId,
			itemReferencedByOtherCapture: false,
			learnerItemId: null
		});

		// Segunda captura de la misma acepción: reutiliza ítem (no duplica) y añade contexto.
		const second = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: multi!,
			sentence: `We will ${multi} tomorrow.`,
			channel: 'manual'
		});
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		await confirm(captures, learnerA.id, second.capture.id, {
			triageFinal: 'high_value',
			senseId: chosen.senseId
		}, 12);
		const secondView = await captureView(captures, learnerA.id, second.capture.id);
		expect(secondView).toMatchObject({
			status: 'resolved',
			senseId: chosen.senseId,
			learnerItemId: itemId
		});
		expect(learner.items.size).toBe(1);
		expect(learner.items.get(itemId)!.contexts).toHaveLength(2);
		expect(learner.items.get(itemId)!.contexts.map((c) => c.source).sort()).toEqual(
			[id, second.capture.id].sort()
		);
		expect(view.senseCandidates.map((c) => c.senseId)).toContain(chosen.senseId);
	});

	it('una sola acepción PHaVE: confirmar high sin senseId la elige automáticamente', async () => {
		const phave = await contentService().phave.list();
		const counts = new Map<string, number>();
		for (const sense of phave) counts.set(sense.verb, (counts.get(sense.verb) ?? 0) + 1);
		const single = [...counts.entries()].find(([, count]) => count === 1)?.[0];
		expect(single).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: single!,
			sentence: null,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.senseCandidates).toHaveLength(1);
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			senseId: created.capture.senseCandidates[0]!.senseId,
			triageFinal: 'high_value'
		});
		expect(view.learnerItemId).toBeTruthy();
		// Sin frase → ítem sí, contexto no.
		expect(learner.items.size).toBe(1);
		expect([...learner.items.values()][0]!.contexts).toEqual([]);
	});

	it('senseCandidates excluye acepciones con ficha C-08 reported; con una sola restante confirma sin elegir', async () => {
		const phave = await contentService().phave.list();
		const counts = new Map<string, number>();
		for (const sense of phave) counts.set(sense.verb, (counts.get(sense.verb) ?? 0) + 1);
		const two = [...counts.entries()].find(([, count]) => count === 2)?.[0];
		expect(two).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: two!,
			sentence: `They said the show would ${two}.`,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const candidates = created.capture.senseCandidates;
		expect(candidates).toHaveLength(2);
		const reported = candidates[1]!;
		await pool.query(
			`insert into content.encounter_cards (sense_id, form, definition, now_you, status, source, content_version)
			 values ($1, 'x', 'x', '{}'::jsonb, 'reported', 'ai', 'v1')`,
			[reported.senseId]
		);
		// Al confirmar high sin senseId se recalculan candidatas: la reportada no cuenta
		// y la única restante se elige sola.
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view.senseCandidates.map((candidate) => candidate.senseId)).not.toContain(reported.senseId);
		expect(view.senseCandidates).toHaveLength(1);
		expect(view).toMatchObject({
			status: 'resolved',
			senseId: candidates[0]!.senseId,
			learnerItemId: expect.any(String) as string
		});
		expect(learner.items.size).toBe(1);
		expect([...learner.items.values()][0]!.senseId).toBe(candidates[0]!.senseId);
	});
});

describe('H-303 · no-PHaVE high confirmada: acepción runtime word/chunk', () => {
	it('crea lexical_item word origin=capture + sense con definición=glosa, sin ejemplo/frase; reutiliza y no cuenta como núcleo', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const first = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual'
		});
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const gloss = first.capture.gloss!;
		expect(gloss).toBeTruthy();
		const lexicalBefore = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		expect(lexicalBefore.rows[0]!.n).toBe(0);
		await confirm(captures, learnerA.id, first.capture.id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, first.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			triageFinal: 'high_value',
			senseId: expect.any(String) as string,
			learnerItemId: expect.any(String) as string
		});
		const senseId = view.senseId!;
		// lexical_item runtime + sense (sin frase del libro; pos C-11 'a'; definición=glosa).
		const itemRow = await pool.query<{ id: string; lemma: string; kind: string; pos: string | null; origin: string }>(
			`select li.id, li.lemma, li.kind, li.pos, li.origin
			   from content.lexical_senses ls join content.lexical_items li on li.id = ls.lexical_item_id
			  where ls.id = $1`,
			[senseId]
		);
		expect(itemRow.rows[0]).toMatchObject({
			lemma: 'reluctant',
			kind: 'word',
			pos: 'a',
			origin: 'capture'
		});
		const senseRow = await pool.query<{
			definition: string;
			example: string | null;
			source_list_id: string | null;
			source_rank: number | null;
			source_sense_no: number | null;
			learnability: string | null;
		}>(
			`select definition, example, source_list_id, source_rank, source_sense_no, learnability
			   from content.lexical_senses where id = $1`,
			[senseId]
		);
		expect(senseRow.rows[0]).toMatchObject({
			definition: gloss,
			example: null,
			source_list_id: null,
			source_rank: null,
			source_sense_no: null,
			learnability: null
		});
		// Candidata runtime visible en la captura; el ítem está captured y con contexto.
		expect(view.senseCandidates).toEqual([{ senseId, definition: gloss }]);
		expect(learner.items.get(view.learnerItemId!)!.captureId).toBe(first.capture.id);
		expect(learner.items.get(view.learnerItemId!)!.contexts).toEqual([
			{ source: first.capture.id, text: 'She was reluctant to speak.' }
		]);

		// Segunda captura: la fila runtime NO cuenta como núcleo → sigue common_exam;
		// confirmar high reutiliza la ACEPCIÓN runtime y el ítem (no duplica).
		const second = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'He was reluctant to answer.',
			channel: 'manual'
		});
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.capture).toMatchObject({
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			triageFinal: null
		});
		expect(second.capture.senseCandidates.map((c) => c.senseId)).toContain(senseId);
		await confirm(captures, learnerA.id, second.capture.id, { triageFinal: 'high_value' });
		const secondView = await captureView(captures, learnerA.id, second.capture.id);
		expect(secondView).toMatchObject({
			status: 'resolved',
			senseId,
			learnerItemId: view.learnerItemId
		});
		expect(learner.items.size).toBe(1);
		const runtimeCount = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		expect(runtimeCount.rows[0]!.n).toBe(1);
		const runtimeSenses = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_senses ls join content.lexical_items li on li.id = ls.lexical_item_id where li.origin='capture'`
		);
		expect(runtimeSenses.rows[0]!.n).toBe(1);
	});

	it('chunk no-PHaVE con glosa: aceptar "a bit" → high useful_chunk; confirmar crea lexical_item chunk (pos null) y ítem', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService({ mode: 'fake', consent: true });
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'a bit',
			sentence: 'It was a bit cold.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture).toMatchObject({
			selection: 'a bit',
			proposedChunk: 'a bit',
			triageSuggested: 'high_value',
			triageReason: 'useful_chunk'
		});
		const gloss = created.capture.gloss!;
		expect(gloss).toBeTruthy();
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			triageFinal: 'high_value',
			senseId: expect.any(String) as string,
			learnerItemId: expect.any(String) as string
		});
		const row = await pool.query<{ lemma: string; kind: string; pos: string | null; origin: string; definition: string }>(
			`select li.lemma, li.kind, li.pos, li.origin, ls.definition
			   from content.lexical_senses ls join content.lexical_items li on li.id = ls.lexical_item_id
			  where ls.id = $1`,
			[view.senseId]
		);
		expect(row.rows[0]).toMatchObject({
			lemma: 'a bit',
			kind: 'chunk',
			pos: null,
			origin: 'capture',
			definition: gloss
		});
		expect(learner.items.size).toBe(1);
	});
});

describe('H-303 · marco C-07: high confirmado queda triaged sin ítem (H-305); cuenta RN-14', () => {
	it('selección/chunk de marco C-07: proposed=selección, useful_chunk high; confirmar high no crea ítem/acepción', async () => {
		// Marco real leído en runtime: elegimos un chunk C-07 detectado en su ejemplo, 2–8 palabras.
		const doc = YAML.parse(fs.readFileSync(path.join(CONTENT_DIR, 'functions', 'frames.yaml'), 'utf8')) as {
			frames: Array<Record<string, unknown>>;
		};
		let picked: { selection: string; sentence: string } | null = null;
		for (const frame of doc.frames) {
			if (typeof frame.example !== 'string') continue;
			const chunks = findReaderChunks(frame.example, { phaveVerbs: [], frames });
			const candidate = chunks.find(
				(chunk) => chunk.kind === 'frame' && chunk.text.trim().split(/\s+/).length >= 2 && chunk.text.trim().split(/\s+/).length <= 8
			);
			if (candidate) {
				picked = { selection: candidate.text, sentence: frame.example };
				break;
			}
		}
		expect(picked).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService({ mode: 'fake', consent: true });
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: picked!.selection,
			sentence: picked!.sentence,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture).toMatchObject({
			selection: picked!.selection,
			proposedChunk: picked!.selection.toLowerCase(),
			triageSuggested: 'high_value',
			triageReason: 'useful_chunk'
		});
		const before = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view).toMatchObject({
			triageFinal: 'high_value',
			status: 'triaged',
			senseId: null,
			learnerItemId: null,
			overloadWarning: false,
			chapterHighValueCount: 1
		});
		expect(learner.items.size).toBe(0);
		const after = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
	});
});

describe('H-303 · RN-14: 15 confirmadas → aviso al confirmar la 16.ª; cambiar a book_only descuenta', () => {
	it('overloadWarning/chapterHighValueCount derivados; al cambiar la 16.ª baja el conteo y desaparece', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const ids: string[] = [];
		for (let index = 0; index < 15; index += 1) {
			const created = await captures.createCapture(learnerA.id, {
				chapterId,
				selection: 'reluctant',
				sentence: `Sentence number ${index + 1} with reluctant.`,
				channel: 'manual'
			});
			expect(created.ok).toBe(true);
			if (!created.ok) continue;
			ids.push(created.capture.id);
			await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'high_value' }, 10);
			const view = await captureView(captures, learnerA.id, created.capture.id);
			expect(view).toMatchObject({
				status: 'resolved',
				overloadWarning: false,
				chapterHighValueCount: index + 1
			});
		}
		expect(learner.items.size).toBe(1);
		expect([...learner.items.values()][0]!.contexts).toHaveLength(15);

		// 16.ª: al sugerir no hay aviso (ni final); al confirmar high → aviso true y count 16.
		const sixteenth = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'Sentence number 16 with reluctant.',
			channel: 'manual'
		});
		expect(sixteenth.ok).toBe(true);
		if (!sixteenth.ok) return;
		expect(sixteenth.capture).toMatchObject({
			overloadWarning: false,
			chapterHighValueCount: 15,
			triageFinal: null
		});
		await confirm(captures, learnerA.id, sixteenth.capture.id, { triageFinal: 'high_value' }, 10);
		let view = await captureView(captures, learnerA.id, sixteenth.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			triageFinal: 'high_value',
			overloadWarning: true,
			chapterHighValueCount: 16
		});
		expect(view.learnerItemId).toBeTruthy();
		expect(learner.items.size).toBe(1);
		expect([...learner.items.values()][0]!.contexts).toHaveLength(16);

		// Cambiar la 16.ª a book_only: el ítem tiene 15 contextos de otras capturas y
		// otras capturas lo referencian → conserva ítem; retira su contexto; baja a 15.
		await confirm(captures, learnerA.id, sixteenth.capture.id, { triageFinal: 'book_only' }, 11);
		view = await captureView(captures, learnerA.id, sixteenth.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			triageFinal: 'book_only',
			overloadWarning: false,
			chapterHighValueCount: 15,
			senseId: expect.any(String) as string,
			learnerItemId: expect.any(String) as string
		});
		const lastCall = learner.calls.at(-1)!;
		expect(lastCall.itemReferencedByOtherCapture).toBe(true);
		expect(lastCall.learnerItemId).toBe(view.learnerItemId);
		expect(learner.items.size).toBe(1);
		expect(learner.items.get(view.learnerItemId!)!.contexts).toHaveLength(15);
		// Las demás high_value del capítulo ya no tienen aviso (count 15).
		const all = await captures.listCaptures(learnerA.id, { chapterId });
		for (const capture of all) {
			expect(capture.overloadWarning).toBe(false);
			expect(capture.chapterHighValueCount).toBe(all.length === 16 ? 15 : 15);
		}
		// Reconfirmar high la 16.ª: vuelve a 16 y aviso; reutiliza ítem y re-añade contexto.
		await confirm(captures, learnerA.id, sixteenth.capture.id, { triageFinal: 'high_value' }, 12);
		view = await captureView(captures, learnerA.id, sixteenth.capture.id);
		expect(view).toMatchObject({
			status: 'resolved',
			overloadWarning: true,
			chapterHighValueCount: 16
		});
		expect(learner.items.size).toBe(1);
		expect(learner.items.get(view.learnerItemId!)!.contexts).toHaveLength(16);
	});
});

describe('H-303 · re-triage: borrar solo si lo creó la captura, captured y sin intentos; conservador si no', () => {
	it('high→book_only con ítem prístino creado por la captura: borra ítem/contexto, limpia ids; acepción runtime se conserva', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		await confirm(captures, learnerA.id, id, { triageFinal: 'high_value' });
		let view = await captureView(captures, learnerA.id, id);
		const itemId = view.learnerItemId!;
		expect(view.status).toBe('resolved');
		expect(learner.items.size).toBe(1);
		const runtimeBefore = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		expect(runtimeBefore.rows[0]!.n).toBe(1);

		await confirm(captures, learnerA.id, id, { triageFinal: 'book_only' }, 11);
		view = await captureView(captures, learnerA.id, id);
		expect(view).toMatchObject({
			status: 'resolved',
			triageFinal: 'book_only',
			learnerItemId: null,
			senseId: null
		});
		expect(learner.items.size).toBe(0);
		expect(learner.items.has(itemId)).toBe(false);
		const call = learner.calls.at(-1)!;
		expect(call.itemReferencedByOtherCapture).toBe(false);
		expect(call.learnerItemId).toBe(itemId); // hint de idempotencia
		// La acepción runtime se conserva (ontología compartida; no se borra en re-triage).
		const runtimeAfter = await pool.query<{ n: number }>(
			`select count(*)::int as n from content.lexical_items where origin='capture'`
		);
		expect(runtimeAfter.rows[0]!.n).toBe(1);
		// Y una captura posterior sigue sin contar la runtime como núcleo.
		const later = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: null,
			channel: 'manual'
		});
		expect(later.ok && later.capture).toMatchObject({
			triageSuggested: 'high_value',
			triageReason: 'common_exam'
		});
	});

	it('high→book_only con intentos en el ítem: conserva ítem, retira contexto y mantiene enlace (aviso UI)', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		await confirm(captures, learnerA.id, id, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, id);
		const itemId = view.learnerItemId!;
		learner.items.get(itemId)!.attempts = 2;
		await confirm(captures, learnerA.id, id, { triageFinal: 'low_frequency' }, 11);
		const after = await captureView(captures, learnerA.id, id);
		expect(after).toMatchObject({
			status: 'resolved',
			triageFinal: 'low_frequency',
			learnerItemId: itemId,
			senseId: view.senseId
		});
		expect(learner.items.size).toBe(1);
		expect(learner.items.get(itemId)!.contexts).toEqual([]);
	});
});

describe('H-303 · reintento, LWW de senseId y A/B', () => {
	it('fallo del gateway → rejected unknown sin persistir; reintento idempotente resuelve; LWW no-op llama al gateway sin bumpear', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		learner.failNext();
		const failed = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { triageFinal: 'high_value' },
			updatedAt: at(10),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(failed).toEqual({ status: 'rejected', reason: 'unknown' });
		let row = await captureRow(id);
		expect(row).toMatchObject({ triage_final: null, status: 'triaged', learner_item_id: null });
		expect(learner.items.size).toBe(0);

		// Reintento de la misma mutación: aplica LWW y el gateway idempotente.
		await confirm(captures, learnerA.id, id, { triageFinal: 'high_value' }, 10);
		row = await captureRow(id);
		expect(row).toMatchObject({
			triage_final: 'high_value',
			status: 'resolved',
			sense_id: expect.any(String) as string,
			learner_item_id: expect.any(String) as string
		});
		expect(learner.items.size).toBe(1);
		const seqBefore = Number(row.server_seq);
		const callsBefore = learner.calls.length;

		// LWW no-op (updatedAt más antiguo) sobre captura ya resuelta: accepted, sin bump,
		// y el gateway se vuelve a llamar con el hint (idempotente, no duplica).
		const stale = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { sentence: 'Old stale sentence.' },
			updatedAt: at(-1),
			deviceId: 'device-z',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(stale).toEqual({ status: 'accepted' });
		const afterStale = await captureRow(id);
		expect(afterStale.sentence).toBe('She was reluctant to speak.');
		expect(Number(afterStale.server_seq)).toBe(seqBefore);
		expect(learner.calls.length).toBe(callsBefore + 1);
		expect(learner.calls.at(-1)).toMatchObject({
			triageFinal: 'high_value',
			learnerItemId: row.learner_item_id
		});
		expect(learner.items.size).toBe(1);
		expect([...learner.items.values()][0]!.contexts).toHaveLength(1);
	});

	it('senseId: LWW (antiguo no pisa), candidata inválida → invalid_payload, A/B y sentence privada', async () => {
		const phave = await contentService().phave.list();
		const counts = new Map<string, number>();
		for (const sense of phave) counts.set(sense.verb, (counts.get(sense.verb) ?? 0) + 1);
		const multi = [...counts.entries()].find(([, count]) => count >= 2)?.[0];
		expect(multi).toBeTruthy();
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures } = makeService();
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: multi!,
			sentence: `They said the show would ${multi}.`,
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		const id = created.capture.id;
		const candidates = created.capture.senseCandidates;
		expect(candidates.length).toBeGreaterThanOrEqual(2);
		const first = candidates[0]!;
		const second = candidates[1]!;
		await confirm(captures, learnerA.id, id, { triageFinal: 'high_value', senseId: first.senseId }, 10);
		let view = await captureView(captures, learnerA.id, id);
		expect(view).toMatchObject({ senseId: first.senseId, status: 'resolved' });

		// Actualización antigua de senseId (LWW no-op): no pisa; accepted; sigue first.
		const stale = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { senseId: second.senseId },
			updatedAt: at(9),
			deviceId: 'device-z',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(stale).toEqual({ status: 'accepted' });
		view = await captureView(captures, learnerA.id, id);
		expect(view.senseId).toBe(first.senseId);

		// Candidata que no existe / no es del lema → invalid_payload.
		const bogus = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { senseId: randomUUID() },
			updatedAt: at(20),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(bogus).toEqual({ status: 'rejected', reason: 'invalid_payload' });
		const nonUuid = await captures.applyCaptureUpdated(learnerA.id, {
			captureId: id,
			fields: { senseId: 'nope' },
			updatedAt: at(21),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(nonUuid).toEqual({ status: 'rejected', reason: 'invalid_payload' });

		// A/B: B no ve ni actualiza la captura de A; su pull no trae id/frase.
		expect(await captures.getCapture(learnerB.id, id)).toBeNull();
		const pullB = await captures.listChangedCaptures(learnerB.id, { cursor: 0, limit: 10 });
		expect(pullB.captures).toEqual([]);
		expect(JSON.stringify(pullB)).not.toContain(id);
		expect(JSON.stringify(pullB)).not.toContain('the show would');
		expect(
			await captures.applyCaptureUpdated(learnerB.id, {
				captureId: id,
				fields: { triageFinal: 'book_only' },
				updatedAt: at(30),
				deviceId: 'device-b',
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'capture_not_found' });
		// El pull propio trae sentence (privada) y extras; B no la ve.
		const pullA = await captures.listChangedCaptures(learnerA.id, { cursor: 0, limit: 10 });
		const own = pullA.captures.find((capture) => capture.id === id)!;
		expect(own.sentence).toBe(`They said the show would ${multi}.`);
		expect(own.senseCandidates.length).toBeGreaterThanOrEqual(2);
		expect(own.overloadWarning).toBe(false);
		expect(own.chapterHighValueCount).toBe(1);
		expect(JSON.stringify(pullB)).not.toContain('They said the show would');
	});

	it('applyCaptureCreated (offline/sync): solo sugiere, sin final/ítem; luego confirmar resuelve', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService();
		const captureId = randomUUID();
		const outcome = await captures.applyCaptureCreated(learnerA.id, {
			captureId,
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak.',
			channel: 'manual',
			occurredAt: BASE,
			receivedAt: new Date(),
			clockSkew: false
		});
		expect(outcome).toEqual({ status: 'accepted' });
		const row = await captureRow(captureId);
		expect(row).toMatchObject({
			triage_suggested: 'high_value',
			triage_rules_version: 'triage-v1',
			triage_reason: 'common_exam',
			triage_final: null,
			status: 'triaged',
			learner_item_id: null
		});
		expect(learner.calls).toEqual([]);
		expect(learner.items.size).toBe(0);
		// Duplicado/conflicto siguen igual.
		expect(
			await captures.applyCaptureCreated(learnerA.id, {
				captureId,
				chapterId,
				selection: 'reluctant',
				sentence: 'She was reluctant to speak.',
				channel: 'manual',
				occurredAt: BASE,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'duplicate' });
		expect(
			await captures.applyCaptureCreated(learnerA.id, {
				captureId,
				chapterId,
				selection: 'reluctant',
				sentence: 'Other sentence.',
				channel: 'manual',
				occurredAt: BASE,
				receivedAt: new Date(),
				clockSkew: false
			})
		).toEqual({ status: 'rejected', reason: 'capture_conflict' });

		await confirm(captures, learnerA.id, captureId, { triageFinal: 'high_value' });
		const view = await captureView(captures, learnerA.id, captureId);
		expect(view).toMatchObject({ status: 'resolved', triageFinal: 'high_value' });
		expect(learner.items.size).toBe(1);
	});
});

describe('H-303 · regresión QA: single word en chunk PHaVE, rechazar propuesta y book_only → resolved', () => {
	it('go + go on: rechazar → propuesta conservada; book_only → resolved sin ítem/contexto', async () => {
		const { chapterId } = await bookAndChapter(learnerA.id);
		const { captures, learner } = makeService({ mode: 'fake', consent: true });
		const created = await captures.createCapture(learnerA.id, {
			chapterId,
			selection: 'go',
			sentence: 'They tried to go on qah303p after the meeting.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture).toMatchObject({
			selection: 'go',
			proposedChunk: 'go on',
			chunkAccepted: null,
			triageSuggested: 'high_value',
			triageReason: 'common_exam',
			status: 'triaged'
		});
		await captures.applyCaptureUpdated(learnerA.id, {
			captureId: created.capture.id,
			fields: { chunkAccepted: false },
			updatedAt: at(5),
			deviceId: 'device-a',
			receivedAt: new Date(),
			clockSkew: false
		});
		let row = await captureRow(created.capture.id);
		expect(row).toMatchObject({
			selection: 'go',
			proposed_chunk: 'go on',
			chunk_accepted: false,
			triage_suggested: 'high_value',
			triage_reason: 'common_exam',
			triage_final: null,
			status: 'triaged'
		});
		await confirm(captures, learnerA.id, created.capture.id, { triageFinal: 'book_only' }, 6);
		row = await captureRow(created.capture.id);
		expect(row).toMatchObject({
			selection: 'go',
			proposed_chunk: 'go on',
			chunk_accepted: false,
			triage_final: 'book_only',
			status: 'resolved',
			sense_id: null,
			learner_item_id: null
		});
		const view = await captureView(captures, learnerA.id, created.capture.id);
		expect(view).toMatchObject({
			triageFinal: 'book_only',
			status: 'resolved',
			learnerItemId: null,
			senseId: null,
			overloadWarning: false,
			chapterHighValueCount: 0
		});
		expect(learner.items.size).toBe(0);
		expect(learner.calls.at(-1)).toMatchObject({
			triageFinal: 'book_only',
			learnerItemId: null
		});
	});
});
