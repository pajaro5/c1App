/**
 * H-302 Â· sync de capturas (`capture.created`/`capture.updated`, pull
 * `captures`, offlineâ†’pushâ†’pull, idempotencia/conflicto, LWW, A/B, privacidad,
 * 401 sesiones y pÃ¡gina â‰¤500).
 *
 * Usa el repositorio real de `sync.processed_mutations` sobre `c1_test` y un
 * gateway de capturas en memoria (`FakeCaptures`) que implementa el contrato
 * acordado con content-dev (`applyCaptureCreated`/`applyCaptureUpdated`/
 * `listChangedCaptures`). La integraciÃ³n con `getContent().captures` real se
 * aÃ±ade cuando content-dev entregue `0013_captures`; aquÃ­ se prueba el
 * comportamiento de sync (validaciÃ³n, dedupe, cableado, pull, privacidad) sin
 * depender del contenido.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pool } from '../learner/helpers';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createDrizzleSyncRepository } from '../../../src/lib/server/modules/sync/infrastructure/repository';
import {
	createSyncService,
	type SyncService
} from '../../../src/lib/server/modules/sync/application/service';
import { createSyncHttpHandlers } from '../../../src/lib/server/sync-http';
import type {
	SyncApplyResult,
	SyncCaptureCreateInput,
	SyncCaptureFields,
	SyncCaptureGateway,
	SyncCaptureUpdateInput,
	SyncEvaluateResult,
	SyncLearnerGateway,
	SyncPlanningGateway
} from '../../../src/lib/server/ports/sync';
import type {
	SyncCaptureRecord as ClientCaptureRecord,
	CaptureTriage
} from '../../../src/lib/client/captures-core';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

const syncDb = drizzle(pool, { schema: syncSchema });
const NOW = '2026-12-24T17:00:00.000Z';
let lockClient: pg.Client | null = null;

beforeAll(async () => {
	lockClient = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
});
afterAll(async () => {
	if (lockClient) {
		const client = lockClient;
		lockClient = null;
		try {
			await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
		} finally {
			await client.end();
		}
	}
});

const touchedLearners = new Set<string>();

afterEach(async () => {
	if (touchedLearners.size > 0) {
		const ids = [...touchedLearners];
		await pool.query('delete from sync.processed_mutations where learner_id = any($1::uuid[])', [
			ids
		]);
		await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
		touchedLearners.clear();
	}
});

/** Usuario real (sync.processed_mutations.learner_id tiene FK a identity.users). */
async function newLearner(): Promise<string> {
	const id = randomUUID();
	touchedLearners.add(id);
	await pool.query(
		`insert into identity.users (id, email, display_name, status, created_at)
		 values ($1, $2, 'H302 Capture Learner', 'active', now())`,
		[id, `h302-${id}@example.test`]
	);
	return id;
}

// ---------------------------------------------------------------------------
// Gateway de capturas en memoria (contrato content-dev, simplificado)
// ---------------------------------------------------------------------------

interface StoredCapture {
	view: ClientCaptureRecord & { serverSeq: number };
	fieldVersions: Record<string, { updatedAt: string; deviceId: string }>;
}

class FakeCaptures implements SyncCaptureGateway {
	private readonly byId = new Map<string, { learnerId: string; stored: StoredCapture }>();
	private readonly chapters = new Map<string, string>();
	private seq = 0;
	created: SyncCaptureCreateInput[] = [];
	updated: SyncCaptureUpdateInput[] = [];

	addChapter(chapterId: string, learnerId: string): void {
		this.chapters.set(chapterId, learnerId);
	}

	private nextSeq(): number {
		this.seq += 1;
		return this.seq;
	}

	private storedOf(learnerId: string, captureId: string): StoredCapture | null {
		const hit = this.byId.get(captureId);
		return hit && hit.learnerId === learnerId ? hit.stored : null;
	}

	/** Vista del pull (solo para el dueÃ±o; incluye sentence). */
	capture(learnerId: string, captureId: string): ClientCaptureRecord | null {
		return this.storedOf(learnerId, captureId)?.view ?? null;
	}

