/**
 * H-410 · Composition root de IA para la app (patrón content/learner).
 *
 * Cablea config (`AI_MODE`/`LLM_PROVIDER`/`DEEPSEEK_*`/`LLM_MODEL`), content
 * (`getContent().evaluation`), guard `llm_transfer` (`getLlmTransferGuard`),
 * cliente DeepSeek o evaluador fake determinista y el ledger `ai.usage_ledger`.
 * No conoce rutas ni H-411: expone `evaluateWriting`, presupuesto/uso y
 * `recordAiUsage` (para el ChunkProposer real).
 */
import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as aiSchema from './modules/ai/infrastructure/schema';
import type { AiDb } from './modules/ai/infrastructure/db';
import { createUsageRepository, type UsageRepository } from './modules/ai/infrastructure/usage-repository';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import {
	createFakeWritingEvaluator,
	createWritingEvaluator
} from './modules/ai/application/evaluator';
import {
	computeBudgetState,
	monthRangeUtc,
	type BudgetState
} from './modules/ai/domain/eval';
import { loadAiConfig, type AiConfig } from './modules/ai/domain/config';
import type {
	EvaluationContentGateway,
	UsageLedgerEntry,
	UsageRecorder,
	WritingEvaluationInput,
	WritingEvaluationResult,
	WritingEvaluator
} from './ports/ai';
import { getContent } from './content';

let pool: pg.Pool | null = null;
let db: AiDb | null = null;
let usageRepo: UsageRepository | null = null;
let evaluator: WritingEvaluator | null = null;
let configCache: AiConfig | null = null;
let contentEvaluationCache: EvaluationContentGateway | null = null;

export function getAiConfig(): AiConfig {
	if (!configCache) configCache = loadAiConfig();
	return configCache;
}

function getUsageRepository(): UsageRepository {
	if (!usageRepo) {
		if (!db) {
			const databaseUrl = process.env.DATABASE_URL?.trim();
			if (!databaseUrl) {
				throw new Error('DATABASE_URL no está definido. Copia .env.example a .env.');
			}
			pool = new pg.Pool({ connectionString: databaseUrl });
			db = drizzle(pool, { schema: aiSchema });
		}
		usageRepo = createUsageRepository(db);
	}
	return usageRepo;
}

function getContentEvaluation(): EvaluationContentGateway {
	if (!contentEvaluationCache) {
		const content = getContent() as unknown as { evaluation?: EvaluationContentGateway };
		if (!content.evaluation) {
			throw new Error('H-410: getContent().evaluation no está disponible (content C-04)');
		}
		contentEvaluationCache = content.evaluation;
	}
	return contentEvaluationCache;
}

async function consentGateway(): Promise<{ hasConsent(learnerId: string): Promise<boolean> }> {
	// H-411: chequeo tsx-safe (worker) contra `identity.consents` con el pool de
	// la app; evita `./consents` (content `?raw`) y `getIdentity()` en worker.
	return {
		hasConsent: async (learnerId) => {
			const { pool } = await import('./db/client');
			const rows = await pool.query<{ active: number }>(
				`select 1 as active from identity.consents
				  where user_id = $1 and kind = 'llm_transfer' and revoked_at is null
				  limit 1`,
				[learnerId]
			);
			return rows.rows.length > 0;
		}
	};
}

/** Evaluador de Writing (DeepSeek o fake) con guard/ledger/redacción cableados. */
export function getWritingEvaluator(): WritingEvaluator {
	if (!evaluator) {
		const config = getAiConfig();
		const content = getContentEvaluation();
		const usage = getUsageRepository();
		const useFake = config.mode === 'fake' || config.provider === 'fake';
		const consent = {
			hasConsent: async (learnerId: string) => (await consentGateway()).hasConsent(learnerId)
		};
		evaluator = useFake
			? // H-411: el fake también recibe `consent`; si no, `hasLearnerConsent`
				// (fail-closed) devuelve not_authorized en toda producción con learner.
				createFakeWritingEvaluator({ config, content, usage, consent })
			: createWritingEvaluator({
					config,
					content,
					usage,
					client: createDeepSeekClient({ config }),
					consent
				});
		if (useFake) {
			// El fake también exige consentimiento si hay learner (fail-closed).
			const inner = evaluator;
			evaluator = {
				evaluateWriting: async (input) => {
					if (input.learnerId) {
						const allowed = await consent.hasConsent(input.learnerId).catch(() => false);
						if (!allowed) return { status: 'not_authorized' };
					}
					return inner.evaluateWriting(input);
				}
			};
		}
	}
	return evaluator;
}

export async function evaluateWriting(input: WritingEvaluationInput): Promise<WritingEvaluationResult> {
	return getWritingEvaluator().evaluateWriting(input);
}

/** Registro de uso desde el ChunkProposer real (sin learner en el puerto H-303). */
export async function recordAiUsage(entry: UsageLedgerEntry): Promise<void> {
	try {
		await getUsageRepository().record(entry);
	} catch {
		// El ledger nunca bloquea la propuesta ni la evaluación.
	}
}

/** Presupuesto mensual del aprendiz (nunca bloquea evaluación; llm.md §2). */
export async function getAiBudget(
	learnerId: string,
	now: Date = new Date()
): Promise<BudgetState> {
	const config = getAiConfig();
	const { start, end } = monthRangeUtc(now);
	const spentUsd = await getUsageRepository().sumCostForLearner(learnerId, start, end);
	return computeBudgetState({ spentUsd, budgetUsd: config.budgetUsd, at: now });
}

/**
 * Resumen para el aviso del admin al 80 %: solo conteos por aprendiz (sin
 * email ni nombre). `learnersAt80` incluye a los que ya superaron el 100 %.
 */
export async function getAiBudgetOverview(now: Date = new Date()): Promise<{
	month: string;
	budgetUsd: number;
	learnersWithUsage: number;
	learnersAt80: number;
	learnersExceeded: number;
}> {
	const config = getAiConfig();
	const { start, end, month } = monthRangeUtc(now);
	const costs = await getUsageRepository().monthlyCostsByLearner(start, end);
	let at80 = 0;
	let exceeded = 0;
	for (const row of costs) {
		const state = computeBudgetState({ spentUsd: row.costUsd, budgetUsd: config.budgetUsd, at: now });
		if (state.warning80) at80 += 1;
		if (state.exceeded) exceeded += 1;
	}
	return {
		month,
		budgetUsd: config.budgetUsd,
		learnersWithUsage: costs.length,
		learnersAt80: at80,
		learnersExceeded: exceeded
	};
}

export function resetAi(): void {
	if (pool) void pool.end().catch(() => undefined);
	pool = null;
	db = null;
	usageRepo = null;
	evaluator = null;
	configCache = null;
	contentEvaluationCache = null;
}

export async function closeAi(): Promise<void> {
	const current = pool;
	pool = null;
	db = null;
	usageRepo = null;
	evaluator = null;
	configCache = null;
	contentEvaluationCache = null;
	if (current) await current.end();
}

export type { UsageRecorder };
