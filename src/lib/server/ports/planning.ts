/**
 * Puertos del módulo planning (H-108). Interfaces puras: no implementan nada
 * ni importan infrastructure, db ni rutas. El composition root
 * (`src/lib/server/auth/planning.ts`) los cablea con Drizzle, el contenido de
 * `content/` y las APIs de application de assessment y learner.
 */
import type {
	GuardApplication,
	PlanInputsSnapshot,
	PlanSlot,
	Skill,
	WritingGenre
} from '../modules/planning/domain/plan';

/** Estimación por destreza que planning consume de assessment (H-108). */
export interface PlanningEstimateRecord {
	mean: number;
	lo: number;
	hi: number;
	provisional: boolean;
	source: string;
	modelVersion?: string;
	computedAt?: string;
}

/** Datos de la evaluación inicial que planning necesita (H-106/H-107). */
export interface PlanningPlacementInfo {
	vocabulary: { range: { lo: number; hi: number }; reliable: boolean } | null;
	phaveBand: number | null;
}

/** Estado del bloque 1 tal y como lo expone assessment. */
export interface PlanningBlockStatus {
	blockOneComplete: boolean;
	nextStep: 'profile' | 'vocab' | 'stage1' | 'result' | 'today' | null;
}

export interface PlanningAssessmentGateway {
	getEstimates(learnerId: string): Promise<Record<Skill, PlanningEstimateRecord> | null>;
	getPlacementInfo(learnerId: string): Promise<PlanningPlacementInfo | null>;
	getBlockStatus(learnerId: string): Promise<PlanningBlockStatus>;
}

/** Perfil/metas de H-105 que planning consume de learner. */
export interface PlanningProfileRecord {
	sessionTargetMinutes: number;
	sessionsPerWeek: number;
	sessionDays: number[];
	timezone: string;
	examDate: string | null;
	horizonMonths: number;
	/** H-202: tope RN-01 de nuevos/día (≤ 10) y ritmo del núcleo PHaVE (min(ritmo, mitad)). */
	newItemsPerDay: number;
	corePacePerDay: number;
}

/** Estado de dominio del ítem (copia estructural; planning no importa learner/domain). */
export type PlanningMasteryState =
	| 'captured'
	| 'noticed'
	| 'recognized'
	| 'produced_cued'
	| 'produced_free'
	| 'transferred';

export type PlanningTrack = 'receptive' | 'productive';

/** Tarjeta FSRS tal como la expone learner (JSONB con fechas ISO). */
export interface PlanningStoredCard {
	dueAt: string;
	lastReviewAt: string | null;
	state: number;
	stability: number;
	difficulty: number;
	reps: number;
}

/** Ítem del aprendiz que la cola/sesión necesita (H-202/H-204). */
export interface PlanningLearnerItem {
	id: string;
	senseId: string | null;
	structureId: string | null;
	masteryState: PlanningMasteryState;
	receptiveFsrs: PlanningStoredCard | null;
	productiveFsrs: PlanningStoredCard | null;
	advanceDays: string[];
	origin: string;
	createdAt: string;
}

/** Intento calificado de hoy (para el cierre: ítems que subieron de estado). */
export interface PlanningReviewLogEntry {
	learnerItemId: string;
	stateBefore: PlanningMasteryState;
	stateAfter: PlanningMasteryState;
	track: PlanningTrack;
	grade: string;
	reviewedAt: string;
}

