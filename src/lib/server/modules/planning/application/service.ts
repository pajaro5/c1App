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
	WRITING_GENRES,
	buildPlanWindow,
	daysBetween,
	isoDateAddDays,
	planTaskFromDraft,
	readPlanTaskParams,
	validatePlanAdjustment,
	weekStartOf,
	type GuardApplication,
	type PlanAdjustmentInput,
	type PlanInputsSnapshot,
	type PlanSlot,
	type PlanTaskDraft,
	type PlanValidationError,
	type Skill,
	type SkillEstimate,
	type WritingGenre
} from '../domain/plan';
import { localDateInTimezone, localDayEndUtc } from '../domain/dates';
import {
	buildDailyQueue,
	queuePracticeTrack,
	QUEUE_NEW_TURN_SECONDS,
	type DailyQueue,
	type QueueC07NewItem,
	type QueueCatalogSense,
	type QueueItemInput,
	type QueueNewItemEntry
} from '../domain/queue';
import { cardRetrievability, type StoredFsrsCard } from '../../../../shared/fsrs/scheduling';
import type {
	PlanAdjustmentRecord,
	PlanAdjustmentWrite,
	PlanSnapshotRecord,
	PlanningAssessmentGateway,
	PlanningAuditGateway,
	PlanningCaptureCard,
	PlanningCaptureCardsGateway,
	PlanningC07Catalog,
	PlanningC07Frame,
	PlanningC07Structure,
	PlanningClock,
	PlanningContentGateway,
	PlanningDetectedFrame,
	PlanningEncounterCard,
	PlanningEstimateRecord,
	PlanningFinishFrameInput,
	PlanningFramesGateway,
	PlanningIdGenerator,
	PlanningLearnerDeletion,
	PlanningLearnerGateway,
	PlanningLearnerItem,
	PlanningMasteryState,
	PlanningPhaveGateway,
	PlanningRepository,
	PlanningSpotItFrame,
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
	/** H-321: id de la tarea guiada de contenido (p. ej. `listen-01`); Today lo usa para enlazar la práctica. */
	guidedTaskId: string | null;
	done: boolean;
	reflection: string | null;
	/** H-701: tarea del tutor que ocupa este slot (con su motivo y entrega). */
	task?: {
		id: string;
		examPart: number;
		subskills: string[];
		dueDate: string;
		reason: string;
	} | null;
}

