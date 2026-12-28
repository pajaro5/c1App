/**
 * H-310 · unitario puro de la cola (RN-100, RN-64): una acepción nueva de un
 * verbo solo entra si las anteriores (menor `sense`) están en `recognized` o
 * más; `captured` pendientes también respetan la regla; lo creado por placement
 * no se borra. Datos sintéticos (sin ítems reales).
 */
import { describe, expect, it } from 'vitest';
import {
	buildDailyQueue,
	type DailyQueueInput,
	type QueueCatalogSense,
	type QueueItemInput,
	type QueueMasteryState
} from '../../src/lib/server/modules/planning/domain/queue';

const CATALOG: QueueCatalogSense[] = [
	{ senseId: 's1', lexicalItemId: 'lex-1', verb: 'come out', displayVerb: 'come out', lemma: 'come out', rank: 1, sense: 1, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-001-1', hasEncounterCard: true, definition: 'sense one' },
	{ senseId: 's2', lexicalItemId: 'lex-1', verb: 'come out', displayVerb: 'come out', lemma: 'come out', rank: 1, sense: 2, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-001-2', hasEncounterCard: true, definition: 'sense two' },
	{ senseId: 's3', lexicalItemId: 'lex-1', verb: 'come out', displayVerb: 'come out', lemma: 'come out', rank: 1, sense: 3, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-001-3', hasEncounterCard: true, definition: 'sense three' },
	{ senseId: 's4', lexicalItemId: 'lex-2', verb: 'give up', displayVerb: 'give up', lemma: 'give up', rank: 2, sense: 1, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-002-1', hasEncounterCard: true, definition: 'give up one' },
	{ senseId: 's5', lexicalItemId: 'lex-3', verb: 'put off', displayVerb: 'put off', lemma: 'put off', rank: 3, sense: 1, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-003-1', hasEncounterCard: true, definition: 'put off one' },
	{ senseId: 's6', lexicalItemId: 'lex-4', verb: 'look after', displayVerb: 'look after', lemma: 'look after', rank: 4, sense: 1, band: 1, encounterStatus: 'unreviewed', cardId: 'PHV-004-1', hasEncounterCard: true, definition: 'look after one' }
];

function item(
	id: string,
	senseId: string,
	masteryState: QueueMasteryState,
	overrides: Partial<QueueItemInput> = {}
): QueueItemInput {
	return {
		id,
		senseId,
		masteryState,
		receptiveDue: false,
		productiveDue: false,
		createdAt: '2026-12-20T10:00:00.000Z',
		origin: 'core',
		retrievability: 0.5,
		...overrides
	};
}

function input(overrides: Partial<DailyQueueInput> = {}): DailyQueueInput {
	return {
		localDay: '2026-12-22',
		targetMinutes: 20,
		newItemsPerDay: 10,
		corePacePerDay: 4,
		items: [],
		pendingEvaluationItemIds: [],
		catalog: CATALOG,
		startBand: 1,
		seededTodayItemIds: [],
		firstEncountersDoneToday: 0,
		firstEncountersEnabled: true,
		...overrides
	};
}

describe('H-310 · RN-100 cola de acepciones del mismo verbo (unitario)', () => {
	it('sin acepción anterior reconocida solo entra la primera; la 2 y la 3 esperan', () => {
		const queue = buildDailyQueue(input());
		expect(queue.newItems.map((entry) => entry.senseId)).toEqual(['s1', 's4', 's5', 's6']);
		expect(queue.newItems.map((entry) => entry.senseId)).not.toContain('s2');
		expect(queue.newItems.map((entry) => entry.senseId)).not.toContain('s3');
	});

	it('con la 1 en noticed/captured, la 2 no entra; con la 1 recognized+, la 2 sí', () => {
		const noticed = buildDailyQueue(
			input({
				items: [item('i1', 's1', 'noticed')],
				firstEncountersDoneToday: 1
			})
		);
		expect(noticed.newItems.map((entry) => entry.senseId)).not.toContain('s2');
		expect(noticed.firstEncounters.map((entry) => entry.senseId)).not.toContain('s2');

		const captured = buildDailyQueue(
			input({
				items: [item('i1', 's1', 'captured', { createdAt: '2026-12-22T10:00:00.000Z' })],
				seededTodayItemIds: ['i1']
			})
		);
		expect(captured.firstEncounters.map((entry) => entry.senseId)).toContain('s1');
		expect(captured.firstEncounters.map((entry) => entry.senseId)).not.toContain('s2');

		for (const state of ['recognized', 'produced_cued', 'produced_free', 'transferred'] as const) {
			const unlocked = buildDailyQueue(
				input({
					items: [item('i1', 's1', state, { origin: state === 'recognized' ? 'placement' : 'core' })]
				})
			);
			expect(unlocked.firstEncounters.map((entry) => entry.senseId)).toContain('s2');
			expect(unlocked.firstEncounters.map((entry) => entry.senseId)).not.toContain('s3');
			// La acepción 1 reconocida (placement o core) no se oferta como nueva ni se borra.
			expect(unlocked.newItems.map((entry) => entry.senseId)).not.toContain('s1');
		}
	});

	it('captured pendiente de la 2 no se sirve si la 1 no está recognized+; sí con la 1 recognized; la 3 bloqueada por la 2', () => {
		const blocked = buildDailyQueue(
			input({
				items: [
					item('i1', 's1', 'noticed', { origin: 'placement' }),
					item('i2', 's2', 'captured', { createdAt: '2026-12-22T10:00:00.000Z' }),
					item('i3', 's3', 'captured', { createdAt: '2026-12-22T10:00:00.000Z' })
				],
				seededTodayItemIds: ['i2', 'i3']
			})
		);
		expect(blocked.firstEncounters.map((entry) => entry.senseId)).not.toContain('s2');
		expect(blocked.firstEncounters.map((entry) => entry.senseId)).not.toContain('s3');

		const unlocked = buildDailyQueue(
			input({
				items: [
					item('i1', 's1', 'recognized', { origin: 'placement' }),
					item('i2', 's2', 'captured', { createdAt: '2026-12-22T10:00:00.000Z' }),
					item('i3', 's3', 'captured', { createdAt: '2026-12-22T10:00:00.000Z' })
				],
				seededTodayItemIds: ['i2', 'i3']
			})
		);
		const ids = unlocked.firstEncounters.map((entry) => entry.senseId);
		expect(ids).toContain('s2');
		expect(ids).not.toContain('s3');
		// RN-64: un verbo nuevo por día.
		expect(ids).not.toContain('s1');
	});
});
