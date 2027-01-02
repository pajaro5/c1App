/**
 * H-608 · Exportación/borrado de H-808 (learner.reading_p8_sets y
 * reading_p8_answers). El artículo y las capturas reading_p8 los exporta/borra
 * content (content.practice_articles/content.captures); los Attempts RUE8,
 * learner privacy. El artículo se borra con sus sets/answers/capturas.
 */
import type pg from 'pg';

export async function exportReadingP8ForLearner(
	dbPool: pg.Pool,
	learnerId: string
): Promise<{ sets: unknown[]; answers: unknown[] }> {
	const sets = await dbPool.query(
		'select * from learner.reading_p8_sets where learner_id = $1 order by created_at asc, id asc',
		[learnerId]
	);
	const answers = await dbPool.query(
		`select a.* from learner.reading_p8_answers a
		   join learner.reading_p8_sets s on s.id = a.set_id
		  where s.learner_id = $1
		  order by a.set_id asc, a.question_index asc`,
		[learnerId]
	);
	return { sets: sets.rows, answers: answers.rows };
}

/** #190 · reset de progreso: borra solo lo de H-808 (capturas reading_p8, sets/answers, artículos). */
export async function eraseReadingP8ForReset(
	dbPool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await dbPool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		const captures = await client.query(
			`delete from content.captures where learner_id = $1 and origin = 'reading_p8'`,
			[learnerId]
		);
		const sets = await client.query(
			`delete from learner.reading_p8_sets where learner_id = $1`,
			[learnerId]
		);
		const articles = await client.query(
			'delete from content.practice_articles where learner_id = $1',
			[learnerId]
		);
		counts.reading_p8_captures = captures.rowCount ?? 0;
		counts.reading_p8_sets = sets.rowCount ?? 0;
		counts.practice_articles = articles.rowCount ?? 0;
		await client.query('commit');
		return counts;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

export async function eraseReadingP8ForLearner(
	dbPool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await dbPool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		const answers = await client.query(
			`delete from learner.reading_p8_answers a
			  using learner.reading_p8_sets s
			  where a.set_id = s.id and s.learner_id = $1`,
			[learnerId]
		);
		const sets = await client.query(
			'delete from learner.reading_p8_sets where learner_id = $1',
			[learnerId]
		);
		counts.reading_p8_answers = answers.rowCount ?? 0;
		counts.reading_p8_sets = sets.rowCount ?? 0;
		await client.query('commit');
		return counts;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}
