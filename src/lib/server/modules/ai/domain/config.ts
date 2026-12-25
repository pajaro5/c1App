/**
 * H-410 · Configuración del gateway de IA (llm.md §1/§4/§6, ADR-039).
 *
 * Dominio puro: solo lee variables de entorno; no abre BD ni red.
 * - `AI_MODE=fake` (defecto local/CI): proveedor fake determinista, sin red.
 * - `AI_MODE=real`: exige `LLM_PROVIDER`, `DEEPSEEK_API_KEY`,
 *   `DEEPSEEK_BASE_URL` y `LLM_MODEL`; si falta alguna, la app **no arranca**
 *   (`assertAiConfig` en hooks) y el CLI sale con código 2 sin tocar la BD.
 * - `LLM_PROVIDER=deepseek` usa la API OpenAI-compatible (`/chat/completions`).
 * - `LLM_PROVIDER=fake` (solo con AI_MODE=fake) es el fake determinista.
 * - `LLM_FAKE_PROFILE=pass|fail`: perfiles del fake para tests/calibración
 *   (pass = bandas esperadas; fail = bandas −2, para probar la puerta).
 * - Timeouts: 60 s rúbricas / 15 s cortas (llm.md §4); override solo para
 *   tests con `LLM_TIMEOUT_RUBRIC_MS` / `LLM_TIMEOUT_SHORT_MS`.
 * - Presupuesto: `AI_LLM_BUDGET_USD_PER_LEARNER` (por defecto 1 USD/mes);
 *   nunca bloquea una evaluación, solo avisa/degrada el mensaje semanal.
 */
export type AiMode = 'fake' | 'real';
export type LlmProvider = 'fake' | 'deepseek';
export type FakeProfile = 'pass' | 'fail';

export const DEFAULT_BUDGET_USD_PER_LEARNER = 1;
export const DEFAULT_RUBRIC_TIMEOUT_MS = 60_000;
export const DEFAULT_SHORT_TIMEOUT_MS = 15_000;
export const DEFAULT_RETRY_BASE_MS = 250;

export interface AiConfig {
	mode: AiMode;
	provider: LlmProvider;
	/** `fake` en modo fake; `LLM_MODEL` en modo real. */
	model: string;
	apiKey: string | null;
	baseUrl: string | null;
	budgetUsd: number;
	rubricTimeoutMs: number;
	shortTimeoutMs: number;
	retryBaseMs: number;
	fakeProfile: FakeProfile;
}

export class AiConfigError extends Error {
	readonly code = 'ai_config_invalid' as const;
	readonly missing: string[];
	constructor(missing: string[], message?: string) {
		super(
			message ??
				`Configuración de IA incompleta: faltan ${missing.join(', ')}. ` +
					'Con AI_MODE=real la app no arranca (llm.md §6).'
		);
		this.name = 'AiConfigError';
		this.missing = missing;
	}
}

function read(env: Record<string, string | undefined>, key: string): string {
	const value = env[key];
	return typeof value === 'string' ? value.trim() : '';
}

function parseNumber(
	raw: string,
	fallback: number,
	min: number,
	name: string
): number {
	if (raw === '') return fallback;
	const value = Number(raw);
	if (!Number.isFinite(value) || value < min) {
		throw new AiConfigError([name], `${name} no es un número válido.`);
	}
	return value;
}

/** Normaliza la base OpenAI-compatible: sin barra final. */
export function normalizeBaseUrl(raw: string): string {
	return raw.trim().replace(/\/+$/, '');
}

export function loadAiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
	const rawMode = read(env, 'AI_MODE') || 'fake';
	if (rawMode !== 'fake' && rawMode !== 'real') {
		throw new AiConfigError(['AI_MODE'], 'AI_MODE debe ser fake o real.');
	}
	const mode: AiMode = rawMode;

	const budgetRaw = read(env, 'AI_LLM_BUDGET_USD_PER_LEARNER');
	const budgetUsd = parseNumber(
		budgetRaw,
		DEFAULT_BUDGET_USD_PER_LEARNER,
		0,
		'AI_LLM_BUDGET_USD_PER_LEARNER'
	);
	const rubricTimeoutMs = parseNumber(
		read(env, 'LLM_TIMEOUT_RUBRIC_MS'),
		DEFAULT_RUBRIC_TIMEOUT_MS,
		1,
		'LLM_TIMEOUT_RUBRIC_MS'
	);
	const shortTimeoutMs = parseNumber(
		read(env, 'LLM_TIMEOUT_SHORT_MS'),
		DEFAULT_SHORT_TIMEOUT_MS,
		1,
		'LLM_TIMEOUT_SHORT_MS'
	);
	const retryBaseMs = parseNumber(
		read(env, 'LLM_RETRY_BASE_MS'),
		DEFAULT_RETRY_BASE_MS,
		0,
		'LLM_RETRY_BASE_MS'
	);
	const rawProfile = read(env, 'LLM_FAKE_PROFILE') || 'pass';
	if (rawProfile !== 'pass' && rawProfile !== 'fail') {
		throw new AiConfigError(['LLM_FAKE_PROFILE'], 'LLM_FAKE_PROFILE debe ser pass o fail.');
	}
	const fakeProfile: FakeProfile = rawProfile;

	if (mode === 'fake') {
		return {
			mode,
			provider: 'fake',
			model: 'fake',
			apiKey: null,
			baseUrl: null,
			budgetUsd,
			rubricTimeoutMs,
			shortTimeoutMs,
			retryBaseMs,
			fakeProfile
		};
	}

	// AI_MODE=real: fail-fast si falta cualquier variable del proveedor.
	const rawProvider = read(env, 'LLM_PROVIDER');
	const apiKey = read(env, 'DEEPSEEK_API_KEY');
	const rawBase = read(env, 'DEEPSEEK_BASE_URL');
	const model = read(env, 'LLM_MODEL');
	const missing: string[] = [];
	if (!rawProvider) missing.push('LLM_PROVIDER');
	if (!apiKey) missing.push('DEEPSEEK_API_KEY');
	if (!rawBase) missing.push('DEEPSEEK_BASE_URL');
	if (!model) missing.push('LLM_MODEL');
	if (missing.length > 0) throw new AiConfigError(missing);
	if (rawProvider !== 'deepseek' && rawProvider !== 'fake') {
		throw new AiConfigError(['LLM_PROVIDER'], 'LLM_PROVIDER debe ser deepseek o fake.');
	}
	const provider: LlmProvider = rawProvider;
	return {
		mode,
		provider,
		model,
		apiKey,
		baseUrl: normalizeBaseUrl(rawBase),
		budgetUsd,
		rubricTimeoutMs,
		shortTimeoutMs,
		retryBaseMs,
		fakeProfile
	};
}

/** Resumen seguro para logs/estado: nunca incluye la clave. */
export function describeAiConfig(config: AiConfig): string {
	return config.mode === 'fake'
		? 'AI_MODE=fake (proveedor fake determinista)'
		: `AI_MODE=real proveedor=${config.provider} modelo=${config.model} base=${config.baseUrl}`;
}
