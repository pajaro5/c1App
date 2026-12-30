/**
 * H-204 · Sesión diaria (planning): Today hub (`blocksPending`, `session`),
 * `/app/practice` estado/fases, reloj (`startedAt`/`elapsedSeconds`/
 * `capSeconds = 1,2×T`/`offerFinish`/`capReached`), cierre con "one chunk",
 * y `planning.practice_sessions` en BD real (migración 0007).
 *
 * Usa el harness de planning con learner simulado y usuarios `pltest-*`; sin
 * ítems ni claves (sentidos sintéticos).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	acquireTestLock,
	closeAll,
	countRows,
	createHarness,
	createLearnerUser,
	NOW,
	pool,
	resetPlanningTables
} from './helpers';
import type { PlanningLearnerItem } from '../../../src/lib/server/ports/planning';

const DUE_1 = randomUUID();
const DUE_2 = randomUUID();
const DUE_3 = randomUUID();

const PHAVE = {
	senseId: 's-1',
	lexicalItemId: 'lex-1',
	verb: 'verb 1',
	displayVerb: 'verb 1',
	lemma: 'verb 1',
	rank: 1,
	sense: 1,
	band: 1
};

function dueItem(id: string, overrides: Partial<PlanningLearnerItem> = {}): PlanningLearnerItem {
	return {
		id,
		senseId: PHAVE.senseId,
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

async function sessionsFor(learnerId: string): Promise<Array<Record<string, unknown>>> {
	const result = await pool.query<Record<string, unknown>>(
		`select *, to_char(local_day, 'YYYY-MM-DD') as local_day_key
		   from planning.practice_sessions
		  where learner_id = $1
		  order by started_at desc`,
		[learnerId]
	);
	return result.rows;
}

describe('H-204 · sesión diaria de práctica (planning + BD)', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetPlanningTables();
	});
	afterAll(async () => {
		await closeAll();
	});

	it('Today (H-108 compatible): conserva tareas guiadas; añade blocksPending y session ready con T, tope 1,2×T y repaso de hoy', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: [dueItem(DUE_1), dueItem(DUE_2)]
		});
		const today = await service.getTodayView(actor, { now: NOW });
		expect(today).not.toBeNull();
		// Encargo tanda 3: Writing vive en la tarjeta semanal única; las 4 tareas
		// guiadas restantes (Done + reflexión) siguen igual.
		expect(today!.tasks).toHaveLength(4);
		expect(today!.tasks.map((task) => task.skill)).not.toContain('writing');
		const firstTask = today!.tasks[0]!;
		expect(typeof firstTask.id).toBe('string');
		expect(typeof firstTask.skill).toBe('string');
		expect(typeof firstTask.title).toBe('string');
		expect(firstTask).toMatchObject({ done: false, reflection: null });
		expect(today!.goal).toEqual({ target: 193 });
		expect(today!.displayName).toBe('Plan Learner');
		// H-204: sesión y bloques pendientes.
		expect(today!.blocksPending).toEqual(['block2', 'block3']);
		expect(today!.session).toMatchObject({
			state: 'ready',
			targetMinutes: 20,
			capMinutes: 24,
			estimatedMinutes: 20,
			reviewCount: 2,
			blockLabel: 'Guided tasks',
			startedAt: null,
			elapsedSeconds: 0,
			offerEnd: false,
			capReached: false
		});
		// Abrir Today no crea sesión ni siembra ítems.
		expect(await sessionsFor(learnerId)).toHaveLength(0);
	});

	it('abrir /app/practice crea la sesión (started_at), avanza progreso y Today pasa a in_progress; pausar no detiene el reloj', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: [dueItem(DUE_1), dueItem(DUE_2), dueItem(DUE_3)]
		});
		const first = await service.getPracticeState(actor, { now: NOW });
		expect(first).toMatchObject({
			phase: 'activity',
			sessionClosed: false,
			progress: { current: 1, total: 3 },
			cap: { targetMinutes: 20, capMinutes: 24, offerFinish: false, capReached: false },
			close: null
		});
		expect(first!.turn).toMatchObject({
			track: 'productive',
			family: 'cued_recall',
			masteryState: 'recognized'
		});
		expect([DUE_1, DUE_2, DUE_3]).toContain(first!.turn!.learnerItemId);
		const rows = await sessionsFor(learnerId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			learner_id: learnerId,
			local_day_key: '2026-12-23',
			review_finished_at: null,
			closed_at: null,
			one_chunk_item_id: null
		});
		expect(new Date(String(rows[0]!.started_at)).toISOString()).toBe(NOW.toISOString());

		// Reabrir (retomar) el mismo día: misma sesión, no se duplica; `started_at` no cambia.
		const later = new Date(NOW.getTime() + 5 * 60_000);
		const resumed = await service.getPracticeState(actor, { now: later });
		expect(resumed!.phase).toBe('activity');
		expect(await sessionsFor(learnerId)).toHaveLength(1);
		expect(new Date(String((await sessionsFor(learnerId))[0]!.started_at)).toISOString()).toBe(
			NOW.toISOString()
		);

		// Today en pausa: sesión in_progress con elapsed y sin ofrecer terminar aún (T=20).
		const today = await service.getTodayView(actor, { now: later });
		expect(today!.session).toMatchObject({
			state: 'in_progress',
			startedAt: NOW.toISOString(),
			elapsedSeconds: 300,
			offerEnd: false,
			capReached: false
		});
		// Tras T (21 min > 20) se ofrece terminar; aún no es tope (21 < 24).
		const afterT = new Date(NOW.getTime() + 21 * 60_000);
		const over = await service.getTodayView(actor, { now: afterT });
		expect(over!.session).toMatchObject({ state: 'in_progress', offerEnd: true, capReached: false });
		const practiceOver = await service.getPracticeState(actor, { now: afterT });
		expect(practiceOver!.phase).toBe('activity');
		expect(practiceOver!.cap).toMatchObject({ offerFinish: true, capReached: false });
		expect(practiceOver!.minutesLeft).toBe(3);
	});

	it('?/finish pasa al cierre (offerFinish); el cierre exige chunk si hubo subidas, lo guarda y Today queda done; cerrar no crea intentos', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: [dueItem(DUE_1), dueItem(DUE_2)]
		});
		await service.getPracticeState(actor, { now: NOW });
		const afterT = new Date(NOW.getTime() + 21 * 60_000);
		// Simula que el ítem due-1 subió de estado hoy (ReviewLog real lo escribe H-201).
		state.reviewLogs.push({
			learnerItemId: DUE_1,
			stateBefore: 'recognized',
			stateAfter: 'produced_cued',
			track: 'productive',
			grade: 'good',
			reviewedAt: new Date(NOW.getTime() + 2 * 60_000).toISOString()
		});

		await service.finishPractice(actor, { now: afterT });
		const close = await service.getPracticeState(actor, { now: afterT });
		expect(close).toMatchObject({
			phase: 'close',
			sessionClosed: false,
			progress: { current: 1, total: 3 },
			cap: { offerFinish: false, capReached: false }
		});
		expect(close!.close).toMatchObject({
			movedUp: [{ itemId: DUE_1, label: 'verb 1', from: 'recognized', to: 'produced_cued' }],
			chunkChoices: [{ id: DUE_1, label: 'verb 1' }],
			chosenChunkId: null,
			tomorrow: null,
			capReached: false,
			pendingEvaluation: 0
		});
		expect(close!.close!.minutes).toBe(21);
		expect(close!.turn).toBeNull();

		// Sin chunk → chunk_required; chunk ajeno → invalid_chunk; no cierra ni guarda.
		await expect(service.closePractice(actor, { chunkId: null }, { now: afterT })).rejects.toMatchObject({
			code: 'chunk_required'
		});
		await expect(
			service.closePractice(actor, { chunkId: randomUUID() }, { now: afterT })
		).rejects.toMatchObject({ code: 'invalid_chunk' });
		const before = await sessionsFor(learnerId);
		expect(before[0]).toMatchObject({ closed_at: null, one_chunk_item_id: null });

		const result = await service.closePractice(actor, { chunkId: DUE_1 }, { now: afterT });
		expect(result).toEqual({
			chunkChoices: [{ id: DUE_1, label: 'verb 1' }],
			chosenChunkId: DUE_1
		});
		const after = await sessionsFor(learnerId);
		expect(after).toHaveLength(1);
		expect(after[0]).toMatchObject({ one_chunk_item_id: DUE_1 });
		expect(after[0]!.review_finished_at).not.toBeNull();
		expect(after[0]!.closed_at).not.toBeNull();
		expect(await countRows('select count(*) as n from learner.attempts where learner_id = $1', [learnerId])).toBe(0);
		expect(
			await countRows(
				'select count(*) as n from learner.review_logs rl join learner.attempts a on a.id = rl.attempt_id where a.learner_id = $1',
				[learnerId]
			)
		).toBe(0);

		// Sesión cerrada: la ruta redirige a Today; Today done con el chunk guardado en BD.
		const closedState = await service.getPracticeState(actor, { now: afterT });
		expect(closedState).toMatchObject({ phase: 'close', sessionClosed: true });
		const today = await service.getTodayView(actor, { now: afterT });
		expect(today!.session).toMatchObject({ state: 'done', startedAt: NOW.toISOString() });
		// Encargo tanda 3: Writing sale de las tareas guiadas (tarjeta semanal única).
		expect(today!.tasks).toHaveLength(4);
		expect(today!.tasks.map((task) => task.skill)).not.toContain('writing');
	});

	it('RN-03: al llegar al tope (1,2×T) la sesión pasa a cierre con capReached aunque no se haya pulsado Finish', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: [dueItem(DUE_1)]
		});
		await service.getPracticeState(actor, { now: NOW });
		const afterCap = new Date(NOW.getTime() + 24 * 60_000); // 1,2 × 20 = 24 min
		const state = await service.getPracticeState(actor, { now: afterCap });
		expect(state).toMatchObject({
			phase: 'close',
			sessionClosed: false,
			cap: { offerFinish: false, capReached: true }
		});
		expect(state!.close).toMatchObject({ capReached: true, tomorrow: null });
		expect(await sessionsFor(learnerId)).toHaveLength(1);
		// Cerrar con movedUp vacío no exige chunk.
		const result = await service.closePractice(actor, { chunkId: null }, { now: afterCap });
		expect(result).toEqual({ chunkChoices: [], chosenChunkId: null });
		const rows = await sessionsFor(learnerId);
		expect(rows[0]).toMatchObject({ one_chunk_item_id: null });
		expect(rows[0]!.closed_at).not.toBeNull();
	});

	it('sin vencidos: /app/practice entra directo al cierre (sin mover nada) y permite cerrar sin chunk', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: []
		});
		const state = await service.getPracticeState(actor, { now: NOW });
		expect(state).toMatchObject({
			phase: 'close',
			progress: { current: 0, total: 1 },
			turn: null
		});
		expect(state!.close).toMatchObject({
			movedUp: [],
			chunkChoices: [],
			chosenChunkId: null,
			capReached: false
		});
		await service.closePractice(actor, { chunkId: null }, { now: NOW });
		expect((await sessionsFor(learnerId))[0]!.closed_at).not.toBeNull();
	});

	it('#190: deleteLearnerData borra la sesión del aprendiz y cuenta practiceSessions', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE],
			learnerItems: [dueItem(DUE_1)]
		});
		await service.getPracticeState(actor, { now: NOW });
		expect(await sessionsFor(learnerId)).toHaveLength(1);
		const deleted = await service.deleteLearnerData(learnerId);
		expect(deleted.practiceSessions).toBe(1);
		expect(await sessionsFor(learnerId)).toHaveLength(0);
	});

	it('H-312: el cierre expone todos los ítems practicados hoy con su nivel (también los que no subieron y la ficha nueva)', async () => {
		const { actor } = await createLearnerUser();
		const feSense = {
			...PHAVE,
			senseId: 's-fe',
			lexicalItemId: 'lex-fe',
			rank: 2,
			sense: 1,
			verb: 'verb fe',
			displayVerb: 'verb fe'
		};
		const feItem: PlanningLearnerItem = {
			id: 'fe-1',
			senseId: feSense.senseId,
			structureId: null,
			masteryState: 'noticed',
			receptiveFsrs: null,
			productiveFsrs: null,
			advanceDays: [],
			origin: 'core',
			createdAt: '2026-12-22T12:00:00.000Z'
		};
		const { service, state } = createHarness({
			now: NOW,
			profile: { sessionTargetMinutes: 20, newItemsPerDay: 10, corePacePerDay: 4 },
			placement: { vocabulary: null, phaveBand: 1 },
			phaveCatalog: [PHAVE, feSense],
			learnerItems: [dueItem(DUE_1), dueItem(DUE_2), feItem],
			firstEncounterItemIds: ['fe-1']
		});
		await service.getPracticeState(actor, { now: NOW });
		const afterT = new Date(NOW.getTime() + 21 * 60_000);
		state.reviewLogs.push(
			{
				learnerItemId: DUE_1,
				stateBefore: 'recognized',
				stateAfter: 'produced_cued',
				track: 'productive',
				grade: 'good',
				reviewedAt: new Date(NOW.getTime() + 2 * 60_000).toISOString()
			},
			{
				// Practicado sin subir de nivel: H-312 debe mostrarlo igualmente.
				learnerItemId: DUE_2,
				stateBefore: 'recognized',
				stateAfter: 'recognized',
				track: 'receptive',
				grade: 'good',
				reviewedAt: new Date(NOW.getTime() + 3 * 60_000).toISOString()
			}
		);
		await service.finishPractice(actor, { now: afterT });
		const close = await service.getPracticeState(actor, { now: afterT });
		expect(close).toMatchObject({ phase: 'close' });
		expect(close!.close!.movedUp, 'movedUp sigue siendo solo los que suben').toEqual([
			{ itemId: DUE_1, label: 'verb 1', from: 'recognized', to: 'produced_cued' }
		]);
		expect(close!.close!.practised, 'todos los practicados hoy, con su nivel actual').toEqual([
			{ itemId: DUE_1, label: 'verb 1', state: 'produced_cued' },
			{ itemId: DUE_2, label: 'verb 1', state: 'recognized' },
			{ itemId: 'fe-1', label: 'verb fe', state: 'noticed' }
		]);
	});

});
