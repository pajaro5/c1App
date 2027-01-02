/** H-802 · IA de Dictogloss (`dictogloss-v1`): solo paráfrasis de no detectados. */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAiConfig, recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { redactPii } from './modules/ai/domain/text';
import { getIdentity } from './auth/identity';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import {
	buildDictoglossPromptInput,
	fakeDictoglossOutput,
	parseDictoglossFakeProfile,
	validateDictoglossOutput,
	type DictoglossPromptInput,
	type DictoglossPromptTarget,
	type DictoglossAiOutput
} from '$lib/shared/dictogloss';

export const DICTOGLOSS_PROMPT_VERSION = 'dictogloss-v1';

export function sanitizeEvidence(output: DictoglossAiOutput): DictoglossAiOutput {
	return {
		targets: output.targets.map((target) => ({
			targetId: target.targetId,
			status: target.status,
			...(target.evidence ? { evidence: redactPii(target.evidence).slice(0, 200) } : {})
		}))
	};
}

export type DictoglossAiResult =
	| { status: 'ok'; output: DictoglossAiOutput; provider: 'fake' | 'deepseek'; model: string; promptVersion: string }
	| { status: 'not_authorized' }
	| { status: 'error'; code: string };

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await getIdentity().consents.list(learnerId);
	return rows.some((row) => row.kind === 'llm_transfer' && row.revokedAt === null);
}

function promptTemplate(): string | null {
	try {
		return readFileSync(join(process.cwd(), 'content/prompts/dictogloss-v1.md'), 'utf8');
	} catch {
		return null;
	}
}

function renderPrompt(input: DictoglossPromptInput): string {
	const template = promptTemplate();
	if (!template) return '';
	return template
		.replace('{{original_text}}', input.original)
		.replace('{{reconstruction}}', input.reconstruction)
		.replace('{{targets}}', JSON.stringify(input.targets, null, 2));
}

/**
 * Genera la comparación de paráfrasis. `llm_transfer` fail-closed (0 llamada/0
 * ledger sin permiso); solo recibe reconstrucción + texto original + targets no
 * detectados; nunca notas; ledger sin texto; fake `DICTGLOSS_FAKE`.
 */
/** Redacta PII (email/teléfono) de original y reconstrucción antes de la llamada. */
export function redactDictoglossInput<T extends { original: string; reconstruction: string }>(input: T): T {
	return { ...input, original: redactPii(input.original), reconstruction: redactPii(input.reconstruction) };
}

export async function generateDictoglossReview(
	learnerId: string,
	input: {
		original: string;
		reconstruction: string;
		targets: readonly DictoglossPromptTarget[];
	}
): Promise<DictoglossAiResult> {
	if (!(await hasLlmConsent(learnerId))) return { status: 'not_authorized' };
	const template = promptTemplate();
	if (!template) return { status: 'error', code: 'dictogloss_prompt_unavailable' };
	const requestedIds = input.targets.map((target) => target.targetId);
	if (requestedIds.length === 0) return { status: 'ok', output: { targets: [] }, provider: 'fake', model: 'none', promptVersion: DICTOGLOSS_PROMPT_VERSION };
	const config = getAiConfig();
	const useFake = config.mode === 'fake' || config.provider === 'fake';
	const startedAt = Date.now();
	const ledger = async (
		provider: 'fake' | 'deepseek',
		model: string,
		usage: { promptTokens: number; completionTokens: number; totalTokens: number },
		attempts: number,
		costUsd: number,
		status: 'ok' | 'error',
		errorCode: string | null
	): Promise<void> => {
		await recordAiUsage({
			learnerId,
			purpose: 'dictogloss',
			provider,
			model,
			promptVersion: DICTOGLOSS_PROMPT_VERSION,
			rubricVersion: null,
			promptTokens: usage.promptTokens,
			completionTokens: usage.completionTokens,
			totalTokens: usage.totalTokens,
			costUsd,
			latencyMs: Date.now() - startedAt,
			attempts,
			status,
			errorCode,
			at: new Date()
		});
	};
	if (useFake) {
		try {
			const raw = fakeDictoglossOutput(requestedIds, parseDictoglossFakeProfile(process.env.DICTGLOSS_FAKE), input.reconstruction);
			const checked = validateDictoglossOutput(raw, requestedIds);
			if (!checked.ok) throw new Error(checked.error);
			await ledger('fake', 'fake', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 0, 'ok', null);
			return { status: 'ok', output: sanitizeEvidence(checked.output), provider: 'fake', model: 'fake', promptVersion: DICTOGLOSS_PROMPT_VERSION };
		} catch {
			await ledger('fake', 'fake', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 0, 'error', 'dictogloss_failed');
			return { status: 'error', code: 'dictogloss_failed' };
		}
	}
	// PII: la reconstrucción (y el original) se redactan antes de la llamada;
	// el original es texto público de C-13, pero se redacta por defensa. Evidence
	// devuelto también se redacta y se limita a 200.
	const payload = buildDictoglossPromptInput({
		...redactDictoglossInput({ original: input.original, reconstruction: input.reconstruction }),
		targets: input.targets
	});
	const userPrompt = JSON.stringify(payload);
	try {
		const result = await createDeepSeekClient({ config }).completeJson({
			purpose: 'dictogloss',
			messages: [
				{ role: 'system', content: renderPrompt(payload) || template },
				{ role: 'user', content: userPrompt }
			],
			temperature: 0,
			timeoutMs: 15_000,
			maxRetries: 1,
			maxInvalidRetries: 1,
			maxTokens: 900,
			validate: (raw) => {
				const checked = validateDictoglossOutput(raw, requestedIds);
				return checked.ok ? { ok: true as const, value: raw } : { ok: false as const, issues: [checked.error] };
			}
		});
		const checked = validateDictoglossOutput(result.data, requestedIds);
		if (!checked.ok) throw new Error(checked.error);
		const costUsd = estimateLlmCostUsd({
			provider: 'deepseek',
			model: result.model,
			promptTokens: result.usage.promptTokens,
			completionTokens: result.usage.completionTokens,
			at: new Date()
		});
		await ledger('deepseek', result.model, result.usage, result.attempts, costUsd, 'ok', null);
		return { status: 'ok', output: sanitizeEvidence(checked.output), provider: 'deepseek', model: result.model, promptVersion: DICTOGLOSS_PROMPT_VERSION };
	} catch {
		await ledger('deepseek', 'deepseek', { promptTokens: 0, completionTokens: 0, totalTokens: 0 }, 1, 0, 'error', 'dictogloss_failed');
		return { status: 'error', code: 'dictogloss_failed' };
	}
}
