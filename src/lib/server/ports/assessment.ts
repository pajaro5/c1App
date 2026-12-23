/**
 * Puertos del módulo assessment (H-104, H-106; R1).
 *
 * Son interfaces: no implementan nada ni importan infrastructure, adapters, db
 * ni rutas. La aplicación de assessment solo depende de estos contratos; el
 * composition root (`src/lib/server/auth/assessment.ts`) los cablea con
 * Drizzle (repositorio), YAML de placement y las APIs de application de
 * learner y content.
 */
import type {
	StoredPlacementResult,
	PlacementBlockNumber
} from '../modules/assessment/domain/placement';
import type {
	PhaveBandScore,
	PhaveScoringItem,
	VocabularyTestDefinition
} from '../modules/assessment/domain/scoring';

/** Fila de `assessment.placement_sessions` tal como la usa la aplicación. */
export interface PlacementSessionRecord {
	id: string;
	learnerId: string;
	block: PlacementBlockNumber;
	status: 'in_progress' | 'completed' | 'skipped';
	stage2Route: 'easy' | 'hard' | null;
	contentReleaseId: string;
	startedAt: Date;
	completedAt: Date | null;
	result: StoredPlacementResult | null;
}

export interface CreatePlacementSessionInput {
	id: string;
	learnerId: string;
	block: PlacementBlockNumber;
	contentReleaseId: string;
	startedAt: Date;
	result: StoredPlacementResult;
}

/**
 * Persistencia de assessment.
 *
 * `updateResult` es un compare-and-swap sobre `result` (JSONB): solo escribe si
 * nada cambió desde que se leyó el estado. Si otra petición ganó la carrera,
 * devuelve `null` y la acción responde `stale_item` (la UI recarga el ítem
 * actual). `createBlockIfAbsent` usa el índice único (learner_id, block): si
 * otra petición creó la fila antes, devuelve `null`.
 */
export interface PlacementSessionRepository {
	findBlock(learnerId: string, block: PlacementBlockNumber): Promise<PlacementSessionRecord | null>;
	listForLearner(learnerId: string): Promise<PlacementSessionRecord[]>;
	createBlockIfAbsent(input: CreatePlacementSessionInput): Promise<PlacementSessionRecord | null>;
	updateResult(input: {
		learnerId: string;
		block: PlacementBlockNumber;
		/** Valor exacto de `result` leído antes de calcular `next` (null si la fila no tenía resultado). */
		expected: StoredPlacementResult | null;
		next: StoredPlacementResult;
	}): Promise<PlacementSessionRecord | null>;
}

/** Banco de vocabulario tal como lo necesita el scoring (YAML de placement). */
export interface PlacementVocabularyContent {
	version: string;
	/** Definición para `scoreVocabulary` (bandas con size y palabras reales + pseudopalabras). */
	test: VocabularyTestDefinition;
	/** Todas las palabras del banco (reales + pseudopalabras), para el orden mezclado. */
	allWords: readonly string[];
}

export interface PlacementPhaveContentItem {
	/** Id del ítem de reconocimiento (p. ej. PV-xx); estable y no secreto. */
	id: string;
	verb: string;
	/** Número de acepción PHaVE (1–4); con `rank` resuelve la acepción en content. */
	sense: number;
	/** Rango del verbo en la PHaVE List (1–150). */
	rank: number;
	band: number;
	context: string;
	options: readonly string[];
	/** Índice (0-based) de la opción correcta. Nunca sale al cliente. */
	answer: number;
}

export interface PlacementPhaveContent {
	version: string;
	items: readonly PlacementPhaveContentItem[];
}

/** Loading de los YAML de content/placement (lo lee assessment en runtime; decisión del lead). */
export interface PlacementContentGateway {
	loadVocabulary(): Promise<PlacementVocabularyContent>;
	loadPhave(): Promise<PlacementPhaveContent>;
}

/**
 * Acceso a content vía su API de application: release vigente y resolución de
 * acepciones PHaVE por (rank, sense). El composition root lo cablea con
 * `getContent().releases` / `getContent().phave`.
 */
export interface PlacementContentDirectory {
	currentReleaseId(): Promise<string | null>;
	ensureReleaseId(): Promise<string>;
	/** Mismo orden que `refs`; `null` si esa acepción no está importada. */
	resolvePhaveSenseIds(
		refs: readonly { rank: number; sense: number }[]
	): Promise<(string | null)[]>;
}

/**
 * Acceso a learner vía su API de application (nunca a sus tablas):
 * - H-105: si el perfil + autoevaluación están completos.
 * - H-106: siembra de `LearnerItem` `recognized` con `origin='placement'`.
 */
export interface PlacementLearnerGateway {
	isProfileComplete(learnerId: string): Promise<boolean>;
	seedRecognized(
		learnerId: string,
		senseIds: readonly string[],
		now: Date
	): Promise<{ createdIds: string[]; skippedSenseIds: string[] }>;
}

export interface Clock {
	now(): Date;
}

export interface IdGenerator {
	next(): string;
}

/** Ítems tal como los consume `scorePhave`; se construyen desde el contenido. */
export type PlacementScoringItem = PhaveScoringItem;

/** Resultado PHaVE ya puntuado (azúcar de tipos para la aplicación). */
export type PlacementPhaveBandScore = PhaveBandScore;
