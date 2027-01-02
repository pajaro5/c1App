/**
 * H-608 · Exportación y borrado de la lectura privada del módulo content:
 * `content.captures`, `content.chapters` y `content.books`. El catálogo
 * compartido (ítems, fichas, releases...) no es dato personal y no se toca.
 * H-501 (`learner.comprehension_*`) se gestiona en `src/lib/server/comprehension.ts`.
 */
import type pg from 'pg';

const EXPORT_TABLES = [
	['books', 'books'],
	['chapters', 'chapters'],
	['captures', 'captures'],
	['practice_articles', 'practice_articles']
] as const;

const ERASE_ORDER = ['captures', 'practice_articles', 'chapters', 'books'] as const;

export async function exportContentPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, unknown[]>> {
	const out: Record<string, unknown[]> = {};
	for (const [table, key] of EXPORT_TABLES) {
		const result = await pool.query(
			`select * from content.${table} where learner_id = $1 order by 1`,
			[learnerId]
		);
		out[key] = result.rows;
	}
	return out;
}

export async function eraseContentPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const client = await pool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		for (const table of ERASE_ORDER) {
			const result = await client.query(
				`delete from content.${table} where learner_id = $1`,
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
