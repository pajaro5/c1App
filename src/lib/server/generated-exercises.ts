/**
 * H-810/CU-65 · composición de ejercicios nuevos (bajo demanda, por aprendiz).
 * Generador + validador ciego (1 reintento), cache privado, TTS Listening,
 * topes LLM/voz + AI_GENERATION_MAX_PER_DAY (3 exitosas/día), AI label/Report,
 * ledger sin texto, sin llm_transfer (v1 no envía producción del alumno), sin
 * estimación/plan/FSRS/banco. UoE 1–4 (P1 condicionada a pool de 59),
 * Listening 1/3 + P2 8 huecos, Speaking P1.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unused-vars, no-useless-assignment */
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from './db/client';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { synthesizeTts, getVoiceBudgetState } from './speech';
import { loadUoeBank } from './modules/exam-practice/infrastructure/content-loader';
import {
	GENERATED_KINDS,
	GENERATED_PARTS,
	GENERATION_VERSION,
	fakeGeneratedExercise,
	isGeneratedKind,
	isGeneratedPart,
	payloadText,
	validateBlindSolution,
	validateGeneratedFormat,
	type GeneratedKind
} from './modules/content/domain/generated-exercise';
import {
	loadExerciseGenerationPrompt,
	loadExerciseValidationPrompt
} from './modules/content/infrastructure/generated-exercise-content';
import type { LlmPurpose } from './ports/ai';

const PURPOSE_GEN: LlmPurpose = 'exercise_generation';
const PURPOSE_VAL: LlmPurpose = 'exercise_validation';
const DAY_MS = 86_400_000;
const MONTH_MS = 30 * DAY_MS;

export class GeneratedExerciseError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'GeneratedExerciseError';
		this.code = code;
		this.status = status;
	}
}

export type GenerationReason =
	| 'daily_limit'
	| 'llm_budget'
	| 'voice_budget'
	| 'voice_unavailable'
	| 'pool_not_exhausted'
	| 'pool_unavailable'
	| 'in_progress'
	| 'offline';

export interface GenerationAvailability {
	kind: GeneratedKind;
	part: number;
	poolExhausted: boolean;
	poolAvailable: boolean;
	canGenerate: boolean;
	reason: GenerationReason | null;
	remainingToday: number;
}

export interface GeneratedExerciseView {
	id: string;
	kind: GeneratedKind;
	part: number;
	status: string;
	aiGenerated: true;
	payload: Record<string, unknown> | null;
	cached: boolean;
	failureCode: string | null;
	audioAvailable: boolean;
	createdAt: string;
	reportedAt: string | null;
}

function envNumber(name: string, fallback: number): number {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value >= 0 ? value : fallback;
}
function dayStart(now = new Date()): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
function monthStart(now = new Date()): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
function sha256(value: string): string {
	return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

const SOURCE_DIRS = [
	'content/bank',
	'content/placement',
	'content/reassessment',
	'content/exam',
	'content/practice',
	'content/listening-practice',
	'content/guided-tasks'
];
let sourceCache: string[] | null = null;
function collectFiles(dir: string, out: string[]): void {
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) collectFiles(full, out);
		else if (/\.(ya?ml|json|md)$/i.test(entry.name)) out.push(full);
	}
}
/** Textos de TODOS los bancos fijos (evaluación + práctica + guías), solo para originalidad. */
export function originalitySources(): string[] {
	if (sourceCache) return sourceCache;
	const root = path.resolve(process.cwd(), 'content');
	const files: string[] = [];
	for (const dir of SOURCE_DIRS) collectFiles(path.join(root, dir), files);
	const texts: string[] = [];
	for (const file of files) {
		try {
			texts.push(fs.readFileSync(file, 'utf8'));
		} catch {
			/* ignore */
		}
	}
	sourceCache = texts;
	return texts;
}

