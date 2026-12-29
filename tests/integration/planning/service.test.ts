/**
 * H-108 · Servicio de planning y persistencia (`planning.plan_snapshots`,
 * `slot_completions`, `plan_adjustments`). Cubre: plan provisional tras el
 * bloque 1 (idempotente, 2 semanas), PlacementResult (rangos por destreza,
 * "Provisional", L/W/S con rango más ancho, PHaVE, límite de nuevos, sin
 * pass/fail), Today mínimo (Done + reflexión, no cambia estimaciones),
 * autorización, ejemplos §8 vía servicio (Ej.2 ajuste de peso) y constraints.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
	WEEK0,
	WEEK1,
	acquireTestLock,
	closeAll,
	countRows,
	createHarness,
	createLearnerUser,
	db,
	insertAdjustment,
	pool,
	resetPlanningTables,
	sql
} from './helpers';
import { PlanningRuleError } from '../../../src/lib/server/modules/planning/application/errors';
import { AuthorizationError } from '../../../src/lib/server/modules/identity/application/errors';
import type { PlanSnapshotRecord } from '../../../src/lib/server/ports/planning';

const admin = {
	userId: randomUUID(),
	role: 'admin' as const,
	capabilities: ['platform' as const],
	email: 'pltest-admin@example.test',
	displayName: 'Admin'
};
const tutor = {
	userId: randomUUID(),
	role: 'tutor' as const,
	capabilities: [],
	email: 'pltest-tutor@example.test',
	displayName: 'Tutor'
};

interface SnapshotRowRaw {
	id: string;
	learner_id: string;
	week_start: Date | string;
	version: number;
	status: string;
	algorithm_version: string;
	inputs: PlanSnapshotRecord['inputs'];
	allocation: PlanSnapshotRecord['allocation'];
	slots: PlanSnapshotRecord['slots'];
	writing_genre: string;
	guards_applied: PlanSnapshotRecord['guardsApplied'];
	explanations: string[];
	created_at: Date | string;
}

async function snapshotRows(learnerId: string): Promise<PlanSnapshotRecord[]> {
	const result = await pool.query<SnapshotRowRaw>(
		`select id, learner_id, week_start, version, status, algorithm_version, inputs, allocation,
		        slots, writing_genre, guards_applied, explanations, created_at
		   from planning.plan_snapshots
		  where learner_id = $1
		  order by week_start`,
		[learnerId]
	);
	return result.rows.map((row) => ({
		id: row.id as string,
		learnerId: row.learner_id as string,
		weekStart:
			row.week_start instanceof Date
				? row.week_start.toISOString().slice(0, 10)
				: String(row.week_start),
		version: row.version as number,
		status: row.status as PlanSnapshotRecord['status'],
		algorithmVersion: row.algorithm_version as PlanSnapshotRecord['algorithmVersion'],
		inputs: row.inputs as PlanSnapshotRecord['inputs'],
		allocation: row.allocation as PlanSnapshotRecord['allocation'],
		slots: row.slots as PlanSnapshotRecord['slots'],
		writingGenre: row.writing_genre as PlanSnapshotRecord['writingGenre'],
		guardsApplied: row.guards_applied as PlanSnapshotRecord['guardsApplied'],
		explanations: row.explanations as string[],
		createdAt:
			row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
	}));
}

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});

describe('H-108 · planning (bloque 1, plan provisional, PlacementResult, Today)', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('sin bloque 1 completo no crea plan ni vistas: ensure → null, result/today → null, status no listo', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness({ blockOneComplete: false });
		expect(await service.ensureProvisionalPlan(learnerId)).toBeNull();
		expect(await service.getPlacementResultView(actor)).toBeNull();
		expect(await service.getTodayView(actor)).toBeNull();
		expect(await service.getCurrentPlan(actor)).toBeNull();
		expect(await service.getPlanStatusForApp(learnerId)).toEqual({ planReady: false, status: null });
		expect(await countRows('select count(*) as n from planning.plan_snapshots')).toBe(0);
		// No lee estimaciones ni contenido si el bloque 1 no está completo.
		expect(state.estimateReads).toBe(0);
		expect(state.blockReads).toBeGreaterThan(0);
	});

	it('bloque 1 completo: crea 2 snapshots provisionales (semana actual y siguiente), plan-v1, idempotente', async () => {
		const { learnerId } = await createLearnerUser();
		const { service } = createHarness();
		const first = await service.ensureProvisionalPlan(learnerId);
		expect(first).not.toBeNull();
		expect(first).toMatchObject({
			weekStart: WEEK0,
			version: 1,
			status: 'provisional',
			algorithmVersion: 'plan-v1',
			writingGenre: 'essay',
			phaveBand: 2,
			newItemsPerDay: 10,
			newItemsLimit: 10,
			assignableMinutes: 83,
			writingTaskMinutes: 35
		});
		// Ejemplo 1 a través del servicio: allocation y slots de bloque.
		expect(first!.allocation).toEqual({
			reading: 18.3,
			use_of_english: 20.7,
			writing: 24.3,
			listening: 17.5,
			speaking: 19.2
		});
		const blockSlots = first!.slots.filter((slot) => slot.kind !== 'weekly_writing');
		expect(blockSlots).toHaveLength(6);
		expect(first!.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(1);
		expect(first!.inputs.goal).toBe(193);
		expect(first!.inputs.phaveBand).toBe(2);
		expect(first!.inputs.profile.assignableMinutes).toBe(83);

		const rows = await snapshotRows(learnerId);
		expect(rows.map((row) => row.weekStart)).toEqual([WEEK0, WEEK1]);
		expect(rows.every((row) => row.status === 'provisional' && row.version === 1)).toBe(true);
		expect(rows[1]!.slots.filter((slot) => slot.kind !== 'weekly_writing')).toHaveLength(6);
		expect(rows[1]!.slots.find((slot) => slot.kind === 'weekly_writing')!.slotKey).toBe(
			`${WEEK1}:weekly-writing`
		);

		// Idempotente: no duplica ni genera nueva versión.
		const second = await service.ensureProvisionalPlan(learnerId);
		expect(second).toEqual(first);
		expect(await countRows('select count(*) as n from planning.plan_snapshots')).toBe(2);
		expect(await service.getPlanStatusForApp(learnerId)).toEqual({
			planReady: true,
			status: 'provisional'
		});
	});

	it('PlacementResult: 5 rangos (sin media única), L/W/S más anchos y con base self_assessment, PHaVE y vocabulario', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness();
		const view = await service.getPlacementResultView(actor);
		expect(view).not.toBeNull();
		const result = view!;

		expect(result.estimates).toHaveLength(5);
		expect(result.estimates.map((estimate) => estimate.skill)).toEqual([
			'reading',
			'use_of_english',
			'writing',
			'listening',
			'speaking'
		]);
		for (const estimate of result.estimates) {
			expect(Object.keys(estimate).sort()).toEqual(['basis', 'hi', 'lo', 'provisional', 'skill']);
			expect('mean' in estimate).toBe(false);
			expect(estimate.lo).toBeLessThan(estimate.hi);
			expect(estimate.provisional).toBe(true);
		}
		expect(result.estimates.find((estimate) => estimate.skill === 'reading')).toEqual({
			skill: 'reading',
			lo: 178,
			hi: 192,
			provisional: true,
			basis: 'placement'
		});
		expect(result.estimates.find((estimate) => estimate.skill === 'use_of_english')).toEqual({
			skill: 'use_of_english',
			lo: 176,
			hi: 188,
			provisional: true,
			basis: 'placement'
		});
		expect(result.estimates.find((estimate) => estimate.skill === 'listening')).toEqual({
			skill: 'listening',
			lo: 173,
			hi: 203,
			provisional: true,
			basis: 'self_assessment'
		});
		const width = (skill: string) => {
			const estimate = result.estimates.find((row) => row.skill === skill)!;
			return estimate.hi - estimate.lo;
		};
		expect(width('listening')).toBeGreaterThan(width('reading'));
		expect(width('writing')).toBeGreaterThan(width('reading'));
		expect(width('speaking')).toBeGreaterThan(width('use_of_english'));
		expect(width('listening')).toBe(30);

		expect(result.plan).toMatchObject({
			status: 'provisional',
			algorithmVersion: 'plan-v1',
			weekStarts: [WEEK0, WEEK1],
			allocation: {
				reading: 18.3,
				use_of_english: 20.7,
				writing: 24.3,
				listening: 17.5,
				speaking: 19.2
			},
			writingGenre: 'essay',
			newItemsPerDay: 10,
			newItemsLimit: 10,
			phaveBand: 2,
			sessionTargetMinutes: 18,
			sessionsPerWeek: 6,
			assignableMinutes: 83,
			writingTaskMinutes: 35
		});
		expect(result.plan.slots).toHaveLength(14);
		expect(new Set(result.plan.slots.map((slot) => slot.weekStart))).toEqual(
			new Set([WEEK0, WEEK1])
		);
		expect(result.plan.explanations.length).toBeGreaterThanOrEqual(7);
		expect(result.vocabulary).toEqual({ range: { min: 3000, max: 4200 }, reliable: true });
		expect(result.phaveBand).toBe(2);
		expect(result.goal).toEqual({ target: 193, examDate: null, horizonMonths: 12 });
		expect(result.todayHref).toBe('/app/today');
		expect(result.accountHref).toBe('/account');
		// RN-45: ningún texto de la vista contiene "pass"/"fail" (ni como subcadena).
		const json = JSON.stringify(result).toLowerCase();
		expect(json).not.toContain('pass');
		expect(json).not.toContain('fail');
		// Se leen las estimaciones del gateway (no tablas de assessment).
		expect(state.estimateReads).toBeGreaterThanOrEqual(1);
		expect(await countRows('select count(*) as n from planning.plan_snapshots where learner_id = $1', [learnerId])).toBe(2);
	});

	it('Today mínimo: tareas guiadas (Reading/Listening/Speaking) con instrucciones y reflexión; Writing ya no es tarea guiada (tanda 3)', async () => {
		const { actor } = await createLearnerUser();
		const { service } = createHarness();
		const view = await service.getTodayView(actor);
		expect(view).not.toBeNull();
		const today = view!;
		expect(today).toMatchObject({
			displayName: 'Plan Learner',
			localDate: '2026-12-23',
			weekStart: WEEK0,
			goal: { target: 193 }
		});
		expect(today.tasks).toHaveLength(4);
		expect(today.tasks.map((task) => task.skill)).toEqual([
			'speaking',
			'speaking',
			'reading',
			'listening'
		]);
		const listening = today.tasks.find((task) => task.skill === 'listening')!;
		expect(listening).toMatchObject({
			id: `${WEEK0}:6:listening`,
			minutes: 8,
			examLabel: 'Listening · Part 3',
			done: false,
			reflection: null
		});
		expect(listening.instructions.length).toBeGreaterThan(20);
		expect(listening.reflectionPrompt.endsWith('?')).toBe(true);
		expect(listening.title.length).toBeGreaterThan(5);
		// Tanda 3: el slot `weekly_writing` sigue en el plan, pero Today no lo
		// pinta como tarea guiada con reflexión; su tarjeta es H-503/H-317.
		expect(today.tasks.some((task) => task.skill === 'writing')).toBe(false);
		expect(today.tasks.every((task) => task.id !== `${WEEK0}:weekly-writing`)).toBe(true);
		// No se cuelan slots `in_app` (UoE) en las tareas de Today.
		expect(today.tasks.some((task) => task.skill === 'use_of_english')).toBe(false);
		// Sin "pass"/"fail" en los textos de Today.
		const json = JSON.stringify(today).toLowerCase();
		expect(json).not.toContain('pass');
		expect(json).not.toContain('fail');
	});

	it('Done + reflexión: normaliza a una línea, persiste en slot_completions, es idempotente y NO toca estimaciones', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service, state } = createHarness();
		const before = await service.getPlacementResultView(actor);
		const estimatesBefore = JSON.stringify(before!.estimates);
		const snapshotsBefore = await snapshotRows(learnerId);
		const estimateReadsBefore = state.estimateReads;

		const taskId = `${WEEK0}:6:listening`;
		const first = await service.completeGuidedTask(actor, {
			taskId,
			reflection: '  I heard two opinions.\nThey used "however" and "on the other hand".  '
		});
		expect(first).toEqual({
			taskId,
			done: true,
			reflection: 'I heard two opinions. They used "however" and "on the other hand".'
		});
		const rows = await pool.query('select * from planning.slot_completions where learner_id = $1', [learnerId]);
		expect(rows.rows).toHaveLength(1);
		expect(rows.rows[0]).toMatchObject({
			slot_key: taskId,
			skill: 'listening',
			kind: 'self_reported',
			reflection: 'I heard two opinions. They used "however" and "on the other hand".'
		});

		const today = await service.getTodayView(actor);
		const listening = today!.tasks.find((task) => task.id === taskId)!;
		expect(listening.done).toBe(true);
		expect(listening.reflection).toBe('I heard two opinions. They used "however" and "on the other hand".');
		expect(today!.tasks.filter((task) => task.done)).toHaveLength(1);

		// Reenviar actualiza la reflexión sin duplicar fila.
		await service.completeGuidedTask(actor, { taskId, reflection: 'Second thought.' });
		expect(
			await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])
		).toBe(1);
		expect((await service.getTodayView(actor))!.tasks.find((task) => task.id === taskId)!.reflection).toBe(
			'Second thought.'
		);

		// La tarea semanal de Writing también se marca Done.
		const weekly = await service.completeGuidedTask(actor, {
			taskId: `${WEEK0}:weekly-writing`,
			reflection: 'I wrote an essay about work and travel.'
		});
		expect(weekly.done).toBe(true);
		// Tanda 3: `completeGuidedTask` conserva compatibilidad para el slot
		// semanal, pero Today ya no pinta `weekly_writing` ni cuenta su Done;
		// el Done de Writing sale de H-503 (`drafts.submitted_at`).
		const afterWeekly = await service.getTodayView(actor);
		expect(afterWeekly!.tasks.some((task) => task.id === `${WEEK0}:weekly-writing`)).toBe(false);
		expect(afterWeekly!.tasks.filter((task) => task.done)).toHaveLength(1);

		// No cambia estimaciones, snapshots ni llama a assessment al marcar Done.
		expect(state.estimateReads).toBe(estimateReadsBefore);
		expect(await snapshotRows(learnerId)).toEqual(snapshotsBefore);
		const after = await service.getPlacementResultView(actor);
		expect(JSON.stringify(after!.estimates)).toBe(estimatesBefore);
	});

	it('Done rechaza reflexión vacía/larga, tarea inexistente o in_app (UoE), y no escribe nada', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness();
		await service.ensureProvisionalPlan(learnerId);
		const taskId = `${WEEK0}:6:listening`;
		const expectRule = async (input: { taskId: string; reflection: string }, code: string) => {
			await expect(service.completeGuidedTask(actor, input)).rejects.toBeInstanceOf(PlanningRuleError);
			await expect(service.completeGuidedTask(actor, input)).rejects.toMatchObject({ code });
		};
		await expectRule({ taskId, reflection: '   \n  ' }, 'reflection_required');
		await expectRule({ taskId, reflection: 'x'.repeat(281) }, 'reflection_too_long');
		await expectRule({ taskId: 'no-existe', reflection: 'ok' }, 'invalid_task');
		await expectRule({ taskId: `${WEEK0}:1:use_of_english`, reflection: 'ok' }, 'invalid_task');
		await expectRule({ taskId: `${WEEK1}:weekly-writing`, reflection: 'ok' }, 'invalid_task');
		expect(await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])).toBe(0);
	});

	it('sin bloque 1, Done → plan_not_ready y no escribe', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({ blockOneComplete: false });
		await expect(
			service.completeGuidedTask(actor, { taskId: `${WEEK0}:6:listening`, reflection: 'Hola' })
		).rejects.toMatchObject({ code: 'plan_not_ready' });
		expect(await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])).toBe(0);
	});

	it('solo el aprendiz dueño: admin y tutor reciben 403 en result/today/current/done; otro aprendiz no toca tareas ajenas', async () => {
		const first = await createLearnerUser();
		const second = await createLearnerUser('Other Learner');
		const { service } = createHarness();
		await service.ensureProvisionalPlan(first.learnerId);
		await service.ensureProvisionalPlan(second.learnerId);

		for (const actor of [admin, tutor]) {
			for (const call of [
				() => service.getPlacementResultView(actor),
				() => service.getTodayView(actor),
				() => service.getCurrentPlan(actor),
				() => service.completeGuidedTask(actor, { taskId: `${WEEK0}:6:listening`, reflection: 'x' })
			]) {
				await expect(call()).rejects.toBeInstanceOf(AuthorizationError);
				await expect(call()).rejects.toMatchObject({
					decision: { allowed: false, status: 403, code: 'forbidden_role' }
				});
			}
		}
		// Cada aprendiz solo escribe en su propio snapshot: el segundo marca su
		// propia tarea (misma clave, otro snapshot) y el primero sigue sin nada.
		const secondToday = await service.getTodayView(second.actor);
		expect(secondToday!.displayName).toBe('Other Learner');
		await service.completeGuidedTask(second.actor, {
			taskId: `${WEEK0}:6:listening`,
			reflection: 'mía'
		});
		expect(
			await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [
				first.learnerId
			])
		).toBe(0);
		expect(
			await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [
				second.learnerId
			])
		).toBe(1);
		const firstToday = await service.getTodayView(first.actor);
		expect(firstToday!.tasks.every((task) => !task.done)).toBe(true);
		// La tarea del primero no existe en un plan distinto (3 sesiones → claves de otros días).
		const third = await createLearnerUser('Third Learner');
		const thirdHarness = createHarness({
			profile: { sessionsPerWeek: 3, sessionDays: [1, 2, 3] }
		});
		await thirdHarness.service.ensureProvisionalPlan(third.learnerId);
		await expect(
			thirdHarness.service.getTodayView(third.actor).then((view) =>
				thirdHarness.service.completeGuidedTask(third.actor, {
					taskId: view!.tasks[0]!.id,
					reflection: 'válida'
				})
			)
		).resolves.toMatchObject({ done: true });
	});

	it('getCurrentPlan (API) devuelve el snapshot con inputs reproducibles; getPlanStatusForApp no lanza', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness();
		const plan = await service.getCurrentPlan(actor);
		expect(plan).toMatchObject({ weekStart: WEEK0, status: 'provisional', algorithmVersion: 'plan-v1' });
		expect(plan!.inputs.algorithmVersion).toBe('plan-v1');
		expect(plan!.inputs.profile).toMatchObject({
			sessionTargetMinutes: 18,
			sessionsPerWeek: 6,
			blockMinutes: 8,
			assignableMinutes: 83
		});
		expect(plan!.inputs.estimates.reading).toMatchObject({ mean: 185, lo: 178, hi: 192 });
		expect(plan!.inputs.history).toEqual([]);
		expect(plan!.inputs.writingGenre).toBe('essay');
		expect(await service.getPlanStatusForApp(learnerId)).toEqual({
			planReady: true,
			status: 'provisional'
		});
	});

	it('con bloque 1 completo pero sin estimaciones/PHaVE: error de regla y /app sigue sin plan listo', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const noEstimates = createHarness({ estimates: null });
		await expect(noEstimates.service.ensureProvisionalPlan(learnerId)).rejects.toMatchObject({
			code: 'estimates_missing'
		});
		await expect(noEstimates.service.getPlacementResultView(actor)).rejects.toMatchObject({
			code: 'estimates_missing'
		});
		expect(await noEstimates.service.getPlanStatusForApp(learnerId)).toEqual({
			planReady: false,
			status: null
		});

		const noBand = createHarness({ placement: { vocabulary: null, phaveBand: null } });
		await expect(noBand.service.ensureProvisionalPlan(learnerId)).rejects.toMatchObject({
			code: 'placement_missing'
		});
		expect(await countRows('select count(*) as n from planning.plan_snapshots')).toBe(0);
	});
});

describe('H-108 · entradas del aprendiz: T, sesiones y ajustes de peso (capa 2)', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('T = 14 → límite de nuevos 6; T = 15 → 10 (plan.md §7)', async () => {
		const low = await createLearnerUser();
		const lowHarness = createHarness({ profile: { sessionTargetMinutes: 14 } });
		const lowPlan = await lowHarness.service.ensureProvisionalPlan(low.learnerId);
		// T = 14 → bloque_min = round(6,3) = 6; A = 6 × 6 + 35 = 71.
		expect(lowPlan).toMatchObject({ newItemsPerDay: 6, newItemsLimit: 6, assignableMinutes: 71 });
		expect(lowPlan!.explanations.some((line) => line.includes('up to 6 new items a day'))).toBe(true);
		const lowResult = await lowHarness.service.getPlacementResultView(low.actor);
		expect(lowResult!.plan.newItemsPerDay).toBe(6);

		const high = await createLearnerUser();
		const highHarness = createHarness({ profile: { sessionTargetMinutes: 15 } });
		const highPlan = await highHarness.service.ensureProvisionalPlan(high.learnerId);
		expect(highPlan!.newItemsPerDay).toBe(10);
	});

	it('3 sesiones (Ejemplo 4): A = 59, semana 1 UoE/S/R, semana 2 L/UoE/S, alternancia explicada, G7', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness({
			profile: { sessionsPerWeek: 3, sessionDays: [1, 2, 3] }
		});
		const result = await service.getPlacementResultView(actor);
		expect(result!.plan.assignableMinutes).toBe(59);
		const week0 = result!.plan.slots.filter((slot) => slot.weekStart === WEEK0);
		const week1 = result!.plan.slots.filter((slot) => slot.weekStart === WEEK1);
		const block = (slots: typeof week0) => slots.filter((slot) => slot.kind !== 'weekly_writing');
		expect(block(week0).map((slot) => slot.skill)).toEqual(['use_of_english', 'speaking', 'reading']);
		expect(block(week1).map((slot) => slot.skill)).toEqual(['use_of_english', 'speaking', 'listening']);
		const message = 'With 3 sessions a week, Listening comes every other week.';
		expect(result!.plan.explanations).toContain(message);
		const rows = await snapshotRows(learnerId);
		for (const row of rows) {
			const g7 = (row.guardsApplied as Array<{ guard: string; applied: boolean }>).find(
				(guard) => guard.guard === 'G7'
			)!;
			expect(g7.applied).toBe(true);
		}
		expect(result!.plan.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(2);
	});

	it('Ejemplo 2 vía servicio: ajuste activo Listening = 30 % → R 15,6 · UoE 17,5 · W 20,6 · L 30 · S 16,3; slots L 2, UoE 2, S 1, R 1', async () => {
		const { learnerId, actor } = await createLearnerUser();
		await insertAdjustment(learnerId, {
			skill: 'listening',
			params: { weightPercent: 30 },
			validFrom: WEEK0,
			validTo: '2027-01-04'
		});
		const { service } = createHarness();
		const plan = await service.ensureProvisionalPlan(learnerId);
		expect(plan!.allocation).toEqual({
			reading: 15.6,
			use_of_english: 17.5,
			writing: 20.6,
			listening: 30,
			speaking: 16.3
		});
		const counts: Record<string, number> = {};
		for (const slot of plan!.slots.filter((candidate) => candidate.kind !== 'weekly_writing')) {
			counts[slot.skill] = (counts[slot.skill] ?? 0) + 1;
		}
		expect(counts).toEqual({
			listening: 2,
			use_of_english: 2,
			speaking: 1,
			reading: 1
		});
		expect(plan!.inputs.adjustments).toEqual([
			{ kind: 'weight', skill: 'listening', params: { weightPercent: 30 } }
		]);
		expect(plan!.guardsApplied.find((guard) => guard.guard === 'G1')!.applied).toBe(true);
		expect(plan!.explanations.some((line) => line.includes('Your tutor set the time for Listening'))).toBe(
			true
		);
		// Result y Today usan el mismo snapshot (no recalculan).
		const result = await service.getPlacementResultView(actor);
		expect(result!.plan.allocation.listening).toBe(30);
		// Las 2 semanas juntas: 6 slots de bloque por semana.
		expect(result!.plan.slots.filter((slot) => slot.kind !== 'weekly_writing')).toHaveLength(12);
		expect(result!.plan.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(2);
	});

	it('ajustes no vigentes (vencidos, futuros o de otra destreza) no se aplican', async () => {
		const { learnerId } = await createLearnerUser();
		await insertAdjustment(learnerId, {
			skill: 'listening',
			params: { weightPercent: 30 },
			validFrom: WEEK0,
			validTo: '2027-01-04',
			status: 'expired'
		});
		await insertAdjustment(learnerId, {
			skill: 'reading',
			params: { weightPercent: 30 },
			validFrom: '2027-01-11',
			validTo: '2027-01-25',
			status: 'active'
		});
		await insertAdjustment(learnerId, {
			skill: 'speaking',
			params: { weightPercent: 30 },
			validFrom: '2026-12-01',
			validTo: '2026-12-20',
			status: 'active'
		});
		const { service } = createHarness();
		const plan = await service.ensureProvisionalPlan(learnerId);
		expect(plan!.allocation).toEqual({
			reading: 18.3,
			use_of_english: 20.7,
			writing: 24.3,
			listening: 17.5,
			speaking: 19.2
		});
		expect(plan!.inputs.adjustments).toEqual([]);
	});

	it('writing con peso mayor que la tarea semanal recibe slots de bloque (n ≥ 5) y se respeta G7', async () => {
		const { learnerId } = await createLearnerUser();
		const estimates = {
			reading: { mean: 193, lo: 193, hi: 193, provisional: false, source: 'practice' },
			use_of_english: { mean: 193, lo: 193, hi: 193, provisional: false, source: 'practice' },
			writing: { mean: 150, lo: 150, hi: 150, provisional: true, source: 'self_assessment' },
			listening: { mean: 193, lo: 193, hi: 193, provisional: false, source: 'practice' },
			speaking: { mean: 193, lo: 193, hi: 193, provisional: false, source: 'practice' }
		};
		const { service } = createHarness({ estimates });
		const plan = await service.ensureProvisionalPlan(learnerId);
		expect(plan!.allocation).toEqual({
			reading: 10,
			use_of_english: 10,
			writing: 60,
			listening: 10,
			speaking: 10
		});
		const block = plan!.slots.filter((slot) => slot.kind !== 'weekly_writing');
		const writingBlock = block.filter((slot) => slot.skill === 'writing');
		expect(writingBlock.length).toBeGreaterThanOrEqual(1);
		expect(block).toHaveLength(6);
		expect(plan!.slots.filter((slot) => slot.kind === 'weekly_writing')).toHaveLength(1);
		// G7: las 4 destrezas no-Writing tienen al menos 1 slot de bloque.
		for (const skill of ['reading', 'use_of_english', 'listening', 'speaking']) {
			expect(block.some((slot) => slot.skill === skill)).toBe(true);
		}
	});
});

describe('H-108 · restricciones de la base y cascadas', () => {
	beforeEach(async () => {
		await resetPlanningTables();
	});

	it('plan_snapshots: CHECK de status/algorithm/genre y único (learner, week, version)', async () => {
		const { learnerId } = await createLearnerUser();
		const { service } = createHarness();
		await service.ensureProvisionalPlan(learnerId);
		const insert = (overrides: { status?: string; algorithm?: string; genre?: string; week?: string; version?: number }) =>
			db.execute(sql`
				INSERT INTO planning.plan_snapshots
					(id, learner_id, week_start, version, status, algorithm_version, inputs, allocation, slots, writing_genre, guards_applied, explanations)
				VALUES
					(${randomUUID()}, ${learnerId}, ${overrides.week ?? '2027-01-04'}, ${overrides.version ?? 1},
					 ${overrides.status ?? 'provisional'}, ${overrides.algorithm ?? 'plan-v1'},
					 '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, ${overrides.genre ?? 'essay'}, '[]'::jsonb, '[]'::jsonb)
			`);
		await expect(insert({ status: 'draft' })).rejects.toThrow();
		await expect(insert({ algorithm: 'plan-v2' })).rejects.toThrow();
		await expect(insert({ genre: 'poem' })).rejects.toThrow();
		await expect(insert({ week: WEEK0 })).rejects.toThrow(); // duplicado (learner, week, version)
		await expect(insert({})).resolves.toBeDefined();
	});

	it('slot_completions: reflexión 1–280, skill/kind válidos, única por snapshot+slot y FK al snapshot', async () => {
		const { learnerId } = await createLearnerUser();
		const { service } = createHarness();
		await service.ensureProvisionalPlan(learnerId);
		const snapshotIdRows = await pool.query<{ id: string }>(
			'select id from planning.plan_snapshots where learner_id = $1 order by week_start limit 1',
			[learnerId]
		);
		const snapshotId = snapshotIdRows.rows[0]!.id;
		const insert = (overrides: { reflection?: string; skill?: string; kind?: string; slotKey?: string; snapshotId?: string }) =>
			db.execute(sql`
				INSERT INTO planning.slot_completions (id, learner_id, plan_snapshot_id, slot_key, skill, kind, reflection)
				VALUES (${randomUUID()}, ${learnerId}, ${overrides.snapshotId ?? snapshotId}, ${overrides.slotKey ?? `${WEEK0}:6:listening`},
					${overrides.skill ?? 'listening'}, ${overrides.kind ?? 'self_reported'}, ${overrides.reflection ?? 'ok'})
			`);
		await expect(insert({ reflection: '' })).rejects.toThrow();
		await expect(insert({ reflection: 'x'.repeat(281) })).rejects.toThrow();
		await expect(insert({ skill: 'music' })).rejects.toThrow();
		await expect(insert({ kind: 'in_app' })).rejects.toThrow();
		await expect(insert({ snapshotId: randomUUID() })).rejects.toThrow(); // FK
		await expect(insert({})).resolves.toBeDefined();
		await expect(insert({ reflection: 'otra' })).rejects.toThrow(); // única learner+snapshot+slot
	});

	it('plan_adjustments: vigencias, motivo, kind/author y un solo activo por learner/kind/skill', async () => {
		const { learnerId } = await createLearnerUser();
		await expect(
			insertAdjustment(learnerId, { skill: 'listening', validTo: null })
		).rejects.toThrow(); // weight exige valid_to
		await expect(
			insertAdjustment(learnerId, {
				skill: 'reading',
				validFrom: WEEK0,
				validTo: '2027-02-20'
			})
		).rejects.toThrow(); // > 56 días
		await expect(insertAdjustment(learnerId, { reason: 'abc' })).rejects.toThrow();
		await expect(insertAdjustment(learnerId, { authorKind: 'human' })).rejects.toThrow();
		await expect(insertAdjustment(learnerId, { kind: 'magic' })).rejects.toThrow();
		await expect(
			insertAdjustment(learnerId, { skill: 'music' })
		).rejects.toThrow();
		await expect(
			insertAdjustment(learnerId, { skill: 'listening', validFrom: WEEK0, validTo: '2027-01-04' })
		).resolves.toEqual(expect.any(String));
		// Segundo weight activo para la misma destreza → rechazado.
		await expect(
			insertAdjustment(learnerId, { skill: 'listening', validFrom: WEEK0, validTo: '2027-01-04' })
		).rejects.toThrow();
		// Otra destreza sí puede tener su weight activo.
		await expect(
			insertAdjustment(learnerId, { skill: 'reading', validFrom: WEEK0, validTo: '2027-01-04' })
		).resolves.toEqual(expect.any(String));
	});

	it('al borrar la cuenta se borran snapshots, ajustes y completions (FK cascade a identity.users y al snapshot)', async () => {
		const { learnerId } = await createLearnerUser();
		await insertAdjustment(learnerId, { skill: 'listening', validFrom: WEEK0, validTo: '2027-01-04' });
		const { service } = createHarness();
		await service.ensureProvisionalPlan(learnerId);
		await service.completeGuidedTask(
			{ userId: learnerId, role: 'learner', capabilities: [], email: 'pltest-x@example.test', displayName: 'X' },
			{ taskId: `${WEEK0}:1:listening`, reflection: 'reflexión' }
		);
		expect(await countRows('select count(*) as n from planning.plan_snapshots where learner_id = $1', [learnerId])).toBe(2);
		expect(await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])).toBe(1);
		await db.execute(sql`DELETE FROM identity.users WHERE id = ${learnerId}`);
		expect(await countRows('select count(*) as n from planning.plan_snapshots where learner_id = $1', [learnerId])).toBe(0);
		expect(await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])).toBe(0);
		expect(await countRows('select count(*) as n from planning.plan_adjustments where learner_id = $1', [learnerId])).toBe(0);
	});

	it('borrar un snapshot borra sus completions (FK local on delete cascade)', async () => {
		const { learnerId, actor } = await createLearnerUser();
		const { service } = createHarness();
		const plan = await service.ensureProvisionalPlan(learnerId);
		await service.completeGuidedTask(actor, {
			taskId: `${WEEK0}:6:listening`,
			reflection: 'reflexión'
		});
		await db.execute(sql`DELETE FROM planning.plan_snapshots WHERE id = ${plan!.id}`);
		expect(await countRows('select count(*) as n from planning.slot_completions where learner_id = $1', [learnerId])).toBe(0);
	});
});
