/**
 * H-412 · gateway de voz (voz.md §3/§6/§7/§8; ADR-034).
 *
 * - Adaptadores: Azure principal (TTS/ASR/assess; prosodia solo en-US),
 *   Google fallback (TTS/transcribe; assess → AssessmentUnavailable), fake
 *   determinista; ElevenLabs solo scripts de contenido (no runtime).
 * - Gateway: presupuesto mensual de voz (`AI_VOICE_BUDGET_USD_PER_LEARNER`),
 *   ledger `ai.usage_ledger` (capability/units/unit/price_version/cached/
 *   outcome), 2 reintentos (0,5 s y 2 s) solo en transitorios, timeout 10 s
 *   (60 s assess), fallback solo TTS/transcribe, cortacircuitos 5/5 min→10 min,
 *   assess SIN fallback → `speech_assessments.status='pending'` + job.
 * - Tope: al 100 % se pausan shadowing (sin evaluación) y TTS dinámico;
 *   Speaking evaluado (scripted=false) siempre se evalúa.
 * - Consentimiento `voice_recording` fail-closed para assess/guardar audio;
 *   `llm_transfer` no aplica; el audio nunca va al LLM ni a logs.
 */
import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { PgBoss } from 'pg-boss';
import { pool } from './db/client';
import type {
	AssessInput,
	AssessResult,
	SpeechContext,
	SpeechLocale,
	SpeechProvider,
	SpeechScores,
	SpeechWord,
	SynthesizeInput,
	SynthesizeResult,
	TranscribeInput,
	TranscribeResult
} from './ports/speech';
import { AssessmentUnavailableError, SpeechProviderError } from './ports/speech';

export const SPEECH_ASSESS_QUEUE = 'speech.assess';
export const SPEECH_ASSESS_DLQ = 'speech.assess.dlq';
export const SPEECH_PRICE_VERSION = 'speech-pricing-2026-12-22';
export const PROSODY_EN_GB_COPY = "Prosody isn't scored for British English.";
export const VOICE_BUDGET_EXCEEDED_COPY = "Audio isn't available right now.";
export const SPEECH_MAX_AUDIO_BYTES = 10 * 1024 * 1024;
export const SPEECH_MAX_ASSESS_ATTEMPTS = 5;
export const SPEECH_AUDIO_RETENTION_DAYS = 90;
/**
 * Voces por defecto (voz.md/C-02): Emma (en-US) y Hollie (en-GB); Brian y
 * Oliver quedan como alternativas de contenido. Se documenta la elección en
 * README/runbook H-412; `CONTENT_AUDIO_VOICE`/`voice` pueden sobrescribirla.
 */
export const DEFAULT_SPEECH_VOICE: Record<SpeechLocale, string> = {
	'en-US': 'en-US-EmmaNeural',
	'en-GB': 'en-GB-HollieNeural'
};

export interface SpeechConfig {
	mode: 'fake' | 'real';
	primary: 'fake' | 'azure' | 'google';
	fallback: 'google' | null;
	azureKey: string;
	azureRegion: string;
	azureTtsEndpoint: string;
	azureSttEndpoint: string;
	googleTtsEndpoint: string;
	googleSttEndpoint: string;
	googleKey: string;
	budgetUsd: number;
	retryBaseMs: number;
	timeoutMs: number;
	assessTimeoutMs: number;
	circuitFails: number;
	circuitWindowMs: number;
	circuitOpenMs: number;
	maxAssessAttempts: number;
	retentionDays: number;
}

export class SpeechConfigError extends Error {
	readonly missing: string[];
	constructor(missing: string[]) {
		super(`Configuración de voz incompleta: faltan ${missing.join(', ')}.`);
		this.name = 'SpeechConfigError';
		this.missing = missing;
	}
}

function num(env: NodeJS.ProcessEnv, key: string, fallback: number, min = 0): number {
	const raw = env[key]?.trim();
	if (!raw) return fallback;
	const value = Number(raw);
	return Number.isFinite(value) && value >= min ? value : fallback;
}

export function loadSpeechConfig(env: NodeJS.ProcessEnv = process.env): SpeechConfig {
	const mode = (env.AI_MODE ?? 'fake').trim().toLowerCase() === 'real' ? 'real' : 'fake';
	const primaryRaw = (env.SPEECH_PRIMARY ?? '').trim().toLowerCase();
	const primary =
		primaryRaw === 'azure'
			? 'azure'
			: primaryRaw === 'google'
				? 'google'
				: primaryRaw === 'fake'
					? 'fake'
					: mode === 'real'
						? 'azure'
						: 'fake';
	const fallbackRaw = (env.SPEECH_FALLBACK ?? '').trim().toLowerCase();
	const fallback = fallbackRaw === 'google' ? 'google' : null;
	const azureKey = env.AZURE_SPEECH_KEY?.trim() ?? '';
	const azureRegion = env.AZURE_SPEECH_REGION?.trim() ?? '';
	const modeVal = mode;
	return {
		mode: modeVal,
		primary,
		fallback,
		azureKey,
		azureRegion,
		azureTtsEndpoint:
			env.AZURE_SPEECH_TTS_ENDPOINT?.trim() ||
			env.AZURE_SPEECH_ENDPOINT?.trim() ||
			`https://${azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`,
		azureSttEndpoint:
			env.AZURE_SPEECH_STT_ENDPOINT?.trim() ||
			`https://${azureRegion}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1`,
		googleTtsEndpoint:
			env.GOOGLE_TTS_ENDPOINT?.trim() || 'https://texttospeech.googleapis.com/v1/text:synthesize',
		googleSttEndpoint: env.GOOGLE_STT_ENDPOINT?.trim() || 'https://speech.googleapis.com/v1/speech:recognize',
		googleKey: env.GOOGLE_SPEECH_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim() || '',
		budgetUsd: num(env, 'AI_VOICE_BUDGET_USD_PER_LEARNER', 3),
		retryBaseMs: num(env, 'SPEECH_RETRY_BASE_MS', 500),
		timeoutMs: num(env, 'SPEECH_TIMEOUT_MS', 10_000, 1),
		assessTimeoutMs: num(env, 'SPEECH_ASSESS_TIMEOUT_MS', 60_000, 1),
		circuitFails: num(env, 'SPEECH_CIRCUIT_FAILS', 5, 1),
		circuitWindowMs: num(env, 'SPEECH_CIRCUIT_WINDOW_MS', 5 * 60_000, 1),
		circuitOpenMs: num(env, 'SPEECH_CIRCUIT_OPEN_MS', 10 * 60_000, 1),
		maxAssessAttempts: num(env, 'SPEECH_ASSESS_MAX_ATTEMPTS', SPEECH_MAX_ASSESS_ATTEMPTS, 1),
		retentionDays: num(env, 'SPEECH_AUDIO_RETENTION_DAYS', SPEECH_AUDIO_RETENTION_DAYS, 1)
	};
}

/** `AI_MODE=real` exige claves de la voz primaria al arrancar (voz.md §8). */
export function assertSpeechConfig(env: NodeJS.ProcessEnv = process.env): void {
	const config = loadSpeechConfig(env);
	if (config.mode !== 'real' || config.primary !== 'azure') return;
	const missing: string[] = [];
	if (!config.azureKey) missing.push('AZURE_SPEECH_KEY');
	if (!config.azureRegion) missing.push('AZURE_SPEECH_REGION');
	if (missing.length > 0) throw new SpeechConfigError(missing);
}

