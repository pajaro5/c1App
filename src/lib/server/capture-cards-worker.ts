/**
 * H-304 · Worker del job `capture-card` (worker-first; `primer-encuentro.md` §6,
 * contrato `docs/h304-capture-card`).
 *
 * - Genera la ficha compartida de una acepción runtime sin ficha:
 *   `content.captureCards.request(senseId)` → LLM (fake o DeepSeek de H-410) →
 *   `validateGenerated` → `saveGenerated`; **1 intento + 1 reintento** dentro
 *   del propio job (máx. 2). Fallo 2: no hay ficha; la carga sirve mínima.
 * - El LLM recibe SOLO `{chunk, definition, category}`; nunca frase, título,
 *   learner ni ids. El payload del job es solo `{senseId}`.
 * - `--capture-cards --once` (QA/operación): scan de acepciones runtime sin
 *   ficha + generación directa, sin pg-boss; imprime un resumen JSON sin PII.
 * - El bucle del worker (worker.ts) procesa la cola `capture-card`, escanea
 *   `capture-card-scan` cada 10 min y al arrancar, y encola con id estable por
 *   sense (idempotente). El scan solo encola sentidos con al menos un learner
 *   con consentimiento `llm_transfer`; sin consentimiento no hay llamadas.
 *
 * La frase del libro no entra aquí: el worker no la recibe ni la guarda.
 */
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { LlmClientError } from './modules/ai/domain/errors';
import { loadAiConfig, type AiConfig } from './modules/ai/domain/config';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { getContent } from './content';
import { getLlmTransferGuard } from './consents';
import { recordAiUsage } from './ai';
import {
	CAPTURE_CARD_QUEUE,
	CAPTURE_CARD_SCAN_CRON,
	CAPTURE_CARD_SCAN_QUEUE,
	captureCardJobId,
	captureCardLlmAvailable
} from './capture-cards';
import type { CaptureCardLlmRequest } from './ports/content';

export { CAPTURE_CARD_QUEUE, CAPTURE_CARD_SCAN_QUEUE, CAPTURE_CARD_SCAN_CRON };

const MAX_ATTEMPTS = 2;
const CAPTURE_CARD_TIMEOUT_MS = 15_000;

export interface CaptureCardGenerationOutcome {
	status: 'generated' | 'failed' | 'skipped';
	attempts: number;
	errorCode: string | null;
}

export interface CaptureCardsOnceSummary {
	scanned: number;
	generated: number;
	failed: number;
	skippedNoConsent: number;
	skippedNotCapturable: number;
	llmUnavailable: number;
	attempts: number;
}

export interface EnqueueSummary {
	scanned: number;
	enqueued: number;
	skippedExisting: number;
	skippedNoConsent: number;
}

/** Salida determinista del fake (AI_MODE=fake): válida o inválida según perfil. */
export function fakeCaptureCardOutput(
	request: CaptureCardLlmRequest,
	profile: 'pass' | 'fail'
): Record<string, unknown> {
	const input = request.input;
	const definition =
		input.definition.trim().split(/\s+/).filter(Boolean).slice(0, 15).join(' ') ||
		`the meaning of ${input.chunk}`;
	const valid: Record<string, unknown> = {
		form: input.chunk,
		definition,
		example_other_register: `In a different situation, the team may ${input.chunk} before the meeting.`,
		partners: [`${input.chunk} quickly`, `${input.chunk} together`],
		family: [],
		metaphor: null,
		now_you: {
			sentence: 'They decided to ____ before the meeting.',
			gap: 'full',
			accepted_lemmas: [input.chunk]
		}
	};
	if (profile === 'fail') {
		// Perfil de fallo: definición > 15 palabras (el validador la rechaza y
		// el job reintenta una vez; a la segunda el job falla y la carga sirve mínima).
		return {
			...valid,
			definition:
				'this deliberately overlong fake definition contains far too many unnecessary words for the validator to accept it'
		};
	}
	return valid;
}