function attemptMeta(kind: GeneratedKind, part: number): {
	activityType: string;
	examPart: string;
	subskills: string[];
	track: 'receptive' | 'productive';
} {
	if (kind === 'uoe') {
		const subskills = ['RUE1.IDIOM', 'RUE2.AUX', 'RUE3.PREFIX', 'RUE4.GRAM'];
		return { activityType: 'uoe_practice', examPart: `RUE${part}`, subskills: [subskills[part - 1] ?? 'RUE2.AUX'], track: 'receptive' };
	}
	if (kind === 'listening') {
		const subskills = ['L1.DETAIL', 'L2.SPECIFIC', 'L3.GIST'];
		return { activityType: 'listening_practice', examPart: `L${part}`, subskills: [subskills[part - 1] ?? 'L1.DETAIL'], track: 'receptive' };
	}
	return { activityType: 'speaking_practice', examPart: 'S1', subskills: ['S1.SOCIAL'], track: 'productive' };
}

async function attemptsForUoe(learnerId: string, part: number): Promise<Set<string>> {
	const result = await pool.query<{ task_id: string }>(
		`select distinct coalesce(result->'uoePractice'->>'taskId', response->>'taskId') as task_id
		   from learner.attempts
		  where learner_id = $1 and activity_type = 'uoe_practice'
		    and coalesce((result->'uoePractice'->>'part')::int, (response->>'part')::int) = $2`,
		[learnerId, part]
	);
	return new Set(result.rows.map((row) => row.task_id).filter(Boolean));
}

/** Guided tasks fijas por kind/parte (guided-tasks.yaml; herencia H-321/44). */
const FIXED_GUIDED: Record<string, string[]> = {
	'listening:1': ['listen-02'],
	'listening:3': ['listen-01'],
	'listening:2': ['listen-03'],
	'speaking_question:1': ['speak-01']
};

/** guidedTaskId completados de forma exacta (slot_completions.slot_key → plan.slots[].guidedTask.id). */
async function completedGuidedIds(learnerId: string, skill: 'listening' | 'speaking'): Promise<Set<string>> {
	const result = await pool.query<{ guided_id: string | null }>(
		`select distinct coalesce(slot->>'guidedTaskId', slot->'guidedTask'->>'id', slot->>'guided_task_id') as guided_id
		   from planning.slot_completions sc
		   join planning.plan_snapshots ps on ps.id = sc.plan_snapshot_id
		   cross join lateral jsonb_array_elements(ps.slots) slot
		  where sc.learner_id = $1 and sc.skill = $2 and slot->>'slotKey' = sc.slot_key`,
		[learnerId, skill]
	);
	return new Set(result.rows.map((row) => row.guided_id).filter((value): value is string => Boolean(value)));
}

/** Agotamiento de fijos por kind/parte (sin contar generados). */
export async function isFixedPoolExhausted(
	learnerId: string,
	kind: GeneratedKind,
	part: number
): Promise<{ available: boolean; exhausted: boolean }> {
	if (kind === 'uoe') {
		// Part 1: el pool fijo llega en 59; no se inventa banco.
		if (part === 1) return { available: false, exhausted: false };
		const bank = loadUoeBank();
		const bankPart = (bank.parts as Record<number, { available?: boolean; tasks?: Array<{ id: string }> } | undefined>)[part];
		const tasks = bankPart?.available ? bankPart.tasks ?? [] : [];
		if (tasks.length === 0) return { available: false, exhausted: false };
		const seen = await attemptsForUoe(learnerId, part);
		return { available: true, exhausted: tasks.every((task) => seen.has(task.id)) };
	}
	if (kind === 'listening') {
		if (part !== 1 && part !== 2 && part !== 3) return { available: false, exhausted: false };
		const fixed = FIXED_GUIDED[`listening:${part}`] ?? [];
		if (fixed.length === 0) return { available: false, exhausted: false };
		const done = await completedGuidedIds(learnerId, 'listening');
		return { available: true, exhausted: fixed.every((id) => done.has(id)) };
	}
	if (kind === 'speaking_question') {
		const fixed = FIXED_GUIDED['speaking_question:1'] ?? [];
		if (fixed.length === 0) return { available: false, exhausted: false };
		const done = await completedGuidedIds(learnerId, 'speaking');
		return { available: true, exhausted: fixed.every((id) => done.has(id)) };
	}
	return { available: false, exhausted: false };
}