function monthRange(now: Date): { start: Date; end: Date } {
	const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
	const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
	return { start, end };
}

type BudgetState = {
	limitUsd: number;
	spentUsd: number;
	remainingUsd: number;
	percent: number;
	state: 'ok' | 'warning' | 'exhausted';
	warning80: boolean;
	exceeded: boolean;
};

function budgetState(spentUsd: number, limitUsd: number): BudgetState {
	const safeSpent = Math.max(0, spentUsd);
	// Comparación exacta en micro-USD: 3 * 0.8 = 2.4000000000000004 en float;
	// 2.4/3 debe ser warning (80 %) y 3.0/3 exhausted (100 %).
	const spentMicro = Math.round(safeSpent * 1e6);
	const limitMicro = Math.round(limitUsd * 1e6);
	const warning80 = limitUsd > 0 && spentMicro * 5 >= limitMicro * 4;
	const exceeded = limitUsd > 0 && spentMicro >= limitMicro;
	const percent = limitUsd > 0 ? Math.min(100, Math.round((safeSpent / limitUsd) * 1000) / 10) : 0;
	return {
		limitUsd,
		spentUsd: Math.round(safeSpent * 1e6) / 1e6,
		remainingUsd: Math.max(0, Math.round((limitUsd - safeSpent) * 1e6) / 1e6),
		percent,
		state: exceeded ? 'exhausted' : warning80 ? 'warning' : 'ok',
		warning80,
		exceeded
	};
}

export async function getVoiceBudgetState(
	learnerId: string,
	now: Date = new Date()
): Promise<BudgetState> {
	const config = loadSpeechConfig();
	const { start, end } = monthRange(now);
	const result = await pool.query<{ total: string }>(
		`select coalesce(sum(cost_usd), 0) as total from ai.usage_ledger
		  where learner_id = $1 and capability in ('tts','stt','assess') and at >= $2 and at < $3`,
		[learnerId, start, end]
	);
	return budgetState(Number(result.rows[0]?.total ?? 0) || 0, config.budgetUsd);
}

export async function hasVoiceRecordingConsent(learnerId: string): Promise<boolean> {
	try {
		const rows = await pool.query(
			`select 1 from identity.consents
			  where user_id = $1 and kind = 'voice_recording' and revoked_at is null limit 1`,
			[learnerId]
		);
		return rows.rows.length > 0;
	} catch {
		return false;
	}
}

export async function getSpeechLocale(learnerId: string): Promise<SpeechLocale> {
	const rows = await pool.query<{ speech_locale: string }>(
		'select speech_locale from learner.profiles where learner_id = $1 limit 1',
		[learnerId]
	);
	return rows.rows[0]?.speech_locale === 'en-GB' ? 'en-GB' : 'en-US';
}

export interface SpeechCapabilities {
	speechLocale: SpeechLocale;
	voiceConsent: boolean;
	budget: BudgetState;
	warnings: { at80: boolean; exhausted: boolean };
	capabilities: {
		ttsDynamic: { available: boolean };
		shadowing: { available: true; evaluated: boolean; mode: 'assessed' | 'practice_only' };
		speaking: { available: true; evaluated: true };
	};
}

export async function getSpeechCapabilities(
	learnerId: string,
	now: Date = new Date()
): Promise<SpeechCapabilities> {
	const [speechLocale, voiceConsent, budget] = await Promise.all([
		getSpeechLocale(learnerId),
		hasVoiceRecordingConsent(learnerId),
		getVoiceBudgetState(learnerId, now)
	]);
	return {
		speechLocale,
		voiceConsent,
		budget,
		warnings: { at80: budget.warning80, exhausted: budget.exceeded },
		capabilities: {
			ttsDynamic: { available: !budget.exceeded },
			shadowing: {
				available: true,
				evaluated: !budget.exceeded,
				mode: budget.exceeded ? 'practice_only' : 'assessed'
			},
			speaking: { available: true, evaluated: true }
		}
	};
}

export async function getVoiceBudgetOverview(now: Date = new Date()): Promise<{
	month: string;
	budgetUsd: number;
	learnersWithUsage: number;
	learnersAt80: number;
	learnersExceeded: number;
	limitUsd: number;
	spentUsd: number;
	percent: number;
	state: 'ok' | 'warning' | 'exhausted';
	byProvider: Record<string, number>;
	byType: Record<string, number>;
}> {
	const config = loadSpeechConfig();
	const { start, end } = monthRange(now);
	const grouped = await pool.query<{ provider: string; capability: string; total: string }>(
		`select provider, capability, coalesce(sum(cost_usd), 0) as total from ai.usage_ledger
		  where capability in ('tts','stt','assess') and at >= $1 and at < $2
		  group by provider, capability`,
		[start, end]
	);
	const byProvider: Record<string, number> = {};
	const byType: Record<string, number> = {};
	let totalSpent = 0;
	for (const item of grouped.rows) {
		const usd = Number(item.total) || 0;
		totalSpent += usd;
		byProvider[item.provider] = Math.round(((byProvider[item.provider] ?? 0) + usd) * 1e6) / 1e6;
		byType[item.capability] = Math.round(((byType[item.capability] ?? 0) + usd) * 1e6) / 1e6;
	}
	const global = budgetState(totalSpent, config.budgetUsd);
	const rows = await pool.query<{ learner_id: string; total: string }>(
		`select learner_id, coalesce(sum(cost_usd), 0) as total from ai.usage_ledger
		  where learner_id is not null and capability in ('tts','stt','assess') and at >= $1 and at < $2
		  group by learner_id`,
		[start, end]
	);
	let at80 = 0;
	let exceeded = 0;
	for (const row of rows.rows) {
		const state = budgetState(Number(row.total) || 0, config.budgetUsd);
		if (state.warning80) at80 += 1;
		if (state.exceeded) exceeded += 1;
	}
	return {
		month: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`,
		budgetUsd: config.budgetUsd,
		learnersWithUsage: rows.rows.length,
		learnersAt80: at80,
		learnersExceeded: exceeded,
		limitUsd: config.budgetUsd,
		spentUsd: Math.round(totalSpent * 1e6) / 1e6,
		percent: global.percent,
		state: global.state,
		byProvider,
		byType
	};
}

// ---------------------------------------------------------------------------
// Ledger / coste / reintentos / cortacircuitos
// ---------------------------------------------------------------------------

const PRICES = {
	'azure-tts': { unit: 'chars' as const, perUnit: 15 / 1_000_000 },
	'azure-stt': { unit: 'seconds' as const, perUnit: 1.32 / 3600 },
	'azure-assess': { unit: 'seconds' as const, perUnit: 1.32 / 3600 },
	'google-tts': { unit: 'chars' as const, perUnit: 16 / 1_000_000 },
	'google-stt': { unit: 'seconds' as const, perUnit: 0.016 / 60 }
};

function costFor(capability: 'tts' | 'stt' | 'assess', provider: SpeechProvider, units: number): number {
	if (provider === 'fake') return 0;
	const key =
		provider === 'azure'
			? capability === 'tts'
				? 'azure-tts'
				: capability === 'assess'
					? 'azure-assess'
					: 'azure-stt'
			: capability === 'tts'
				? 'google-tts'
				: 'google-stt';
	const price = PRICES[key];
	return Math.round(units * price.perUnit * 1e6) / 1e6;
}

interface LedgerInput {
	learnerId: string | null;
	capability: 'tts' | 'stt' | 'assess';
	provider: SpeechProvider;
	model: string;
	units: number;
	unit: 'chars' | 'seconds';
	costUsd: number;
	cached: boolean;
	outcome: 'ok' | 'fallback' | 'error';
	latencyMs: number;
	attempts: number;
	errorCode: string | null;
	at: Date;
}

async function writeLedger(entry: LedgerInput): Promise<void> {
	try {
		await pool.query(
			`insert into ai.usage_ledger
			 (id, learner_id, purpose, provider, model, capability, units, unit, cost_usd, price_version,
			  cached, outcome, latency_ms, attempts, status, error_code, at)
			 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
			[
				randomUUID(),
				entry.learnerId,
				`voice_${entry.capability}`,
				entry.provider,
				entry.model,
				entry.capability,
				entry.units.toFixed(3),
				entry.unit,
				entry.costUsd.toFixed(6),
				SPEECH_PRICE_VERSION,
				entry.cached,
				entry.outcome,
				Math.max(0, Math.round(entry.latencyMs)),
				entry.attempts,
				entry.outcome === 'error' ? 'error' : 'ok',
				entry.errorCode,
				entry.at
			]
		);
	} catch {
		// El ledger nunca tumba una petición de voz.
	}
}

