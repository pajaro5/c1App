/**
 * H-608 · Exportación y borrado de los datos del módulo learner
 * (perfil, repertorio, intentos, review logs, contextos, cierres de capítulo,
 * primer encuentro pendiente, sentence feedback, borradores y upgrades).
 *
 * `learner.comprehension_sets`/`comprehension_answers` pertenecen al dominio
 * H-501 y se borran/exportan desde `src/lib/server/comprehension.ts` (mismo
 * schema, lógica propia). El reset #190 no cambia: sigue usando
 * `deleteAllForLearner` (solo progreso).
 */
import type pg from 'pg';

const EXPORT_TABLES = [
	['profiles', 'profile'],
	['learner_items', 'learnerItems'],
	['attempts', 'attempts'],
	['review_logs', 'reviewLogs'],
	['contexts', 'contexts'],
	['chapter_finishes', 'chapterFinishes'],
	['first_encounter_pending', 'firstEncounterPending'],
	['sentence_feedback', 'sentenceFeedback'],
	['drafts', 'drafts'],
	['upgrade_passes', 'upgradePasses'],
	['upgrade_dismissals', 'upgradeDismissals'],
	['reading_positions', 'readingPositions'],
	['speaking_practice_attempts', 'speakingPracticeAttempts'],
	['error_reviews', 'errorReviews'],
	['dictogloss_attempts', 'dictoglossAttempts'],
	['dictogloss_attempt_targets', 'dictoglossAttemptTargets']
] as const;

/** Hijas antes que padres dentro del propio módulo. */
const ERASE_ORDER = [
	'dictogloss_attempt_targets',
	'dictogloss_attempts',
	'speaking_practice_attempts',
	'reading_positions',
	'review_logs',
	'sentence_feedback',
	'first_encounter_pending',
	'contexts',
	'attempts',
	'error_reviews',
	'learner_items',
	'chapter_finishes',
	'drafts',
	'upgrade_passes',
	'upgrade_dismissals',
	'profiles'
] as const;

/** Zona horaria del perfil para el límite de 1 exportación/día local. */
export async function getLearnerTimezone(
	pool: pg.Pool,
	learnerId: string
): Promise<string | null> {
	const result = await pool.query(
		'select timezone from learner.profiles where learner_id = $1 limit 1',
		[learnerId]
	);
	const row = result.rows[0] as { timezone?: unknown } | undefined;
	return row && typeof row.timezone === 'string' && row.timezone.trim() ? row.timezone : null;
}

export async function exportLearnerPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, unknown[]>> {
	const out: Record<string, unknown[]> = {};
	for (const [table, key] of EXPORT_TABLES) {
		if (table === 'review_logs') {
			// `learner.review_logs` no tiene `learner_id` (0006): se llega por su
			// attempt. Sin esto H-608 fallaba antes de exportar reading_positions.
			const result = await pool.query(
				`select rl.* from learner.review_logs rl
				   join learner.attempts a on a.id = rl.attempt_id
				  where a.learner_id = $1 order by 1`,
				[learnerId]
			);
			out[key] = result.rows;
			continue;
		}
		const result = await pool.query(
			`select * from learner.${table} where learner_id = $1 order by 1`,
			[learnerId]
		);
		out[key] = result.rows;
	}
	return out;
}

export async function eraseLearnerPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await pool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		for (const table of ERASE_ORDER) {
			if (table === 'review_logs') {
				// Mismo motivo que en export: `review_logs` se borra por attempt.
				const result = await client.query(
					`delete from learner.review_logs rl
					  using learner.attempts a
					  where rl.attempt_id = a.id and a.learner_id = $1`,
					[learnerId]
				);
				counts[table] = result.rowCount ?? 0;
				continue;
			}
			const result = await client.query(
				`delete from learner.${table} where learner_id = $1`,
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