async function successfulToday(learnerId: string, now = new Date()): Promise<number> {
	const result = await pool.query<{ n: number }>(
		`select count(*)::int as n from learner.generated_exercises
		  where learner_id = $1 and validated_at >= $2 and status in ('validated','reported','retired')`,
		[learnerId, dayStart(now)]
	);
	return result.rows[0]?.n ?? 0;
}
async function monthCost(learnerId: string, capability: 'llm' | 'tts', now = new Date()): Promise<number> {
	const result = await pool.query<{ total: string }>(
		`select coalesce(sum(cost_usd),0)::text as total from ai.usage_ledger
		  where learner_id = $1 and capability = $2 and at >= $3`,
		[learnerId, capability, monthStart(now)]
	);
	return Number(result.rows[0]?.total ?? 0);
}

export async function getGenerationAvailability(
	learnerId: string,
	kind: GeneratedKind,
	part: number,
	now = new Date()
): Promise<GenerationAvailability> {
	const poolState = await isFixedPoolExhausted(learnerId, kind, part);
	const remaining = Math.max(0, envNumber('AI_GENERATION_MAX_PER_DAY', 3) - (await successfulToday(learnerId, now)));
	const base: GenerationAvailability = {
		kind,
		part,
		poolExhausted: poolState.exhausted,
		poolAvailable: poolState.available,
		canGenerate: false,
		reason: null,
		remainingToday: remaining
	};
	if (!poolState.available) return { ...base, reason: 'pool_unavailable' };
	if (!poolState.exhausted) return { ...base, reason: 'pool_not_exhausted' };
	if (remaining <= 0) return { ...base, reason: 'daily_limit' };
	const llmLimit = envNumber('AI_LLM_BUDGET_USD_PER_LEARNER', 1);
	if ((await monthCost(learnerId, 'llm', now)) >= llmLimit) return { ...base, reason: 'llm_budget' };
	if (kind === 'listening') {
		const voiceLimit = envNumber('AI_VOICE_BUDGET_USD_PER_LEARNER', 3);
		if ((await monthCost(learnerId, 'tts', now)) >= voiceLimit) return { ...base, reason: 'voice_budget' };
		const state = await getVoiceBudgetState(learnerId);
		if (state.exceeded) return { ...base, reason: 'voice_budget' };
	}
	const running = await pool.query(
		`select 1 from learner.generated_exercises where learner_id=$1 and kind=$2 and part=$3 and status in ('requested','generating','validating') limit 1`,
		[learnerId, kind, part]
	);
	if ((running.rowCount ?? 0) > 0) return { ...base, reason: 'in_progress' };
	return { ...base, canGenerate: true };
}

function mapRow(row: Record<string, unknown>, includePayload: boolean): GeneratedExerciseView {
	return {
		id: String(row.id),
		kind: row.kind as GeneratedKind,
		part: Number(row.part),
		status: String(row.status),
		aiGenerated: true,
		payload: includePayload && row.status === 'validated' ? (row.payload as Record<string, unknown>) : null,
		cached: Boolean(row.cached),
		failureCode: (row.failure_code as string | null) ?? null,
		audioAvailable: Boolean(row.audio_key),
		createdAt: (row.created_at as Date).toISOString(),
		reportedAt: row.reported_at ? (row.reported_at as Date).toISOString() : null
	};
}

/** Lista propia (metadatos; nunca claves). */
export async function listGeneratedExercises(
	learnerId: string,
	filter?: { kind?: GeneratedKind; part?: number; statuses?: string[] }
): Promise<GeneratedExerciseView[]> {
	const conditions = ['learner_id = $1'];
	const values: unknown[] = [learnerId];
	if (filter?.kind) {
		values.push(filter.kind);
		conditions.push(`kind = $${values.length}`);
	}
	if (filter?.part) {
		values.push(filter.part);
		conditions.push(`part = $${values.length}`);
	}
	conditions.push(`status = any($${values.push(filter?.statuses ?? ['validated', 'reported'])})`);
	const result = await pool.query(
		`select id, kind, part, status, cached, failure_code, audio_key, created_at, reported_at
		   from learner.generated_exercises where ${conditions.join(' and ')} order by created_at desc limit 30`,
		values
	);
	return result.rows.map((row) => mapRow(row, false));
}

