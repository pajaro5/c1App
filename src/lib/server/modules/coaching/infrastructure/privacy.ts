/**
 * H-608 · Exportación y borrado de las revisiones semanales del tutor IA
 * (`coaching.weekly_reviews`). No hay tutor humano (ADR-041).
 */
import type pg from 'pg';

export async function exportCoachingPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<unknown[]> {
	const result = await pool.query(
		'select * from coaching.weekly_reviews where learner_id = $1 order by 1',
		[learnerId]
	);
	return result.rows as unknown[];
}

export async function eraseCoachingPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const result = await pool.query(
		'delete from coaching.weekly_reviews where learner_id = $1',
		[learnerId]
	);
	return { weekly_reviews: result.rowCount ?? 0 };
}
