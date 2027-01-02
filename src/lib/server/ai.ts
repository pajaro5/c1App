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
import { createRealMeaningChecker } from './ai-meaning-checker';
import { parseMeaningCheckFakeProfile, type MeaningCheckFakeProfile } from './modules/content/domain/meaning-check';
import type { MeaningChecker } from './ports/ai';

let pool: pg.Pool | null = null;
let db: AiDb | null = null;
let usageRepo: UsageRepository | null = null;
let evaluator: WritingEvaluator | null = null;
let meaningChecker: MeaningChecker | null = null;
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

/** Punto 51 · comprobador real (DeepSeek) con prompt content; el consentimiento/ledger es del llamador. */
export function getMeaningChecker(): MeaningChecker {
	if (!meaningChecker) {
		const config = getAiConfig();
		meaningChecker = createRealMeaningChecker({ client: createDeepSeekClient({ config }) });
	}
	return meaningChecker;
}

export interface MeaningCheckTaskInput {
	learnerId: string;
	word: string;
	sentence: string;
	pos: string | null;
	selected: { senseId?: string | null; gloss: string };
	candidates: Array<{
		senseId: string | null;
		gloss: string;
		pos: string | null;
		source: 'phave' | 'wordnet';
		canonical: boolean;
	}>;
}

export interface MeaningCheckAppOutput {
	fits: boolean;
	hint: string | null;
	why: string | null;
	correct: { senseId: string | null; gloss: string; pos: string | null } | null;
}

export type MeaningCheckAppResult =
	| {
			status: 'ok';
			output: MeaningCheckAppOutput;
			provider: 'fake' | 'deepseek';
			model: string;
			promptVersion: string;
	  }
	| { status: 'not_authorized' }
	| { status: 'error'; code: string };

const ZERO_USAGE = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

async function recordMeaningLedger(entry: {
	learnerId: string;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string;
	usage: { promptTokens: number; completionTokens: number; totalTokens: number };
	latencyMs: number;
	attempts: number;
	status: 'ok' | 'error';
	errorCode: string | null;
}): Promise<void> {
	try {
		await recordAiUsage({
			learnerId: entry.learnerId,
			purpose: 'meaning_check',
			provider: entry.provider,
			model: entry.model,
			promptVersion: entry.promptVersion,
			rubricVersion: null,
			promptTokens: entry.usage.promptTokens,
			completionTokens: entry.usage.completionTokens,
			totalTokens: entry.usage.totalTokens,
			costUsd: 0,
			latencyMs: entry.latencyMs,
			attempts: entry.attempts,
			status: entry.status,
			errorCode: entry.errorCode,
			at: new Date()
		});
	} catch {
		// El ledger nunca bloquea la comprobación (llm.md §2).
	}
}

/**
 * Punto 51 · comprueba la elección de significado.
 * - llm_transfer fail-closed: sin permiso devuelve not_authorized sin llamada
 *   ni ledger (fake y real).
 * - Sin red/error/validación: error (la UI guarda unverified).
 * - Ledger con propósito meaning_check y SIN palabra/frase/glosa/hint/why.
 */
export async function checkMeaning(input: MeaningCheckTaskInput): Promise<MeaningCheckAppResult> {
	const learnerId = input.learnerId;
	const consent = await consentGateway();
	const allowed = await consent.hasConsent(learnerId).catch(() => false);
	if (!allowed) return { status: 'not_authorized' };
	const content = getContent();
	if (!content.meaning) return { status: 'error', code: 'meaning_check_unavailable' };
	const prompt = await content.meaning.prompt().catch(() => null);
	if (!prompt) return { status: 'error', code: 'meaning_prompt_unavailable' };
	const requestInput = {
		word: input.word,
		sentence: input.sentence,
		pos: input.pos,
		selected: input.selected,
		candidates: input.candidates
	};
	const request = await content.meaning.request(requestInput);
	if (!request.ok) return { status: 'error', code: 'invalid_input' };
	const validate = (raw: unknown) => {
		const validated = content.meaning.validateOutput({
			raw,
			candidates: input.candidates,
			selected: input.selected,
			sentence: input.sentence
		});
		return validated.ok
			? { ok: true as const, output: validated.output }
			: { ok: false as const, issues: validated.reasons };
	};
	const config = getAiConfig();
	const useFake = config.mode === 'fake' || config.provider === 'fake';
	const startedAt = Date.now();
	if (useFake) {
		const profile: MeaningCheckFakeProfile = parseMeaningCheckFakeProfile(
			process.env.READING_MEANING_FAKE
		);
		let raw: unknown;
		try {
			raw = content.meaning.fakeOutput({ ...requestInput, profile });
		} catch {
			await recordMeaningLedger({
				learnerId,
				provider: 'fake',
				model: 'fake',
				promptVersion: request.promptVersion,
				usage: ZERO_USAGE,
				latencyMs: Date.now() - startedAt,
				attempts: 1,
				status: 'error',
				errorCode: 'meaning_check_failed'
			});
			return { status: 'error', code: 'meaning_check_failed' };
		}
		const validated = validate(raw);
		if (!validated.ok) {
			await recordMeaningLedger({
				learnerId,
				provider: 'fake',
				model: 'fake',
				promptVersion: request.promptVersion,
				usage: ZERO_USAGE,
				latencyMs: Date.now() - startedAt,
				attempts: 1,
				status: 'error',
				errorCode: 'meaning_check_invalid'
			});
			return { status: 'error', code: 'meaning_check_invalid' };
		}
		await recordMeaningLedger({
			learnerId,
			provider: 'fake',
			model: 'fake',
			promptVersion: request.promptVersion,
			usage: ZERO_USAGE,
			latencyMs: Date.now() - startedAt,
			attempts: 1,
			status: 'ok',
			errorCode: null
		});
		return {
			status: 'ok',
			output: validated.output,
			provider: 'fake',
			model: 'fake',
			promptVersion: request.promptVersion
		};
	}
	const result = await getMeaningChecker()
		.check({
			learnerId,
			request: {
				systemPrompt: request.systemPrompt,
				userPrompt: request.userPrompt,
				temperature: request.temperature,
				promptVersion: request.promptVersion
			},
			validate
		})
		.catch(() => ({ status: 'error' as const, code: 'meaning_check_failed' }));
	if (result.status !== 'ok') {
		await recordMeaningLedger({
			learnerId,
			provider: 'deepseek',
			model: 'deepseek',
			promptVersion: request.promptVersion,
			usage: ZERO_USAGE,
			latencyMs: Date.now() - startedAt,
			attempts: 1,
			status: 'error',
			errorCode: result.status === 'error' ? result.code : 'not_authorized'
		});
		return {
			status: 'error',
			code: result.status === 'error' ? result.code : 'not_authorized'
		};
	}
	await recordMeaningLedger({
		learnerId,
		provider: 'deepseek',
		model: result.model,
		promptVersion: result.promptVersion,
		usage: result.usage,
		latencyMs: result.latencyMs,
		attempts: result.attempts,
		status: 'ok',
		errorCode: null
	});
	return {
		status: 'ok',
		output: result.output as MeaningCheckAppOutput,
		provider: 'deepseek',
		model: result.model,
		promptVersion: result.promptVersion
	};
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
	meaningChecker = null;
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
