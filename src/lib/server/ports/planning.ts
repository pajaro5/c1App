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
}

export interface PlanningLearnerGateway {
	getProfile(learnerId: string): Promise<PlanningProfileRecord>;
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
}

export interface PlanningRepository {
	findLatestSnapshot(learnerId: string, weekStart: string): Promise<PlanSnapshotRecord | null>;
	listSnapshotsForWeeks(learnerId: string, weekStarts: string[]): Promise<PlanSnapshotRecord[]>;
	insertSnapshotIfAbsent(record: PlanSnapshotRecord): Promise<boolean>;
	listActiveAdjustments(learnerId: string, onDate: string): Promise<PlanAdjustmentRecord[]>;
	listCompletions(learnerId: string, planSnapshotId: string): Promise<SlotCompletionRecord[]>;
	upsertCompletion(input: UpsertCompletionInput): Promise<SlotCompletionRecord>;
	/**
	 * #190 (reset de progreso del aprendiz): borra en una transacción las
	 * completions, los ajustes y los snapshots del plan del aprendiz. Solo toca
	 * las tablas de planning; devuelve conteos.
	 */
	deleteAllForLearner(learnerId: string): Promise<PlanningLearnerDeletion>;
}

export interface PlanningClock {
	now(): Date;
}

export interface PlanningIdGenerator {
	next(): string;
}
