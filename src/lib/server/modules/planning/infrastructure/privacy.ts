/**
 * H-608 · Exportación y borrado de los datos del módulo planning:
 * plan_snapshots, plan_adjustments, slot_completions y practice_sessions.
 * El reset #190 sigue usando `deleteAllForLearner` (mismas tablas de progreso).
 */
import type pg from 'pg';

const EXPORT_TABLES = [
	['plan_snapshots', 'planSnapshots'],
	['plan_adjustments', 'planAdjustments'],
	['slot_completions', 'slotCompletions'],
	['practice_sessions', 'practiceSessions']
] as const;

const ERASE_ORDER = [
	'slot_completions',
	'plan_adjustments',
	'plan_snapshots',
	'practice_sessions'
] as const;

export async function exportPlanningPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, unknown[]>> {
	const out: Record<string, unknown[]> = {};
	for (const [table, key] of EXPORT_TABLES) {
		const result = await pool.query(
			`select * from planning.${table} where learner_id = $1 order by 1`,
			[learnerId]
		);
		out[key] = result.rows;
	}
	return out;
}

export async function erasePlanningPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await pool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		for (const table of ERASE_ORDER) {
			const result = await client.query(
				`delete from planning.${table} where learner_id = $1`,
				[learnerId]
			);
			counts[table] = result.rowCount ?? 0;
		}
		await client.query('commit');
		return counts;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}