const circuit = { failures: [] as number[], openUntil: 0, warned: false };

export function resetSpeechGateway(): void {
	circuit.failures = [];
	circuit.openUntil = 0;
	circuit.warned = false;
}

function circuitOpen(now: number): boolean {
	return circuit.openUntil > now;
}

function recordCircuitFailure(config: SpeechConfig, now: number): void {
	circuit.failures = circuit.failures.filter((at) => now - at <= config.circuitWindowMs);
	circuit.failures.push(now);
	if (circuit.failures.length >= config.circuitFails) {
		circuit.openUntil = now + config.circuitOpenMs;
		if (!circuit.warned) {
			circuit.warned = true;
			// Aviso al admin sin datos personales ni claves.
			process.stderr.write('[speech] circuit open: Azure failures; using Google fallback 10 min\n');
		}
	}
}

function recordCircuitSuccess(): void {
	circuit.failures = [];
	circuit.warned = false;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetry<T>(
	config: SpeechConfig,
	fn: () => Promise<T>,
	onAttempt?: (attempt: number) => void
): Promise<{ value: T; attempts: number }> {
	let attempts = 0;
	let lastError: unknown;
	for (let index = 0; index <= 2; index += 1) {
		attempts += 1;
		onAttempt?.(attempts);
		try {
			return { value: await fn(), attempts };
		} catch (error) {
			lastError = error;
			if (!(error instanceof SpeechProviderError) || !error.transient || index === 2) break;
			await delay(config.retryBaseMs * (index === 0 ? 1 : 4));
		}
	}
	throw lastError;
}

async function fetchWithTimeout(
	url: string,
	init: RequestInit,
	timeoutMs: number
): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, { ...init, signal: controller.signal });
	} catch (error) {
		const aborted = error instanceof Error && error.name === 'AbortError';
		throw new SpeechProviderError(aborted ? 'timeout' : 'network_error', {
			transient: true
		});
	} finally {
		clearTimeout(timer);
	}
}

function errorForStatus(status: number, code?: string): SpeechProviderError {
	return new SpeechProviderError(code ?? (status === 429 ? 'rate_limited' : `http_${status}`), {
		status,
		transient: status === 429 || status >= 500
	});
}

function toBase64(buffer: Buffer): string {
	return buffer.toString('base64');
}

// ---------------------------------------------------------------------------
// Adaptadores
// ---------------------------------------------------------------------------

function fakeSynthesize(input: SynthesizeInput): SynthesizeResult {
	const hash = createHash('sha256')
		.update(`fake-tts\n${input.voice}\n${input.locale}\n${input.text}`)
		.digest();
	return {
		audio: Buffer.concat([Buffer.from('ID3'), hash]),
		mime: 'audio/mpeg',
		chars: input.text.length,
		provider: 'fake',
		modelOrVoice: input.voice,
		apiVersion: 'fake-tts-v1',
		locale: input.locale
	};
}

function fakeTranscribe(input: TranscribeInput): TranscribeResult {
	const hash = createHash('sha256').update(input.audio).digest('hex').slice(0, 8);
	const text = `Fake transcript ${hash}.`;
	const words: SpeechWord[] = [
		{ w: 'Fake', startMs: 0, endMs: 300, confidence: 0.9 },
		{ w: 'transcript', startMs: 300, endMs: 700, confidence: 0.9 }
	];
	return {
		text,
		words,
		seconds: 1,
		provider: 'fake',
		modelOrVoice: 'fake-asr',
		apiVersion: 'fake-stt-v1',
		locale: input.locale
	};
}

function fakeAssess(input: AssessInput): AssessResult {
	const base = fakeTranscribe(input);
	return {
		...base,
		modelOrVoice: 'fake-assess',
		apiVersion: 'fake-assess-v1',
		scores: {
			accuracy: 78,
			fluency: 76,
			completeness: 90,
			pronScore: 82,
			prosody: input.locale === 'en-GB' ? null : 72
		}
	};
}

function ssml(text: string, voice: string, locale: string): string {
	const escape = (value: string) =>
		value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
	return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${locale}"><voice name="${escape(voice)}">${escape(text)}</voice></speak>`;
}

async function azureTts(config: SpeechConfig, input: SynthesizeInput): Promise<SynthesizeResult> {
	if (!config.azureKey) throw new SpeechProviderError('missing_azure_key', { transient: false });
	const response = await fetchWithTimeout(
		config.azureTtsEndpoint,
		{
			method: 'POST',
			headers: {
				'Ocp-Apim-Subscription-Key': config.azureKey,
				'Content-Type': 'application/ssml+xml',
				'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3'
			},
			body: ssml(input.text, input.voice, input.locale)
		},
		config.timeoutMs
	);
	if (!response.ok) throw errorForStatus(response.status);
	const audio = Buffer.from(await response.arrayBuffer());
	return {
		audio,
		mime: 'audio/mpeg',
		chars: input.text.length,
		provider: 'azure',
		modelOrVoice: input.voice,
		apiVersion: 'azure-tts-rest-v1',
		locale: input.locale
	};
}

async function googleTts(config: SpeechConfig, input: SynthesizeInput): Promise<SynthesizeResult> {
	const url = config.googleKey
		? `${config.googleTtsEndpoint}${config.googleTtsEndpoint.includes('?') ? '&' : '?'}key=${encodeURIComponent(config.googleKey)}`
		: config.googleTtsEndpoint;
	const response = await fetchWithTimeout(
		url,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				input: { text: input.text },
				voice: { languageCode: input.locale, name: input.voice },
				audioConfig: { audioEncoding: 'MP3' }
			})
		},
		config.timeoutMs
	);
	if (!response.ok) throw errorForStatus(response.status);
	const body = (await response.json()) as { audioContent?: string };
	if (!body.audioContent) throw new SpeechProviderError('google_empty_audio', { transient: false });
	return {
		audio: Buffer.from(body.audioContent, 'base64'),
		mime: 'audio/mpeg',
		chars: input.text.length,
		provider: 'google',
		modelOrVoice: input.voice,
		apiVersion: 'google-tts-v1',
		locale: input.locale
	};
}

