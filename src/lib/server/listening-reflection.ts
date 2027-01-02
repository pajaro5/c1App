/**
 * Nota DEV 42 · feedback con IA de la reflexión del Listening guiado
 * (`listening-guiado.md` §2, CU-61, H-321).
 *
 * - El permiso `llm_transfer` es fail-closed: sin él no hay llamada ni fila de
 *   ledger; la acción devuelve `consent` y la UI muestra el enlace a
 *   `/consent/llm`.
 * - El feedback es efímero: **no** se persiste. La reflexión se sigue
 *   guardando con `?/done` (H-108); aquí solo se escribe la fila de consumo
 *   `ai.usage_ledger` con `purpose='listening_reflection'` (sin textos).
 * - Se envía solo texto (pregunta, transcripción y respuesta(s)); nunca audio
 *   ni voz. El prompt/validador son de content (`listening-reflection-v1`):
 *   sin reescritura de la respuesta, sin afirmar que se ha oído el tono/voz,
 *   sin PII y sin nota/banda.
 * - Presupuesto corto (15 s por defecto): un reintento si falla (red/5xx/
 *   salida inválida) y queda presupuesto; timeout agotado no reintenta. El
 *   fallo se devuelve como estado `failed` con la respuesta intacta en la UI y
 *   Done sigue disponible.
 * - Fake determinista (`AI_MODE=fake`): `LISTENING_REFLECTION_FAKE` o
 *   `LLM_REFLECTION_FAKE_PROFILE` = `supported|partly|not_supported|rewrite|
 *   invalid|error|timeout` (por defecto `supported`); no toca `LLM_FAKE_PROFILE`
 *   de calibración.
 */
import 'dotenv/config';
import { getContent } from './content';
import { getIdentity } from './auth/identity';
import { recordAiUsage } from './ai';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { LlmClientError } from './modules/ai/domain/errors';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import type { Actor } from './auth/identity';
import {
	LISTENING_REFLECTION_FAKE_PROFILES,
	type ListeningReflectionFakeProfile,
	type ListeningReflectionOutput,
	type ListeningReflectionRound
} from './modules/content/domain/listening-reflection';

export type ListeningReflectionFailureCode = 'timeout' | 'network' | 'invalid_output' | 'provider_error';

export interface ListeningReflectionInput {
	question: string;
	transcript: string;
	reflection: string;
	round: ListeningReflectionRound;
	previousReflection?: string | null;
}

export type ListeningReflectionResult =
	| {
			state: 'feedback';
			round: ListeningReflectionRound;
			verdict: ListeningReflectionOutput['verdict'];
			strengths: string;
			gaps: string;
			where: string;
			promptVersion: string;
	  }
	| { state: 'consent' }
	| { state: 'failed'; round: ListeningReflectionRound; failureCode: ListeningReflectionFailureCode };

/** `llm_transfer` vigente (API de identity; fail-closed). */
export async function hasListeningReflectionConsent(userId: string): Promise<boolean> {
	const rows = await getIdentity().consents.list(userId);
	return rows.some((row) => row.kind === 'llm_transfer' && row.revokedAt === null);
}

function fakeProfile(): ListeningReflectionFakeProfile {
	const raw = (
		process.env.LISTENING_REFLECTION_FAKE ??
		process.env.LLM_REFLECTION_FAKE_PROFILE ??
		''
	)
		.trim()
		.toLowerCase();
	return (LISTENING_REFLECTION_FAKE_PROFILES as readonly string[]).includes(raw)
		? (raw as ListeningReflectionFakeProfile)
		: 'supported';
}

function failureCodeFor(caught: unknown): ListeningReflectionFailureCode {
	if (caught instanceof LlmClientError) {
		if (caught.code === 'timeout') return 'timeout';
		if (caught.code === 'network' || caught.code === 'rate_limit' || caught.code === 'http') {
			return 'network';
		}
		if (
			caught.code === 'invalid_json' ||
			caught.code === 'invalid_output' ||
			caught.code === 'invalid_response'
		) {
			return 'invalid_output';
		}
		return 'provider_error';
	}
	return 'provider_error';
}

async function recordUsage(params: {
	learnerId: string;
	provider: 'fake' | 'deepseek';
	model: string;
	promptVersion: string;
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	latencyMs: number;
	attempts: number;
	status: 'ok' | 'error';
	errorCode: string | null;
	at: Date;
}): Promise<void> {
	await recordAiUsage({
		learnerId: params.learnerId,
		purpose: 'listening_reflection',
		provider: params.provider,
		model: params.model,
		promptVersion: params.promptVersion,
		rubricVersion: null,
		promptTokens: params.promptTokens,
		completionTokens: params.completionTokens,
		totalTokens: params.totalTokens,
		costUsd: estimateLlmCostUsd({
			provider: params.provider,
			model: params.model,
			promptTokens: params.promptTokens,
			completionTokens: params.completionTokens,
			at: params.at
		}),
		latencyMs: params.latencyMs,
		attempts: params.attempts,
		status: params.status,
		errorCode: params.errorCode,
		at: params.at
	}).catch(() => undefined);
}

/**
 * Evalúa la reflexión contra la transcripción. No persiste el feedback; sin
 * `llm_transfer` devuelve `consent` sin llamar al LLM ni escribir ledger.
 */