/** H-701: ajuste vigente visible para el estudiante en Today (RN-30). */
export interface TodayAdjustmentView {
	id: string;
	kind: string;
	skill: Skill | null;
	reason: string;
	validFrom: string;
	validTo: string | null;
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
	/** H-701: ajustes del tutor vigentes esta semana, con motivo y vigencia. */
	adjustments: TodayAdjustmentView[];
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
	/** H-305: `frame`/`structure` en turno nuevo C-07 (ausente en PHaVE). */
	itemType?: 'frame' | 'structure';
	/** H-305: estructura C-07 (turno nuevo de marco/estructura; null en PHaVE). */
	structureId?: string | null;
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

/** H-311 · ítem nuevo del día para la ronda rápida del cierre (pista + hueco). */
export interface PracticeQuickRoundItemView {
	learnerItemId: string;
	senseId: string;
	form: string;
	/** Pista: definición corta en inglés. */
	hint: string;
	/** Frase con `[[gap]]`. */
	sentence: string;
	gap: 'full' | 'verb_only';
	/** Lemas aceptados (comparación en cliente, como H-207); nunca se pintan antes. */
	acceptedLemmas: string[];
}

/** H-312 · ítem practicado hoy para las etiquetas del cierre. */
export interface PracticePractisedView {
	itemId: string;
	/** Forma visible (PHaVE/ficha; `Chunk` si no hay etiqueta). */
	label: string;
	/** Nivel de dominio tras la práctica (último `stateAfter` o estado actual). */
	state: PlanningMasteryState;
}

export interface PracticeCloseView {
	minutes: number;
	movedUp: PracticeMovedUpView[];
	/** H-312: todos los ítems practicados hoy (repaso + fichas nuevas), con su nivel. */
	practised: PracticePractisedView[];
	chunkChoices: Array<{ id: string; label: string }>;
	chosenChunkId: string | null;
	tomorrow: null;
	capReached: boolean;
	pendingEvaluation: number;
	/** H-311: ronda rápida de los ítems nuevos del día (vacía si no hay o ya se hizo). */
	quickRound: PracticeQuickRoundItemView[];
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
	/** H-304: `phave` (C-08) o `capture` (ficha generada/mínima). */
	origin: 'phave' | 'capture';
	captureId: string | null;
	/** H-304: frase privada del libro (solo dueño; null en PHaVE). */
	bookSentence: string | null;
	/** H-304: `author`/`ai` de la ficha C-08, `ai` (compartida) o `minimal`. */
	cardSource: 'author' | 'ai' | 'minimal';
	cardStatus: 'unreviewed' | 'validated' | null;
	generationState: 'ready' | 'minimal';
	minimalReason: 'no_consent' | 'reported' | 'llm_unavailable' | 'not_ready' | null;
	/** true solo tras completar un FE que quedó pending RN-01 (la vista normal es false). */
	pendingTomorrow: boolean;
	pendingFor: string | null;
	cardId: string | null;
	form: string;
	/** H-310: número de acepción PHaVE (1–M) y total M del verbo; null en captura. */
	sense: number | null;
	senseCount: number | null;
	/**
	 * H-310/H-319: otra acepción reconocida del mismo verbo, para «New meaning of
	 * a verb you know» y la comparación. `example` es el ejemplo de la ficha C-08
	 * del sentido antiguo (cadena vacía si no hay / está reportada).
	 */
	previousSense: { sense: number; definition: string; example: string } | null;
	/**
	 * H-319: pauta del significado nuevo para la tarjeta «New today» (p. ej.
	 * `go on to do`). Sale de un `pattern` explícito de la ficha C-08 si existiera
	 * o, si no, de la notación `(+ to) … to do` de su definición; null si no hay.
	 * Opcional en el tipo para no romper fixtures antiguas de la vista.
	 */
	pattern?: string | null;
	ipa: string | null;
	definition: string;
	definitionList: string | null;
	usagePct: number | null;
	exampleContext: string | null;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	learnability: 'directional' | 'aspectual' | 'idiomatic' | 'none' | null;
	/** R1: [] (la línea "You already know" de aspectual queda como deuda). */
	otherSenses: string[];
	image: FirstEncounterImageView | null;
	audioKey: string | null;
	/** R1: sin audio → null; la UI solo pinta botón si hay URL. */
	audioUrl: string | null;
	/** H-304: en mínima no hay `source`/`status` (null). */
	status: 'unreviewed' | 'validated' | null;
	source: 'author' | 'ai' | null;
	examLabels: string[];
	nowYou: { sentence: string; gap: 'full' | 'verb_only'; acceptedLemmas: string[] };
}

/** H-304: resultado de completar un FirstEncounter (cuando viene de la ruta). */
export interface CompleteFirstEncounterResult {
	pendingTomorrow: boolean;
	pendingFor: string | null;
	duplicate: boolean;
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

/** H-311: resultado de responder un ítem de la ronda rápida. */
export interface QuickRoundResult {
	correct: boolean;
	expected: string;
	duplicate: boolean;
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

export interface PlanAdjustmentValidationView {
	ok: boolean;
	automaticWeight: number;
	targetWeightPercent: number;
	deltaPoints: number;
	suggestedWeightPercent: number | null;
	suggestedDeltaPoints: number;
	suggestedOk: boolean;
	message: string | null;
	/** H-701: kind validado, guarda que bloquea (si alguna) y slot elegido para `task`. */
	kind?: string;
	guard?: string | null;
	slotKey?: string | null;
}

/** H-701 · tarea del tutor (consola-tutor.md §4): campos mínimos de la consola. */
export interface TaskAssignmentInput {
	title?: string;
	instructions?: string;
	examPart?: number | null;
	subskills?: string[];
	minutes?: number;
	dueDate?: string;
	genre?: string;
	taskId?: string;
	reflectionPrompt?: string;
	examTarget?: { part?: number; subskills?: string[] };
}

/** H-701: la validación acepta weight (H-611) y el resto de tipos de plan.md §5. */
export interface PlanAdjustmentValidationInput {
	kind: string;
	skill?: Skill | null;
	weightPercent?: number | null;
	deltaPoints?: number;
	focus?: string;
	examPart?: number | null;
	subskills?: string[];
	minutes?: number;
	dueDate?: string;
	title?: string;
	instructions?: string;
	genre?: string;
	slotKey?: string;
	validFrom?: string;
	validTo?: string | null;
	task?: TaskAssignmentInput;
}

export interface ApplyPlanAdjustmentInput {
	kind: string;
	skill?: Skill | null;
	weightPercent?: number;
	deltaPoints?: number;
	/** H-701 task: forma anidada (`task`) o plana (examPart/subskills/minutes/dueDate/title…). */
	task?: TaskAssignmentInput;
	examPart?: number | null;
	subskills?: string[];
	minutes?: number;
	dueDate?: string;
	title?: string;
	instructions?: string;
	genre?: string;
	slotKey?: string;
	focus?: string;
	reason: string;
	validFrom?: string;
	validTo?: string | null;
}

export interface ExpirePlanAdjustmentsView {
	expired: PlanAdjustmentRecord[];
	snapshots: PlanSnapshotRecord[];
}

export interface PlanWeightProposalView {
	ok: boolean;
	targetWeightPercent: number | null;
	automaticWeight: number;
	/** Incremento real que se aplicará (puede ser menor que el pedido si la guarda lo recorta). */
	deltaPoints: number;
	requestedDeltaPoints: number;
	clamped: boolean;
	suggestedWeightPercent: number | null;
	message: string | null;
}

export interface AppliedPlanAdjustmentView {
	adjustment: PlanAdjustmentRecord;
	/** Snapshots nuevos (versión incrementada) de las semanas recalculadas. */
	snapshots: PlanSnapshotRecord[];
}

export interface PlanningService {
	getPlacementResultView(actor: Actor): Promise<PlacementResultView | null>;
	getTodayView(actor: Actor, options?: { now?: Date }): Promise<TodayView | null>;
	completeGuidedTask(actor: Actor, input: CompleteGuidedTaskInput): Promise<CompleteGuidedTaskResult>;
	getCurrentPlan(actor: Actor): Promise<PlanSnapshotView | null>;
	ensureProvisionalPlan(learnerId: string): Promise<PlanSnapshotView | null>;
	/** H-405: recalcula el plan (versiones nuevas) tras la reevaluación. */
	recalculatePlanAfterReassessment(learnerId: string): Promise<PlanSnapshotView | null>;
	getPlanStatusForApp(learnerId: string): Promise<PlanStatusForApp>;
	/** H-205 pull: snapshots de plan con `server_seq > cursor` (orden asc) + `hasMore`. */
	listChangedSnapshotsSince(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncPlansDelta>;
	/** H-205 pull: estimaciones actuales por destreza (o null) para sync, sin actor. */
	getEstimatesForSync(learnerId: string): Promise<Record<Skill, PlanningEstimateRecord> | null>;
	/** H-611/H-701: valida weight (H-611) y el resto de tipos con las guardas del plan. */
	validatePlanAdjustment(
		learnerId: string,
		input: PlanAdjustmentValidationInput
	): Promise<PlanAdjustmentValidationView>;
	/**
	 * H-611/H-701: propone el peso máximo permitido para `+deltaPoints` (por
	 * defecto +10, consola §5). Si no cabe, devuelve el máximo de la guarda.
	 */
	proposeWeightAdjustment(
		learnerId: string,
		skill: Skill,
		deltaPoints?: number
	): Promise<PlanWeightProposalView>;
	/** H-611/H-701: aplica un ajuste del tutor IA (weight/focus/task/pause) y recalcula el plan. */
	applyPlanAdjustment(
		learnerId: string,
		input: ApplyPlanAdjustmentInput
	): Promise<AppliedPlanAdjustmentView>;
	/** H-611/H-701: ajustes del aprendiz (activos, vencidos, reemplazados, revocados). */
	listPlanAdjustments(learnerId: string): Promise<PlanAdjustmentRecord[]>;
	/** H-701: ajustes activos que solapan la semana de `onDate` (por defecto, hoy local). */
	getActivePlanAdjustments(learnerId: string, onDate?: string): Promise<PlanAdjustmentRecord[]>;
	/** H-701/RN-32: marca vencidos y recalcula las semanas afectadas. */
	expirePlanAdjustments(learnerId: string, today?: string): Promise<ExpirePlanAdjustmentsView>;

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
	/** H-305: capítulos terminados del aprendiz (ids; para `/app` Reading now). */
	listFinishedChapterIds(learnerId: string): Promise<string[]>;
	/** H-305: fin de capítulo + snapshot Spot it para el Reader (vacío si no terminó). */
	getReaderChapterFrames(
		learnerId: string,
		chapterId: string
	): Promise<{ chapterFinished: boolean; spotIt: PlanningSpotItFrame[] }>;
	/**
	 * H-305: `finish` de capítulo (dueño; detecta marcos en el pasaje, noticia
	 * elegibles desbloqueados/sin sembrar, snapshot idempotente). Lanza
	 * `chapter_not_found`/`c07_unavailable`; `noticed`, nunca `produced_*`.
	 */
	completeChapter(
		learnerId: string,
		chapterId: string,
		options?: { now?: Date }
	): Promise<{
		chapterFinished: true;
		alreadyFinished: boolean;
		spotIt: PlanningSpotItFrame[];
		noticedItemIds: string[];
	}>;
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
	 * H-311: `?/quick-round` → guarda un Attempt de recuerdo del ítem nuevo del
	 * día SIN ReviewLog ni cambio de FSRS; devuelve si acertó y la respuesta.
	 */
	submitQuickRound(
		actor: Actor,
		input: { attemptId: string; learnerItemId: string; answer: string },
		options?: { now?: Date }
	): Promise<QuickRoundResult>;
	/**
	 * H-207: `?/report` → marca la ficha C-08 `reported` (content, idempotente)
	 * y audita `content.encounter_reported` sin PII en el primer reporte. No
	 * crea intentos; la ficha reportada deja de servirse y de sembrarse.
	 */
	reportFirstEncounter(
		actor: Actor,
		input: ReportFirstEncounterInput
	): Promise<ReportFirstEncounterResult>;
	/**
	 * H-304: completa un FirstEncounter (PHaVE o captura). Si el cupo RN-01
	 * efectivo (10/6) está lleno, el ítem queda pending para mañana sin perder
	 * la completion (`pendingTomorrow:true`, `pendingFor`).
	 */
	completeFirstEncounter(
		actor: Actor,
		input: {
			attemptId: string;
			learnerItemId: string;
			nowYou: string;
			nowYouAttempts: 1 | 2 | 3;
			copied: boolean;
			personalSentence?: string | null;
			latencyMs?: number | null;
			now?: Date;
		}
	): Promise<CompleteFirstEncounterResult>;
}

export interface PlanningServiceDeps {
	repository: PlanningRepository;
	content: PlanningContentGateway;
	assessment: PlanningAssessmentGateway;
	learner: PlanningLearnerGateway;
	/** H-202/H-204: catálogo PHaVE de content (`getContent().phave.list()`). */
	phave?: PlanningPhaveGateway;
	/** H-305: catálogo C-07 y detección de marcos en el pasaje (content). */
	frames?: PlanningFramesGateway;
	/** H-304: ficha de captura (generada/mínima) y report (app root de content-dev). */
	captureCards?: PlanningCaptureCardsGateway;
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

function adjustmentView(
	ok: boolean,
	message: string | null,
	kind: string,
	guard: string | null = null
): PlanAdjustmentValidationView {
	return {
		ok,
		automaticWeight: 0,
		targetWeightPercent: 0,
		deltaPoints: 0,
		suggestedWeightPercent: null,
		suggestedDeltaPoints: 0,
		suggestedOk: false,
		message,
		kind,
		guard,
		slotKey: null
	};
}

export function createPlanningService(deps: PlanningServiceDeps): PlanningService {
	const { repository, content, assessment, learner, clock, ids } = deps;
	const goal = deps.goal ?? GOAL_DEFAULT;
	const phaveGateway = deps.phave;
	const framesGateway = deps.frames;
	const captureCardsGateway = deps.captureCards;
	const auditGateway = deps.audit;
	const planningFsrsOptions = { enableFuzz: false };

	interface WindowSnapshots {
		week0: PlanSnapshotRecord;
		week1: PlanSnapshotRecord;
	}

	/** H-701: la capa de dominio necesita id/motivo para materializar `task`. */
	function toPlanAdjustmentInputs(adjustments: readonly PlanAdjustmentRecord[]): PlanAdjustmentInput[] {
		return adjustments.map((adjustment) => ({
			kind: adjustment.kind,
			skill: adjustment.skill,
			params: adjustment.params,
			id: adjustment.id,
			reason: adjustment.reason
		}));
	}

	/**
	 * Asegura los snapshots de la semana actual y la siguiente. Devuelve null si
	 * el bloque 1 no está completo; lanza PlanningRuleError si falta algo que
	 * debería existir con el bloque 1 completo.
	 */
	async function ensureWindow(
		learnerId: string,
		forceRecalculate = false
	): Promise<WindowSnapshots | null> {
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

		if (forceRecalculate || weekStarts.some((start) => !latest.has(start))) {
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
					adjustments: toPlanAdjustmentInputs(adjustments),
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
			// H-405: recálculo tras la reevaluación. La semana en curso conserva
			// los slots ya hechos (o pasados) y solo cambia los días que faltan;
			// nunca reemplaza un slot hecho (plan.md §7). Las completions se
			// copian al snapshot nuevo para que Today las siga mostrando.
			const oldWeek0 = latest.get(weekStart) ?? null;
			const oldCompletions =
				forceRecalculate && oldWeek0
					? await repository.listCompletions(learnerId, oldWeek0.id)
					: [];
			const completedKeys = new Set(oldCompletions.map((completion) => completion.slotKey));
			for (const built of window.weeks) {
				const previous = latest.get(built.weekStart) ?? null;
				if (!forceRecalculate && previous) continue;
				const newVersion = forceRecalculate ? (previous?.version ?? 0) + 1 : built.version;
				let slots = built.slots;
				const keptOldKeys = new Set<string>();
				if (forceRecalculate && built.weekStart === weekStart && oldWeek0) {
					const kept = oldWeek0.slots.filter(
						(slot) => (slot.date ?? '') <= localDate || completedKeys.has(slot.slotKey)
					);
					for (const slot of kept) keptOldKeys.add(slot.slotKey);
					const future = built.slots.filter(
						(slot) => (slot.date ?? '') > localDate && !keptOldKeys.has(slot.slotKey)
					);
					slots = [...kept, ...future];
				}
				const record: PlanSnapshotRecord = {
					id: ids.next(),
					learnerId,
					weekStart: built.weekStart,
					version: newVersion,
					status: built.status,
					algorithmVersion: built.algorithmVersion,
					inputs: built.inputs,
					allocation: built.allocation,
					slots,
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
					if (forceRecalculate && built.weekStart === weekStart && oldWeek0) {
						for (const completion of oldCompletions) {
							if (!keptOldKeys.has(completion.slotKey)) continue;
							await repository.upsertCompletion({
								id: ids.next(),
								learnerId,
								planSnapshotId: record.id,
								slotKey: completion.slotKey,
								skill: completion.skill,
								kind: completion.kind,
								reflection: completion.reflection,
								completedAt: completion.completedAt
							});
						}
					}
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

	/**
	 * H-611 · recalcula el plan de las semanas indicadas tras aplicar un ajuste
	 * de capa 2: crea una versión nueva por semana (nunca sobrescribe la
	 * anterior) con los ajustes activos de esa semana. No emite
	 * `PlanAdjustmentApplied` porque el repo no tiene outbox/eventos (ver
	 * docs/backlog-mvp.md H-611); los snapshots nuevos son el efecto observable.
	 */
	async function recalculateAdjustedWeeks(
		learnerId: string,
		weekStarts: string[]
	): Promise<PlanSnapshotRecord[]> {
		const estimates = await assessment.getEstimates(learnerId);
		if (!estimates) throw new PlanningRuleError('estimates_missing');
		const placement = await assessment.getPlacementInfo(learnerId);
		if (!placement || placement.phaveBand === null) throw new PlanningRuleError('placement_missing');
		const profile = await learner.getProfile(learnerId);
		const [scoreBands, guidedTasks] = await Promise.all([
			content.loadScoreBands(),
			content.loadGuidedTasks()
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
		const createdAt = clock.now().toISOString();
		const out: PlanSnapshotRecord[] = [];
		for (const weekStart of weekStarts) {
			const adjustments = await repository.listActiveAdjustments(learnerId, weekStart);
			let built;
			try {
				const window = buildPlanWindow({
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
					adjustments: toPlanAdjustmentInputs(adjustments),
					history: [],
					goal,
					maxNewItems: 15
				});
				built = window.weeks[0];
			} catch (error) {
				if (error instanceof Error && error.name === 'PlanValidationError') {
					const validationError = error as PlanValidationError;
					throw new PlanningRuleError('plan_build_failed', validationError.message);
				}
				throw new PlanningRuleError('plan_build_failed');
			}
			const latest = await repository.findLatestSnapshot(learnerId, weekStart);
			const record: PlanSnapshotRecord = {
				id: ids.next(),
				learnerId,
				weekStart: built.weekStart,
				version: (latest?.version ?? 0) + 1,
				status: built.status,
				algorithmVersion: built.algorithmVersion,
				inputs: built.inputs,
				allocation: built.allocation,
				slots: built.slots,
				writingGenre: built.writingGenre,
				guardsApplied: built.guardsApplied,
				explanations: built.explanations,
				createdAt,
				serverSeq: 0
			};
			const inserted = await repository.insertSnapshotIfAbsent(record);
			if (inserted) {
				out.push(record);
			} else {
				const refetched = await repository.findLatestSnapshot(learnerId, weekStart);
				if (refetched) out.push(refetched);
			}
		}
		return out;
	}

	function isIsoDateValue(value: unknown): value is string {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
		const [y, m, d] = value.split('-').map(Number) as [number, number, number];
		const date = new Date(Date.UTC(y, m - 1, d));
		return (
			date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
		);
	}

	async function localDayFor(learnerId: string): Promise<string> {
		const profile = await learner.getProfile(learnerId);
		return localDateInTimezone(clock.now(), profile.timezone);
	}

	type TaskCheck =
		| { ok: true; draft: PlanTaskDraft; weekStart: string; slotKey: string }
		| { ok: false; guard: string | null; message: string };

	/**
	 * H-701 · valida una tarea del tutor (consola §4): G3 (ExamTarget parte +
	 * subdestreza), minutos, entrega, slot de su destreza/género y G5 (ensayo).
	 * Elige el slot que ocupa: `slotKey` pedido, o el semanal de Writing, o el
	 * primero de la destreza; sin slot se rechaza y la consola debe elegir uno.
	 */
	async function checkTaskAdjustment(
		learnerId: string,
		input: {
			skill?: Skill | null;
			slotKey?: string;
			[key: string]: unknown;
		}
	): Promise<TaskCheck> {
		const skill = input.skill;
		if (!skill || !(SKILLS as readonly string[]).includes(skill)) {
			return { ok: false, guard: 'G3', message: 'A task needs a valid skill for its ExamTarget.' };
		}
		const draft = readPlanTaskParams(input);
		if (draft.examPart === null || draft.subskills.length === 0) {
			return {
				ok: false,
				guard: 'G3',
				message: 'G3: a task needs an ExamTarget with an exam part and at least one subskill.'
			};
		}
		if (draft.minutes === null) {
			return { ok: false, guard: null, message: 'A task needs estimated minutes.' };
		}
		if (!isIsoDateValue(draft.dueDate)) {
			return { ok: false, guard: null, message: 'A task needs a due date (YYYY-MM-DD).' };
		}
		if (draft.genre && !(WRITING_GENRES as readonly string[]).includes(draft.genre)) {
			return { ok: false, guard: null, message: 'The writing genre of the task is not valid.' };
		}
		const window = await ensureWindow(learnerId);
		if (!window) throw new PlanningRuleError('plan_not_ready');
		const weekStart = weekStartOf(draft.dueDate);
		const week =
			weekStart === window.week0.weekStart
				? window.week0
				: weekStart === window.week1.weekStart
					? window.week1
					: null;
		if (!week) {
			return {
				ok: false,
				guard: null,
				message: 'The task due date must fall in the current or next plan week.'
			};
		}
		const candidates = week.slots.filter((slot) => slot.skill === skill);
		if (draft.slotKey) {
			const chosen = candidates.find((slot) => slot.slotKey === draft.slotKey);
			if (!chosen) {
				return {
					ok: false,
					guard: null,
					message: `The chosen slot is not a ${SKILL_LABELS[skill]} slot of that week.`
				};
			}
			if (
				skill === 'writing' &&
				draft.genre &&
				draft.genre !== 'essay' &&
				chosen.kind === 'weekly_writing'
			) {
				return {
					ok: false,
					guard: 'G5',
					message:
						'G5: replacing the weekly writing slot with a non-essay task would leave 3 weeks without an essay.'
				};
			}
			return { ok: true, draft, weekStart, slotKey: chosen.slotKey };
		}
		if (candidates.length === 0) {
			return {
				ok: false,
				guard: 'G7',
				message: `No ${SKILL_LABELS[skill]} slot this week; choose another week or a slot to replace.`
			};
		}
		const target =
			skill === 'writing'
				? (candidates.find((slot) => slot.kind === 'weekly_writing') ?? candidates[0])
				: candidates[0];
		if (
			skill === 'writing' &&
			draft.genre &&
			draft.genre !== 'essay' &&
			target.kind === 'weekly_writing'
		) {
			return {
				ok: false,
				guard: 'G5',
				message:
					'G5: replacing the weekly writing slot with a non-essay task would leave 3 weeks without an essay.'
			};
		}
		return { ok: true, draft, weekStart, slotKey: target.slotKey };
	}

	/** H-701/RN-30 y G8: pausa con fin obligatorio y como máximo 2 semanas. */
	async function checkPauseAdjustment(
		learnerId: string,
		input: { skill?: Skill | null; validFrom?: string; validTo?: string | null }
	): Promise<
		| { ok: true; validFrom: string; validTo: string; pauseSkill: Skill | null }
		| { ok: false; guard: string | null; message: string }
	> {
		const pauseSkill = input.skill ?? null;
		if (pauseSkill !== null && !(SKILLS as readonly string[]).includes(pauseSkill)) {
			return { ok: false, guard: null, message: 'The paused skill is not valid.' };
		}
		const validFrom = isIsoDateValue(input.validFrom)
			? input.validFrom
			: await localDayFor(learnerId);
		if (!isIsoDateValue(input.validTo)) {
			return {
				ok: false,
				guard: 'G8',
				message: 'G8: a pause needs an end date within 2 weeks.'
			};
		}
		if (input.validTo < validFrom) {
			return { ok: false, guard: 'G8', message: 'The pause ends before it starts.' };
		}
		const days = daysBetween(validFrom, input.validTo) + 1;
		if (days > 14) {
			return {
				ok: false,
				guard: 'G8',
				message:
					'G8: a pause cannot leave a skill at 0 for more than 2 consecutive weeks. Choose an end date within 14 days.'
			};
		}
		return { ok: true, validFrom, validTo: input.validTo, pauseSkill };
	}

	function checkFocusAdjustment(input: {
		skill?: Skill | null;
		focus?: string;
		examPart?: number | null;
	}): { ok: true; focus: string; examPart: number | null } | { ok: false; guard: string | null; message: string } {
		if (!input.skill || !(SKILLS as readonly string[]).includes(input.skill)) {
			return { ok: false, guard: null, message: 'A focus adjustment needs a valid skill.' };
		}
		const focus = typeof input.focus === 'string' ? input.focus.trim() : '';
		if (focus.length < 3 || focus.length > 280) {
			return { ok: false, guard: null, message: 'The focus must be text (3–280 characters).' };
		}
		if (input.examPart !== undefined && input.examPart !== null) {
			if (!Number.isInteger(input.examPart) || input.examPart < 1 || input.examPart > 8) {
				return { ok: false, guard: null, message: 'The exam part must be between 1 and 8.' };
			}
		}
		return { ok: true, focus, examPart: input.examPart ?? null };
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
			definition: sense.definition ?? null,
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
	const FIRST_ENCOUNTER_KNOWN_STATES: readonly PlanningMasteryState[] = [
		'recognized',
		'produced_cued',
		'produced_free',
		'transferred'
	];

	/**
	 * H-311 · ronda rápida: ítems con primer encuentro hoy que aún no tienen
	 * Attempt `quick_round` hoy. Pista = definición; hueco = frase `nowYou` del
	 * primer encuentro (mismo hueco y lemas aceptados que H-207).
	 */
	async function quickRoundFor(
		learnerId: string,
		localDay: string,
		timezone: string,
		doneIds: string[],
		catalog: QueueCatalogSense[]
	): Promise<PracticeQuickRoundItemView[]> {
		if (doneIds.length === 0) return [];
		const range = localDayRange(localDay, timezone);
		const already = new Set(await learner.listQuickRoundItemIds(learnerId, range));
		const pendingIds = doneIds.filter((id) => !already.has(id));
		if (pendingIds.length === 0) return [];
		const items = await learner.listLearnerItems(learnerId);
		const out: PracticeQuickRoundItemView[] = [];
		for (const id of pendingIds) {
			const item = items.find((candidate) => candidate.id === id);
			if (!item || !item.senseId) continue;
			const view = await buildFirstEncounterView(learnerId, item.senseId, id, catalog);
			if (!view) continue;
			out.push({
				learnerItemId: id,
				senseId: view.senseId,
				form: view.form,
				hint: view.definition,
				sentence: view.nowYou.sentence,
				gap: view.nowYou.gap,
				acceptedLemmas: view.nowYou.acceptedLemmas
			});
		}
		return out;
	}

	/** H-319: texto visible de una ficha (espacios normalizados, sin inventar). */
	function cleanCompareText(value: unknown): string {
		return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	}

	/**
	 * H-319: pauta del significado nuevo. Prioriza un `pattern` explícito de la
	 * ficha C-08 (si el contenido lo añade) y, si no, reconoce la notación
	 * `(+ to) … to do` de la definición PHaVE (`go on to do`). No deriva pautas
	 * de otras preposiciones para no inventar gramática.
	 */
	function patternForEncounter(card: PlanningEncounterCard): string | null {
		const explicit = cleanCompareText(
			(card as PlanningEncounterCard & { pattern?: unknown }).pattern
		);
		if (explicit) return explicit;
		const form = cleanCompareText(card.form);
		const definition = cleanCompareText(card.definition);
		if (!form) return null;
		const match = /^\(\+\s*([^)]+)\)\s*(.*)$/.exec(definition);
		if (match && /\bto\s+do\b/i.test(match[2] ?? '')) return `${form} to do`;
		return null;
	}

	/** H-207: vista de ficha para la UI (sin claves; `acceptedLemmas` va para comparar en cliente). */
	async function buildFirstEncounterView(
		learnerId: string,
		senseId: string,
		learnerItemId: string,
		catalog: QueueCatalogSense[]
	): Promise<FirstEncounterView | null> {
		// H-304: captura runtime (sin C-08): ficha generada o mínima privada.
		if (captureCardsGateway && !catalog.some((candidate) => candidate.senseId === senseId)) {
			const capture = await captureCardsGateway.getFirstEncounterCard({
				learnerId,
				senseId,
				learnerItemId
			});
			if (!capture) return null;
			return captureView(capture, learnerItemId);
		}
		if (!phaveGateway) return null;
		const card: PlanningEncounterCard | null = await phaveGateway.getEncounterCard(senseId);
		if (!card || card.status === 'reported') return null;
		const sense = catalog.find((candidate) => candidate.senseId === senseId);
		const senseNumber = sense?.sense ?? card.sense ?? null;
		const verbSenses = sense
			? catalog.filter((candidate) => candidate.lexicalItemId === sense.lexicalItemId)
			: card.rank !== null
				? catalog.filter((candidate) => candidate.rank === card.rank)
				: [];
		const senseCount = senseNumber === null ? null : verbSenses.length > 0 ? verbSenses.length : null;
		let previousSense: { sense: number; definition: string; example: string } | null = null;
		if (sense && senseNumber !== null) {
			const items = await learner.listLearnerItems(learnerId);
			const known = items.flatMap((item) => {
				if (!item.senseId || item.senseId === senseId || !FIRST_ENCOUNTER_KNOWN_STATES.includes(item.masteryState)) {
					return [];
				}
				const other = catalog.find((candidate) => candidate.senseId === item.senseId);
				if (!other || other.lexicalItemId !== sense.lexicalItemId) return [];
				return [
					{
						senseId: other.senseId,
						sense: other.sense,
						definition: cleanCompareText(other.definition)
					}
				];
			});
			const lower = known.filter((entry) => entry.sense < senseNumber).sort((a, b) => b.sense - a.sense);
			const higher = known.filter((entry) => entry.sense > senseNumber).sort((a, b) => a.sense - b.sense);
			const candidate = lower[0] ?? higher[0] ?? null;
			if (candidate) {
				// H-319: ejemplo del significado antiguo desde su ficha C-08; si no
				// hay ficha/ejemplo (o está reportada), cadena vacía y la UI adapta.
				let example = '';
				try {
					const previousCard = await phaveGateway.getEncounterCard(candidate.senseId);
					if (previousCard && previousCard.status !== 'reported') {
						example = cleanCompareText(previousCard.exampleContext);
					}
				} catch {
					example = '';
				}
				previousSense = {
					sense: candidate.sense,
					definition: candidate.definition,
					example
				};
			}
		}
		return {
			learnerItemId,
			senseId: card.senseId,
			origin: 'phave',
			captureId: null,
			bookSentence: null,
			cardSource: card.source,
			cardStatus: card.status === 'validated' ? 'validated' : 'unreviewed',
			generationState: 'ready',
			minimalReason: null,
			pendingTomorrow: false,
			pendingFor: null,
			cardId: card.cardId,
			form: card.form,
			sense: senseNumber,
			senseCount,
			previousSense,
			pattern: patternForEncounter(card),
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

	/** H-304: vista a partir de la ficha de captura (compartida o mínima). */
	function captureView(capture: PlanningCaptureCard, learnerItemId: string): FirstEncounterView {
		const minimal = capture.cardSource === 'minimal';
		return {
			learnerItemId,
			senseId: capture.senseId,
			origin: 'capture',
			captureId: capture.captureId,
			bookSentence: capture.bookSentence,
			cardSource: capture.cardSource,
			cardStatus: minimal ? null : capture.cardStatus,
			generationState: capture.generationState,
			minimalReason: minimal ? capture.minimalReason : null,
			pendingTomorrow: false,
			pendingFor: null,
			cardId: null,
			form: capture.form,
			sense: null,
			senseCount: null,
			previousSense: null,
			pattern: null,
			ipa: minimal ? null : capture.ipa,
			definition: capture.definition,
			definitionList: null,
			usagePct: null,
			exampleContext: capture.bookSentence ?? capture.exampleContext,
			exampleOtherRegister: minimal ? null : capture.exampleOtherRegister,
			partners: minimal ? [] : [...capture.partners],
			family: minimal ? [] : [...capture.family],
			metaphor: minimal ? null : capture.metaphor,
			learnability: 'none',
			otherSenses: [],
			image: null,
			audioKey: null,
			audioUrl: null,
			status: minimal ? null : capture.cardStatus,
			source: minimal ? null : 'ai',
			examLabels: [...FIRST_ENCOUNTER_EXAM_LABELS],
			nowYou: {
				sentence: capture.nowYou.sentence,
				gap: capture.nowYou.gap,
				acceptedLemmas: [...capture.nowYou.acceptedLemmas]
			}
		};
	}

	/** H-304: turnos FirstEncounter de capturas (después de PHaVE; sin `coreMax`). */
	async function appendCaptureFirstEncounters(
		learnerId: string,
		queue: DailyQueue,
		items: PlanningLearnerItem[],
		catalogBySense: Map<string, QueueCatalogSense>
	): Promise<DailyQueue> {
		if (!captureCardsGateway) return queue;
		// Sin try/catch silencioso: un fallo real de content/gateway debe verse
		// (antes se tragaba y la captura desaparecía → cierre "Well done").
		{
			const pendingIds = new Set(await learner.listPendingFirstEncounterItemIds(learnerId));
			const seen = new Set(queue.firstEncounters.map((turn) => turn.senseId));
			const captureItems = items
				.filter(
					(item) =>
						item.origin === 'capture' &&
						item.masteryState === 'captured' &&
						item.senseId !== null &&
						!pendingIds.has(item.id) &&
						!catalogBySense.has(item.senseId)
				)
				.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
			const turns: DailyQueue['firstEncounters'] = [];
			for (const item of captureItems) {
				const senseId = item.senseId as string;
				if (seen.has(senseId)) continue;
				// H-304 §6.2/§6.4: si la ficha compartida está `reported`, la
				// captura NO se omite: buildFirstEncounterView pide la mínima
				// privada con `minimalReason:'reported'` (todos pasan a mínima).
				// El skip de reportadas es solo para PHaVE/C-08 (H-207 intacto).
				seen.add(senseId);
				turns.push({
					kind: 'first_encounter',
					learnerItemId: item.id,
					senseId,
					lexicalItemId: senseId,
					rank: null,
					sense: null,
					band: null,
					cardId: null,
					status: null,
					newlySeeded: false,
					estimatedSeconds: 60
				});
			}
			return turns.length > 0
				? { ...queue, firstEncounters: [...queue.firstEncounters, ...turns] }
				: queue;
		}
	}

	/** H-304: tope efectivo RN-01 (10 si T≥15; 6 si T<15). */
	function effectiveMaxNew(profile: { sessionTargetMinutes: number; newItemsPerDay: number }): number {
		return Math.max(
			0,
			Math.min(
				profile.newItemsPerDay,
				profile.sessionTargetMinutes >= HIGH_T_THRESHOLD_MINUTES
					? NEW_ITEMS_PER_DAY_HIGH_T
					: NEW_ITEMS_PER_DAY_LOW_T
			)
		);
	}

	/** H-304: capturas (origin capture) que ya entraron hoy (noticed con FE/promoción hoy). */
	function enteredCaptureToday(
		items: PlanningLearnerItem[],
		localDay: string,
		timeZone: string
	): number {
		return items.filter((item) => {
			if (item.origin !== 'capture' || item.masteryState === 'captured') return false;
			const reviewAt = item.receptiveFsrs?.lastReviewAt;
			return (
				reviewAt != null && localDateInTimezone(new Date(reviewAt), timeZone) === localDay
			);
		}).length;
	}

	/**
	 * H-304: promueve pending con `pending_for <= localDay` si hay cupo RN-01
	 * hoy (`newItems` PHaVE+C-07 + capturas entradas hoy). Se llama tras
	 * construir la cola (no cambia `newItems`: las capturas no son PHaVE/C-07).
	 */
	async function promoteDuePendingFirstEncounters(
		learnerId: string,
		at: Date,
		profile: Awaited<ReturnType<PlanningLearnerGateway['getProfile']>>,
		queue: DailyQueue
	): Promise<void> {
		try {
			const localDay = localDateInTimezone(at, profile.timezone);
			const items = await learner.listLearnerItems(learnerId);
			const used = queue.newItems.length + enteredCaptureToday(items, localDay, profile.timezone);
			const capacity = Math.max(0, effectiveMaxNew(profile) - used);
			if (capacity <= 0) return;
			await learner.promotePendingFirstEncounters(learnerId, {
				localDay,
				maxCount: capacity,
				now: at
			});
		} catch {
			/* no rompe la cola H-207/H-305 */
		}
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

	// -----------------------------------------------------------------------
	// H-305 · C-07 (marcos/estructuras): catálogo, noticing y nuevos RN-01
	// -----------------------------------------------------------------------

	const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

	function c07Wave1ByFunction(catalog: PlanningC07Catalog): Map<string, PlanningC07Frame[]> {
		const map = new Map<string, PlanningC07Frame[]>();
		for (const frame of catalog.frames) {
			if (frame.wave !== 1) continue;
			const list = map.get(frame.functionId) ?? [];
			list.push(frame);
			map.set(frame.functionId, list);
		}
		return map;
	}

	/** RN-93: ola 2 desbloqueada solo si los 2 marcos de ola 1 de la función están produced_free+. */
	function c07FrameUnlocked(
		frame: PlanningC07Frame,
		wave1ByFunction: Map<string, PlanningC07Frame[]>,
		itemBySense: Map<string, PlanningLearnerItem>
	): boolean {
		if (frame.wave === 1) return true;
		const wave1 = wave1ByFunction.get(frame.functionId) ?? [];
		if (wave1.length < 2) return false;
		return wave1.every((entry) => {
			const item = itemBySense.get(entry.senseId);
			return (
				item !== undefined &&
				(item.masteryState === 'produced_free' || item.masteryState === 'transferred')
			);
		});
	}

	/** Contexto C-07 ≤400 (mismo recorte determinista que H-303: límite de palabra). */
	function c07ContextText(value: string | null | undefined): string | null {
		if (typeof value !== 'string') return null;
		const trimmed = value.trim();
		if (trimmed.length === 0) return null;
		if (trimmed.length <= 400) return trimmed;
		const slice = trimmed.slice(0, 400);
		const lastSpace = slice.lastIndexOf(' ');
		const cut = lastSpace > 0 ? slice.slice(0, lastSpace).trimEnd() : slice.trimEnd();
		return cut.slice(0, 400);
	}

	function c07EntryBase(
		item: PlanningLearnerItem,
		args: {
			catalog: PlanningC07Catalog;
			origin: 'noticing' | 'seed_order';
			unserved: boolean;
		}
	): QueueC07NewItem | null {
		const frame = item.senseId
			? args.catalog.frames.find((entry) => entry.senseId === item.senseId)
			: undefined;
		if (frame) {
			return {
				kind: 'new',
				itemType: 'frame',
				learnerItemId: item.id,
				senseId: item.senseId,
				structureId: null,
				frameId: frame.frameId,
				code: frame.structureCode,
				label: frame.label,
				functionId: frame.functionId,
				functionLabel: frame.functionLabel,
				wave: frame.wave,
				group: null,
				origin: args.origin,
				estimatedSeconds: QUEUE_NEW_TURN_SECONDS,
				newlySeeded: false,
				unserved: args.unserved,
				lexicalItemId: frame.itemId,
				verb: '',
				lemma: frame.label,
				displayVerb: frame.label,
				rank: frame.seedOrder,
				sense: 0,
				band: 0
			};
		}
		const structure = item.structureId
			? args.catalog.structures.find((entry) => entry.structureId === item.structureId)
			: undefined;
		if (!structure) return null;
		return {
			kind: 'new',
			itemType: 'structure',
			learnerItemId: item.id,
			senseId: null,
			structureId: structure.structureId,
			frameId: null,
			code: structure.code,
			label: structure.name,
			functionId: null,
			functionLabel: null,
			wave: null,
			group: structure.group,
			origin: 'seed_order',
			estimatedSeconds: QUEUE_NEW_TURN_SECONDS,
			newlySeeded: false,
			unserved: args.unserved,
			lexicalItemId: structure.structureId,
			verb: '',
			lemma: structure.name,
			displayVerb: structure.name,
			rank: structure.seedOrder,
			sense: 0,
			band: 0
		};
	}

	interface C07QueueState {
		entries: QueueC07NewItem[];
		unserved: QueueC07NewItem[];
		nextFallback: { kind: 'frame'; frame: PlanningC07Frame } | { kind: 'structure'; structure: PlanningC07Structure } | null;
		lastActivityAt: number | null;
	}

	/**
	 * H-305: estado C-07 de la cola de hoy. Los nuevos C-07 son `noticed` con
	 * tarjeta nueva sin repasar, creados ANTES del día local (los de hoy entran
	 * mañana) y no practicados aún; los ya practicados hoy como nuevos ocupan
	 * cupo RN-01 (`unserved:false`). Orden: PHaVE primero; C-07 después:
	 * noticing (`book`) antes que seed_order; marcos (seedOrder) y luego
	 * estructuras (grupo/seedOrder). RN-93 se exige también aquí.
	 */
	function c07QueueState(args: {
		items: PlanningLearnerItem[];
		catalog: PlanningC07Catalog;
		bookItemIds: ReadonlySet<string>;
		reviewedToday: ReadonlySet<string>;
		localDay: string;
		timeZone: string;
	}): C07QueueState {
		const frameBySense = new Map(args.catalog.frames.map((frame) => [frame.senseId, frame]));
		const structureById = new Map(
			args.catalog.structures.map((structure) => [structure.structureId, structure])
		);
		const itemBySense = new Map<string, PlanningLearnerItem>();
		const itemByStructure = new Map<string, PlanningLearnerItem>();
		for (const item of args.items) {
			if (item.senseId) itemBySense.set(item.senseId, item);
			if (item.structureId) itemByStructure.set(item.structureId, item);
		}
		const wave1ByFunction = c07Wave1ByFunction(args.catalog);
		const c07Items = args.items.filter(
			(item) =>
				(item.senseId !== null && frameBySense.has(item.senseId)) ||
				(item.structureId !== null && structureById.has(item.structureId))
		);
		const createdBeforeToday = (item: PlanningLearnerItem): boolean =>
			localDateInTimezone(new Date(item.createdAt), args.timeZone) < args.localDay;
		const unservedOf = (item: PlanningLearnerItem): boolean =>
			item.masteryState === 'noticed' &&
			(item.receptiveFsrs?.reps ?? 0) === 0 &&
			item.productiveFsrs === null &&
			item.advanceDays.length === 0;
		const servedTodayOf = (item: PlanningLearnerItem): boolean => {
			if (item.masteryState !== 'noticed') return false;
			if (!createdBeforeToday(item)) return false;
			if (unservedOf(item) || (item.receptiveFsrs?.reps ?? 0) === 0) return false;
			// Primer día de reconocimiento: éxito hoy (advance_days=[hoy]) o fallo hoy (log hoy).
			return (
				(item.advanceDays.length === 1 && item.advanceDays[0] === args.localDay) ||
				(item.advanceDays.length === 0 && args.reviewedToday.has(item.id))
			);
		};

		const servedToday = c07Items
			.filter(servedTodayOf)
			.sort((a, b) => {
				const orderA =
					a.senseId !== null
						? (frameBySense.get(a.senseId)?.seedOrder ?? 999)
						: 10000 + (structureById.get(a.structureId ?? '')?.group ?? 0) * 100 +
							(structureById.get(a.structureId ?? '')?.seedOrder ?? 999);
				const orderB =
					b.senseId !== null
						? (frameBySense.get(b.senseId)?.seedOrder ?? 999)
						: 10000 + (structureById.get(b.structureId ?? '')?.group ?? 0) * 100 +
							(structureById.get(b.structureId ?? '')?.seedOrder ?? 999);
				return orderA - orderB || a.id.localeCompare(b.id);
			})
			.map((item) => c07EntryBase(item, { catalog: args.catalog, origin: 'seed_order', unserved: false }))
			.filter((entry): entry is QueueC07NewItem => entry !== null);

		const unservedFrames = args.catalog.frames
			.map((frame) => {
				const item = itemBySense.get(frame.senseId);
				if (!item || !createdBeforeToday(item) || !unservedOf(item)) return null;
				if (!c07FrameUnlocked(frame, wave1ByFunction, itemBySense)) return null;
				return { frame, item };
			})
			.filter((pair): pair is { frame: PlanningC07Frame; item: PlanningLearnerItem } => pair !== null)
			.sort((a, b) => a.frame.seedOrder - b.frame.seedOrder);
		const unservedStructures = args.catalog.structures
			.map((structure) => {
				const item = itemByStructure.get(structure.structureId);
				if (!item || !createdBeforeToday(item) || !unservedOf(item)) return null;
				return { structure, item };
			})
			.filter(
				(pair): pair is { structure: PlanningC07Structure; item: PlanningLearnerItem } =>
					pair !== null
			)
			.sort((a, b) => a.structure.group - b.structure.group || a.structure.seedOrder - b.structure.seedOrder);
		const noticedEntries = unservedFrames
			.filter((pair) => args.bookItemIds.has(pair.item.id))
			.map((pair) => c07EntryBase(pair.item, { catalog: args.catalog, origin: 'noticing', unserved: true }))
			.filter((entry): entry is QueueC07NewItem => entry !== null);
		const fallbackFrames = unservedFrames
			.filter((pair) => !args.bookItemIds.has(pair.item.id))
			.map((pair) => c07EntryBase(pair.item, { catalog: args.catalog, origin: 'seed_order', unserved: true }))
			.filter((entry): entry is QueueC07NewItem => entry !== null);
		const structureEntries = unservedStructures
			.map((pair) => c07EntryBase(pair.item, { catalog: args.catalog, origin: 'seed_order', unserved: true }))
			.filter((entry): entry is QueueC07NewItem => entry !== null);

		const lastActivityAt = c07Items.reduce<number | null>((latest, item) => {
			const at = new Date(item.createdAt).getTime();
			return latest === null || at > latest ? at : latest;
		}, null);
		const nextFrame = args.catalog.frames
			.filter((frame) => !itemBySense.has(frame.senseId))
			.find((frame) => frame.wave === 1 || c07FrameUnlocked(frame, wave1ByFunction, itemBySense));
		const nextStructure = args.catalog.structures
			.filter((structure) => !itemByStructure.has(structure.structureId))
			.sort((a, b) => a.group - b.group || a.seedOrder - b.seedOrder)[0];
		const nextFallback = nextFrame
			? { kind: 'frame' as const, frame: nextFrame }
			: nextStructure
				? { kind: 'structure' as const, structure: nextStructure }
				: null;

		return {
			entries: [...servedToday],
			unserved: [...noticedEntries, ...fallbackFrames, ...structureEntries],
			nextFallback,
			lastActivityAt
		};
	}

	/** Añade los nuevos C-07 a la cola respetando RN-01 (compartido con PHaVE) y su orden. */
	function appendC07NewItems(
		queue: DailyQueue,
		state: C07QueueState,
		maxNew: number
	): DailyQueue {
		const phaveCount = queue.newItems.length;
		const servedEntries = state.entries;
		const remaining = Math.max(0, maxNew - phaveCount - servedEntries.length);
		const unservedEntries = queue.newAllowed ? state.unserved.slice(0, remaining) : [];
		const c07Entries = [...servedEntries, ...unservedEntries];
		if (c07Entries.length === 0) return queue;
		const newItems = [...queue.newItems, ...c07Entries] as QueueNewItemEntry[];
		return {
			...queue,
			newItems,
			counts: { ...queue.counts, new: newItems.length }
		};
	}

	/**
	 * H-305 fallback de 7 días (máx 1/día): si no hay ningún ítem C-07 o el
	 * último tiene ≥7 días, siembra el siguiente elegible del orden (marcos
	 * seedOrder 1..40 con RN-93; luego estructuras grupo/seedOrder) en `noticed`
	 * con contexto `authentic` del ejemplo C-07 (público). Entra mañana como
	 * nuevo; el noticing/esta siembra reinician el reloj.
	 */
	async function maybeSeedFallbackC07(learnerId: string, at: Date): Promise<void> {
		if (!framesGateway) return;
		let catalog: PlanningC07Catalog;
		try {
			catalog = await framesGateway.catalog();
		} catch {
			return;
		}
		if (catalog.frames.length === 0 && catalog.structures.length === 0) return;
		const items = await learner.listLearnerItems(learnerId);
		const timeZone = (await learner.getProfile(learnerId)).timezone;
		const localDay = localDateInTimezone(at, timeZone);
		const bookItemIds = new Set(await learner.listBookContextItemIds(learnerId));
		const state = c07QueueState({
			items,
			catalog,
			bookItemIds,
			reviewedToday: new Set(),
			localDay,
			timeZone
		});
		if (state.lastActivityAt !== null && at.getTime() - state.lastActivityAt < SEVEN_DAYS_MS) {
			return;
		}
		const next = state.nextFallback;
		if (!next) return;
		if (next.kind === 'frame') {
			const contextText = c07ContextText(next.frame.example) ?? c07ContextText(next.frame.label);
			if (!contextText) return;
			await learner.seedNoticedC07(learnerId, {
				senseId: next.frame.senseId,
				contextText,
				contextSource: `frame-example:${next.frame.senseId}`,
				now: at
			});
			return;
		}
		const example = next.structure.examples[0] ?? next.structure.name;
		const contextText = c07ContextText(example);
		if (!contextText) return;
		await learner.seedNoticedC07(learnerId, {
			structureId: next.structure.structureId,
			contextText,
			contextSource: `structure-example:${next.structure.structureId}`,
			now: at
		});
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
		const [items, pending, placement, catalog, encountersOn, doneIds, c07Catalog] =
			await Promise.all([
				learner.listLearnerItems(learnerId),
				learner.listPendingEvaluationItemIds(learnerId),
				assessment.getPlacementInfo(learnerId),
				loadPhaveCatalog(),
				loadEncountersAvailable(),
				learner.listFirstEncounterItemIds(learnerId, range),
				framesGateway
					? framesGateway.catalog().catch(() => ({ frames: [], structures: [] }))
					: Promise.resolve({ frames: [], structures: [] })
			]);
		const catalogBySense = new Map(catalog.map((sense) => [sense.senseId, sense]));
		const c07FrameSenses = new Set(c07Catalog.frames.map((frame) => frame.senseId));
		const c07StructureIds = new Set(c07Catalog.structures.map((structure) => structure.structureId));
		const isC07Item = (item: PlanningLearnerItem): boolean =>
			(item.senseId !== null && c07FrameSenses.has(item.senseId)) ||
			(item.structureId !== null && c07StructureIds.has(item.structureId));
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
				retrievability: isC07Item(item) && item.masteryState === 'noticed' && (item.receptiveFsrs?.reps ?? 0) === 0 ? 0 : retrievability,
				c07New: isC07Item(item) && item.masteryState === 'noticed' && (item.receptiveFsrs?.reps ?? 0) === 0,
				c07DoneToday:
					isC07Item(item) &&
					item.receptiveFsrs?.lastReviewAt != null &&
					localDateInTimezone(new Date(item.receptiveFsrs.lastReviewAt), timeZone) === localDay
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
		const baseQueue = buildDailyQueue({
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
		// H-304: FirstEncounter de capturas (después de PHaVE; sin coreMax).
		const withCapture = await appendCaptureFirstEncounters(
			learnerId,
			baseQueue,
			items,
			catalogBySense
		);
		// H-305: C-07 como nuevos (después de PHaVE; RN-01 compartido; sin
		// FSRS de repaso; los creados hoy entran mañana). Si content aún no
		// expone C-07, la cola H-202/H-207 queda intacta.
		if (!framesGateway) return withCapture;
		try {
			const [bookItemIds, logsToday] = await Promise.all([
				learner.listBookContextItemIds(learnerId),
				learner.listReviewLogs(learnerId, range)
			]);
			const state = c07QueueState({
				items,
				catalog: c07Catalog,
				bookItemIds: new Set(bookItemIds),
				reviewedToday: new Set(logsToday.map((log) => log.learnerItemId)),
				localDay,
				timeZone
			});
			return appendC07NewItems(withCapture, state, newItemsPerDay);
		} catch {
			return withCapture;
		}
	}

	/** Cola + siembra en `captured` de los nuevos seleccionados (idempotente). */
	async function computeAndSeedQueue(
		learnerId: string,
		at: Date,
		profile: Awaited<ReturnType<PlanningLearnerGateway['getProfile']>>
	): Promise<DailyQueue> {
		// H-305: fallback de 7 días (máx 1/día) antes de construir la cola; el
		// sembrado de hoy entra mañana, no en la cola de hoy.
		try {
			await maybeSeedFallbackC07(learnerId, at);
		} catch {
			/* content C-07 no disponible: no rompe H-202/H-207 */
		}
		const queue = await computeQueue(learnerId, at, profile);
		// H-304: promoción de primeros encuentros pending con cupo RN-01 de hoy.
		await promoteDuePendingFirstEncounters(learnerId, at, profile, queue);
		const newItems: DailyQueue['newItems'] = [];
		for (const item of queue.newItems) {
			if (item.newlySeeded) {
				if (item.senseId === null) {
					newItems.push({ ...item, newlySeeded: false });
					continue;
				}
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


	async function practisedToday(
		learnerId: string,
		localDay: string,
		timeZone: string,
		catalog: QueueCatalogSense[]
	): Promise<PracticePractisedView[]> {
		const range = localDayRange(localDay, timeZone);
		const [logs, items, firstIds, quickIds] = await Promise.all([
			learner.listReviewLogs(learnerId, range),
			learner.listLearnerItems(learnerId),
			learner.listFirstEncounterItemIds(learnerId, range),
			learner.listQuickRoundItemIds(learnerId, range)
		]);
		const itemById = new Map(items.map((item) => [item.id, item]));
		const senseById = new Map(catalog.map((sense) => [sense.senseId, sense]));
		const latest = new Map<string, { stateAfter: PlanningMasteryState; reviewedAt: string }>();
		for (const log of logs) {
			const previous = latest.get(log.learnerItemId);
			if (!previous || new Date(log.reviewedAt).getTime() >= new Date(previous.reviewedAt).getTime()) {
				latest.set(log.learnerItemId, { stateAfter: log.stateAfter, reviewedAt: log.reviewedAt });
			}
		}
		const labelFor = async (itemId: string): Promise<string> => {
			const item = itemById.get(itemId);
			const sense = item?.senseId ? senseById.get(item.senseId) : undefined;
			if (sense) return sense.displayVerb ?? sense.verb;
			// Captura (H-304): la forma vive en la ficha, no en el catálogo PHaVE.
			if (item?.senseId) {
				const view = await buildFirstEncounterView(learnerId, item.senseId, item.id, catalog);
				if (view?.form) return view.form;
			}
			return 'Chunk';
		};
		const out = new Map<string, PracticePractisedView>();
		const logIds = new Set<string>();
		for (const log of logs) {
			if (logIds.has(log.learnerItemId)) continue;
			logIds.add(log.learnerItemId);
			const item = itemById.get(log.learnerItemId);
			out.set(log.learnerItemId, {
				itemId: log.learnerItemId,
				label: await labelFor(log.learnerItemId),
				state: latest.get(log.learnerItemId)?.stateAfter ?? item?.masteryState ?? log.stateAfter
			});
		}
		// H-311: los ítems nuevos de hoy (FirstEncounter y ronda rápida) también
		// se practicaron, aunque no tengan ReviewLog; se añaden si no estaban.
		for (const itemId of [...firstIds, ...quickIds]) {
			if (out.has(itemId)) continue;
			const item = itemById.get(itemId);
			if (!item) continue;
			out.set(itemId, {
				itemId,
				label: await labelFor(itemId),
				state: latest.get(itemId)?.stateAfter ?? item.masteryState
			});
		}
		return [...out.values()];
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

		/**
		 * H-405: tras la reevaluación de la semana 3 las estimaciones dejan de
		 * ser provisionales (cuando hay evidencia suficiente) y el plan se
		 * recalcula con versiones nuevas. Regla de `plan.md` §7: la semana en
		 * curso conserva los días/slots ya hechos y solo cambia lo que falta;
		 * la siguiente semana se genera de nuevo. Idempotente solo en el sentido
		 * de que cada llamada es un recálculo completo; el llamador lo invoca
		 * cuando cambian las observaciones de la reevaluación.
		 */
		async recalculatePlanAfterReassessment(learnerId) {
			const window = await ensureWindow(learnerId, true);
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

		async validatePlanAdjustment(learnerId, input) {
			const kind = input.kind;
			if (kind === 'weight') {
				const estimates = await assessment.getEstimates(learnerId);
				if (!estimates) throw new PlanningRuleError('estimates_missing');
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
				const skill = input.skill;
				if (!skill || !(SKILLS as readonly string[]).includes(skill)) {
					return adjustmentView(false, 'A weight adjustment needs a valid skill.', 'weight', 'G1');
				}
				const validation = validatePlanAdjustment(
					domainEstimates,
					{
						kind: 'weight',
						skill,
						weightPercent: input.weightPercent,
						deltaPoints: input.deltaPoints
					},
					goal
				);
				return {
					ok: validation.ok,
					automaticWeight: validation.automaticWeight,
					targetWeightPercent: validation.targetWeightPercent,
					deltaPoints: validation.deltaPoints,
					suggestedWeightPercent: validation.suggestedWeightPercent,
					suggestedDeltaPoints: validation.suggestedDeltaPoints,
					suggestedOk: validation.suggestedOk,
					message: validation.message,
					kind: 'weight',
					guard: validation.ok ? null : 'G1',
					slotKey: null
				};
			}
			if (kind === 'task') {
				const check = await checkTaskAdjustment(
					learnerId,
					input as unknown as { skill?: Skill | null; slotKey?: string; [key: string]: unknown }
				);
				if (!check.ok) return adjustmentView(false, check.message, 'task', check.guard);
				return { ...adjustmentView(true, null, 'task', 'G3'), slotKey: check.slotKey };
			}
			if (kind === 'pause') {
				const check = await checkPauseAdjustment(learnerId, input);
				if (!check.ok) return adjustmentView(false, check.message, 'pause', check.guard);
				return adjustmentView(true, null, 'pause', 'G8');
			}
			if (kind === 'focus') {
				const check = checkFocusAdjustment(input);
				if (!check.ok) return adjustmentView(false, check.message, 'focus', check.guard);
				return adjustmentView(true, null, 'focus', null);
			}
			return adjustmentView(
				false,
				`The adjustment kind "${kind}" is not supported by plan-v1 yet.`,
				kind,
				null
			);
		},

		async proposeWeightAdjustment(learnerId, skill, deltaPoints = 10) {
			const validation = await this.validatePlanAdjustment(learnerId, {
				kind: 'weight',
				skill,
				deltaPoints
			});
			if (validation.ok) {
				return {
					ok: true,
					targetWeightPercent: validation.targetWeightPercent,
					automaticWeight: validation.automaticWeight,
					deltaPoints: validation.deltaPoints,
					requestedDeltaPoints: deltaPoints,
					clamped: validation.deltaPoints !== deltaPoints,
					suggestedWeightPercent: null,
					message: null
				};
			}
			if (
				validation.suggestedOk &&
				validation.suggestedWeightPercent !== null &&
				(validation.suggestedDeltaPoints > 0 || deltaPoints < 0)
			) {
				return {
					ok: true,
					targetWeightPercent: validation.suggestedWeightPercent,
					automaticWeight: validation.automaticWeight,
					deltaPoints: validation.suggestedDeltaPoints,
					requestedDeltaPoints: deltaPoints,
					clamped: validation.suggestedDeltaPoints !== deltaPoints,
					suggestedWeightPercent: validation.suggestedWeightPercent,
					message: validation.message
				};
			}
			return {
				ok: false,
				targetWeightPercent: null,
				automaticWeight: validation.automaticWeight,
				deltaPoints: 0,
				requestedDeltaPoints: deltaPoints,
				clamped: false,
				suggestedWeightPercent: validation.suggestedWeightPercent,
				message: validation.message
			};
		},

		async applyPlanAdjustment(learnerId, input) {
			const kind = input.kind;
			const reason = (input.reason ?? '').trim();
			if (reason.length < 5 || reason.length > 280) {
				throw new PlanningRuleError('adjustment_invalid', 'reason');
			}
			if (kind === 'weight') {
				if (!input.skill || !SKILLS.includes(input.skill)) {
					throw new PlanningRuleError('adjustment_invalid', 'Skill');
				}
				if (!Number.isFinite(input.weightPercent)) {
					throw new PlanningRuleError('adjustment_invalid', 'weightPercent');
				}
				const dateRe = /^\d{4}-\d{2}-\d{2}$/;
				if (!dateRe.test(input.validFrom ?? '') || !dateRe.test(input.validTo ?? '')) {
					throw new PlanningRuleError('adjustment_invalid', 'dates');
				}
				const validFrom = input.validFrom as string;
				const validTo = input.validTo as string;
				if (validTo < validFrom) throw new PlanningRuleError('adjustment_invalid', 'range');
				if (validTo > isoDateAddDays(validFrom, 56)) {
					throw new PlanningRuleError('adjustment_invalid', 'max_weeks');
				}
				// Garantiza que existe plan (bloque 1 + estimaciones + PHaVE) antes de tocar.
				const windowBefore = await ensureWindow(learnerId);
				if (!windowBefore) throw new PlanningRuleError('plan_not_ready');
				const validation = await this.validatePlanAdjustment(learnerId, {
					kind: 'weight',
					skill: input.skill,
					weightPercent: input.weightPercent
				});
				if (!validation.ok) {
					throw new PlanningRuleError(
						'adjustment_invalid',
						validation.message ?? 'El peso no cabe en las guardas del plan.'
					);
				}
				const adjustmentId = ids.next();
				const weeks = Math.max(1, Math.round((daysBetween(validFrom, validTo) + 1) / 7));
				const write: PlanAdjustmentWrite = {
					id: adjustmentId,
					learnerId,
					authorKind: 'ai_tutor',
					kind: 'weight',
					skill: input.skill,
					params: {
						weightPercent: validation.targetWeightPercent,
						deltaPoints: validation.deltaPoints,
						weeks
					},
					reason,
					validFrom,
					validTo
				};
				const adjustment = await repository.replaceActiveAdjustment(write);
				try {
					const start = weekStartOf(validFrom);
					const snapshots = await recalculateAdjustedWeeks(learnerId, [
						start,
						isoDateAddDays(start, 7)
					]);
					return { adjustment, snapshots };
				} catch (error) {
					// No dejar un ajuste activo sin plan recalculado.
					await repository.revokeAdjustment(adjustmentId).catch(() => undefined);
					throw error;
				}
			}

			if (kind === 'task') {
				const check = await checkTaskAdjustment(
					learnerId,
					input as unknown as { skill?: Skill | null; slotKey?: string; [key: string]: unknown }
				);
				if (!check.ok) {
					throw new PlanningRuleError('adjustment_invalid', check.message);
				}
				const skill = input.skill as Skill;
				const task = planTaskFromDraft(check.draft, skill);
				if (!task) throw new PlanningRuleError('adjustment_invalid', 'task');
				const validFrom = isIsoDateValue(input.validFrom)
					? input.validFrom
					: await localDayFor(learnerId);
				if (validFrom > task.dueDate) {
					throw new PlanningRuleError('adjustment_invalid', 'range');
				}
				const adjustmentId = ids.next();
				const write: PlanAdjustmentWrite = {
					id: adjustmentId,
					learnerId,
					authorKind: 'ai_tutor',
					kind: 'task',
					skill,
					params: {
						task: {
							title: task.title,
							instructions: task.instructions,
							examPart: task.examPart,
							subskills: [...task.subskills],
							minutes: task.minutes,
							dueDate: task.dueDate,
							...(check.draft.genre ? { genre: check.draft.genre } : {}),
							...(check.draft.taskId ? { taskId: check.draft.taskId } : {})
						},
						slotKey: check.slotKey
					},
					reason,
					validFrom,
					validTo: task.dueDate
				};
				const adjustment = await repository.replaceActiveAdjustment(write);
				try {
					// Recalcula la semana actual y la siguiente: limpia una tarea
					// anterior de la misma destreza aunque venciera en otra semana.
					const nowWeek = weekStartOf(await localDayFor(learnerId));
					const snapshots = await recalculateAdjustedWeeks(learnerId, [
						nowWeek,
						isoDateAddDays(nowWeek, 7)
					]);
					return { adjustment, snapshots };
				} catch (error) {
					await repository.revokeAdjustment(adjustmentId).catch(() => undefined);
					throw error;
				}
			}

			if (kind === 'pause') {
				const check = await checkPauseAdjustment(learnerId, input);
				if (!check.ok) throw new PlanningRuleError('adjustment_invalid', check.message);
				const adjustmentId = ids.next();
				const weeks = Math.max(1, Math.round((daysBetween(check.validFrom, check.validTo) + 1) / 7));
				const write: PlanAdjustmentWrite = {
					id: adjustmentId,
					learnerId,
					authorKind: 'ai_tutor',
					kind: 'pause',
					skill: check.pauseSkill,
					params: { weeks },
					reason,
					validFrom: check.validFrom,
					validTo: check.validTo
				};
				const adjustment = await repository.replaceActiveAdjustment(write);
				try {
					const nowWeek = weekStartOf(await localDayFor(learnerId));
					const snapshots = await recalculateAdjustedWeeks(learnerId, [
						nowWeek,
						isoDateAddDays(nowWeek, 7)
					]);
					return { adjustment, snapshots };
				} catch (error) {
					await repository.revokeAdjustment(adjustmentId).catch(() => undefined);
					throw error;
				}
			}

			if (kind === 'focus') {
				const check = checkFocusAdjustment(input);
				if (!check.ok) throw new PlanningRuleError('adjustment_invalid', check.message);
				const validFrom = isIsoDateValue(input.validFrom)
					? input.validFrom
					: await localDayFor(learnerId);
				const adjustmentId = ids.next();
				const write: PlanAdjustmentWrite = {
					id: adjustmentId,
					learnerId,
					authorKind: 'ai_tutor',
					kind: 'focus',
					skill: input.skill as Skill,
					params: {
						focus: check.focus,
						...(check.examPart !== null ? { examPart: check.examPart } : {})
					},
					reason,
					validFrom,
					validTo: null
				};
				const adjustment = await repository.replaceActiveAdjustment(write);
				try {
					const nowWeek = weekStartOf(await localDayFor(learnerId));
					const snapshots = await recalculateAdjustedWeeks(learnerId, [
						nowWeek,
						isoDateAddDays(nowWeek, 7)
					]);
					return { adjustment, snapshots };
				} catch (error) {
					await repository.revokeAdjustment(adjustmentId).catch(() => undefined);
					throw error;
				}
			}

			throw new PlanningRuleError(
				'adjustment_unsupported',
				`El tipo de ajuste "${kind}" aún no tiene efecto en plan-v1.`
			);
		},

		async listPlanAdjustments(learnerId) {
			return repository.listAdjustments(learnerId);
		},

		async getActivePlanAdjustments(learnerId, onDate) {
			const date = isIsoDateValue(onDate) ? onDate : await localDayFor(learnerId);
			return repository.listActiveAdjustments(learnerId, date);
		},

		async expirePlanAdjustments(learnerId, today) {
			const date = isIsoDateValue(today) ? today : await localDayFor(learnerId);
			const expired = await repository.expireAdjustments(learnerId, date);
			if (expired.length === 0) return { expired, snapshots: [] };
			// RN-32: "recalcula el plan desde la semana siguiente". La semana
			// siguiente a la del fin del ajuste: si venció el domingo, es la
			// semana que empieza hoy; si venció a mitad de semana, la próxima.
			const targetWeeks = [
				...new Set(
					expired
						.filter((adjustment) => adjustment.validTo !== null)
						.map((adjustment) => isoDateAddDays(weekStartOf(adjustment.validTo as string), 7))
				)
			].sort();
			let snapshots: PlanSnapshotRecord[] = [];
			try {
				// Las versiones nuevas son el efecto observable (no hay outbox).
				snapshots = await recalculateAdjustedWeeks(learnerId, targetWeeks);
			} catch {
				// Sin plan/estimaciones no se puede recalcular; el ajuste queda
				// marcado `expired` y la UI lo muestra como histórico.
			}
			return { expired, snapshots };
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
			// Encargo tanda 3: Writing no es tarea guiada en Today; su única
			// tarjeta es `Weekly writing` (H-503/H-317) y su Done sale de la
			// entrega. El slot `weekly_writing` sigue en el plan (35 min/G5).
			const tasks: TodayTaskView[] = week0.slots
				.filter(
					(slot) =>
						(slot.kind === 'self_reported' || slot.kind === 'weekly_writing') &&
						slot.skill !== 'writing'
				)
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
						guidedTaskId: slot.guidedTask?.id ?? null,
						done: Boolean(completion),
						reflection: completion?.reflection ?? null,
						...(slot.task
							? {
									task: {
										id: slot.task.id,
										examPart: slot.task.examPart,
										subskills: [...slot.task.subskills],
										dueDate: slot.task.dueDate,
										reason: slot.task.reason
									}
								}
							: {})
					};
				});
			const activeAdjustments = await repository.listActiveAdjustments(
				actor.userId,
				week0.weekStart
			);
			const adjustments: TodayAdjustmentView[] = activeAdjustments
				.filter((adjustment) => adjustment.validTo === null || adjustment.validTo >= localDay)
				.map((adjustment) => ({
					id: adjustment.id,
					kind: adjustment.kind,
					skill: adjustment.skill,
					reason: adjustment.reason,
					validFrom: adjustment.validFrom,
					validTo: adjustment.validTo
				}));
			return {
				displayName: actor.displayName || null,
				localDate: localDay,
				weekStart: week0.weekStart,
				tasks,
				goal: { target: week0.inputs.goal },
				blocksPending: ['block2', 'block3'],
				session,
				adjustments
			};
		},

		// ------------------------------------------------------------------
		// H-305 · fin de capítulo, noticing C-07 y “Spot it”
		// ------------------------------------------------------------------

		async listFinishedChapterIds(learnerId) {
			if (typeof learnerId !== 'string' || !PLANNING_UUID_PATTERN.test(learnerId)) {
				throw new PlanningRuleError('invalid_learner_id');
			}
			const finishes = await learner.listChapterFinishes(learnerId);
			return finishes.map((finish) => finish.chapterId);
		},

		async getReaderChapterFrames(learnerId, chapterId) {
			if (typeof learnerId !== 'string' || !PLANNING_UUID_PATTERN.test(learnerId)) {
				throw new PlanningRuleError('invalid_learner_id');
			}
			const chapter = typeof chapterId === 'string' ? chapterId.trim() : '';
			if (!PLANNING_UUID_PATTERN.test(chapter)) {
				return { chapterFinished: false, spotIt: [] };
			}
			const finishes = await learner.listChapterFinishes(learnerId);
			const found = finishes.find((finish) => finish.chapterId === chapter);
			return found
				? { chapterFinished: true, spotIt: found.frames }
				: { chapterFinished: false, spotIt: [] };
		},

		/**
		 * H-305: termina un capítulo (dueño; la pertenencia la valida content al
		 * detectar). Detecta marcos en el pasaje, filtra desbloqueados y sin
		 * sembrar (RN-93) y los notifica (`noticed`, contexto book, sin
		 * produced_*; todos los elegibles). Idempotente: si ya terminó, devuelve
		 * el snapshot guardado sin re-detectar. `null` no: lanza
		 * `chapter_not_found`/`c07_unavailable`.
		 */
		async completeChapter(learnerId, chapterId, options) {
			if (typeof learnerId !== 'string' || !PLANNING_UUID_PATTERN.test(learnerId)) {
				throw new PlanningRuleError('invalid_learner_id');
			}
			if (!framesGateway) throw new PlanningRuleError('c07_unavailable');
			const chapter = typeof chapterId === 'string' ? chapterId.trim() : '';
			if (!PLANNING_UUID_PATTERN.test(chapter)) {
				throw new PlanningRuleError('chapter_not_found');
			}
			const at = options?.now ?? clock.now();
			const finishes = await learner.listChapterFinishes(learnerId);
			const existing = finishes.find((finish) => finish.chapterId === chapter);
			if (existing) {
				return {
					chapterFinished: true as const,
					alreadyFinished: true,
					spotIt: existing.frames,
					noticedItemIds: [] as string[]
				};
			}
			let catalog: PlanningC07Catalog;
			let detected: PlanningDetectedFrame[] | null;
			try {
				[catalog, detected] = await Promise.all([
					framesGateway.catalog(),
					framesGateway.detectInChapter(learnerId, chapter)
				]);
			} catch {
				throw new PlanningRuleError('c07_unavailable');
			}
			if (detected === null) throw new PlanningRuleError('chapter_not_found');
			const items = await learner.listLearnerItems(learnerId);
			const itemBySense = new Map<string, PlanningLearnerItem>();
			for (const item of items) if (item.senseId) itemBySense.set(item.senseId, item);
			const frameBySense = new Map(catalog.frames.map((frame) => [frame.senseId, frame]));
			const wave1ByFunction = c07Wave1ByFunction(catalog);
			const seenFrames = new Set<string>();
			const eligible: Array<{ frame: PlanningC07Frame; detected: PlanningDetectedFrame }> = [];
			for (const entry of detected) {
				if (seenFrames.has(entry.frameId)) continue;
				seenFrames.add(entry.frameId);
				const frame = frameBySense.get(entry.senseId);
				if (!frame) continue;
				// “Sin sembrar”: no existe LearnerItem para ese marco (cualquier estado).
				if (itemBySense.has(frame.senseId)) continue;
				// RN-93: ola 2 solo con los 2 marcos de ola 1 en produced_free+.
				if (!c07FrameUnlocked(frame, wave1ByFunction, itemBySense)) continue;
				eligible.push({ frame, detected: entry });
			}
			eligible.sort((a, b) => a.frame.seedOrder - b.frame.seedOrder);
			const frames: PlanningFinishFrameInput[] = eligible.map(({ frame, detected: entry }) => ({
				frameId: frame.frameId,
				senseId: frame.senseId,
				functionId: frame.functionId,
				functionLabel: frame.functionLabel,
				phrase: entry.phrase,
				match: { start: entry.match.start, end: entry.match.end },
				wave: frame.wave
			}));
			let result: { alreadyFinished: boolean; frames: PlanningSpotItFrame[]; noticedItemIds: string[] };
			try {
				result = await learner.finishChapter(learnerId, { chapterId: chapter, frames, now: at });
			} catch {
				throw new PlanningRuleError('chapter_not_found');
			}
			return {
				chapterFinished: true as const,
				alreadyFinished: result.alreadyFinished,
				spotIt: result.frames,
				noticedItemIds: result.noticedItemIds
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
					const view = await buildFirstEncounterView(
						actor.userId,
						turn.senseId,
						turn.learnerItemId,
						catalog
					);
					if (!view) continue;
					if (!firstEncounterView) firstEncounterView = view;
					firstEncounterRemaining += 1;
				}
			}
			const pendingFirstEncounters =
				reviewRemaining > 0
					? queue.firstEncounters.filter((turn) => turn.learnerItemId !== null).length
					: firstEncounterRemaining;
			// H-305: nuevos C-07 sin practicar hoy (se sirven como actividad
			// `noticed` después de repasos y FirstEncounter; nunca como FE).
			const c07Unserved = queue.newItems.filter(
				(entry): entry is QueueC07NewItem =>
					'itemType' in entry &&
					(entry.itemType === 'frame' || entry.itemType === 'structure') &&
					entry.unserved
			);
			const c07Turn =
				reviewRemaining === 0 && firstEncounterView === null ? (c07Unserved[0] ?? null) : null;
			const remaining = reviewRemaining + pendingFirstEncounters + c07Unserved.length;
			// H-207: attemptsToday cuenta también los primeros encuentros completados hoy.
			const attemptsToday = logs.length + new Set(doneIds).size;
			const total = Math.max(1, attemptsToday + remaining);
			const sessionClosed = session.closedAt !== null;
			const noTurns =
				reviewRemaining === 0 && firstEncounterView === null && c07Turn === null;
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
				const quickRound = await quickRoundFor(
					actor.userId,
					localDay,
					profile.timezone,
					doneIds,
					catalog
				);
				const practised = await practisedToday(
					actor.userId,
					localDay,
					profile.timezone,
					catalog
				);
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
						practised,
						chunkChoices: movedUp.map((item) => ({ id: item.itemId, label: item.label })),
						chosenChunkId: session.oneChunkItemId,
						tomorrow: null,
						capReached,
						pendingEvaluation: 0,
						quickRound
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
			// H-305: turno nuevo C-07 (marco/estructura en `noticed`; actividad MC
			// de reconocimiento, sin FirstEncounter; online en H-305).
			if (c07Turn) {
				return {
					phase: 'activity',
					sessionClosed: false,
					progress: { current: Math.min(total, attemptsToday + 1), total },
					minutesLeft: Math.max(0, Math.ceil((capSeconds - elapsedSeconds) / 60)),
					cap,
					turn: {
						learnerItemId: c07Turn.learnerItemId,
						senseId: c07Turn.senseId,
						itemType: c07Turn.itemType,
						structureId: c07Turn.structureId,
						masteryState: 'noticed',
						track: 'receptive',
						family: 'recognition',
						alsoReviewReceptive: false
					},
					firstEncounter: null,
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
						practised: [],
						chunkChoices: [],
						chosenChunkId: session.oneChunkItemId,
						tomorrow: null,
						capReached,
						pendingEvaluation: 0,
						quickRound: []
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
					// H-304: FirstEncounter de captura es online; el plan offline solo PHaVE/C-08.
					if (!catalog.some((candidate) => candidate.senseId === turn.senseId)) continue;
					const view = await buildFirstEncounterView(
						actor.userId,
						turn.senseId,
						turn.learnerItemId,
						catalog
					);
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
		 * H-311 · ronda rápida: valida que el ítem sea nuevo de hoy (primer
		 * encuentro hoy), compara la respuesta con los lemas aceptados del hueco
		 * (`nowYou`, misma regla que H-207) y guarda el Attempt sin FSRS.
		 */
		async submitQuickRound(actor, input, options) {
			ensureAllowed(actor, 'learner.data.write');
			const window = await ensureWindow(actor.userId);
			if (!window) throw new PlanningRuleError('plan_not_ready');
			const now = options?.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			const range = localDayRange(localDay, profile.timezone);
			const doneIds = await learner.listFirstEncounterItemIds(actor.userId, range);
			const learnerItemId = typeof input?.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
			const attemptId = typeof input?.attemptId === 'string' ? input.attemptId.trim() : '';
			if (!learnerItemId || !doneIds.includes(learnerItemId)) {
				throw new PlanningRuleError('item_not_found');
			}
			if (!attemptId) throw new PlanningRuleError('invalid_attempt');
			const items = await learner.listLearnerItems(actor.userId);
			const item = items.find((candidate) => candidate.id === learnerItemId);
			if (!item || !item.senseId) throw new PlanningRuleError('item_not_found');
			const catalog = await loadPhaveCatalog();
			const view = await buildFirstEncounterView(actor.userId, item.senseId, item.id, catalog);
			if (!view) throw new PlanningRuleError('item_not_found');
			const normalize = (value: string) =>
				value
					.toLowerCase()
					.replace(/[^a-z0-9']+/g, ' ')
					.trim();
			const answer = normalize(typeof input.answer === 'string' ? input.answer : '');
			const accepted = view.nowYou.acceptedLemmas
				.map((lemma) => normalize(lemma))
				.filter((lemma) => lemma.length > 0);
			const variants = accepted.map((lemma) => {
				const tokens = lemma.split(' ').filter(Boolean);
				return view.nowYou.gap === 'verb_only' && tokens.length > 1
					? (tokens[0] ?? lemma)
					: lemma;
			});
			const correct =
				answer.length > 0 &&
				variants.some(
					(variant) => answer === variant || ` ${answer} `.includes(` ${variant} `)
				);
			const first = view.nowYou.acceptedLemmas[0] ?? '';
			const firstTokens = first.trim().split(/\s+/);
			const expected =
				view.nowYou.gap === 'verb_only' && firstTokens.length > 1
					? (firstTokens[0] ?? first)
					: first;
			const saved = await learner.recordQuickRound(actor.userId, {
				attemptId,
				learnerItemId: item.id,
				answer: typeof input.answer === 'string' ? input.answer : '',
				correct,
				occurredAt: now
			});
			return { correct, expected, duplicate: saved.duplicate };
		},

		/**
		 * H-207 (CU-31; primer-encuentro.md §5.2/§5.4): `Report a problem` de una
		 * ficha C-08. Marca `reported` vía content (idempotente; no la borra) y,
		 * solo en el primer reporte, audita `content.encounter_reported` sin PII
		 * (actor = aprendiz, sujeto = ficha; detalles solo con ids internos).
		 * No crea Attempt ni cambia el `LearnerItem` (sigue `captured` pero la
		 * cola/sesión ya no lo sirven ni lo vuelven a sembrar).
		 */
		async completeFirstEncounter(actor, input) {
			ensureAllowed(actor, 'learner.data.write');
			const now = input.now ?? clock.now();
			const profile = await learner.getProfile(actor.userId);
			const localDay = localDateInTimezone(now, profile.timezone);
			const queue = await computeAndSeedQueue(actor.userId, now, profile);
			const items = await learner.listLearnerItems(actor.userId);
			const item = items.find((candidate) => candidate.id === input.learnerItemId);
			if (!item) throw new PlanningRuleError('item_not_found');
			if (item.masteryState !== 'captured') {
				throw new PlanningRuleError('invalid_state_transition');
			}
			const used =
				queue.newItems.length + enteredCaptureToday(items, localDay, profile.timezone);
			// H-304 §6.5: el pending RN-01 es solo del FirstEncounter de CAPTURA.
			// PHaVE/H-207 intacto (su tope 4/día ya lo aplica la cola) y C-07/H-305
			// tampoco pasan por aquí.
			const full = item.origin === 'capture' && used >= effectiveMaxNew(profile);
			const pendingFor = full ? isoDateAddDays(localDay, 1) : null;
			const outcome = await learner.recordFirstEncounter(actor.userId, {
				attemptId: input.attemptId,
				learnerItemId: input.learnerItemId,
				nowYou: input.nowYou,
				nowYouAttempts: input.nowYouAttempts,
				copied: input.copied,
				personalSentence: input.personalSentence ?? null,
				latencyMs: input.latencyMs ?? null,
				...(pendingFor ? { pendingFor } : {}),
				now
			});
			return {
				pendingTomorrow: outcome.pendingTomorrow,
				pendingFor: outcome.pendingFor,
				duplicate: outcome.duplicate
			};
		},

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
			if (senseId === null) {
				return { reported: false, changed: false, senseId, cardId: null };
			}
			const catalog = await loadPhaveCatalog();
			const entry = catalog.find((sense) => sense.senseId === senseId);
			if (!entry && captureCardsGateway) {
				// H-304: report de ficha de captura (solo compartida AI; mínima →
				// not_found). Deja de mostrarse/sembrarse; auditoría sin PII.
				const wasReported = await captureCardsGateway.isReported(senseId);
				const result = await captureCardsGateway.report(actor.userId, senseId);
				if (result.status !== 'reported') {
					return { reported: false, changed: false, senseId, cardId: null };
				}
				if (!wasReported && auditGateway) {
					await auditGateway.recordEncounterReported({
						actorId: actor.userId,
						learnerId: actor.userId,
						senseId,
						cardId: null
					});
				}
				return { reported: true, changed: !wasReported, senseId, cardId: null };
			}
			if (!phaveGateway) {
				return { reported: false, changed: false, senseId, cardId: null };
			}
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
