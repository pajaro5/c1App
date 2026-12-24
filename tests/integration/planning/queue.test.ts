/**
 * H-202 · Cola diaria y siembra PHaVE (srs.md §5.1–§5.3, §5.5; RN-01, RN-64).
 *
 * - Dominio puro `buildDailyQueue`/`computeActiveBand` (sin BD): 45 % de T,
 *   orden por retrievability/antigüedad, nuevos solo si caben todos los
 *   vencidos, tope RN-01 (10) y PHaVE min(ritmo, mitad), banda activa al 80 %
 *   de recognized+, orden rank/sense, RN-64 (dos acepciones del mismo verbo no
 *   el mismo día), pending excluido, determinismo.
 * - Servicio `getDailyQueue` con harness (gateway de learner simulado + PHaVE
 *   sintético): siembra en `captured` (origin core), idempotencia/determinismo
 *   y vencimiento hasta el final del día local.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	buildDailyQueue,
	computeActiveBand,
	reviewBudgetSeconds,
	type DailyQueue,
	type DailyQueueInput,
	type QueueCatalogSense,
	type QueueItemInput
} from '../../../src/lib/server/modules/planning/domain/queue';
import { localDayEndUtc } from '../../../src/lib/server/modules/planning/domain/dates';
import {
	acquireTestLock,
	closeAll,
	createHarness,
	createLearnerUser,
	NOW,
	resetPlanningTables
} from './helpers';
import type { PlanningLearnerItem } from '../../../src/lib/server/ports/planning';

function catalog(count: number, options: { band?: number; verbs?: number } = {}): QueueCatalogSense[] {
	const band = options.band ?? 1;
	const verbs = options.verbs ?? count;
	return Array.from({ length: count }, (_, index) => {
		const verbIndex = index % verbs;
		const rank = index + 1;
		return {
			senseId: `s-${band}-${rank}`,
			lexicalItemId: `lex-${band}-${verbIndex + 1}`,
			verb: `verb ${verbIndex + 1}`,
			displayVerb: `verb ${verbIndex + 1}`,
			lemma: `verb ${verbIndex + 1}`,
			rank,
			sense: 1,
			band
		};
	});
}

function item(id: string, overrides: Partial<QueueItemInput> = {}): QueueItemInput {
	return {
		id,
		senseId: null,
		masteryState: 'noticed',
		receptiveDue: false,
		productiveDue: false,
		createdAt: '2026-12-20T12:00:00.000Z',
		origin: 'core',
		retrievability: 0.5,
		...overrides
	};
}

function input(overrides: Partial<DailyQueueInput> = {}): DailyQueueInput {
	return {
		localDay: '2026-12-23',
		targetMinutes: 20,
		newItemsPerDay: 10,
		corePacePerDay: 4,
		items: [],
		pendingEvaluationItemIds: [],
		catalog: [],
		startBand: 1,
		seededTodayItemIds: [],
		...overrides
	};
}

function reviewCount(queue: DailyQueue): number {
	return queue.review.length;
}

describe('H-202 · cola pura (srs.md §5)', () => {
	it('presupuesto de repaso = 45 % de T y vencidos hasta llenarlo; lo que no cabe queda para mañana', () => {
		expect(reviewBudgetSeconds(20)).toBe(540);
		expect(reviewBudgetSeconds(10)).toBe(270);
		expect(reviewBudgetSeconds(18)).toBe(486);

		// 40 vencidos de recuerdo (25 s cada uno) con T=18 (presupuesto 486 s): caben 19 (475 s), 21 quedan.
		const due = Array.from({ length: 40 }, (_, index) =>
			item(`due-${String(index).padStart(2, '0')}`, {
				masteryState: 'recognized',
				productiveDue: true,
				createdAt: `2026-12-01T12:00:${String(index).padStart(2, '0')}.000Z`
			})
		);
		const queue = buildDailyQueue(
			input({ targetMinutes: 18, items: due, catalog: catalog(10) })
		);
		expect(reviewCount(queue)).toBe(19);
		expect(queue.reviewSeconds).toBe(475);
		expect(queue.deferredReviewCount).toBe(21);
		expect(queue.newAllowed).toBe(false);
		expect(queue.newItems).toEqual([]);
	});

	it('orden: menor retrievability primero; empate → más antiguo → id', () => {
		const queue = buildDailyQueue(
			input({
				items: [
					item('c', { receptiveDue: true, retrievability: 0.5, createdAt: '2026-12-02T00:00:00.000Z' }),
					item('a', { receptiveDue: true, retrievability: 0.2, createdAt: '2026-12-03T00:00:00.000Z' }),
					item('b', { receptiveDue: true, retrievability: 0.5, createdAt: '2026-12-01T00:00:00.000Z' }),
					item('d', { receptiveDue: true, retrievability: 0.5, createdAt: '2026-12-01T00:00:00.000Z' })
				]
			})
		);
		expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['a', 'b', 'd', 'c']);
	});

	it('nuevos: tope del núcleo = min(ritmo, mitad de nuevos); orden rank/sense; solo desde la banda activa', () => {
		const band1 = catalog(10, { band: 1 });
		const band2 = catalog(4, { band: 2 });
		const queue = buildDailyQueue(
			input({ newItemsPerDay: 10, corePacePerDay: 4, startBand: 1, catalog: [...band1, ...band2] })
		);
		expect(queue.newAllowed).toBe(true);
		expect(queue.counts.new).toBe(4);
		expect(queue.newItems.map((sense) => sense.rank)).toEqual([1, 2, 3, 4]);
		expect(queue.newItems.every((sense) => sense.band === 1)).toBe(true);
		expect(queue.newItems.every((sense) => sense.newlySeeded)).toBe(true);
		expect(queue.newItems.every((sense) => sense.estimatedSeconds === 60)).toBe(true);

		// T<15 → tope 6; mitad 3 → min(ritmo 4, 3) = 3.
		const lowT = buildDailyQueue(
			input({ newItemsPerDay: 6, corePacePerDay: 4, catalog: band1 })
		);
		expect(lowT.newItems).toHaveLength(3);
		// Ritmo menor: min(2, 5) = 2.
		const slower = buildDailyQueue(
			input({ newItemsPerDay: 10, corePacePerDay: 2, catalog: band1 })
		);
		expect(slower.newItems).toHaveLength(2);
	});

	it('banda activa: avanza al alcanzar el 80 % de recognized+ de la banda (ceil(size × 0,8))', () => {
		// 39 acepciones en la banda 1 → hacen falta 32 en recognized o más (31 no basta).
		const band1 = catalog(39, { band: 1 });
		const recognized = (count: number): QueueItemInput[] =>
			Array.from({ length: count }, (_, index) =>
				item(`rec-${index}`, {
					senseId: band1[index]!.senseId,
					masteryState: 'recognized'
				})
			);
		expect(computeActiveBand({ items: recognized(31), catalog: band1, startBand: 1 })).toBe(1);
		expect(computeActiveBand({ items: recognized(32), catalog: band1, startBand: 1 })).toBe(2);

		// 10 acepciones → 8 en recognized+; 7 no basta; noticed/captured no cuentan.
		const small = catalog(10, { band: 1 });
		const eight = Array.from({ length: 8 }, (_, index) =>
			item(`s-${index}`, {
				senseId: small[index]!.senseId,
				masteryState: index === 7 ? 'produced_free' : 'recognized'
			})
		);
		expect(computeActiveBand({ items: eight, catalog: small, startBand: 1 })).toBe(2);
		const seven = [
			...eight.slice(0, 7),
			item('s-7', { senseId: small[7]!.senseId, masteryState: 'noticed' })
		];
		expect(computeActiveBand({ items: seven, catalog: small, startBand: 1 })).toBe(1);

		// La siembra sale ya de la banda 2 cuando la 1 está al 80 %.
		const band2 = catalog(5, { band: 2 });
		const queue = buildDailyQueue(
			input({
				catalog: [...small, ...band2],
				items: eight,
				corePacePerDay: 4
			})
		);
		expect(queue.activeBand).toBe(2);
		expect(queue.bandAdjusted).toBe(true);
		expect(queue.newItems.map((sense) => sense.band)).toEqual([2, 2, 2, 2]);
		// La banda inicial de la evaluación manda: startBand=2 ignora la 1.
		expect(
			computeActiveBand({
				items: recognized(32),
				catalog: band1,
				startBand: 2
			})
		).toBe(2);
	});

	it('RN-64: dos acepciones del mismo verbo no entran el mismo día; pasa a la siguiente del orden', () => {
		// Verbo 1 con ranks 1 y 2; después verbos 2, 3 y 4.
		const senses: QueueCatalogSense[] = [
			{ senseId: 's1', lexicalItemId: 'lex-1', verb: 'verb 1', displayVerb: 'verb 1', lemma: 'verb 1', rank: 1, sense: 1, band: 1 },
			{ senseId: 's2', lexicalItemId: 'lex-1', verb: 'verb 1', displayVerb: 'verb 1', lemma: 'verb 1', rank: 2, sense: 2, band: 1 },
			{ senseId: 's3', lexicalItemId: 'lex-2', verb: 'verb 2', displayVerb: 'verb 2', lemma: 'verb 2', rank: 3, sense: 1, band: 1 },
			{ senseId: 's4', lexicalItemId: 'lex-3', verb: 'verb 3', displayVerb: 'verb 3', lemma: 'verb 3', rank: 4, sense: 1, band: 1 },
			{ senseId: 's5', lexicalItemId: 'lex-4', verb: 'verb 4', displayVerb: 'verb 4', lemma: 'verb 4', rank: 5, sense: 1, band: 1 }
		];
		const queue = buildDailyQueue(
			input({ catalog: senses, newItemsPerDay: 10, corePacePerDay: 4 })
		);
		expect(queue.newItems.map((sense) => sense.senseId)).toEqual(['s1', 's3', 's4', 's5']);
		expect(queue.newItems.map((sense) => sense.rank)).toEqual([1, 3, 4, 5]);
		// Si ya hay una acepción del verbo sembrada hoy (captured), la otra espera.
		const seededItem = item('seeded-1', {
			senseId: 's1',
			masteryState: 'captured',
			origin: 'core'
		});
		const withSeeded = buildDailyQueue(
			input({
				catalog: senses,
				items: [seededItem],
				seededTodayItemIds: ['seeded-1'],
				newItemsPerDay: 10,
				corePacePerDay: 4
			})
		);
		expect(withSeeded.newItems.map((sense) => sense.senseId)).toEqual(['s1', 's3', 's4', 's5']);
		expect(withSeeded.newItems[0]).toMatchObject({ newlySeeded: false, learnerItemId: 'seeded-1' });
	});

	it('excluye captured y pending_evaluation; un ítem pending no cuenta para la cola ni para nuevos', () => {
		const senses = catalog(5, { band: 1 });
		const queue = buildDailyQueue(
			input({
				catalog: senses,
				items: [
					item('pending-1', {
						senseId: senses[0]!.senseId,
						masteryState: 'recognized',
						productiveDue: true,
						receptiveDue: true
					}),
					item('captured-1', {
						senseId: senses[1]!.senseId,
						masteryState: 'captured',
						receptiveDue: true
					}),
					item('due-1', { senseId: senses[2]!.senseId, masteryState: 'noticed', receptiveDue: true })
				],
				pendingEvaluationItemIds: ['pending-1']
			})
		);
		expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['due-1']);
		// pending y captured ya cubren sus acepciones: no se siembran de nuevo.
		expect(queue.newItems.map((sense) => sense.senseId)).not.toContain(senses[0]!.senseId);
		expect(queue.newItems.map((sense) => sense.senseId)).not.toContain(senses[1]!.senseId);
	});

	it('pista/familia por estado (§3.3): ambas vencidas → productiva si es recognized+; noticed → receptiva', () => {
		const queue = buildDailyQueue(
			input({
				items: [
					item('recognized-both', {
						masteryState: 'recognized',
						receptiveDue: true,
						productiveDue: true
					}),
					item('noticed-both', {
						masteryState: 'noticed',
						receptiveDue: true,
						productiveDue: false
					}),
					item('free-prod', {
						masteryState: 'produced_free',
						productiveDue: true,
						retrievability: 0.1
					}),
					item('cued-prod', {
						masteryState: 'produced_cued',
						productiveDue: true,
						retrievability: 0.9
					})
				]
			})
		);
		const byId = new Map(queue.review.map((turn) => [turn.learnerItemId, turn]));
		expect(byId.get('recognized-both')).toMatchObject({
			track: 'productive',
			family: 'cued_recall',
			alsoReviewReceptive: true,
			dueTracks: ['receptive', 'productive'],
			estimatedSeconds: 25
		});
		expect(byId.get('noticed-both')).toMatchObject({
			track: 'receptive',
			family: 'recognition',
			estimatedSeconds: 15
		});
		expect(byId.get('free-prod')).toMatchObject({
			track: 'productive',
			family: 'production',
			estimatedSeconds: 40
		});
		expect(byId.get('cued-prod')).toMatchObject({ track: 'productive', family: 'production' });
	});

	it('determinismo: mismas entradas → misma cola (sin mutar la entrada)', () => {
		const base = input({
			catalog: catalog(10),
			items: [
				item('a', { receptiveDue: true, retrievability: 0.4 }),
				item('b', { masteryState: 'recognized', productiveDue: true, retrievability: 0.1 })
			]
		});
		const snapshot = JSON.stringify(base);
		const first = buildDailyQueue(base);
		const second = buildDailyQueue(base);
		expect(first).toEqual(second);
		expect(JSON.stringify(base)).toBe(snapshot);
	});
});

describe('H-202 · getDailyQueue con siembra (servicio + BD de planning)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetPlanningTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	function dueItem(id: string, senseId: string | null, overrides: Partial<PlanningLearnerItem> = {}): PlanningLearnerItem {
		return {
			id,
			senseId,
			structureId: null,
			masteryState: 'recognized',
			receptiveFsrs: null,
			productiveFsrs: {
				dueAt: '2026-12-23T12:00:00.000Z',
				lastReviewAt: '2026-12-18T12:00:00.000Z',
				state: 2,
				stability: 10,
				difficulty: 5,
				reps: 1
			},
			advanceDays: [],
			origin: 'core',
			createdAt: '2026-12-10T12:00:00.000Z',
			...overrides
		};
	}

	it('siembra 4 acepciones PHaVE de la banda activa en captured (origin core, sin tarjetas), en orden rank/sense; 2.ª llamada idéntica', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const phave = catalog(10, { band: 1 });
		const { service, state } = createHarness({
			now: NOW,
			placement: { vocabulary: null, phaveBand: 1 },
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			phaveCatalog: phave,
			learnerItems: [
				dueItem('due-1', phave[0]!.senseId, { createdAt: '2026-12-05T12:00:00.000Z' }),
				dueItem('due-2', phave[1]!.senseId, { createdAt: '2026-12-06T12:00:00.000Z' })
			]
		});

		const first = await service.getDailyQueue(learnerId, { now: NOW });
		expect(first.review.map((turn) => turn.learnerItemId)).toEqual(['due-1', 'due-2']);
		expect(first.newItems.map((sense) => sense.senseId)).toEqual(['s-1-3', 's-1-4', 's-1-5', 's-1-6']);
		expect(first.newItems.every((sense) => sense.newlySeeded === false)).toBe(true);
		expect(first.newItems.every((sense) => typeof sense.learnerItemId === 'string')).toBe(true);
		expect(first.newItems.every((sense) => sense.band === 1)).toBe(true);
		// Solo se sembraron los 4 nuevos; los 2 vencidos no se duplican ni cambian.
		expect(state.learnerItems).toHaveLength(6);
		for (const newItem of first.newItems) {
			const seeded = state.learnerItems.find((entry) => entry.id === newItem.learnerItemId);
			expect(seeded).toMatchObject({
				senseId: newItem.senseId,
				masteryState: 'captured',
				origin: 'core',
				receptiveFsrs: null,
				productiveFsrs: null
			});
		}
		// Determinismo/idempotencia: la segunda llamada el mismo día devuelve exactamente lo mismo.
		const second = await service.getDailyQueue(learnerId, { now: NOW });
		expect(second).toEqual(first);
		expect(state.learnerItems).toHaveLength(6);

		// Los captured nuevos no son turnos de repaso (H-204 los excluye; primer encuentro = H-207).
		expect(second.review.every((turn) => turn.masteryState !== 'captured')).toBe(true);

		// Today (sin sembrar) cuenta los mismos turnos de repaso y marca bloque 2/3 pendientes.
		const today = await service.getTodayView(actor, { now: NOW });
		expect(today).toMatchObject({
			blocksPending: ['block2', 'block3'],
			session: {
				state: 'ready',
				targetMinutes: 20,
				capMinutes: 24,
				estimatedMinutes: 20,
				reviewCount: 2,
				blockLabel: 'Guided tasks',
				startedAt: null
			}
		});
		expect(today!.tasks.length).toBeGreaterThan(0);
	});

	it('vencimiento hasta el final del día local: dueAt dentro del día cuenta; el del día siguiente no', async () => {
		const { learnerId } = await createLearnerUser();
		const phave = catalog(6, { band: 1 });
		const endOfDay = localDayEndUtc('2026-12-23', 'America/Bogota');
		expect(endOfDay.toISOString()).toBe('2026-12-24T04:59:59.999Z');
		const { service } = createHarness({
			now: NOW,
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: phave,
			learnerItems: [
				dueItem('due-in', null, {
					productiveFsrs: {
						dueAt: '2026-12-24T04:59:59.000Z',
						lastReviewAt: '2026-12-18T12:00:00.000Z',
						state: 2,
						stability: 10,
						difficulty: 5,
						reps: 1
					}
				}),
				dueItem('due-out', null, {
					productiveFsrs: {
						dueAt: '2026-12-24T05:00:00.000Z',
						lastReviewAt: '2026-12-18T12:00:00.000Z',
						state: 2,
						stability: 10,
						difficulty: 5,
						reps: 1
					}
				})
			]
		});
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['due-in']);
	});

	it('pending_evaluation excluye el ítem de la cola aunque esté vencido', async () => {
		const { learnerId } = await createLearnerUser();
		const phave = catalog(6, { band: 1 });
		const { service } = createHarness({
			now: NOW,
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: phave,
			learnerItems: [dueItem('due-pending', null), dueItem('due-ok', null)],
			pendingEvaluationItemIds: ['due-pending']
		});
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['due-ok']);
	});

	it('si no caben todos los vencidos no entra ningún nuevo (ni se siembra)', async () => {
		const { learnerId } = await createLearnerUser();
		const phave = catalog(10, { band: 1 });
		const many = Array.from({ length: 40 }, (_, index) =>
			dueItem(`due-${String(index).padStart(2, '0')}`, null, {
				masteryState: 'noticed',
				receptiveFsrs: {
					dueAt: '2026-12-23T12:00:00.000Z',
					lastReviewAt: '2026-12-18T12:00:00.000Z',
					state: 2,
					stability: 10,
					difficulty: 5,
					reps: 1
				},
				productiveFsrs: null
			})
		);
		const { service, state } = createHarness({
			now: NOW,
			placement: { vocabulary: null, phaveBand: 1 },
			profile: { sessionTargetMinutes: 18, newItemsPerDay: 10, corePacePerDay: 4 },
			phaveCatalog: phave,
			learnerItems: many
		});
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		// Presupuesto 486 s; 40 reconocimientos × 15 s: caben 32 (480 s); los 8 restantes quedan para mañana.
		expect(queue.review).toHaveLength(32);
		expect(queue.deferredReviewCount).toBe(8);
		expect(queue.newAllowed).toBe(false);
		expect(queue.newItems).toEqual([]);
		expect(state.learnerItems).toHaveLength(40);
	});
});
