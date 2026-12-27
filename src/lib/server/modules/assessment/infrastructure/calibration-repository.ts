/**
 * H-410 · Repositorio Drizzle de `assessment.calibration_runs`.
 * Solo lo usa el módulo assessment (calibración); las rutas/admin hablan con
 * la aplicación (`src/lib/server/calibration.ts`).
 */
import { and, desc, eq } from 'drizzle-orm';
import type { AssessmentDb } from './db';
import { calibrationRuns } from './schema';
import type {
	CalibrationExternalRecord,
	CalibrationRepository,
	CalibrationRunRecord,
	CalibrationTargetMetrics
} from '../../../ports/assessment-calibration';

export type {
	CalibrationDecision,
	CalibrationExternalRecord,
	CalibrationRepository,
	CalibrationRunRecord,
	CalibrationTargetMetrics,
	NewCalibrationRun
} from '../../../ports/assessment-calibration';

function asMetrics(value: unknown): CalibrationTargetMetrics {
	const record =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	const total = (record.total ?? {}) as CalibrationTargetMetrics['total'];
	const criteria = Array.isArray(record.criteria)
		? (record.criteria as CalibrationTargetMetrics['criteria'])
		: [];
	return { total, criteria };
}

function asExternal(value: unknown): CalibrationExternalRecord {
	const record =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	return {
		present: record.present === true,
		current: record.current === true,
		currentPassing: record.currentPassing === true,
		referenceRubric: typeof record.referenceRubric === 'string' ? record.referenceRubric : null,
		note: typeof record.note === 'string' ? record.note : null,
		source:
			record.source === 'local-dir' || record.source === 'content' || record.source === 'none'
				? record.source
				: 'none',
		...(typeof record.model === 'string' ? { model: record.model } : {}),
		...(record.summary !== undefined ? { summary: record.summary } : {}),
		...(typeof record.externalCheckRubric === 'string'
			? { externalCheckRubric: record.externalCheckRubric }
			: {}),
		// H-410 bis: recuentos/registro del check externo (nunca textos/consignas).
		...(typeof record.skipped === 'number' ? { skipped: record.skipped } : {}),
		...(Array.isArray(record.legacyTaskRef)
			? {
					legacyTaskRef: record.legacyTaskRef.filter(
						(item): item is string => typeof item === 'string'
					)
				}
			: {}),
		...(record.anchorGenre === 'essay' || record.anchorGenre === 'email_letter'
			? { anchorGenre: record.anchorGenre }
			: {})
	};
}

function mapRow(row: typeof calibrationRuns.$inferSelect): CalibrationRunRecord {
	return {
		id: row.id,
		promptVersion: row.promptVersion,
		rubricVersion: row.rubricVersion,
		anchorSetVersion: row.anchorSetVersion,
		model: row.model,
		metrics: asMetrics(row.metrics),
		passed: row.passed,
		runAt: row.runAt,
		autoTrigger:
			row.autoTrigger && typeof row.autoTrigger === 'object'
				? (row.autoTrigger as { reason: string; at: string })
				: null,
		externalReference: asExternal(row.externalReference),
		decision:
			row.decision === 'approved' || row.decision === 'rejected' ? row.decision : 'pending',
		decidedAt: row.decidedAt,
		decidedBy: row.decidedBy,
		decisionReason: row.decisionReason
	};
}

export function createCalibrationRepository(db: AssessmentDb): CalibrationRepository {
	return {
		async insert(input) {
			const [row] = await db
				.insert(calibrationRuns)
				.values({
					id: input.id,
					promptVersion: input.promptVersion,
					rubricVersion: input.rubricVersion,
					anchorSetVersion: input.anchorSetVersion,
					model: input.model,
					metrics: { total: input.metrics.total, criteria: input.metrics.criteria },
					passed: input.passed,
					runAt: input.runAt,
					autoTrigger: input.autoTrigger,
					externalReference: input.externalReference,
					decision: 'pending',
					decidedAt: null,
					decidedBy: null,
					decisionReason: null
				})
				.returning();
			if (!row) throw new Error('H-410: no se pudo guardar calibration_runs');
			return mapRow(row);
		},

		async latest() {
			const [row] = await db
				.select()
				.from(calibrationRuns)
				.orderBy(desc(calibrationRuns.runAt), desc(calibrationRuns.id))
				.limit(1);
			return row ? mapRow(row) : null;
		},

		async findById(id) {
			const [row] = await db
				.select()
				.from(calibrationRuns)
				.where(eq(calibrationRuns.id, id))
				.limit(1);
			return row ? mapRow(row) : null;
		},

		async decide(id, decision, input) {
			const [row] = await db
				.update(calibrationRuns)
				.set({
					decision,
					decidedAt: input.decidedAt,
					decidedBy: input.decidedBy,
					decisionReason: input.reason
				})
				.where(and(eq(calibrationRuns.id, id), eq(calibrationRuns.decision, 'pending')))
				.returning();
			return row ? mapRow(row) : null;
		}
	};
}
