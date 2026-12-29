/**
 * H-608 · Exportación y borrado de los datos del módulo assessment:
 * placement_sessions, estimates, score_observations, evaluations,
 * speech_assessments (con su audio), speech_outbox, challenges,
 * challenge_outbox y writing_rewrites. `calibration_runs` es global (sin
 * learner) y no se toca. El reset #190 sigue usando `deleteAllForLearner`.
 */
import type pg from 'pg';

const EXPORT_TABLES = [
	['placement_sessions', 'placementSessions'],
	['estimates', 'estimates'],
	['score_observations', 'scoreObservations'],
	['evaluations', 'evaluations'],
	['speech_assessments', 'speechAssessments'],
	['speech_outbox', 'speechOutbox'],
	['challenges', 'challenges'],
	['challenge_outbox', 'challengeOutbox'],
	['writing_rewrites', 'writingRewrites']
] as const;

const ERASE_ORDER = [
	'challenge_outbox',
	'challenges',
	'writing_rewrites',
	'speech_outbox',
	'speech_assessments',
	'evaluations',
	'placement_sessions',
	'score_observations',
	'estimates'
] as const;

export async function exportAssessmentPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, unknown[]>> {
	const out: Record<string, unknown[]> = {};
	for (const [table, key] of EXPORT_TABLES) {
		const result = await pool.query(
			`select * from assessment.${table} where learner_id = $1 order by 1`,
			[learnerId]
		);
		out[key] = result.rows;
	}
	return out;
}

export async function eraseAssessmentPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await pool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		for (const table of ERASE_ORDER) {
			const result = await client.query(
				`delete from assessment.${table} where learner_id = $1`,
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
