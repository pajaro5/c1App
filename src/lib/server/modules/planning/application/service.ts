/**
 * Servicio de aplicación de planning (H-108; CU-59).
 *
 * - `ensureProvisionalPlan(learnerId)`: idempotente; si el bloque 1 está
 *   completo y hay estimaciones + PHaVE, crea los snapshots `provisional` de
 *   la semana actual y la siguiente (version 1) con `plan-v1`. No recalcula a
 *   mitad de semana con nuevas estimaciones (eso es H-108/H-404/worker:
 *   `EstimateUpdated`); si ya hay snapshot de la semana, lo devuelve.
 * - `getPlacementResultView(actor)`: datos de `/app/placement/result`
 *   (estimaciones como rango, "Provisional", plan de 2 semanas, PHaVE,
 *   explicaciones; sin "pass"/"fail").
 * - `getTodayView(actor)` y `completeGuidedTask(actor, …)`: Today mínimo con
 *   tareas guiadas `self_reported` / `weekly_writing` ("Done" + reflexión de
 *   una línea). El Done NO cambia estimaciones (plan.md §4.6).
 * - `getCurrentPlan(actor)` para `GET /api/v1/plan/current`.
 *
 * Autorización: datos de aprendizaje del aprendiz; `authorize()` de identity
 * con dueño = actor (`learner.data.read` / `learner.data.write`). Admin/tutor
 * reciben 403; planning se usa además por otros módulos (assessment) sin actor
 * a través de `ensureProvisionalPlan(learnerId)`.
 */
import { authorize, type Actor } from '../../identity/application/authorization';
import { AuthorizationError } from '../../identity/application/errors';
import {
	SKILLS,
	SKILL_LABELS,
	buildPlanWindow,
	isoDateAddDays,
	weekStartOf,
	type GuardApplication,
	type PlanInputsSnapshot,
	type PlanSlot,
	type PlanValidationError,
	type Skill,
	type SkillEstimate,
	type WritingGenre
} from '../domain/plan';
import { localDateInTimezone } from '../domain/dates';
import type {
	PlanSnapshotRecord,
	PlanningAssessmentGateway,
	PlanningClock,
	PlanningContentGateway,
	PlanningIdGenerator,
	PlanningLearnerDeletion,
	PlanningLearnerGateway,
	PlanningRepository
} from '../../../ports/planning';
import { PlanningRuleError } from './errors';

const PLANNING_UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GOAL_DEFAULT = 193;
export const REFLECTION_MAX_LENGTH = 280;

export interface PlanSnapshotView {
	id: string;
	weekStart: string;
	version: number;
	status: 'provisional' | 'validated';
	algorithmVersion: 'plan-v1';
	allocation: Record<Skill, number>;
	slots: PlanSlot[];
	writingGenre: WritingGenre;
	guardsApplied: GuardApplication[];
	explanations: string[];
	phaveBand: number;
	newItemsPerDay: number;
	newItemsLimit: number;
	assignableMinutes: number;
	writingTaskMinutes: number;
	inputs: PlanInputsSnapshot;
	createdAt: string;
}

export interface PlacementResultEstimate {
	skill: Skill;
	lo: number;
	hi: number;
	provisional: boolean;
	basis: 'self_assessment' | 'placement';
}

export interface PlacementResultPlan {
	status: 'provisional' | 'validated';
	algorithmVersion: 'plan-v1';
	weekStarts: [string, string];
	allocation: Record<Skill, number>;
	slots: PlanSlot[];
	writingGenre: WritingGenre;
	explanations: string[];
	newItemsPerDay: number;
	newItemsLimit: number;
	phaveBand: number;
	sessionTargetMinutes: number;
	sessionsPerWeek: number;
	assignableMinutes: number;
	writingTaskMinutes: number;
	guardsApplied: GuardApplication[];
}

export interface PlacementResultView {
	plan: PlacementResultPlan;
	estimates: PlacementResultEstimate[];
	vocabulary: { range: { min: number; max: number }; reliable: boolean } | null;
	phaveBand: number | null;
	goal: { target: number; examDate: string | null; horizonMonths: number };
	todayHref: '/app/today';
	accountHref: '/account';
}

export interface TodayTaskView {
	id: string;
	skill: Skill;
	title: string;
	instructions: string;
	reflectionPrompt: string;
	minutes: number;
	examLabel: string | null;
	done: boolean;
	reflection: string | null;
}

