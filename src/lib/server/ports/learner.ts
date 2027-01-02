/**
 * Puertos del módulo learner (H-102, H-105). Interfaces sin implementación:
 * no importan infrastructure, adapters, db ni rutas.
 */
import type { StoredFsrsCard } from '../../shared/fsrs/scheduling';
import type {
	ConsecutiveAgain,
	ItemOrigin,
	MasteryState,
	RepertoireCounts
} from '../modules/learner/domain/learner';
import type {
	SelfAssessmentLevel,
	SelfAssessmentPrior,
	SelfAssessmentRecord,
	SelfAssessmentSkill
} from '../modules/learner/domain/self-assessment';
import type { SpeechLocale } from '../modules/learner/domain/profile';
import type { CaptureTriageFinal, ContextKind } from '../modules/learner/domain/contexts';

/** Fila de `learner.profiles` (incluye las columnas extra de R1 documentadas en el schema). */
export interface LearnerProfileRecord {
	learnerId: string;
	timezone: string;
	sessionTargetMinutes: number;
	newItemsPerDay: number;
	corePacePerDay: number;
	speechLocale: SpeechLocale;
	sessionsPerWeek: number;
	sessionDays: number[];
	examDate: string | null;
	horizonMonths: number;
	interests: string[];
	selfAssessment: SelfAssessmentRecord | null;
	updatedAt: Date;
}

/** Fila de `learner.learner_items` con las dos pistas FSRS. */
export interface LearnerItemRecord {
	id: string;
	learnerId: string;
	senseId: string | null;
	structureId: string | null;
	masteryState: MasteryState;
	receptiveFsrs: StoredFsrsCard | null;
	productiveFsrs: StoredFsrsCard | null;
	advanceDays: string[];
	consecutiveAgain: ConsecutiveAgain;
	origin: ItemOrigin;
	/** H-303: captura que creó el ítem (null si preexistía); interno. */
	captureId: string | null;
	/** Punto 55/51: retirado de la cola/repaso (historial intacto). */
	retiredAt?: Date | null;
	version: number;
	createdAt: Date;
	updatedAt: Date;
	/** H-205: `server_seq` global (trigger 0010); cursor de pull. */
	serverSeq: number;
}

export interface NewLearnerItemInput {
	id: string;
	learnerId: string;
	senseId: string | null;
	structureId: string | null;
	masteryState: MasteryState;
	receptiveFsrs: StoredFsrsCard | null;
	productiveFsrs: StoredFsrsCard | null;
	advanceDays: string[];
	consecutiveAgain: ConsecutiveAgain;
	origin: ItemOrigin;
	/** H-303: captura que crea el ítem (solo `applyCaptureTriage` la fija). */
	captureId?: string | null;
	version: number;
	createdAt: Date;
	updatedAt: Date;
}

export interface InsertLearnerItemsResult {
	created: LearnerItemRecord[];
	skipped: Array<{ senseId: string | null; structureId: string | null }>;
}

export interface LearnerItemUpdate {
	masteryState: MasteryState;
	receptiveFsrs: StoredFsrsCard | null;
	productiveFsrs: StoredFsrsCard | null;
	advanceDays: string[];
	consecutiveAgain: ConsecutiveAgain;
	version: number;
	updatedAt: Date;
	/** H-802 · H-201/H-304: marca de promoción captured→noticed (RN-01 del día). */
	promotedAt?: Date | null;
}

export interface SelfAssessmentInstrument {
	version: string;
	instructions: string;
	scale: Array<{ value: number; label: string }>;
	descriptors: Array<{
		id: string;
		skill: SelfAssessmentSkill;
		level: SelfAssessmentLevel;
		text: string;
	}>;
	scoringRule: string;
}

/** Fuente de la autoevaluación: `content/placement/self-assessment.yaml` (C-01). */
export interface SelfAssessmentSource {
	load(): SelfAssessmentInstrument;
}

/** Conteos por tabla del borrado de datos de aprendizaje de un aprendiz (#190). */
export interface LearnerLearningDeletion {
	learnerItems: number;
	profiles: number;
	attempts: number;
	reviewLogs: number;
}