export interface PlanningLearnerGateway {
	getProfile(learnerId: string): Promise<PlanningProfileRecord>;
	/** H-202: todos los LearnerItem del aprendiz (para vencidos y siembra). */
	listLearnerItems(learnerId: string): Promise<PlanningLearnerItem[]>;
	/** H-202: ítems con algún intento pending_evaluation (se excluyen de la cola). */
	listPendingEvaluationItemIds(learnerId: string): Promise<string[]>;
	/** H-202: siembra una acepción del núcleo en `captured` (origin core). */
	seedCapturedItem(
		learnerId: string,
		input: { senseId: string; origin: 'core'; now: Date }
	): Promise<{ id: string; created: boolean }>;
	/** H-204: review_logs del aprendiz en un rango (cierre: subieron hoy). */
	listReviewLogs(
		learnerId: string,
		filter: { from: Date; to: Date }
	): Promise<PlanningReviewLogEntry[]>;
	/** H-207 / RN-01: learnerItemIds con intento `first_encounter` completado en el rango. */
	listFirstEncounterItemIds(
		learnerId: string,
		filter: { from: Date; to: Date }
	): Promise<string[]>;
	/** H-311: learnerItemIds ya respondidos en la ronda rápida del rango. */
	listQuickRoundItemIds(learnerId: string, filter: { from: Date; to: Date }): Promise<string[]>;
	/** H-311: guarda el Attempt de la ronda rápida sin ReviewLog ni FSRS. */
	recordQuickRound(
		learnerId: string,
		input: {
			attemptId: string;
			learnerItemId: string;
			answer: string;
			correct: boolean;
			occurredAt?: Date;
		}
	): Promise<{ attemptId: string; duplicate: boolean }>;
	// --- H-305 · fin de capítulo / noticing C-07 / fallback ---
	/** Capítulos terminados del aprendiz (solo los suyos), con snapshot Spot it. */
	listChapterFinishes(learnerId: string): Promise<PlanningChapterFinish[]>;
	/** Fin de capítulo idempotente; crea `noticed`+contextos book y snapshot (learner). */
	finishChapter(
		learnerId: string,
		input: {
			chapterId: string;
			frames: PlanningFinishFrameInput[];
			now?: Date;
		}
	): Promise<{ alreadyFinished: boolean; frames: PlanningSpotItFrame[]; noticedItemIds: string[] }>;
	/** Fallback 7 días: siembra un nuevo C-07 (`noticed`, contexto `authentic` de ejemplo). */
	seedNoticedC07(
		learnerId: string,
		input: {
			senseId?: string | null;
			structureId?: string | null;
			contextText: string;
			contextSource: string;
			/** Reloj inyectado (tests/fallback): fecha de creación del ítem/contexto. */
			now?: Date;
		}
	): Promise<{ createdItemIds: string[] }>;
	/** Ids de LearnerItem con contexto `book` (noticing C-07 vs fallback seed_order). */
	listBookContextItemIds(learnerId: string): Promise<string[]>;
	// --- H-304 · primeros encuentros de captura y RN-01 pending ---
	listPendingFirstEncounterItemIds(learnerId: string): Promise<string[]>;
	/** H-304: completa el FirstEncounter (deferred si `pendingFor` viene). */
	recordFirstEncounter(
		learnerId: string,
		input: {
			attemptId: string;
			learnerItemId: string;
			nowYou: string;
			nowYouAttempts: 1 | 2 | 3;
			copied: boolean;
			personalSentence?: string | null;
			latencyMs?: number | null;
			pendingFor?: string | null;
			now?: Date;
		}
	): Promise<{
		duplicate: boolean;
		pendingTomorrow: boolean;
		pendingFor: string | null;
		item: { id: string; masteryState: string };
	}>;
	/** H-304: promueve pending con `pending_for <= localDay` hasta `maxCount`. */
	promotePendingFirstEncounters(
		learnerId: string,
		input: { localDay: string; maxCount: number; now?: Date }
	): Promise<{ promoted: number }>;
}

/** H-305 · marco notificado en un capítulo (snapshot Spot it; `phrase` privada). */
export interface PlanningSpotItFrame {
	frameId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	phrase: string;
	match: { start: number; end: number };
	wave: 1 | 2;
	noticedAt: string;
}

export interface PlanningFinishFrameInput {
	frameId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	phrase: string;
	match: { start: number; end: number };
	wave: 1 | 2;
}

export interface PlanningChapterFinish {
	chapterId: string;
	finishedAt: string;
	frames: PlanningSpotItFrame[];
}

/** H-305 · catálogo C-07 (content `getContent().c07.catalog()`). */
export interface PlanningC07Frame {
	/** `fr-…` (id C-07; no UUID). */
	frameId: string;
	itemId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	use: string[];
	register: string[];
	example: string;
	detect: string | null;
	structureCode: string | null;
	/** Texto del marco (lemma/frame del catálogo). */
	label: string;
}

