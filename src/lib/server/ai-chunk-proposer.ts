/**
 * H-410 · ChunkProposer real para H-303 (CU-30a, primer-encuentro.md §4.3).
 *
 * Solo se cablea con `AI_MODE=real`; en fake, content sigue con su fake/noop
 * determinista. El guard `llm_transfer` y el timeout de 2 s los aplica content
 * en `proposeChunkFor`; aquí se llama al LLM con `capture-chunk-v1`, sin
 * reintentos, y se devuelve el chunk crudo (content lo valida/normaliza). Si
 * falla o la salida no cumple la forma `{proposed_chunk: string|null}`, se
 * devuelve null (no se propone nada). Solo viajan `selection` y `sentence`
 * (redactados); nunca título, capítulo, lema, id ni datos del aprendiz.
 */
import { loadAiConfig, type AiConfig } from './modules/ai/domain/config';
import { LlmClientError } from './modules/ai/domain/errors';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { redactPii } from './modules/ai/domain/text';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import type { CaptureChunkPrompt } from './ports/ai';
import type { ChunkProposer } from './ports/content';

const CHUNK_TIMEOUT_MS = 2_000;

// `capture-chunk-v1.md` NO trae placeholders `{{selection}}`/`{{sentence}}`:
// la plantilla (reglas + sección Input/Output) va como system y la entrada
// real como mensaje user JSON, tal como indica content (H-410).
function chunkMessages(
	prompt: CaptureChunkPrompt,
	selection: string,
	sentence: string | null
): Array<{ role: 'system' | 'user'; content: string }> {
	return [
		{ role: 'system', content: prompt.template },
		{ role: 'user', content: JSON.stringify({ selection, sentence: sentence ?? '' }) }
	];
}

function parseChunkProposal(data: unknown): { ok: true; value: string | null } | { ok: false; issues: string[] } {
	if (typeof data !== 'object' || data === null || Array.isArray(data)) {
		return { ok: false, issues: ['la salida no es un objeto'] };
	}
	const value = (data as Record<string, unknown>).proposed_chunk;
	if (value === null) return { ok: true, value: null };
	if (typeof value !== 'string') return { ok: false, issues: ['proposed_chunk no es string|null'] };
	return { ok: true, value };
}

export interface RealChunkProposerOptions {
	config?: AiConfig;
	fetchImpl?: typeof fetch;
	now?: () => Date;
	/** Tests: inyectar prompt/uso sin tocar content/BD. */
	loadPrompt?: () => Promise<CaptureChunkPrompt>;
	recordUsage?: (entry: Parameters<typeof import('./ai').recordAiUsage>[0]) => Promise<void>;
}

export function createRealChunkProposer(options: RealChunkProposerOptions = {}): ChunkProposer {
	return {
		async propose(input) {
			const now = options.now ?? (() => new Date());
			let config: AiConfig;
			try {
				config = options.config ?? loadAiConfig();
			} catch {
				return null;
			}
			if (config.mode !== 'real' || config.provider !== 'deepseek') return null;
			const at = now();
			let prompt: CaptureChunkPrompt;
			let recordUsage:
				| ((entry: Parameters<typeof import('./ai').recordAiUsage>[0]) => Promise<void>)
				| undefined = options.recordUsage;
			try {
				if (options.loadPrompt) {
					prompt = await options.loadPrompt();
				} else {
					const { getContent } = await import('./content');
					const content = getContent() as unknown as {
						evaluation?: { captureChunkPrompt(): Promise<CaptureChunkPrompt> };
					};
					if (!content.evaluation) return null;
					prompt = await content.evaluation.captureChunkPrompt();
				}
				if (!recordUsage) {
					const ai = await import('./ai');
					recordUsage = ai.recordAiUsage;
				}
			} catch {
				return null;
			}
			const selection = redactPii(input.selection);
			const sentence = input.sentence === null ? null : redactPii(input.sentence);
			const messages = chunkMessages(prompt, selection, sentence);
			const client = createDeepSeekClient({
				config,
				...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
			});
			const timeoutMs = Math.min(CHUNK_TIMEOUT_MS, config.shortTimeoutMs);
			const started = Date.now();
			try {
				const result = await client.completeJson({
					purpose: 'chunk',
					messages,
					temperature: 0.2,
					timeoutMs,
					maxRetries: 0,
					maxInvalidRetries: 0,
					validate: parseChunkProposal
				});
				const costUsd = estimateLlmCostUsd({
					provider: result.provider,
					model: result.model,
					promptTokens: result.usage.promptTokens,
					completionTokens: result.usage.completionTokens,
					at
				});
				await recordUsage?.({
					learnerId: null,
					purpose: 'chunk',
					provider: result.provider,
					model: result.model,
					promptVersion: prompt.promptVersion ?? prompt.version,
					rubricVersion: null,
					promptTokens: result.usage.promptTokens,
					completionTokens: result.usage.completionTokens,
					totalTokens: result.usage.totalTokens,
					costUsd,
					latencyMs: Math.max(0, Date.now() - started),
					attempts: result.attempts,
					status: 'ok',
					errorCode: null,
					at
				}).catch(() => undefined);
				return result.data;
			} catch (caught) {
				const code = caught instanceof LlmClientError ? caught.code : 'invalid_response';
				const attempts = caught instanceof LlmClientError ? caught.attempts : 0;
				await recordUsage?.({
					learnerId: null,
					purpose: 'chunk',
					provider: 'deepseek',
					model: config.model,
					promptVersion: prompt.promptVersion ?? prompt.version,
					rubricVersion: null,
					promptTokens: 0,
					completionTokens: 0,
					totalTokens: 0,
					costUsd: 0,
					latencyMs: Math.max(0, Date.now() - started),
					attempts,
					status: 'error',
					errorCode: code,
					at
				}).catch(() => undefined);
				return null;
			}
		}
	};
}
