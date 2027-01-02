/**
 * H-809/CU-64 · extracción de errores de Writing (`error-review-v1`,
 * purpose `error_review`). Consentimiento `llm_transfer` fail-closed (0 llamada
 * / 0 ledger), fake determinista o DeepSeek real, ledger sin texto.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from './db/client';
import { getAiConfig, recordAiUsage } from './ai';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import {
	fakeErrorReviewOutput,
	parseErrorReviewFakeProfile,
	type WritingExtractionInput
} from '$lib/shared/error-review';

export const ERROR_REVIEW_PROMPT_VERSION = 'error-review-v1';

export type ErrorReviewAiResult =
	| { status: 'ok'; output: unknown; provider: 'fake' | 'deepseek'; model: string; promptVersion: string }
	| { status: 'not_authorized' }
	| { status: 'error'; code: string };

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query<{ active: number }>(
		`select 1 as active from identity.consents
		  where user_id = $1 and kind = 'llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

function promptTemplate(): string | null {
	try {
		return readFileSync(join(process.cwd(), 'content/prompts/error-review-v1.md'), 'utf8');
	} catch {
		return null;
	}
}

/**
 * Nota DEV 48 · minimización para la llamada real: solo se envían las citas y
 * la oración inmediata que las contiene (o la sugerencia), nunca el ensayo
 * completo. `input.text` se queda en local para validar que las citas son
 * literales (`validateWritingCandidates`). Sin texto en ledger/logs.
 */
export function buildErrorReviewPrompt(
	text: string,
	improvements: ReadonlyArray<{ quote?: string; suggestion?: string }>
): { improvements: Array<{ quote: string; context: string | null; suggestion: string }> } {
	const sentenceAround = (quote: string): string | null => {
		if (!quote) return null;
		const index = text.indexOf(quote);
		if (index < 0) return null;
		const before = text.slice(0, index);
		const start = Math.max(
			before.lastIndexOf('.'),
			before.lastIndexOf('!'),
			before.lastIndexOf('?'),
			before.lastIndexOf('\n')
		);
		const after = text.slice(index + quote.length);
		const next = after.search(/[.!?\n]/);
		const end = next < 0 ? text.length : index + quote.length + next;
		return text.slice(start + 1, end + 1).trim().slice(0, 240);
	};
	return {
		improvements: improvements.slice(0, 2).map((improvement) => {
			const quote = improvement.quote?.trim() ?? '';
			return {
				quote,
				context: sentenceAround(quote),
				suggestion: improvement.suggestion?.trim() ?? ''
			};
		})
	};
}

export async function generateErrorReview(
	learnerId: string,
	input: WritingExtractionInput
): Promise<ErrorReviewAiResult> {
	if (!(await hasLlmConsent(learnerId))) return { status: 'not_authorized' };
	const template = promptTemplate();
	if (!template) return { status: 'error', code: 'error_review_prompt_unavailable' };
	const config = getAiConfig();
	const useFake = config.mode === 'fake' || config.provider === 'fake';
	const startedAt = Date.now();
	const ledger = async (
		provider: 'fake' | 'deepseek',
		model: string,
		usage: { promptTokens: number; completionTokens: number; totalTokens: number },
		attempts: number,
		status: 'ok' | 'error',
		errorCode: string | null
	): Promise<void> => {
		await recordAiUsage({
			learnerId,
			purpose: 'error_review',
			provider,
			model,
			promptVersion: ERROR_REVIEW_PROMPT_VERSION,
			rubricVersion: null,
			promptTokens: usage.promptTokens,
			completionTokens: usage.completionTokens,
			totalTokens: usage.totalTokens,
			costUsd: 0,
			latencyMs: Date.now() - startedAt,
			attempts,
			status,
			errorCode,
			at: new Date()
		});
	};
	const fakeProfile = parseErrorReviewFakeProfile(process.env.ERROR_REVIEW_FAKE);
	if (useFake) {
		try {
			const raw = fakeErrorReviewOutput(input, fakeProfile);
			await ledger('fake', 'fake', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 'ok', null);
			return {
				status: 'ok',
				output: raw,
				provider: 'fake',
				model: 'fake',
				promptVersion: ERROR_REVIEW_PROMPT_VERSION
			};
		} catch {
			await ledger('fake', 'fake', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 'error', 'error_review_failed');
			return { status: 'error', code: 'error_review_failed' };
		}
	}
	const userPrompt = JSON.stringify(buildErrorReviewPrompt(input.text, input.improvements));
	try {
		const result = await createDeepSeekClient({ config }).completeJson({
			purpose: 'error_review',
			messages: [
				{ role: 'system', content: template },
				{ role: 'user', content: userPrompt }
			],
			temperature: 0.2,
			timeoutMs: 15_000,
			maxRetries: 1,
			maxInvalidRetries: 1,
			maxTokens: 500,
			validate: (raw) => {
				const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : null;
				return record && Array.isArray(record.candidates)
					? { ok: true as const, value: raw }
					: { ok: false as const, issues: ['candidates requerido'] };
			}
		});
		await ledger('deepseek', result.model, result.usage, result.attempts, 'ok', null);
		return {
			status: 'ok',
			output: result.data,
			provider: 'deepseek',
			model: result.model,
			promptVersion: ERROR_REVIEW_PROMPT_VERSION
		};
	} catch {
		await ledger('deepseek', 'deepseek', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 'error', 'error_review_failed');
		return { status: 'error', code: 'error_review_failed' };
	}
}
