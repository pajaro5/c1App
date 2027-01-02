/**
 * Casos de uso del módulo learner (H-102, H-105; CU-02b, CU-03, CU-14 base).
 *
 * - H-102: siembra `captured`, primer encuentro → `noticed` con tarjeta
 *   receptiva, éxito de reconocimiento en dos días locales → `recognized` con
 *   tarjeta productiva nueva (independiente), y siembra `recognized` desde la
 *   evaluación inicial (`origin=placement`) para H-106. FSRS en
 *   `src/lib/shared/fsrs` (FSRS-6, `fsrs-params-v1`).
 * - H-105: perfil/metas/autoevaluación en `learner.profiles`; los priors
 *   (182/172/162, σ15, peso bajo) se guardan en `self_assessment` JSONB; H-108
 *   los convertirá en `assessment.estimates` (deuda documentada).
 *
 * No conoce HTTP ni Drizzle: usa puertos. La autorización de datos del
 * aprendiz se decide con `authorize()` de identity (dueño de los datos).
 */
import { authorize, type Actor } from '../../identity/application/authorization';
import { AuthorizationError } from '../../identity/application/errors';
import {
	advanceOnSuccess,
	familyTrack,
	ZERO_CONSECUTIVE_AGAIN,
	type ConsecutiveAgain,
	type ItemOrigin,
	MASTERY_ORDER,
	type MasteryState,
	type ProgressionState,
	type RepertoireCounts,
	type Track
} from '../domain/learner';
import {
	applyAttemptProgression,
	gradeForEvaluation,
	isEvaluationCategory,
	isFamilyAllowedForState,
	isAttemptGrade,
	isGradeAllowedForFamily,
	practiceTrackForDueTracks,
	type AttemptGrade
} from '../domain/attempts';
import {
	isValidIsoDate,
	localDateInTimezone,
	localDayEndUtc,
	planHorizonEnd
} from '../domain/dates';
import {
	computeSelfAssessmentPriors,
	SELF_ASSESSMENT_DESCRIPTOR_COUNT,
	type SelfAssessmentPrior,
	type SelfAssessmentRecord,
	type SelfAssessmentSkill
} from '../domain/self-assessment';
import {
	DEFAULT_CORE_PACE_PER_DAY,
	DEFAULT_HORIZON_MONTHS,
	DEFAULT_NEW_ITEMS_PER_DAY,
	DEFAULT_SESSION_DAYS,
	DEFAULT_SESSION_TARGET_MINUTES,
	DEFAULT_SESSIONS_PER_WEEK,
	DEFAULT_SPEECH_LOCALE,
	DEFAULT_TIMEZONE,
	LEARNER_INTERESTS,
	isValidSessionTargetMinutes,
	isValidSpeechLocale,
	isValidTimeZone,
	normalizeInterests,
	type SpeechLocale
} from '../domain/profile';
import {
	isCaptureTriageFinal,
	truncateBookContextText,
	type CaptureTriageFinal,
	type ContextKind
} from '../domain/contexts';
import { LearnerRuleError } from './errors';
import type {
	AttemptListFilter,
	AttemptRecord,
	AttemptEvaluation,
	ChapterFinishFrame,
	ChapterFinishRecord,
	Clock,
	EvaluationCategory,
	IdGenerator,
	LearnerAttemptResult,
	LearnerContextRecord,
	LearnerItemRecord,
	LearnerItemUpdate,
	LearnerLearningDeletion,
	LearnabilityEvidenceRow,
	LearnabilityLookup,
	LearnerProfileRecord,
	LearnerRepository,
	NewLearnerAttempt,
	NewLearnerItemInput,
	PendingFirstEncounterRecord,
	ReviewLogFilter,
	ReviewLogRecord,
	SeedNoticedC07RepoInput,
	SelfAssessmentInstrument,
	SelfAssessmentSource
} from '../../../ports/learner';
import {
	FSRS_LIB_VERSION,
	FSRS_PARAMS_VERSION,
	applyLearnabilityDifficulty,
	newFsrsCard,
	reviewFsrsCard
} from '../../../../shared/fsrs/scheduling';
import type { StoredFsrsCard } from '../../../../shared/fsrs/scheduling';
import {
	MAPPING_VERSION,
	mapAttemptToGrade,
	type AttemptFacts,
	type MappingFamily
} from '../../../../shared/fsrs/mapping';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEED_ORIGINS = ['core', 'capture', 'tutor'] as const;
type SeedOrigin = (typeof SEED_ORIGINS)[number];

export interface LearnerItemView {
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
	version: number;
	createdAt: string;
	updatedAt: string;
}

export interface SelfAssessmentView {
	instrumentVersion: string;
	answers: Record<string, number>;
	priors: Record<SelfAssessmentSkill, SelfAssessmentPrior>;
	completedAt: string;
}

export interface LearnerProfileView {
	learnerId: string;
	/** ¿Existe fila en `learner.profiles`? (false = valores por defecto) */
	exists: boolean;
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
	selfAssessment: SelfAssessmentView | null;
	/** Fecha en la que acaba el horizonte del plan (RN-48): exam_date o hoy + horizon_months. */
	planHorizonEnd: string;
	updatedAt: string | null;
}

export interface SaveProfileInput {
	/** null = "I don't have a date yet"; 'YYYY-MM-DD' = fecha de examen. */
	examDate: string | null;
	sessionTargetMinutes: number;
	interests: readonly string[];
	/** H-412 · variedad de inglés (`en-US`|`en-GB`); si se omite, se conserva la guardada. */
	speechLocale?: SpeechLocale;
	/** Respuestas de la autoevaluación (id de descriptor → 1..4). Si se omite, se conserva la guardada. */
	selfAssessmentAnswers?: Record<string, unknown>;
}

export interface PlacementProfileStatus {
	/** true ⇔ hay fila en profiles Y autoevaluación completa (10 descriptores). */
	profileComplete: boolean;
	selfAssessmentComplete: boolean;
	examDate: string | null;
	horizonMonths: number;
}

export interface SeedCapturedInput {
	senseId?: string;
	structureId?: string;
	origin?: SeedOrigin;
	now?: Date;
}

// ---------------------------------------------------------------------------
// H-201 · intentos, map-v1, FSRS y estados (CU-14; srs.md §3–§4, §7)
// ---------------------------------------------------------------------------

export type AttemptInputFamily = 'recognition' | 'cued_recall' | 'production' | 'free_production';

/** Hechos que envía la actividad (no la nota): `map-v1` decide la nota. */
export interface RecordAttemptFacts {
	correct?: boolean;
	latencyMs?: number;
	hintsUsed?: number;
	secondAttempt?: boolean;
	minorErrorAccepted?: boolean;
	/** Solo `free_production`: uso correcto y no pedido (detección → `transferred`). */
	detected?: boolean;
}

export interface RecordAttemptInput {
	/** UUID generado en el cliente; idempotencia (mismo id → 1 Attempt/1 ReviewLog). */
	attemptId: string;
	learnerItemId: string;
	activityType: string;
	family: AttemptInputFamily;
	/** Código de la parte del examen (copia inmutable, p. ej. 'RUE1'). */
	examPart: string;
	subskillCodes: string[];
	verb?: string;
	response: unknown;
	occurredAt: Date | string;
	taskId?: string | null;
	result?: RecordAttemptFacts;
	/** Producción abierta sin nota (R2/H-205): solo guarda el intento, sin ReviewLog ni FSRS. */
	pendingEvaluation?: boolean;
	/**
	 * srs.md §3.3: si ambas pistas vencen y el estado es `recognized` o superior,
	 * se practica la productiva y la receptiva se revisa con la misma nota, con
	 * tope `good`. Lo marca la cola/sesión (H-202/H-204).
	 */
	alsoReviewReceptive?: boolean;
	/**
	 * H-205: intento recibido por sync. `occurredAt` ya viene efectivo (si había
	 * clock skew, el sync lo sustituyó por `receivedAt`); aquí solo se guardan
	 * `clockSkew` y `receivedAt` para la auditoría del intento. Default: ahora.
	 */
	receivedAt?: Date;
	clockSkew?: boolean;
}

export interface AttemptView {
	id: string;
	learnerId: string;
	learnerItemId: string | null;
	taskId: string | null;
	activityType: string;
	track: Track | null;
	examPart: string;
	subskillCodes: string[];
	verb: string;
	response: unknown;
	result: LearnerAttemptResult | null;
	occurredAt: string;
	receivedAt: string;
	examItemId: string | null;
	family: AttemptRecord['family'];
	clockSkew: boolean;
	serverSeq: number;
}

export interface ReviewLogView {
	id: string;
	attemptId: string;
	learnerItemId: string;
	track: Track;
	grade: AttemptGrade;
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	fsrsBefore: StoredFsrsCard | null;
	fsrsAfter: StoredFsrsCard;
	mappingVersion: string;
	paramsVersion: string;
	fsrsLibVersion: string;
	reviewedAt: string;
}

export interface RecordAttemptOutcome {
	duplicate: boolean;
	pendingEvaluation: boolean;
	attemptId: string;
	grade: AttemptGrade | null;
	track: Track;
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	stateChanged: boolean;
	item: LearnerItemView;
	reviewLog: ReviewLogView | null;
	attempt: AttemptView;
}

export interface AttemptWithReview {
	attempt: AttemptView;
	reviewLog: ReviewLogView | null;
}

export interface ItemScheduleView {
	item: LearnerItemView;
	localDay: string;
	dueTracks: Track[];
	/** Pista a practicar según srs.md §3.3 (null si no vence ninguna o está captured). */
	practiceTrack: Track | null;
}

export interface LastActivityView {
	learnerItemId: string;
	activityType: string;
	occurredAt: string;
}

// ---------------------------------------------------------------------------
// H-207 · primer encuentro (CU-31; primer-encuentro.md §5, srs.md §3.2/§5.5)
// ---------------------------------------------------------------------------

export interface FirstEncounterAttemptInput {
	/** UUID generado en el cliente; idempotencia (mismo id → 1 Attempt, sin repetir la transición). */
	attemptId: string;
	learnerItemId: string;
	/** Texto que el aprendiz escribió en "Now you" (se compara en el cliente). */
	nowYou: string;
	/** 1 = acertó a la primera; 2 = a la segunda; 3 = copió la respuesta tras 2 fallos. */
	nowYouAttempts: 1 | 2 | 3;
	/** true solo si copió la respuesta (nowYouAttempts = 3). */
	copied: boolean;
	/** Frase propia opcional (RN-02); se guarda como contexto personal en response/result. */
	personalSentence?: string | null;
	latencyMs?: number | null;
	/**
	 * H-304: si viene (YYYY-MM-DD, día local), el primer encuentro se registra
	 * pero el ítem sigue `captured` y queda pending RN-01 para ese día (Attempt
	 * `first_encounter`, sin FSRS); se promueve al día siguiente con cupo.
	 */
	pendingFor?: string | null;
	/** Solo tests/inyección de reloj. */
	now?: Date;
	/** H-205 sync: hora efectiva del intento (puede ser `receivedAt` por clock skew). */
	occurredAt?: Date;
	/** H-205 sync: hora de recepción en el servidor (para `clockSkew`/auditoría). */
	receivedAt?: Date;
	clockSkew?: boolean;
}

/** H-205: ítem para el pull (estado del ítem + `server_seq` del cursor). */
export interface SyncedItemView extends LearnerItemView {
	serverSeq: number;
}

/** H-205: página de ítems cambiados desde un cursor. */
export interface SyncItemsDelta {
	items: SyncedItemView[];
	hasMore: boolean;
}

/** H-205: página de intentos cambiados desde un cursor (incluye pending). */
export interface SyncAttemptsDelta {
	attempts: AttemptView[];
	hasMore: boolean;
}

/** H-205: resultado de aplicar una mutación de intento/primer encuentro. */
export interface SyncApplyOutcome {
	duplicate: boolean;
}

// ---------------------------------------------------------------------------
// H-303 · contextos y triage de capturas
// ---------------------------------------------------------------------------

/** Contexto para el pull (camelCase; `book` privado del dueño). */
export interface SyncedContextView {
	id: string;
	learnerItemId: string;
	kind: ContextKind;
	text: string;
	source: string | null;
	createdAt: string;
	serverSeq: number;
}

/** H-303 pull: contextos con `server_seq > cursor` + `hasMore`. */
export interface SyncContextsDelta {
	contexts: SyncedContextView[];
	hasMore: boolean;
}

/**
 * H-303 · entrada de `applyCaptureTriage` (la llama el gateway content→learner;
 * sin outbox). `selection`/`gloss` se aceptan por contrato pero learner no los
 * usa (el contexto `book` sale de `sentence`). `learnerItemId` es la pista de
 * `captures.learner_item_id` para que un retiro repetido sobre un ítem
 * conservado (preexistente, ya sin contexto) sea idempotente.
 */
export interface ApplyCaptureTriageInput {
	captureId: string;
	senseId: string | null;
	/** `high_value` = ensure; `book_only`/`low_frequency` = retiro; `null` = des-confirmar (retiro). */
	triageFinal: CaptureTriageFinal | null;
	selection?: string;
	sentence?: string | null;
	gloss?: string | null;
	itemReferencedByOtherCapture?: boolean;
	learnerItemId?: string | null;
}

export interface AppliedCaptureTriage {
	learnerItemId: string | null;
	senseId: string | null;
	created: boolean;
	contextAdded: boolean;
	removedItem: boolean;
	removedContext: boolean;
}

// ---------------------------------------------------------------------------
// H-305 · fin de capítulo / noticing C-07 / fallback 7 días
// ---------------------------------------------------------------------------

export interface ChapterFinishView {
	chapterId: string;
	finishedAt: string;
	frames: ChapterFinishFrame[];
}

export interface FinishChapterInput {
	chapterId: string;
	/** Marcos elegibles (ya filtrados por planning: desbloqueados y sin sembrar). */
	frames: Array<{
		frameId: string;
		senseId: string;
		functionId: string;
		functionLabel: string;
		phrase: string;
		match: { start: number; end: number };
		wave: 1 | 2;
	}>;
	now?: Date;
}

export interface FinishChapterOutcome {
	alreadyFinished: boolean;
	frames: ChapterFinishFrame[];
	noticedItemIds: string[];
}

export interface SeedNoticedC07InputItem {
	senseId?: string | null;
	structureId?: string | null;
	/** Texto del contexto: ejemplo C-07 (público) truncado ≤400. */
	contextText: string;
	/** `frame-example:<senseId>` o `structure-example:<structureId>`. */
	contextSource: string;
}

/** H-205 PR3: resultado de evaluar un intento pending (idempotente). */
export type EvaluatePendingOutcome = 'applied' | 'not_pending' | 'not_found' | 'invalid';

/** H-205 PR3: veredicto del evaluador para un intento pending. */
export interface PendingEvaluationVerdict {
	category: EvaluationCategory;
	detected?: boolean;
	evaluator: string;
	version: string;
}

/**
 * H-205 PR3: simulación (sin persistir) de un intento determinista sobre un
 * ítem, para que el bundle offline dé el estado local tras cada nota posible.
 */
export interface AttemptOutcomePreview {
	grade: AttemptGrade;
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	movedUp: boolean;
	item: {
		masteryState: MasteryState;
		receptiveFsrs: StoredFsrsCard | null;
		productiveFsrs: StoredFsrsCard | null;
		advanceDays: string[];
		consecutiveAgain: ConsecutiveAgain;
		version: number;
	};
}

/** H-411: entrega de una producción Writing (Attempt sin LearnerItem/FSRS). */
export interface WritingAttemptInput {
	attemptId: string;
	text: string;
	taskRef: string;
	genre: 'essay' | 'email_letter';
	wordCount: number;
	now?: Date;
}