export async function evaluateListeningReflection(
	actor: Actor,
	input: ListeningReflectionInput
): Promise<ListeningReflectionResult> {
	const round: ListeningReflectionRound = input.round === 2 ? 2 : 1;
	const reflection = typeof input.reflection === 'string' ? input.reflection.trim() : '';
	const previousReflection =
		round === 2 && typeof input.previousReflection === 'string'
			? input.previousReflection.trim()
			: '';

	if (!(await hasListeningReflectionConsent(actor.userId))) {
		return { state: 'consent' };
	}

	const content = getContent().listeningReflection;
	let request: Awaited<ReturnType<typeof content.request>>;
	try {
		request = await content.request({
			question: input.question,
			transcript: input.transcript,
			reflection,
			round,
			previousReflection: round === 2 ? previousReflection : ''
		});
	} catch {
		return { state: 'failed', round, failureCode: 'provider_error' };
	}
	if (!request.ok) {
		return { state: 'failed', round, failureCode: 'invalid_output' };
	}

	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const timeoutOverride = Number(process.env.LISTENING_REFLECTION_TIMEOUT_MS ?? '');
	const budgetMs =
		Number.isFinite(timeoutOverride) && timeoutOverride > 0
			? Math.min(timeoutOverride, config.shortTimeoutMs)
			: config.shortTimeoutMs;

	let output: ListeningReflectionOutput | null = null;
	let failure: ListeningReflectionFailureCode | null = null;

	if (fake) {
		const profile = fakeProfile();
		const at = new Date();
		if (profile === 'error') failure = 'provider_error';
		else if (profile === 'timeout') failure = 'timeout';
		else {
			const raw = content.fakeOutput({
				reflection,
				previousReflection: round === 2 ? previousReflection : null,
				round,
				profile
			});
			const validated = content.validateOutput({
				output: raw,
				reflection,
				previousReflection: round === 2 ? previousReflection : null
			});
			if (validated.ok) output = validated.output;
			else failure = 'invalid_output';
		}
		await recordUsage({
			learnerId: actor.userId,
			provider: 'fake',
			model: config.model,
			promptVersion: request.promptVersion,
			promptTokens: 0,
			completionTokens: 0,
			totalTokens: 0,
			latencyMs: 0,
			attempts: 1,
			status: output ? 'ok' : 'error',
			errorCode: output ? null : (failure ?? 'provider_error'),
			at
		});
	} else {
		const deadline = Date.now() + budgetMs;
		const messages = [
			{ role: 'system' as const, content: request.systemPrompt },
			{ role: 'user' as const, content: request.userPrompt }
		];
		let client: ReturnType<typeof createDeepSeekClient> | null = null;
		try {
			client = createDeepSeekClient({ config });
		} catch {
			failure = 'provider_error';
		}
		if (failure === null && client) {
			for (let attempt = 0; attempt < 2; attempt += 1) {
				const remaining = deadline - Date.now();
				if (remaining <= 0) {
					failure = 'timeout';
					break;
				}
				const started = Date.now();
				try {
					const result = await client.completeJson<ListeningReflectionOutput>({
						purpose: 'listening_reflection',
						messages,
						temperature: request.temperature,
						timeoutMs: remaining,
						maxRetries: 0,
						maxInvalidRetries: 0,
						validate: (data) => {
							const validated = content.validateOutput({
								output: data,
								reflection,
								previousReflection: round === 2 ? previousReflection : null
							});
							return validated.ok
								? { ok: true, value: validated.output }
								: { ok: false, issues: validated.reasons };
						}
					});
					const at = new Date();
					await recordUsage({
						learnerId: actor.userId,
						provider: result.provider,
						model: result.model,
						promptVersion: request.promptVersion,
						promptTokens: result.usage.promptTokens,
						completionTokens: result.usage.completionTokens,
						totalTokens: result.usage.totalTokens,
						latencyMs: Math.max(0, Date.now() - started),
						attempts: result.attempts,
						status: 'ok',
						errorCode: null,
						at
					});
					output = result.data;
					failure = null;
					break;
				} catch (caught) {
					failure = failureCodeFor(caught);
					const at = new Date();
					await recordUsage({
						learnerId: actor.userId,
						provider: 'deepseek',
						model: config.model,
						promptVersion: request.promptVersion,
						promptTokens: 0,
						completionTokens: 0,
						totalTokens: 0,
						latencyMs: Math.max(0, Date.now() - started),
						attempts: caught instanceof LlmClientError ? caught.attempts : 1,
						status: 'error',
						errorCode: caught instanceof LlmClientError ? caught.code : 'llm_error',
						at
					});
					// Un reintento solo si falla (inválido/red/5xx) y queda presupuesto;
					// timeout agotado no reintenta.
					if (attempt === 0 && failure !== 'timeout' && Date.now() < deadline) continue;
					break;
				}
			}
		}
	}

	if (output) {
		return {
			state: 'feedback',
			round,
			verdict: output.verdict,
			strengths: output.strengths,
			gaps: output.gaps,
			where: output.where,
			promptVersion: request.promptVersion
		};
	}
	return { state: 'failed', round, failureCode: failure ?? 'provider_error' };
}
