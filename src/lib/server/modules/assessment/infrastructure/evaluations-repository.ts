/**
 * H-411 · persistencia de `assessment.evaluations` (evaluacion.md §10).
 * Solo toca la tabla propia del módulo assessment; el texto del alumno NO se
 * guarda aquí (vive en `learner.attempts.response`, solo dueño).
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { AssessmentDb } from './db';
import { evaluations } from './schema';

export type EvaluationStatus =
	| 'queued'
	| 'running'
	| 'completed'
	| 'changed'
	| 'partial'
	| 'pending'
	| 'not_authorized';

export type EvaluationRunRecord = {
	output: unknown;
	bands: unknown;
	usage?: unknown;
	provider: string;
	model: string;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	attempts?: number;
};

export type EvaluationRow = typeof evaluations.$inferSelect;

export interface EvaluationRepository {
	create(input: {
		id: string;
		learnerId: string;
		attemptId: string;
		taskRef: string;
		genre: string;
		status: 'queued' | 'not_authorized';
		createdAt: Date;
	}): Promise<EvaluationRow>;
	findById(id: string): Promise<EvaluationRow | null>;
	findByIdForLearner(id: string, learnerId: string): Promise<EvaluationRow | null>;
	findByAttempt(learnerId: string, attemptId: string): Promise<EvaluationRow | null>;
	latestForLearner(learnerId: string): Promise<EvaluationRow | null>;
	listQueued(limit?: number): Promise<EvaluationRow[]>;
	/** CAS queued → running; true solo si esta ejecución la reclama. */
	claimQueued(id: string, at: Date): Promise<boolean>;
	markPending(id: string, at: Date): Promise<void>;
	markNotAuthorized(id: string, at: Date): Promise<void>;
	complete(
		id: string,
		input: {
			status: 'completed' | 'partial';
			output: unknown;
			runs: EvaluationRunRecord[];
			bands: unknown;
			lowConfidence: boolean;
			lowConfidenceSource: 'calibration' | 'dispersion' | 'both' | null;
			sigma: 15 | 10;
			rubricVersion: string;
			promptVersion: string;
			anchorSetVersion: string;
			provider: string;
			model: string;
			calibrated: boolean;
			completedAt: Date;
		}
	): Promise<EvaluationRow | null>;
	retryQueued(id: string): Promise<EvaluationRow | null>;
	/** Autoevaluación atómica e inmutable (solo si aún es null). */
	saveSelfAssessment(
		id: string,
		learnerId: string,
		value: unknown,
		at: Date
	): Promise<EvaluationRow | null>;
}

export function createEvaluationRepository(db: AssessmentDb): EvaluationRepository {
	return {
		async create(input) {
			const inserted = await db
				.insert(evaluations)
				.values({
					id: input.id,
					learnerId: input.learnerId,
					attemptId: input.attemptId,
					kind: 'writing',
					genre: input.genre,
					taskRef: input.taskRef,
					status: input.status,
					rubricVersion: 'pending',
					promptVersion: 'pending',
					anchorSetVersion: 'pending',
					provider: 'pending',
					model: 'pending',
					createdAt: input.createdAt
				})
				.returning();
			if (!inserted[0]) throw new Error('No se pudo crear assessment.evaluations');
			return inserted[0];
		},
		async findById(id) {
			const rows = await db.select().from(evaluations).where(eq(evaluations.id, id)).limit(1);
			return rows[0] ?? null;
		},
		async findByIdForLearner(id, learnerId) {
			const rows = await db
				.select()
				.from(evaluations)
				.where(and(eq(evaluations.id, id), eq(evaluations.learnerId, learnerId)))
				.limit(1);
			return rows[0] ?? null;
		},
		async findByAttempt(learnerId, attemptId) {
			const rows = await db
				.select()
				.from(evaluations)
				.where(and(eq(evaluations.learnerId, learnerId), eq(evaluations.attemptId, attemptId)))
				.limit(1);
			return rows[0] ?? null;
		},
		async latestForLearner(learnerId) {
			const rows = await db
				.select()
				.from(evaluations)
				.where(eq(evaluations.learnerId, learnerId))
				.orderBy(desc(evaluations.createdAt), desc(evaluations.id))
				.limit(1);
			return rows[0] ?? null;
		},
		async listQueued(limit = 25) {
			return db
				.select()
				.from(evaluations)
				.where(eq(evaluations.status, 'queued'))
				.orderBy(asc(evaluations.createdAt))
				.limit(limit);
		},
		async claimQueued(id, at) {
			const rows = await db
				.update(evaluations)
				.set({ status: 'running' })
				.where(and(eq(evaluations.id, id), eq(evaluations.status, 'queued')))
				.returning({ id: evaluations.id });
			void at;
			return rows.length > 0;
		},
		async markPending(id, at) {
			await db
				.update(evaluations)
				.set({
					status: 'pending',
					completedAt: at,
					lowConfidence: false,
					lowConfidenceSource: null,
					sigma: null,
					output: null,
					bands: null,
					runs: null
				})
				.where(eq(evaluations.id, id));
		},
		async markNotAuthorized(id, at) {
			await db
				.update(evaluations)
				.set({
					status: 'not_authorized',
					completedAt: at,
					lowConfidence: false,
					lowConfidenceSource: null,
					sigma: null,
					output: null,
					bands: null,
					runs: null
				})
				.where(eq(evaluations.id, id));
		},
		async complete(id, input) {
			const rows = await db
				.update(evaluations)
				.set({
					status: input.status,
					output: input.output,
					runs: input.runs,
					bands: input.bands,
					lowConfidence: input.lowConfidence,
					lowConfidenceSource: input.lowConfidenceSource,
					sigma: input.sigma,
					rubricVersion: input.rubricVersion,
					promptVersion: input.promptVersion,
					anchorSetVersion: input.anchorSetVersion,
					provider: input.provider,
					model: input.model,
					calibrated: input.calibrated,
					completedAt: input.completedAt
				})
				.where(eq(evaluations.id, id))
				.returning();
			return rows[0] ?? null;
		},
		async retryQueued(id) {
			const rows = await db
				.update(evaluations)
				.set({
					status: 'queued',
					completedAt: null,
					output: null,
					runs: null,
					bands: null,
					lowConfidence: false,
					lowConfidenceSource: null,
					sigma: null
				})
				.where(and(eq(evaluations.id, id), eq(evaluations.status, 'pending')))
				.returning();
			if (rows[0]) return rows[0];
			const authRows = await db
				.update(evaluations)
				.set({
					status: 'queued',
					completedAt: null,
					output: null,
					runs: null,
					bands: null,
					lowConfidence: false,
					lowConfidenceSource: null,
					sigma: null
				})
				.where(and(eq(evaluations.id, id), eq(evaluations.status, 'not_authorized')))
				.returning();
			return authRows[0] ?? null;
		},
		async saveSelfAssessment(id, learnerId, value, at) {
			const rows = await db
				.update(evaluations)
				.set({ selfAssessment: value, selfAssessmentAt: at })
				.where(
					and(
						eq(evaluations.id, id),
						eq(evaluations.learnerId, learnerId),
						isNull(evaluations.selfAssessment)
					)
				)
				.returning();
			return rows[0] ?? null;
		}
	};
}