async function callCaptureCardLlm(
	request: CaptureCardLlmRequest,
	config: AiConfig,
	options: { now?: () => Date; fetchImpl?: typeof fetch } = {}
): Promise<unknown> {
	if (config.mode === 'fake' || config.provider === 'fake') {
		return fakeCaptureCardOutput(request, config.fakeProfile);
	}
	const at = (options.now ?? (() => new Date()))();
	const client = createDeepSeekClient({
		config,
		...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
	});
	const started = Date.now();
	try {
		const result = await client.completeJson<unknown>({
			purpose: 'capture_card',
			messages: [
				{ role: 'system', content: request.systemPrompt },
				{ role: 'user', content: request.userPrompt }
			],
			temperature: 0.2,
			timeoutMs: Math.min(CAPTURE_CARD_TIMEOUT_MS, config.shortTimeoutMs),
			maxRetries: 0,
			maxInvalidRetries: 0,
			validate: (data) => ({ ok: true, value: data })
		});
		const costUsd = estimateLlmCostUsd({
			provider: result.provider,
			model: result.model,
			promptTokens: result.usage.promptTokens,
			completionTokens: result.usage.completionTokens,
			at
		});
		await recordAiUsage({
			learnerId: null,
			purpose: 'capture_card',
			provider: result.provider,
			model: result.model,
			promptVersion: request.promptVersion,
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
		});
		return result.data;
	} catch (caught) {
		const code = caught instanceof LlmClientError ? caught.code : 'llm_error';
		await recordAiUsage({
			learnerId: null,
			purpose: 'capture_card',
			provider: 'deepseek',
			model: config.model,
			promptVersion: request.promptVersion,
			rubricVersion: null,
			promptTokens: 0,
			completionTokens: 0,
			totalTokens: 0,
			costUsd: 0,
			latencyMs: Math.max(0, Date.now() - started),
			attempts: caught instanceof LlmClientError ? caught.attempts : 0,
			status: 'error',
			errorCode: code,
			at
		});
		throw caught;
	}
}

function errorCodeFor(caught: unknown): string {
	if (caught instanceof LlmClientError) return caught.code;
	if (caught instanceof Error && /timeout|abort/i.test(caught.name + caught.message)) return 'llm_timeout';
	return 'llm_error';
}

/**
 * Genera (máx. 2 intentos) y guarda la ficha compartida de una acepción
 * runtime. No recibe ni usa la frase del libro. No encola nada.
 */
export async function generateCaptureCardForSense(
	senseId: string,
	options: {
		config?: AiConfig;
		now?: () => Date;
		fetchImpl?: typeof fetch;
	} = {}
): Promise<CaptureCardGenerationOutcome> {
	const content = getContent();
	const cards = content.captureCards;
	if (!cards) return { status: 'skipped', attempts: 0, errorCode: 'not_capturable' };
	const existing = await cards.get(senseId);
	if (existing) return { status: 'skipped', attempts: 0, errorCode: null };
	const request = await cards.request(senseId);
	if (!request) return { status: 'skipped', attempts: 0, errorCode: 'not_capturable' };
	let config: AiConfig;
	try {
		config = options.config ?? loadAiConfig();
	} catch {
		return { status: 'skipped', attempts: 0, errorCode: 'llm_unavailable' };
	}
	let attempts = 0;
	let lastErrorCode: string | null = null;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
		attempts = attempt;
		let output: unknown;
		try {
			output = await callCaptureCardLlm(request, config, {
				...(options.now ? { now: options.now } : {}),
				...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {})
			});
		} catch (caught) {
			lastErrorCode = errorCodeFor(caught);
			continue;
		}
		const validation = await cards.validateGenerated({ senseId, output });
		if (!validation.ok) {
			lastErrorCode = validation.reasons[0] ?? 'invalid_output';
			continue;
		}
		const saved = await cards.saveGenerated({ senseId, output });
		if (saved.ok) return { status: 'generated', attempts, errorCode: null };
		lastErrorCode = saved.reasons[0] ?? 'save_failed';
	}
	return { status: 'failed', attempts, errorCode: lastErrorCode };
}

async function pendingWithConsent(): Promise<
	Array<{ senseId: string; learnerIds: string[]; consented: boolean }>
> {
	const pending = await getContent().captureCards.pending();
	const guard = getLlmTransferGuard();
	const out: Array<{ senseId: string; learnerIds: string[]; consented: boolean }> = [];
	for (const entry of pending) {
		let consented = false;
		for (const learnerId of entry.learnerIds) {
			try {
				if (await guard.hasConsent(learnerId)) {
					consented = true;
					break;
				}
			} catch {
				// fail-closed: sin lectura de consentimiento, no se genera
			}
		}
		out.push({ senseId: entry.senseId, learnerIds: entry.learnerIds, consented });
	}
	return out;
}

