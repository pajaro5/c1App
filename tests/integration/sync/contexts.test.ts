/**
 * H-303 · `pull.contexts` en el servicio real de sync con learner REAL
 * (`createSyncFor`; BD c1_test, migración 0015): delta por cursor, solo del
 * aprendiz, `book` privado (nunca en el pull de otro), orden/página compartidos
 * y `contexts` siempre array en el pull real. La reconciliación de borrados en
 * cliente se cubre con la función pura `reconcileCaptureContexts` y e2e de QA.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	learner,
	pool,
	resetLearnerTables
} from '../learner/helpers';
import * as syncSchema from '../../../src/lib/server/modules/sync/infrastructure/schema';
import { createSyncFor } from '../../../src/lib/server/sync';
import type { SyncPlanningSource } from '../../../src/lib/server/sync';

const syncDb = drizzle(pool, { schema: syncSchema });

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

const fakePlanning: SyncPlanningSource = {
	listChangedSnapshotsSince: async () => ({ plans: [], hasMore: false }),
	getEstimatesForSync: async () => null,
	completeOfflineSession: async () => ({ status: 'accepted' })
};

function syncService() {
	return createSyncFor(syncDb, {
		learner,
		planning: fakePlanning,
		// Sin capturas/gateways: el pull real siempre devuelve arrays vacíos donde no hay datos.
		captures: null,
		content: { getVersion: async () => 'docs-v0.8.44' }
	});
}

describe('H-303 · pull.contexts (sync real + learner real)', () => {
	it('devuelve contexts propios (delta por cursor); book privado: el otro aprendiz no los ve', async () => {
		const { learnerId: learnerA } = await createLearnerUser();
		const { learnerId: learnerB } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const capA = randomUUID();
		const capB = randomUUID();
		const ensuredA = await learner.applyCaptureTriage(learnerA, {
			captureId: capA,
			senseId: senseA,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Frase privada de A en el pull.'
		});
		const ensuredB = await learner.applyCaptureTriage(learnerB, {
			captureId: capB,
			senseId: senseB,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Frase privada de B en el pull.'
		});
		const svc = syncService();

		const pullA = await svc.pull(learnerA, 0);
		expect(Array.isArray(pullA.contexts)).toBe(true);
		const contextsA = pullA.contexts as Array<Record<string, unknown>>;
		expect(contextsA).toHaveLength(1);
		expect(contextsA[0]).toMatchObject({
			learnerItemId: ensuredA.learnerItemId,
			kind: 'book',
			text: 'Frase privada de A en el pull.',
			source: capA
		});
		expect(typeof contextsA[0]!.id).toBe('string');
		expect(typeof contextsA[0]!.createdAt).toBe('string');
		expect(typeof contextsA[0]!.serverSeq).toBe('number');
		expect(contextsA[0]).not.toHaveProperty('learnerId');
		// Los ítems propios también salen en el mismo pull (serverSeq del cursor).
		expect(Array.isArray(pullA.learnerItems)).toBe(true);
		expect((pullA.learnerItems as Array<{ id: string }>).some((i) => i.id === ensuredA.learnerItemId)).toBe(true);

		// B no ve nada de A (ni contexts, ni texto, ni source, ni ítem).
		const pullB = await svc.pull(learnerB, 0);
		const contextsB = pullB.contexts as Array<Record<string, unknown>>;
		expect(contextsB).toHaveLength(1);
		expect(contextsB[0]).toMatchObject({
			learnerItemId: ensuredB.learnerItemId,
			kind: 'book',
			text: 'Frase privada de B en el pull.',
			source: capB
		});
		const rawB = JSON.stringify(pullB);
		expect(rawB).not.toContain('Frase privada de A en el pull.');
		expect(rawB).not.toContain(capA);
		expect(rawB).not.toContain(ensuredA.learnerItemId);
		expect(JSON.stringify(pullA)).not.toContain('Frase privada de B en el pull.');
		expect(JSON.stringify(pullA)).not.toContain(capB);

		// Delta: con el cursor de A no vuelven a salir los mismos contexts; el cursor avanza.
		expect(pullA.cursor).toBeGreaterThan(0);
		const nextA = await svc.pull(learnerA, pullA.cursor);
		expect(nextA.contexts).toEqual([]);
		expect(nextA.hasMore).toBe(false);
	});

	it('contexts es siempre array en el pull real (aunque no haya contextos) y convive con pull sin datos', async () => {
		const { learnerId } = await createLearnerUser();
		const svc = syncService();
		const pull = await svc.pull(learnerId, 0);
		expect(pull.contexts).toEqual([]);
		expect(pull.captures).toEqual([]);
		expect(pull.learnerItems).toEqual([]);
		expect(pull.attempts).toEqual([]);
		expect(pull.plans).toEqual([]);
		expect(typeof pull.serverTime).toBe('string');
	});
});
