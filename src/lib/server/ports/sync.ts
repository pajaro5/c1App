/**
 * Puertos del módulo sync (H-205; sync.md §3.2–3.3, §4, §6; api-eventos §2).
 *
 * - El repositorio propio (`sync.processed_mutations`) da la idempotencia por
 *   `mutation_id`; la de intentos la da learner por `attempt_id`.
 * - `SyncLearnerGateway` aplica intentos (con recálculo §4 en learner) y
 *   entrega ítems/intentos cambiados desde el cursor; `SyncPlanningGateway`
 *   entrega snapshots de plan y estimaciones; `SyncContentGateway`, la versión
 *   del paquete de contenido. Nada de SQL entre esquemas: sync solo habla con
 *   las APIs de application de los otros módulos (H-002).
 * - El gateway traduce los errores de regla de learner a
 *   `{status:'rejected', reason}`: sync no importa el dominio de learner.
 */

export type SyncMutationStatus = 'accepted' | 'duplicate' | 'rejected';

export interface SyncMutationResult {
	/** Nombre del contrato JSON (snake_case), como en api-eventos/sync.md. */
	mutation_id: string;
	status: SyncMutationStatus;
	reason?: string;
}

export interface SyncPushResult {
	results: SyncMutationResult[];
	/** H-205 PR3: hora del servidor (para `lastValidatedAt`/`offlineUntil` del cliente). */
	serverTime: string;
}

/** H-205 PR3: categorías del evaluador de intentos pending (srs.md §4.4). */
export type PendingEvaluationCategory =
	| 'blocking_error'
	| 'minor_error'
	| 'correct'
	| 'correct_with_variation';

/** H-205 PR3: veredicto del evaluador (fake en R1; LLM real en R4). */
export interface PendingEvaluationVerdict {
	category: PendingEvaluationCategory;
	/** Solo `free_production`: uso correcto y no pedido (transferencia). */
	detected?: boolean;
	evaluator: string;
	version: string;
}

/** H-205 PR3: evaluación de un intento pending (sin LLM real en R1). */
export interface PendingEvaluator {
	evaluate(input: {
		attemptId: string;
		family: 'production' | 'free_production';
		activityType: string;
		response: unknown;
	}): Promise<PendingEvaluationVerdict>;
}

/** H-205 PR3: intento pending tal como lo entrega el gateway de learner. */
export interface SyncPendingAttempt {
	attemptId: string;
	learnerItemId: string | null;
	family: 'production' | 'free_production' | null;
	activityType: string;
	response: unknown;
	occurredAt: string;
}

/** H-205 PR3: resultado de aplicar una evaluación (idempotente en learner). */
export type SyncEvaluateResult = 'applied' | 'not_pending' | 'not_found' | 'invalid';

/** Página de pull: filas con `serverSeq` (cada una de su tabla) + si quedan más. */
export interface SyncSeqRow {
	serverSeq: number;
}

export interface SyncItemsDelta {
	items: SyncSeqRow[];
	hasMore: boolean;
}

export interface SyncAttemptsDelta {
	attempts: SyncSeqRow[];
	hasMore: boolean;
}

export interface SyncSnapshotsDelta {
	plans: SyncSeqRow[];
	hasMore: boolean;
}

export interface SyncPullResult {
	cursor: number;
	hasMore: boolean;
	learnerItems: unknown[];
	attempts: unknown[];
	plans: unknown[];
	/**
	 * H-302: capturas propias cambiadas (con `sentence` solo para el dueño).
	 * Opcional en el tipo por compatibilidad con dobles de tests anteriores;
	 * el servicio real siempre la incluye (aunque sea `[]`).
	 */
	captures?: unknown[];
	/**
	 * H-303: contextos propios cambiados (`server_seq > cursor`); `book` con su
	 * texto solo para el dueño. Opcional por compatibilidad con dobles; el
	 * servicio real siempre lo incluye (aunque sea `[]`).
	 */
	contexts?: unknown[];
	estimates: unknown;
	contentVersion: string | null;
	/** H-205 PR3: hora del servidor (marcador offline del cliente). */
	serverTime: string;
}

export interface SyncContextsDelta {
	contexts: SyncSeqRow[];
	hasMore: boolean;
}

// ---------------------------------------------------------------------------
// H-302 · capturas del lector (content.captures; sync.md §2/§3.3)
// ---------------------------------------------------------------------------

/** Campos editables de una captura (LWW por campo). `sentence` es privada. */
export interface SyncCaptureFields {
	selection?: string;
	sentence?: string | null;
	triageFinal?: 'high_value' | 'low_frequency' | 'book_only' | null;
	chunkAccepted?: boolean | null;
	proposedChunk?: string | null;
	/** H-303: acepción elegida (UUID|null); content la guarda con LWW. */
	senseId?: string | null;
}

/** `capture.created` ya normalizado (id UUID v7 del cliente; fechas efectivas). */
export interface SyncCaptureCreateInput {
	captureId: string;
	chapterId: string;
	/** H-808: artículo privado de práctica (solo reading_p8; chapterId vacío). */
	articleId?: string | null;
	selection: string;
	sentence: string | null;
	channel: 'manual' | 'ocr' | 'kindle';
	/** Encargo tanda 2 · glosa/significado elegido (opcional; retrocompatible). */
	gloss?: string | null;
	/** Encargo tanda 2 · acepción PHaVE elegida (opcional). */
	senseId?: string | null;
	/** Puntos 51/55 · campos nuevos opcionales (retrocompatibles). */
	meaningStatus?: 'verified' | 'unverified';
	meaningCheckedAt?: Date | null;
	reviewChoice?: 'review' | 'skip' | null;
	reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
	/** Hora de captura (clampada por clock skew §6); content la usa como `created_at`. */
	occurredAt: Date;
	receivedAt: Date;
	clockSkew: boolean;
}