/** Un ejercicio propio; `includePayload` solo si está validado y no reportado. */
export async function getGeneratedExercise(
	learnerId: string,
	id: string,
	options: { includePayload?: boolean } = {}
): Promise<GeneratedExerciseView | null> {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
	const result = await pool.query(
		`select id, kind, part, status, payload, cached, failure_code, audio_key, created_at, reported_at
		   from learner.generated_exercises where id=$1 and learner_id=$2 limit 1`,
		[id, learnerId]
	);
	const row = result.rows[0];
	if (!row) return null;
	const canShow = row.status === 'validated';
	return mapRow(row, Boolean(options.includePayload) && canShow);
}

/** Sirve el siguiente validado sin usar del mismo kind/parte (cache sin coste). */
async function takeCached(learnerId: string, kind: GeneratedKind, part: number): Promise<GeneratedExerciseView | null> {
	const result = await pool.query(
		`update learner.generated_exercises set last_served_at = now(), cached = true, updated_at = now()
		  where id = (
		    select id from learner.generated_exercises
		     where learner_id=$1 and kind=$2 and part=$3 and status='validated'
		       and last_served_at is null and generation_version=$4
		     order by validated_at asc limit 1 for update skip locked
		  ) returning id, kind, part, status, payload, cached, failure_code, audio_key, created_at, reported_at`,
		[learnerId, kind, part, GENERATION_VERSION]
	);
	return result.rows[0] ? mapRow(result.rows[0], true) : null;
}

function fakeBlind(kind: GeneratedKind, payload: Record<string, unknown>, answers: string[]): unknown {
	const profile = (process.env.GENERATED_FAKE_PROFILE ?? '').trim().toLowerCase();
	const text = payloadText(payload);
	const evidence = text.split(/\s+/).slice(0, 10).join(' ');
	if (profile === 'ambiguous') return { valid: false, solution: null, reasons: ['ambiguous_answer'] };
	if (profile === 'no_evidence') return { valid: true, solution: { answers, evidence: ['zzznotinthetext'], explanation: 'x' }, reasons: [] };
	return { valid: true, solution: { answers, evidence: kind === 'speaking_question' ? [typeof payload.question === 'string' ? payload.question : ''] : [evidence], explanation: 'fake' }, reasons: [] };
}

async function recordUsage(input: {
	learnerId: string;
	purpose: LlmPurpose;
	provider: string;
	model: string;
	promptVersion: string;
	usage: { promptTokens: number; completionTokens: number; totalTokens: number };
	latencyMs: number;
	attempt: number;
	status: 'ok' | 'error';
	errorCode: string | null;
	at: Date;
}): Promise<void> {
	await recordAiUsage({
		learnerId: input.learnerId,
		purpose: input.purpose,
		provider: input.provider as 'fake' | 'deepseek',
		model: input.model,
		promptVersion: input.promptVersion,
		rubricVersion: null,
		promptTokens: input.usage.promptTokens,
		completionTokens: input.usage.completionTokens,
		totalTokens: input.usage.totalTokens,
		costUsd: estimateLlmCostUsd({ provider: (input.provider === 'fake' ? 'fake' : 'deepseek') as 'fake' | 'deepseek', model: input.model, promptTokens: input.usage.promptTokens, completionTokens: input.usage.completionTokens, at: input.at }),
		latencyMs: input.latencyMs,
		attempts: input.attempt,
		status: input.status,
		errorCode: input.errorCode,
		at: input.at
	}).catch(() => undefined);
}

function renderPrompt(template: string, values: Record<string, string>): string {
	let out = template;
	for (const [key, value] of Object.entries(values)) out = out.split(`{{${key}}}`).join(value);
	return out;
}

const ZERO = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

