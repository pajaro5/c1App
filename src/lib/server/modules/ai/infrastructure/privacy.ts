/**
 * H-608 · Uso de IA: al borrar la cuenta no se eliminan los totales; se quita
 * `learner_id` (anonimización; privacidad.md §2: "Se quita learner_id").
 * El ledger no se exporta (inventario §2: "No"). `ai.tts_cache` es global.
 */
import type pg from 'pg';

export async function anonymizeAiUsageLedger(
	pool: pg.Pool,
	learnerId: string
): Promise<Record<string, number>> {
	const result = await pool.query(
		'update ai.usage_ledger set learner_id = null where learner_id = $1',
		[learnerId]
	);
	return { usage_ledger_anonymized: result.rowCount ?? 0 };
}