/** `capture.updated` ya normalizado (LWW por campo en content). */
export interface SyncCaptureUpdateInput {
	captureId: string;
	fields: SyncCaptureFields;
	/** `updated_at` del cliente (o `occurred_at`), clampado por clock skew. */
	updatedAt: Date;
	deviceId: string | null;
	receivedAt: Date;
	clockSkew: boolean;
}

/** Resultado de aplicar una captura (content traduce sus reglas a estos motivos). */
export type SyncCaptureOutcome =
	| { status: 'accepted' }
	| { status: 'duplicate' }
	| { status: 'rejected'; reason: string };

export interface SyncCapturesDelta {
	/** `CaptureView` de content con `serverSeq` (solo del aprendiz). */
	captures: SyncSeqRow[];
	hasMore: boolean;
}

/**
 * H-302 · puerto de capturas hacia content. `getContent().captures` implementa
 * estas operaciones (content-dev); sync no consulta `content.captures`.
 */
export interface SyncCaptureGateway {
	applyCaptureCreated(learnerId: string, input: SyncCaptureCreateInput): Promise<SyncCaptureOutcome>;
	applyCaptureUpdated(learnerId: string, input: SyncCaptureUpdateInput): Promise<SyncCaptureOutcome>;
	listChangedCaptures(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncCapturesDelta>;
}

/** H-205 PR3: `session.completed` normalizado (cierre de sesión offline). */
export interface SyncSessionCompletedInput {
	sessionId: string | null;
	startedAt: Date;
	endedAt: Date;
	chunkForTomorrow: string | null;
}

/** Intento ya normalizado para learner (mismos campos que `RecordAttemptInput`). */
export interface SyncAttemptInput {
	attemptId: string;
	learnerItemId: string;
	activityType: string;
	family: 'recognition' | 'cued_recall' | 'production' | 'free_production';
	examPart: string;
	subskillCodes: string[];
	verb?: string;
	response: unknown;
	occurredAt: Date;
	taskId?: string | null;
	result?: {
		correct?: boolean;
		latencyMs?: number;
		hintsUsed?: number;
		secondAttempt?: boolean;
		minorErrorAccepted?: boolean;
		detected?: boolean;
	};
	pendingEvaluation?: boolean;
	alsoReviewReceptive?: boolean;
	receivedAt?: Date;
	clockSkew?: boolean;
}

/** Primer encuentro normalizado para learner (mismos campos que `FirstEncounterAttemptInput`). */
export interface SyncFirstEncounterInput {
	attemptId: string;
	learnerItemId: string;
	nowYou: string;
	nowYouAttempts: 1 | 2 | 3;
	copied: boolean;
	personalSentence?: string | null;
	latencyMs?: number | null;
	occurredAt?: Date;
	receivedAt?: Date;
	clockSkew?: boolean;
}

/** Resultado de aplicar una mutación de intento/FE (ya traducido por el gateway). */
export type SyncApplyResult =
	| { status: 'accepted' }
	| { status: 'duplicate' }
	| { status: 'rejected'; reason: string };

export interface SyncLearnerGateway {
	applyAttempt(learnerId: string, input: SyncAttemptInput): Promise<SyncApplyResult>;
	applyFirstEncounter(
		learnerId: string,
		input: SyncFirstEncounterInput
	): Promise<SyncApplyResult>;
	listChangedItems(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncItemsDelta>;
	listChangedAttempts(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncAttemptsDelta>;
	/** H-303: contextos propios con `server_seq > cursor` (`book` privado). */
	listChangedContexts(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncContextsDelta>;
	/** H-205 PR3: intentos pending en orden (`occurred_at`, `id`). */
	listPendingAttempts(
		learnerId: string,
		options: { limit: number }
	): Promise<{ attempts: SyncPendingAttempt[] }>;
	/** H-205 PR3: aplica un veredicto de evaluación al intento pending. */
	applyEvaluatedAttempt(
		learnerId: string,
		input: { attemptId: string; verdict: PendingEvaluationVerdict }
	): Promise<SyncEvaluateResult>;
}

export interface SyncPlanningGateway {
	listChangedSnapshots(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncSnapshotsDelta>;
	getEstimates(learnerId: string): Promise<unknown>;
	/** H-205 PR3: cierra (o crea y cierra) la sesión offline del día local. */
	completeSession(
		learnerId: string,
		input: SyncSessionCompletedInput
	): Promise<{ status: 'accepted' } | { status: 'rejected'; reason: 'invalid_chunk' | 'invalid_session' }>;
}

export interface SyncContentGateway {
	/** Versión de la release de contenido cargada (p. ej. `docs-v0.8.42`) o null. */
	getVersion(): Promise<string | null>;
}

export interface SyncProcessedMutation {
	mutationId: string;
	learnerId: string;
	processedAt: Date;
}

export interface SyncRepository {
	findProcessed(mutationId: string): Promise<SyncProcessedMutation | null>;
	/** Inserta si no existe; false si ya existía (conflicto/carrera). */
	markProcessed(input: {
		mutationId: string;
		learnerId: string;
		processedAt: Date;
	}): Promise<boolean>;
	/** Retención de 30 días: borra `processed_at < before`. Devuelve filas borradas. */
	pruneProcessed(before: Date): Promise<number>;
}

export interface SyncClock {
	now(): Date;
}