/** Familias que admite la columna `attempts.family` (srs.md §2; H-201/H-203/H-204). */
export type AttemptFamilyDb =
	| 'recognition'
	| 'cued_recall'
	| 'production'
	| 'free_production'
	| 'first_encounter'
	| 'self_reported';

/**
 * H-205 PR3: categorías del evaluador (srs.md §4.4; llm.md). El evaluador
 * devuelve una categoría y el servidor la mapea a nota.
 */
export type EvaluationCategory =
	| 'blocking_error'
	| 'minor_error'
	| 'correct'
	| 'correct_with_variation';

/** Veredicto de evaluación de un intento pending (fake en R1, LLM en R4). */
export interface AttemptEvaluation {
	category: EvaluationCategory;
	/** Solo `free_production`: uso correcto y no pedido (transferencia). */
	detected?: boolean;
	evaluator: string;
	version: string;
}

/**
 * Forma canónica de `attempts.result` (H-201). Para intentos deterministas:
 * hechos + nota calculada por `map-v1`; para pending:
 * `{ pendingEvaluation: true }` (sin ReviewLog ni FSRS); para evaluados:
 * hechos/nota + `evaluation` (categoría del evaluador; el replay usa la nota
 * de la categoría, no `map-v1`).
 */
export interface LearnerAttemptResult {
	correct?: boolean;
	grade?: 'again' | 'hard' | 'good' | 'easy' | null;
	latencyMs?: number | null;
	hintsUsed?: number;
	secondAttempt?: boolean;
	minorErrorAccepted?: boolean;
	detected?: boolean;
	pendingEvaluation?: boolean;
	mappingVersion?: string;
	// H-207 (primer encuentro): intento sin nota ni ReviewLog; la transición
	// captured→noticed y la tarjeta receptiva van en el mismo registro.
	firstEncounter?: boolean;
	/** H-311: ronda rápida al cierre; Attempt sin nota ni ReviewLog (FSRS intacto). */
	quickRound?: boolean;
	nowYouAttempts?: number;
	copied?: boolean;
	personalSentence?: string | null;
	stateBefore?: MasteryState;
	stateAfter?: MasteryState;
	/** H-304: FirstEncounter completado con RN-01 lleno (ítem sigue captured). */
	pendingTomorrow?: boolean;
	pendingFor?: string | null;
	/**
	 * H-205: el intento productivo revisó también la pista receptiva (ambas
	 * vencían). Se guarda true para que el replay §4 sea determinista; los
	 * intentos antiguos sin el campo se infieren por vencimiento.
	 */
	alsoReviewReceptive?: boolean;
	/** H-205 PR3: presente si el intento se evaluó (pending → nota por categoría). */
	evaluation?: AttemptEvaluation;
	/**
	 * H-702: intento de práctica de examen UoE (sin FSRS/ReviewLog). `score`
	 * 0–1 global; `rawScore`/`maxRawScore` en puntos del examen; `timed` y
	 * `countsForEstimate` quedan para H-704/H-107 (aún no conectados).
	 */
	uoePractice?: {
		taskId: string;
		part: number;
		score: number;
		rawScore: number;
		maxRawScore: number;
		timed: boolean;
		countsForEstimate: boolean;
		items: Array<{
			itemId: string;
			subskill: string;
			marks: number;
			maxMarks: number;
			score: number;
		}>;
	};
	/**
	 * H-801: intento de Listening auténtico (sin FSRS/ReviewLog). `countsForEstimate`
	 * queda false: H-704 aún no consume estos intentos y no se afirma lo contrario.
	 */
	listeningPractice?: {
		extractId: string;
		part: number;
		score: number;
		rawScore: number;
		maxRawScore: number;
		countsForEstimate: boolean;
		items: Array<{
			itemId: string;
			subskill: string;
			correct: boolean;
			selectedIndex: number;
			correctIndex: number;
		}>;
	};
}

export interface AttemptRecord {
	id: string;
	learnerId: string;
	learnerItemId: string | null;
	taskId: string | null;
	activityType: string;
	track: 'receptive' | 'productive' | null;
	examPart: string;
	subskillCodes: string[];
	verb: string;
	response: unknown;
	result: LearnerAttemptResult | null;
	occurredAt: Date;
	receivedAt: Date;
	examItemId: string | null;
	family: AttemptFamilyDb | null;
	clockSkew: boolean;
	serverSeq: number;
}