async function llmJson(
	learnerId: string,
	purpose: LlmPurpose,
	promptVersion: string,
	template: string,
	values: Record<string, string>,
	attempt: number
): Promise<{ ok: true; data: unknown } | { ok: false; errorCode: string }> {
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const at = new Date();
	const startedAt = Date.now();
	if (fake) return { ok: true, data: null };
	try {
		const client = createDeepSeekClient({ config });
		const result = await client.completeJson<unknown>({
			purpose,
			messages: [
				{ role: 'system', content: 'You are a careful C1 Advanced item writer and validator. Reply only with JSON.' },
				{ role: 'user', content: renderPrompt(template, values) }
			],
			temperature: purpose === PURPOSE_GEN ? 0.4 : 0.1,
			timeoutMs: 15_000,
			maxRetries: 0,
			maxInvalidRetries: 0,
			validate: (data) => ({ ok: true, value: data })
		});
		await recordUsage({ learnerId, purpose, provider: result.provider, model: result.model, promptVersion, usage: result.usage, latencyMs: result.latencyMs, attempt, status: 'ok', errorCode: null, at });
		return { ok: true, data: result.data };
	} catch {
		await recordUsage({ learnerId, purpose, provider: 'deepseek', model: config.model ?? 'deepseek', promptVersion, usage: ZERO, latencyMs: Date.now() - startedAt, attempt, status: 'error', errorCode: 'provider_error', at });
		return { ok: false, errorCode: 'provider_error' };
	}
}

function splitForTts(text: string): string[] {
	const sentences = text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]?/g) ?? [text];
	const chunks: string[] = [];
	let current = '';
	for (const sentence of sentences) {
		const part = sentence.trim();
		if (!part) continue;
		if (part.length > 300) {
			if (current) chunks.push(current.trim());
			current = '';
			for (let i = 0; i < part.length; i += 280) chunks.push(part.slice(i, i + 280));
			continue;
		}
		if ((current + ' ' + part).trim().length > 300) {
			if (current) chunks.push(current.trim());
			current = part;
		} else {
			current = (current + ' ' + part).trim();
		}
	}
	if (current) chunks.push(current);
	return chunks;
}

async function synthesizeExerciseAudio(learnerId: string, scriptText: string): Promise<{ ok: true; bytes: Buffer; mime: string; chars: number; durationMs: number; sha256: string } | { ok: false; reason: 'voice_budget' | 'tts_failed' }> {
	if ((process.env.GENERATED_FAKE_PROFILE ?? '').trim().toLowerCase() === 'tts_failed') return { ok: false, reason: 'tts_failed' };
	const chunks = splitForTts(scriptText);
	if (chunks.length === 0) return { ok: false, reason: 'tts_failed' };
	const buffers: Buffer[] = [];
	let mime = 'audio/mpeg';
	for (const chunk of chunks) {
		let result;
		try {
			result = await synthesizeTts({ learnerId, text: chunk, format: 'mp3' });
		} catch {
			return { ok: false, reason: 'tts_failed' };
		}
		if (!result.available) {
			return { ok: false, reason: result.reason === 'voice_budget' ? 'voice_budget' : 'tts_failed' };
		}
		const match = /^data:([^;]+);base64,(.+)$/.exec(result.audioUrl ?? '');
		if (!match) return { ok: false, reason: 'tts_failed' };
		mime = match[1] ?? mime;
		buffers.push(Buffer.from(match[2] ?? '', 'base64'));
	}
	const bytes = Buffer.concat(buffers);
	const chars = chunks.join(' ').length;
	return { ok: true, bytes, mime, chars, durationMs: Math.round((chars / 15) * 1000), sha256: sha256(scriptText) };
}

async function fail(id: string, failureCode: string): Promise<GeneratedExerciseView> {
	const result = await pool.query(
		`update learner.generated_exercises set status='rejected', failure_code=$2, validator_passed=false, updated_at=now()
		  where id=$1 returning id, kind, part, status, payload, cached, failure_code, audio_key, created_at, reported_at`,
		[id, failureCode]
	);
	return mapRow(result.rows[0] as Record<string, unknown>, false);
}

/**
 * Petición explícita: cache sin coste → generación→validación ciega→originalidad
 * →TTS (Listening). 1 reintento; si falla, rejected con motivo y sin payload.
 */
