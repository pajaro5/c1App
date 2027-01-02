/**
 * Punto 51 · Adaptador real (DeepSeek) del comprobador de significado
 * (`meaning-check-v1`). El consentimiento `llm_transfer`, el ledger y la
 * decisión fake/real viven en `ai.ts`; aquí solo se llama al cliente JSON con
 * el prompt renderizado por content, 15 s y 1 reintento.
 */
import type { LlmJsonClient } from './ports/ai';
import type {
	MeaningCheckRunInput,
	MeaningCheckRunResult,
	MeaningChecker
} from './ports/ai';

export interface RealMeaningCheckerOptions {
	client: LlmJsonClient;
}

export function createRealMeaningChecker(options: RealMeaningCheckerOptions): MeaningChecker {
	return {
		async check(input: MeaningCheckRunInput): Promise<MeaningCheckRunResult> {
			try {
				const result = await options.client.completeJson({
					purpose: 'meaning_check',
					messages: [
						{ role: 'system', content: input.request.systemPrompt },
						{ role: 'user', content: input.request.userPrompt }
					],
					temperature: input.request.temperature,
					timeoutMs: 15_000,
					maxRetries: 1,
					maxInvalidRetries: 1,
					maxTokens: 500,
					validate: (raw) => {
						const validated = input.validate(raw);
						return validated.ok
							? { ok: true, value: validated.output }
							: { ok: false, issues: validated.issues };
					}
				});
				return {
					status: 'ok',
					output: result.data,
					provider: result.provider,
					model: result.model,
					promptVersion: input.request.promptVersion,
					usage: result.usage,
					attempts: result.attempts,
					latencyMs: result.latencyMs
				};
			} catch {
				return { status: 'error', code: 'meaning_check_failed' };
			}
		}
	};
}
