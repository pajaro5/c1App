/**
 * H-608 · Borrado de las mutaciones procesadas del módulo sync
 * (`sync.processed_mutations`, idempotencia del push). No se exporta: es estado
 * operativo del protocolo, no un dato del aprendiz.
 */
import type pg from 'pg';

export async function eraseSyncPrivacy(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const result = await pool.query('delete from sync.processed_mutations where learner_id = $1', [
		learnerId
	]);
	return { processed_mutations: result.rowCount ?? 0 };
}
