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
	PlacementBlockNumber,
	PlacementRound
} from '../modules/assessment/domain/placement';
import type {
	PhaveBandScore,
	PhaveScoringItem,
	VocabularyTestDefinition
} from '../modules/assessment/domain/scoring';
import type { EstimateSkill } from '../modules/assessment/domain/estimates';
import type { Stage1Part, Stage1ScoreSection } from '../modules/assessment/domain/stage1';

/** Fila de `assessment.placement_sessions` tal como la usa la aplicación. */
export interface PlacementSessionRecord {
	id: string;
	learnerId: string;
	/** H-405: la evaluación inicial o la reevaluación de la semana 3. */
	round?: PlacementRound;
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

	/**
	 * H-107/H-108: completa el bloque 1 y guarda, en la misma transacción,
	 * `result.stage1`, `status='completed'`, `stage2_route`, `completed_at`,
	 * las observaciones (`assessment.score_observations`) y las estimaciones
	 * (`assessment.estimates`). Compare-and-swap sobre `result`: si otra
	 * petición cambió la fila, no escribe nada y devuelve null.
	 */
	completeBlockWithEstimates(input: {
		learnerId: string;
		block: PlacementBlockNumber;
		expected: StoredPlacementResult | null;
		next: StoredPlacementResult;
		stage2Route: 'easy' | 'hard';
		completedAt: Date;
		observations: readonly NewScoreObservation[];
		estimates: readonly NewEstimate[];
	}): Promise<PlacementSessionRecord | null>;

	/** Estimaciones vigentes (la última por destreza y `computed_at`; desempate por id). */
	findLatestEstimates(learnerId: string): Promise<EstimateRecord[]>;

	/**
	 * #190 (reset de progreso del aprendiz): borra en una transacción las
	 * estimaciones, las observaciones y las sesiones de evaluación inicial del
	 * aprendiz. Solo toca las tablas de assessment; devuelve los conteos.
	 */
	deleteAllForLearner(learnerId: string): Promise<AssessmentLearnerDeletion>;
}

/** Conteos por tabla del borrado de datos de assessment de un aprendiz (#190). */
export interface AssessmentLearnerDeletion {
	placementSessions: number;
	estimates: number;
	scoreObservations: number;
}

export interface NewEstimate {
	id: string;
	learnerId: string;
	skill: EstimateSkill;
	mean: number;
	lo: number;
	hi: number;
	sd: number;
	provisional: boolean;
	source: 'self_assessment' | 'placement' | 'reassessment' | 'practice' | 'mock';
	modelVersion: string;
	evidenceCount: number;
	computedAt: Date;
	conversionVersion: string;
}

export type EstimateRecord = NewEstimate;

export interface NewScoreObservation {
	id: string;
	learnerId: string;
	skill: EstimateSkill;
	source:
		| 'self_assessment'
		| 'placement'
		| 'reassessment'
		| 'part_practice'
		| 'production_llm'
		| 'section_mock'
		| 'full_mock';
	refId: string | null;
	raw: number | null;
	rawMax: number | null;
	scaleScore: number;
	belowScale: boolean;
	sd: number;
	conversionVersion: string;
	supersededBy: string | null;
	occurredAt: Date;
	recordedAt: Date;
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
	/** Verbo PHaVE base de 2 palabras (la acepción/`sense` sigue ligada a él). */
	verb: string;
	/**
	 * #192 · Forma a mostrar en el encabezado: `display_verb` del YAML si existe
	 * (verbo base + 1 palabra) o `verb` si el ítem no necesita partícula extra.
	 * Siempre string; solo presentación (no altera la puntuación).
	 */
	displayVerb: string;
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

/** Ítem de la etapa 1 (H-107) tal como lo consume el dominio `stage1.ts`. */
export interface PlacementStage1Item {
	id: string;
	part: Stage1Part;
	subskill: string;
	examPart: string;
	difficulty: number;
	prompt: string;
	scoreSection: Stage1ScoreSection;
	marks: number;
	options?: readonly string[];
	answerIndex?: number;
	acceptedAnswers?: readonly string[];
	passageId?: string | null;
}

export interface PlacementStage1Passage {
	id: string;
	title: string | null;
	text: string;
}

export interface PlacementStage1Content {
	version: string;
	/** Umbral de RN-44 leído de `routing_threshold` (8 en el banco actual). */
	routingThreshold: number;
	part4Instructions: string;
	items: readonly PlacementStage1Item[];
	passages: Readonly<Record<string, PlacementStage1Passage>>;
}

/** Loading de los YAML de content (lo lee assessment en runtime; decisión del lead). */
export interface PlacementContentGateway {
	loadVocabulary(): Promise<PlacementVocabularyContent>;
	loadPhave(): Promise<PlacementPhaveContent>;
	loadStage1(): Promise<PlacementStage1Content>;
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

/** Prior de autoevaluación por destreza tal como lo expone learner (C-01). */
export interface PlacementSelfAssessmentPrior {
	score: number;
	sigma: number;
}

export interface PlacementSelfAssessment {
	priors: Record<EstimateSkill, PlacementSelfAssessmentPrior>;
	/** Momento en que se completó la autoevaluación (occurred_at de sus observaciones). */
	completedAt: Date;
}

/**
 * Acceso a learner vía su API de application (nunca a sus tablas):
 * - H-105: si el perfil + autoevaluación están completos.
 * - H-106: siembra de `LearnerItem` `recognized` con `origin='placement'`.
 * - H-108: priors de autoevaluación (162/172/182, σ15) para `estimate-v1`.
 */
export interface PlacementLearnerGateway {
	isProfileComplete(learnerId: string): Promise<boolean>;
	seedRecognized(
		learnerId: string,
		senseIds: readonly string[],
		now: Date
	): Promise<{ createdIds: string[]; skippedSenseIds: string[] }>;
	/** null si no hay autoevaluación completa (no debería ocurrir con perfil completo). */
	getSelfAssessment(learnerId: string): Promise<PlacementSelfAssessment | null>;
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