	async applyCaptureCreated(
		learnerId: string,
		input: SyncCaptureCreateInput
	): Promise<{ status: 'accepted' | 'duplicate' } | { status: 'rejected'; reason: string }> {
		this.created.push(input);
		if (this.chapters.get(input.chapterId) !== learnerId) {
			return { status: 'rejected', reason: 'chapter_not_found' };
		}
		const existing = this.byId.get(input.captureId);
		if (existing) {
			const same =
				existing.learnerId === learnerId &&
				existing.stored.view.chapterId === input.chapterId &&
				existing.stored.view.selection === input.selection &&
				existing.stored.view.sentence === input.sentence &&
				existing.stored.view.channel === input.channel;
			if (same) return { status: 'duplicate' };
			return { status: 'rejected', reason: 'capture_conflict' };
		}
		const lemma = input.selection.toLowerCase();
		const view: ClientCaptureRecord & { serverSeq: number } = {
			id: input.captureId,
			chapterId: input.chapterId,
			selection: input.selection,
			sentence: input.sentence,
			channel: input.channel,
			lemma,
			zipf: 4.2,
			// H-303: al sincronizar, content sugiere triage (solo `triageSuggested`;
			// `triageFinal` queda null hasta que el estudiante confirme).
			triageSuggested: 'high_value',
			triageFinal: null,
			triageRulesVersion: 'triage-v1',
			triageReason: 'core_list',
			proposedChunk: null,
			chunkAccepted: null,
			senseId: null,
			learnerItemId: null,
			gloss: `gloss:${lemma}`,
			status: 'triaged',
			createdAt: input.occurredAt.toISOString(),
			serverSeq: this.nextSeq()
		};
		this.byId.set(input.captureId, { learnerId, stored: { view, fieldVersions: {} } });
		return { status: 'accepted' };
	}

	async applyCaptureUpdated(
		learnerId: string,
		input: SyncCaptureUpdateInput
	): Promise<{ status: 'accepted' | 'duplicate' } | { status: 'rejected'; reason: string }> {
		this.updated.push(input);
		const stored = this.storedOf(learnerId, input.captureId);
		if (!stored) return { status: 'rejected', reason: 'capture_not_found' };
		const ts = input.updatedAt.toISOString();
		const deviceId = input.deviceId ?? '';
		let changed = false;
		const applyField = <K extends keyof SyncCaptureFields>(
			key: K,
			assign: (value: NonNullable<SyncCaptureFields[K]>) => void
		): void => {
			const value = input.fields[key];
			if (value === undefined) return;
			const current = stored.fieldVersions[key as string];
			const wins =
				!current ||
				ts > current.updatedAt ||
				(ts === current.updatedAt && deviceId >= current.deviceId);
			if (!wins) return;
			stored.fieldVersions[key as string] = { updatedAt: ts, deviceId };
			assign(value as NonNullable<SyncCaptureFields[K]>);
			changed = true;
		};
		applyField('selection', (value) => {
			stored.view.selection = value;
		});
		applyField('sentence', (value) => {
			stored.view.sentence = value;
		});
		applyField('triageFinal', (value) => {
			stored.view.triageFinal = value as CaptureTriage | null;
		});
		applyField('chunkAccepted', (value) => {
			stored.view.chunkAccepted = value;
		});
		applyField('proposedChunk', (value) => {
			stored.view.proposedChunk = value;
		});
		applyField('senseId', (value) => {
			stored.view.senseId = value as string | null;
		});
		if (changed) stored.view.serverSeq = this.nextSeq();
		return { status: 'accepted' };
	}

