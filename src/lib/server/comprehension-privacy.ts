/**
 * H-608 · Exportación y borrado de H-501 (`learner.comprehension_sets` y
 * `comprehension_answers`), parte de la lectura privada del aprendiz.
 *
 * Las tablas y su lógica son de H-501 (`src/lib/server/comprehension.ts`); se
 * separan aquí para que el orquestador de privacidad sea script-safe (sin
 * `db/client` ni pools de la app). El reset #190 no las toca.
 */
import type pg from 'pg';

export async function exportComprehensionForLearner(
	dbPool: pg.Pool,
	learnerId: string
): Promise<{ sets: unknown[]; answers: unknown[] }> {
	const sets = await dbPool.query(
		'select * from learner.comprehension_sets where learner_id = $1 order by created_at asc, id asc',
		[learnerId]
	);
	const answers = await dbPool.query(
		`select a.* from learner.comprehension_answers a
		   join learner.comprehension_sets s on s.id = a.set_id
		  where s.learner_id = $1
		  order by a.set_id asc, a.question_index asc`,
		[learnerId]
	);
	return { sets: sets.rows, answers: answers.rows };
}

export async function eraseComprehensionForLearner(
	dbPool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await dbPool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		const answers = await client.query(
			`delete from learner.comprehension_answers a
			  using learner.comprehension_sets s
			  where a.set_id = s.id and s.learner_id = $1`,
			[learnerId]
		);
		const sets = await client.query(
			'delete from learner.comprehension_sets where learner_id = $1',
			[learnerId]
		);
		counts.comprehension_answers = answers.rowCount ?? 0;
		counts.comprehension_sets = sets.rowCount ?? 0;
		await client.query('commit');
		return counts;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}
