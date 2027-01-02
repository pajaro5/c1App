/** H-608 · export/borrado/reset de H-810: generated_exercises + audio privado. */
import type pg from 'pg';

export async function exportGeneratedExercisesForLearner(dbPool: pg.Pool, learnerId: string): Promise<{ exercises: unknown[]; audio: unknown[] }> {
	const exercises = await dbPool.query('select * from learner.generated_exercises where learner_id=$1 order by created_at asc, id asc', [learnerId]);
	const audio = await dbPool.query(
		`select a.exercise_id, a.mime, a.chars, a.duration_ms, a.sha256, a.created_at, encode(a.bytes, 'base64') as bytes_base64
		   from learner.generated_exercise_audio a where a.learner_id=$1 order by a.created_at asc`,
		[learnerId]
	);
	return { exercises: exercises.rows, audio: audio.rows };
}

export async function eraseGeneratedExercisesForLearner(dbPool: pg.Pool, learnerId: string): Promise<Record<string, number>> {
	const client = await dbPool.connect();
	try {
		await client.query('begin');
		const audio = await client.query('delete from learner.generated_exercise_audio where learner_id=$1', [learnerId]);
		const exercises = await client.query('delete from learner.generated_exercises where learner_id=$1', [learnerId]);
		await client.query('commit');
		return { generated_exercises: exercises.rowCount ?? 0, generated_exercise_audio: audio.rowCount ?? 0 };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}