interface AzureWord {
	Word?: string;
	Offset?: number;
	Duration?: number;
	Confidence?: number;
}

function azureWords(raw: AzureWord[] | undefined): SpeechWord[] {
	return (raw ?? [])
		.filter((word) => typeof word.Word === 'string')
		.map((word) => ({
			w: String(word.Word),
			startMs: Math.round((word.Offset ?? 0) / 10_000),
			endMs: Math.round(((word.Offset ?? 0) + (word.Duration ?? 0)) / 10_000),
			confidence: typeof word.Confidence === 'number' ? word.Confidence : undefined
		}));
}

interface AzureSttResponse {
	RecognitionStatus?: string;
	DisplayText?: string;
	NBest?: Array<{
		Display?: string;
		Confidence?: number;
		Words?: AzureWord[];
		PronunciationAssessment?: Record<string, number>;
	}>;
}

async function azureTranscribe(config: SpeechConfig, input: TranscribeInput): Promise<TranscribeResult> {
	if (!config.azureKey) throw new SpeechProviderError('missing_azure_key', { transient: false });
	const sep = config.azureSttEndpoint.includes('?') ? '&' : '?';
	const url = `${config.azureSttEndpoint}${sep}language=${input.locale}&format=detailed`;
	const response = await fetchWithTimeout(
		url,
		{
			method: 'POST',
			headers: {
				'Ocp-Apim-Subscription-Key': config.azureKey,
				'Content-Type': input.mimeType || 'audio/wav',
				Accept: 'application/json'
			},
			body: new Uint8Array(input.audio)
		},
		config.timeoutMs
	);
	if (!response.ok) throw errorForStatus(response.status);
	const body = (await response.json()) as AzureSttResponse;
	const best = body.NBest?.[0];
	if (!best && body.RecognitionStatus && body.RecognitionStatus !== 'Success') {
		throw new SpeechProviderError('azure_no_match', { transient: false });
	}
	const words = azureWords(best?.Words);
	const text = best?.Display ?? body.DisplayText ?? words.map((word) => word.w).join(' ');
	return {
		text,
		words,
		seconds: Math.max(1, (words.at(-1)?.endMs ?? 1000) / 1000),
		provider: 'azure',
		modelOrVoice: 'azure-stt',
		apiVersion: 'azure-stt-rest-v1',
		locale: input.locale
	};
}

async function azureAssess(config: SpeechConfig, input: AssessInput): Promise<AssessResult> {
	if (!config.azureKey) throw new SpeechProviderError('missing_azure_key', { transient: false });
	const assessment = {
		GradingSystem: 'HundredMark',
		Granularity: 'Word',
		EnableMiscue: true,
		EnableProsodyAssessment: input.locale === 'en-US',
		...(input.referenceText ? { ReferenceText: input.referenceText } : {})
	};
	const sep = config.azureSttEndpoint.includes('?') ? '&' : '?';
	const url = `${config.azureSttEndpoint}${sep}language=${input.locale}&format=detailed`;
	const response = await fetchWithTimeout(
		url,
		{
			method: 'POST',
			headers: {
				'Ocp-Apim-Subscription-Key': config.azureKey,
				'Content-Type': input.mimeType || 'audio/wav',
				Accept: 'application/json',
				'Pronunciation-Assessment': Buffer.from(JSON.stringify(assessment), 'utf8').toString('base64')
			},
			body: new Uint8Array(input.audio)
		},
		config.assessTimeoutMs
	);
	if (!response.ok) throw errorForStatus(response.status);
	const body = (await response.json()) as AzureSttResponse;
	const best = body.NBest?.[0];
	const raw = best?.PronunciationAssessment;
	if (!raw) throw new AssessmentUnavailableError('Azure no devolvió PronunciationAssessment');
	const clamp = (value: unknown): number => {
		const n = Number(value);
		return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n * 100) / 100)) : 0;
	};
	const words = azureWords(best?.Words);
	const scores: SpeechScores = {
		accuracy: clamp(raw.AccuracyScore),
		fluency: clamp(raw.FluencyScore),
		completeness: clamp(raw.CompletenessScore),
		// H-403: PronScore (0–100) también en en-GB; solo ProsodyScore es en-US.
		pronScore: raw.PronScore == null ? null : clamp(raw.PronScore),
		// Prosodia solo en-US (voz.md §2); en-GB queda null aunque Azure la devuelva.
		prosody: input.locale === 'en-GB' ? null : raw.ProsodyScore == null ? null : clamp(raw.ProsodyScore)
	};
	const text = best?.Display ?? body.DisplayText ?? words.map((word) => word.w).join(' ');
	return {
		scores,
		text,
		words,
		seconds: Math.max(1, (words.at(-1)?.endMs ?? 1000) / 1000),
		provider: 'azure',
		modelOrVoice: 'azure-assess',
		apiVersion: 'azure-assess-rest-v1',
		locale: input.locale
	};
}

function parseGoogleTime(value: string): number {
	return Math.round(Number(value.replace(/s$/, '')) * 1000) || 0;
}

async function googleTranscribe(config: SpeechConfig, input: TranscribeInput): Promise<TranscribeResult> {
	const url = config.googleKey
		? `${config.googleSttEndpoint}${config.googleSttEndpoint.includes('?') ? '&' : '?'}key=${encodeURIComponent(config.googleKey)}`
		: config.googleSttEndpoint;
	const response = await fetchWithTimeout(
		url,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				config: {
					languageCode: input.locale,
					enableWordTimeOffsets: true,
					encoding: 'WEBM_OPUS'
				},
				audio: { content: toBase64(input.audio) }
			})
		},
		config.timeoutMs
	);
	if (!response.ok) throw errorForStatus(response.status);
	const body = (await response.json()) as {
		results?: Array<{
			alternatives?: Array<{
				transcript?: string;
				confidence?: number;
				words?: Array<{ word?: string; startTime?: string; endTime?: string }>;
			}>;
		}>;
	};
	const alt = body.results?.[0]?.alternatives?.[0];
	if (!alt) throw new SpeechProviderError('google_no_match', { transient: false });
	const words: SpeechWord[] = (alt.words ?? []).map((word) => ({
		w: word.word ?? '',
		startMs: parseGoogleTime(word.startTime ?? '0s'),
		endMs: parseGoogleTime(word.endTime ?? '0s'),
		confidence: alt.confidence
	}));
	return {
		text: alt.transcript ?? words.map((word) => word.w).join(' '),
		words,
		seconds: Math.max(1, (words.at(-1)?.endMs ?? 1000) / 1000),
		provider: 'google',
		modelOrVoice: 'google-stt',
		apiVersion: 'google-stt-v1',
		locale: input.locale
	};
}

function googleAssess(): never {
	// Google no evalúa pronunciación: nunca se inventa una banda (voz.md §1).
	throw new AssessmentUnavailableError();
}

async function callSynth(
	config: SpeechConfig,
	provider: SpeechProvider,
	input: SynthesizeInput
): Promise<SynthesizeResult> {
	if (provider === 'fake') return fakeSynthesize(input);
	if (provider === 'google') return googleTts(config, input);
	return azureTts(config, input);
}