export interface TodayView {
	displayName: string | null;
	localDate: string;
	weekStart: string;
	tasks: TodayTaskView[];
	goal: { target: number } | null;
}

export interface CompleteGuidedTaskInput {
	taskId: string;
	reflection: string;
}

export interface CompleteGuidedTaskResult {
	taskId: string;
	done: true;
	reflection: string;
}

export interface PlanStatusForApp {
	planReady: boolean;
	status: 'provisional' | 'validated' | null;
}

export interface PlanningService {
	getPlacementResultView(actor: Actor): Promise<PlacementResultView | null>;
	getTodayView(actor: Actor): Promise<TodayView | null>;
	completeGuidedTask(actor: Actor, input: CompleteGuidedTaskInput): Promise<CompleteGuidedTaskResult>;
	getCurrentPlan(actor: Actor): Promise<PlanSnapshotView | null>;
	ensureProvisionalPlan(learnerId: string): Promise<PlanSnapshotView | null>;
	getPlanStatusForApp(learnerId: string): Promise<PlanStatusForApp>;
	/** #190 (reset de progreso): borra snapshots, ajustes y completions del aprendiz. */
	deleteLearnerData(learnerId: string): Promise<PlanningLearnerDeletion>;
}

export interface PlanningServiceDeps {
	repository: PlanningRepository;
	content: PlanningContentGateway;
	assessment: PlanningAssessmentGateway;
	learner: PlanningLearnerGateway;
	clock: PlanningClock;
	ids: PlanningIdGenerator;
	goal?: number;
}

function ensureAllowed(actor: Actor, action: 'learner.data.read' | 'learner.data.write'): void {
	const decision = authorize(actor, action, { ownerId: actor.userId });
	if (!decision.allowed) throw new AuthorizationError(decision);
}

function toView(record: PlanSnapshotRecord): PlanSnapshotView {
	return {
		id: record.id,
		weekStart: record.weekStart,
		version: record.version,
		status: record.status,
		algorithmVersion: record.algorithmVersion,
		allocation: record.allocation,
		slots: record.slots,
		writingGenre: record.writingGenre,
		guardsApplied: record.guardsApplied,
		explanations: record.explanations,
		phaveBand: record.inputs.phaveBand,
		newItemsPerDay: record.inputs.newItemsPerDay,
		newItemsLimit: record.inputs.newItemsPerDay,
		assignableMinutes: record.inputs.profile.assignableMinutes,
		writingTaskMinutes: record.inputs.profile.weeklyWritingMinutes,
		inputs: record.inputs,
		createdAt: record.createdAt
	};
}

/** Normaliza la reflexión a una sola línea (colapsa espacios y saltos de línea). */
export function normalizeReflection(value: string): string {
	return value.replace(/\s+/g, ' ').trim();
}