export interface FirstEncounterOutcome {
	duplicate: boolean;
	attemptId: string;
	item: LearnerItemView;
	attempt: AttemptView;
	/** H-207 no reprograma FSRS: no hay ReviewLog del intento. */
	reviewLog: null;
	stateBefore: MasteryState;
	stateAfter: MasteryState;
	nowYouAttempts: number;
	copied: boolean;
	personalSentence: string | null;
	/** H-304: RN-01 lleno → completado pero pending para `pendingFor` (ítem sigue captured). */
	pendingTomorrow: boolean;
	pendingFor: string | null;
}

interface ParsedAttemptInput {
	attemptId: string;
	learnerItemId: string;
	taskId: string | null;
	activityType: string;
	family: AttemptInputFamily;
	examPart: string;
	subskillCodes: string[];
	verb: string;
	response: unknown;
	occurredAt: Date;
	pendingEvaluation: boolean;
	facts: RecordAttemptFacts | null;
	/** H-205: tri-estado (`undefined` = no informado → el replay infiere por vencimiento). */
	alsoReviewReceptive: boolean | undefined;
}

const ATTEMPT_INPUT_FAMILIES: readonly AttemptInputFamily[] = [
	'recognition',
	'cued_recall',
	'production',
	'free_production'
];

function parseAttemptInput(input: RecordAttemptInput): ParsedAttemptInput {
	const invalid = (): never => {
		throw new LearnerRuleError('invalid_attempt');
	};
	if (!input || typeof input !== 'object') return invalid();
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	const learnerItemId = typeof input.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
	if (!UUID_PATTERN.test(attemptId) || !UUID_PATTERN.test(learnerItemId)) return invalid();
	if (!ATTEMPT_INPUT_FAMILIES.includes(input.family)) return invalid();
	const activityType = typeof input.activityType === 'string' ? input.activityType.trim() : '';
	const examPart = typeof input.examPart === 'string' ? input.examPart.trim() : '';
	if (!activityType || activityType.length > 120) return invalid();
	if (!examPart || examPart.length > 40) return invalid();
	const verb = typeof input.verb === 'string' ? input.verb.trim() : 'answered';
	if (!verb || verb.length > 60) return invalid();
	if (!Array.isArray(input.subskillCodes) || input.subskillCodes.length === 0) return invalid();
	const subskillCodes: string[] = [];
	for (const code of input.subskillCodes) {
		if (typeof code !== 'string' || code.trim().length === 0) return invalid();
		subskillCodes.push(code.trim());
	}
	if (input.response === undefined || input.response === null) return invalid();
	const rawTaskId = input.taskId ?? null;
	if (rawTaskId !== null && (typeof rawTaskId !== 'string' || !UUID_PATTERN.test(rawTaskId))) {
		return invalid();
	}
	const occurredAt =
		input.occurredAt instanceof Date ? input.occurredAt : new Date(String(input.occurredAt));
	if (Number.isNaN(occurredAt.getTime())) return invalid();
	const pendingEvaluation = input.pendingEvaluation === true;
	let facts: RecordAttemptFacts | null = null;
	if (pendingEvaluation) {
		if (input.family !== 'production' && input.family !== 'free_production') return invalid();
		if (input.result !== undefined && input.result !== null) return invalid();
	} else {
		if (!input.result || typeof input.result !== 'object') return invalid();
		facts = input.result;
		if (input.family === 'free_production') {
			if (typeof facts.detected !== 'boolean') return invalid();
		} else if (typeof facts.correct !== 'boolean') {
			return invalid();
		}
		if (facts.latencyMs !== undefined) {
			if (
				typeof facts.latencyMs !== 'number' ||
				!Number.isFinite(facts.latencyMs) ||
				facts.latencyMs < 0
			) {
				return invalid();
			}
		}
		if (facts.hintsUsed !== undefined) {
			if (
				typeof facts.hintsUsed !== 'number' ||
				!Number.isInteger(facts.hintsUsed) ||
				facts.hintsUsed < 0
			) {
				return invalid();
			}
		}
		if (facts.secondAttempt !== undefined && typeof facts.secondAttempt !== 'boolean') {
			return invalid();
		}
		if (facts.minorErrorAccepted !== undefined && typeof facts.minorErrorAccepted !== 'boolean') {
			return invalid();
		}
		if (facts.detected !== undefined && typeof facts.detected !== 'boolean') return invalid();
	}
	return {
		attemptId,
		learnerItemId,
		taskId: rawTaskId,
		activityType,
		family: input.family,
		examPart,
		subskillCodes,
		verb,
		response: input.response,
		occurredAt,
		pendingEvaluation,
		facts,
		alsoReviewReceptive:
			typeof input.alsoReviewReceptive === 'boolean' ? input.alsoReviewReceptive : undefined
	};
}

function toAttemptView(record: AttemptRecord): AttemptView {
	return {
		id: record.id,
		learnerId: record.learnerId,
		learnerItemId: record.learnerItemId,
		taskId: record.taskId,
		activityType: record.activityType,
		track: record.track,
		examPart: record.examPart,
		subskillCodes: [...record.subskillCodes],
		verb: record.verb,
		response: record.response,
		result: record.result,
		occurredAt: record.occurredAt.toISOString(),
		receivedAt: record.receivedAt.toISOString(),
		examItemId: record.examItemId,
		family: record.family,
		clockSkew: record.clockSkew,
		serverSeq: record.serverSeq
	};
}

function toReviewLogView(record: ReviewLogRecord): ReviewLogView {
	return {
		id: record.id,
		attemptId: record.attemptId,
		learnerItemId: record.learnerItemId,
		track: record.track,
		grade: record.grade,
		stateBefore: record.stateBefore,
		stateAfter: record.stateAfter,
		fsrsBefore: record.fsrsBefore,
		fsrsAfter: record.fsrsAfter,
		mappingVersion: record.mappingVersion,
		paramsVersion: record.paramsVersion,
		fsrsLibVersion: record.fsrsLibVersion,
		reviewedAt: record.reviewedAt.toISOString()
	};
}

export interface LearnerServiceDeps {
	repository: LearnerRepository;
	selfAssessmentSource: SelfAssessmentSource;
	clock?: Clock;
	ids: IdGenerator;
	fsrs?: { enableFuzz?: boolean };
	/** H-614: aprendibilidad vigente para las tarjetas iniciales (siembras futuras); ausente en tests/scripts → sin efecto. */
	learnability?: LearnabilityLookup;
}

function toItemView(item: LearnerItemRecord): LearnerItemView {
	return {
		id: item.id,
		learnerId: item.learnerId,
		senseId: item.senseId,
		structureId: item.structureId,
		masteryState: item.masteryState,
		receptiveFsrs: item.receptiveFsrs,
		productiveFsrs: item.productiveFsrs,
		advanceDays: [...item.advanceDays],
		consecutiveAgain: { ...item.consecutiveAgain },
		origin: item.origin,
		version: item.version,
		createdAt: item.createdAt.toISOString(),
		updatedAt: item.updatedAt.toISOString()
	};
}

function defaultProfileRecord(learnerId: string, now: Date): LearnerProfileRecord {
	return {
		learnerId,
		timezone: DEFAULT_TIMEZONE,
		sessionTargetMinutes: DEFAULT_SESSION_TARGET_MINUTES,
		newItemsPerDay: DEFAULT_NEW_ITEMS_PER_DAY,
		corePacePerDay: DEFAULT_CORE_PACE_PER_DAY,
		speechLocale: DEFAULT_SPEECH_LOCALE,
		sessionsPerWeek: DEFAULT_SESSIONS_PER_WEEK,
		sessionDays: [...DEFAULT_SESSION_DAYS],
		examDate: null,
		horizonMonths: DEFAULT_HORIZON_MONTHS,
		interests: [],
		selfAssessment: null,
		updatedAt: now
	};
}

function toProfileView(
	record: LearnerProfileRecord | null,
	learnerId: string,
	now: Date
): LearnerProfileView {
	const base = record ?? defaultProfileRecord(learnerId, now);
	const timezone = isValidTimeZone(base.timezone) ? base.timezone : DEFAULT_TIMEZONE;
	const today = localDateInTimezone(now, timezone);
	const selfAssessment: SelfAssessmentView | null = base.selfAssessment
		? {
				instrumentVersion: base.selfAssessment.instrumentVersion,
				answers: { ...base.selfAssessment.answers },
				priors: { ...base.selfAssessment.priors },
				completedAt: base.selfAssessment.completedAt
			}
		: null;
	return {
		learnerId,
		exists: record !== null,
		timezone,
		sessionTargetMinutes: base.sessionTargetMinutes,
		newItemsPerDay: base.newItemsPerDay,
		corePacePerDay: base.corePacePerDay,
		speechLocale: base.speechLocale,
		sessionsPerWeek: base.sessionsPerWeek,
		sessionDays: [...base.sessionDays],
		examDate: base.examDate,
		horizonMonths: base.horizonMonths,
		interests: [...base.interests],
		selfAssessment,
		planHorizonEnd: planHorizonEnd({
			examDate: base.examDate,
			horizonMonths: base.horizonMonths,
			today
		}),
		updatedAt: record ? record.updatedAt.toISOString() : null
	};
}

function cardIdFor(itemId: string, track: 'receptive' | 'productive'): string {
	return `${itemId}:${track}`;
}

export type LearnerService = ReturnType<typeof createLearnerService>;

