/**
 * H-410 · Repositorio Drizzle del ledger de uso (`ai.usage_ledger`).
 * El ledger es append-only: nunca se actualiza ni se borra (lo limpia el
 * reset de datos del aprendiz, H-410/H-411, si aplica).
 */
import { and, gte, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { UsageLedgerEntry, UsageRecorder } from '../../../ports/ai';
import type { AiDb } from './db';
import { usageLedger } from './schema';

export interface UsageRepository extends UsageRecorder {
	/** Coste acumulado (USD) de un aprendiz en [start, end). */
	sumCostForLearner(learnerId: string, start: Date, end: Date): Promise<number>;
	/** Coste del mes por aprendiz (solo quien tiene consumo > 0), para el aviso 80 %. */
	monthlyCostsByLearner(start: Date, end: Date): Promise<Array<{ learnerId: string; costUsd: number }>>;
	/** Número de filas (tests). */
	count(): Promise<number>;
}

export function createUsageRepository(db: AiDb): UsageRepository {
	return {
		async record(entry: UsageLedgerEntry) {
			await db.insert(usageLedger).values({
				id: randomUUID(),
				learnerId: entry.learnerId,
				purpose: entry.purpose,
				provider: entry.provider,
				model: entry.model,
				promptVersion: entry.promptVersion,
				rubricVersion: entry.rubricVersion,
				promptTokens: entry.promptTokens,
				completionTokens: entry.completionTokens,
				totalTokens: entry.totalTokens,
				costUsd: entry.costUsd.toFixed(6),
				latencyMs: Math.max(0, Math.round(entry.latencyMs)),
				attempts: entry.attempts,
				status: entry.status,
				errorCode: entry.errorCode,
				at: entry.at
			});
		},

		async sumCostForLearner(learnerId, start, end) {
			const [row] = await db
				.select({ total: sql<string>`coalesce(sum(${usageLedger.costUsd}), 0)` })
				.from(usageLedger)
				.where(
					and(
						sql`${usageLedger.learnerId} = ${learnerId}`,
						gte(usageLedger.at, start),
						lt(usageLedger.at, end)
					)
				);
			return Number(row?.total ?? 0) || 0;
		},

		async monthlyCostsByLearner(start, end) {
			const rows = await db
				.select({
					learnerId: usageLedger.learnerId,
					costUsd: sql<string>`coalesce(sum(${usageLedger.costUsd}), 0)`
				})
				.from(usageLedger)
				.where(and(gte(usageLedger.at, start), lt(usageLedger.at, end)))
				.groupBy(usageLedger.learnerId);
			return rows
				.filter((row): row is { learnerId: string; costUsd: string } => row.learnerId !== null)
				.map((row) => ({ learnerId: row.learnerId, costUsd: Number(row.costUsd) || 0 }))
				.filter((row) => row.costUsd > 0);
		},

		async count() {
			const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(usageLedger);
			return Number(row?.n ?? 0);
		}
	};
}