export interface NewLearnerAttempt {
	id: string;
	learnerId: string;
	learnerItemId: string | null;
	taskId: string | null;
	activityType: string;
	track: 'receptive' | 'productive' | null;
	examPart: string;
	subskillCodes: string[];
	verb: string;
	response: unknown;
	result: LearnerAttemptResult | null;
	occurredAt: Date;
	receivedAt: Date;
	examItemId: string | null;
	family: AttemptFamilyDb | null;
	clockSkew: boolean;
}

export interface ReviewLogRecord {
	id: string;
	attemptId: string;
	learnerItemId: string;
	track: 'receptive' | 'productive';
	grade: 'again' | 'hard' | 'good' | 'easy';
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	fsrsBefore: StoredFsrsCard | null;
	fsrsAfter: StoredFsrsCard;
	mappingVersion: string;
	paramsVersion: string;
	fsrsLibVersion: string;
	reviewedAt: Date;
}

/** Entrada de la transacción de H-201: intento + (ReviewLog y actualización del ítem) o solo intento (pending). */
export interface RecordAttemptTransactionInput {
	attempt: NewLearnerAttempt;
	reviewLog: ReviewLogRecord | null;
	itemUpdate: {
		learnerId: string;
		itemId: string;
		expectedVersion: number;
		update: LearnerItemUpdate;
	} | null;
}

export type RecordAttemptTransactionResult =
	| {
			status: 'recorded' | 'duplicate';
			attempt: AttemptRecord;
			reviewLog: ReviewLogRecord | null;
			item: LearnerItemRecord | null;
	  }
	| { status: 'stale' }
	| { status: 'conflict' };

/**
 * H-205 §4: inserta un intento y sustituye el estado del ítem y TODOS sus
 * ReviewLogs por los recalculados desde la siembra, en una transacción (CAS
 * por versión del ítem). Si el intento ya existía, no toca nada.
 */
export interface ReplayAttemptTransactionInput {
	attempt: NewLearnerAttempt;
	learnerId: string;
	itemId: string;
	expectedVersion: number;
	update: LearnerItemUpdate;
	reviewLogs: ReviewLogRecord[];
}

/**
 * H-205 PR3: evalúa un intento pending y recalcula su ítem en una transacción.
 * Actualiza `attempts.result` solo si sigue pending (idempotente), actualiza el
 * ítem con CAS y sustituye sus `review_logs` por los del replay.
 */
export interface EvaluateAttemptReplayInput {
	learnerId: string;
	attemptId: string;
	itemId: string;
	result: LearnerAttemptResult;
	expectedVersion: number;
	update: LearnerItemUpdate;
	reviewLogs: ReviewLogRecord[];
}

export interface AttemptListFilter {
	itemIds?: string[];
	/** H-702: filtra por `activity_type` (p. ej. `uoe_practice`). */
	activityTypes?: string[];
	/** Máximo de filas (por defecto 100; tope 500). */
	limit?: number;
}

export interface ReviewLogFilter {
	from?: Date;
	to?: Date;
	itemId?: string;
}

/** H-614 · evidencia agregada por acepción (solo cifras; sin PII). */
export interface LearnabilityEvidenceRow {
	senseId: string;
	students: number;
	productiveAttempts: number;
	firstTrySuccesses: number;
	itemsReachedWithCue: number;
	reviewsToWithCueTotal: number;
}

/** H-614 · lectura de la aprendibilidad vigente para las siembras futuras. */
export interface LearnabilityLookup {
	forSense(senseId: string): Promise<'directional' | 'aspectual' | 'idiomatic' | null>;
}