export function createLearnerService(deps: LearnerServiceDeps) {
	const { repository, selfAssessmentSource, ids } = deps;
	const clock: Clock = deps.clock ?? { now: () => new Date() };
	const enableFuzz = deps.fsrs?.enableFuzz ?? true;
	const fsrsOptions = { enableFuzz };

	/**
	 * H-614: aprende la etiqueta vigente de la acepción al sembrar una tarjeta
	 * inicial. Fail-open: si content no está disponible, la siembra sigue como
	 * antes (dificultad por defecto) sin romper H-207/H-310.
	 */
	async function learnabilityFor(senseId: string | null): Promise<'directional' | 'aspectual' | 'idiomatic' | null> {
		if (!senseId || !deps.learnability) return null;
		try {
			const value = await deps.learnability.forSense(senseId);
			return value === 'directional' || value === 'aspectual' || value === 'idiomatic' ? value : null;
		} catch {
			return null;
		}
	}

	function now(): Date {
		return clock.now();
	}

	function assertAllowed(actor: Actor, action: 'learner.data.read' | 'learner.data.write'): void {
		const decision = authorize(actor, action, { ownerId: actor.userId });
		if (!decision.allowed) throw new AuthorizationError(decision);
	}

	function assertLearnerId(learnerId: string): string {
		if (typeof learnerId !== 'string' || !UUID_PATTERN.test(learnerId)) {
			throw new LearnerRuleError('invalid_learner_id');
		}
		return learnerId;
	}

	async function timezoneFor(learnerId: string): Promise<string> {
		const profile = await repository.findProfile(learnerId);
		return profile && isValidTimeZone(profile.timezone) ? profile.timezone : DEFAULT_TIMEZONE;
	}

	// ------------------------------------------------------------------
	// H-105 · Perfil, metas y autoevaluación
	// ------------------------------------------------------------------

	/** Instrumento C-01 (descriptores, escala, instrucciones) desde `content/placement/self-assessment.yaml`. */
	function getSelfAssessmentInstrument(): SelfAssessmentInstrument {
		return selfAssessmentSource.load();
	}

	function getInterestOptions(): typeof LEARNER_INTERESTS {
		return LEARNER_INTERESTS;
	}

	/** Perfil del aprendiz autenticado (solo el dueño; admin no lee datos de aprendizaje). */
	async function getProfile(actor: Actor): Promise<LearnerProfileView> {
		assertAllowed(actor, 'learner.data.read');
		const record = await repository.findProfile(actor.userId);
		return toProfileView(record, actor.userId, now());
	}

	/** API interna (sin actor) para otros módulos: H-108, estado de H-105 en `/app`. */
	async function getProfileForLearner(learnerId: string): Promise<LearnerProfileView> {
		const record = await repository.findProfile(learnerId);
		return toProfileView(record, learnerId, now());
	}

	/** Estado de H-105 que necesita placement-dev para `/app` y/o exigir perfil antes de H-106. */
	async function getPlacementProfileStatus(learnerId: string): Promise<PlacementProfileStatus> {
		const record = await repository.findProfile(learnerId);
		const answers = record?.selfAssessment?.answers ?? null;
		const selfAssessmentComplete =
			record !== null &&
			record.selfAssessment !== null &&
			answers !== null &&
			Object.keys(answers).length === SELF_ASSESSMENT_DESCRIPTOR_COUNT;
		return {
			profileComplete: selfAssessmentComplete,
			selfAssessmentComplete,
			examDate: record?.examDate ?? null,
			horizonMonths: record?.horizonMonths ?? DEFAULT_HORIZON_MONTHS
		};
	}

	/** Priors de autoevaluación para H-108 (que los convertirá en `assessment.estimates`). */
	async function getSelfAssessmentPriors(
		learnerId: string
	): Promise<Record<SelfAssessmentSkill, SelfAssessmentPrior> | null> {
		const record = await repository.findProfile(learnerId);
		return record?.selfAssessment?.priors ?? null;
	}

	/**
	 * Guarda perfil/metas y, si vienen respuestas, la autoevaluación con sus
	 * priors calculados. Todo o nada (una sola fila). Valida en servidor:
	 * minutos 5-60, fecha real y no pasada (zona del aprendiz), intereses de la
	 * lista cerrada y los 10 descriptores.
	 */
	async function saveProfile(actor: Actor, input: SaveProfileInput): Promise<LearnerProfileView> {
		assertAllowed(actor, 'learner.data.write');
		const at = now();
		const existing = await repository.findProfile(actor.userId);
		const timezone =
			existing && isValidTimeZone(existing.timezone) ? existing.timezone : DEFAULT_TIMEZONE;

		if (!isValidSessionTargetMinutes(input.sessionTargetMinutes)) {
			throw new LearnerRuleError('minutes_out_of_range');
		}

		const interests = normalizeInterests(input.interests ?? []);
		if (!interests) throw new LearnerRuleError('invalid_interests');
		let speechLocale: SpeechLocale = existing?.speechLocale ?? DEFAULT_SPEECH_LOCALE;
		if (input.speechLocale !== undefined) {
			if (!isValidSpeechLocale(input.speechLocale)) {
				throw new LearnerRuleError('invalid_speech_locale');
			}
			speechLocale = input.speechLocale;
		}

		let examDate: string | null = null;
		if (input.examDate !== null) {
			const raw = typeof input.examDate === 'string' ? input.examDate.trim() : '';
			if (!isValidIsoDate(raw)) throw new LearnerRuleError('invalid_exam_date');
			const today = localDateInTimezone(at, timezone);
			if (raw < today) throw new LearnerRuleError('exam_date_in_past');
			examDate = raw;
		}

		let selfAssessment: SelfAssessmentRecord | null;
		if (input.selfAssessmentAnswers !== undefined) {
			const instrument = selfAssessmentSource.load();
			const computed = computeSelfAssessmentPriors(
				input.selfAssessmentAnswers,
				instrument.descriptors
			);
			if (!computed.ok) {
				if (computed.reason === 'invalid_instrument') {
					throw new Error('El instrumento de autoevaluación (C-01) no es válido.');
				}
				throw new LearnerRuleError('missing_assessment');
			}
			selfAssessment = {
				instrumentVersion: instrument.version,
				answers: computed.answers,
				priors: computed.priors,
				completedAt: at.toISOString()
			};
		} else {
			// `?/goals` no reenvía la autoevaluación: se conserva la guardada.
			selfAssessment = existing?.selfAssessment ?? null;
		}

		const record: LearnerProfileRecord = {
			learnerId: actor.userId,
			timezone,
			sessionTargetMinutes: input.sessionTargetMinutes,
			newItemsPerDay: existing?.newItemsPerDay ?? DEFAULT_NEW_ITEMS_PER_DAY,
			corePacePerDay: existing?.corePacePerDay ?? DEFAULT_CORE_PACE_PER_DAY,
			speechLocale,
			sessionsPerWeek: existing?.sessionsPerWeek ?? DEFAULT_SESSIONS_PER_WEEK,
			sessionDays: existing?.sessionDays ?? [...DEFAULT_SESSION_DAYS],
			examDate,
			horizonMonths: existing?.horizonMonths ?? DEFAULT_HORIZON_MONTHS,
			interests,
			selfAssessment,
			updatedAt: at
		};
		const saved = await repository.upsertProfile(record);
		return toProfileView(saved, actor.userId, at);
	}

	/**
	 * H-412 · guarda SOLO la variedad de inglés del perfil (actualización
	 * parcial de Account) sin tocar metas, intereses ni autoevaluación.
	 */
	async function saveSpeechLocale(
		actor: Actor,
		speechLocale: SpeechLocale
	): Promise<LearnerProfileView> {
		assertAllowed(actor, 'learner.data.write');
		if (!isValidSpeechLocale(speechLocale)) {
			throw new LearnerRuleError('invalid_speech_locale');
		}
		const existing = await repository.findProfile(actor.userId);
		if (!existing) throw new LearnerRuleError('invalid_learner_id');
		const at = now();
		const saved = await repository.upsertProfile({
			...existing,
			speechLocale,
			updatedAt: at
		});
		return toProfileView(saved, actor.userId, at);
	}

	// ------------------------------------------------------------------
	// H-102 · LearnerItem, dos pistas FSRS y siembra
	// ------------------------------------------------------------------

	/** Siembra un ítem del núcleo (o captura/tutor) en `captured`, sin tarjetas. Idempotente. */
	async function seedCapturedItem(
		learnerId: string,
		input: SeedCapturedInput
	): Promise<{ item: LearnerItemView; created: boolean }> {
		const learner = assertLearnerId(learnerId);
		const at = input.now ?? now();
		const hasSense = typeof input.senseId === 'string' && input.senseId.length > 0;
		const hasStructure = typeof input.structureId === 'string' && input.structureId.length > 0;
		if (hasSense === hasStructure) throw new LearnerRuleError('invalid_target');
		const senseId = hasSense ? (input.senseId as string) : null;
		const structureId = hasStructure ? (input.structureId as string) : null;
		if (
			(senseId !== null && !UUID_PATTERN.test(senseId)) ||
			(structureId !== null && !UUID_PATTERN.test(structureId))
		) {
			throw new LearnerRuleError('invalid_target');
		}
		const origin = input.origin ?? 'core';
		if (!(SEED_ORIGINS as readonly string[]).includes(origin)) {
			throw new LearnerRuleError('invalid_origin');
		}

		const existing = senseId
			? await repository.findItemBySense(learner, senseId)
			: await repository.findItemByStructure(learner, structureId as string);
		if (existing) return { item: toItemView(existing), created: false };

		const id = ids.v7(at);
		const result = await repository.insertItemsIfAbsent([
			{
				id,
				learnerId: learner,
				senseId,
				structureId,
				masteryState: 'captured',
				receptiveFsrs: null,
				productiveFsrs: null,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				origin,
				version: 1,
				createdAt: at,
				updatedAt: at
			}
		]);
		if (result.created[0]) return { item: toItemView(result.created[0]), created: true };
		const raced = senseId
			? await repository.findItemBySense(learner, senseId)
			: await repository.findItemByStructure(learner, structureId as string);
		if (!raced) throw new Error('No se pudo sembrar el LearnerItem');
		return { item: toItemView(raced), created: false };
	}

	/**
	 * Primer encuentro completado (CU-31/§5.5): `captured` → `noticed`, con la
	 * tarjeta receptiva revisada `good` en ese momento; la productiva sigue
	 * nula. Idempotente: si el ítem ya no está en `captured`, no lo toca.
	 */
	async function completeFirstEncounter(
		learnerId: string,
		itemId: string,
		options: { now?: Date } = {}
	): Promise<{ item: LearnerItemView; transitioned: boolean }> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		if (!item) throw new LearnerRuleError('item_not_found');
		if (item.masteryState !== 'captured') {
			return { item: toItemView(item), transitioned: false };
		}
		const at = options.now ?? now();
		const fresh = await newFsrsCard(at, {
			cardId: cardIdFor(item.id, 'receptive'),
			...fsrsOptions
		});
		const receptiveFsrs = applyLearnabilityDifficulty(
			await reviewFsrsCard(fresh, 'good', at, fsrsOptions),
			await learnabilityFor(item.senseId)
		);
		const updated = await repository.updateItem(learner, item.id, {
			masteryState: 'noticed',
			receptiveFsrs,
			productiveFsrs: item.productiveFsrs,
			advanceDays: [],
			consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
			version: item.version + 1,
			updatedAt: at
		});
		if (!updated) throw new LearnerRuleError('item_not_found');
		return { item: toItemView(updated), transitioned: true };
	}

	/**
	 * Éxito de reconocimiento (familia `recognition`, pista receptiva; RN-36,
	 * RN-61, RN-04). Revisa la tarjeta receptiva con `good`; dos días locales
	 * distintos en `noticed` hacen pasar a `recognized` y crean la tarjeta
	 * productiva nueva (vence hoy), independiente de la receptiva. Desde
	 * `recognized` en adelante el estado no sube y la productiva no cambia.
	 *
	 * H-201 (intentos + ReviewLog) reutilizará esta transición; aquí no se
	 * escriben `attempts` ni `review_logs` (fuera de 0002).
	 */
	async function recordRecognitionSuccess(
		learnerId: string,
		itemId: string,
		options: { now?: Date; localDay?: string } = {}
	): Promise<LearnerItemView> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		if (!item) throw new LearnerRuleError('item_not_found');
		if (item.retiredAt) throw new LearnerRuleError('invalid_state_transition');
		if (item.masteryState === 'captured') {
			throw new LearnerRuleError('invalid_state_transition');
		}
		const at = options.now ?? now();
		const localDay = options.localDay ?? localDateInTimezone(at, await timezoneFor(learner));

		const receptiveBase: StoredFsrsCard =
			item.receptiveFsrs ??
			(await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'receptive'),
				...fsrsOptions
			}));
		const receptiveFsrs = await reviewFsrsCard(receptiveBase, 'good', at, fsrsOptions);

		const current: ProgressionState = {
			masteryState: item.masteryState,
			advanceDays: item.advanceDays,
			consecutiveAgain: item.consecutiveAgain
		};
		const progression = advanceOnSuccess(current, 'recognition', localDay);
		let productiveFsrs = item.productiveFsrs;
		if (progression.masteryState === 'recognized' && productiveFsrs === null) {
			productiveFsrs = applyLearnabilityDifficulty(
				await newFsrsCard(at, {
					cardId: cardIdFor(item.id, 'productive'),
					...fsrsOptions
				}),
				await learnabilityFor(item.senseId)
			);
		}
		const updated = await repository.updateItem(learner, item.id, {
			masteryState: progression.masteryState,
			receptiveFsrs,
			productiveFsrs,
			advanceDays: [...progression.advanceDays],
			consecutiveAgain: progression.consecutiveAgain,
			version: item.version + 1,
			updatedAt: at
		});
		if (!updated) throw new LearnerRuleError('item_not_found');
		return toItemView(updated);
	}

	/**
	 * Siembra por evaluación inicial (srs.md §3.2; H-106): para cada acepción
	 * PHaVE reconocida crea un `LearnerItem` `recognized` con `origin=placement`,
	 * receptiva revisada `good` en `now` y productiva nueva que vence hoy.
	 * Idempotente por learner+sentido; en una transacción (si una FK falla, no
	 * se crea ninguno). `senseIds` deben existir en `content.lexical_senses`.
	 */
	async function seedRecognizedFromPlacement(
		learnerId: string,
		senseIds: readonly string[],
		options: { now?: Date } = {}
	): Promise<{ createdIds: string[]; skippedSenseIds: string[] }> {
		const learner = assertLearnerId(learnerId);
		const unique: string[] = [];
		for (const senseId of senseIds) {
			if (typeof senseId !== 'string' || !UUID_PATTERN.test(senseId)) {
				throw new LearnerRuleError('invalid_sense_id');
			}
			if (!unique.includes(senseId)) unique.push(senseId);
		}
		if (unique.length === 0) return { createdIds: [], skippedSenseIds: [] };

		const at = options.now ?? now();
		const inputs: NewLearnerItemInput[] = [];
		for (const senseId of unique) {
			const id = ids.v7(at);
			const learnability = await learnabilityFor(senseId);
			const receptiveNew = await newFsrsCard(at, {
				cardId: cardIdFor(id, 'receptive'),
				...fsrsOptions
			});
			const receptiveFsrs = applyLearnabilityDifficulty(
				await reviewFsrsCard(receptiveNew, 'good', at, fsrsOptions),
				learnability
			);
			const productiveFsrs = applyLearnabilityDifficulty(
				await newFsrsCard(at, {
					cardId: cardIdFor(id, 'productive'),
					...fsrsOptions
				}),
				learnability
			);
			inputs.push({
				id,
				learnerId: learner,
				senseId,
				structureId: null,
				masteryState: 'recognized',
				receptiveFsrs,
				productiveFsrs,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				origin: 'placement',
				version: 1,
				createdAt: at,
				updatedAt: at
			});
		}
		const result = await repository.insertItemsIfAbsent(inputs);
		return {
			createdIds: result.created.map((item) => item.id),
			skippedSenseIds: result.skipped
				.map((item) => item.senseId)
				.filter((value): value is string => typeof value === 'string')
		};
	}

	/** Ítems del aprendiz (API interna para H-201/H-202 y tests). */
	async function listLearnerItems(learnerId: string): Promise<LearnerItemView[]> {
		const learner = assertLearnerId(learnerId);
		const items = await repository.listItems(learner);
		return items.map(toItemView);
	}

	async function getLearnerItem(learnerId: string, itemId: string): Promise<LearnerItemView | null> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, itemId);
		return item ? toItemView(item) : null;
	}

	/**
	 * H-206 · Repertoire: número de `LearnerItem` del aprendiz por `mastery_state`.
	 * Los seis estados vienen siempre (0 si no hay ítems). Solo lee la tabla
	 * propia `learner.learner_items`; el dueño se decide por el actor en la ruta.
	 */
	async function getRepertoireCounts(learnerId: string): Promise<RepertoireCounts> {
		const learner = assertLearnerId(learnerId);
		return repository.countItemsByState(learner);
	}

	function toAttemptOutcome(
		recorded: {
			status: 'recorded' | 'duplicate';
			attempt: AttemptRecord;
			reviewLog: ReviewLogRecord | null;
			item: LearnerItemRecord | null;
		},
		duplicate: boolean
	): RecordAttemptOutcome {
		if (!recorded.item) throw new LearnerRuleError('item_not_found');
		const item = toItemView(recorded.item);
		const pendingEvaluation = recorded.attempt.result?.pendingEvaluation === true;
		const reviewLog = recorded.reviewLog ? toReviewLogView(recorded.reviewLog) : null;
		const stateBefore = reviewLog?.stateBefore ?? item.masteryState;
		const stateAfter = reviewLog?.stateAfter ?? item.masteryState;
		const track = recorded.attempt.track ?? reviewLog?.track ?? 'receptive';
		return {
			duplicate,
			pendingEvaluation,
			attemptId: recorded.attempt.id,
			grade: reviewLog?.grade ?? null,
			track,
			stateBefore,
			stateAfter,
			stateChanged: stateBefore !== stateAfter,
			item,
			reviewLog,
			attempt: toAttemptView(recorded.attempt)
		};
	}

	/**
	 * H-201 (CU-14): registra un intento con id de cliente y reprograma.
	 * - Idempotente por `attemptId`: un segundo envío devuelve `duplicate:true`
	 *   con el mismo Attempt/ReviewLog y sin reaplicar FSRS ni estado.
	 * - `pendingEvaluation:true` (solo production/free_production): guarda el
	 *   intento con `result={pendingEvaluation:true}`, sin ReviewLog ni FSRS.
	 * - `map-v1` decide la nota a partir de los hechos; FSRS revisa la pista de
	 *   la familia (reconocimiento → receptiva; resto → productiva); las
	 *   transiciones de estado/avance/rachas viven en `domain/attempts.ts`.
	 * - noticed→recognized crea la productiva nueva (vence en `occurredAt`);
	 *   recognized→noticed la retira (vuelve a ser solo receptiva).
	 * - `alsoReviewReceptive`: si ambas pistas vencían y el estado es
	 *   `recognized`+, la receptiva se revisa con la misma nota (tope `good`).
	 * - Concurrencia: si el ítem cambia de versión, se reintenta (hasta 3).
	 */
	async function recordAttempt(
		learnerId: string,
		input: RecordAttemptInput
	): Promise<RecordAttemptOutcome> {
		const learner = assertLearnerId(learnerId);
		const parsed = parseAttemptInput(input);
		const timeZone = await timezoneFor(learner);
		// H-205: el sync puede fijar receivedAt (un mismo instante para el lote) y
		// marcar clockSkew; el camino HTTP normal los deja por defecto (ahora/false).
		const receivedAt = input.receivedAt ?? now();
		const clockSkew = input.clockSkew === true;
		for (let loop = 0; loop < 3; loop += 1) {
			const item = await repository.findItemById(learner, parsed.learnerItemId);
			if (!item) throw new LearnerRuleError('item_not_found');
			if (item.masteryState === 'captured') {
				// Primer encuentro = H-207 (fuera de este hito): captured no se practica.
				throw new LearnerRuleError('item_not_practicable');
			}
			const occurredAt = parsed.occurredAt;
			const localDay = localDateInTimezone(occurredAt, timeZone);
			const baseAttempt = {
				id: parsed.attemptId,
				learnerId: learner,
				learnerItemId: item.id,
				taskId: parsed.taskId,
				activityType: parsed.activityType,
				examPart: parsed.examPart,
				subskillCodes: parsed.subskillCodes,
				verb: parsed.verb,
				response: parsed.response,
				occurredAt,
				receivedAt,
				examItemId: null,
				clockSkew
			};

			if (parsed.pendingEvaluation) {
				const attempt: NewLearnerAttempt = {
					...baseAttempt,
					track: 'productive',
					family: parsed.family,
					result: { pendingEvaluation: true }
				};
				const recorded = await repository.recordAttempt({
					attempt,
					reviewLog: null,
					itemUpdate: null
				});
				if (recorded.status === 'stale') continue;
				if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
				return toAttemptOutcome(recorded, recorded.status === 'duplicate');
			}

			const facts = parsed.facts as RecordAttemptFacts;
			if (!isFamilyAllowedForState(item.masteryState, parsed.family)) {
				throw new LearnerRuleError('invalid_state_transition');
			}
			const track = familyTrack(parsed.family);
			let grade: AttemptGrade;
			if (parsed.family === 'free_production') {
				if (facts.detected !== true) throw new LearnerRuleError('invalid_attempt');
				grade = 'good';
			} else {
				const mappingFamily: MappingFamily =
					parsed.family === 'recognition'
						? 'recognition'
						: parsed.family === 'cued_recall'
							? 'cued_recall'
							: 'production';
				grade = mapAttemptToGrade(mappingFamily, facts as AttemptFacts);
			}
			const progression = applyAttemptProgression(
				{
					masteryState: item.masteryState,
					advanceDays: item.advanceDays,
					consecutiveAgain: item.consecutiveAgain
				},
				parsed.family,
				grade,
				localDay
			);
			const cardBefore = track === 'receptive' ? item.receptiveFsrs : item.productiveFsrs;
			if (!cardBefore) throw new LearnerRuleError('invalid_state_transition');
			const reviewed = await reviewFsrsCard(cardBefore, grade, occurredAt, fsrsOptions);
			let receptiveFsrs = item.receptiveFsrs;
			let productiveFsrs = item.productiveFsrs;
			if (track === 'receptive') {
				receptiveFsrs = reviewed;
			} else {
				productiveFsrs = reviewed;
			}
			if (parsed.alsoReviewReceptive && track === 'productive' && item.receptiveFsrs) {
				const cappedGrade: AttemptGrade = grade === 'easy' ? 'good' : grade;
				const receptiveReviewed = await reviewFsrsCard(
					item.receptiveFsrs,
					cappedGrade,
					occurredAt,
					fsrsOptions
				);
				receptiveFsrs = receptiveReviewed;
			}
			if (progression.createProductiveCard) {
				productiveFsrs = applyLearnabilityDifficulty(
					await newFsrsCard(occurredAt, {
						enableFuzz,
						cardId: `${item.id}:productive`
					}),
					await learnabilityFor(item.senseId)
				);
			}
			if (progression.clearProductiveCard) productiveFsrs = null;

			const update: LearnerItemUpdate = {
				masteryState: progression.masteryState,
				receptiveFsrs,
				productiveFsrs,
				advanceDays: [...progression.advanceDays],
				consecutiveAgain: { ...progression.consecutiveAgain },
				version: item.version + 1,
				updatedAt: receivedAt
			};
			const detected = parsed.family === 'free_production' && facts.detected === true;
			const resultPayload: LearnerAttemptResult = {
				correct: parsed.family === 'free_production' ? detected : facts.correct === true,
				grade,
				latencyMs: facts.latencyMs ?? null,
				hintsUsed: facts.hintsUsed ?? 0,
				secondAttempt: facts.secondAttempt === true,
				minorErrorAccepted: facts.minorErrorAccepted === true,
				detected,
				pendingEvaluation: false,
				mappingVersion: MAPPING_VERSION,
				// H-205: se guarda cuando el emisor lo informa (true/false) para que el
				// replay §4 no dependa de inferir vencimientos; los intentos previos
				// (sin el campo) se infieren por vencimiento.
				...(typeof parsed.alsoReviewReceptive === 'boolean'
					? { alsoReviewReceptive: parsed.alsoReviewReceptive }
					: {})
			};
			const attempt: NewLearnerAttempt = {
				...baseAttempt,
				track,
				family: parsed.family,
				result: resultPayload
			};
			const reviewLog: ReviewLogRecord = {
				id: ids.v7(receivedAt),
				attemptId: parsed.attemptId,
				learnerItemId: item.id,
				track,
				grade,
				stateBefore: item.masteryState,
				stateAfter: progression.masteryState,
				fsrsBefore: cardBefore,
				fsrsAfter: reviewed,
				mappingVersion: MAPPING_VERSION,
				paramsVersion: FSRS_PARAMS_VERSION,
				fsrsLibVersion: FSRS_LIB_VERSION,
				reviewedAt: occurredAt
			};
			const recorded = await repository.recordAttempt({
				attempt,
				reviewLog,
				itemUpdate: {
					learnerId: learner,
					itemId: item.id,
					expectedVersion: item.version,
					update
				}
			});
			if (recorded.status === 'stale') continue;
			if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
			return toAttemptOutcome(recorded, recorded.status === 'duplicate');
		}
		throw new LearnerRuleError('attempt_conflict');
	}

	async function getAttempt(
		learnerId: string,
		attemptId: string
	): Promise<AttemptWithReview | null> {
		const learner = assertLearnerId(learnerId);
		if (typeof attemptId !== 'string' || !UUID_PATTERN.test(attemptId)) return null;
		const found = await repository.findAttemptById(learner, attemptId);
		if (!found) return null;
		return {
			attempt: toAttemptView(found.attempt),
			reviewLog: found.reviewLog ? toReviewLogView(found.reviewLog) : null
		};
	}

	async function listAttempts(
		learnerId: string,
		filter: AttemptListFilter = {}
	): Promise<AttemptView[]> {
		const learner = assertLearnerId(learnerId);
		const rows = await repository.listAttempts(learner, filter);
		return rows.map(toAttemptView);
	}

	/** Último intento por ítem (para la actividad usada menos recientemente de H-203). */
	async function getLastActivityByItem(
		learnerId: string,
		itemIds?: string[]
	): Promise<LastActivityView[]> {
		const learner = assertLearnerId(learnerId);
		const rows = await repository.listAttempts(learner, {
			...(itemIds && itemIds.length > 0 ? { itemIds } : {}),
			limit: 500
		});
		const latest = new Map<string, LastActivityView>();
		for (const row of rows) {
			if (!row.learnerItemId || latest.has(row.learnerItemId)) continue;
			latest.set(row.learnerItemId, {
				learnerItemId: row.learnerItemId,
				activityType: row.activityType,
				occurredAt: row.occurredAt.toISOString()
			});
		}
		return [...latest.values()];
	}

	async function listReviewLogs(
		learnerId: string,
		filter: ReviewLogFilter = {}
	): Promise<ReviewLogView[]> {
		const learner = assertLearnerId(learnerId);
		const rows = await repository.listReviewLogs(learner, filter);
		return rows.map(toReviewLogView);
	}

	async function listPendingEvaluationItemIds(learnerId: string): Promise<string[]> {
		const learner = assertLearnerId(learnerId);
		return repository.listPendingEvaluationItemIds(learner);
	}

	/** Estado de vencimiento del ítem (final del día local) y pista a practicar (§3.3). */
	async function getItemSchedule(
		learnerId: string,
		itemId: string,
		options: { now?: Date } = {}
	): Promise<ItemScheduleView | null> {
		const learner = assertLearnerId(learnerId);
		if (typeof itemId !== 'string' || !UUID_PATTERN.test(itemId)) return null;
		const item = await repository.findItemById(learner, itemId);
		if (!item) return null;
		// Punto 55: los ítems retirados no se sirven en repaso/cola.
		if (item.retiredAt) return null;
		const timeZone = await timezoneFor(learner);
		const at = options.now ?? now();
		const localDay = localDateInTimezone(at, timeZone);
		const endOfDay = localDayEndUtc(localDay, timeZone).getTime();
		const due = {
			receptive:
				item.receptiveFsrs !== null && new Date(item.receptiveFsrs.dueAt).getTime() <= endOfDay,
			productive:
				item.productiveFsrs !== null && new Date(item.productiveFsrs.dueAt).getTime() <= endOfDay
		};
		const dueTracks: Track[] = [];
		if (due.receptive) dueTracks.push('receptive');
		if (due.productive) dueTracks.push('productive');
		return {
			item: toItemView(item),
			localDay,
			dueTracks,
			practiceTrack: practiceTrackForDueTracks(item.masteryState, due)
		};
	}

	const FIRST_ENCOUNTER_ACTIVITY = 'first_encounter';
	/** H-307: frase propia ≤300 (contrato §5.5/§5.5.1; la ruta valida `too_long`). */
	const FIRST_ENCOUNTER_PERSONAL_MAX = 300;
	const FIRST_ENCOUNTER_NOW_YOU_MAX = 500;

	function parseFirstEncounterInput(input: FirstEncounterAttemptInput) {
		const invalid = (): never => {
			throw new LearnerRuleError('invalid_attempt');
		};
		if (!input || typeof input !== 'object') return invalid();
		const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
		const learnerItemId = typeof input.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
		if (!UUID_PATTERN.test(attemptId) || !UUID_PATTERN.test(learnerItemId)) return invalid();
		const nowYou = typeof input.nowYou === 'string' ? input.nowYou.trim() : '';
		if (nowYou.length === 0 || nowYou.length > FIRST_ENCOUNTER_NOW_YOU_MAX) return invalid();
		const nowYouAttempts = input.nowYouAttempts;
		if (nowYouAttempts !== 1 && nowYouAttempts !== 2 && nowYouAttempts !== 3) return invalid();
		if (typeof input.copied !== 'boolean') return invalid();
		// La copia solo ocurre tras los 2 fallos (intento 3); 1/2 son aciertos.
		if (input.copied !== (nowYouAttempts === 3)) return invalid();
		let personalSentence: string | null = null;
		if (input.personalSentence !== undefined && input.personalSentence !== null) {
			if (typeof input.personalSentence !== 'string') return invalid();
			const trimmed = input.personalSentence.trim();
			if (trimmed.length > FIRST_ENCOUNTER_PERSONAL_MAX) return invalid();
			personalSentence = trimmed.length > 0 ? trimmed : null;
		}
		let latencyMs: number | null = null;
		if (input.latencyMs !== undefined && input.latencyMs !== null) {
			if (
				typeof input.latencyMs !== 'number' ||
				!Number.isFinite(input.latencyMs) ||
				input.latencyMs < 0
			) {
				return invalid();
			}
			latencyMs = Math.round(input.latencyMs);
		}
		return {
			attemptId,
			learnerItemId,
			nowYou,
			nowYouAttempts,
			copied: input.copied,
			personalSentence,
			latencyMs
		};
	}

	function toFirstEncounterOutcome(
		attempt: AttemptRecord,
		item: LearnerItemRecord,
		duplicate: boolean
	): FirstEncounterOutcome {
		const result = attempt.result;
		const pendingTomorrow = result?.pendingTomorrow === true;
		return {
			duplicate,
			attemptId: attempt.id,
			item: toItemView(item),
			attempt: toAttemptView(attempt),
			reviewLog: null,
			stateBefore: 'captured',
			stateAfter: pendingTomorrow ? 'captured' : 'noticed',
			nowYouAttempts: typeof result?.nowYouAttempts === 'number' ? result.nowYouAttempts : 1,
			copied: result?.copied === true,
			personalSentence: result?.personalSentence ?? null,
			pendingTomorrow,
			pendingFor:
				pendingTomorrow && typeof result?.pendingFor === 'string' ? result.pendingFor : null
		};
	}

	/**
	 * H-207 (CU-31; primer-encuentro.md §5.2, srs.md §3.2/§5.5): completa el
	 * primer encuentro de un ítem `captured`.
	 *
	 * - Transición `captured → noticed` + tarjeta receptiva con su primera
	 *   programación (`newFsrsCard` + `reviewFsrsCard('good')`, igual que
	 *   `completeFirstEncounter`); la productiva sigue nula.
	 * - Registra **un** `Attempt` `activity_type='first_encounter'`, familia
	 *   `production`, pista `productive`, **sin `review_logs`**: el intento no
	 *   reprograma FSRS (la primera programación nace al pasar a `noticed`).
	 * - `response = { nowYou, personalSentence }`; `result` con
	 *   `{ firstEncounter, stateBefore, stateAfter, nowYouAttempts, copied,
	 *   personalSentence, pendingEvaluation:false }`. La frase propia (RN-02)
	 *   se guarda ahí, sin tabla nueva.
	 * - Idempotente por `attemptId`: reenviar el mismo id devuelve `duplicate`
	 *   sin reaplicar la transición; si el ítem ya no está `captured` y el id
	 *   es nuevo → `invalid_state_transition` (la ruta lo traduce a stale).
	 */
	async function recordFirstEncounter(
		learnerId: string,
		input: FirstEncounterAttemptInput
	): Promise<FirstEncounterOutcome> {
		const learner = assertLearnerId(learnerId);
		const parsed = parseFirstEncounterInput(input);
		const existing = await repository.findAttemptById(learner, parsed.attemptId);
		if (existing) {
			if (
				existing.attempt.activityType !== FIRST_ENCOUNTER_ACTIVITY ||
				existing.attempt.learnerItemId !== parsed.learnerItemId
			) {
				throw new LearnerRuleError('attempt_conflict');
			}
			const item = await repository.findItemById(learner, parsed.learnerItemId);
			if (!item) throw new LearnerRuleError('item_not_found');
			return toFirstEncounterOutcome(existing.attempt, item, true);
		}
		// H-304 · RN-01 lleno: se registra el primer encuentro (Attempt
		// `first_encounter`) pero el ítem sigue `captured` y queda pending para
		// `pendingFor`; sin FSRS ni `noticed` hasta la promoción con cupo.
		const pendingFor = typeof input.pendingFor === 'string' ? input.pendingFor.trim() : '';
		if (pendingFor.length > 0) {
			if (!isValidIsoDate(pendingFor)) throw new LearnerRuleError('invalid_attempt');
			const existingPending = await repository.findPendingFirstEncounter(learner, parsed.learnerItemId);
			if (existingPending) {
				const pendingAttempt = await repository.findAttemptById(learner, existingPending.attemptId);
				const pendingItem = await repository.findItemById(learner, parsed.learnerItemId);
				if (pendingAttempt && pendingItem) {
					return toFirstEncounterOutcome(pendingAttempt.attempt, pendingItem, true);
				}
			}
			const pendingItem = await repository.findItemById(learner, parsed.learnerItemId);
			if (!pendingItem) throw new LearnerRuleError('item_not_found');
			if (pendingItem.retiredAt) throw new LearnerRuleError('invalid_state_transition');
			if (pendingItem.masteryState !== 'captured') {
				throw new LearnerRuleError('invalid_state_transition');
			}
			const receivedAt = input.receivedAt ?? now();
			const at = input.occurredAt ?? input.now ?? receivedAt;
			const result = {
				firstEncounter: true,
				stateBefore: 'captured',
				stateAfter: 'captured',
				nowYouAttempts: parsed.nowYouAttempts,
				copied: parsed.copied,
				personalSentence: parsed.personalSentence,
				pendingEvaluation: false,
				pendingTomorrow: true,
				pendingFor
			} as LearnerAttemptResult;
			const attempt: NewLearnerAttempt = {
				id: parsed.attemptId,
				learnerId: learner,
				learnerItemId: pendingItem.id,
				taskId: null,
				activityType: FIRST_ENCOUNTER_ACTIVITY,
				track: 'productive',
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				verb: 'encountered',
				response: { nowYou: parsed.nowYou, personalSentence: parsed.personalSentence },
				result,
				occurredAt: at,
				receivedAt,
				examItemId: null,
				family: 'production',
				clockSkew: input.clockSkew === true
			};
			const recorded = await repository.recordAttempt({
				attempt,
				reviewLog: null,
				itemUpdate: null
			});
			if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
			if (recorded.status === 'stale') throw new LearnerRuleError('invalid_state_transition');
			await repository.insertPendingFirstEncounter({
				learnerItemId: pendingItem.id,
				learnerId: learner,
				attemptId: parsed.attemptId,
				pendingFor,
				createdAt: at
			});
			const current = await repository.findItemById(learner, pendingItem.id);
			if (!current) throw new LearnerRuleError('item_not_found');
			return toFirstEncounterOutcome(recorded.attempt, current, recorded.status === 'duplicate');
		}
		for (let loop = 0; loop < 3; loop += 1) {
			const item = await repository.findItemById(learner, parsed.learnerItemId);
			if (!item) throw new LearnerRuleError('item_not_found');
			if (item.retiredAt) throw new LearnerRuleError('invalid_state_transition');
			if (item.masteryState !== 'captured') {
				const raced = await repository.findAttemptById(learner, parsed.attemptId);
				if (raced && raced.attempt.activityType === FIRST_ENCOUNTER_ACTIVITY) {
					return toFirstEncounterOutcome(raced.attempt, item, true);
				}
				throw new LearnerRuleError('invalid_state_transition');
			}
			const receivedAt = input.receivedAt ?? now();
			const at = input.occurredAt ?? input.now ?? receivedAt;
			const fresh = await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'receptive'),
				...fsrsOptions
			});
			const receptiveFsrs = applyLearnabilityDifficulty(
				await reviewFsrsCard(fresh, 'good', at, fsrsOptions),
				await learnabilityFor(item.senseId)
			);
			const update: LearnerItemUpdate = {
				masteryState: 'noticed',
				receptiveFsrs,
				productiveFsrs: item.productiveFsrs,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				version: item.version + 1,
				updatedAt: at
			};
			const result: LearnerAttemptResult = {
				firstEncounter: true,
				stateBefore: 'captured',
				stateAfter: 'noticed',
				nowYouAttempts: parsed.nowYouAttempts,
				copied: parsed.copied,
				personalSentence: parsed.personalSentence,
				pendingEvaluation: false
			};
			const attempt: NewLearnerAttempt = {
				id: parsed.attemptId,
				learnerId: learner,
				learnerItemId: item.id,
				taskId: null,
				activityType: FIRST_ENCOUNTER_ACTIVITY,
				track: 'productive',
				examPart: 'RUE1',
				subskillCodes: ['RUE1.PHRV'],
				verb: 'encountered',
				response: { nowYou: parsed.nowYou, personalSentence: parsed.personalSentence },
				result,
				occurredAt: at,
				receivedAt,
				examItemId: null,
				family: 'production',
				clockSkew: input.clockSkew === true
			};
			const recorded = await repository.recordAttempt({
				attempt,
				reviewLog: null,
				itemUpdate: {
					learnerId: learner,
					itemId: item.id,
					expectedVersion: item.version,
					update
				}
			});
			if (recorded.status === 'stale') continue;
			if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
			if (!recorded.item) throw new LearnerRuleError('item_not_found');
			return toFirstEncounterOutcome(
				recorded.attempt,
				recorded.item,
				recorded.status === 'duplicate'
			);
		}
		throw new LearnerRuleError('attempt_conflict');
	}

	/** H-304: pendientes RN-01 del aprendiz (orden `pending_for`, `created_at`). */
	async function listPendingFirstEncounters(
		learnerId: string
	): Promise<PendingFirstEncounterRecord[]> {
		const learner = assertLearnerId(learnerId);
		return repository.listPendingFirstEncounters(learner);
	}

	/**
	 * H-304: promueve los primeros encuentros pending cuyo `pending_for <=
	 * localDay`, como máximo `maxCount` (cupo RN-01 del día): `captured →
	 * noticed` + tarjeta receptiva `good` (FSRS) en `at`, y borra la fila
	 * pending. Idempotente: si el ítem ya no está `captured`, limpia la fila.
	 */
	async function promotePendingFirstEncounters(
		learnerId: string,
		options: { localDay: string; maxCount: number; now?: Date }
	): Promise<{ promoted: number; itemIds: string[] }> {
		const learner = assertLearnerId(learnerId);
		const localDay = typeof options.localDay === 'string' ? options.localDay : '';
		if (!isValidIsoDate(localDay)) throw new LearnerRuleError('invalid_attempt');
		const at = options.now ?? now();
		const pending = await repository.listPendingFirstEncounters(learner);
		const due = pending.filter((row) => row.pendingFor <= localDay);
		const itemIds: string[] = [];
		for (const row of due) {
			if (itemIds.length >= Math.max(0, Math.floor(options.maxCount))) break;
			const item = await repository.findItemById(learner, row.learnerItemId);
			if (!item || item.masteryState !== 'captured') {
				await repository.deletePendingFirstEncounter(learner, row.learnerItemId);
				continue;
			}
			// H-802: H-304 no promueve ni borra filas pending de dictogloss (las
			// promueve H-802 con su cupo global/5).
			if (item.origin === 'dictogloss') continue;
			const fresh = await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'receptive'),
				...fsrsOptions
			});
			const receptiveFsrs = applyLearnabilityDifficulty(
				await reviewFsrsCard(fresh, 'good', at, fsrsOptions),
				await learnabilityFor(item.senseId)
			);
			const updated = await repository.updateItem(learner, item.id, {
				masteryState: 'noticed',
				receptiveFsrs,
				productiveFsrs: item.productiveFsrs,
				advanceDays: [],
				consecutiveAgain: { ...ZERO_CONSECUTIVE_AGAIN },
				version: item.version + 1,
				updatedAt: at,
				promotedAt: at
			});
			if (!updated) continue;
			await repository.deletePendingFirstEncounter(learner, row.learnerItemId);
			itemIds.push(item.id);
		}
		return { promoted: itemIds.length, itemIds };
	}

	// -----------------------------------------------------------------------
	// H-205 · sync: pull por cursor y aplicación con recálculo §4
	// -----------------------------------------------------------------------

	function toSyncedItemView(item: LearnerItemRecord): SyncedItemView {
		return { ...toItemView(item), serverSeq: item.serverSeq };
	}

	/** Orden canónico §4: (`occurred_at`, `id`) ascendente. */
	function compareAttemptOrder(
		a: { occurredAt: Date; id: string },
		b: { occurredAt: Date; id: string }
	): number {
		const diff = a.occurredAt.getTime() - b.occurredAt.getTime();
		if (diff !== 0) return diff;
		return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
	}

	function attemptRecordFromNew(attempt: NewLearnerAttempt): AttemptRecord {
		return { ...attempt, serverSeq: 0 };
	}

	/** `map-v1` + hechos → nota y `result` canónico (misma forma que H-201). */
	function gradedResultFor(
		family: AttemptInputFamily,
		facts: RecordAttemptFacts,
		alsoReviewReceptive: boolean | undefined
	): { grade: AttemptGrade; result: LearnerAttemptResult } {
		let grade: AttemptGrade;
		if (family === 'free_production') {
			if (facts.detected !== true) throw new LearnerRuleError('invalid_attempt');
			grade = 'good';
		} else {
			const mappingFamily: MappingFamily =
				family === 'recognition'
					? 'recognition'
					: family === 'cued_recall'
						? 'cued_recall'
						: 'production';
			grade = mapAttemptToGrade(mappingFamily, {
				correct: facts.correct === true,
				latencyMs: facts.latencyMs ?? null,
				hintsUsed: facts.hintsUsed ?? null,
				secondAttempt: facts.secondAttempt ?? null,
				minorErrorAccepted: facts.minorErrorAccepted ?? null
			});
		}
		const detected = family === 'free_production' && facts.detected === true;
		const result: LearnerAttemptResult = {
			correct: family === 'free_production' ? detected : facts.correct === true,
			grade,
			latencyMs: facts.latencyMs ?? null,
			hintsUsed: facts.hintsUsed ?? 0,
			secondAttempt: facts.secondAttempt === true,
			minorErrorAccepted: facts.minorErrorAccepted === true,
			detected,
			pendingEvaluation: false,
			mappingVersion: MAPPING_VERSION,
			...(typeof alsoReviewReceptive === 'boolean' ? { alsoReviewReceptive } : {})
		};
		return { grade, result };
	}

	interface ReplayOutcome {
		masteryState: MasteryState;
		receptiveFsrs: StoredFsrsCard | null;
		productiveFsrs: StoredFsrsCard | null;
		advanceDays: string[];
		consecutiveAgain: ConsecutiveAgain;
		reviewLogs: ReviewLogRecord[];
	}

	/**
	 * H-205 §4: rehace un ítem desde su siembra aplicando TODOS sus intentos en
	 * (`occurred_at`, `id`) con `map-v1` + `fsrs-params-v1`. Sustituye estado,
	 * FSRS y ReviewLogs; solo cuenta la diferencia final (sin eventos R1).
	 *
	 * Siembra: `origin='placement'` → `recognized` con receptiva `good` +
	 * productiva nueva en `createdAt`; si hay algún `first_encounter` →
	 * `captured` (el propio intento hace captured→noticed); si no (ítems H-102
	 * con primer encuentro sin Attempt) → `noticed` con receptiva `good` en
	 * `createdAt`. Los `pending_evaluation` no tocan estado/FSRS/ReviewLogs.
	 * `alsoReviewReceptive` se usa guardado; si falta (intentos anteriores a
	 * 0010) se infiere por vencimiento de la receptiva al final del día local
	 * del intento (regla de la cola H-202/H-204). Lanza
	 * `invalid_state_transition`/`invalid_attempt` si la secuencia no es válida
	 * (el sync rechaza la mutación y no persiste nada).
	 */
	async function replayItemFromAttempts(input: {
		item: LearnerItemRecord;
		attempts: AttemptRecord[];
		timeZone: string;
		existingReviewLogs: ReviewLogRecord[];
		receivedAt: Date;
	}): Promise<ReplayOutcome> {
		const { item, timeZone, existingReviewLogs, receivedAt } = input;
		const ordered = [...input.attempts].sort(compareAttemptOrder);
		const hasFirstEncounter = ordered.some((a) => a.activityType === FIRST_ENCOUNTER_ACTIVITY);
		let state: MasteryState;
		let receptive: StoredFsrsCard | null = null;
		let productive: StoredFsrsCard | null = null;
		let advanceDays: string[] = [];
		let consecutiveAgain: ConsecutiveAgain = { ...ZERO_CONSECUTIVE_AGAIN };
		if (item.origin === 'placement') {
			const at = item.createdAt;
			state = 'recognized';
			receptive = await reviewFsrsCard(
				await newFsrsCard(at, { cardId: cardIdFor(item.id, 'receptive'), ...fsrsOptions }),
				'good',
				at,
				fsrsOptions
			);
			productive = await newFsrsCard(at, {
				cardId: cardIdFor(item.id, 'productive'),
				...fsrsOptions
			});
		} else if (hasFirstEncounter) {
			state = 'captured';
		} else {
			const at = item.createdAt;
			state = 'noticed';
			receptive = await reviewFsrsCard(
				await newFsrsCard(at, { cardId: cardIdFor(item.id, 'receptive'), ...fsrsOptions }),
				'good',
				at,
				fsrsOptions
			);
		}
		const existingLogByAttempt = new Map(existingReviewLogs.map((log) => [log.attemptId, log]));
		const reviewLogs: ReviewLogRecord[] = [];
		for (const attempt of ordered) {
			if (attempt.activityType === FIRST_ENCOUNTER_ACTIVITY) {
				if (state !== 'captured') throw new LearnerRuleError('invalid_state_transition');
				const at = attempt.occurredAt;
				receptive = await reviewFsrsCard(
					await newFsrsCard(at, { cardId: cardIdFor(item.id, 'receptive'), ...fsrsOptions }),
					'good',
					at,
					fsrsOptions
				);
				state = 'noticed';
				advanceDays = [];
				consecutiveAgain = { ...ZERO_CONSECUTIVE_AGAIN };
				continue;
			}
			const result = attempt.result;
			if (result?.pendingEvaluation === true) continue;
			if (result?.firstEncounter === true) throw new LearnerRuleError('invalid_attempt');
			const family = attempt.family;
			if (
				family !== 'recognition' &&
				family !== 'cued_recall' &&
				family !== 'production' &&
				family !== 'free_production'
			) {
				throw new LearnerRuleError('invalid_attempt');
			}
			if (result?.mappingVersion && result.mappingVersion !== MAPPING_VERSION) {
				// R1 solo tiene map-v1; un intento de otra versión no se puede rehacer.
				throw new LearnerRuleError('invalid_attempt');
			}
			// H-205 PR3: un intento evaluado usa la nota de su categoría (no map-v1);
			// en free_production manda la detección: true → good (transferencia),
			// false → again como fallo productivo (sin transferir; se progresa con
			// semántica de `production` para no disparar applyTransferDetection).
			let grade: AttemptGrade;
			let progression: ReturnType<typeof applyAttemptProgression>;
			const evaluation = result?.evaluation;
			if (evaluation !== undefined) {
				if (!isEvaluationCategory(evaluation.category)) {
					throw new LearnerRuleError('invalid_attempt');
				}
				if (family !== 'production' && family !== 'free_production') {
					throw new LearnerRuleError('invalid_attempt');
				}
				if (family === 'free_production' && typeof evaluation.detected !== 'boolean') {
					throw new LearnerRuleError('invalid_attempt');
				}
				if (!isFamilyAllowedForState(state, family)) {
					throw new LearnerRuleError('invalid_state_transition');
				}
				grade = gradeForEvaluation(family, evaluation.category, evaluation.detected);
				const progressionFamily =
					family === 'free_production' && evaluation.detected !== true
						? 'production'
						: family;
				const localDayEval = localDateInTimezone(attempt.occurredAt, timeZone);
				progression = applyAttemptProgression(
					{ masteryState: state, advanceDays, consecutiveAgain },
					progressionFamily,
					grade,
					localDayEval
				);
			} else {
				if (!isFamilyAllowedForState(state, family)) {
					throw new LearnerRuleError('invalid_state_transition');
				}
				if (family === 'free_production') {
					if (result?.detected === true) grade = 'good';
					else if (isAttemptGrade(result?.grade)) grade = result.grade;
					else throw new LearnerRuleError('invalid_attempt');
				} else if (typeof result?.correct === 'boolean') {
					const mappingFamily: MappingFamily =
						family === 'recognition'
							? 'recognition'
							: family === 'cued_recall'
								? 'cued_recall'
								: 'production';
					grade = mapAttemptToGrade(mappingFamily, {
						correct: result.correct,
						latencyMs: result.latencyMs ?? null,
						hintsUsed: result.hintsUsed ?? null,
						secondAttempt: result.secondAttempt ?? null,
						minorErrorAccepted: result.minorErrorAccepted ?? null
					});
				} else if (isAttemptGrade(result?.grade)) {
					grade = result.grade;
				} else {
					throw new LearnerRuleError('invalid_attempt');
				}
				const localDay = localDateInTimezone(attempt.occurredAt, timeZone);
				progression = applyAttemptProgression(
					{ masteryState: state, advanceDays, consecutiveAgain },
					family,
					grade,
					localDay
				);
			}
			const localDay = localDateInTimezone(attempt.occurredAt, timeZone);
			const track = familyTrack(family);
			const cardBefore = track === 'receptive' ? receptive : productive;
			if (!cardBefore) throw new LearnerRuleError('invalid_state_transition');
			const reviewed = await reviewFsrsCard(cardBefore, grade, attempt.occurredAt, fsrsOptions);
			let nextReceptive = receptive;
			let nextProductive = productive;
			if (track === 'receptive') nextReceptive = reviewed;
			else nextProductive = reviewed;
			if (track === 'productive' && receptive) {
				const dueByEnd =
					new Date(receptive.dueAt).getTime() <= localDayEndUtc(localDay, timeZone).getTime();
				const also =
					result?.alsoReviewReceptive === true ||
					(result?.alsoReviewReceptive === undefined && dueByEnd);
				if (also) {
					const capped: AttemptGrade = grade === 'easy' ? 'good' : grade;
					nextReceptive = await reviewFsrsCard(
						receptive,
						capped,
						attempt.occurredAt,
						fsrsOptions
					);
				}
			}
			if (progression.createProductiveCard) {
				nextProductive = applyLearnabilityDifficulty(
					await newFsrsCard(attempt.occurredAt, {
						enableFuzz,
						cardId: `${item.id}:productive`
					}),
					await learnabilityFor(item.senseId)
				);
			}
			if (progression.clearProductiveCard) nextProductive = null;
			reviewLogs.push({
				id: existingLogByAttempt.get(attempt.id)?.id ?? ids.v7(receivedAt),
				attemptId: attempt.id,
				learnerItemId: item.id,
				track,
				grade,
				stateBefore: state,
				stateAfter: progression.masteryState,
				fsrsBefore: cardBefore,
				fsrsAfter: reviewed,
				mappingVersion: MAPPING_VERSION,
				paramsVersion: FSRS_PARAMS_VERSION,
				fsrsLibVersion: FSRS_LIB_VERSION,
				reviewedAt: attempt.occurredAt
			});
			state = progression.masteryState;
			advanceDays = [...progression.advanceDays];
			consecutiveAgain = { ...progression.consecutiveAgain };
			receptive = nextReceptive;
			productive = nextProductive;
		}
		return {
			masteryState: state,
			receptiveFsrs: receptive,
			productiveFsrs: productive,
			advanceDays,
			consecutiveAgain,
			reviewLogs
		};
	}

	/**
	 * H-205: aplica un intento recibido por sync. Si es posterior a todos los
	 * existentes del ítem → camino incremental H-201 (`recordAttempt`); si es
	 * más antiguo (o empata con id menor) → replay §4. `occurredAt` ya viene
	 * corregido por clock skew; `clockSkew`/`receivedAt` se guardan. Idempotente
	 * por `attemptId`: mismo id → `{ duplicate: true }` sin tocar nada.
	 */
	async function applySyncAttempt(
		learnerId: string,
		input: RecordAttemptInput
	): Promise<SyncApplyOutcome> {
		const learner = assertLearnerId(learnerId);
		const parsed = parseAttemptInput(input);
		const receivedAt = input.receivedAt ?? now();
		const timeZone = await timezoneFor(learner);
		const existingAttempt = await repository.findAttemptById(learner, parsed.attemptId);
		if (existingAttempt) {
			if (
				existingAttempt.attempt.learnerItemId !== parsed.learnerItemId ||
				existingAttempt.attempt.activityType === FIRST_ENCOUNTER_ACTIVITY
			) {
				throw new LearnerRuleError('attempt_conflict');
			}
			return { duplicate: true };
		}
		for (let loop = 0; loop < 3; loop += 1) {
			const item = await repository.findItemById(learner, parsed.learnerItemId);
			if (!item) throw new LearnerRuleError('item_not_found');
			const existing = await repository.listAttempts(learner, {
				itemIds: [item.id],
				limit: 501
			});
			if (existing.length > 500) throw new LearnerRuleError('attempt_conflict');
			const raced = existing.find((a) => a.id === parsed.attemptId);
			if (raced) {
				if (raced.learnerItemId !== parsed.learnerItemId) {
					throw new LearnerRuleError('attempt_conflict');
				}
				return { duplicate: true };
			}
			const isNewest = existing.every(
				(a) => compareAttemptOrder(a, { occurredAt: parsed.occurredAt, id: parsed.attemptId }) < 0
			);
			if (isNewest) {
				const outcome = await recordAttempt(learner, {
					...input,
					receivedAt,
					clockSkew: input.clockSkew === true
				});
				return { duplicate: outcome.duplicate };
			}
			const baseAttempt = {
				id: parsed.attemptId,
				learnerId: learner,
				learnerItemId: item.id,
				taskId: parsed.taskId,
				activityType: parsed.activityType,
				examPart: parsed.examPart,
				subskillCodes: parsed.subskillCodes,
				verb: parsed.verb,
				response: parsed.response,
				occurredAt: parsed.occurredAt,
				receivedAt,
				examItemId: null,
				clockSkew: input.clockSkew === true
			};
			let newAttempt: NewLearnerAttempt;
			if (parsed.pendingEvaluation) {
				newAttempt = {
					...baseAttempt,
					track: 'productive',
					family: parsed.family,
					result: { pendingEvaluation: true }
				};
			} else {
				const facts = parsed.facts as RecordAttemptFacts;
				const graded = gradedResultFor(parsed.family, facts, parsed.alsoReviewReceptive);
				newAttempt = {
					...baseAttempt,
					track: familyTrack(parsed.family),
					family: parsed.family,
					result: graded.result
				};
			}
			const existingLogs = await repository.listReviewLogs(learner, { itemId: item.id });
			const replay = await replayItemFromAttempts({
				item,
				attempts: [...existing, attemptRecordFromNew(newAttempt)],
				timeZone,
				existingReviewLogs: existingLogs,
				receivedAt
			});
			const recorded = await repository.recordAttemptWithReplay({
				attempt: newAttempt,
				learnerId: learner,
				itemId: item.id,
				expectedVersion: item.version,
				update: {
					masteryState: replay.masteryState,
					receptiveFsrs: replay.receptiveFsrs,
					productiveFsrs: replay.productiveFsrs,
					advanceDays: replay.advanceDays,
					consecutiveAgain: replay.consecutiveAgain,
					version: item.version + 1,
					updatedAt: receivedAt
				},
				reviewLogs: replay.reviewLogs
			});
			if (recorded.status === 'stale') continue;
			if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
			return { duplicate: recorded.status === 'duplicate' };
		}
		throw new LearnerRuleError('attempt_conflict');
	}

	function buildFirstEncounterAttempt(
		parsed: ReturnType<typeof parseFirstEncounterInput>,
		learnerId: string,
		itemId: string,
		at: Date,
		receivedAt: Date,
		clockSkew: boolean
	): NewLearnerAttempt {
		const result: LearnerAttemptResult = {
			firstEncounter: true,
			stateBefore: 'captured',
			stateAfter: 'noticed',
			nowYouAttempts: parsed.nowYouAttempts,
			copied: parsed.copied,
			personalSentence: parsed.personalSentence,
			pendingEvaluation: false
		};
		return {
			id: parsed.attemptId,
			learnerId,
			learnerItemId: itemId,
			taskId: null,
			activityType: FIRST_ENCOUNTER_ACTIVITY,
			track: 'productive',
			examPart: 'RUE1',
			subskillCodes: ['RUE1.PHRV'],
			verb: 'encountered',
			response: { nowYou: parsed.nowYou, personalSentence: parsed.personalSentence },
			result,
			occurredAt: at,
			receivedAt,
			examItemId: null,
			family: 'production',
			clockSkew
		};
	}

	/**
	 * H-205: primer encuentro recibido por sync. Sin intentos previos del ítem →
	 * camino H-207 normal (captured→noticed; si el ítem no está captured →
	 * `invalid_state_transition`). Con intentos previos → replay §4 (p. ej., el
	 * first encounter llega tarde y hay que rehacer en orden). Idempotente por
	 * `attemptId`. `occurredAt` ya viene corregido por clock skew.
	 */
	async function applySyncFirstEncounter(
		learnerId: string,
		input: FirstEncounterAttemptInput
	): Promise<SyncApplyOutcome> {
		const learner = assertLearnerId(learnerId);
		const parsed = parseFirstEncounterInput(input);
		const receivedAt = input.receivedAt ?? now();
		const at = input.occurredAt ?? input.now ?? receivedAt;
		const existing = await repository.findAttemptById(learner, parsed.attemptId);
		if (existing) {
			if (
				existing.attempt.activityType !== FIRST_ENCOUNTER_ACTIVITY ||
				existing.attempt.learnerItemId !== parsed.learnerItemId
			) {
				throw new LearnerRuleError('attempt_conflict');
			}
			return { duplicate: true };
		}
		const timeZone = await timezoneFor(learner);
		for (let loop = 0; loop < 3; loop += 1) {
			const item = await repository.findItemById(learner, parsed.learnerItemId);
			if (!item) throw new LearnerRuleError('item_not_found');
			const existingAttempts = await repository.listAttempts(learner, {
				itemIds: [item.id],
				limit: 501
			});
			if (existingAttempts.length > 500) throw new LearnerRuleError('attempt_conflict');
			const raced = existingAttempts.find((a) => a.id === parsed.attemptId);
			if (raced) {
				if (
					raced.activityType !== FIRST_ENCOUNTER_ACTIVITY ||
					raced.learnerItemId !== parsed.learnerItemId
				) {
					throw new LearnerRuleError('attempt_conflict');
				}
				return { duplicate: true };
			}
			if (existingAttempts.length === 0) {
				const outcome = await recordFirstEncounter(learner, {
					...input,
					occurredAt: at,
					receivedAt,
					clockSkew: input.clockSkew === true
				});
				return { duplicate: outcome.duplicate };
			}
			const newAttempt = buildFirstEncounterAttempt(
				parsed,
				learner,
				item.id,
				at,
				receivedAt,
				input.clockSkew === true
			);
			const existingLogs = await repository.listReviewLogs(learner, { itemId: item.id });
			const replay = await replayItemFromAttempts({
				item,
				attempts: [...existingAttempts, attemptRecordFromNew(newAttempt)],
				timeZone,
				existingReviewLogs: existingLogs,
				receivedAt
			});
			const recorded = await repository.recordAttemptWithReplay({
				attempt: newAttempt,
				learnerId: learner,
				itemId: item.id,
				expectedVersion: item.version,
				update: {
					masteryState: replay.masteryState,
					receptiveFsrs: replay.receptiveFsrs,
					productiveFsrs: replay.productiveFsrs,
					advanceDays: replay.advanceDays,
					consecutiveAgain: replay.consecutiveAgain,
					version: item.version + 1,
					updatedAt: receivedAt
				},
				reviewLogs: replay.reviewLogs
			});
			if (recorded.status === 'stale') continue;
			if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
			return { duplicate: recorded.status === 'duplicate' };
		}
		throw new LearnerRuleError('attempt_conflict');
	}

	/** H-205 pull: ítems con `server_seq > cursor` (orden asc) + `hasMore`. */
	async function listChangedItemsSince(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncItemsDelta> {
		const learner = assertLearnerId(learnerId);
		const limit = Math.min(500, Math.max(1, Math.floor(options.limit)));
		const cursor = Math.max(0, Math.floor(options.cursor));
		const rows = await repository.listItemsSince(learner, cursor, limit + 1);
		return {
			items: rows.slice(0, limit).map(toSyncedItemView),
			hasMore: rows.length > limit
		};
	}

	/** H-205 pull: intentos con `server_seq > cursor` (orden asc; incluye pending). */
	async function listChangedAttemptsSince(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncAttemptsDelta> {
		const learner = assertLearnerId(learnerId);
		const limit = Math.min(500, Math.max(1, Math.floor(options.limit)));
		const cursor = Math.max(0, Math.floor(options.cursor));
		const rows = await repository.listAttemptsSince(learner, cursor, limit + 1);
		return {
			attempts: rows.slice(0, limit).map(toAttemptView),
			hasMore: rows.length > limit
		};
	}

	// -----------------------------------------------------------------------
	// H-303 · contextos y triage de capturas
	// -----------------------------------------------------------------------

	function toSyncedContextView(context: LearnerContextRecord): SyncedContextView {
		return {
			id: context.id,
			learnerItemId: context.learnerItemId,
			kind: context.kind,
			text: context.text,
			source: context.source,
			createdAt: context.createdAt.toISOString(),
			serverSeq: context.serverSeq
		};
	}

	/** H-303 pull: contextos con `server_seq > cursor` (solo del aprendiz). */
	async function listChangedContextsSince(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncContextsDelta> {
		const learner = assertLearnerId(learnerId);
		const limit = Math.min(500, Math.max(1, Math.floor(options.limit)));
		const cursor = Math.max(0, Math.floor(options.cursor));
		const rows = await repository.listContextsSince(learner, cursor, limit + 1);
		return {
			contexts: rows.slice(0, limit).map(toSyncedContextView),
			hasMore: rows.length > limit
		};
	}

	/**
	 * H-303 · aplica el triage confirmado de una captura (ensure o retiro) de
	 * forma idempotente. `high_value`+sense: ítem existente del sense (no
	 * duplica; contexto `book` solo si falta `(item, source)`) o ítem `captured`
	 * `origin:'capture'` + `capture_id` + contexto. `book_only`/`low_frequency`/
	 * `high_value` sin sense/`null` (des-confirmar): retira contexto
	 * `source=captureId` y borra el ítem solo si lo creó esta captura, sigue
	 * `captured`, sin intentos y sin otra captura/contexto. Devuelve `senseId` =
	 * sense real del ítem devuelto.
	 */
	async function applyCaptureTriage(
		learnerId: string,
		input: ApplyCaptureTriageInput
	): Promise<AppliedCaptureTriage> {
		const learner = assertLearnerId(learnerId);
		if (!input || typeof input !== 'object') throw new LearnerRuleError('invalid_capture');
		const captureId = typeof input.captureId === 'string' ? input.captureId.trim() : '';
		if (!UUID_PATTERN.test(captureId)) throw new LearnerRuleError('invalid_capture');
		if (input.triageFinal !== null && !isCaptureTriageFinal(input.triageFinal)) {
			throw new LearnerRuleError('invalid_triage');
		}
		let senseId: string | null = null;
		if (input.senseId !== null && input.senseId !== undefined) {
			const candidate = typeof input.senseId === 'string' ? input.senseId.trim() : '';
			if (!UUID_PATTERN.test(candidate)) throw new LearnerRuleError('invalid_target');
			senseId = candidate;
		}
		let learnerItemIdHint: string | null = null;
		if (input.learnerItemId !== null && input.learnerItemId !== undefined) {
			const candidate =
				typeof input.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
			if (!UUID_PATTERN.test(candidate)) throw new LearnerRuleError('invalid_target');
			learnerItemIdHint = candidate;
		}
		const at = now();
		return await repository.applyCaptureTriage(learner, {
			captureId,
			senseId,
			triageFinal: input.triageFinal,
			contextText: truncateBookContextText(input.sentence ?? null),
			itemReferencedByOtherCapture: input.itemReferencedByOtherCapture === true,
			learnerItemIdHint,
			at,
			newItemId: ids.v7(at),
			newContextId: ids.v7(at)
		});
	}

	/** Punto 55 · Review/Don't review de una captura (gateway content→learner). */
	async function applyCaptureReview(
		learnerId: string,
		input: {
			captureId: string;
			reviewChoice: 'review' | 'skip';
			senseId: string | null;
			sentence: string | null;
			itemReferencedByOtherCapture?: boolean;
			learnerItemId?: string | null;
		}
	) {
		const learner = assertLearnerId(learnerId);
		if (!input || typeof input !== 'object') throw new LearnerRuleError('invalid_capture');
		const captureId = typeof input.captureId === 'string' ? input.captureId.trim() : '';
		if (!UUID_PATTERN.test(captureId)) throw new LearnerRuleError('invalid_capture');
		if (input.reviewChoice !== 'review' && input.reviewChoice !== 'skip') {
			throw new LearnerRuleError('invalid_triage');
		}
		let senseId: string | null = null;
		if (input.senseId !== null && input.senseId !== undefined) {
			const candidate = typeof input.senseId === 'string' ? input.senseId.trim() : '';
			if (!UUID_PATTERN.test(candidate)) throw new LearnerRuleError('invalid_target');
			senseId = candidate;
		}
		let hint: string | null = null;
		if (input.learnerItemId !== null && input.learnerItemId !== undefined) {
			const candidate = typeof input.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
			if (!UUID_PATTERN.test(candidate)) throw new LearnerRuleError('invalid_target');
			hint = candidate;
		}
		const at = now();
		return await repository.applyCaptureReview(learner, {
			captureId,
			reviewChoice: input.reviewChoice,
			senseId,
			contextText: truncateBookContextText(input.sentence ?? null),
			itemReferencedByOtherCapture: input.itemReferencedByOtherCapture === true,
			learnerItemIdHint: hint,
			at,
			newItemId: ids.v7(at),
			newContextId: ids.v7(at)
		});
	}

	/** Punto 51 · cambiar significado de una captura y reiniciar el SRS del nuevo sentido. */
	async function changeCaptureMeaning(
		learnerId: string,
		input: {
			captureId: string;
			senseId: string | null;
			sentence: string | null;
			previousSenseId: string | null;
			previousLearnerItemId: string | null;
			itemReferencedByOtherCapture?: boolean;
		}
	) {
		const learner = assertLearnerId(learnerId);
		if (!input || typeof input !== 'object') throw new LearnerRuleError('invalid_capture');
		const captureId = typeof input.captureId === 'string' ? input.captureId.trim() : '';
		if (!UUID_PATTERN.test(captureId)) throw new LearnerRuleError('invalid_capture');
		const optionalUuid = (value: string | null | undefined): string | null => {
			if (value === null || value === undefined) return null;
			const candidate = typeof value === 'string' ? value.trim() : '';
			if (!UUID_PATTERN.test(candidate)) throw new LearnerRuleError('invalid_target');
			return candidate;
		};
		const senseId = optionalUuid(input.senseId);
		const at = now();
		return await repository.changeCaptureMeaning(learner, {
			captureId,
			senseId,
			contextText: truncateBookContextText(input.sentence ?? null),
			previousSenseId: optionalUuid(input.previousSenseId),
			previousLearnerItemId: optionalUuid(input.previousLearnerItemId),
			itemReferencedByOtherCapture: input.itemReferencedByOtherCapture === true,
			at,
			newItemId: ids.v7(at),
			newContextId: ids.v7(at)
		});
	}

	// -----------------------------------------------------------------------
	// H-205 PR3 · pending evaluation y preview de outcomes offline
	// -----------------------------------------------------------------------

	/**
	 * H-205 PR3 (srs.md §4.4): intentos `pending_evaluation` del aprendiz en
	 * orden (`occurred_at`, `id`), listos para evaluar al sincronizar.
	 */
	async function listPendingEvaluationAttempts(
		learnerId: string,
		options: { limit?: number } = {}
	): Promise<AttemptView[]> {
		const learner = assertLearnerId(learnerId);
		const limit = Math.min(500, Math.max(1, Math.floor(options.limit ?? 500)));
		const rows = await repository.listPendingAttempts(learner, limit);
		return rows.map(toAttemptView);
	}

	/**
	 * H-205 PR3: evalúa un intento pending y aplica su efecto con el replay §4
	 * (todos los intentos del ítem en orden; ReviewLogs regenerados). Hasta
	 * evaluar, el intento no toca FSRS/estado ni tiene ReviewLog.
	 *
	 * - Idempotente: si el intento ya no está pending → `not_pending`; si no
	 *   existe (u otro aprendiz) → `not_found`.
	 * - `invalid`: la categoría/detección no valen para la familia, o la
	 *   secuencia resultante no es válida para el replay → **el intento sigue
	 *   pending** y no se toca el estado (se reintentará en otro sync).
	 * - `stale` por concurrencia (ítem o intento cambiaron) → reintenta hasta 3.
	 */
	async function applyEvaluatedAttempt(
		learnerId: string,
		input: { attemptId: string; verdict: PendingEvaluationVerdict }
	): Promise<EvaluatePendingOutcome> {
		const learner = assertLearnerId(learnerId);
		if (typeof input.attemptId !== 'string' || !UUID_PATTERN.test(input.attemptId)) {
			throw new LearnerRuleError('invalid_attempt');
		}
		const verdict = input.verdict;
		if (!verdict || !isEvaluationCategory(verdict.category)) {
			throw new LearnerRuleError('invalid_attempt');
		}
		const timeZone = await timezoneFor(learner);
		for (let loop = 0; loop < 3; loop += 1) {
			const existing = await repository.findAttemptById(learner, input.attemptId);
			if (!existing || existing.attempt.learnerId !== learner) return 'not_found';
			const attempt = existing.attempt;
			if (attempt.result?.pendingEvaluation !== true) return 'not_pending';
			if (!attempt.learnerItemId) return 'invalid';
			const family = attempt.family;
			if (family !== 'production' && family !== 'free_production') return 'invalid';
			if (family === 'free_production' && typeof verdict.detected !== 'boolean') {
				return 'invalid';
			}
			const item = await repository.findItemById(learner, attempt.learnerItemId);
			if (!item) return 'invalid';
			const detected = family === 'free_production' ? verdict.detected === true : undefined;
			const grade = gradeForEvaluation(family, verdict.category, detected);
			const evaluation: AttemptEvaluation = {
				category: verdict.category,
				...(detected !== undefined ? { detected } : {}),
				evaluator: verdict.evaluator,
				version: verdict.version
			};
			const evaluatedResult: LearnerAttemptResult = {
				correct: grade !== 'again',
				grade,
				latencyMs: null,
				hintsUsed: 0,
				secondAttempt: false,
				minorErrorAccepted: family !== 'free_production' && verdict.category === 'minor_error',
				...(detected !== undefined ? { detected } : {}),
				pendingEvaluation: false,
				evaluation,
				...(attempt.result?.alsoReviewReceptive !== undefined
					? { alsoReviewReceptive: attempt.result.alsoReviewReceptive }
					: {})
			};
			const itemAttempts = await repository.listAttempts(learner, {
				itemIds: [item.id],
				limit: 500
			});
			if (itemAttempts.length > 500 || !itemAttempts.some((a) => a.id === attempt.id)) {
				return 'invalid';
			}
			const updatedAttempts = itemAttempts.map((a) =>
				a.id === attempt.id ? { ...a, result: evaluatedResult } : a
			);
			const existingLogs = await repository.listReviewLogs(learner, { itemId: item.id });
			const receivedAt = now();
			let replay: ReplayOutcome;
			try {
				replay = await replayItemFromAttempts({
					item,
					attempts: updatedAttempts,
					timeZone,
					existingReviewLogs: existingLogs,
					receivedAt
				});
			} catch (caught) {
				if (caught instanceof LearnerRuleError) return 'invalid';
				throw caught;
			}
			const recorded = await repository.evaluateAttemptWithReplay({
				learnerId: learner,
				attemptId: attempt.id,
				itemId: item.id,
				result: evaluatedResult,
				expectedVersion: item.version,
				update: {
					masteryState: replay.masteryState,
					receptiveFsrs: replay.receptiveFsrs,
					productiveFsrs: replay.productiveFsrs,
					advanceDays: replay.advanceDays,
					consecutiveAgain: replay.consecutiveAgain,
					version: item.version + 1,
					updatedAt: receivedAt
				},
				reviewLogs: replay.reviewLogs
			});
			if (recorded.status === 'stale') continue;
			if (recorded.status === 'conflict') return 'invalid';
			return 'applied';
		}
		return 'invalid';
	}

	/**
	 * H-205 PR3: simula, sin persistir, el efecto de un intento determinista
	 * (reconocimiento/recuerdo) con cada nota posible sobre el ítem actual.
	 * Lo usa el bundle offline para dar `outcomes[grade].item` y `movedUp`.
	 * Mismo cálculo que `recordAttempt` (map-v1 ya aplicado por el llamador;
	 * aquí la nota es la entrada): FSRS, avance, rachas, productiva nueva,
	 * `alsoReviewReceptive` con tope `good`.
	 */
	async function previewAttemptOutcomes(
		learnerId: string,
		input: {
			learnerItemId: string;
			family: AttemptInputFamily;
			grades: readonly AttemptGrade[];
			occurredAt: Date;
			alsoReviewReceptive?: boolean;
		}
	): Promise<AttemptOutcomePreview[]> {
		const learner = assertLearnerId(learnerId);
		const item = await repository.findItemById(learner, input.learnerItemId);
		if (!item || item.masteryState === 'captured') return [];
		if (!isFamilyAllowedForState(item.masteryState, input.family)) return [];
		if (Number.isNaN(input.occurredAt.getTime())) return [];
		const track = familyTrack(input.family);
		const cardBefore = track === 'receptive' ? item.receptiveFsrs : item.productiveFsrs;
		if (!cardBefore) return [];
		const timeZone = await timezoneFor(learner);
		const localDay = localDateInTimezone(input.occurredAt, timeZone);
		const previews: AttemptOutcomePreview[] = [];
		for (const grade of input.grades) {
			if (!isGradeAllowedForFamily(input.family, grade)) continue;
			const progression = applyAttemptProgression(
				{
					masteryState: item.masteryState,
					advanceDays: item.advanceDays,
					consecutiveAgain: item.consecutiveAgain
				},
				input.family,
				grade,
				localDay
			);
			const reviewed = await reviewFsrsCard(cardBefore, grade, input.occurredAt, fsrsOptions);
			let receptiveFsrs = item.receptiveFsrs;
			let productiveFsrs = item.productiveFsrs;
			if (track === 'receptive') receptiveFsrs = reviewed;
			else productiveFsrs = reviewed;
			if (track === 'productive' && item.receptiveFsrs && input.alsoReviewReceptive) {
				const capped: AttemptGrade = grade === 'easy' ? 'good' : grade;
				receptiveFsrs = await reviewFsrsCard(
					item.receptiveFsrs,
					capped,
					input.occurredAt,
					fsrsOptions
				);
			}
			if (progression.createProductiveCard) {
				productiveFsrs = applyLearnabilityDifficulty(
					await newFsrsCard(input.occurredAt, {
						enableFuzz,
						cardId: `${item.id}:productive`
					}),
					await learnabilityFor(item.senseId)
				);
			}
			if (progression.clearProductiveCard) productiveFsrs = null;
			const stateAfter = progression.masteryState;
			const movedUp = MASTERY_ORDER[stateAfter] > MASTERY_ORDER[item.masteryState];
			previews.push({
				grade,
				stateBefore: item.masteryState,
				stateAfter,
				movedUp,
				item: {
					masteryState: stateAfter,
					receptiveFsrs,
					productiveFsrs,
					advanceDays: [...progression.advanceDays],
					consecutiveAgain: { ...progression.consecutiveAgain },
					version: item.version + 1
				}
			});
		}
		return previews;
	}

	// -----------------------------------------------------------------------
	// H-305 · fin de capítulo / noticing C-07 / fallback 7 días
	// -----------------------------------------------------------------------

	function toChapterFinishView(record: ChapterFinishRecord): ChapterFinishView {
		return {
			chapterId: record.chapterId,
			finishedAt: record.finishedAt.toISOString(),
			frames: record.frames
		};
	}

	/** H-305: fin de capítulo del aprendiz (null si no terminó). Solo dueño. */
	async function getChapterFinish(
		learnerId: string,
		chapterId: string
	): Promise<ChapterFinishView | null> {
		const learner = assertLearnerId(learnerId);
		const chapter = typeof chapterId === 'string' ? chapterId.trim() : '';
		if (!UUID_PATTERN.test(chapter)) throw new LearnerRuleError('invalid_target');
		const record = await repository.findChapterFinish(learner, chapter);
		return record ? toChapterFinishView(record) : null;
	}

	/** H-305: capítulos terminados del aprendiz (ids + snapshot; solo suyos). */
	async function listChapterFinishes(learnerId: string): Promise<ChapterFinishView[]> {
		const learner = assertLearnerId(learnerId);
		const records = await repository.listChapterFinishes(learner);
		return records.map(toChapterFinishView);
	}

	/**
	 * H-305: termina un capítulo y noticia los marcos recibidos (ya filtrados por
	 * planning). Idempotente por (learner, chapter): si ya estaba terminado,
	 * devuelve el snapshot guardado sin crear ítems/contextos. Crea `noticed`
	 * con `origin:'core'`, contexto `book` (frase ≤400, `source=chapterId`) y
	 * tarjeta FSRS nueva (sin `produced_*`; sin FirstEncounter). Los ítems nuevos
	 * C-07 entran mañana como nuevos dentro de RN-01 (lo decide la cola).
	 */
	async function finishChapter(
		learnerId: string,
		input: FinishChapterInput
	): Promise<FinishChapterOutcome> {
		const learner = assertLearnerId(learnerId);
		const chapterId = typeof input?.chapterId === 'string' ? input.chapterId.trim() : '';
		if (!UUID_PATTERN.test(chapterId)) throw new LearnerRuleError('invalid_target');
		const at = input.now ?? now();
		const frames = Array.isArray(input.frames) ? input.frames : [];
		const prepared: Array<{
			frameId: string;
			senseId: string;
			functionId: string;
			functionLabel: string;
			phrase: string;
			match: { start: number; end: number };
			wave: 1 | 2;
			itemId: string;
			receptiveFsrs: Awaited<ReturnType<typeof newFsrsCard>>;
			contextText: string;
			contextSource: string;
		}> = [];
		for (const frame of frames) {
			const frameId = typeof frame?.frameId === 'string' ? frame.frameId.trim() : '';
			const senseId = typeof frame?.senseId === 'string' ? frame.senseId.trim() : '';
			const functionId = typeof frame?.functionId === 'string' ? frame.functionId.trim() : '';
			const functionLabel =
				typeof frame?.functionLabel === 'string' ? frame.functionLabel.trim() : '';
			const phrase = typeof frame?.phrase === 'string' ? frame.phrase.trim() : '';
			const start = frame?.match?.start;
			const end = frame?.match?.end;
			if (
				frameId.length === 0 ||
				!UUID_PATTERN.test(senseId) ||
				functionId.length === 0 ||
				functionLabel.length === 0 ||
				phrase.length === 0 ||
				!Number.isInteger(start) ||
				!Number.isInteger(end) ||
				start < 0 ||
				end <= start ||
				end > phrase.length ||
				(frame.wave !== 1 && frame.wave !== 2)
			) {
				throw new LearnerRuleError('invalid_target');
			}
			const contextText = truncateBookContextText(phrase);
			if (!contextText) throw new LearnerRuleError('invalid_target');
			const itemId = ids.v7(at);
			const receptiveFsrs = await newFsrsCard(at, {
				cardId: cardIdFor(itemId, 'receptive'),
				...fsrsOptions
			});
			prepared.push({
				frameId,
				senseId,
				functionId,
				functionLabel,
				phrase,
				match: { start, end },
				wave: frame.wave,
				itemId,
				receptiveFsrs,
				contextText,
				contextSource: chapterId
			});
		}
		const result = await repository.finishChapterWithNoticing(learner, {
			finishId: ids.v7(at),
			chapterId,
			at,
			frames: prepared
		});
		return {
			alreadyFinished: result.alreadyFinished,
			frames: result.finish.frames,
			noticedItemIds: result.noticedItemIds
		};
	}

	/**
	 * H-305 fallback 7 días: siembra 1 nuevo C-07 (marco por `senseId` o
	 * estructura por `structureId`) en `noticed`, con contexto `authentic` del
	 * ejemplo C-07 (público), tarjeta FSRS nueva, `origin:'core'`. Idempotente
	 * por sense/structure (si ya hay ítem, no crea).
	 */
	async function seedNoticedC07(
		learnerId: string,
		inputs: SeedNoticedC07InputItem[],
		options: { now?: Date } = {}
	): Promise<{ createdItemIds: string[] }> {
		const learner = assertLearnerId(learnerId);
		const at = options.now ?? now();
		if (!Array.isArray(inputs) || inputs.length === 0) return { createdItemIds: [] };
		const prepared: SeedNoticedC07RepoInput[] = [];
		for (const input of inputs) {
			const senseId =
				typeof input?.senseId === 'string' && input.senseId.trim().length > 0
					? input.senseId.trim()
					: null;
			const structureId =
				typeof input?.structureId === 'string' && input.structureId.trim().length > 0
					? input.structureId.trim()
					: null;
			if ((senseId === null) === (structureId === null)) {
				throw new LearnerRuleError('invalid_target');
			}
			if (
				(senseId !== null && !UUID_PATTERN.test(senseId)) ||
				(structureId !== null && !UUID_PATTERN.test(structureId))
			) {
				throw new LearnerRuleError('invalid_target');
			}
			const contextSource =
				typeof input.contextSource === 'string' ? input.contextSource.trim() : '';
			const contextText =
				typeof input.contextText === 'string'
					? input.contextText.trim().slice(0, 400).trimEnd()
					: '';
			if (contextSource.length === 0 || contextText.length === 0) {
				throw new LearnerRuleError('invalid_target');
			}
			const itemId = ids.v7(at);
			const receptiveFsrs = await newFsrsCard(at, {
				cardId: cardIdFor(itemId, 'receptive'),
				...fsrsOptions
			});
			prepared.push({
				itemId,
				senseId,
				structureId,
				at,
				receptiveFsrs,
				contextText,
				contextSource
			});
		}
		return await repository.seedNoticedC07(learner, prepared);
	}

	/** H-305: LearnerItem ids con contexto `book` (noticing C-07 vs fallback). */
	async function listBookContextItemIds(learnerId: string): Promise<string[]> {
		const learner = assertLearnerId(learnerId);
		return repository.listBookContextItemIds(learner);
	}

	/**
	 * #190 (reset de progreso): borra attempts, review_logs, ítems y perfil del
	 * aprendiz en una transacción. No es un caso de uso HTTP directo: lo llama
	 * el orquestador `learner-reset` tras comprobar flag, rol y propiedad.
	 */
	/**
	 * H-411: registra la producción Writing como Attempt `writing` /
	 * `free_production` / `W1` (sin LearnerItem, sin FSRS ni ReviewLog).
	 * Idempotente por `attemptId`; si ya existe un Attempt con ese id de otro
	 * tipo → `attempt_conflict`.
	 */
	async function recordWritingAttempt(
		learnerId: string,
		input: WritingAttemptInput
	): Promise<{ id: string; duplicate: boolean }> {
		const learner = assertLearnerId(learnerId);
		const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
		if (!UUID_PATTERN.test(attemptId)) throw new LearnerRuleError('invalid_attempt');
		const text = typeof input.text === 'string' ? input.text.trim() : '';
		if (text.length === 0) throw new LearnerRuleError('invalid_attempt');
		const existing = await repository.findAttemptById(learner, attemptId);
		if (existing) {
			if (existing.attempt.activityType !== 'writing') {
				throw new LearnerRuleError('attempt_conflict');
			}
			return { id: attemptId, duplicate: true };
		}
		const at = input.now ?? now();
		const attempt: NewLearnerAttempt = {
			id: attemptId,
			learnerId: learner,
			learnerItemId: null,
			taskId: null,
			activityType: 'writing',
			track: 'productive',
			examPart: 'W1',
			subskillCodes: ['W1.CONTENT', 'W1.CA', 'W1.ORG', 'W1.LANG'],
			verb: 'write',
			response: {
				text,
				taskRef: input.taskRef,
				genre: input.genre,
				wordCount: input.wordCount
			},
			result: null,
			occurredAt: at,
			receivedAt: at,
			examItemId: null,
			family: 'free_production',
			clockSkew: false
		};
		const recorded = await repository.recordAttempt({
			attempt,
			reviewLog: null,
			itemUpdate: null
		});
		if (recorded.status === 'conflict' || recorded.status === 'stale') {
			throw new LearnerRuleError('attempt_conflict');
		}
		return { id: attemptId, duplicate: recorded.status === 'duplicate' };
	}

	/**
	 * H-311 · ronda rápida al cierre: guarda un Attempt `quick_round` SIN
	 * ReviewLog ni cambio de `LearnerItem` (no reprograma FSRS). Idempotente por
	 * `attemptId`; solo ítems ya practicados (no `captured`).
	 */
	async function recordQuickRoundAttempt(
		learnerId: string,
		input: {
			attemptId: string;
			learnerItemId: string;
			answer: string;
			correct: boolean;
			occurredAt?: Date;
		}
	): Promise<{ attemptId: string; duplicate: boolean }> {
		const learner = assertLearnerId(learnerId);
		const attemptId = typeof input?.attemptId === 'string' ? input.attemptId.trim() : '';
		const learnerItemId =
			typeof input?.learnerItemId === 'string' ? input.learnerItemId.trim() : '';
		if (!UUID_PATTERN.test(attemptId) || !UUID_PATTERN.test(learnerItemId)) {
			throw new LearnerRuleError('invalid_attempt');
		}
		const item = await repository.findItemById(learner, learnerItemId);
		if (!item) throw new LearnerRuleError('item_not_found');
		if (item.masteryState === 'captured') throw new LearnerRuleError('item_not_practicable');
		const receivedAt = now();
		const at = input.occurredAt ?? receivedAt;
		const answer = typeof input.answer === 'string' ? input.answer.trim().slice(0, 300) : '';
		const attempt: NewLearnerAttempt = {
			id: attemptId,
			learnerId: learner,
			learnerItemId: item.id,
			taskId: null,
			activityType: 'quick_round',
			track: 'productive',
			examPart: 'RUE1',
			subskillCodes: ['RUE1.PHRV'],
			verb: 'recalled',
			response: { answer, quickRound: true },
			result: { quickRound: true, correct: input.correct === true },
			occurredAt: at,
			receivedAt,
			examItemId: null,
			family: 'cued_recall',
			clockSkew: false
		};
		const recorded = await repository.recordAttempt({
			attempt,
			reviewLog: null,
			itemUpdate: null
		});
		if (recorded.status === 'stale') throw new LearnerRuleError('invalid_state_transition');
		if (recorded.status === 'conflict') throw new LearnerRuleError('attempt_conflict');
		return { attemptId, duplicate: recorded.status === 'duplicate' };
	}

	/** H-614 · evidencia agregada para la regla de aprendibilidad (solo cifras). */
	async function learnabilityEvidence(): Promise<LearnabilityEvidenceRow[]> {
		return repository.learnabilityEvidence();
	}

	/**
	 * H-702 · Práctica de examen UoE (CU-37): Attempt `uoe_practice` sin
	 * LearnerItem, sin FSRS ni ReviewLog. Idempotente por `attemptId`. El
	 * resultado guarda score 0–1, puntos brutos y `timed`/`countsForEstimate`
	 * (H-704/H-107 aún no conectados; no se inventa estimación).
	 */
	async function recordUoePracticeAttempt(
		learnerId: string,
		input: {
			attemptId: string;
			taskId: string;
			part: number;
			answers: Record<string, string>;
			score: number;
			rawScore: number;
			maxRawScore: number;
			timed: boolean;
			countsForEstimate: boolean;
			subskillCodes: string[];
			items: Array<{
				itemId: string;
				subskill: string;
				marks: number;
				maxMarks: number;
				score: number;
			}>;
		}
	): Promise<{ id: string; duplicate: boolean }> {
		const learner = assertLearnerId(learnerId);
		const attemptId = typeof input?.attemptId === 'string' ? input.attemptId.trim() : '';
		if (!UUID_PATTERN.test(attemptId)) throw new LearnerRuleError('invalid_attempt');
		// H-702/H-811: Part 1 (RUE1) también registra Attempt de práctica; sin FSRS.
	if (![1, 2, 3, 4].includes(input.part)) throw new LearnerRuleError('invalid_attempt');
		const taskId = typeof input.taskId === 'string' ? input.taskId.trim() : '';
		if (!taskId) throw new LearnerRuleError('invalid_attempt');
		const subskillCodes = Array.isArray(input.subskillCodes)
			? [...new Set(input.subskillCodes.filter((code): code is string => typeof code === 'string' && code.length > 0))]
			: [];
		if (subskillCodes.length === 0) throw new LearnerRuleError('invalid_attempt');
		const existing = await repository.findAttemptById(learner, attemptId);
		if (existing) {
			if (existing.attempt.activityType !== 'uoe_practice') {
				throw new LearnerRuleError('attempt_conflict');
			}
			return { id: attemptId, duplicate: true };
		}
		const at = now();
		const score = Number.isFinite(input.score) ? Math.min(1, Math.max(0, input.score)) : 0;
		const attempt: NewLearnerAttempt = {
			id: attemptId,
			learnerId: learner,
			learnerItemId: null,
			taskId: null,
			activityType: 'uoe_practice',
			track: null,
			examPart: `RUE${input.part}`,
			subskillCodes,
			verb: 'completed',
			response: { taskId, part: input.part, answers: input.answers },
			result: {
				correct: score >= 1,
				uoePractice: {
					taskId,
					part: input.part,
					score,
					rawScore: Number.isFinite(input.rawScore) ? input.rawScore : 0,
					maxRawScore: Number.isFinite(input.maxRawScore) ? input.maxRawScore : 0,
					timed: input.timed === true,
					countsForEstimate: input.countsForEstimate === true,
					items: Array.isArray(input.items) ? input.items : []
				}
			},
			occurredAt: at,
			receivedAt: at,
			examItemId: null,
			family: 'recognition',
			clockSkew: false
		};
		const recorded = await repository.recordAttempt({
			attempt,
			reviewLog: null,
			itemUpdate: null
		});
		if (recorded.status === 'conflict' || recorded.status === 'stale') {
			throw new LearnerRuleError('attempt_conflict');
		}
		return { id: attemptId, duplicate: recorded.status === 'duplicate' };
	}

	/**
	 * H-801 · Listening auténtico (CU-43): Attempt `listening_practice` sin
	 * LearnerItem, sin FSRS ni ReviewLog. Idempotente por `attemptId`. Guarda
	 * respuestas, aciertos y `countsForEstimate:false` (H-704 no consume estos
	 * intentos; no se afirma que muevan la estimación).
	 */
	async function recordListeningPracticeAttempt(
		learnerId: string,
		input: {
			attemptId: string;
			extractId: string;
			part: number;
			answers: Record<string, number>;
			score: number;
			rawScore: number;
			maxRawScore: number;
			subskillCodes: string[];
			items: Array<{
				itemId: string;
				subskill: string;
				correct: boolean;
				selectedIndex: number;
				correctIndex: number;
			}>;
		}
	): Promise<{ id: string; duplicate: boolean }> {
		const learner = assertLearnerId(learnerId);
		const attemptId = typeof input?.attemptId === 'string' ? input.attemptId.trim() : '';
		if (!UUID_PATTERN.test(attemptId)) throw new LearnerRuleError('invalid_attempt');
		if (![1, 3, 4].includes(input.part)) throw new LearnerRuleError('invalid_attempt');
		const extractId = typeof input.extractId === 'string' ? input.extractId.trim() : '';
		if (!extractId) throw new LearnerRuleError('invalid_attempt');
		const subskillCodes = Array.isArray(input.subskillCodes)
			? [...new Set(input.subskillCodes.filter((code): code is string => typeof code === 'string' && code.length > 0))]
			: [];
		if (subskillCodes.length === 0) throw new LearnerRuleError('invalid_attempt');
		const existing = await repository.findAttemptById(learner, attemptId);
		if (existing) {
			if (existing.attempt.activityType !== 'listening_practice') {
				throw new LearnerRuleError('attempt_conflict');
			}
			const response = existing.attempt.response as { extractId?: unknown } | null;
			if (!response || response.extractId !== extractId) {
				throw new LearnerRuleError('attempt_conflict');
			}
			return { id: attemptId, duplicate: true };
		}
		const at = now();
		const score = Number.isFinite(input.score) ? Math.min(1, Math.max(0, input.score)) : 0;
		const attempt: NewLearnerAttempt = {
			id: attemptId,
			learnerId: learner,
			learnerItemId: null,
			taskId: null,
			activityType: 'listening_practice',
			track: null,
			examPart: `L${input.part}`,
			subskillCodes,
			verb: 'completed',
			response: { extractId, part: input.part, answers: input.answers },
			result: {
				correct: score >= 1,
				listeningPractice: {
					extractId,
					part: input.part,
					score,
					rawScore: Number.isFinite(input.rawScore) ? input.rawScore : 0,
					maxRawScore: Number.isFinite(input.maxRawScore) ? input.maxRawScore : 0,
					countsForEstimate: false,
					items: Array.isArray(input.items) ? input.items : []
				}
			},
			occurredAt: at,
			receivedAt: at,
			examItemId: null,
			family: 'recognition',
			clockSkew: false
		};
		const recorded = await repository.recordAttempt({
			attempt,
			reviewLog: null,
			itemUpdate: null
		});
		if (recorded.status === 'conflict' || recorded.status === 'stale') {
			throw new LearnerRuleError('attempt_conflict');
		}
		return { id: attemptId, duplicate: recorded.status === 'duplicate' };
	}

	async function deleteLearnerData(learnerId: string): Promise<LearnerLearningDeletion> {
		const learner = assertLearnerId(learnerId);
		return repository.deleteAllForLearner(learner);
	}

	return {
		// H-105
		getSelfAssessmentInstrument,
		getInterestOptions,
		getProfile,
		getProfileForLearner,
		getPlacementProfileStatus,
		getSelfAssessmentPriors,
		saveProfile,
		saveSpeechLocale,
		// H-102
		seedCapturedItem,
		completeFirstEncounter,
		recordRecognitionSuccess,
		seedRecognizedFromPlacement,
		listLearnerItems,
		getLearnerItem,
		// H-206 · Repertoire (conteo por estado)
		getRepertoireCounts,
		// H-614 · evidencia agregada de aprendibilidad (sin PII)
		learnabilityEvidence,
		// H-201
		getItemSchedule,
		recordAttempt,
		// H-411 · producción Writing (Attempt writing/free_production sin ítem)
		recordWritingAttempt,
		// H-207 (primer encuentro; alias para UI/QA)
		recordFirstEncounter,
		submitFirstEncounter: recordFirstEncounter,
		// H-311 · ronda rápida (Attempt sin FSRS)
		recordQuickRoundAttempt,
		// H-702 · práctica de examen UoE (Attempt sin FSRS/ReviewLog)
		recordUoePracticeAttempt,
		// H-801 · Listening auténtico (Attempt sin FSRS/ReviewLog)
		recordListeningPracticeAttempt,
		getAttempt,
		listAttempts,
		getLastActivityByItem,
		listReviewLogs,
		listPendingEvaluationItemIds,
		// H-205 · sync (pull y aplicación con recálculo §4)
		applySyncAttempt,
		applySyncFirstEncounter,
		listChangedItemsSince,
		listChangedAttemptsSince,
		// H-303 · contextos y triage de capturas
		applyCaptureTriage,
		// Puntos 51/55 · Review/Don't review y cambio de significado (SRS)
		applyCaptureReview,
		changeCaptureMeaning,
		listChangedContextsSince,
		// H-305 · fin de capítulo / noticing C-07 / fallback 7 días
		getChapterFinish,
		listChapterFinishes,
		finishChapter,
		seedNoticedC07,
		listBookContextItemIds,
		// H-304 · RN-01 pending de primeros encuentros
		listPendingFirstEncounters,
		promotePendingFirstEncounters,
		// H-205 PR3 · pending evaluation y preview de outcomes offline
		listPendingEvaluationAttempts,
		applyEvaluatedAttempt,
		previewAttemptOutcomes,
		// #190 (reset de progreso; orquestado por learner-reset)
		deleteLearnerData
	};
}

export type { SelfAssessmentInstrument };
