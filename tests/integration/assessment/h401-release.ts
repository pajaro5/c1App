/**
 * H-401 · fixture de release para c1_test (FK placement_sessions → content
 * releases); inserción idempotente en la MISMA base que usa el test (pool de
 * learner helpers). No importa C-02 ni anclas.
 */
import { pool } from '../learner/helpers';

export async function insertContentReleaseFixture(id = 'h401-placement2-test-release'): Promise<string> {
	await pool.query(
		`insert into content.content_releases (id, commit_sha, imported_at, summary)
		 values ($1, $2, now(), $3::jsonb)
		 on conflict (id) do nothing`,
		[id, 'h401-placement2-test', JSON.stringify({ source: 'h401-test' })]
	);
	return id;
}