export function createPlanningService(deps: PlanningServiceDeps): PlanningService {
	const { repository, content, assessment, learner, clock, ids } = deps;
	const goal = deps.goal ?? GOAL_DEFAULT;

	interface WindowSnapshots {
		week0: PlanSnapshotRecord;
		week1: PlanSnapshotRecord;
	}

	/**
	 * Asegura los snapshots de la semana actual y la siguiente. Devuelve null si
	 * el bloque 1 no está completo; lanza PlanningRuleError si falta algo que
	 * debería existir con el bloque 1 completo.
	 */
	async function ensureWindow(learnerId: string): Promise<WindowSnapshots | null> {
		const status = await assessment.getBlockStatus(learnerId);
		if (!status.blockOneComplete) return null;

		const now = clock.now();
		const profile = await learner.getProfile(learnerId);
		const localDate = localDateInTimezone(now, profile.timezone);
		const weekStart = weekStartOf(localDate);
		const nextWeekStart = isoDateAddDays(weekStart, 7);
		const weekStarts = [weekStart, nextWeekStart];

		const existing = await repository.listSnapshotsForWeeks(learnerId, weekStarts);
		const latest = new Map<string, PlanSnapshotRecord>();
		for (const snapshot of existing) {
			if (!latest.has(snapshot.weekStart)) latest.set(snapshot.weekStart, snapshot);
		}

		if (weekStarts.some((start) => !latest.has(start))) {
			const estimates = await assessment.getEstimates(learnerId);
			if (!estimates) throw new PlanningRuleError('estimates_missing');
			const placement = await assessment.getPlacementInfo(learnerId);
			if (!placement || placement.phaveBand === null) {
				throw new PlanningRuleError('placement_missing');
			}
			const [scoreBands, guidedTasks, adjustments] = await Promise.all([
				content.loadScoreBands(),
				content.loadGuidedTasks(),
				repository.listActiveAdjustments(learnerId, weekStart)
			]);
			const domainEstimates = Object.fromEntries(
				SKILLS.map((skill) => {
					const estimate = estimates[skill];
					return [
						skill,
						{
							mean: estimate.mean,
							lo: estimate.lo,
							hi: estimate.hi,
							provisional: estimate.provisional,
							source: estimate.source
						} satisfies SkillEstimate
					];
				})
			) as Record<Skill, SkillEstimate>;

			let window: ReturnType<typeof buildPlanWindow>;
			try {
				window = buildPlanWindow({
					learnerId,
					weekStart,
					estimates: domainEstimates,
					profile: {
						sessionTargetMinutes: profile.sessionTargetMinutes,
						sessionsPerWeek: profile.sessionsPerWeek,
						sessionDays: profile.sessionDays
					},
					phaveBand: placement.phaveBand,
					scoreBands,
					guidedTasks,
					adjustments: adjustments.map((adjustment) => ({
						kind: adjustment.kind,
						skill: adjustment.skill,
						params: adjustment.params
					})),
					// R1 no persiste historial de géneros escritos: el primer género es ensayo.
					history: [],
					goal,
					maxNewItems: 15
				});
			} catch (error) {
				if (error instanceof Error && error.name === 'PlanValidationError') {
					const validationError = error as PlanValidationError;
					throw new PlanningRuleError('plan_build_failed', validationError.message);
				}
				throw new PlanningRuleError('plan_build_failed');
			}

			const createdAt = now.toISOString();
			for (const built of window.weeks) {
				if (latest.has(built.weekStart)) continue;
				const record: PlanSnapshotRecord = {
					id: ids.next(),
					learnerId,
					weekStart: built.weekStart,
					version: built.version,
					status: built.status,
					algorithmVersion: built.algorithmVersion,
					inputs: built.inputs,
					allocation: built.allocation,
					slots: built.slots,
					writingGenre: built.writingGenre,
					guardsApplied: built.guardsApplied,
					explanations: built.explanations,
					createdAt
				};
				const inserted = await repository.insertSnapshotIfAbsent(record);
				if (inserted) {
					latest.set(built.weekStart, record);
				} else {
					const refetched = await repository.findLatestSnapshot(learnerId, built.weekStart);
					if (refetched) latest.set(built.weekStart, refetched);
				}
			}
			for (const start of weekStarts) {
				if (!latest.has(start)) {
					const refetched = await repository.findLatestSnapshot(learnerId, start);
					if (refetched) latest.set(start, refetched);
				}
			}
		}

		const week0 = latest.get(weekStart);
		const week1 = latest.get(nextWeekStart);
		if (!week0 || !week1) throw new PlanningRuleError('plan_not_ready');
		return { week0, week1 };
	}

	return {
		async ensureProvisionalPlan(learnerId) {
			const window = await ensureWindow(learnerId);
			return window ? toView(window.week0) : null;
		},

		async getPlanStatusForApp(learnerId) {
			try {
				const status = await assessment.getBlockStatus(learnerId);
				if (!status.blockOneComplete) return { planReady: false, status: null };
				const window = await ensureWindow(learnerId);
				return window
					? { planReady: true, status: window.week0.status }
					: { planReady: false, status: null };
			} catch {
				return { planReady: false, status: null };
			}
		},

		async getPlacementResultView(actor) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			if (!window) return null;
			const estimates = await assessment.getEstimates(actor.userId);
			if (!estimates) throw new PlanningRuleError('estimates_missing');
			const placement = await assessment.getPlacementInfo(actor.userId);
			const profile = await learner.getProfile(actor.userId);
			const { week0, week1 } = window;
			const evaluate = (skill: Skill) => estimates[skill];
			const estimatesView: PlacementResultEstimate[] = SKILLS.map((skill) => {
				const estimate = evaluate(skill);
				const basis: PlacementResultEstimate['basis'] =
					estimate.source === 'self_assessment' ? 'self_assessment' : 'placement';
				return {
					skill,
					lo: estimate.lo,
					hi: estimate.hi,
					provisional: estimate.provisional,
					basis
				};
			});
			const view: PlacementResultView = {
				plan: {
					status: week0.status,
					algorithmVersion: week0.algorithmVersion,
					weekStarts: [week0.weekStart, week1.weekStart],
					allocation: week0.allocation,
					slots: [...week0.slots, ...week1.slots],
					writingGenre: week0.writingGenre,
					explanations: week0.explanations,
					newItemsPerDay: week0.inputs.newItemsPerDay,
					newItemsLimit: week0.inputs.newItemsPerDay,
					phaveBand: week0.inputs.phaveBand,
					sessionTargetMinutes: profile.sessionTargetMinutes,
					sessionsPerWeek: profile.sessionsPerWeek,
					assignableMinutes: week0.inputs.profile.assignableMinutes,
					writingTaskMinutes: week0.inputs.profile.weeklyWritingMinutes,
					guardsApplied: week0.guardsApplied
				},
				estimates: estimatesView,
				vocabulary: placement?.vocabulary
					? {
							range: { min: placement.vocabulary.range.lo, max: placement.vocabulary.range.hi },
							reliable: placement.vocabulary.reliable
						}
					: null,
				phaveBand: placement?.phaveBand ?? week0.inputs.phaveBand,
				goal: {
					target: week0.inputs.goal,
					examDate: profile.examDate,
					horizonMonths: profile.horizonMonths
				},
				todayHref: '/app/today',
				accountHref: '/account'
			};
			return view;
		},

		async getTodayView(actor) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			if (!window) return null;
			const { week0 } = window;
			const [profile, completions] = await Promise.all([
				learner.getProfile(actor.userId),
				repository.listCompletions(actor.userId, week0.id)
			]);
			const bySlot = new Map(completions.map((completion) => [completion.slotKey, completion]));
			const now = clock.now();
			const tasks: TodayTaskView[] = week0.slots
				.filter((slot) => slot.kind === 'self_reported' || slot.kind === 'weekly_writing')
				.map((slot) => {
					const completion = bySlot.get(slot.slotKey);
					return {
						id: slot.slotKey,
						skill: slot.skill,
						title: slot.guidedTask?.title ?? `${SKILL_LABELS[slot.skill]} · guided task`,
						instructions: slot.guidedTask?.instructions ?? '',
						reflectionPrompt:
							slot.guidedTask?.reflectionPrompt ?? 'What did you notice in this task?',
						minutes: slot.minutes,
						examLabel: slot.examLabel,
						done: Boolean(completion),
						reflection: completion?.reflection ?? null
					};
				});
			return {
				displayName: actor.displayName || null,
				localDate: localDateInTimezone(now, profile.timezone),
				weekStart: week0.weekStart,
				tasks,
				goal: { target: week0.inputs.goal }
			};
		},

		async completeGuidedTask(actor, input) {
			ensureAllowed(actor, 'learner.data.write');
			const reflection = normalizeReflection(input.reflection ?? '');
			if (reflection.length === 0) throw new PlanningRuleError('reflection_required');
			if (reflection.length > REFLECTION_MAX_LENGTH) {
				throw new PlanningRuleError('reflection_too_long');
			}
			const taskId = (input.taskId ?? '').trim();
			if (!taskId) throw new PlanningRuleError('invalid_task');
			const window = await ensureWindow(actor.userId);
			if (!window) throw new PlanningRuleError('plan_not_ready');
			const { week0 } = window;
			const slot = week0.slots.find(
				(candidate) =>
					candidate.slotKey === taskId &&
					(candidate.kind === 'self_reported' || candidate.kind === 'weekly_writing')
			);
			if (!slot) throw new PlanningRuleError('invalid_task');
			const completion = await repository.upsertCompletion({
				id: ids.next(),
				learnerId: actor.userId,
				planSnapshotId: week0.id,
				slotKey: slot.slotKey,
				skill: slot.skill,
				kind: slot.kind as 'self_reported' | 'weekly_writing',
				reflection,
				completedAt: clock.now().toISOString()
			});
			return { taskId: completion.slotKey, done: true, reflection: completion.reflection };
		},

		async getCurrentPlan(actor) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			return window ? toView(window.week0) : null;
		},

		/**
		 * #190 (reset de progreso): borra snapshots, ajustes y completions del
		 * aprendiz en una transacción. No es un caso de uso HTTP directo: lo llama
		 * el orquestador `learner-reset` tras comprobar flag, rol y propiedad.
		 */
		async deleteLearnerData(learnerId) {
			if (typeof learnerId !== 'string' || !PLANNING_UUID_PATTERN.test(learnerId)) {
				throw new PlanningRuleError('invalid_learner_id');
			}
			return repository.deleteAllForLearner(learnerId);
		}
	};
}
