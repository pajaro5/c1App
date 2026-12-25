/**
 * H-303 · cadena REAL content.captures → learner (applyCaptureTriage) →
 * learner.contexts → sync pull.contexts (BD c1_test; migraciones 0014/0015).
 *
 * Wiring de test: `createContentFor` con `captureLearner` que llama al
 * `LearnerService` real (mismo patrón que `src/lib/server/content-triage.ts`
 * en la app); `createSyncFor` con learner real y `content.captures`.
 * Cubre: captura offline → triage sugerido (`status:'triaged'`, sin ítem ni
 * contexto); confirmar `high_value` → ítem `captured` origin capture +
 * `capture_id` + contexto `book`; pull `contexts` propio (A/B); retiro
 * `book_only` de ítem prístino → borrado en cascada; retiro con intentos →
 * conserva ítem, retira contexto; `sentence`/contexto nunca en pull de B.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	TEST_RELEASE_REF,
	acquireContentTestLock,
	closeContentTest,
	db as contentDb,
	pool,
	releaseContentTestLock,
	resetContentTables
} from '../content/helpers';
import * as learnerSchema from '../../../src/lib/server/modules/learner/infrastructure/schema';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createLearnerFor } from '../../../src/lib/server/modules/learner/infrastructure/composition';
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import { createSyncFor } from '../../../src/lib/server/sync';
import type { SyncPlanningSource } from '../../../src/lib/server/sync';
import type { SyncCaptureGateway } from '../../../src/lib/server/ports/sync';
import type { SyncCaptureRecord } from '../../../src/lib/client/captures-core';

const learnerDb = drizzle(pool, { schema: learnerSchema });
const syncDb = drizzle(pool, { schema: syncSchema });
const learner = createLearnerFor(learnerDb, { enableFuzz: false });
const content = createContentFor(contentDb, {
	releaseRef: TEST_RELEASE_REF,
	captureLearner: {
		applyCaptureTriage: (learnerId, input) => learner.applyCaptureTriage(learnerId, input)
	}
});
const realCaptures = (content as unknown as { captures?: SyncCaptureGateway }).captures;

const fakePlanning: SyncPlanningSource = {
	listChangedSnapshotsSince: async () => ({ plans: [], hasMore: false }),
	getEstimatesForSync: async () => null,
	completeOfflineSession: async () => ({ status: 'accepted' })
};

const NOW = new Date('2026-12-24T17:00:00.000Z');
const createdUsers = new Set<string>();

function syncService() {
	return createSyncFor(syncDb, {
		learner,
		planning: fakePlanning,
		captures: realCaptures ?? null,
		content: { getVersion: async () => 'docs-v0.8.44' },
		clock: { now: () => NOW }
	});
}

async function createUser(label: string): Promise<string> {
	const id = randomUUID();
	createdUsers.add(id);
	await pool.query(
		`insert into identity.users (id, email, display_name, status, created_at)
		 values ($1, $2, $3, 'active', now())`,
		[id, `h303ctx-${label}-${id.slice(0, 8)}@example.test`, `H303 ${label}`]
	);
	return id;
}

async function bookAndChapter(learnerId: string): Promise<string> {
	const book = await content.reading.createBook(learnerId, { title: 'H303 contexts book' });
	if (!book.ok) throw new Error('book not created');
	const chapter = await content.reading.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'H303 contexts chapter',
		passage: Array.from({ length: 150 }, (_, i) => (i === 0 ? 'h303marker' : `w${i + 1}`)).join(' ')
	});
	if (!chapter.ok) throw new Error('chapter not created');
	return chapter.chapter.id;
}

function startOutbox(
	service: ReturnType<typeof syncService>,
	learnerId: string,
	mutations: Array<{ mutation_id: string; type: string; occurred_at: string; payload: unknown }>
) {
	return service.push(learnerId, { mutations } as never);
}

function captureCreated(
	chapterId: string,
	captureId: string,
	selection: string,
	sentence: string | null,
	occurredAt = '2026-12-24T17:00:00.000Z'
) {
	return {
		mutation_id: randomUUID(),
		type: 'capture.created',
		occurred_at: occurredAt,
		payload: {
			capture: { id: captureId, chapter_id: chapterId, selection, sentence, channel: 'manual' }
		}
	};
}

function captureUpdated(
	captureId: string,
	fields: Record<string, unknown>,
	options: { updatedAt?: string; deviceId?: string } = {}
) {
	return {
		mutation_id: randomUUID(),
		type: 'capture.updated',
		occurred_at: options.updatedAt ?? '2026-12-24T17:02:00.000Z',
		payload: {
			capture_id: captureId,
			fields,
			updated_at: options.updatedAt ?? '2026-12-24T17:02:00.000Z',
			device_id: options.deviceId ?? 'device-a'
		}
	};
}

async function pushOne(
	service: ReturnType<typeof syncService>,
	learnerId: string,
	mutation: ReturnType<typeof captureCreated> | ReturnType<typeof captureUpdated>
) {
	const result = await startOutbox(service, learnerId, [mutation]);
	return result.results[0]!;
}

async function captureRow(captureId: string) {
	const result = await pool.query<{
		status: string;
		triage_suggested: string | null;
		triage_final: string | null;
		sense_id: string | null;
		learner_item_id: string | null;
	}>(`select status, triage_suggested, triage_final, sense_id, learner_item_id from content.captures where id = $1`, [
		captureId
	]);
	return result.rows[0] ?? null;
}

beforeAll(async () => {
	await acquireContentTestLock();
});
afterAll(async () => {
	try {
		// `content.books.learner_id` referencia `identity.users` sin cascada: se
		// vacían las tablas de content (y lo que cuelga) antes de borrar usuarios.
		await resetContentTables();
		const ids = [...createdUsers];
		if (ids.length > 0) {
			await pool.query('delete from sync.processed_mutations where learner_id = any($1::uuid[])', [ids]);
			await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
		}
	} finally {
		await releaseContentTestLock();
		await closeContentTest();
	}
});
beforeEach(async () => {
	await resetContentTables();
});

describe('H-303 · cadena real content→learner→contexts→sync', () => {
	it('offline → triage sugerido (sin ítem/contexto); confirmar high → captured + contexto + pull.contexts; retiro prístino borra; con intentos conserva', async () => {
		expect(realCaptures).toBeTruthy();
		const learnerId = await createUser('chain');
		const chapterId = await bookAndChapter(learnerId);
		const svc = syncService();
		const captureId = randomUUID();
		const sentence = 'She was reluctant to speak in front of the class.';

		// 1) Captura offline: al sincronizar, content sugiere triage; NO crea ítem
		// ni contexto ni fija triage_final (decisión m).
		expect(
			await pushOne(svc, learnerId, captureCreated(chapterId, captureId, 'reluctant', sentence))
		).toMatchObject({ status: 'accepted' });
		const afterCreate = await captureRow(captureId);
		expect(afterCreate).toMatchObject({
			status: 'triaged',
			triage_suggested: 'high_value',
			triage_final: null,
			learner_item_id: null
		});
		const pull0 = await svc.pull(learnerId, 0);
		const view0 = (pull0.captures as SyncCaptureRecord[]).find((c) => c.id === captureId)!;
		expect(view0).toMatchObject({
			status: 'triaged',
			triageSuggested: 'high_value',
			triageFinal: null,
			learnerItemId: null
		});
		expect(pull0.contexts).toEqual([]);
		const items0 = await pool.query('select id from learner.learner_items where learner_id = $1', [learnerId]);
		expect(items0.rows).toHaveLength(0);

		// 2) El estudiante confirma high_value (sin sense: no-PHaVE → content crea
		// la acepción runtime y learner crea el ítem captured + contexto book).
		const confirmedAt = '2026-12-24T17:02:00.000Z';
		expect(
			await pushOne(
				svc,
				learnerId,
				captureUpdated(captureId, { triage_final: 'high_value' }, { updatedAt: confirmedAt })
			)
		).toMatchObject({ status: 'accepted' });
		const afterConfirm = await captureRow(captureId);
		expect(afterConfirm).toMatchObject({
			status: 'resolved',
			triage_final: 'high_value'
		});
		expect(afterConfirm!.learner_item_id).toBeTruthy();
		expect(afterConfirm!.sense_id).toBeTruthy();
		const itemResult = await pool.query<{
			id: string;
			mastery_state: string;
			origin: string;
			capture_id: string | null;
			sense_id: string | null;
		}>('select id, mastery_state, origin, capture_id, sense_id from learner.learner_items where id = $1', [
			afterConfirm!.learner_item_id
		]);
		expect(itemResult.rows[0]).toMatchObject({
			mastery_state: 'captured', // R-03: nunca noticed
			origin: 'capture',
			capture_id: captureId,
			sense_id: afterConfirm!.sense_id
		});
		const ctxResult = await pool.query<{
			learner_item_id: string;
			kind: string;
			text: string;
			source: string | null;
			server_seq: string;
		}>('select learner_item_id, kind, text, source, server_seq from learner.contexts where learner_id = $1', [
			learnerId
		]);
		expect(ctxResult.rows).toHaveLength(1);
		expect(ctxResult.rows[0]).toMatchObject({
			learner_item_id: afterConfirm!.learner_item_id,
			kind: 'book',
			text: sentence,
			source: captureId
		});
		expect(Number(ctxResult.rows[0]!.server_seq)).toBeGreaterThan(0);

		const pull1 = await svc.pull(learnerId, pull0.cursor);
		const view1 = (pull1.captures as SyncCaptureRecord[]).find((c) => c.id === captureId)!;
		expect(view1).toMatchObject({
			status: 'resolved',
			triageFinal: 'high_value',
			learnerItemId: afterConfirm!.learner_item_id,
			senseId: afterConfirm!.sense_id
		});
		const contexts1 = pull1.contexts as Array<Record<string, unknown>>;
		expect(contexts1).toHaveLength(1);
		expect(contexts1[0]).toMatchObject({
			learnerItemId: afterConfirm!.learner_item_id,
			kind: 'book',
			text: sentence,
			source: captureId
		});
		const contextsCursor = contexts1[0]!.serverSeq as number;

		// 3) Re-triage a book_only: ítem prístino de esta captura → se borra
		// (captured, 0 intentos, sin otra captura/contexto) y su contexto en cascada.
		const retireAt = '2026-12-24T17:03:00.000Z';
		expect(
			await pushOne(
				svc,
				learnerId,
				captureUpdated(captureId, { triage_final: 'book_only' }, { updatedAt: retireAt })
			)
		).toMatchObject({ status: 'accepted' });
		const afterRetire = await captureRow(captureId);
		expect(afterRetire).toMatchObject({
			status: 'resolved',
			triage_final: 'book_only',
			learner_item_id: null,
			sense_id: null
		});
		expect(
			(await pool.query('select id from learner.learner_items where learner_id = $1', [learnerId])).rows
		).toHaveLength(0);
		expect(
			(await pool.query('select id from learner.contexts where learner_id = $1', [learnerId])).rows
		).toHaveLength(0);
		// El pull incremental trae la captura actualizada (para que el cliente
		// reconcilie el ítem/contexto borrados por `learnerItemId: null`).
		const pull2 = await svc.pull(learnerId, Math.max(pull1.cursor, contextsCursor));
		const view2 = (pull2.captures as SyncCaptureRecord[]).find((c) => c.id === captureId)!;
		expect(view2).toMatchObject({
			status: 'resolved',
			triageFinal: 'book_only',
			learnerItemId: null,
			senseId: null
		});
		expect(pull2.contexts).toEqual([]);

		// 4) Re-confirmar high (misma acepción runtime) crea de nuevo el ítem
		// captured; si ya tiene un intento, el retiro conserva el ítem y solo
		// retira el contexto (aviso de “ítem con historial”).
		expect(
			await pushOne(
				svc,
				learnerId,
				captureUpdated(captureId, { triage_final: 'high_value' }, { updatedAt: '2026-12-24T17:04:00.000Z' })
			)
		).toMatchObject({ status: 'accepted' });
		const afterReconfirm = await captureRow(captureId);
		expect(afterReconfirm).toMatchObject({ status: 'resolved', triage_final: 'high_value' });
		const itemId = afterReconfirm!.learner_item_id;
		expect(itemId).toBeTruthy();
		await pool.query(
			`insert into learner.attempts
			   (id, learner_id, learner_item_id, activity_type, exam_part, subskill_codes, verb, response, occurred_at, family)
			 values ($1, $2, $3, 'h303_test', 'reading', ARRAY['H303'], 'test', '{}'::jsonb, now(), 'first_encounter')`,
			[randomUUID(), learnerId, itemId]
		);
		expect(
			await pushOne(
				svc,
				learnerId,
				captureUpdated(captureId, { triage_final: 'book_only' }, { updatedAt: '2026-12-24T17:05:00.000Z' })
			)
		).toMatchObject({ status: 'accepted' });
		const afterRetireWithHistory = await captureRow(captureId);
		expect(afterRetireWithHistory).toMatchObject({
			status: 'resolved',
			triage_final: 'book_only',
			learner_item_id: itemId
		});
		expect(afterRetireWithHistory!.sense_id).toBeTruthy();
		expect(
			(await pool.query('select id from learner.learner_items where id = $1', [itemId])).rows
		).toHaveLength(1);
		expect(
			(await pool.query('select id from learner.contexts where learner_id = $1', [learnerId])).rows
		).toHaveLength(0);

		// 5) B no ve nada de A (ni captura, ni sentence, ni contexto, ni ítem).
		const otherId = await createUser('other');
		const pullB = await svc.pull(otherId, 0);
		const rawB = JSON.stringify(pullB);
		expect(rawB).not.toContain(captureId);
		expect(rawB).not.toContain(sentence);
		expect(rawB).not.toContain(itemId);
		expect(pullB.contexts).toEqual([]);
		expect(pullB.captures).toEqual([]);
	});
});