export interface PlanningC07Structure {
	structureId: string;
	code: string;
	name: string;
	group: 1 | 2 | 3 | 4;
	seedOrder: number;
	layer: 'cohesion' | null;
	checkMode: 'llm' | null;
	patternId: string | null;
	detect: string | null;
	frames: string[];
	register: string[];
	cefrLevel: string;
	examples: string[];
	alsoIn: string[];
	commonError: string;
}

export interface PlanningC07Catalog {
	frames: PlanningC07Frame[];
	structures: PlanningC07Structure[];
}

/** Marco detectado en el pasaje por content (`detectInChapter`; sin filtrar elegibilidad). */
export interface PlanningDetectedFrame {
	frameId: string;
	itemId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	functionOrder: number;
	seedOrder: number;
	wave: 1 | 2;
	phrase: string;
	match: { start: number; end: number };
	matchedText: string;
}

/** H-305 · puerto content→planning para C-07 (catálogo + detección en el pasaje del dueño). */
export interface PlanningFramesGateway {
	catalog(): Promise<PlanningC07Catalog>;
	/** `null` si el capítulo no existe o no es del aprendiz; solo marcos detectados. */
	detectInChapter(learnerId: string, chapterId: string): Promise<PlanningDetectedFrame[] | null>;
}

/** Catálogo PHaVE (content `getContent().phave.list()`), lo mínimo para la cola. */
export interface PlanningPhaveSense {
	senseId: string;
	lexicalItemId: string;
	verb: string;
	displayVerb: string;
	lemma: string;
	rank: number;
	sense: number;
	band: number;
	/** H-310: definición de la acepción (para «You already know»). */
	definition?: string | null;
	/** H-207: estado de la ficha C-08 (`reported` no se siembra ni se sirve). */
	encounterStatus?: 'unreviewed' | 'validated' | 'reported' | null;
	/** H-207: id de ficha C-08 (p. ej. PHV-001-1). */
	cardId?: string | null;
	/** H-207: aprendibilidad de la acepción (variantes de la ficha). */
	learnability?: 'directional' | 'aspectual' | 'idiomatic' | null;
}

/** Ficha C-08 tal como la expone content (`getContent().encounters.getBySenseId`). */
export interface PlanningEncounterCard {
	senseId: string;
	cardId: string;
	rank: number | null;
	sense: number | null;
	band: number | null;
	form: string;
	ipa: string | null;
	definition: string;
	definitionList: string | null;
	/** H-319: pauta explícita de la ficha C-08 si el contenido la aporta (opcional). */
	pattern?: string | null;
	usagePct: number | null;
	exampleContext: string | null;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	learnability: 'directional' | 'aspectual' | 'idiomatic' | null;
	nowYou: { sentence: string; gap: 'full' | 'verb_only'; acceptedLemmas: string[] };
	image: { key: string | null; alt: string | null; status: 'pending' | 'generated' | 'reported' } | null;
	audioKey: string | null;
	/** H-210: URL reproducible del MP3 (`/media/phave/{id}.mp3`); null si no hay audio. */
	audioUrl?: string | null;
	status: 'unreviewed' | 'validated' | 'reported';
	source: 'author' | 'ai';
	contentVersion: string;
}

/** H-304 · vista de FirstEncounter de captura que entrega el gateway app-root. */
export interface PlanningCaptureCard {
	senseId: string;
	form: string;
	ipa: string | null;
	definition: string;
	exampleOtherRegister: string | null;
	partners: string[];
	family: string[];
	metaphor: string | null;
	nowYou: { sentence: string; gap: 'full' | 'verb_only'; acceptedLemmas: string[] };
	bookSentence: string | null;
	exampleContext: string | null;
	cardSource: 'ai' | 'minimal';
	cardId: null;
	cardStatus: 'unreviewed' | 'validated' | null;
	generationState: 'ready' | 'minimal';
	minimalReason: 'no_consent' | 'reported' | 'llm_unavailable' | 'not_ready' | null;
	captureId: string | null;
}