export interface LearnerRepository {
	findProfile(learnerId: string): Promise<LearnerProfileRecord | null>;
	upsertProfile(record: LearnerProfileRecord): Promise<LearnerProfileRecord>;
	findItemById(learnerId: string, id: string): Promise<LearnerItemRecord | null>;
	findItemBySense(learnerId: string, senseId: string): Promise<LearnerItemRecord | null>;
	findItemByStructure(
		learnerId: string,
		structureId: string
	): Promise<LearnerItemRecord | null>;
	listItems(learnerId: string): Promise<LearnerItemRecord[]>;
	/**
	 * H-206 · Repertoire: cuenta los `LearnerItem` del aprendiz por
	 * `mastery_state` (solo tabla `learner.learner_items`). Devuelve los seis
	 * estados, con 0 donde no haya ítems.
	 */
	countItemsByState(learnerId: string): Promise<RepertoireCounts>;
	/**
	 * Inserta en una transacción los ítems que aún no existan para el aprendiz
	 * (idempotente por learner+sentido o learner+estructura). Si una FK falla,
	 * no se crea ninguno.
	 */
	insertItemsIfAbsent(inputs: readonly NewLearnerItemInput[]): Promise<InsertLearnerItemsResult>;
	updateItem(
		learnerId: string,
		id: string,
		update: LearnerItemUpdate
	): Promise<LearnerItemRecord | null>;
	/**
	 * #190 (reset de progreso del aprendiz): borra en una transacción review_logs,
	 * attempts, ítems y perfil del aprendiz. Solo toca las tablas de learner.
	 */
	deleteAllForLearner(learnerId: string): Promise<LearnerLearningDeletion>;

	/**
	 * H-201: registra el intento y, si procede, su ReviewLog y la actualización
	 * del LearnerItem en UNA transacción. Idempotente por `attempt.id` (PK):
	 * si ya existe, no reaplica nada y devuelve `duplicate`; si existe con otro
	 * learner, `conflict`. `stale` = el ítem cambió de versión (conflicto de
	 * concurrencia): la transacción se revierte (no queda intento).
	 */
	recordAttempt(input: RecordAttemptTransactionInput): Promise<RecordAttemptTransactionResult>;
	/** H-205: intento + replay completo del ítem (review_logs sustituidos) en una transacción. */
	recordAttemptWithReplay(input: ReplayAttemptTransactionInput): Promise<RecordAttemptTransactionResult>;
	/**
	 * H-205 PR3: intentos `pending_evaluation` del aprendiz, en orden
	 * (`occurred_at`, `id`), para evaluarlos al sincronizar.
	 */
	listPendingAttempts(learnerId: string, limit: number): Promise<AttemptRecord[]>;
	/**
	 * H-205 PR3: pasa un intento pending a evaluado y aplica el replay §4 en una
	 * transacción. `stale` si el ítem cambió de versión o el intento ya no está
	 * pending (no toca nada).
	 */
	evaluateAttemptWithReplay(
		input: EvaluateAttemptReplayInput
	): Promise<RecordAttemptTransactionResult>;
	/** H-205 pull: ítems con `server_seq > cursor`, orden ascendente por `server_seq`. */
	listItemsSince(learnerId: string, cursor: number, limit: number): Promise<LearnerItemRecord[]>;
	/** H-205 pull: intentos con `server_seq > cursor`, orden ascendente por `server_seq`. */
	listAttemptsSince(learnerId: string, cursor: number, limit: number): Promise<AttemptRecord[]>;
	findAttemptById(
		learnerId: string,
		attemptId: string
	): Promise<{ attempt: AttemptRecord; reviewLog: ReviewLogRecord | null } | null>;
	listAttempts(learnerId: string, filter?: AttemptListFilter): Promise<AttemptRecord[]>;
	listReviewLogs(learnerId: string, filter?: ReviewLogFilter): Promise<ReviewLogRecord[]>;
	/** H-614 · agregado productivo por acepción (ReviewLogs productivos; sin PII). */
	learnabilityEvidence(): Promise<LearnabilityEvidenceRow[]>;
	/** H-202: ids de LearnerItem con algún intento `pending_evaluation` (se excluyen de la cola). */
	listPendingEvaluationItemIds(learnerId: string): Promise<string[]>;

