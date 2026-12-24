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
	HIGH_T_THRESHOLD_MINUTES,
	NEW_ITEMS_PER_DAY_HIGH_T,
	NEW_ITEMS_PER_DAY_LOW_T,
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
import { localDateInTimezone, localDayEndUtc } from '../domain/dates';
import {
	buildDailyQueue,
	queuePracticeTrack,
	type DailyQueue,
	type QueueCatalogSense,
	type QueueItemInput
} from '../domain/queue';
import { cardRetrievability, type StoredFsrsCard } from '../../../../shared/fsrs/scheduling';
import type {
	PlanSnapshotRecord,
	PlanningAssessmentGateway,
	PlanningAuditGateway,
	PlanningClock,
	PlanningContentGateway,
	PlanningEncounterCard,
	PlanningEstimateRecord,
	PlanningIdGenerator,
	PlanningLearnerDeletion,
	PlanningLearnerGateway,
	PlanningMasteryState,
	PlanningPhaveGateway,
	PlanningRepository,
	PlanningTrack,
	PracticeSessionRecord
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

/** H-205: snapshot para el pull de sync (vista del plan + `server_seq`). */
export interface SyncedPlanSnapshotView extends PlanSnapshotView {
	serverSeq: number;
}

/** H-205: página de snapshots cambiados desde un cursor. */
export interface SyncPlansDelta {
	plans: SyncedPlanSnapshotView[];
	hasMore: boolean;
}

/** H-205 PR3: turno de repaso del bundle offline (una pasada por ítem). */
export interface OfflineReviewTurnRef {
	learnerItemId: string;
	/** Texto de la acepción/estructura para "You moved up…" / one chunk. */
	label: string;
	masteryState: PlanningMasteryState;
	track: 'receptive' | 'productive';
	family: 'recognition' | 'cued_recall' | 'production';
	alsoReviewReceptive: boolean;
}

/** H-205 PR3: base de la sesión offline que planning aporta al bundle. */
export interface OfflineSessionPlanView {
	localDay: string;
	profile: {
		timezone: string;
		sessionTargetMinutes: number;
		sessionsPerWeek: number;
		sessionDays: number[];
		newItemsPerDay: number;
		corePacePerDay: number;
		phaveBand: number | null;
	};
	session: {
		state: 'in_progress' | 'closing' | 'done';
		targetMinutes: number;
		capMinutes: number;
		/** H-205 PR3: null si la sesión aún no existe (el GET es read-only: no la crea). */
		startedAt: string | null;
		offerFinish: boolean;
		capReached: boolean;
		sessionClosed: boolean;
	};
	reviewTurns: OfflineReviewTurnRef[];
	encounters: FirstEncounterView[];
	today: TodayView | null;
}

export interface CompleteOfflineSessionInput {
	/** Id de la sesión local (UUID v7 del cliente); solo se usa si hay que crearla. */
	sessionId?: string | null;
	startedAt: Date;
	endedAt: Date;
	/** Ítem `movedUp` elegido para mañana; debe ser del aprendiz. */
	chunkForTomorrow?: string | null;
	receivedAt?: Date;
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

export type TodaySessionState = 'ready' | 'in_progress' | 'done';

/** Tarjeta de sesión de Today (H-204); `estimatedMinutes` = T; reloj desde `startedAt`. */
export interface TodaySessionView {
	state: TodaySessionState;
	targetMinutes: number;
	capMinutes: number;
	estimatedMinutes: number;
	reviewCount: number;
	/** H-207: captured pendientes reales que se servirían como FirstEncounter hoy (Today no siembra). */
	firstEncounterCount: number;
	blockLabel: string;
	startedAt: string | null;
	elapsedSeconds: number;
	offerEnd: boolean;
	capReached: boolean;
}

export interface TodayView {
	displayName: string | null;
	localDate: string;
	weekStart: string;
	tasks: TodayTaskView[];
	goal: { target: number } | null;
	/** H-204: bloques 2 y 3 aún no completados (R1: siempre, tras el bloque 1). */
	blocksPending: Array<'block2' | 'block3'>;
	/** H-204: sesión de hoy (null si aún no hay plan/bloque 1). */
	session: TodaySessionView | null;
}

export interface PracticeCapView {
	targetMinutes: number;
	capMinutes: number;
	/** RN-03: a partir de T con turnos pendientes, se ofrece terminar. */
	offerFinish: boolean;
	capReached: boolean;
}

export interface PracticeTurnView {
	learnerItemId: string;
	senseId: string | null;
	masteryState: PlanningMasteryState;
	track: PlanningTrack;
	family: 'recognition' | 'cued_recall' | 'production';
	alsoReviewReceptive: boolean;
}

export interface PracticeMovedUpView {
	itemId: string;
	label: string;
	from: PlanningMasteryState;
	to: PlanningMasteryState;
}

export interface PracticeCloseView {
	minutes: number;
	movedUp: PracticeMovedUpView[];
	chunkChoices: Array<{ id: string; label: string }>;
	chosenChunkId: string | null;
	tomorrow: null;
	capReached: boolean;
	pendingEvaluation: number;
}

/** Ficha de primer encuentro que consume la UI (H-207; sin claves de C-05). */
export interface FirstEncounterImageView {
	key: string | null;
	alt: string | null;
	status: 'pending' | 'generated' | 'reported';
	/** R1: sin bucket de imágenes → null; la UI solo pinta si hay url y alt. */
	url: string | null;
}

export interface FirstEncounterView {
	learnerItemId: string;
	senseId: string;
	cardId: string;
	form: string;
	ipa: string | null;
	definition: string;
	definitionList: string | null;
	usagePct: number | null;
	exampleContext: string | null;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	learnability: 'directional' | 'aspectual' | 'idiomatic' | null;
	/** R1: [] (la línea "You already know" de aspectual queda como deuda). */
	otherSenses: string[];
	image: FirstEncounterImageView | null;
	audioKey: string | null;
	/** R1: sin audio → null; la UI solo pinta botón si hay URL. */
	audioUrl: string | null;
	status: 'unreviewed' | 'validated';
	source: 'author' | 'ai';
	examLabels: string[];
	nowYou: { sentence: string; gap: 'full' | 'verb_only'; acceptedLemmas: string[] };
}

export interface PracticeStateView {
	phase: 'activity' | 'first_encounter' | 'close';
	/** true si la sesión ya está cerrada (`?/close` hecho): la ruta redirige a Today. */
	sessionClosed: boolean;
	progress: { current: number; total: number };
	minutesLeft: number | null;
	cap: PracticeCapView;
	/** Turno H-203 (solo fase `activity`). */
	turn: PracticeTurnView | null;
	/** Ficha H-207 (solo fase `first_encounter`). */
	firstEncounter: FirstEncounterView | null;
	close: PracticeCloseView | null;
}

export interface ReportFirstEncounterInput {
	learnerItemId?: string | null;
	senseId?: string | null;
}

export interface ReportFirstEncounterResult {
	reported: boolean;
	changed: boolean;
	senseId: string | null;
	cardId: string | null;
}

export interface DailyQueueView extends DailyQueue {
	/** Los newItems ya llevan `learnerItemId` (sembrados o existentes) y `newlySeeded:false`. */
	learnerId: string;
}

export interface ClosePracticeResult {
	chunkChoices: Array<{ id: string; label: string }>;
	chosenChunkId: string | null;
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
	getTodayView(actor: Actor, options?: { now?: Date }): Promise<TodayView | null>;
	completeGuidedTask(actor: Actor, input: CompleteGuidedTaskInput): Promise<CompleteGuidedTaskResult>;
	getCurrentPlan(actor: Actor): Promise<PlanSnapshotView | null>;
	ensureProvisionalPlan(learnerId: string): Promise<PlanSnapshotView | null>;
	getPlanStatusForApp(learnerId: string): Promise<PlanStatusForApp>;
	/** H-205 pull: snapshots de plan con `server_seq > cursor` (orden asc) + `hasMore`. */
	listChangedSnapshotsSince(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncPlansDelta>;
	/** H-205 pull: estimaciones actuales por destreza (o null) para sync, sin actor. */
	getEstimatesForSync(learnerId: string): Promise<Record<Skill, PlanningEstimateRecord> | null>;
	/**
	 * H-205 PR3: base del bundle de sesión offline (día local, sesión, repasos
	 * de la cola y fichas FE). No sirve turnos si la sesión ya está en cierre o
	 * cerrada. Null si no hay plan (bloque 1 incompleto).
	 */
	getOfflineSessionPlan(
		actor: Actor,
		options?: { now?: Date }
	): Promise<OfflineSessionPlanView | null>;
	/**
	 * H-205 PR3: `session.completed` de una sesión offline. Crea la sesión del
	 * día local de `startedAt` si no existe y la cierra (idempotente: valores
	 * máximos de `endedAt`; conserva `one_chunk_item_id`); `chunkForTomorrow`
	 * debe ser un ítem del aprendiz (si no, `invalid_chunk`).
	 */
	completeOfflineSession(
		learnerId: string,
		input: CompleteOfflineSessionInput
	): Promise<{ status: 'accepted' } | { status: 'rejected'; reason: 'invalid_chunk' | 'invalid_session' }>;
	/** #190 (reset de progreso): borra snapshots, ajustes, completions y sesiones del aprendiz. */
	deleteLearnerData(learnerId: string): Promise<PlanningLearnerDeletion>;
	/** H-202: cola diaria (repaso 45 %, nuevos PHaVE si caben; siembra `captured`). */
	getDailyQueue(learnerId: string, options?: { now?: Date }): Promise<DailyQueueView>;
	/** H-204: estado de `/app/practice` (fase actividad o cierre); crea la sesión del día al entrar. */
	getPracticeState(actor: Actor, options?: { now?: Date }): Promise<PracticeStateView | null>;
	/** H-204: `?/finish` → pasa al cierre (lo pendiente queda para mañana; RN-03). */
	finishPractice(actor: Actor, options?: { now?: Date }): Promise<void>;
	/** H-204: `?/close` → cierre con "one chunk for tomorrow" (obligatorio si hubo subidas). */
	closePractice(
		actor: Actor,
		input: { chunkId?: string | null },
		options?: { now?: Date }
	): Promise<ClosePracticeResult>;
	/**
	 * H-207: `?/report` → marca la ficha C-08 `reported` (content, idempotente)
	 * y audita `content.encounter_reported` sin PII en el primer reporte. No
	 * crea intentos; la ficha reportada deja de servirse y de sembrarse.
	 */
	reportFirstEncounter(
		actor: Actor,
		input: ReportFirstEncounterInput
	): Promise<ReportFirstEncounterResult>;
}

export interface PlanningServiceDeps {
	repository: PlanningRepository;
	content: PlanningContentGateway;
	assessment: PlanningAssessmentGateway;
	learner: PlanningLearnerGateway;
	/** H-202/H-204: catálogo PHaVE de content (`getContent().phave.list()`). */
	phave?: PlanningPhaveGateway;
	/** H-207: auditoría de reportes (la escribe la app vía identity; sin PII). */
	audit?: PlanningAuditGateway;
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
	const phaveGateway = deps.phave;
	const auditGateway = deps.audit;
	const planningFsrsOptions = { enableFuzz: false };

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
					createdAt,
					// H-205: lo asigna el trigger 0010 al insertar; aquí solo es un marcador.
					serverSeq: 0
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

	async function loadPhaveCatalog(): Promise<QueueCatalogSense[]> {
		if (!phaveGateway) return [];
		const catalog = await phaveGateway.loadCatalog();
		return catalog.map((sense) => ({
			senseId: sense.senseId,
			lexicalItemId: sense.lexicalItemId,
			verb: sense.verb,
			displayVerb: sense.displayVerb,
			lemma: sense.lemma,
			rank: sense.rank,
			sense: sense.sense,
			band: sense.band,
			encounterStatus: sense.encounterStatus ?? null,
			cardId: sense.cardId ?? null,
			learnability: sense.learnability ?? null
		}));
	}

	/** H-207: ¿content expone ya las fichas C-08? (si no, la cola queda en modo H-204). */
	async function loadEncountersAvailable(): Promise<boolean> {
		if (!phaveGateway) return false;
		try {
			return await phaveGateway.encountersAvailable();
		} catch {
			return false;
		}
	}

	const FIRST_ENCOUNTER_EXAM_LABELS = ['Use of English · Part 1', 'Use of English · Part 3'];

	/** H-207: vista de ficha para la UI (sin claves; `acceptedLemmas` va para comparar en cliente). */
	async function buildFirstEncounterView(
		senseId: string,
		learnerItemId: string,
		catalog: QueueCatalogSense[]
	): Promise<FirstEncounterView | null> {
		if (!phaveGateway) return null;
		const card: PlanningEncounterCard | null = await phaveGateway.getEncounterCard(senseId);
		if (!card || card.status === 'reported') return null;
		const sense = catalog.find((candidate) => candidate.senseId === senseId);
		return {
			learnerItemId,
			senseId: card.senseId,
			cardId: card.cardId,
			form: card.form,
			ipa: card.ipa,
			definition: card.definition,
			definitionList: card.definitionList,
			usagePct: card.usagePct,
			exampleContext: card.exampleContext,
			exampleOtherRegister: card.exampleOtherRegister,
			partners: [...card.partners],
			family: [...card.family],
			metaphor: card.metaphor,
			learnability: card.learnability ?? sense?.learnability ?? null,
			otherSenses: [],
			image: card.image ? { ...card.image, url: null } : null,
			audioKey: card.audioKey,
			// H-210: la URL del MP3 viene de content (`/media/phave/{id}.mp3`); si el
			// card no la trae (dobles antiguos de tests), queda null.
			audioUrl: card.audioUrl ?? null,
			status: card.status === 'validated' ? 'validated' : 'unreviewed',
			source: card.source,
			examLabels: [...FIRST_ENCOUNTER_EXAM_LABELS],
			nowYou: {
				sentence: card.nowYou.sentence,
				gap: card.nowYou.gap,
				acceptedLemmas: [...card.nowYou.acceptedLemmas]
			}
		};
	}

	function capMinutesFor(targetMinutes: number): number {
		return Math.round(targetMinutes * 1.2 * 10) / 10;
	}

	function capSecondsFor(targetMinutes: number): number {
		return Math.round(targetMinutes * 1.2 * 60);
	}

	function localDayRange(localDay: string, timeZone: string): { from: Date; to: Date } {
		return {
			from: new Date(localDayEndUtc(isoDateAddDays(localDay, -1), timeZone).getTime() + 1),
			to: localDayEndUtc(localDay, timeZone)
		};
	}

	/** Cola sin sembrar (Today no crea ítems al cargar; H-202 siembra al generar la cola de práctica). */
	async function computeQueue(
		learnerId: string,
		at: Date,
		profile: Awaited<ReturnType<PlanningLearnerGateway['getProfile']>>
	): Promise<DailyQueue> {
		const timeZone = profile.timezone;
		const localDay = localDateInTimezone(at, timeZone);
		const endOfDay = localDayEndUtc(localDay, timeZone).getTime();
		const range = localDayRange(localDay, timeZone);
		const [items, pending, placement, catalog, encountersOn, doneIds] = await Promise.all([
			learner.listLearnerItems(learnerId),
			learner.listPendingEvaluationItemIds(learnerId),
			assessment.getPlacementInfo(learnerId),
			loadPhaveCatalog(),
			loadEncountersAvailable(),
			learner.listFirstEncounterItemIds(learnerId, range)
		]);
		const catalogBySense = new Map(catalog.map((sense) => [sense.senseId, sense]));
		const queueItems: QueueItemInput[] = [];
		for (const item of items) {
			const receptiveDue = item.receptiveFsrs
				? new Date(item.receptiveFsrs.dueAt).getTime() <= endOfDay
				: false;
			const productiveDue = item.productiveFsrs
				? new Date(item.productiveFsrs.dueAt).getTime() <= endOfDay
				: false;
			const track = queuePracticeTrack(item.masteryState, {
				receptive: receptiveDue,
				productive: productiveDue
			});
			const card =
				track === 'receptive'
					? item.receptiveFsrs
					: track === 'productive'
						? item.productiveFsrs
						: null;
			const retrievability = card
				? await cardRetrievability(
						card as unknown as StoredFsrsCard,
						at,
						planningFsrsOptions
					)
				: 0;
			queueItems.push({
				id: item.id,
				senseId: item.senseId,
				masteryState: item.masteryState,
				receptiveDue,
				productiveDue,
				createdAt: item.createdAt,
				origin: item.origin,
				retrievability
			});
		}
		// H-207: nuevos de hoy = core creados hoy (capturados o ya completados),
		// excluyendo fichas reportadas (no cuentan como nuevos ni ocupan cupo).
		const seededTodayItemIds = items
			.filter(
				(item) =>
					item.origin === 'core' &&
					localDateInTimezone(new Date(item.createdAt), timeZone) === localDay &&
					(item.senseId === null ||
						catalogBySense.get(item.senseId)?.encounterStatus !== 'reported')
			)
			.map((item) => item.id);
		// Tope efectivo de nuevos/día: RN-01 del perfil, acotado por plan-v1 según T (10 si T≥15; 6 si T<15).
		const newItemsPerDay = Math.min(
			profile.newItemsPerDay,
			profile.sessionTargetMinutes >= HIGH_T_THRESHOLD_MINUTES
				? NEW_ITEMS_PER_DAY_HIGH_T
				: NEW_ITEMS_PER_DAY_LOW_T
		);
		return buildDailyQueue({
			localDay,
			targetMinutes: profile.sessionTargetMinutes,
			newItemsPerDay,
			corePacePerDay: profile.corePacePerDay,
			items: queueItems,
			pendingEvaluationItemIds: pending,
			catalog,
			startBand: placement?.phaveBand ?? 1,
			seededTodayItemIds,
			firstEncountersDoneToday: new Set(doneIds).size,
			firstEncountersEnabled: encountersOn
		});
	}

	/** Cola + siembra en `captured` de los nuevos seleccionados (idempotente). */
	async function computeAndSeedQueue(
		learnerId: string,
		at: Date,
		profile: Awaited<ReturnType<PlanningLearnerGateway['getProfile']>>
	): Promise<DailyQueue> {
		const queue = await computeQueue(learnerId, at, profile);
		const newItems: DailyQueue['newItems'] = [];
		for (const item of queue.newItems) {
			if (item.newlySeeded) {
				const seeded = await learner.seedCapturedItem(learnerId, {
					senseId: item.senseId,
					origin: 'core',
					now: at
				});
				newItems.push({ ...item, newlySeeded: false, learnerItemId: seeded.id });
			} else {
				newItems.push({ ...item, newlySeeded: false });
			}
		}
		// H-207: los turnos FirstEncounter de semillas nuevas reciben el id del
		// LearnerItem recién sembrado; el resto ya lo trae. El servicio normaliza
		// `newlySeeded:false` para que la segunda lectura sea idéntica.
		const firstEncounters = queue.firstEncounters.map((turn) => {
			if (!turn.newlySeeded) return { ...turn, newlySeeded: false };
			const seeded = newItems.find(
				(item) => item.senseId === turn.senseId && item.learnerItemId !== null
			);
			return { ...turn, newlySeeded: false, learnerItemId: seeded?.learnerItemId ?? null };
		});
		return { ...queue, newItems, firstEncounters };
	}

	async function movedUpToday(
		learnerId: string,
		localDay: string,
		timeZone: string
	): Promise<PracticeMovedUpView[]> {
		const [logs, items, catalog] = await Promise.all([
			learner.listReviewLogs(learnerId, localDayRange(localDay, timeZone)),
			learner.listLearnerItems(learnerId),
			loadPhaveCatalog()
		]);
		const itemById = new Map(items.map((item) => [item.id, item]));
		const senseById = new Map(catalog.map((sense) => [sense.senseId, sense]));
		const seen = new Set<string>();
		const moved: PracticeMovedUpView[] = [];
		for (const log of logs) {
			if (log.stateBefore === log.stateAfter) continue;
			if (seen.has(log.learnerItemId)) continue;
			seen.add(log.learnerItemId);
			const senseId = itemById.get(log.learnerItemId)?.senseId ?? null;
			const sense = senseId ? senseById.get(senseId) : undefined;
			moved.push({
				itemId: log.learnerItemId,
				label: sense?.displayVerb ?? sense?.verb ?? 'Chunk',
				from: log.stateBefore,
				to: log.stateAfter
			});
		}
		return moved;
	}

	async function ensurePracticeSession(
		learnerId: string,
		localDay: string,
		at: Date
	): Promise<PracticeSessionRecord> {
		const existing = await repository.findPracticeSession(learnerId, localDay);
		if (existing) return existing;
		return repository.createPracticeSessionIfAbsent({
			id: ids.next(),
			learnerId,
			localDay,
			startedAt: at.toISOString(),
			createdAt: at.toISOString()
		});
	}

	return {
		async ensureProvisionalPlan(learnerId) {
			const window = await ensureWindow(learnerId);
			return window ? toView(window.week0) : null;
		},

		async listChangedSnapshotsSince(learnerId, options) {
			const limit = Math.min(500, Math.max(1, Math.floor(options.limit)));
			const cursor = Math.max(0, Math.floor(options.cursor));
			const rows = await repository.listSnapshotsSince(learnerId, cursor, limit + 1);
			return {
				plans: rows.slice(0, limit).map((record) => ({
					...toView(record),
					serverSeq: record.serverSeq ?? 0
				})),
				hasMore: rows.length > limit
			};
		},

		async getEstimatesForSync(learnerId) {
			return assessment.getEstimates(learnerId);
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

		async getTodayView(actor, options) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			if (!window) return null;
			const { week0 } = window;
			const [profile, completions] = await Promise.all([
				learner.getProfile(actor.userId),
				repository.listCompletions(actor.userId, week0.id)
			]);
			const bySlot = new Map(completions.map((completion) => [completion.slotKey, completion]));
			const now = options?.now ?? clock.now();
			const localDay = localDateInTimezone(now, profile.timezone);
			const [queue, sessionRow] = await Promise.all([
				computeQueue(actor.userId, now, profile),
				repository.findPracticeSession(actor.userId, localDay)
			]);
			const targetMinutes = profile.sessionTargetMinutes;
			const capMinutes = capMinutesFor(targetMinutes);
			const capSeconds = capSecondsFor(targetMinutes);
			const state: TodaySessionState = sessionRow?.closedAt
				? 'done'
				: sessionRow
					? 'in_progress'
					: 'ready';
			const elapsedSeconds = sessionRow
				? Math.max(
						0,
						Math.floor((now.getTime() - new Date(sessionRow.startedAt).getTime()) / 1000)
					)
				: 0;
			const active = state === 'in_progress';
			// H-207: captured pendientes reales que se servirían hoy (Today no siembra).
			const firstEncounterCount = queue.firstEncounters.filter(
				(turn) => !turn.newlySeeded
			).length;
			const session: TodaySessionView = {
				state,
				targetMinutes,
				capMinutes,
				estimatedMinutes: targetMinutes,
				reviewCount: queue.review.length,
				firstEncounterCount,
				blockLabel: 'Guided tasks',
				startedAt: sessionRow?.startedAt ?? null,
				elapsedSeconds,
				offerEnd:
					active &&
					elapsedSeconds >= targetMinutes * 60 &&
					queue.review.length + firstEncounterCount > 0,
				capReached: active && elapsedSeconds >= capSeconds
			};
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
				localDate: localDay,
				weekStart: week0.weekStart,
				tasks,
				goal: { target: week0.inputs.goal },
				blocksPending: ['block2', 'block3'],
				session
			};
		},

		async getDailyQueue(learnerId, options) {
			if (typeof learnerId !== 'string' || !PLANNING_UUID_PATTERN.test(learnerId)) {
				throw new PlanningRuleError('invalid_learner_id');
			}
			const at = options?.now ?? clock.now();
			const profile = await learner.getProfile(learnerId);
			const queue = await computeAndSeedQueue(learnerId, at, profile);
			return { ...queue, learnerId };
		},

		async getPracticeState(actor, options) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			if (!window) return null;
			const now = options?.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			const session = await ensurePracticeSession(actor.userId, localDay, now);
			const targetMinutes = profile.sessionTargetMinutes;
			const capMinutes = capMinutesFor(targetMinutes);
			const capSeconds = capSecondsFor(targetMinutes);
			const elapsedSeconds = Math.max(
				0,
				Math.floor((now.getTime() - new Date(session.startedAt).getTime()) / 1000)
			);
			const capReached = elapsedSeconds >= capSeconds;
			const range = localDayRange(localDay, profile.timezone);
			const [queue, logs, doneIds, catalog] = await Promise.all([
				computeAndSeedQueue(actor.userId, now, profile),
				learner.listReviewLogs(actor.userId, range),
				learner.listFirstEncounterItemIds(actor.userId, range),
				loadPhaveCatalog()
			]);
			const reviewRemaining = queue.review.length;
			// H-207: los FirstEncounter se sirven después de todos los repasos y
			// antes del cierre. Se omiten fichas ausentes/reportadas (no deberían
			// llegar por la cola).
			let firstEncounterView: FirstEncounterView | null = null;
			let firstEncounterRemaining = 0;
			if (reviewRemaining === 0) {
				for (const turn of queue.firstEncounters) {
					if (!turn.learnerItemId) continue;
					const view = await buildFirstEncounterView(turn.senseId, turn.learnerItemId, catalog);
					if (!view) continue;
					if (!firstEncounterView) firstEncounterView = view;
					firstEncounterRemaining += 1;
				}
			}
			const pendingFirstEncounters =
				reviewRemaining > 0
					? queue.firstEncounters.filter((turn) => turn.learnerItemId !== null).length
					: firstEncounterRemaining;
			const remaining = reviewRemaining + pendingFirstEncounters;
			// H-207: attemptsToday cuenta también los primeros encuentros completados hoy.
			const attemptsToday = logs.length + new Set(doneIds).size;
			const total = Math.max(1, attemptsToday + remaining);
			const sessionClosed = session.closedAt !== null;
			const noTurns = reviewRemaining === 0 && firstEncounterView === null;
			const isClose =
				sessionClosed || session.reviewFinishedAt !== null || capReached || noTurns;
			const cap: PracticeCapView = {
				targetMinutes,
				capMinutes,
				offerFinish: !isClose && elapsedSeconds >= targetMinutes * 60,
				capReached
			};
			if (isClose) {
				const movedUp = await movedUpToday(actor.userId, localDay, profile.timezone);
				const endMs = session.closedAt ? new Date(session.closedAt).getTime() : now.getTime();
				const minutes = Math.max(
					1,
					Math.round((endMs - new Date(session.startedAt).getTime()) / 60000)
				);
				return {
					phase: 'close',
					sessionClosed,
					progress: { current: attemptsToday, total },
					minutesLeft: 0,
					cap: { ...cap, offerFinish: false },
					turn: null,
					firstEncounter: null,
					close: {
						minutes,
						movedUp,
						chunkChoices: movedUp.map((item) => ({ id: item.itemId, label: item.label })),
						chosenChunkId: session.oneChunkItemId,
						tomorrow: null,
						capReached,
						pendingEvaluation: 0
					}
				};
			}
			if (reviewRemaining === 0 && firstEncounterView) {
				return {
					phase: 'first_encounter',
					sessionClosed: false,
					progress: { current: Math.min(total, attemptsToday + 1), total },
					minutesLeft: Math.max(0, Math.ceil((capSeconds - elapsedSeconds) / 60)),
					cap,
					turn: null,
					firstEncounter: firstEncounterView,
					close: null
				};
			}
			const turn = queue.review[0];
			if (!turn) {
				// Defensivo: si la cola cambió entre lecturas, se entra en cierre.
				return {
					phase: 'close',
					sessionClosed,
					progress: { current: attemptsToday, total },
					minutesLeft: 0,
					cap: { ...cap, offerFinish: false },
					turn: null,
					firstEncounter: null,
					close: {
						minutes: 1,
						movedUp: [],
						chunkChoices: [],
						chosenChunkId: session.oneChunkItemId,
						tomorrow: null,
						capReached,
						pendingEvaluation: 0
					}
				};
			}
			return {
				phase: 'activity',
				sessionClosed: false,
				progress: { current: Math.min(total, attemptsToday + 1), total },
				minutesLeft: Math.max(0, Math.ceil((capSeconds - elapsedSeconds) / 60)),
				cap,
				turn: {
					learnerItemId: turn.learnerItemId,
					senseId: turn.senseId,
					masteryState: turn.masteryState,
					track: turn.track,
					family: turn.family,
					alsoReviewReceptive: turn.alsoReviewReceptive
				},
				firstEncounter: null,
				close: null
			};
		},

		async getOfflineSessionPlan(actor, options) {
			ensureAllowed(actor, 'learner.data.read');
			const window = await ensureWindow(actor.userId);
			if (!window) return null;
			const now = options?.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			// H-205 PR3: READ-ONLY. No crea la sesión ni siembra `captured` (Today no
			// inicia sesión ni mueve RN-03; H-204/H-207 intactos): usa la sesión
			// existente (si la hay) y la previsualización read-only de la cola
			// (`computeQueue`; captured solo existentes). `session.completed` crea/
			// cierra la sesión cuando el cliente termina.
			const existingSession = await repository.findPracticeSession(actor.userId, localDay);
			const targetMinutes = profile.sessionTargetMinutes;
			const capMinutes = capMinutesFor(targetMinutes);
			const capSeconds = capSecondsFor(targetMinutes);
			const elapsedSeconds = existingSession
				? Math.max(
						0,
						Math.floor((now.getTime() - new Date(existingSession.startedAt).getTime()) / 1000)
					)
				: 0;
			const capReached = existingSession !== null && elapsedSeconds >= capSeconds;
			const closed = existingSession?.closedAt != null;
			const closing = existingSession?.reviewFinishedAt != null;
			const state: 'in_progress' | 'closing' | 'done' = closed
				? 'done'
				: closing
					? 'closing'
					: 'in_progress';
			const [queue, catalog, placement] = await Promise.all([
				computeQueue(actor.userId, now, profile),
				loadPhaveCatalog(),
				assessment.getPlacementInfo(actor.userId).catch(() => null)
			]);
			const reviewTurns: OfflineReviewTurnRef[] = [];
			const encounters: FirstEncounterView[] = [];
			if (!closed && !closing) {
				for (const turn of queue.review) {
					reviewTurns.push({
						learnerItemId: turn.learnerItemId,
						label: turn.displayVerb ?? turn.lemma ?? '',
						masteryState: turn.masteryState,
						track: turn.track,
						family: turn.family,
						alsoReviewReceptive: turn.alsoReviewReceptive
					});
				}
				for (const turn of queue.firstEncounters) {
					if (!turn.learnerItemId) continue;
					const view = await buildFirstEncounterView(turn.senseId, turn.learnerItemId, catalog);
					if (view) encounters.push(view);
				}
			}
			return {
				localDay,
				profile: {
					timezone: profile.timezone,
					sessionTargetMinutes: profile.sessionTargetMinutes,
					sessionsPerWeek: profile.sessionsPerWeek,
					sessionDays: [...profile.sessionDays],
					newItemsPerDay: profile.newItemsPerDay,
					corePacePerDay: profile.corePacePerDay,
					phaveBand: placement?.phaveBand ?? null
				},
				session: {
					state,
					targetMinutes,
					capMinutes,
					startedAt: existingSession?.startedAt ?? null,
					offerFinish:
						existingSession !== null &&
						!closed &&
						!closing &&
						elapsedSeconds >= targetMinutes * 60,
					capReached,
					sessionClosed: closed
				},
				reviewTurns,
				encounters,
				// H-205 PR3: el bundle cubre la sesión; las tareas guiadas H-108 de
				// Today siguen siendo online (R1). Se deja el campo por estabilidad.
				today: null
			};
		},

		async completeOfflineSession(learnerId, input) {
			const learnerIdSafe = typeof learnerId === 'string' ? learnerId.trim() : '';
			if (!PLANNING_UUID_PATTERN.test(learnerIdSafe)) {
				return { status: 'rejected' as const, reason: 'invalid_session' as const };
			}
			const started = input.startedAt instanceof Date ? input.startedAt : new Date(String(input.startedAt));
			const ended = input.endedAt instanceof Date ? input.endedAt : new Date(String(input.endedAt));
			if (
				Number.isNaN(started.getTime()) ||
				Number.isNaN(ended.getTime()) ||
				ended.getTime() < started.getTime()
			) {
				return { status: 'rejected' as const, reason: 'invalid_session' as const };
			}
			const chunk = typeof input.chunkForTomorrow === 'string' ? input.chunkForTomorrow.trim() : '';
			if (chunk.length > 0) {
				if (!PLANNING_UUID_PATTERN.test(chunk)) {
					return { status: 'rejected' as const, reason: 'invalid_chunk' as const };
				}
				const items = await learner.listLearnerItems(learnerIdSafe);
				if (!items.some((item) => item.id === chunk)) {
					return { status: 'rejected' as const, reason: 'invalid_chunk' as const };
				}
			}
			const profile = await learner.getProfile(learnerIdSafe);
			const localDay = localDateInTimezone(started, profile.timezone);
			const receivedAt = input.receivedAt ?? clock.now();
			let session = await repository.findPracticeSession(learnerIdSafe, localDay);
			if (!session) {
				const candidateId =
					typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
				const sessionId = PLANNING_UUID_PATTERN.test(candidateId) ? candidateId : ids.next();
				session = await repository.createPracticeSessionIfAbsent({
					id: sessionId,
					learnerId: learnerIdSafe,
					localDay,
					startedAt: started.toISOString(),
					createdAt: receivedAt.toISOString()
				});
			}
			const maxIso = (current: string | null, next: string): string =>
				current !== null && current > next ? current : next;
			await repository.updatePracticeSession(learnerIdSafe, localDay, {
				lastActiveAt: maxIso(session.lastActiveAt, ended.toISOString()),
				closedAt: maxIso(session.closedAt, ended.toISOString()),
				reviewFinishedAt: maxIso(session.reviewFinishedAt, ended.toISOString()),
				oneChunkItemId: session.oneChunkItemId ?? (chunk.length > 0 ? chunk : null)
			});
			return { status: 'accepted' as const };
		},

		async finishPractice(actor, options) {
			ensureAllowed(actor, 'learner.data.write');
			const window = await ensureWindow(actor.userId);
			if (!window) throw new PlanningRuleError('plan_not_ready');
			const now = options?.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			const session = await ensurePracticeSession(actor.userId, localDay, now);
			if (session.closedAt) return;
			await repository.updatePracticeSession(actor.userId, localDay, {
				reviewFinishedAt: session.reviewFinishedAt ?? now.toISOString(),
				lastActiveAt: now.toISOString()
			});
		},

		async closePractice(actor, input, options) {
			ensureAllowed(actor, 'learner.data.write');
			const window = await ensureWindow(actor.userId);
			if (!window) throw new PlanningRuleError('plan_not_ready');
			const now = options?.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			const session = await ensurePracticeSession(actor.userId, localDay, now);
			const movedUp = await movedUpToday(actor.userId, localDay, profile.timezone);
			const chunkChoices = movedUp.map((item) => ({ id: item.itemId, label: item.label }));
			const claimed = typeof input?.chunkId === 'string' ? input.chunkId.trim() : '';
			const existing = session.oneChunkItemId;
			let chosen: string | null = null;
			if (chunkChoices.length > 0) {
				if (claimed.length > 0 && chunkChoices.some((choice) => choice.id === claimed)) {
					chosen = claimed;
				} else if (
					claimed.length === 0 &&
					existing !== null &&
					chunkChoices.some((choice) => choice.id === existing)
				) {
					chosen = existing;
				} else if (claimed.length === 0) {
					throw new PlanningRuleError('chunk_required');
				} else {
					throw new PlanningRuleError('invalid_chunk');
				}
			} else if (claimed.length > 0) {
				throw new PlanningRuleError('invalid_chunk');
			}
			await repository.updatePracticeSession(actor.userId, localDay, {
				closedAt: session.closedAt ?? now.toISOString(),
				oneChunkItemId: chosen,
				reviewFinishedAt: session.reviewFinishedAt ?? now.toISOString(),
				lastActiveAt: now.toISOString()
			});
			return { chunkChoices, chosenChunkId: chosen };
		},

		/**
		 * H-207 (CU-31; primer-encuentro.md §5.2/§5.4): `Report a problem` de una
		 * ficha C-08. Marca `reported` vía content (idempotente; no la borra) y,
		 * solo en el primer reporte, audita `content.encounter_reported` sin PII
		 * (actor = aprendiz, sujeto = ficha; detalles solo con ids internos).
		 * No crea Attempt ni cambia el `LearnerItem` (sigue `captured` pero la
		 * cola/sesión ya no lo sirven ni lo vuelven a sembrar).
		 */
		async reportFirstEncounter(actor, input) {
			ensureAllowed(actor, 'learner.data.write');
			const learnerItemId =
				typeof input?.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
			const explicitSenseId =
				typeof input?.senseId === 'string' ? input.senseId.trim() : '';
			let senseId: string | null = explicitSenseId.length > 0 ? explicitSenseId : null;
			if (senseId === null && learnerItemId.length > 0 && PLANNING_UUID_PATTERN.test(learnerItemId)) {
				const items = await learner.listLearnerItems(actor.userId);
				const item = items.find((candidate) => candidate.id === learnerItemId);
				if (item?.senseId) senseId = item.senseId;
			}
			if (senseId === null || !phaveGateway) {
				return { reported: false, changed: false, senseId, cardId: null };
			}
			const catalog = await loadPhaveCatalog();
			const entry = catalog.find((sense) => sense.senseId === senseId);
			const wasReported = entry?.encounterStatus === 'reported';
			const result = await phaveGateway.reportEncounter(senseId, { actorId: actor.userId });
			if (result.status !== 'reported') {
				return { reported: false, changed: false, senseId, cardId: entry?.cardId ?? null };
			}
			let cardId = entry?.cardId ?? null;
			if (!cardId) {
				const card = await phaveGateway.getEncounterCard(senseId);
				cardId = card?.cardId ?? null;
			}
			if (!wasReported && auditGateway) {
				await auditGateway.recordEncounterReported({
					actorId: actor.userId,
					learnerId: actor.userId,
					senseId,
					cardId
				});
			}
			return { reported: true, changed: !wasReported, senseId, cardId };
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
