/**
 * H-410 · Cliente HTTP OpenAI-compatible para DeepSeek (llm.md §1/§4).
 *
 * - POST `{DEEPSEEK_BASE_URL}/chat/completions` (si la base no acaba en
 *   `/chat/completions`; acepta `https://api.deepseek.com` y `.../v1`).
 * - Cabecera `Authorization: Bearer <DEEPSEEK_API_KEY>`; nunca se registra.
 * - `temperature` baja (0.2 por defecto), `response_format: json_object`,
 *   `stream:false`, `model` de configuración.
 * - Timeout por petición (60 s rúbricas / 15 s cortas; el caller decide) con
 *   AbortController; 2 reintentos en errores transitorios (red, timeout, 408/
 *   409/425/429/5xx) con backoff corto; 1 reintento si el JSON/schema no
 *   cumple (CLAUDE.md: validar con Zod, un reintento). `maxRetries`/`maxInvalidRetries`
 *   permiten 0 para ChunkProposer (2 s, sin reintento).
 * - Las respuestas del proveedor son datos: solo se extrae
 *   `choices[0].message.content` y `usage`; nunca se ejecuta ni se registra
 *   el contenido.
 */
import type { AiConfig } from '../domain/config';
import { LlmClientError } from '../domain/errors';
import type { LlmJsonClient, LlmJsonRequest, LlmJsonResult, LlmUsageTokens } from '../../../ports/ai';

const TRANSIENT_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const MAX_BODY_BYTES = 2_000_000;

export interface DeepSeekClientOptions {
	config: AiConfig;
	fetchImpl?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
	/** Reloj para latencia (tests). */
	now?: () => number;
}

function completionUrl(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, '');
	if (base.endsWith('/chat/completions')) return base;
	return `${base}/chat/completions`;
}

function asTokens(value: unknown): LlmUsageTokens {
	const record =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	const prompt = Number(record.prompt_tokens);
	const completion = Number(record.completion_tokens);
	const total = Number(record.total_tokens);
	const promptTokens = Number.isFinite(prompt) && prompt >= 0 ? Math.round(prompt) : 0;
	const completionTokens =
		Number.isFinite(completion) && completion >= 0 ? Math.round(completion) : 0;
	const totalTokens =
		Number.isFinite(total) && total >= 0
			? Math.round(total)
			: promptTokens + completionTokens;
	return { promptTokens, completionTokens, totalTokens };
}

function defaultSleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createDeepSeekClient(options: DeepSeekClientOptions): LlmJsonClient {
	const { config } = options;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	const sleep = options.sleep ?? defaultSleep;
	const now = options.now ?? (() => Date.now());
	if (!config.baseUrl || !config.apiKey) {
		throw new LlmClientError('config', {
			message: 'DeepSeek requiere DEEPSEEK_BASE_URL y DEEPSEEK_API_KEY'
		});
	}
	const url = completionUrl(config.baseUrl);
	const apiKey = config.apiKey;

	async function once<T>(
		request: LlmJsonRequest<T>
	): Promise<{ result: LlmJsonResult<T>; attempts: number }> {
		const started = now();
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), Math.max(1, request.timeoutMs));
		let response: Response;
		try {
			response = await fetchImpl(url, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Authorization: `Bearer ${apiKey}`
				},
				body: JSON.stringify({
					model: request.model ?? config.model,
					messages: request.messages,
					temperature: request.temperature,
					response_format: { type: 'json_object' },
					stream: false,
					...(typeof request.maxTokens === 'number' ? { max_tokens: request.maxTokens } : {})
				}),
				signal: controller.signal
			});
		} catch (caught) {
			const aborted =
				controller.signal.aborted ||
				(caught instanceof Error && (caught.name === 'AbortError' || caught.name === 'TimeoutError'));
			throw new LlmClientError(aborted ? 'timeout' : 'network', {
				retryable: true,
				attempts: 1,
				message: aborted ? 'DeepSeek timeout' : 'DeepSeek network error'
			});
		} finally {
			clearTimeout(timer);
		}

		if (!response.ok) {
			// No se lee ni se registra el cuerpo de error (puede contener datos).
			const code = response.status === 429 ? 'rate_limit' : 'http';
			throw new LlmClientError(code, {
				retryable: TRANSIENT_STATUS.has(response.status),
				status: response.status,
				attempts: 1
			});
		}
		let raw: string;
		try {
			raw = await response.text();
		} catch {
			throw new LlmClientError('network', { retryable: true, attempts: 1 });
		}
		if (raw.length > MAX_BODY_BYTES) {
			throw new LlmClientError('invalid_response', { retryable: false, attempts: 1 });
		}
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			throw new LlmClientError('invalid_json', {
				retryable: false,
				attempts: 1,
				issues: ['respuesta HTTP no JSON']
			});
		}
		if (typeof parsed !== 'object' || parsed === null) {
			throw new LlmClientError('invalid_response', { retryable: false, attempts: 1 });
		}
		const body = parsed as Record<string, unknown>;
		const choices = body.choices;
		const first =
			Array.isArray(choices) && choices.length > 0 && typeof choices[0] === 'object'
				? (choices[0] as Record<string, unknown>)
				: null;
		const message =
			first && typeof first.message === 'object' && first.message !== null
				? (first.message as Record<string, unknown>)
				: null;
		const content = message && typeof message.content === 'string' ? message.content : null;
		if (content === null) {
			throw new LlmClientError('invalid_response', {
				retryable: false,
				attempts: 1,
				issues: ['sin choices[0].message.content']
			});
		}
		let data: unknown;
		try {
			data = JSON.parse(content);
		} catch {
			throw new LlmClientError('invalid_json', {
				retryable: false,
				attempts: 1,
				issues: ['content no es JSON']
			});
		}
		let validated: { ok: true; value: T } | { ok: false; issues: string[] };
		try {
			validated = request.validate(data);
		} catch {
			validated = { ok: false, issues: ['validación lanzó error'] };
		}
		if (!validated.ok) {
			throw new LlmClientError('invalid_output', {
				retryable: false,
				attempts: 1,
				issues: validated.issues.slice(0, 10)
			});
		}
		const usage = asTokens(body.usage);
		return {
			result: {
				data: validated.value,
				usage,
				provider: 'deepseek',
				model: request.model ?? config.model,
				attempts: 1,
				latencyMs: Math.max(0, now() - started)
			},
			attempts: 1
		};
	}

	return {
		async completeJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>> {
			const maxTransient = Math.max(0, request.maxRetries ?? 2);
			const maxInvalid = Math.max(0, request.maxInvalidRetries ?? 1);
			let transientRetries = 0;
			let invalidRetries = 0;
			let attempts = 0;
			const started = now();
			for (;;) {
				attempts += 1;
				try {
					const { result } = await once(request);
					return { ...result, attempts, latencyMs: Math.max(0, now() - started) };
				} catch (caught) {
					const error =
						caught instanceof LlmClientError
							? caught
							: new LlmClientError('network', { retryable: true, attempts: 1 });
					const invalid = error.code === 'invalid_json' || error.code === 'invalid_output';
					if (invalid && invalidRetries < maxInvalid) {
						invalidRetries += 1;
						continue;
					}
					if (error.retryable && transientRetries < maxTransient) {
						transientRetries += 1;
						await sleep(config.retryBaseMs * transientRetries);
						continue;
					}
					throw new LlmClientError(error.code, {
						retryable: error.retryable,
						status: error.status,
						attempts,
						issues: error.issues,
						message: error.message
					});
				}
			}
		}
	};
}