	/**
	 * H-303 · aplica el triage confirmado de una captura en UNA transacción:
	 * ensure (`high_value`+sense → ítem existente o `captured` `origin:'capture'`
	 * + contexto `book`) o retiro (`book_only`/`low_frequency`/high sin sense:
	 * retira contexto y borra el ítem solo si lo creó esta captura, está
	 * `captured`, sin intentos y sin otra captura/contexto). Idempotente.
	 */
	applyCaptureTriage(
		learnerId: string,
		input: ApplyCaptureTriageRepoInput
	): Promise<CaptureTriageResult>;
	applyCaptureReview(
		learnerId: string,
		input: ApplyCaptureReviewRepoInput
	): Promise<ApplyCaptureReviewRepoResult>;
	changeCaptureMeaning(
		learnerId: string,
		input: ChangeCaptureMeaningRepoInput
	): Promise<ChangeCaptureMeaningRepoResult>;
	/** H-303 pull: contextos con `server_seq > cursor`, orden asc por `server_seq`. */
	listContextsSince(learnerId: string, cursor: number, limit: number): Promise<LearnerContextRecord[]>;

	// H-305 · fin de capítulo / noticing / siembra C-07
	findChapterFinish(learnerId: string, chapterId: string): Promise<ChapterFinishRecord | null>;
	listChapterFinishes(learnerId: string): Promise<ChapterFinishRecord[]>;
	/**
	 * Fin de capítulo idempotente en UNA transacción: si ya existe finish para
	 * (learner, chapter) lo devuelve sin cambios; si no, crea los `noticed` de
	 * los marcos dados (solo si no había ítem del sense) con su contexto `book`,
	 * inserta `chapter_finishes` con el snapshot de los realmente creados.
	 */
	finishChapterWithNoticing(
		learnerId: string,
		input: FinishChapterRepoInput
	): Promise<FinishChapterRepoResult>;
	/** H-305 fallback 7 días: crea ítems `noticed` C-07 con contexto `authentic` (idempotente por sense/structure). */
	seedNoticedC07(
		learnerId: string,
		inputs: readonly SeedNoticedC07RepoInput[]
	): Promise<{ createdItemIds: string[] }>;
	/** H-305: ids de LearnerItem con algún contexto `kind='book'` (noticing vs fallback). */
	listBookContextItemIds(learnerId: string): Promise<string[]>;

	// H-304 · RN-01 pending de primeros encuentros (0020)
	findPendingFirstEncounter(
		learnerId: string,
		learnerItemId: string
	): Promise<PendingFirstEncounterRecord | null>;
	listPendingFirstEncounters(learnerId: string): Promise<PendingFirstEncounterRecord[]>;
	/** Inserta la fila pending (idempotente por learner_item_id; devuelve la existente si ya estaba). */
	insertPendingFirstEncounter(
		input: PendingFirstEncounterInput
	): Promise<PendingFirstEncounterRecord>;
	deletePendingFirstEncounter(learnerId: string, learnerItemId: string): Promise<void>;
}

/** H-304: primer encuentro completado con RN-01 lleno; `pending_for` es día local. */
export interface PendingFirstEncounterRecord {
	learnerItemId: string;
	learnerId: string;
	attemptId: string;
	pendingFor: string;
	createdAt: Date;
}

export type PendingFirstEncounterInput = PendingFirstEncounterRecord;

// ---------------------------------------------------------------------------
// H-303 · contextos y triage de capturas
// ---------------------------------------------------------------------------

/** Fila de `learner.contexts` (modelo-datos §3.3). `book` es privada. */
export interface LearnerContextRecord {
	id: string;
	learnerId: string;
	learnerItemId: string;
	kind: ContextKind;
	text: string;
	source: string | null;
	createdAt: Date;
	serverSeq: number;
}

/**
 * H-303 · `applyCaptureTriage` ya validado/normalizado por la aplicación:
 * `contextText` = frase truncada ≤400 (null si la captura no tiene frase),
 * `newItemId`/`newContextId` = uuid v7 generados, `at` = ahora.
 * `learnerItemIdHint` = `captures.learner_item_id` actual (para que el retiro
 * idempotente encuentre un ítem conservado que ya no tiene contexto ni
 * `capture_id`); `itemReferencedByOtherCapture` = content vio otra captura
 * apuntando al ítem (nunca se borra).
 */
