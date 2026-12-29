/**
 * H-207 · Cola/sesión FirstEncounter (planning + BD real de planning).
 *
 * - La cola incluye `captured` como turnos `firstEncounters` (orden rank/sense)
 *   y los siembra si no existen; `unreviewed` viaja con `status`; `reported`
 *   no se siembra ni se sirve (se salta a la siguiente); RN-01: cupo diario
 *   `min(ritmo, mitad de nuevos)` contando completados hoy + captured
 *   pendientes (4 hechos hoy → no entra un quinto); si no caben los vencidos,
 *   0 FirstEncounter.
 * - `getPracticeState`: fase `first_encounter` tras el repaso y antes del
 *   cierre, con la ficha C-08 (sin claves; `acceptedLemmas` para el cliente);
 *   `?/finish` a partir de T con FE pendientes → cierre (captured quedan
 *   captured; movedUp/one chunk solo del repaso); `?/close` igual.
 * - `reportFirstEncounter`: content marca `reported`, audit
 *   `content.encounter_reported` una sola vez (sin PII); la ficha reportada
 *   desaparece y la cola rellena el hueco si quedan candidatas.
 * - Today no siembra; `session.firstEncounterCount` = captured pendientes
 *   reales (0 antes de abrir practice; 4 tras sembrar).
 *
 * Fichas y sentidos son fixtures sintéticos (sin ítems ni claves reales).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	createHarness,
	createLearnerUser,
	NOW,
	resetPlanningTables
} from './helpers';
import type {
	PlanningEncounterCard,
	PlanningLearnerItem,
	PlanningPhaveSense
} from '../../../src/lib/server/ports/planning';

const BAND = 1;

function phaveCatalog(count = 8): PlanningPhaveSense[] {
	return Array.from({ length: count }, (_, index) => {
		const n = index + 1;
		return {
			senseId: `sense-${n}`,
			lexicalItemId: `lex-${n}`,
			verb: `verb ${n}`,
			displayVerb: `verb ${n}`,
			lemma: `verb ${n}`,
			rank: n,
			sense: 1,
			band: BAND
		};
	});
}

function card(n: number, overrides: Partial<PlanningEncounterCard> = {}): PlanningEncounterCard {
	return {
		senseId: `sense-${n}`,
		cardId: `PHV-${String(n).padStart(3, '0')}-1`,
		rank: n,
		sense: 1,
		band: BAND,
		form: `verb ${n}`,
		ipa: null,
		definition: `Simple definition ${n}`,
		definitionList: `List definition ${n}`,
		usagePct: 50,
		exampleContext: `Context sentence ${n} with the verb.`,
		exampleOtherRegister: `Other register sentence ${n}.`,
		partners: [`partner ${n}`],
		family: [],
		metaphor: null,
		learnability: null,
		nowYou: {
			sentence: `A new thing ____ at work ${n}.`,
			gap: 'full',
			acceptedLemmas: [`verb ${n}`]
		},
		image: { key: null, alt: null, status: 'pending' },
		audioKey: null,
		status: 'unreviewed',
		source: 'ai',
		contentVersion: '0.1.0',
		...overrides
	};
}

function cards(count = 8): PlanningEncounterCard[] {
	const list = Array.from({ length: count }, (_, index) => card(index + 1));
	// Una ficha idiomática con metáfora obligatoria (para la variante de UI).
	list[0] = card(1, {
		learnability: 'idiomatic',
		metaphor: 'Picture a problem rising to the surface.'
	});
	return list;
}

function capturedItem(
	id: string,
	senseId: string | null,
	overrides: Partial<PlanningLearnerItem> = {}
): PlanningLearnerItem {
	return {
		id,
		senseId,
		structureId: null,
		masteryState: 'captured',
		receptiveFsrs: null,
		productiveFsrs: null,
		advanceDays: [],
		origin: 'core',
		createdAt: '2026-12-22T15:00:00.000Z',
		...overrides
	};
}

function harnessOptions(extra: {
	learnerItems?: PlanningLearnerItem[];
	encounterCards?: PlanningEncounterCard[];
	firstEncounterItemIds?: string[];
	phaveCatalog?: PlanningPhaveSense[];
} = {}) {
	return {
		now: NOW,
		profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
		placement: { vocabulary: null, phaveBand: 1 },
		phaveCatalog: extra.phaveCatalog ?? phaveCatalog(),
		encounterCards: extra.encounterCards ?? cards(),
		learnerItems: extra.learnerItems ?? [],
		firstEncounterItemIds: extra.firstEncounterItemIds ?? []
	} as const;
}

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

describe('H-207 · cola FirstEncounter (siembra, reported, RN-01)', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('siembra 4 captured de la banda activa en orden rank/sense y los sirve como firstEncounters; 2.ª lectura idéntica', async () => {
		const { learnerId } = await createLearnerUser();
		const { service, state } = createHarness(harnessOptions());
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.firstEncounterLimit).toBe(4);
		expect(queue.review).toEqual([]);
		expect(queue.firstEncounters.map((turn) => turn.senseId)).toEqual([
			'sense-1',
			'sense-2',
			'sense-3',
			'sense-4'
		]);
		expect(queue.firstEncounters.map((turn) => turn.cardId)).toEqual([
			'PHV-001-1',
			'PHV-002-1',
			'PHV-003-1',
			'PHV-004-1'
		]);
		expect(queue.firstEncounters.every((turn) => turn.status === 'unreviewed')).toBe(true);
		expect(queue.firstEncounters.every((turn) => typeof turn.learnerItemId === 'string')).toBe(
			true
		);
		expect(queue.firstEncounters.every((turn) => turn.newlySeeded === false)).toBe(true);
		expect(queue.newItems.map((item) => item.senseId)).toEqual([
			'sense-1',
			'sense-2',
			'sense-3',
			'sense-4'
		]);
		expect(queue.counts).toEqual({ review: 0, new: 4, deferred: 0 });
		// BD de learner simulada: 4 captured origin core sin tarjetas; nada de repaso.
		expect(state.learnerItems).toHaveLength(4);
		for (const item of state.learnerItems) {
			expect(item).toMatchObject({
				masteryState: 'captured',
				origin: 'core',
				receptiveFsrs: null,
				productiveFsrs: null
			});
		}
		expect(await service.getDailyQueue(learnerId, { now: NOW })).toEqual(queue);
		expect(state.learnerItems).toHaveLength(4);
	});

	it('reported no se siembra ni se sirve: se salta a la siguiente acepción', async () => {
		const { learnerId } = await createLearnerUser();
		const withReported = cards().map((entry) =>
			entry.senseId === 'sense-2' ? { ...entry, status: 'reported' as const } : entry
		);
		const { service, state } = createHarness(
			harnessOptions({ encounterCards: withReported })
		);
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.firstEncounters.map((turn) => turn.senseId)).toEqual([
			'sense-1',
			'sense-3',
			'sense-4',
			'sense-5'
		]);
		expect(queue.firstEncounters.some((turn) => turn.senseId === 'sense-2')).toBe(false);
		expect(queue.newItems.map((item) => item.senseId)).toEqual([
			'sense-1',
			'sense-3',
			'sense-4',
			'sense-5'
		]);
		expect(state.learnerItems.map((item) => item.senseId).sort()).toEqual([
			'sense-1',
			'sense-3',
			'sense-4',
			'sense-5'
		]);
	});

	it('captured existente de ficha reportada no se sirve ni cuenta para RN-01; la siembra salta a la siguiente', async () => {
		const { learnerId } = await createLearnerUser();
		const withReported = cards().map((entry) =>
			entry.senseId === 'sense-3' ? { ...entry, status: 'reported' as const } : entry
		);
		// 4 captured creados hoy: sense-3 está reportado; los otros 3 son nuevos de hoy.
		const todayCreated = '2026-12-23T14:00:00.000Z';
		const items = [
			capturedItem('c-1', 'sense-1', { createdAt: todayCreated }),
			capturedItem('c-2', 'sense-2', { createdAt: todayCreated }),
			capturedItem('c-3', 'sense-3', { createdAt: todayCreated }),
			capturedItem('c-6', 'sense-6', { createdAt: todayCreated })
		];
		const { service } = createHarness(
			harnessOptions({ encounterCards: withReported, learnerItems: items })
		);
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		// Hueco libre: se siembra sense-4 (siguiente no cubierta y no reportada);
		// el turno se ordena por rank/sense: 1, 2, 4 (semilla), 6.
		expect(queue.firstEncounters.map((turn) => turn.senseId)).toEqual([
			'sense-1',
			'sense-2',
			'sense-4',
			'sense-6'
		]);
		expect(queue.firstEncounters.map((turn) => turn.learnerItemId)).toEqual([
			'c-1',
			'c-2',
			expect.any(String),
			'c-6'
		]);
		expect(queue.firstEncounters.some((turn) => turn.learnerItemId === 'c-3')).toBe(false);
		expect(queue.newItems.map((item) => item.senseId)).toEqual([
			'sense-1',
			'sense-2',
			'sense-4',
			'sense-6'
		]);
	});

	it('RN-01: 4 primeros encuentros hechos hoy → no entra un quinto (ni se siembra); 3 hechos + 1 pendiente → solo el pendiente', async () => {
		const { learnerId } = await createLearnerUser();
		const doneItems = [1, 2, 3, 4].map((n) =>
			capturedItem(`done-${n}`, `sense-${n}`, {
				masteryState: 'noticed',
				createdAt: '2026-12-22T15:00:00.000Z'
			})
		);
		const full = createHarness(
			harnessOptions({
				learnerItems: doneItems,
				firstEncounterItemIds: doneItems.map((item) => item.id)
			})
		);
		const fullQueue = await full.service.getDailyQueue(learnerId, { now: NOW });
		expect(fullQueue.firstEncounterLimit).toBe(4);
		expect(fullQueue.firstEncounters).toEqual([]);
		expect(fullQueue.newItems).toEqual([]);
		expect(full.state.learnerItems).toHaveLength(4);

		// 3 hechos + 1 captured pendiente (de ayer): solo se sirve el pendiente, sin sembrar.
		const pending = capturedItem('pending-5', 'sense-5', {
			createdAt: '2026-12-22T15:00:00.000Z'
		});
		const partial = createHarness(
			harnessOptions({
				learnerItems: [...doneItems.slice(0, 3), pending],
				firstEncounterItemIds: doneItems.slice(0, 3).map((item) => item.id)
			})
		);
		const partialQueue = await partial.service.getDailyQueue(learnerId, { now: NOW });
		expect(partialQueue.firstEncounters.map((turn) => turn.learnerItemId)).toEqual([
			'pending-5'
		]);
		expect(partialQueue.newItems).toEqual([]);
		expect(partial.state.learnerItems).toHaveLength(4);
	});

	it('si no caben todos los vencidos no entra ningún FirstEncounter (ni se siembra)', async () => {
		const { learnerId } = await createLearnerUser();
		const due = Array.from({ length: 10 }, (_, index) =>
			capturedItem(`due-${index}`, null, {
				masteryState: 'recognized',
				productiveFsrs: {
					dueAt: '2026-12-23T12:00:00.000Z',
					lastReviewAt: '2026-12-18T12:00:00.000Z',
					state: 2,
					stability: 10,
					difficulty: 5,
					reps: 1
				}
			})
		);
		const { service, state } = createHarness(
			harnessOptions({ learnerItems: due })
		);
		// T=18 → presupuesto 486 s; 10 cued_recall (25 s) = 250 s caben → newAllowed true.
		// Forzamos que no quepan: 25 vencidos de production (40 s) = 1000 s > 486 s.
		const many = Array.from({ length: 25 }, (_, index) =>
			capturedItem(`prod-${index}`, null, {
				masteryState: 'produced_free',
				productiveFsrs: {
					dueAt: '2026-12-23T12:00:00.000Z',
					lastReviewAt: '2026-12-18T12:00:00.000Z',
					state: 2,
					stability: 10,
					difficulty: 5,
					reps: 1
				}
			})
		);
		const { service: service2, state: state2 } = createHarness({
			...harnessOptions({ learnerItems: many }),
			profile: { sessionTargetMinutes: 18, newItemsPerDay: 10, corePacePerDay: 4 }
		});
		const queue = await service2.getDailyQueue(learnerId, { now: NOW });
		expect(queue.review.length).toBeLessThan(25);
		expect(queue.deferredReviewCount).toBeGreaterThan(0);
		expect(queue.newAllowed).toBe(false);
		expect(queue.firstEncounters).toEqual([]);
		expect(queue.newItems).toEqual([]);
		expect(state2.learnerItems.filter((item) => item.masteryState === 'captured')).toEqual([]);
		// (sanity: el primer harness con 10 vencidos sí permite nuevos)
		expect((await service.getDailyQueue(learnerId, { now: NOW })).newAllowed).toBe(true);
		expect(state.learnerItems.filter((item) => item.masteryState === 'captured')).toHaveLength(4);
	});
});

describe('H-207 · sesión FirstEncounter (fase, ficha, report, finish/close)', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('Today no siembra (firstEncounterCount 0); abrir practice siembra y sirve la fase first_encounter con la ficha; tras reportar se salta a la siguiente', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness(harnessOptions());

		// Today inicial: sin captured → no hay FirstEncounter que mostrar.
		const todayBefore = await service.getTodayView(actor, { now: NOW });
		expect(todayBefore!.session).toMatchObject({
			state: 'ready',
			reviewCount: 0,
			firstEncounterCount: 0
		});
		expect(state.learnerItems).toHaveLength(0);

		const practice = await service.getPracticeState(actor, { now: NOW });
		expect(practice).toMatchObject({
			phase: 'first_encounter',
			sessionClosed: false,
			progress: { current: 1, total: 4 },
			cap: { targetMinutes: 20, capMinutes: 24, offerFinish: false, capReached: false },
			turn: null,
			close: null
		});
		const fe = practice!.firstEncounter!;
		expect(fe).toMatchObject({
			senseId: 'sense-1',
			cardId: 'PHV-001-1',
			form: 'verb 1',
			definition: 'Simple definition 1',
			definitionList: 'List definition 1',
			usagePct: 50,
			partners: ['partner 1'],
			family: [],
			learnability: 'idiomatic',
			metaphor: 'Picture a problem rising to the surface.',
			otherSenses: [],
			image: { key: null, alt: null, status: 'pending', url: null },
			audioKey: null,
			audioUrl: null,
			status: 'unreviewed',
			source: 'ai',
			examLabels: ['Use of English · Part 1', 'Use of English · Part 3'],
			nowYou: {
				sentence: 'A new thing ____ at work 1.',
				gap: 'full',
				acceptedLemmas: ['verb 1']
			}
		});
		expect(fe.learnerItemId).toBe(state.learnerItems[0]!.id);
		expect(state.learnerItems).toHaveLength(4);
		// Today de la pausa: sesión in_progress con 4 FirstEncounter pendientes.
		const todayPaused = await service.getTodayView(actor, { now: NOW });
		expect(todayPaused!.session).toMatchObject({
			state: 'in_progress',
			reviewCount: 0,
			firstEncounterCount: 4
		});

		// Report de la ficha actual (sense-1, idiomática): reported + audit sin PII
		// (solo ids internos) y el turno pasa a otra ficha; re-reportar no duplica audit.
		const reportedItemId = fe.learnerItemId;
		const result = await service.reportFirstEncounter(actor, { learnerItemId: reportedItemId });
		expect(result).toEqual({
			reported: true,
			changed: true,
			senseId: 'sense-1',
			cardId: 'PHV-001-1'
		});
		expect(state.encounterCards.find((entry) => entry.senseId === 'sense-1')!.status).toBe(
			'reported'
		);
		expect(state.auditEvents).toEqual([
			{
				actorId: learnerId,
				learnerId,
				senseId: 'sense-1',
				cardId: 'PHV-001-1'
			}
		]);
		const repeat = await service.reportFirstEncounter(actor, { learnerItemId: reportedItemId });
		expect(repeat).toMatchObject({ reported: true, changed: false });
		expect(state.auditEvents).toHaveLength(1);

		const next = await service.getPracticeState(actor, { now: NOW });
		expect(next!.phase).toBe('first_encounter');
		expect(next!.firstEncounter!.senseId).not.toBe('sense-1');
		expect(next!.firstEncounter!.status).toBe('unreviewed');
		// La cola rellena el hueco (se saltó la reportada): siguen siendo 4 turnos.
		expect(next!.progress).toMatchObject({ current: 1, total: 4 });

		// Ficha inexistente: idempotente, sin error y sin audit nuevo.
		const missing = await service.reportFirstEncounter(actor, {
			learnerItemId: '00000000-0000-4000-8000-000000000000'
		});
		expect(missing).toEqual({ reported: false, changed: false, senseId: null, cardId: null });
		expect(state.auditEvents).toHaveLength(1);
	});

	it('orden de sesión: el repaso va antes que los FirstEncounter; el total incluye ambos', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const due = capturedItem('review-1', 'sense-8', {
			masteryState: 'recognized',
			productiveFsrs: {
				dueAt: '2026-12-23T12:00:00.000Z',
				lastReviewAt: '2026-12-18T12:00:00.000Z',
				state: 2,
				stability: 10,
				difficulty: 5,
				reps: 1
			}
		});
		const { service } = createHarness(harnessOptions({ learnerItems: [due] }));
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['review-1']);
		expect(queue.firstEncounters).toHaveLength(4);

		const state = await service.getPracticeState(actor, { now: NOW });
		expect(state!.phase).toBe('activity');
		expect(state!.turn!.learnerItemId).toBe('review-1');
		expect(state!.firstEncounter).toBeNull();
		expect(state!.progress).toEqual({ current: 1, total: 5 });
	});

	it('RN-03/cierre: a partir de T se ofrece terminar en fase first_encounter; finish → cierre con pendientes captured y movedUp vacío; close sin chunk', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness(harnessOptions());
		await service.getPracticeState(actor, { now: NOW });
		const afterT = new Date(NOW.getTime() + 21 * 60_000);
		const atT = await service.getPracticeState(actor, { now: afterT });
		expect(atT).toMatchObject({
			phase: 'first_encounter',
			cap: { targetMinutes: 20, capMinutes: 24, offerFinish: true, capReached: false }
		});
		expect(atT!.minutesLeft).toBe(3);
		expect(atT!.firstEncounter!.senseId).toBe('sense-1');

		await service.finishPractice(actor, { now: afterT });
		const close = await service.getPracticeState(actor, { now: afterT });
		expect(close).toMatchObject({
			phase: 'close',
			cap: { offerFinish: false, capReached: false }
		});
		expect(close!.close).toMatchObject({
			movedUp: [],
			chunkChoices: [],
			chosenChunkId: null,
			tomorrow: null,
			capReached: false
		});
		// Los captured pendientes siguen captured (sin penalizar) y no hay intentos.
		expect(state.learnerItems.every((item) => item.masteryState === 'captured')).toBe(true);
		expect(await service.getDailyQueue(learnerId, { now: afterT })).toMatchObject({
			firstEncounterLimit: 4
		});
		await service.closePractice(actor, { chunkId: null }, { now: afterT });
		const today = await service.getTodayView(actor, { now: afterT });
		expect(today!.session).toMatchObject({ state: 'done', firstEncounterCount: 4 });
		// Encargo tanda 3: Writing sale de las tareas guiadas (tarjeta semanal única).
		expect(today!.tasks).toHaveLength(4);
		expect(today!.tasks.map((task) => task.skill)).not.toContain('writing');
	});

	it('al llegar al tope (1,2×T) en fase first_encounter se pasa a cierre con capReached', async () => {
		const { actor } = await createLearnerUser();
		const { service } = createHarness(harnessOptions());
		await service.getPracticeState(actor, { now: NOW });
		const afterCap = new Date(NOW.getTime() + 24 * 60_000);
		const state = await service.getPracticeState(actor, { now: afterCap });
		expect(state).toMatchObject({
			phase: 'close',
			cap: { offerFinish: false, capReached: true }
		});
		expect(state!.close).toMatchObject({ capReached: true, movedUp: [] });
	});

	it('sin content de encuentros (modo compatibilidad H-204): captured no se sirve ni se siembra; la sesión sigue como antes', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: phaveCatalog(),
			learnerItems: [capturedItem('cap-1', 'sense-1')]
		});
		const queue = await service.getDailyQueue(learnerId, { now: NOW });
		expect(queue.firstEncounters).toEqual([]);
		const today = await service.getTodayView(actor, { now: NOW });
		expect(today!.session).toMatchObject({ firstEncounterCount: 0, reviewCount: 0 });
		const state = await service.getPracticeState(actor, { now: NOW });
		// captured excluido (H-204) y sin vencidos → cierre directo.
		expect(state!.phase).toBe('close');
	});
});

describe('H-310 · varios significados del mismo verbo (RN-100, RN-64)', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('RN-100: no sirve/siembra la acepción 2 mientras la 1 no esté recognized+; al reconocerla entra; placement no se borra', async () => {
		const base = phaveCatalog(3);
		const catalog: PlanningPhaveSense[] = [
			{ ...base[0]!, senseId: 'sense-1', sense: 1, definition: 'definition one' },
			{ ...base[0]!, senseId: 'sense-2', sense: 2, cardId: 'PHV-001-2', definition: 'definition two' },
			{ ...base[1]!, senseId: 'sense-3', lexicalItemId: 'lex-2', rank: 2, definition: 'definition three' },
			{ ...base[2]!, senseId: 'sense-4', lexicalItemId: 'lex-3', rank: 3, definition: 'definition four' }
		];
		const cards: PlanningEncounterCard[] = [
			card(1),
			card(1, { senseId: 'sense-2', cardId: 'PHV-001-2', sense: 2, rank: 1, form: 'verb 1' }),
			card(3),
			card(4)
		];
		const earlierNoticed = capturedItem('rec-1', 'sense-1', {
			masteryState: 'noticed',
			origin: 'placement'
		});
		const higherCaptured = capturedItem('cap-2', 'sense-2', {
			origin: 'core',
			createdAt: NOW.toISOString()
		});
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness(
			harnessOptions({
				phaveCatalog: catalog,
				encounterCards: cards,
				learnerItems: [earlierNoticed, higherCaptured]
			})
		);
		const blocked = await service.getDailyQueue(learnerId, { now: NOW });
		expect(blocked.firstEncounters.map((turn) => turn.senseId)).not.toContain('sense-2');
		expect(blocked.newItems.map((item) => item.senseId)).not.toContain('sense-2');
		// Placement ya creado no se borra; la acepción 2 sigue captured en learner.
		expect(state.learnerItems.find((item) => item.id === 'rec-1')).toMatchObject({
			senseId: 'sense-1',
			masteryState: 'noticed',
			origin: 'placement'
		});
		expect(state.learnerItems.find((item) => item.id === 'cap-2')).toMatchObject({
			senseId: 'sense-2',
			masteryState: 'captured'
		});

		// La acepción 1 pasa a recognized (p. ej. tras reconocerla): la 2 se sirve.
		state.learnerItems = state.learnerItems.map((item) =>
			item.id === 'rec-1' ? { ...item, masteryState: 'recognized' as const } : item
		);
		const practice = await service.getPracticeState(actor, { now: NOW });
		expect(practice!.phase).toBe('first_encounter');
		const fe = practice!.firstEncounter!;
		expect(fe).toMatchObject({
			senseId: 'sense-2',
			form: 'verb 1',
			sense: 2,
			senseCount: 2,
			previousSense: { sense: 1, definition: 'definition one' },
			definition: 'Simple definition 1'
		});
		// La vista no borra la acepción anterior.
		expect(state.learnerItems.find((item) => item.id === 'rec-1')).toMatchObject({
			senseId: 'sense-1',
			masteryState: 'recognized'
		});
	});
});