async function callTranscribe(
	config: SpeechConfig,
	provider: SpeechProvider,
	input: TranscribeInput
): Promise<TranscribeResult> {
	if (provider === 'fake') return fakeTranscribe(input);
	if (provider === 'google') return googleTranscribe(config, input);
	return azureTranscribe(config, input);
}

async function callAssess(
	config: SpeechConfig,
	provider: SpeechProvider,
	input: AssessInput
): Promise<AssessResult> {
	if (provider === 'fake') return fakeAssess(input);
	if (provider === 'google') return googleAssess();
	return azureAssess(config, input);
}

function primaryProvider(config: SpeechConfig): SpeechProvider {
	return config.primary === 'fake' ? 'fake' : config.primary === 'google' ? 'google' : 'azure';
}

function ttsVoice(locale: SpeechLocale, voice?: string): string {
	return voice?.trim() || DEFAULT_SPEECH_VOICE[locale];
}

// ---------------------------------------------------------------------------
// TTS (con caché) y transcripción
// ---------------------------------------------------------------------------

export interface TtsApiResult {
	available: boolean;
	reason?: string;
	audioUrl?: string;
	cached?: boolean;
	voice?: string;
	locale?: SpeechLocale;
	provider?: SpeechProvider;
	chars?: number;
}

export async function synthesizeTts(input: {
	learnerId: string | null;
	text: string;
	format?: string;
	voice?: string;
}): Promise<TtsApiResult> {
	const config = loadSpeechConfig();
	const text = input.text.trim();
	if (text.length === 0 || text.length > 300) return { available: false, reason: 'invalid_text' };
	const locale = input.learnerId ? await getSpeechLocale(input.learnerId) : 'en-US';
	if (input.learnerId) {
		const budget = await getVoiceBudgetState(input.learnerId);
		if (budget.exceeded) return { available: false, reason: 'voice_budget' };
	}
	const voice = ttsVoice(locale, input.voice);
	const format = input.format === 'mp3' || input.format == null ? 'mp3' : 'mp3';
	const hash = createHash('sha256').update(`${text}\n${voice}\n${format}\n${locale}`).digest('hex');
	const at = new Date();
	const cachedRows = await pool.query<{ audio_data: string; mime: string; provider: string }>(
		'select audio_data, mime, provider from ai.tts_cache where hash = $1 limit 1',
		[hash]
	);
	if (cachedRows.rows[0]) {
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'tts',
			provider: cachedRows.rows[0].provider as SpeechProvider,
			model: voice,
			units: text.length,
			unit: 'chars',
			costUsd: 0,
			cached: true,
			outcome: 'ok',
			latencyMs: 0,
			attempts: 0,
			errorCode: null,
			at
		});
		return {
			available: true,
			audioUrl: `data:${cachedRows.rows[0].mime};base64,${cachedRows.rows[0].audio_data}`,
			cached: true,
			voice,
			locale,
			provider: cachedRows.rows[0].provider as SpeechProvider,
			chars: text.length
		};
	}
	const started = Date.now();
	const primary = primaryProvider(config);
	const useFallback = config.fallback === 'google' && primary === 'azure';
	const nowMs = Date.now();
	const primaryCall = (): Promise<SynthesizeResult> =>
		callSynth(config, primary, { text, voice, locale, format });
	const fallbackCall = (): Promise<SynthesizeResult> =>
		callSynth(config, 'google', { text, voice, locale, format });
	let attempts = 0;
	try {
		let result: SynthesizeResult;
		let outcome: 'ok' | 'fallback' = 'ok';
		if (useFallback && circuitOpen(nowMs)) {
			const tried = await withRetry(config, fallbackCall, (n) => (attempts = n));
			result = tried.value;
			outcome = 'fallback';
		} else {
			try {
				const tried = await withRetry(config, primaryCall, (n) => (attempts = n));
				result = tried.value;
				recordCircuitSuccess();
			} catch (primaryError) {
				recordCircuitFailure(config, Date.now());
				if (!useFallback) throw primaryError;
				const tried = await withRetry(config, fallbackCall, (n) => (attempts = n));
				result = tried.value;
				outcome = 'fallback';
			}
		}
		const units = result.chars;
		const costUsd = costFor('tts', result.provider, units);
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'tts',
			provider: result.provider,
			model: result.modelOrVoice,
			units,
			unit: 'chars',
			costUsd,
			cached: false,
			outcome,
			latencyMs: Date.now() - started,
			attempts,
			errorCode: null,
			at
		});
		await pool
			.query(
				`insert into ai.tts_cache (hash, audio_data, mime, voice, locale, format, provider, created_at)
				 values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (hash) do nothing`,
				[hash, toBase64(result.audio), result.mime, voice, locale, format, result.provider, at]
			)
			.catch(() => undefined);
		return {
			available: true,
			audioUrl: `data:${result.mime};base64,${toBase64(result.audio)}`,
			cached: false,
			voice: result.modelOrVoice,
			locale,
			provider: result.provider,
			chars: units
		};
	} catch (error) {
		const code = error instanceof SpeechProviderError ? error.code : 'tts_error';
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'tts',
			provider: primary,
			model: voice,
			units: text.length,
			unit: 'chars',
			costUsd: 0,
			cached: false,
			outcome: 'error',
			latencyMs: Date.now() - started,
			attempts,
			errorCode: code,
			at
		});
		return { available: false, reason: 'tts_unavailable' };
	}
}

export async function transcribeSpeech(input: {
	learnerId: string | null;
	audio: Buffer;
	mimeType: string;
	locale?: SpeechLocale;
	allowOverBudget?: boolean;
}): Promise<TranscribeResult> {
	const config = loadSpeechConfig();
	const locale = input.locale ?? (input.learnerId ? await getSpeechLocale(input.learnerId) : 'en-US');
	if (input.learnerId) {
		if (!(await hasVoiceRecordingConsent(input.learnerId))) {
			throw new SpeechProviderError('voice_consent_required', { transient: false });
		}
		if (!input.allowOverBudget) {
			const budget = await getVoiceBudgetState(input.learnerId);
			if (budget.exceeded) throw new SpeechProviderError('voice_budget', { transient: false });
		}
	}
	const primary = primaryProvider(config);
	const useFallback = config.fallback === 'google' && primary === 'azure';
	const at = new Date();
	const started = Date.now();
	const request: TranscribeInput = {
		audio: input.audio,
		mimeType: input.mimeType,
		locale
	};
	let attempts = 0;
	try {
		let result: TranscribeResult;
		let outcome: 'ok' | 'fallback' = 'ok';
		if (useFallback && circuitOpen(Date.now())) {
			result = (await withRetry(config, () => callTranscribe(config, 'google', request), (n) => (attempts = n))).value;
			outcome = 'fallback';
		} else {
			try {
				result = (await withRetry(config, () => callTranscribe(config, primary, request), (n) => (attempts = n))).value;
				recordCircuitSuccess();
			} catch (primaryError) {
				recordCircuitFailure(config, Date.now());
				if (!useFallback) throw primaryError;
				result = (await withRetry(config, () => callTranscribe(config, 'google', request), (n) => (attempts = n))).value;
				outcome = 'fallback';
			}
		}
		const units = Math.max(1, Math.round(result.seconds));
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'stt',
			provider: result.provider,
			model: result.modelOrVoice,
			units,
			unit: 'seconds',
			costUsd: costFor('stt', result.provider, units),
			cached: false,
			outcome,
			latencyMs: Date.now() - started,
			attempts,
			errorCode: null,
			at
		});
		return result;
	} catch (error) {
		const code = error instanceof SpeechProviderError ? error.code : 'stt_error';
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'stt',
			provider: primary,
			model: 'azure-stt',
			units: 1,
			unit: 'seconds',
			costUsd: 0,
			cached: false,
			outcome: 'error',
			latencyMs: Date.now() - started,
			attempts,
			errorCode: code,
			at
		});
		throw error;
	}
}