/**
 * `--capture-cards --once`: scan + generación directa (sin pg-boss). Solo
 * genera sentidos con al menos un learner con consentimiento; sin
 * consentimiento no hay llamadas (`skippedNoConsent`). Fallo tras 2 intentos
 * no guarda ficha (`failed`). Resumen sin PII.
 */
export async function runCaptureCardsOnce(options: {
	config?: AiConfig;
	now?: () => Date;
	fetchImpl?: typeof fetch;
} = {}): Promise<CaptureCardsOnceSummary> {
	const summary: CaptureCardsOnceSummary = {
		scanned: 0,
		generated: 0,
		failed: 0,
		skippedNoConsent: 0,
		skippedNotCapturable: 0,
		llmUnavailable: 0,
		attempts: 0
	};
	if (!captureCardLlmAvailable()) {
		const entries = await pendingWithConsent();
		summary.scanned = entries.length;
		summary.llmUnavailable = entries.filter((entry) => entry.consented).length;
		summary.skippedNoConsent = entries.filter((entry) => !entry.consented).length;
		return summary;
	}
	const entries = await pendingWithConsent();
	summary.scanned = entries.length;
	for (const entry of entries) {
		if (!entry.consented) {
			summary.skippedNoConsent += 1;
			continue;
		}
		const outcome = await generateCaptureCardForSense(entry.senseId, options);
		summary.attempts += outcome.attempts;
		if (outcome.status === 'generated') summary.generated += 1;
		else if (outcome.status === 'failed') summary.failed += 1;
		else if (outcome.errorCode === 'llm_unavailable') summary.llmUnavailable += 1;
		else summary.skippedNotCapturable += 1;
	}
	return summary;
}

/**
 * Encola jobs `capture-card` para acepciones runtime sin ficha con al menos un
 * learner con consentimiento. Idempotente por id estable (no reencola si el
 * job ya existe en cualquier estado). Solo encola; no llama al LLM.
 */
export async function enqueuePendingCaptureCards(
	boss: {
		getJobById(name: string, id: string): Promise<unknown>;
		send(name: string, data: { senseId: string }, options: Record<string, unknown>): Promise<string | null>;
	}
): Promise<EnqueueSummary> {
	const summary: EnqueueSummary = {
		scanned: 0,
		enqueued: 0,
		skippedExisting: 0,
		skippedNoConsent: 0
	};
	const entries = await pendingWithConsent();
	summary.scanned = entries.length;
	for (const entry of entries) {
		if (!entry.consented) {
			summary.skippedNoConsent += 1;
			continue;
		}
		const id = captureCardJobId(entry.senseId);
		const existing = await boss.getJobById(CAPTURE_CARD_QUEUE, id);
		if (existing) {
			summary.skippedExisting += 1;
			continue;
		}
		await boss.send(
			CAPTURE_CARD_QUEUE,
			{ senseId: entry.senseId },
			{ id, retryLimit: 0, expireInSeconds: 180 }
		);
		summary.enqueued += 1;
	}
	return summary;
}

/**
 * Procesa un job `capture-card`: revalida consentimiento (si el learner lo
 * revocó, no llama al LLM), omite si ya hay ficha o si la ficha está
 * `reported`, y genera con máx. 2 intentos. No propaga errores al job: el
 * resultado queda en el resumen del worker; un fallo no se reintenta solo.
 */
export async function processCaptureCardJob(
	senseId: string,
	options: { config?: AiConfig; now?: () => Date; fetchImpl?: typeof fetch } = {}
): Promise<CaptureCardGenerationOutcome> {
	const cards = getContent().captureCards;
	if (!cards) return { status: 'skipped', attempts: 0, errorCode: 'not_capturable' };
	const existing = await cards.get(senseId);
	if (existing) return { status: 'skipped', attempts: 0, errorCode: null };
	const entries = await pendingWithConsent();
	const entry = entries.find((candidate) => candidate.senseId === senseId);
	if (!entry || !entry.consented) {
		return { status: 'skipped', attempts: 0, errorCode: 'no_consent' };
	}
	return generateCaptureCardForSense(senseId, options);
}