/** H-304 · ficha de captura (compartida/mínima) y report (content-dev app root). */
export interface PlanningCaptureCardsGateway {
	getFirstEncounterCard(input: {
		learnerId: string;
		senseId: string;
		learnerItemId: string;
	}): Promise<PlanningCaptureCard | null>;
	isReported(senseId: string): Promise<boolean>;
	report(
		learnerId: string,
		senseId: string
	): Promise<{ status: 'reported' | 'not_found'; changed: boolean }>;
}

export interface PlanningPhaveGateway {
	loadCatalog(): Promise<PlanningPhaveSense[]>;
	/** H-207: true si content expone `encounters` (tabla 0008/API); si no, cola en modo H-204. */
	encountersAvailable(): Promise<boolean>;
	/** H-207: ficha de primer encuentro por senseId (null si no existe). */
	getEncounterCard(senseId: string): Promise<PlanningEncounterCard | null>;
	/** H-207: marca la ficha `reported` (content; idempotente). */
	reportEncounter(
		senseId: string,
		input: { actorId: string }
	): Promise<{ status: 'reported' | 'not_found' }>;
}

/**
 * H-207: auditoría del reporte de una ficha (`content.encounter_reported`, sin
 * PII). La escribe la ruta `?/report` de la app a través de identity
 * (`public.audit_log`); planning no toca tablas de identity.
 */
export interface PlanningAuditGateway {
	recordEncounterReported(input: {
		actorId: string;
		learnerId: string;
		senseId: string;
		cardId: string | null;
	}): Promise<void>;
}

/** Fila de `planning.practice_sessions` (H-204; una por aprendiz y día local). */
export interface PracticeSessionRecord {
	id: string;
	learnerId: string;
	localDay: string;
	startedAt: string;
	lastActiveAt: string;
	reviewFinishedAt: string | null;
	closedAt: string | null;
	oneChunkItemId: string | null;
	createdAt: string;
}

export interface PracticeSessionPatch {
	reviewFinishedAt?: string | null;
	closedAt?: string | null;
	oneChunkItemId?: string | null;
	lastActiveAt?: string;
}

export interface PlanningScoreBandRecord {
	skill: Skill;
	min: number;
	max: number;
	focus: string;
	parts: number[];
}

export interface PlanningGuidedTaskRecord {
	id: string;
	skill: Skill;
	title: string;
	instructions: string;
	reflectionPrompt: string;
	minutes: number | null;
	examPart: number | null;
}

export interface PlanningContentGateway {
	loadScoreBands(): Promise<PlanningScoreBandRecord[]>;
	loadGuidedTasks(): Promise<Partial<Record<string, PlanningGuidedTaskRecord[]>>>;
}

/** Fila de `planning.plan_snapshots` mapeada a dominio. */
export interface PlanSnapshotRecord {
	id: string;
	learnerId: string;
	weekStart: string;
	version: number;
	status: 'provisional' | 'validated';
	algorithmVersion: 'plan-v1';
	inputs: PlanInputsSnapshot;
	allocation: Record<Skill, number>;
	slots: PlanSlot[];
	writingGenre: WritingGenre;
	guardsApplied: GuardApplication[];
	explanations: string[];
	createdAt: string;
	/**
	 * H-205: `server_seq` global (trigger 0010); cursor de pull. Opcional porque
	 * los registros construidos en memoria antes de insertar no lo conocen (la
	 * BD lo asigna); las lecturas del repositorio siempre lo traen.
	 */
	serverSeq?: number;
}

/** Fila de `planning.plan_adjustments` (capa 2; R1 solo lectura). */
export interface PlanAdjustmentRecord {
	id: string;
	learnerId: string;
	authorKind: 'ai_tutor' | 'learner';
	kind: string;
	skill: Skill | null;
	params: Record<string, unknown>;
	reason: string;
	validFrom: string;
	validTo: string | null;
	status: 'active' | 'expired' | 'superseded' | 'revoked';
}

/** H-611/H-701 · ajuste del tutor IA que se aplica (capa 2); `id` ya generado. */
export interface PlanAdjustmentWrite {
	id: string;
	learnerId: string;
	authorKind: 'ai_tutor' | 'learner';
	kind: 'weight' | 'focus' | 'pace' | 'exam_date' | 'task' | 'pin' | 'core' | 'pause';
	skill: Skill | null;
	params: Record<string, unknown>;
	reason: string;
	validFrom: string;
	validTo: string | null;
}