// ---------------------------------------------------------------------------
// Assess (SIN fallback; pending/retry) y persistencia
// ---------------------------------------------------------------------------

export type AssessGatewayResult =
	| { status: 'ok'; result: AssessResult; attempts: number; latencyMs: number }
	| { status: 'not_authorized' }
	| { status: 'budget_exhausted' }
	| { status: 'unavailable'; reason: 'assessment_unavailable' }
	| { status: 'error'; failureCode: string; transient: boolean; attempts: number };

export async function assessSpeech(input: {
	learnerId: string;
	audio: Buffer;
	mimeType: string;
	locale: SpeechLocale;
	referenceText?: string | null;
	scripted: boolean;
}): Promise<AssessGatewayResult> {
	const config = loadSpeechConfig();
	if (!(await hasVoiceRecordingConsent(input.learnerId))) return { status: 'not_authorized' };
	// Tope: shadowing (scripted) se ofrece sin evaluación; Speaking evaluado sigue.
	if (input.scripted) {
		const budget = await getVoiceBudgetState(input.learnerId);
		if (budget.exceeded) return { status: 'budget_exhausted' };
	}
	const primary = primaryProvider(config);
	const at = new Date();
	const started = Date.now();
	const request: AssessInput = {
		audio: input.audio,
		mimeType: input.mimeType,
		locale: input.locale,
		referenceText: input.referenceText ?? null
	};
	let attempts = 0;
	try {
		if (primary === 'google') {
			// Google no evalúa pronunciación; nunca se inventa.
			return { status: 'unavailable', reason: 'assessment_unavailable' };
		}
		const tried = await withRetry(
			config,
			() => callAssess(config, primary, request),
			(n) => (attempts = n)
		);
		const result = tried.value;
		recordCircuitSuccess();
		const units = Math.max(1, Math.round(result.seconds));
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'assess',
			provider: result.provider,
			model: result.modelOrVoice,
			units,
			unit: 'seconds',
			costUsd: costFor('assess', result.provider, units),
			cached: false,
			outcome: 'ok',
			latencyMs: Date.now() - started,
			attempts,
			errorCode: null,
			at
		});
		return { status: 'ok', result, attempts, latencyMs: Date.now() - started };
	} catch (error) {
		if (error instanceof AssessmentUnavailableError) {
			return { status: 'unavailable', reason: 'assessment_unavailable' };
		}
		const code = error instanceof SpeechProviderError ? error.code : 'assess_error';
		const transient = error instanceof SpeechProviderError ? error.transient : true;
		recordCircuitFailure(config, Date.now());
		await writeLedger({
			learnerId: input.learnerId,
			capability: 'assess',
			provider: primary,
			model: 'azure-assess',
			units: 1,
			unit: 'seconds',
			costUsd: 0,
			cached: false,
			outcome: 'error',
			latencyMs: Date.now() - started,
			attempts,
			errorCode: code,
			at
		});
		return { status: 'error', failureCode: code, transient, attempts };
	}
}

export class SpeechApiError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string) {
		super(code);
		this.name = 'SpeechApiError';
		this.status = status;
		this.code = code;
	}
}

export type { SpeechContext };

export interface SpeechAssessmentView {
	id: string;
	/** Alias contrato §11 (`assessmentId`); `id` se conserva. */
	assessmentId: string;
	attemptId: string;
	context: SpeechContext;
	scripted: boolean;
	/** Solo si scripted=true (shadowing); null en speaking_eval. */
	referenceText: string | null;
	locale: SpeechLocale;
	status: 'pending' | 'done' | 'unavailable';
	accuracy: number | null;
	fluency: number | null;
	completeness: number | null;
	/** H-403: PronScore (0–100) para S.PRON; null si el proveedor no lo dio. */
	pronScore: number | null;
	prosody: number | null;
	prosodyScored: boolean;
	prosodyNotice: string | null;
	transcript: string | null;
	words: SpeechWord[] | null;
	provider: string | null;
	providerVersion: string | null;
	failureCode: string | null;
	retryCount: number;
	/** true si el dueño puede reintentar/reprocesar (pending/unavailable con audio). */
	retryable: boolean;
	audioRetained: boolean;
	audioDeleteAfter: string | null;
	createdAt: string;
	updatedAt: string;
	completedAt: string | null;
}

type SpeechRow = {
	id: string;
	attempt_id: string;
	learner_id: string;
	locale: string;
	scripted: boolean;
	context: string;
	reference_text: string | null;
	status: string;
	accuracy: string | null;
	fluency: string | null;
	completeness: string | null;
	pron_score: string | null;
	prosody: string | null;
	transcript: string | null;
	words: unknown;
	audio_key: string | null;
	audio_data: string | null;
	audio_mime: string | null;
	audio_delete_after: Date | null;
	provider: string | null;
	provider_version: string | null;
	failure_code: string | null;
	retry_count: number;
	created_at: Date;
	updated_at: Date;
	completed_at: Date | null;
};

