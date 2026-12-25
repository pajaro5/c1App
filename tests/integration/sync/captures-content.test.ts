/**
 * H-302 Â· integraciÃ³n REAL de sync de capturas con `getContent().captures` y
 * `content.captures` (migraciÃ³n `0013_captures` de content-dev).
 *
 * Se salta mientras content-dev no haya entregado `getContent().captures`
 * (la otra suite `captures.test.ts` prueba sync con un gateway en memoria).
 * Cuando exista, cubre: captura offline (sin glosa) â†’ push â†’ pull con glosa
 * C-11 real; fila en `content.captures` con id cliente, sentence privada,
 * `server_seq`/trigger; idempotencia/conflicto; LWW real; A/B y privacidad
 * (`sentence` solo dueÃ±o); capÃ­tulo ajeno â†’ `chapter_not_found`.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireContentTestLock,
	closeContentTest,
	contentService,
	pool,
	resetContentTables
} from '../content/helpers';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createDrizzleSyncRepository } from '../../../src/lib/server/modules/sync/infrastructure/repository';
import { createSyncService } from '../../../src/lib/server/modules/sync/application/service';
import type {
	SyncApplyResult,
	SyncCaptureGateway,
	SyncEvaluateResult,
	SyncLearnerGateway,
	SyncPlanningGateway
} from '../../../src/lib/server/ports/sync';
import type { SyncCaptureRecord } from '../../../src/lib/client/captures-core';

const content = contentService();
const realCaptures = (
	content as unknown as { captures?: SyncCaptureGateway }
).captures;
const hasCaptures = Boolean(
	realCaptures &&
		typeof realCaptures.applyCaptureCreated === 'function' &&
		typeof realCaptures.applyCaptureUpdated === 'function' &&
		typeof realCaptures.listChangedCaptures === 'function'
);

const syncDb = drizzle(pool, { schema: syncSchema });
const NOW = '2026-12-24T17:00:00.000Z';
const createdLearners = new Set<string>();

const fakeLearner: SyncLearnerGateway = {
	applyAttempt: async (): Promise<SyncApplyResult> => ({ status: 'accepted' }),
	applyFirstEncounter: async (): Promise<SyncApplyResult> => ({ status: 'accepted' }),
	listChangedItems: async () => ({ items: [], hasMore: false }),
	listChangedAttempts: async () => ({ attempts: [], hasMore: false }),
	listChangedContexts: async () => ({ contexts: [], hasMore: false }),
	listPendingAttempts: async () => ({ attempts: [] }),
	applyEvaluatedAttempt: async (): Promise<SyncEvaluateResult> => 'not_found'
};
const fakePlanning: SyncPlanningGateway = {
	listChangedSnapshots: async () => ({ plans: [], hasMore: false }),
	getEstimates: async () => null,
	completeSession: async () => ({ status: 'accepted' })
};

async function createUser(label: string): Promise<string> {
	const id = randomUUID();
	createdLearners.add(id);
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		`h302c-${label}-${id.slice(0, 8)}@example.test`,
		`H302 ${label}`
	]);
	return id;
}

async function bookAndChapter(learnerId: string): Promise<{ chapterId: string }> {
	const passage = Array.from({ length: 150 }, (_, i) => (i === 0 ? 'h302marker' : `w${i + 1}`)).join(
		' '
	);
	const book = await content.reading.createBook(learnerId, { title: 'Capture book' });
	if (!book.ok) throw new Error('book not created');
	const chapter = await content.reading.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'Capture chapter',
		passage
	});
	if (!chapter.ok) throw new Error('chapter not created');
	return { chapterId: chapter.chapter.id };
}

function service(captures: SyncCaptureGateway | null) {
	return createSyncService({
		repository: createDrizzleSyncRepository(syncDb),
		learner: fakeLearner,
		planning: fakePlanning,
		content: { getVersion: async () => 'docs-v0.8.44' },
		captures,
		clock: { now: () => new Date(NOW) }
	});
}

function created(
	chapterId: string,
	captureId: string,
	selection: string,
	sentence: string | null,
	options: { mutationId?: string; occurredAt?: string } = {}
): Record<string, unknown> {
	return {
		mutation_id: options.mutationId ?? randomUUID(),
		type: 'capture.created',
		occurred_at: options.occurredAt ?? NOW,
		payload: {
			capture: {
				id: captureId,
				chapter_id: chapterId,
				selection,
				sentence,
				channel: 'manual'
			}
		}
	};
}

function updated(
	captureId: string,
	fields: Record<string, unknown>,
	options: { updatedAt?: string; deviceId?: string; mutationId?: string } = {}
): Record<string, unknown> {
	return {
		mutation_id: options.mutationId ?? randomUUID(),
		type: 'capture.updated',
		occurred_at: options.updatedAt ?? NOW,
		payload: {
			capture_id: captureId,
			fields,
			...(options.updatedAt ? { updated_at: options.updatedAt } : {}),
			...(options.deviceId ? { device_id: options.deviceId } : {})
		}
	};
}

async function push(
	svc: ReturnType<typeof service>,
	learnerId: string,
	mutations: unknown[]
): Promise<Array<{ mutation_id: string; status: string; reason?: string }>> {
	return (await svc.push(learnerId, { mutations })).results;
}

async function cleanup(): Promise<void> {
	if (createdLearners.size > 0) {
		const ids = [...createdLearners];
		try {
			await pool.query('delete from content.captures where learner_id = any($1::uuid[])', [ids]);
		} catch {
			// `content.captures` aÃºn no existe (test saltado).
		}
	}
	await resetContentTables();
	if (createdLearners.size > 0) {
		const ids = [...createdLearners];
		await pool.query('delete from sync.processed_mutations where learner_id = any($1::uuid[])', [
			ids
		]);
		await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
		createdLearners.clear();
	}
}

describe.skipIf(!hasCaptures)('H-302 Â· sync de capturas con content real (0013)', () => {
	beforeAll(async () => {
		await acquireContentTestLock();
	});
	beforeEach(async () => {
		await cleanup();
	});
	afterAll(async () => {
		await cleanup();
		await closeContentTest();
	});

	it('captura offline â†’ push â†’ pull con glosa C-11 real; fila en content.captures (id cliente, sentence privada, server_seq); A/B y privacidad', async () => {
		const learnerA = await createUser('a');
		const learnerB = await createUser('b');
		const { chapterId } = await bookAndChapter(learnerA);
		const { chapterId: chapterB } = await bookAndChapter(learnerB);
		const svc = service(realCaptures!);
		const captureId = randomUUID();
		const sentence = 'She was reluctant to speak in front of the class.';
		const mutation = created(chapterId, captureId, 'reluctant', sentence);
		expect((await push(svc, learnerA, [mutation]))[0]).toMatchObject({ status: 'accepted' });

		// Fila real en content.captures: id cliente, dueÃ±o, sentence privada,
		// glosa completada por content y hook de triage H-303.
		const row = await pool.query<{
			id: string;
			learner_id: string;
			chapter_id: string;
			selection: string;
			sentence: string | null;
			channel: string;
			gloss: string | null;
			lemma: string | null;
			status: string;
			server_seq: string;
		}>(
			`select id, learner_id, chapter_id, selection, sentence, channel, gloss, lemma, status, server_seq
			   from content.captures where id = $1`,
			[captureId]
		);
		expect(row.rows).toHaveLength(1);
		expect(row.rows[0]).toMatchObject({
			id: captureId,
			learner_id: learnerA,
			chapter_id: chapterId,
			selection: 'reluctant',
			sentence,
			channel: 'manual',
			// H-303: capture.created offline → triage sugerido en el servidor.
			status: 'triaged'
		});
		expect(row.rows[0]!.gloss).toBeTruthy();
		expect(row.rows[0]!.lemma).toBeTruthy();
		const serverSeq = Number(row.rows[0]!.server_seq);
		expect(Number.isSafeInteger(serverSeq)).toBe(true);

		// Pull de A: la misma captura con glosa/lemma/zipf y su sentence.
		const pullA = await svc.pull(learnerA, 0);
		const capturesA = pullA.captures as SyncCaptureRecord[];
		expect(capturesA.some((c) => c.id === captureId)).toBe(true);
		const viewA = capturesA.find((c) => c.id === captureId)!;
		expect(viewA).toMatchObject({
			id: captureId,
			chapterId,
			selection: 'reluctant',
			sentence,
			channel: 'manual',
			status: 'triaged',
			serverSeq
		});
		expect(viewA.gloss).toBeTruthy();
		expect(viewA.lemma).toBeTruthy();
		// H-303: el servidor sugiere el triage al sincronizar; el estudiante
		// confirma después (`triageFinal` null y sin ítem todavía).
		expect(viewA.triageSuggested).toBeTruthy();
		expect(viewA.triageFinal).toBeNull();
		expect(viewA.learnerItemId).toBeNull();

		// B no ve la captura de A ni su sentence en su pull; no puede actualizarla.
		const pullB = await svc.pull(learnerB, 0);
		expect(JSON.stringify(pullB)).not.toContain(captureId);
		expect(JSON.stringify(pullB)).not.toContain(sentence);
		expect(
			(await push(svc, learnerB, [updated(captureId, { sentence: 'hijack' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_not_found' });
		expect(
			(await push(svc, learnerB, [created(chapterB, captureId, 'reluctant', sentence)]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_conflict' });
		// CapÃ­tulo de A usado por B â†’ chapter_not_found (sin revelar).
		expect(
			(await push(svc, learnerB, [created(chapterId, randomUUID(), 'word', null)]))[0]
		).toMatchObject({ status: 'rejected', reason: 'chapter_not_found' });
		// La fila de A sigue intacta.
		expect((await pool.query('select sentence from content.captures where id = $1', [captureId])).rows[0]).toMatchObject({ sentence });
	});

	it('idempotencia/conflicto y LWW real: versiÃ³n nueva de la frase/triage gana, la antigua no pisa y el trigger bumpea server_seq; pull incremental', async () => {
		const learnerId = await createUser('lww');
		const { chapterId } = await bookAndChapter(learnerId);
		const svc = service(realCaptures!);
		const captureId = randomUUID();
		const first = created(chapterId, captureId, 'reluctant', 'She was reluctant to speak.');
		expect((await push(svc, learnerId, [first]))[0]).toMatchObject({ status: 'accepted' });
		// Mismo lote â†’ duplicate; mismo capture_id+mismo contenido â†’ duplicate.
		expect((await push(svc, learnerId, [first]))[0]).toMatchObject({ status: 'duplicate' });
		expect(
			(await push(svc, learnerId, [created(chapterId, captureId, 'reluctant', 'She was reluctant to speak.')]))[0]
		).toMatchObject({ status: 'duplicate' });
		// Mismo id, otro contenido â†’ capture_conflict.
		expect(
			(await push(svc, learnerId, [created(chapterId, captureId, 'reluctant', 'Other sentence.')]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_conflict' });

		const afterCreate = await svc.pull(learnerId, 0);
		const seqAfterCreate = (afterCreate.captures as SyncCaptureRecord[]).find(
			(c) => c.id === captureId
		)?.serverSeq;
		expect(seqAfterCreate).toBeGreaterThan(0);

		// ActualizaciÃ³n nueva (dentro del margen de +5 min): frase + triage_final.
		const updatedAt = '2026-12-24T17:03:00.000Z';
		expect(
			(
				await push(svc, learnerId, [
					updated(
						captureId,
						{ sentence: 'A corrected private sentence.', triage_final: 'book_only' },
						{ updatedAt, deviceId: 'device-a' }
					)
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		const row1 = await pool.query<{
			sentence: string | null;
			triage_final: string | null;
			server_seq: string;
		}>('select sentence, triage_final, server_seq from content.captures where id = $1', [
			captureId
		]);
		expect(row1.rows[0]).toMatchObject({
			sentence: 'A corrected private sentence.',
			triage_final: 'book_only'
		});
		expect(Number(row1.rows[0]!.server_seq)).toBeGreaterThan(Number(seqAfterCreate));

		// ActualizaciÃ³n antigua: no pisa (LWW), accepted.
		expect(
			(
				await push(svc, learnerId, [
					updated(captureId, { sentence: 'Old stale sentence.' }, {
						updatedAt: '2026-12-24T17:02:00.000Z',
						deviceId: 'device-b'
					})
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		expect(
			(await pool.query('select sentence from content.captures where id = $1', [captureId])).rows[0]
		).toMatchObject({ sentence: 'A corrected private sentence.' });

		// Pull incremental desde el cursor anterior: trae la captura actualizada.
		const delta = await svc.pull(learnerId, afterCreate.cursor);
		const updatedView = (delta.captures as SyncCaptureRecord[]).find((c) => c.id === captureId);
		expect(updatedView).toMatchObject({
			sentence: 'A corrected private sentence.',
			triageFinal: 'book_only'
		});
		// Captura inexistente â†’ capture_not_found.
		expect(
			(await push(svc, learnerId, [updated(randomUUID(), { sentence: 'x' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_not_found' });
	});
});