export async function requestGeneratedExercise(
	learnerId: string,
	kind: GeneratedKind,
	part: number
): Promise<{ exercise: GeneratedExerciseView; cached: boolean }> {
	if (!isGeneratedKind(kind) || !isGeneratedPart(kind, part)) throw new GeneratedExerciseError('invalid_payload', 400);
	const cached = await takeCached(learnerId, kind, part);
	if (cached) return { exercise: cached, cached: true };
	const availability = await getGenerationAvailability(learnerId, kind, part);
	if (!availability.canGenerate) throw new GeneratedExerciseError(availability.reason ?? 'unavailable', availability.reason === 'pool_not_exhausted' ? 409 : 429);

	const inserted = await pool.query<{ id: string }>(
		`insert into learner.generated_exercises (learner_id, kind, part, status, generation_version, attempt_count)
		 values ($1,$2,$3,'generating',$4,1) returning id`,
		[learnerId, kind, part, GENERATION_VERSION]
	);
	const id = inserted.rows[0]?.id;
	if (!id) throw new GeneratedExerciseError('generation_failed', 500);
	const aiConfig = loadAiConfig();
	const fakeMode = aiConfig.mode === 'fake' || aiConfig.provider === 'fake';
	const genPrompt = loadExerciseGenerationPrompt();
	const valPrompt = loadExerciseValidationPrompt();
	if (!genPrompt || !valPrompt) return { exercise: await fail(id, 'prompt_unavailable'), cached: false };

	let failure = 'generation_failed';
	for (let attempt = 1; attempt <= 2; attempt += 1) {
		await pool.query(`update learner.generated_exercises set status='generating', attempt_count=$2, updated_at=now() where id=$1`, [id, attempt]);
		let raw: unknown;
		if (fakeMode) {
			raw = fakeGeneratedExercise(kind, part);
		} else {
			const generated = await llmJson(learnerId, PURPOSE_GEN, genPrompt.promptVersion, genPrompt.template, { kind, part: String(part), seed: crypto.randomUUID() }, attempt);
			if (!generated.ok) {
				failure = generated.errorCode;
				continue;
			}
			raw = generated.data;
		}
		const format = validateGeneratedFormat(kind, part, raw);
		if (!format.ok) {
			failure = 'bad_format';
			continue;
		}
		await pool.query(`update learner.generated_exercises set status='validating', payload=$2::jsonb, prompt_version=$3, updated_at=now() where id=$1`, [id, JSON.stringify(format.payload), genPrompt.promptVersion]);
		let blind: unknown;
		if (fakeMode) {
			blind = fakeBlind(kind, format.payload, format.answers);
		} else {
			const validated = await llmJson(learnerId, PURPOSE_VAL, valPrompt.promptVersion, valPrompt.template, { kind, part: String(part), exercise: JSON.stringify(format.payload) }, attempt);
			if (!validated.ok) {
				failure = validated.errorCode;
				continue;
			}
			blind = validated.data;
		}
		const check = validateBlindSolution({ kind, part, payload: format.payload, generatedAnswers: format.answers, blind, sources: originalitySources() });
		if (!check.ok) {
			failure = check.reason;
			continue;
		}
		let audio: { audioKey: string; audioMime: string; audioChars: number; durationMs: number } | null = null;
		if (kind === 'listening') {
			const scriptText = (Array.isArray(format.payload.script) ? (format.payload.script as Array<{ text?: string }>) : [])
				.map((line) => line.text ?? '')
				.join(' ');
			const tts = await synthesizeExerciseAudio(learnerId, scriptText);
			if (!tts.ok) {
				failure = tts.reason === 'voice_budget' ? 'voice_exhausted' : 'tts_failed';
				if (tts.reason === 'voice_budget') {
					await pool.query(`update learner.generated_exercises set validator_prompt_version=$2, failure_code='voice_exhausted', updated_at=now() where id=$1`, [id, valPrompt.promptVersion]);
				}
				continue;
			}
			audio = { audioKey: `${id}:${tts.sha256.slice(0, 16)}`, audioMime: tts.mime, audioChars: tts.chars, durationMs: tts.durationMs };
			await pool.query(
				`insert into learner.generated_exercise_audio (exercise_id, learner_id, mime, bytes, chars, duration_ms, sha256)
				 values ($1,$2,$3,$4,$5,$6,$7)
				 on conflict (exercise_id) do update set mime=excluded.mime, bytes=excluded.bytes, chars=excluded.chars, duration_ms=excluded.duration_ms, sha256=excluded.sha256`,
				[id, learnerId, tts.mime, tts.bytes, tts.chars, tts.durationMs, tts.sha256]
			);
		}
		const done = await pool.query(
			`update learner.generated_exercises
			    set status='validated', payload=$2::jsonb, validator_passed=true, failure_code=null,
			        validator_prompt_version=$3, model='fake', provider='fake', validated_at=now(), updated_at=now(),
			        audio_key=$4, audio_mime=$5, audio_chars=$6, audio_duration_ms=$7, last_served_at=now(), cached=false
			  where id=$1 returning id, kind, part, status, payload, cached, failure_code, audio_key, created_at, reported_at`,
			[id, JSON.stringify(format.payload), valPrompt.promptVersion, audio?.audioKey ?? null, audio?.audioMime ?? null, audio?.audioChars ?? null, audio?.durationMs ?? null]
		);
		return { exercise: mapRow(done.rows[0] as Record<string, unknown>, true), cached: false };
	}
	return { exercise: await fail(id, failure || 'validator_failed'), cached: false };
}