	async listChangedCaptures(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<{ captures: Array<ClientCaptureRecord & { serverSeq: number }>; hasMore: boolean }> {
		const rows = [...this.byId.values()]
			.filter((entry) => entry.learnerId === learnerId && entry.stored.view.serverSeq > options.cursor)
			.map((entry) => entry.stored.view)
			.sort((a, b) => a.serverSeq - b.serverSeq);
		const page = rows.slice(0, options.limit);
		return { captures: page, hasMore: rows.length > options.limit };
	}
}

// ---------------------------------------------------------------------------
// Service bajo prueba (sync real + gateways falsos)
// ---------------------------------------------------------------------------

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

function makeService(captures: SyncCaptureGateway | null, now = NOW): SyncService {
	return createSyncService({
		repository: createDrizzleSyncRepository(syncDb),
		learner: fakeLearner,
		planning: fakePlanning,
		content: { getVersion: async () => 'docs-v0.8.44' },
		captures,
		clock: { now: () => new Date(now) }
	});
}

function captureCreated(
	learnerId: string,
	chapterId: string,
	captureId: string,
	options: {
		selection?: string;
		sentence?: string | null;
		channel?: 'manual' | 'ocr' | 'kindle';
		occurredAt?: string;
		mutationId?: string;
	} = {}
): Record<string, unknown> {
	return {
		mutation_id: options.mutationId ?? randomUUID(),
		type: 'capture.created',
		occurred_at: options.occurredAt ?? NOW,
		payload: {
			capture: {
				id: captureId,
				chapter_id: chapterId,
				selection: options.selection ?? 'reluctant',
				sentence:
					options.sentence === undefined
						? 'She was reluctant to speak in front of the class.'
						: options.sentence,
				channel: options.channel ?? 'manual'
			}
		}
	};
}

function captureUpdated(
	captureId: string,
	fields: Record<string, unknown>,
	options: { updatedAt?: string; deviceId?: string; occurredAt?: string; mutationId?: string } = {}
): Record<string, unknown> {
	return {
		mutation_id: options.mutationId ?? randomUUID(),
		type: 'capture.updated',
		occurred_at: options.occurredAt ?? NOW,
		payload: {
			capture_id: captureId,
			fields,
			...(options.updatedAt ? { updated_at: options.updatedAt } : {}),
			...(options.deviceId ? { device_id: options.deviceId } : {})
		}
	};
}

async function push(
	svc: SyncService,
	learnerId: string,
	mutations: unknown[]
): Promise<Array<{ mutation_id: string; status: string; reason?: string }>> {
	return (await svc.push(learnerId, { mutations })).results;
}

describe('H-302 Â· sync de capturas', () => {
	it('offlineâ†’pushâ†’pull: capture.created se acepta, el pull trae la captura con glosa (completada) y sentence propia; dedupe por mutation_id y por capture_id', async () => {
		const learnerId = await newLearner();
		const chapterId = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterId, learnerId);
		const svc = makeService(captures);
		const captureId = randomUUID();

		const created = captureCreated(learnerId, chapterId, captureId);
		const first = await push(svc, learnerId, [created]);
		expect(first[0]).toMatchObject({ status: 'accepted' });
		expect(captures.created[0]).toMatchObject({
			captureId,
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual',
			occurredAt: new Date(NOW),
			clockSkew: false
		});
		// La captura se crea sin glosa/triage en el cliente; content la completa
		// al aplicar: la glosa va en el pull.
		const pulled = await svc.pull(learnerId, 0);
		expect(pulled.serverTime).toBe(NOW);
		const pulledRows = pulled.captures as ClientCaptureRecord[];
		expect(pulledRows).toHaveLength(1);
		expect(pulledRows[0]).toMatchObject({
			id: captureId,
			chapterId,
			selection: 'reluctant',
			sentence: 'She was reluctant to speak in front of the class.',
			channel: 'manual',
			gloss: 'gloss:reluctant',
			// H-303: al sincronizar se sugiere el triage; `triageFinal` sigue null
			// hasta que el estudiante confirme.
			triageSuggested: 'high_value',
			triageFinal: null,
			triageRulesVersion: 'triage-v1',
			triageReason: 'core_list',
			status: 'triaged',
			createdAt: NOW
		});
		expect(typeof pulledRows[0]!.serverSeq).toBe('number');
		const cursor = pulled.cursor;
		expect(cursor).toBeGreaterThan(0);

		// Mismo lote reintentado â†’ duplicate por processed_mutations (no reaplica).
		expect((await push(svc, learnerId, [created]))[0]).toMatchObject({ status: 'duplicate' });
		expect(captures.created).toHaveLength(1);
		// Mismo capture_id, mismo contenido, otra mutaciÃ³n â†’ duplicate de content.
		expect(
			(await push(svc, learnerId, [captureCreated(learnerId, chapterId, captureId)]))[0]
		).toMatchObject({ status: 'duplicate' });
		// Ya no hay cambios: pull con cursor no trae la captura.
		const empty = await svc.pull(learnerId, cursor);
		expect(empty.captures).toEqual([]);
		expect(empty.hasMore).toBe(false);

		// Otro capture_id, mismo contenido â†’ captura nueva (append).
		const secondId = randomUUID();
		expect(
			(await push(svc, learnerId, [captureCreated(learnerId, chapterId, secondId)]))[0]
		).toMatchObject({ status: 'accepted' });
		const two = await svc.pull(learnerId, 0);
		expect((two.captures as unknown[]).length).toBe(2);
		// El gateway vio 3 intentos: alta, duplicado por capture_id (devuelve
		// `duplicate` sin insertar) y la segunda captura; solo hay 2 filas.
		expect(captures.created).toHaveLength(3);
		expect(new Set(captures.created.map((input) => input.captureId)).size).toBe(2);
	});

	it('conflictos y validaciÃ³n: capture_conflict (otro contenido/otro learner), chapter_not_found, invalid_payload; capture.updated: capture_not_found / campos invÃ¡lidos; sin gateway â†’ unsupported_type', async () => {
		const learnerA = await newLearner();
		const learnerB = await newLearner();
		const chapterA = randomUUID();
		const chapterB = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterA, learnerA);
		captures.addChapter(chapterB, learnerB);
		const svc = makeService(captures);
		const captureId = randomUUID();
		expect((await push(svc, learnerA, [captureCreated(learnerA, chapterA, captureId)]))[0]).toMatchObject({
			status: 'accepted'
		});

		// Mismo id, distinto contenido (mismo learner) â†’ capture_conflict (no procesado).
		const conflict = await push(svc, learnerA, [
			captureCreated(learnerA, chapterA, captureId, { selection: 'different' })
		]);
		expect(conflict[0]).toMatchObject({ status: 'rejected', reason: 'capture_conflict' });
		// Mismo id desde otro learner â†’ capture_conflict (sin revelar existencia).
		expect(
			(await push(svc, learnerB, [captureCreated(learnerB, chapterB, captureId)]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_conflict' });
		// CapÃ­tulo de otro learner / inexistente â†’ chapter_not_found.
		expect(
			(await push(svc, learnerB, [captureCreated(learnerB, chapterA, randomUUID())]))[0]
		).toMatchObject({ status: 'rejected', reason: 'chapter_not_found' });
		expect(
			(await push(svc, learnerA, [captureCreated(learnerA, randomUUID(), randomUUID())]))[0]
		).toMatchObject({ status: 'rejected', reason: 'chapter_not_found' });

		// ValidaciÃ³n de forma/lÃ­mites.
		const badSelection = captureCreated(learnerA, chapterA, randomUUID(), { selection: '   ' });
		const longSelection = captureCreated(learnerA, chapterA, randomUUID(), {
			selection: 'x'.repeat(201)
		});
		const longSentence = captureCreated(learnerA, chapterA, randomUUID(), {
			sentence: Array.from({ length: 41 }, () => 'word').join(' ')
		});
		const badChannel = captureCreated(learnerA, chapterA, randomUUID());
		(badChannel.payload as { capture: Record<string, unknown> }).capture.channel = 'photo';
		const results = await push(svc, learnerA, [
			badSelection,
			longSelection,
			longSentence,
			badChannel
		]);
		expect(results.map((r) => r.reason)).toEqual([
			'invalid_payload',
			'invalid_payload',
			'invalid_payload',
			'invalid_payload'
		]);
		// Nada de eso se aplicó.
		expect((await svc.pull(learnerA, 0)).captures).toHaveLength(1);

		// Encargo tanda 2: el Reader puede crear la captura con la glosa elegida y
		// el sense_id PHaVE (campos opcionales; ya no son "client-owned" prohibidos).
		const clientOwned = captureCreated(learnerA, chapterA, randomUUID());
		const clientCapture = (clientOwned.payload as { capture: Record<string, unknown> }).capture;
		clientCapture.gloss = 'client gloss';
		clientCapture.sense_id = '01900000-0000-7000-8000-000000000302';
		const acceptedClientOwned = await push(svc, learnerA, [clientOwned]);
		expect(acceptedClientOwned[0]).toMatchObject({ status: 'accepted' });
		expect(captures.created.at(-1)).toMatchObject({
			gloss: 'client gloss',
			senseId: '01900000-0000-7000-8000-000000000302'
		});
		expect((await svc.pull(learnerA, 0)).captures).toHaveLength(2);
		const badSense = captureCreated(learnerA, chapterA, randomUUID());
		(badSense.payload as { capture: Record<string, unknown> }).capture.sense_id = 'nope';
		expect((await push(svc, learnerA, [badSense]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});
		const longGloss = captureCreated(learnerA, chapterA, randomUUID());
		(longGloss.payload as { capture: Record<string, unknown> }).capture.gloss = 'g'.repeat(501);
		expect((await push(svc, learnerA, [longGloss]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});

		// capture.updated: captura inexistente / de otro learner â†’ capture_not_found.
		expect(
			(await push(svc, learnerA, [captureUpdated(randomUUID(), { sentence: 'New sentence.' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_not_found' });
		expect(
			(await push(svc, learnerB, [captureUpdated(captureId, { sentence: 'Hijack.' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'capture_not_found' });
		// Campos vacÃ­os / desconocidos / enum invÃ¡lido â†’ invalid_payload.
		expect((await push(svc, learnerA, [captureUpdated(captureId, {})]))[0]).toMatchObject({
			status: 'rejected',
			reason: 'invalid_payload'
		});
		expect(
			(await push(svc, learnerA, [captureUpdated(captureId, { gloss: 'x' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			(await push(svc, learnerA, [captureUpdated(captureId, { triage_final: 'maybe' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'invalid_payload' });
		expect(
			(await push(svc, learnerA, [captureUpdated(captureId, { sentence: 'w '.repeat(41) })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'invalid_payload' });
		// La captura de A sigue intacta; B no la ve.
		expect(captures.capture(learnerA, captureId)).toMatchObject({ sentence: 'She was reluctant to speak in front of the class.' });
		expect(captures.capture(learnerB, captureId)).toBeNull();

		// Sin gateway de capturas (dobles anteriores a H-302): unsupported_type.
		const noCaptures = makeService(null);
		expect(
			(await push(noCaptures, learnerA, [captureCreated(learnerA, chapterA, randomUUID())]))[0]
		).toMatchObject({ status: 'rejected', reason: 'unsupported_type' });
		expect(
			(await push(noCaptures, learnerA, [captureUpdated(captureId, { sentence: 'x' })]))[0]
		).toMatchObject({ status: 'rejected', reason: 'unsupported_type' });
		expect((await noCaptures.pull(learnerA, 0)).captures).toEqual([]);
	});

	it('capture.updated: LWW por campo (updated_at y device_id), sentence privada, updated_at ausente usa occurred_at; clock_skew clampÐ° occurred_at/updated_at', async () => {
		const learnerId = await newLearner();
		const chapterId = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterId, learnerId);
		const svc = makeService(captures);
		const captureId = randomUUID();
		await push(svc, learnerId, [captureCreated(learnerId, chapterId, captureId)]);

		// ActualizaciÃ³n mÃ¡s nueva: frase + triage + chunk aceptado + sense_id (H-303).
		const updatedAt = '2026-12-24T17:02:00.000Z';
		const senseId = '01900000-0000-7000-8000-000000000301';
		expect(
			(
				await push(svc, learnerId, [
					captureUpdated(
						captureId,
						{
							sentence: 'A corrected private sentence.',
							triage_final: 'high_value',
							chunk_accepted: true,
							proposed_chunk: 'the odds are in someone\'s favour',
							sense_id: senseId
						},
						{ updatedAt, deviceId: 'device-a' }
					)
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		const afterUpdate = captures.capture(learnerId, captureId)!;
		expect(afterUpdate).toMatchObject({
			sentence: 'A corrected private sentence.',
			triageFinal: 'high_value',
			chunkAccepted: true,
			proposedChunk: "the odds are in someone's favour",
			senseId
		});
		expect(captures.updated[0]!.fields).toMatchObject({ senseId });

		// Escritura mÃ¡s antigua: no pisa (LWW), resultado accepted sin cambio.
		expect(
			(
				await push(svc, learnerId, [
					captureUpdated(
						captureId,
						{ sentence: 'Old stale sentence.' },
						{ updatedAt: '2026-12-24T17:01:00.000Z', deviceId: 'device-b' }
					)
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		expect(captures.capture(learnerId, captureId)!.sentence).toBe('A corrected private sentence.');

		// Misma marca de tiempo: gana el device_id mayor.
		expect(
			(
				await push(svc, learnerId, [
					captureUpdated(
						captureId,
						{ sentence: 'Tie winner sentence.' },
						{ updatedAt, deviceId: 'device-z' }
					)
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		expect(captures.capture(learnerId, captureId)!.sentence).toBe('Tie winner sentence.');
		// y una con device menor no pisa.
		await push(svc, learnerId, [
			captureUpdated(
				captureId,
				{ sentence: 'Tie loser sentence.' },
				{ updatedAt, deviceId: 'device-a' }
			)
		]);
		expect(captures.capture(learnerId, captureId)!.sentence).toBe('Tie winner sentence.');

		// El pull devuelve la captura actualizada (mismo dueÃ±o) con serverSeq nuevo.
		const pulled = await svc.pull(learnerId, 0);
		expect(pulled.captures).toHaveLength(1);
		expect(pulled.captures![0]).toMatchObject({
			id: captureId,
			sentence: 'Tie winner sentence.',
			triageFinal: 'high_value',
			chunkAccepted: true,
			proposedChunk: "the odds are in someone's favour",
			senseId
		});

		// `updated_at` ausente: usa el occurred_at del sobre (LWW con esa hora).
		await push(svc, learnerId, [
			captureUpdated(captureId, { sentence: 'From outer occurred_at.' }, {
				// Dentro del margen de +5 min (no se clampa) y posterior a 17:02.
				occurredAt: '2026-12-24T17:04:30.000Z'
			})
		]);
		expect(captures.capture(learnerId, captureId)!.sentence).toBe('From outer occurred_at.');

		// Clock skew: occurred_at/updated_at > receivedAt + 5 min se clampan a NOW.
		const leanerB = await newLearner();
		const chapterB = randomUUID();
		captures.addChapter(chapterB, leanerB);
		const future = '2026-12-24T17:30:00.000Z';
		expect(
			(
				await push(svc, leanerB, [
					captureCreated(leanerB, chapterB, randomUUID(), { occurredAt: future })
				])
			)[0]
		).toMatchObject({ status: 'accepted' });
		expect(captures.created.at(-1)).toMatchObject({
			occurredAt: new Date(NOW),
			clockSkew: true
		});
		const createdB = captures.created.at(-1)!;
		const pulledB = await svc.pull(leanerB, 0);
		expect((pulledB.captures![0] as ClientCaptureRecord).createdAt).toBe(NOW);
		expect(captures.capture(leanerB, createdB.captureId)!.createdAt).toBe(NOW);
	});

	it('A/B y privacidad: cada learner ve solo sus capturas; el pull de B no incluye la sentence de A; processed_mutations no guarda texto; sin logs con sentence', async () => {
		const learnerA = await newLearner();
		const learnerB = await newLearner();
		const chapterA = randomUUID();
		const chapterB = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterA, learnerA);
		captures.addChapter(chapterB, learnerB);
		const svc = makeService(captures);
		const secretA = 'A private sentence that must not leak.';
		const secretB = 'B private sentence stays with B.';
		const captureA = randomUUID();
		const captureB = randomUUID();
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		try {
			await push(svc, learnerA, [
				captureCreated(learnerA, chapterA, captureA, { sentence: secretA })
			]);
			await push(svc, learnerB, [
				captureCreated(learnerB, chapterB, captureB, { sentence: secretB })
			]);
			const pullA = await svc.pull(learnerA, 0);
			const pullB = await svc.pull(learnerB, 0);
			expect(pullA.captures).toHaveLength(1);
			expect(pullB.captures).toHaveLength(1);
			expect(JSON.stringify(pullA)).toContain(secretA);
			expect(JSON.stringify(pullA)).not.toContain(secretB);
			expect(JSON.stringify(pullB)).toContain(secretB);
			expect(JSON.stringify(pullB)).not.toContain(secretA);
			// B no puede actualizar la captura de A.
			expect(
				(await push(svc, learnerB, [captureUpdated(captureA, { sentence: 'hijack' })]))[0]
			).toMatchObject({ status: 'rejected', reason: 'capture_not_found' });
			// A no ve la de B; B no ve la de A.
			expect(JSON.stringify(await svc.pull(learnerA, 0))).not.toContain(captureB);
			expect(JSON.stringify(await svc.pull(learnerB, 0))).not.toContain(captureA);
			// processed_mutations solo guarda ids; nunca la sentence.
			const processed = await pool.query<{ mutation_id: string }>(
				'select mutation_id from sync.processed_mutations where learner_id = any($1::uuid[])',
				[[learnerA, learnerB]]
			);
			expect(processed.rows.length).toBeGreaterThan(0);
			const rowsText = JSON.stringify(processed.rows);
			expect(rowsText).not.toContain(secretA);
			expect(rowsText).not.toContain(secretB);
			// Nada de sentence en logs (solo se registran fallos genÃ©ricos).
			const logged = [...errorSpy.mock.calls, ...logSpy.mock.calls].flat().join(' ');
			expect(logged).not.toContain(secretA);
			expect(logged).not.toContain(secretB);
			// La captura de A no cambiÃ³.
			expect(captures.capture(learnerA, captureA)!.sentence).toBe(secretA);
		} finally {
			errorSpy.mockRestore();
			logSpy.mockRestore();
		}
	});

	it('pÃ¡gina â‰¤500: 501 capturas se reparten en 500 + 1 con cursor y hasMore; el orden es por serverSeq', async () => {
		const learnerId = await newLearner();
		const chapterId = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterId, learnerId);
		const svc = makeService(captures);
		const mutations = Array.from({ length: 501 }, (_, i) =>
			captureCreated(learnerId, chapterId, randomUUID(), {
				selection: `word${i + 1}`,
				sentence: null,
				occurredAt: new Date(Date.parse(NOW) + i * 1000).toISOString()
			})
		);
		// Lotes ≤200 (sync.md §3.2): 200 + 200 + 101.
		const results: Array<{ mutation_id: string; status: string; reason?: string }> = [];
		for (let offset = 0; offset < mutations.length; offset += 200) {
			results.push(...(await push(svc, learnerId, mutations.slice(offset, offset + 200))));
		}
		expect(results).toHaveLength(501);
		expect(results.every((r) => r.status === 'accepted')).toBe(true);
		const page1 = await svc.pull(learnerId, 0);
		expect(page1.captures).toHaveLength(500);
		expect(page1.hasMore).toBe(true);
		const seqs1 = (page1.captures as ClientCaptureRecord[]).map((c) => c.serverSeq!);
		expect(seqs1).toEqual([...seqs1].sort((a, b) => a - b));
		const page2 = await svc.pull(learnerId, page1.cursor);
		expect(page2.captures).toHaveLength(1);
		expect(page2.hasMore).toBe(false);
		expect((page2.captures![0] as ClientCaptureRecord).selection).toBe('word501');
	});

	it('HTTP sync: 401 session_expired/session_revoked y 403 rol en push de capturas; learner 200; lote >200 â†’ 400 batch_too_large', async () => {
		const learnerId = await newLearner();
		const chapterId = randomUUID();
		const captures = new FakeCaptures();
		captures.addChapter(chapterId, learnerId);
		const svc = makeService(captures);
		type HttpActor = {
			userId: string;
			email: string;
			displayName: string;
			role: 'learner' | 'tutor';
			capabilities: Actor['capabilities'];
		};
		const actor: HttpActor = {
			userId: learnerId,
			email: 'h302-http@example.test',
			displayName: 'Capture Learner',
			role: 'learner',
			capabilities: []
		};
		type HandlerEvent = Parameters<ReturnType<typeof createSyncHttpHandlers>['push']>[0];
		function event(path: string, cookie?: string): HandlerEvent {
			const url = new URL(`http://localhost:5173${path}`);
			const headers = new Headers({ 'content-type': 'application/json' });
			if (cookie) headers.set('cookie', cookie);
			const request = new Request(url, { method: 'POST', headers, body: JSON.stringify({ mutations: [] }) });
			return {
				request,
				url,
				cookies: { get: () => undefined },
				locals: {}
			} as unknown as HandlerEvent;
		}
		const makeHandlers = (currentActor: HttpActor | null, missing: 'session_expired' | 'session_revoked') =>
			createSyncHttpHandlers({
				resolveActor: async () => currentActor,
				describeMissingSession: async () => missing,
				push: (id, body) => svc.push(id, body),
				pull: (id, cursor) => svc.pull(id, cursor)
			});

		const expired = await makeHandlers(null, 'session_expired').push(
			event('/api/v1/sync/push')
		);
		expect(expired.status).toBe(401);
		expect(expired.headers.get('content-type')).toContain('application/problem+json');
		expect(await expired.json()).toMatchObject({ code: 'session_expired' });

		const revoked = await makeHandlers(null, 'session_revoked').push(
			event('/api/v1/sync/push', 'authjs.session-token=old')
		);
		expect(revoked.status).toBe(401);
		expect(await revoked.json()).toMatchObject({ code: 'session_revoked' });

		const tutor: HttpActor = { ...actor, role: 'tutor' };
		const forbidden = await makeHandlers(tutor, 'session_expired').push(
			event('/api/v1/sync/push')
		);
		expect(forbidden.status).toBe(403);
		expect(await forbidden.json()).toMatchObject({ code: 'forbidden_role' });

		// Learner con captura: 200 y accepted.
		const captureId = randomUUID();
		const okRequest = new Request('http://localhost:5173/api/v1/sync/push', {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
			body: JSON.stringify({
				mutations: [captureCreated(learnerId, chapterId, captureId)]
			})
		});
		const okEvent = {
			request: okRequest,
			url: new URL('http://localhost:5173/api/v1/sync/push'),
			cookies: { get: () => undefined },
			locals: {}
		} as unknown as HandlerEvent;
		const ok = await makeHandlers(actor, 'session_expired').push(okEvent);
		expect(ok.status).toBe(200);
		const body = (await ok.json()) as { results: Array<{ status: string }>; serverTime: string };
		expect(body.serverTime).toBe(NOW);
		expect(body.results[0]).toMatchObject({ status: 'accepted' });

		// >200 mutaciones â†’ 400 batch_too_large (sobre), sin procesar.
		const tooLarge = await makeHandlers(actor, 'session_expired').push(
			{
				...event('/api/v1/sync/push'),
				request: new Request('http://localhost:5173/api/v1/sync/push', {
					method: 'POST',
					headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
					body: JSON.stringify({ mutations: Array.from({ length: 201 }, () => ({})) })
				})
			} as unknown as HandlerEvent
		);
		expect(tooLarge.status).toBe(400);
		expect(await tooLarge.json()).toMatchObject({ code: 'batch_too_large' });
	});
});

