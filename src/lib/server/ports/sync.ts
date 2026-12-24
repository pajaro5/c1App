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
}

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
	estimates: unknown;
	contentVersion: string | null;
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
}

export interface SyncPlanningGateway {
	listChangedSnapshots(
		learnerId: string,
		options: { cursor: number; limit: number }
	): Promise<SyncSnapshotsDelta>;
	getEstimates(learnerId: string): Promise<unknown>;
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