/** Report: retira el ejercicio (idempotente), borra audio privado y registra motivo sin texto libre. */
export async function reportGeneratedExercise(learnerId: string, id: string, reason?: string | null): Promise<boolean> {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
	const trimmed = typeof reason === 'string' ? reason.trim().slice(0, 300) : '';
	const result = await pool.query(
		`update learner.generated_exercises
		    set status='reported', reported_at=coalesce(reported_at, now()), reported_reason=$3, updated_at=now()
		  where id=$1 and learner_id=$2 and status in ('validated','reported') returning id`,
		[id, learnerId, trimmed || null]
	);
	if ((result.rowCount ?? 0) === 0) return false;
	await pool.query(`delete from learner.generated_exercise_audio where exercise_id=$1 and learner_id=$2`, [id, learnerId]);
	return true;
}

export interface GeneratedFeedback {
	generated: true;
	kind: GeneratedKind;
	part: number;
	countsForEstimate: false;
	items: Array<{ number: number; correct: boolean | null; expected: string | null; explanation: string | null }>;
}

/**
 * Corrige y registra Attempt de práctica (countsForEstimate:false, sin FSRS/
 * ReviewLog/ScoreObservation/estimación). UoE RUE1–4, Listening L1–L3,
 * Speaking S1 (respuesta libre sin rúbrica: solo se registra).
 */