/** Fila de `planning.slot_completions` (Done + reflexión de Today). */
export interface SlotCompletionRecord {
	id: string;
	learnerId: string;
	planSnapshotId: string;
	slotKey: string;
	skill: Skill;
	kind: 'self_reported' | 'weekly_writing';
	reflection: string;
	completedAt: string;
}

export interface UpsertCompletionInput {
	id: string;
	learnerId: string;
	planSnapshotId: string;
	slotKey: string;
	skill: Skill;
	kind: 'self_reported' | 'weekly_writing';
	reflection: string;
	completedAt: string;
}

/** Conteos por tabla del borrado de datos de planning de un aprendiz (#190). */
export interface PlanningLearnerDeletion {
	planSnapshots: number;
	planAdjustments: number;
	slotCompletions: number;
	practiceSessions: number;
}

export interface PlanningRepository {
	findLatestSnapshot(learnerId: string, weekStart: string): Promise<PlanSnapshotRecord | null>;
	listSnapshotsForWeeks(learnerId: string, weekStarts: string[]): Promise<PlanSnapshotRecord[]>;
	/** H-205 pull: snapshots con `server_seq > cursor`, orden ascendente por `server_seq`. */
	listSnapshotsSince(learnerId: string, cursor: number, limit: number): Promise<PlanSnapshotRecord[]>;
	insertSnapshotIfAbsent(record: PlanSnapshotRecord): Promise<boolean>;
	/**
	 * H-611/H-701: ajustes activos que solapan la semana que empieza en
	 * `onDate` (un ajuste que empieza o vence a mitad de semana cuenta para
	 * esa semana; plan-v1 es semanal).
	 */
	listActiveAdjustments(learnerId: string, onDate: string): Promise<PlanAdjustmentRecord[]>;
	/** H-611: todos los ajustes del aprendiz (para H-612/H-701). */
	listAdjustments(learnerId: string): Promise<PlanAdjustmentRecord[]>;
	/** H-701: marca `expired` los activos con `validTo < onDate` (RN-32). */
	expireAdjustments(learnerId: string, onDate: string): Promise<PlanAdjustmentRecord[]>;
	/**
	 * H-611: reemplaza el ajuste activo del mismo `(kind, skill)` por uno nuevo
	 * (capa 2; `superseded_by`) en una transacción. Un ajuste por tipo/destreza.
	 */
	replaceActiveAdjustment(input: PlanAdjustmentWrite): Promise<PlanAdjustmentRecord>;
	/** H-611: revierte un ajuste recién insertado si el recálculo del plan falla. */
	revokeAdjustment(id: string): Promise<void>;
	listCompletions(learnerId: string, planSnapshotId: string): Promise<SlotCompletionRecord[]>;
	upsertCompletion(input: UpsertCompletionInput): Promise<SlotCompletionRecord>;
	/**
	 * #190 (reset de progreso del aprendiz): borra en una transacción las
	 * completions, los ajustes y los snapshots del plan del aprendiz. Solo toca
	 * las tablas de planning; devuelve conteos.
	 */
	deleteAllForLearner(learnerId: string): Promise<PlanningLearnerDeletion>;

	/** H-204: sesión de práctica del aprendiz para un día local. */
	findPracticeSession(learnerId: string, localDay: string): Promise<PracticeSessionRecord | null>;
	/** H-204: crea la sesión del día si no existe (idempotente por learner+local_day). */
	createPracticeSessionIfAbsent(input: {
		id: string;
		learnerId: string;
		localDay: string;
		startedAt: string;
		createdAt: string;
	}): Promise<PracticeSessionRecord>;
	/** H-204: actualiza review_finished_at / closed_at / one_chunk_item_id / last_active_at. */
	updatePracticeSession(
		learnerId: string,
		localDay: string,
		patch: PracticeSessionPatch
	): Promise<PracticeSessionRecord | null>;
}

export interface PlanningClock {
	now(): Date;
}

export interface PlanningIdGenerator {
	next(): string;
}
