/**
 * Puertos del módulo learner (H-102, H-105). Interfaces sin implementación:
 * no importan infrastructure, adapters, db ni rutas.
 */
import type { StoredFsrsCard } from '../../shared/fsrs/scheduling';
import type {
	ConsecutiveAgain,
	ItemOrigin,
	MasteryState
} from '../modules/learner/domain/learner';
import type {
	SelfAssessmentLevel,
	SelfAssessmentPrior,
	SelfAssessmentRecord,
	SelfAssessmentSkill
} from '../modules/learner/domain/self-assessment';
import type { SpeechLocale } from '../modules/learner/domain/profile';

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
	version: number;
	createdAt: Date;
	updatedAt: Date;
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
	 * #190 (reset de progreso del aprendiz): borra en una transacción los ítems
	 * y el perfil del aprendiz. Solo toca las tablas de learner; devuelve conteos.
	 */
	deleteAllForLearner(learnerId: string): Promise<LearnerLearningDeletion>;
}

export interface Clock {
	now(): Date;
}

/** Generador de ids (UUID v7); lo implementa infrastructure. */
export interface IdGenerator {
	v7(now?: Date): string;
}

export type { SelfAssessmentPrior };