export async function submitGeneratedExercise(
	learnerId: string,
	id: string,
	input: { answers: string[]; attemptId: string; reflection?: string }
): Promise<GeneratedFeedback> {
	if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.attemptId)) {
		throw new GeneratedExerciseError('invalid_payload', 400);
	}
	const row = await pool.query(
		`select id, kind, part, status, payload, prompt_version from learner.generated_exercises where id=$1 and learner_id=$2 limit 1`,
		[id, learnerId]
	);
	const exercise = row.rows[0];
	if (!exercise) throw new GeneratedExerciseError('not_found', 404);
	if (exercise.status !== 'validated') throw new GeneratedExerciseError('not_available', 409);
	const kind = exercise.kind as GeneratedKind;
	const part = Number(exercise.part);
	const payload = exercise.payload as Record<string, unknown>;
	const prior = await pool.query('select 1 from learner.attempts where learner_id=$1 and response->>\'generatedExerciseId\'=$2 limit 1', [learnerId, id]);
	if ((prior.rowCount ?? 0) > 0) throw new GeneratedExerciseError('already_answered', 409);
	const meta = attemptMeta(kind, part);
	const answers = input.answers.map((value) => (typeof value === 'string' ? value : ''));
	let items: GeneratedFeedback['items'] = [];
	let correctCount = 0;
	if (kind === 'uoe') {
		const rawItems = Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : [];
		items = rawItems.map((item, i) => {
			const number = Number(item.number ?? i + 1);
			let expected: string;
			if (part === 1) expected = String.fromCharCode(65 + Number(item.answerIndex ?? 0));
			else expected = Array.isArray(item.accepted) ? String(item.accepted[0] ?? '') : '';
			const given = (answers[i] ?? '').trim();
			const correct = part === 1 ? given.toUpperCase() === expected : normalizeLoose(given) === normalizeLoose(expected);
			if (correct) correctCount += 1;
			return { number, correct, expected, explanation: typeof item.explanation === 'string' ? item.explanation : null };
		});
	} else if (kind === 'listening') {
		if (part === 2) {
			const rawItems = Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : [];
			items = rawItems.map((item, i) => {
				const accepted = Array.isArray(item.accepted) ? item.accepted.map((v) => normalizeLoose(String(v))) : [];
				const given = normalizeLoose(answers[i] ?? '');
				const correct = accepted.includes(given);
				if (correct) correctCount += 1;
				return { number: Number(item.number ?? i + 1), correct, expected: String((item.accepted as string[] | undefined)?.[0] ?? ''), explanation: typeof item.explanation === 'string' ? item.explanation : null };
			});
		} else {
			const rawItems = Array.isArray(payload.questions) ? (payload.questions as Array<Record<string, unknown>>) : [];
			items = rawItems.map((item, i) => {
				const expected = String.fromCharCode(65 + Number(item.answerIndex ?? 0));
				const given = (answers[i] ?? '').trim().toUpperCase();
				const correct = given === expected;
				if (correct) correctCount += 1;
				return { number: Number(item.number ?? i + 1), correct, expected, explanation: typeof item.explanation === 'string' ? item.explanation : null };
			});
		}
	} else {
		items = [{ number: 1, correct: null, expected: null, explanation: null }];
	}
	const result = {
		generated: true,
		countsForEstimate: false,
		kind,
		part,
		score: kind === 'speaking_question' ? null : correctCount,
		maxScore: kind === 'speaking_question' ? null : items.length,
		items
	};
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, received_at, exam_item_id, family, clock_skew)
		 values ($1,$2,null,null,$3,$4,$5,$6,'answer',$7::jsonb,$8::jsonb,now(),now(),null,null,false)`,
		[
			input.attemptId,
			learnerId,
			meta.activityType,
			meta.track,
			meta.examPart,
			meta.subskills,
			JSON.stringify({ generatedExerciseId: id, answers, reflection: typeof input.reflection === 'string' ? input.reflection.slice(0, 500) : null }),
			JSON.stringify(result)
		]
	);
	return { generated: true, kind, part, countsForEstimate: false, items };
}

function normalizeLoose(value: string): string {
	return value.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Metadatos para la pantalla Practice (por kind/parte; sin claves). */
export async function generatedPracticeOverview(learnerId: string): Promise<
	Array<{ kind: GeneratedKind; part: number; label: string; availability: GenerationAvailability }>
> {
	const entries: Array<{ kind: GeneratedKind; part: number; label: string }> = [
		{ kind: 'uoe', part: 2, label: 'Use of English · Part 2' },
		{ kind: 'uoe', part: 3, label: 'Use of English · Part 3' },
		{ kind: 'uoe', part: 4, label: 'Use of English · Part 4' },
		{ kind: 'listening', part: 1, label: 'Listening · Part 1' },
		{ kind: 'listening', part: 3, label: 'Listening · Part 3' },
		{ kind: 'listening', part: 2, label: 'Listening · Part 2' },
		{ kind: 'speaking_question', part: 1, label: 'Speaking · Part 1' }
	];
	const out = [];
	for (const entry of entries) out.push({ ...entry, availability: await getGenerationAvailability(learnerId, entry.kind, entry.part) });
	return out;
}

/** ¿El aprendiz ya respondió este generado? (para mostrar transcripción/feedback). */
export async function hasAnsweredGenerated(learnerId: string, id: string): Promise<boolean> {
	const result = await pool.query(
		"select 1 from learner.attempts where learner_id=$1 and response->>'generatedExerciseId'=$2 limit 1",
		[learnerId, id]
	);
	return (result.rowCount ?? 0) > 0;
}

/** Audio privado del ejercicio (solo dueño, validado). */
export async function getGeneratedAudio(learnerId: string, id: string): Promise<{ mime: string; bytes: Buffer } | null> {
	if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
	const result = await pool.query<{ mime: string; bytes: Buffer }>(
		`select a.mime, a.bytes from learner.generated_exercise_audio a
		   join learner.generated_exercises e on e.id = a.exercise_id
		  where a.exercise_id=$1 and a.learner_id=$2 and e.status='validated' limit 1`,
		[id, learnerId]
	);
	return result.rows[0] ?? null;
}

export { GENERATED_KINDS, GENERATED_PARTS, isGeneratedKind, isGeneratedPart };
export type { GeneratedKind };