function toNumber(value: string | null): number | null {
	if (value == null) return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

function toView(row: SpeechRow): SpeechAssessmentView {
	const locale: SpeechLocale = row.locale === 'en-GB' ? 'en-GB' : 'en-US';
	return {
		id: row.id,
		assessmentId: row.id,
		attemptId: row.attempt_id,
		context: row.context === 'shadowing' ? 'shadowing' : 'speaking_eval',
		scripted: row.scripted,
		referenceText: row.scripted ? row.reference_text : null,
		locale,
		status: row.status === 'done' ? 'done' : row.status === 'unavailable' ? 'unavailable' : 'pending',
		accuracy: toNumber(row.accuracy),
		fluency: toNumber(row.fluency),
		completeness: toNumber(row.completeness),
		pronScore: toNumber(row.pron_score),
		prosody: locale === 'en-GB' ? null : toNumber(row.prosody),
		prosodyScored: locale === 'en-US',
		prosodyNotice: locale === 'en-GB' ? PROSODY_EN_GB_COPY : null,
		transcript: row.transcript,
		words: Array.isArray(row.words) ? (row.words as SpeechWord[]) : null,
		provider: row.provider,
		providerVersion: row.provider_version,
		failureCode: row.failure_code,
		retryCount: row.retry_count,
		retryable: row.status !== 'done' && Boolean(row.audio_data || row.audio_key),
		audioRetained: Boolean(row.audio_data || row.audio_key),
		audioDeleteAfter: row.audio_delete_after ? row.audio_delete_after.toISOString() : null,
		createdAt: row.created_at.toISOString(),
		updatedAt: row.updated_at.toISOString(),
		completedAt: row.completed_at ? row.completed_at.toISOString() : null
	};
}

const SPEECH_COLUMNS = `id, attempt_id, learner_id, locale, scripted, context, reference_text, status,
 accuracy, fluency, completeness, pron_score, prosody, transcript, words, audio_key, audio_data, audio_mime,
 audio_delete_after, provider, provider_version, failure_code, retry_count, created_at, updated_at, completed_at`;

async function enqueueSpeechAssessment(assessmentId: string): Promise<void> {
	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) return;
	const boss = new PgBoss({ connectionString: databaseUrl, schema: 'pgboss' });
	boss.on('error', () => undefined);
	try {
		await boss.start();
		await boss.createQueue(SPEECH_ASSESS_QUEUE, { retryLimit: 0, expireInSeconds: 120 });
		await boss.send(
			SPEECH_ASSESS_QUEUE,
			{ assessmentId },
			{ singletonKey: `speech-assess:${assessmentId}` }
		);
	} catch {
		/* el worker --speech-assess --once recoge pending igualmente */
	} finally {
		await boss.stop({ graceful: false, timeout: 1000 }).catch(() => undefined);
	}
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/v1/voice/assessments (multipart ya validado por la ruta). */
export async function createSpeechAssessment(input: {
	learnerId: string;
	audio: Buffer;
	mimeType: string;
	attemptId?: string | null;
	context: SpeechContext;
	referenceText?: string | null;
	locale?: SpeechLocale | null;
}): Promise<SpeechAssessmentView> {
	if (!(await hasVoiceRecordingConsent(input.learnerId))) {
		throw new SpeechApiError(403, 'voice_consent_required');
	}
	const scripted = input.context === 'shadowing';
	if (scripted) {
		const budget = await getVoiceBudgetState(input.learnerId);
		if (budget.exceeded) throw new SpeechApiError(409, 'voice_budget');
	}
	const learnerLocale = await getSpeechLocale(input.learnerId);
	const locale: SpeechLocale =
		input.locale === 'en-GB' || input.locale === 'en-US' ? input.locale : learnerLocale;
	const attemptId =
		typeof input.attemptId === 'string' && UUID_RE.test(input.attemptId.trim())
			? input.attemptId.trim()
			: randomUUID();
	const config = loadSpeechConfig();
	const now = new Date();
	const id = randomUUID();
	const deleteAfter = new Date(now.getTime() + config.retentionDays * 24 * 3600 * 1000);
	const inserted = await pool.query<SpeechRow>(
		`insert into assessment.speech_assessments
		 (id, attempt_id, learner_id, locale, scripted, context, reference_text, status, audio_data, audio_mime,
		  audio_delete_after, retry_count, created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,0,$11,$11)
		 on conflict (attempt_id) do nothing
		 returning ${SPEECH_COLUMNS}`,
		[
			id,
			attemptId,
			input.learnerId,
			locale,
			scripted,
			input.context,
			scripted ? (input.referenceText ?? null) : null,
			toBase64(input.audio),
			input.mimeType,
			deleteAfter,
			now
		]
	);
	if (inserted.rows[0]) {
		await enqueueSpeechAssessment(id);
		return toView(inserted.rows[0]);
	}
	// Idempotente por attemptId: devuelve la evaluación existente del dueño.
	const existing = await pool.query<SpeechRow>(
		`select ${SPEECH_COLUMNS} from assessment.speech_assessments
		  where attempt_id = $1 and learner_id = $2 limit 1`,
		[attemptId, input.learnerId]
	);
	if (existing.rows[0]) return toView(existing.rows[0]);
	throw new SpeechApiError(409, 'attempt_conflict');
}

export async function getSpeechAssessment(
	learnerId: string,
	id: string
): Promise<SpeechAssessmentView | null> {
	if (!UUID_RE.test(id)) return null;
	const rows = await pool.query<SpeechRow>(
		`select ${SPEECH_COLUMNS} from assessment.speech_assessments
		  where id = $1 and learner_id = $2 limit 1`,
		[id, learnerId]
	);
	return rows.rows[0] ? toView(rows.rows[0]) : null;
}

/** Retry del dueño o reproceso admin: pending→pending/retry_count=0; done no. */
export async function retrySpeechAssessment(
	evaluationId: string,
	learnerId: string | null
): Promise<SpeechAssessmentView> {
	const rows = await pool.query<SpeechRow>(
		`select ${SPEECH_COLUMNS} from assessment.speech_assessments
		  where id = $1 ${learnerId ? 'and learner_id = $2' : ''} limit 1`,
		learnerId ? [evaluationId, learnerId] : [evaluationId]
	);
	const row = rows.rows[0];
	if (!row) throw new SpeechApiError(404, 'not_found');
	if (row.status === 'done') throw new SpeechApiError(409, 'not_retryable');
	// Retry/reproceso SOLO con audio retenido: un `audio_expired` (o cualquier
	// fila sin audio) no se puede reevaluar; 409 y sin tocar status/outbox.
	if (!row.audio_data && !row.audio_key) throw new SpeechApiError(409, 'not_retryable');
	const updated = await pool.query<SpeechRow>(
		`update assessment.speech_assessments
		    set status='pending', failure_code=null, retry_count=0, updated_at=$2
		  where id=$1 returning ${SPEECH_COLUMNS}`,
		[evaluationId, new Date()]
	);
	await enqueueSpeechAssessment(evaluationId);
	const first = updated.rows[0];
	if (!first) throw new SpeechApiError(404, 'not_found');
	return toView(first);
}

/** Procesa una evaluación pending: assess SIN fallback; fallo → pending/retries. */
export async function processSpeechAssessment(
	assessmentId: string
): Promise<'done' | 'pending' | 'unavailable' | 'skipped'> {
	const rows = await pool.query<SpeechRow>(
		`select ${SPEECH_COLUMNS} from assessment.speech_assessments where id=$1 limit 1`,
		[assessmentId]
	);
	const row = rows.rows[0];
	if (!row || row.status !== 'pending') return 'skipped';
	const config = loadSpeechConfig();
	if (!row.audio_data) {
		await pool.query(
			`update assessment.speech_assessments set status='unavailable', failure_code='audio_missing', updated_at=$2 where id=$1`,
			[assessmentId, new Date()]
		);
		return 'unavailable';
	}
	const audio = Buffer.from(row.audio_data, 'base64');
	const result = await assessSpeech({
		learnerId: row.learner_id,
		audio,
		mimeType: row.audio_mime ?? 'audio/wav',
		locale: row.locale === 'en-GB' ? 'en-GB' : 'en-US',
		referenceText: row.scripted ? row.reference_text : null,
		scripted: row.scripted
	});
	const now = new Date();
	if (result.status === 'ok') {
		const r = result.result;
		await pool.query(
			`update assessment.speech_assessments
			    set status='done', accuracy=$2, fluency=$3, completeness=$4, pron_score=$5, prosody=$6, transcript=$7,
			        words=$8::jsonb, provider=$9, provider_version=$10, failure_code=null,
			        updated_at=$11, completed_at=$11
			  where id=$1`,
			[
				assessmentId,
				r.scores.accuracy.toFixed(2),
				r.scores.fluency.toFixed(2),
				r.scores.completeness.toFixed(2),
				r.scores.pronScore == null ? null : r.scores.pronScore.toFixed(2),
				r.scores.prosody == null ? null : r.scores.prosody.toFixed(2),
				r.text,
				JSON.stringify(r.words),
				r.provider,
				r.apiVersion,
				now
			]
		);
		// SpeechAssessed: snake_case exacto, sin audio/transcripción/palabras/extra.
		await emitSpeechOutbox(row, 'done', {
			accuracy: r.scores.accuracy,
			fluency: r.scores.fluency,
			completeness: r.scores.completeness,
			prosody: row.locale === 'en-GB' ? null : r.scores.prosody
		});
		return 'done';
	}
	const failureCode =
		result.status === 'not_authorized'
			? 'voice_consent_required'
			: result.status === 'budget_exhausted'
				? 'voice_budget'
				: result.status === 'unavailable'
					? 'assessment_unavailable'
					: result.failureCode;
	if (result.status === 'unavailable') {
		// Google no evalúa / AssessmentUnavailable: único caso (con audio_expired)
		// que pasa a unavailable; evento SpeechAssessed con scores null.
		await pool.query(
			`update assessment.speech_assessments
			    set status='unavailable', failure_code='assessment_unavailable',
			        retry_count=$2, updated_at=$3
			  where id=$1`,
			[assessmentId, row.retry_count + 1, now]
		);
		await emitSpeechOutbox(row, 'unavailable', null);
		return 'unavailable';
	}
	const retryCount = row.retry_count + 1;
	// DLQ ≠ unavailable: a los 5 fallos el job va a DLQ y el assessment SIGUE
	// pending con su audio; solo el reproceso/retry lo reencola. `unavailable`
	// queda para audio_expired / AssessmentUnavailable.
	await pool.query(
		`update assessment.speech_assessments
		    set status='pending', failure_code=$2, retry_count=$3, updated_at=$4
		  where id=$1`,
		[assessmentId, failureCode, retryCount, now]
	);
	if (retryCount >= config.maxAssessAttempts) {
		process.stderr.write(`[speech] assess DLQ: ${assessmentId} (${failureCode})\n`);
	}
	return 'pending';
}

/** Inserta un `SpeechAssessed` (snake_case exacto, sin audio/texto). */
async function emitSpeechOutbox(
	row: SpeechRow,
	status: 'done' | 'unavailable',
	scores: { accuracy: number; fluency: number; completeness: number; prosody: number | null } | null
): Promise<void> {
	await pool
		.query(
			`insert into assessment.speech_outbox (id, event_type, assessment_id, learner_id, payload, created_at)
			 values ($1,'SpeechAssessed',$2,$3,$4::jsonb,$5)`,
			[
				randomUUID(),
				row.id,
				row.learner_id,
				JSON.stringify({
					assessment_id: row.id,
					attempt_id: row.attempt_id,
					learner_id: row.learner_id,
					status,
					scores,
					locale: row.locale
				}),
				new Date()
			]
		)
		.catch(() => undefined);
}

export interface SpeechAssessScanSummary {
	processed: number;
	done: number;
	pending: number;
	unavailable: number;
	failed: number;
}

export async function runSpeechAssessOnce(): Promise<SpeechAssessScanSummary> {
	const summary: SpeechAssessScanSummary = { processed: 0, done: 0, pending: 0, unavailable: 0, failed: 0 };
	const rows = await pool.query<{ id: string }>(
		`select id from assessment.speech_assessments
		  where status='pending' and retry_count < 5 order by created_at limit 25`
	);
	for (const row of rows.rows) {
		summary.processed += 1;
		try {
			const outcome = await processSpeechAssessment(row.id);
			if (outcome === 'done') summary.done += 1;
			else if (outcome === 'pending') summary.pending += 1;
			else if (outcome === 'unavailable') summary.unavailable += 1;
		} catch {
			summary.failed += 1;
		}
	}
	return summary;
}

export async function claimSpeechAssessmentJob(assessmentId: string): Promise<void> {
	await processSpeechAssessment(assessmentId);
}

/**
 * `--speech-retention --once`: borra audio (a) pasado `audio_delete_after` o
 * (b) si el dueño retiró `voice_recording` (<24 h: el job corre cada hora) o
 * (c) si se superó la retención de 90 d. Conserva transcripción/puntuaciones.
 */
export async function runSpeechRetentionOnce(
	now: Date = new Date()
): Promise<{ scanned: number; expired: number; revoked: number; cleared: number }> {
	const rows = await pool.query<{
		id: string;
		attempt_id: string;
		learner_id: string;
		locale: string;
		scripted: boolean;
		context: string;
		status: string;
		retry_count: number;
		audio_delete_after: Date | null;
		consent: boolean;
	}>(
		`select a.id, a.attempt_id, a.learner_id, a.locale, a.scripted, a.context, a.status,
		        a.retry_count, a.audio_delete_after,
		        exists(select 1 from identity.consents c
		                where c.user_id = a.learner_id and c.kind='voice_recording' and c.revoked_at is null) as consent
		   from assessment.speech_assessments a
		  where a.audio_data is not null or a.audio_key is not null`
	);
	let expired = 0;
	let revoked = 0;
	let cleared = 0;
	for (const row of rows.rows) {
		const isExpired = row.audio_delete_after != null && row.audio_delete_after.getTime() <= now.getTime();
		const isRevoked = row.consent !== true;
		if (!isExpired && !isRevoked) continue;
		if (isExpired) expired += 1;
		if (isRevoked) revoked += 1;
		const pendingLost = row.status === 'pending';
		const result = await pool.query(
			`update assessment.speech_assessments
			    set audio_data=null, audio_key=null, audio_delete_after=null, updated_at=$2
			        ${pendingLost ? ", status='unavailable', failure_code='audio_expired'" : ''}
			  where id=$1 and (audio_data is not null or audio_key is not null)`,
			[row.id, now]
		);
		if ((result.rowCount ?? 0) > 0) {
			cleared += 1;
			if (pendingLost) {
				await emitSpeechOutbox(
					{
						id: row.id,
						attempt_id: row.attempt_id,
						learner_id: row.learner_id,
						locale: row.locale,
						scripted: row.scripted,
						context: row.context,
						reference_text: null,
						status: 'unavailable',
						accuracy: null,
						fluency: null,
						completeness: null,
						pron_score: null,
						prosody: null,
						transcript: null,
						words: null,
						audio_key: null,
						audio_data: null,
						audio_mime: null,
						audio_delete_after: null,
						provider: null,
						provider_version: null,
						failure_code: 'audio_expired',
						retry_count: row.retry_count,
						created_at: now,
						updated_at: now,
						completed_at: null
					},
					'unavailable',
					null
				);
			}
		}
	}
	return { scanned: rows.rows.length, expired, revoked, cleared };
}

/** Cola de pendientes para admin (sin audio, texto ni datos personales). */
export async function listPendingSpeechAssessments(): Promise<
	Array<{ id: string; context: string; status: string; retryCount: number; failureCode: string | null; createdAt: string }>
> {
	const rows = await pool.query<{
		id: string;
		context: string;
		status: string;
		retry_count: number;
		failure_code: string | null;
		created_at: Date;
	}>(
		`select id, context, status, retry_count, failure_code, created_at
		   from assessment.speech_assessments
		  where status in ('pending','unavailable')
		  order by created_at limit 25`
	);
	return rows.rows.map((row) => ({
		id: row.id,
		context: row.context,
		status: row.status,
		retryCount: row.retry_count,
		failureCode: row.failure_code,
		createdAt: row.created_at.toISOString()
	}));
}

export async function closeSpeech(): Promise<void> {
	await pool.end().catch(() => undefined);
}

export { monthRange, budgetState };