export interface ApplyCaptureTriageRepoInput {
	captureId: string;
	senseId: string | null;
	/** `null` = des-confirmar (sin triage final) con ítem/contexto → retiro. */
	triageFinal: CaptureTriageFinal | null;
	contextText: string | null;
	itemReferencedByOtherCapture: boolean;
	learnerItemIdHint: string | null;
	at: Date;
	newItemId: string;
	newContextId: string;
}

/**
 * Resultado de `applyCaptureTriage`:
 * - `learnerItemId`/`senseId`: ítem resuelto/conservado y su sense real (null
 *   si no hay ítem o se borró);
 * - `created`: esta llamada creó el ítem (`captured`, `origin:'capture'`);
 * - `contextAdded`: añadió un contexto `book` nuevo (dedupe por ítem+source);
 * - `removedItem`: borró el ítem (solo si lo creó esta captura, estaba
 *   `captured`, sin intentos y sin otra captura/contexto);
 * - `removedContext`: retiró el contexto `source=captureId` (incluido el
 *   cascada al borrar el ítem; false si ya no estaba).
 */
export interface CaptureTriageResult {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	contextAdded: boolean;
	removedItem: boolean;
	removedContext: boolean;
}

// ---------------------------------------------------------------------------
// Puntos 51/55 · Review/Don't review y cambio de significado (SRS)
// ---------------------------------------------------------------------------

export interface ApplyCaptureReviewRepoInput {
	captureId: string;
	reviewChoice: 'review' | 'skip';
	senseId: string | null;
	contextText: string | null;
	itemReferencedByOtherCapture: boolean;
	learnerItemIdHint: string | null;
	at: Date;
	newItemId: string;
	newContextId: string;
}

export interface ApplyCaptureReviewRepoResult {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	contextAdded: boolean;
	retiredItemId: string | null;
	shared: boolean;
	reset: boolean;
}

export interface ChangeCaptureMeaningRepoInput {
	captureId: string;
	senseId: string | null;
	contextText: string | null;
	previousSenseId: string | null;
	previousLearnerItemId: string | null;
	itemReferencedByOtherCapture: boolean;
	at: Date;
	newItemId: string;
	newContextId: string;
}

export interface ChangeCaptureMeaningRepoResult {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	reset: boolean;
	retiredItemId: string | null;
	shared: boolean;
	contextMoved: boolean;
}

// ---------------------------------------------------------------------------
// H-305 · fin de capítulo, noticing de marcos C-07 y siembra de nuevos C-07
// ---------------------------------------------------------------------------

/** Marco notificado en un capítulo (snapshot “Spot it”; `phrase` privada del dueño). */
export interface ChapterFinishFrame {
	frameId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	phrase: string;
	match: { start: number; end: number };
	wave: 1 | 2;
	noticedAt: string;
}

export interface ChapterFinishRecord {
	id: string;
	learnerId: string;
	chapterId: string;
	finishedAt: Date;
	frames: ChapterFinishFrame[];
}

/** Marco elegible para noticing (sin `noticedAt`; lo pone el repositorio). */
export interface ChapterFinishFrameInput {
	frameId: string;
	senseId: string;
	functionId: string;
	functionLabel: string;
	phrase: string;
	match: { start: number; end: number };
	wave: 1 | 2;
}

export interface FinishChapterRepoInput {
	finishId: string;
	chapterId: string;
	at: Date;
	frames: Array<
		ChapterFinishFrameInput & {
			itemId: string;
			receptiveFsrs: StoredFsrsCard;
			contextText: string;
			contextSource: string;
		}
	>;
}

export interface FinishChapterRepoResult {
	alreadyFinished: boolean;
	finish: ChapterFinishRecord;
	noticedItemIds: string[];
}

/** Siembra de un nuevo C-07 (fallback de 7 días): marco (`senseId`) o estructura (`structureId`). */
export interface SeedNoticedC07RepoInput {
	itemId: string;
	senseId: string | null;
	structureId: string | null;
	at: Date;
	receptiveFsrs: StoredFsrsCard;
	contextText: string;
	contextSource: string;
}

export interface Clock {
	now(): Date;
}

/** Generador de ids (UUID v7); lo implementa infrastructure. */
export interface IdGenerator {
	v7(now?: Date): string;
}

export type { SelfAssessmentPrior };
