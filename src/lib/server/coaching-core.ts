/**
 * H-611 · Revisión semanal del tutor IA (CU-56 v2; tutor-ia.md §3, consola-tutor.md
 * §2/§5, plan.md §5–6, notificaciones.md §4).
 *
 * Núcleo/composition root tsx-safe del módulo `coaching` (como
 * `reminder-job.ts` / `challenges.ts`): lo importan `coaching.ts` (app) y
 * `weekly-review-job.ts` (worker/CLI). La lógica pura vive en
 * `modules/coaching/domain/weekly-review.ts`; las tablas `coaching.*` se leen
 * aquí en el composition root y los ajustes del plan se aplican SIEMPRE por la
 * API de `planning` (guardas + recálculo de snapshots).
 *
 * Flujo del tick (worker; lunes locales):
 * 1. 00:30–: calcula señales de la semana revisada (lunes anterior a domingo),
 *    decide con `proposeWeeklyDecision`, aplica `weight` con planning, redacta
 *    con `weekly-review-v1` (solo con `llm_transfer` y LLM real; si no,
 *    plantillas) y guarda `WeeklyReview` `ready` (idempotente por learner y
 *    semana; no pisa `done`/`skipped`/`initial_assessment`).
 * 2. 08:00–: N-L11 "Your weekly review is ready" (app + push/email según
 *    preferencias; dedupe `N-L11:<user>:<week_start>`).
 *
 * Sin worker no hay revisión ni aviso. Disparo manual/QA:
 *   pnpm worker -- --weekly-reviews --once [--now ISO]
 * En el worker en primer plano: cola pg-boss `coaching.weekly-reviews`, cron
 * `*\/15 * * * *` (mismo patrón que N-L1; la hora local decide qué toca).
 *
 * Datos que NO existen todavía (se anotan, no se inventan):
 * - `planning.trajectories` / `TrajectoryStatusChanged`: no hay tabla/worker de
 *   CU-48 (H-704). H-611 calcula la brecha con `assessment.estimates` +
 *   `learner.profiles.exam_date` (fórmula puntuacion.md §5.1), exige dos
 *   revisiones semanales seguidas < −3 y guarda `signals.trajectory`; no emite
 *   la señal off_track de Progreso/N-L7.
 * - `mastery_snapshots` / `analytics.mastery_current`: no hay datos de mastery;
 *   `best_mastery_gain` = null y `best_subskill` = null; `best_skill` y `trend`
 *   se derivan de estimaciones/brecha (documentado en la nota H-611).
 * - Outbox/`PlanAdjustmentApplied`: no hay bus de eventos; el efecto es el
 *   snapshot de plan nuevo (versión+1) y `signals`/`plan_adjustment_id`.
 * - N-L2 "tu plan cambió" y la tarea de escritura de `assign` no se crean aquí
 *   (H-701/H-612); `assign` guarda decisión/motivo.
 * - Email de N-L11: usa SMTP de `EMAIL_SERVER_*` (mismo que Auth.js); sin SMTP
 *   el aviso sale solo por app/push.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import pg from 'pg';
import { pool as appPool } from './db/client';
import { recordAiUsage } from './ai';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { createNotificationsForPool } from './reminder-job';
import {
	ADJUSTMENT_WEEKS,
	adjustmentValidTo,
	addDays,
	buildWeeklyPromptData,
	buildWeeklyTemplateVars,
	criterionLabel,
	daysBetween,
	isWeeklyMessageToneSafe,
	localClock,
	normalizeWeeklyGoal,
	normalizeWeeklyNote,
	proposeWeeklyDecision,
	renderWeeklyTemplateMessage,
	reviewedWeekStart,
	skillLabel,
	WEEKLY_GOAL_MAX_LENGTH,
	WEEKLY_NOTE_MAX_LENGTH,
	type Skill,
	type WeeklyMessageAdjustment,
	type WeeklyMessageTemplate,
	type WeeklyProposal,
	type TrajectorySkillSignal,
	type WeeklySignals
} from './modules/coaching/domain/weekly-review';
import { computeTrajectoryStep } from '../shared/trajectory';

export {
	NL11_ACTION_HREF,
	NL11_ACTION_LABEL,
	NL11_BODY,
	NL11_TEMPLATE,
	NL11_TITLE,
	WEEKLY_GOAL_MAX_LENGTH,
	WEEKLY_NOTE_MAX_LENGTH,
	adjustmentValidTo,
	buildWeeklyPromptData,
	buildWeeklyTemplateVars,
	normalizeWeeklyGoal,
	normalizeWeeklyNote,
	proposeWeeklyDecision,
	reviewedWeekStart,
	skillLabel
} from './modules/coaching/domain/weekly-review';
export type {
	WeeklyDecision,
	WeeklyProposal,
	WeeklySignals,
	TrajectorySkillSignal
} from './modules/coaching/domain/weekly-review';

/** Mínimo del snapshot de plan que usa la revisión semanal (evita importar el root de planning). */
export interface WeeklyPlanSnapshot {
	inputs: { profile: { sessionsPerWeek: number } };
	writingGenre: string;
}

/** API de planning que necesita la revisión semanal; la app usa getPlanning() y el worker un adaptador tsx-safe. */
export interface WeeklyPlanningApi {
	ensureProvisionalPlan(learnerId: string): Promise<WeeklyPlanSnapshot | null>;
	proposeWeightAdjustment(
		learnerId: string,
		skill: Skill,
		deltaPoints?: number
	): Promise<{ ok: boolean; targetWeightPercent: number | null; deltaPoints: number }>;
	applyPlanAdjustment(
		learnerId: string,
		input: {
			kind: 'weight';
			skill: Skill;
			weightPercent: number;
			reason: string;
			validFrom: string;
			validTo: string;
		}
	): Promise<{ adjustment: { id: string; params: Record<string, unknown> } }>;
	/**
	 * H-701/RN-32: marca vencidos y recalcula la semana siguiente. Opcional para
	 * no romper dobles de H-611; el servicio real y `coaching-planning` lo traen.
	 */
	expirePlanAdjustments?(
		learnerId: string,
		today?: string
	): Promise<{ expired: unknown[] }>;
}

export const WEEKLY_REVIEW_QUEUE = 'coaching.weekly-reviews';
/** Cada 15 min; la hora local del aprendiz decide si toca generar (00:30) o avisar (08:00). */
export const WEEKLY_REVIEW_CRON = '*/15 * * * *';
export const WEEKLY_REVIEW_LLM_PURPOSE = 'weekly_review' as const;
export const WEEKLY_REVIEW_PROMPT_VERSION = 'weekly-review-v1';
const ADHERENCE_MIN_DAYS = 3;

const SKILLS: readonly Skill[] = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'];

type Pool = pg.Pool;

function round1(value: number): number {
	return Math.round(value * 10) / 10;
}

/* ------------------------------------------------------------------ */
/* Señales (datos existentes; se documenta lo que falta)              */
/* ------------------------------------------------------------------ */

interface EstimateRow {
	skill: Skill;
	mean: string | number;
	lo: string | number;
	hi: string | number;
	provisional: boolean;
	source: string;
	computed_at: Date;
}

interface PreviousReviewRow {
	week_start: string;
	mode: string;
	student_note: string | null;
	signals: unknown;
}

interface AdjustmentRow {
	id: string;
	kind: string;
	skill: Skill | null;
	params: unknown;
	reason: string;
	valid_from: string;
	valid_to: string | null;
	status: string;
}

function parseJson(value: unknown): Record<string, unknown> {
	if (value && typeof value === 'object') return value as Record<string, unknown>;
	if (typeof value === 'string') {
		try {
			const parsed: unknown = JSON.parse(value);
			return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
		} catch {
			return {};
		}
	}
	return {};
}

function previousTrajectory(previous: PreviousReviewRow | null): {
	gaps: Map<Skill, { gap: number | null; consecutive: number }>;
} {
	const gaps = new Map<Skill, { gap: number | null; consecutive: number }>();
	if (!previous) return { gaps };
	const signals = parseJson(previous.signals);
	const trajectory = Array.isArray(signals.trajectory) ? signals.trajectory : [];
	for (const raw of trajectory) {
		if (!raw || typeof raw !== 'object') continue;
		const item = raw as Record<string, unknown>;
		const skill = item.skill;
		if (typeof skill !== 'string' || !SKILLS.includes(skill as Skill)) continue;
		gaps.set(skill as Skill, {
			gap: typeof item.gap === 'number' && Number.isFinite(item.gap) ? item.gap : null,
			consecutive:
				typeof item.consecutiveBelow === 'number' && Number.isFinite(item.consecutiveBelow)
					? item.consecutiveBelow
					: 0
		});
	}
	return { gaps };
}

/**
 * Señales de la semana revisada. Solo lee tablas existentes por API/SQL del
 * composition root; no recalcula estimaciones ni inventa mastery/trayectoria.
 */
async function loadSignals(params: {
	pool: Pool;
	learnerId: string;
	now: Date;
	weekStart: string;
	timezone: string;
	plan: WeeklyPlanSnapshot;
}): Promise<WeeklySignals> {
	const { pool, learnerId, now, weekStart, timezone, plan } = params;
	const localDay = localClock(now, timezone).localDay;
	const weekEnd = addDays(weekStart, 7);

	const [estimatesRes, basesRes, prevRes, sessionRes, lastSessionRes, productionRes, challengesRes, adjustmentsRes] =
		await Promise.all([
			pool.query<EstimateRow>(
				`select distinct on (skill) skill, mean, lo, hi, provisional, source, computed_at
				   from assessment.estimates
				  where learner_id = $1
				  order by skill, computed_at desc`,
				[learnerId]
			),
			pool.query<EstimateRow>(
				`select distinct on (skill) skill, mean, lo, hi, provisional, source, computed_at
				   from assessment.estimates
				  where learner_id = $1 and provisional = false
				  order by skill, computed_at asc`,
				[learnerId]
			),
			pool.query<PreviousReviewRow>(
				`select week_start::text as week_start, mode, student_note, signals
				   from coaching.weekly_reviews
				  where learner_id = $1 and week_start < $2
				  order by week_start desc, created_at desc
				  limit 1`,
				[learnerId, weekStart]
			),
			pool.query<{ done: number; days: number }>(
				`select
				    count(*) filter (where closed_at is not null or review_finished_at is not null)::int as done,
				    count(distinct local_day) filter (where closed_at is not null or review_finished_at is not null)::int as days
				   from planning.practice_sessions
				  where learner_id = $1 and local_day >= $2::date and local_day < $3::date`,
				[learnerId, weekStart, weekEnd]
			),
			pool.query<{ local_day: string }>(
				`select local_day::text as local_day
				   from planning.practice_sessions
				  where learner_id = $1 and (closed_at is not null or review_finished_at is not null)
				  order by local_day desc
				  limit 1`,
				[learnerId]
			),
			pool.query<{ n: number }>(
				`select count(*)::int as n
				   from learner.attempts
				  where learner_id = $1
				    and (occurred_at at time zone $2)::date >= $3::date
				    and (occurred_at at time zone $2)::date < $4::date
				    and (activity_type in ('writing', 'speaking') or family = 'free_production')`,
				[learnerId, timezone, weekStart, weekEnd]
			),
			pool.query<{ id: string; criterion: string }>(
				`select id, criterion
				   from assessment.challenges
				  where learner_id = $1
				    and status in ('queued', 'running', 'panel_queued', 'panel_running')
				  order by created_at desc`,
				[learnerId]
			),
			pool.query<AdjustmentRow>(
				`select id, kind, skill, params, reason, valid_from::text as valid_from, valid_to::text as valid_to, status
				   from planning.plan_adjustments
				  where learner_id = $1 and status = 'active'
				    and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
				  order by created_at`,
				[learnerId, localDay]
			)
		]);

	const current = new Map<Skill, EstimateRow>();
	for (const row of estimatesRes.rows) current.set(row.skill, row);
	const base = new Map<Skill, EstimateRow>();
	for (const row of basesRes.rows) base.set(row.skill, row);

	const previous = prevRes.rows[0] ?? null;
	const prev = previousTrajectory(previous);
	const hasStudentNote = Boolean(previous?.student_note && previous.student_note.trim().length > 0);

	const examDate = await profileExamDate(pool, learnerId);
	const trajectory: TrajectorySkillSignal[] = SKILLS.map((skill) => {
		const nowEstimate = current.get(skill) ?? null;
		const baseEstimate = base.get(skill) ?? null;
		const estimate = nowEstimate ? round1(Number(nowEstimate.mean)) : null;
		const provisional = nowEstimate?.provisional ?? true;
		const prevEntry = prev.gaps.get(skill) ?? null;
		const baseDay = baseEstimate ? localClock(baseEstimate.computed_at, timezone).localDay : null;
		const targetDay = baseDay ? (examDate ?? addDays(baseDay, 52 * 7)) : null;
		// H-704: fórmula/umbral compartidos con Progreso (src/lib/shared/trajectory.ts).
		const step = computeTrajectoryStep({
			mean: nowEstimate ? Number(nowEstimate.mean) : null,
			baseMean: baseEstimate ? Number(baseEstimate.mean) : null,
			baseDay,
			targetDay,
			today: localDay,
			provisional,
			previous: prevEntry
				? { gap: prevEntry.gap, consecutiveBelow: prevEntry.consecutive }
				: null
		});
		const path = step.path;
		const gap = step.gap;
		const consecutiveBelow = step.consecutiveBelow;
		const offTrack = step.offTrack;
		const trend: TrajectorySkillSignal['trend'] = step.trend;
		return {
			skill,
			estimate,
			path,
			gap,
			trend,
			provisional,
			consecutiveBelow,
			offTrack
		};
	});

	const ranked = [...trajectory].sort((a, b) => {
		const ag = a.gap ?? Number.NEGATIVE_INFINITY;
		const bg = b.gap ?? Number.NEGATIVE_INFINITY;
		if (a.gap !== null && b.gap === null) return -1;
		if (a.gap === null && b.gap !== null) return 1;
		if (ag !== bg) return bg - ag;
		return (b.estimate ?? 0) - (a.estimate ?? 0);
	});
	const bestSkill = ranked[0]?.estimate !== null && ranked[0]?.estimate !== undefined ? ranked[0].skill : null;

	const lastSessionDay = lastSessionRes.rows[0]?.local_day ?? null;
	const daysSinceLastSession =
		lastSessionDay === null ? null : Math.max(0, daysBetween(lastSessionDay, localDay));
	const inactive = daysSinceLastSession !== null && daysSinceLastSession >= 5;

	const sessionsDone = sessionRes.rows[0]?.done ?? 0;
	const daysWithSession = sessionRes.rows[0]?.days ?? 0;
	const sessionsPlanned = plan.inputs.profile.sessionsPerWeek;
	const activeAdjustments = adjustmentsRes.rows.map((row) => ({
		id: row.id,
		kind: row.kind,
		skill: row.skill,
		validTo: row.valid_to,
		params: parseJson(row.params)
	}));
	const expiringAdjustments = activeAdjustments
		.filter(
			(row): row is (typeof activeAdjustments)[number] & { validTo: string } =>
				row.validTo !== null && row.validTo >= localDay && row.validTo <= addDays(localDay, 7)
		)
		.map((row) => ({
			id: row.id,
			kind: row.kind,
			skill: row.skill,
			validTo: row.validTo,
			daysLeft: Math.max(0, daysBetween(localDay, row.validTo))
		}));
	const productions = productionRes.rows[0]?.n ?? 0;
	const openChallenges = challengesRes.rows.map((row) => ({
		id: row.id,
		criterion: row.criterion,
		label: criterionLabel(row.criterion)
	}));

	return {
		weekStart,
		computedAt: now.toISOString(),
		timezone,
		sessionsDone,
		sessionsPlanned,
		daysWithSession,
		adherenceLow: daysWithSession < ADHERENCE_MIN_DAYS,
		inactive,
		daysSinceLastSession,
		productions,
		noProduction: productions === 0,
		openChallenges,
		expiringAdjustments,
		activeAdjustments,
		trajectory,
		offTrack: trajectory
			.filter(
				(item): item is TrajectorySkillSignal & { gap: number } =>
					item.offTrack && item.gap !== null
			)
			.map((item) => ({ skill: item.skill, gap: item.gap, weeks: item.consecutiveBelow })),
		hasStudentNote,
		writingGenre: plan.writingGenre,
		bestSkill
	};
}

async function profileExamDate(pool: Pool, learnerId: string): Promise<string | null> {
	const rows = await pool.query<{ exam_date: string | null }>(
		`select exam_date::text as exam_date from learner.profiles where learner_id = $1`,
		[learnerId]
	);
	return rows.rows[0]?.exam_date ?? null;
}

/* ------------------------------------------------------------------ */
/* Mensaje: LLM (weekly-review-v1) con respaldo de plantillas         */
/* ------------------------------------------------------------------ */

const WeeklyMessageOutput = z.object({
	schema_version: z.literal('weekly-review-v1'),
	went_well: z.string().trim().min(1).max(200),
	this_week: z.string().trim().min(1).max(280),
	goal: z.string().trim().min(1).max(140)
});
type WeeklyMessageOutput = z.infer<typeof WeeklyMessageOutput>;

interface WeeklyTemplateFile extends WeeklyMessageTemplate {
	version: string;
	status: string;
}

function contentPath(relative: string): string {
	const fromCwd = path.resolve(process.cwd(), 'content', relative);
	if (fs.existsSync(fromCwd)) return fromCwd;
	// Worker/CLI lanzado desde otro cwd: resolver relativo al repo.
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../content', relative);
}

function loadWeeklyPrompt(): { prompt: string; temperature: number } {
	const raw = fs.readFileSync(contentPath('prompts/weekly-review-v1.md'), 'utf8');
	const temperatureMatch = /temperature:\s*([0-9.]+)/.exec(raw);
	const temperature = temperatureMatch ? Number(temperatureMatch[1]) : 0.5;
	return { prompt: raw, temperature: Number.isFinite(temperature) ? temperature : 0.5 };
}

function loadWeeklyTemplate(): WeeklyTemplateFile {
	const raw = fs.readFileSync(contentPath('notifications/weekly-review.yaml'), 'utf8');
	const parsed = parseYaml(raw) as Partial<WeeklyTemplateFile> | null;
	if (!parsed || !Array.isArray(parsed.went_well) || !parsed.this_week || !Array.isArray(parsed.goal)) {
		throw new Error('weekly-review.yaml inválido');
	}
	return parsed as WeeklyTemplateFile;
}

async function hasLlmConsent(pool: Pool, learnerId: string): Promise<boolean> {
	const rows = await pool.query<{ active: number }>(
		`select 1 as active from identity.consents
		  where user_id = $1 and kind = 'llm_transfer' and revoked_at is null
		  limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

async function recordWeeklyUsage(input: {
	learnerId: string;
	provider: 'fake' | 'deepseek';
	model: string;
	usage: { promptTokens: number; completionTokens: number; totalTokens: number };
	latencyMs: number;
	attempts: number;
	at: Date;
	status: 'ok' | 'error';
	errorCode: string | null;
}): Promise<void> {
	await recordAiUsage({
		learnerId: input.learnerId,
		purpose: 'weekly_review',
		provider: input.provider,
		model: input.model,
		promptVersion: WEEKLY_REVIEW_PROMPT_VERSION,
		rubricVersion: null,
		promptTokens: input.usage.promptTokens,
		completionTokens: input.usage.completionTokens,
		totalTokens: input.usage.totalTokens,
		costUsd:
			input.status === 'ok'
				? estimateLlmCostUsd({
						provider: input.provider,
						model: input.model,
						promptTokens: input.usage.promptTokens,
						completionTokens: input.usage.completionTokens,
						at: input.at
					})
				: 0,
		latencyMs: input.latencyMs,
		attempts: input.attempts,
		status: input.status,
		errorCode: input.errorCode,
		at: input.at
	}).catch(() => undefined);
}

/**
 * Redacta el mensaje. Solo llama al LLM si hay `llm_transfer` y el LLM es real
 * (`AI_MODE=real`); recibe datos agregados (sin nota ni textos). Dos intentos;
 * si falla/valida mal, cae a `weekly-review.yaml`. Sin consentimiento, plantilla.
 */
async function buildMessage(params: {
	pool: Pool;
	learnerId: string;
	signals: WeeklySignals;
	proposal: WeeklyProposal;
	adjustment: WeeklyMessageAdjustment | null;
}): Promise<{ message: string; messageSource: 'llm' | 'template' }> {
	const { pool, learnerId, signals, proposal, adjustment } = params;
	const template = loadWeeklyTemplate();
	const vars = buildWeeklyTemplateVars({
		signals,
		proposal,
		appliedDeltaPoints: adjustment?.deltaPoints ?? null
	});
	const templateMessage = renderWeeklyTemplateMessage(template, vars, proposal);
	const fallback = (): { message: string; messageSource: 'template' } => {
		if (!isWeeklyMessageToneSafe(templateMessage)) {
			throw new Error('weekly-review.yaml: mensaje con tono prohibido');
		}
		return { message: templateMessage, messageSource: 'template' };
	};

	const consent = await hasLlmConsent(pool, learnerId);
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	if (!consent || fake) return fallback();

	const prompt = loadWeeklyPrompt();
	const data = buildWeeklyPromptData({
		weekStart: signals.weekStart,
		signals,
		proposal,
		appliedAdjustment: adjustment
	});
	const renderedPrompt = prompt.prompt.replace('{{data}}', JSON.stringify(data, null, 2));
	const client = createDeepSeekClient({ config });
	for (let attempt = 1; attempt <= 2; attempt += 1) {
		const at = new Date();
		try {
			const result = await client.completeJson<WeeklyMessageOutput>({
				purpose: 'weekly_review',
				messages: [
					{
						role: 'system',
						content:
							'You are a warm, honest AI tutor. Reply only with JSON matching the weekly-review-v1 schema.'
					},
					{ role: 'user', content: renderedPrompt }
				],
				temperature: prompt.temperature,
				timeoutMs: 20_000,
				maxRetries: 0,
				maxInvalidRetries: 0,
				validate: (raw) => {
					const parsed = WeeklyMessageOutput.safeParse(raw);
					if (!parsed.success) {
						return { ok: false, issues: parsed.error.issues.map((issue) => issue.message) };
					}
					return { ok: true, value: parsed.data };
				}
			});
			await recordWeeklyUsage({
				learnerId,
				provider: result.provider,
				model: result.model,
				usage: result.usage,
				latencyMs: result.latencyMs,
				attempts: result.attempts,
				at,
				status: 'ok',
				errorCode: null
			});
			const message = `${result.data.went_well.trim()} ${result.data.this_week.trim()} ${result.data.goal.trim()}`.replace(/\s+/g, ' ');
			if (!isWeeklyMessageToneSafe(message)) return fallback();
			return { message, messageSource: 'llm' };
		} catch {
			await recordWeeklyUsage({
				learnerId,
				provider: 'deepseek',
				model: config.model,
				usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
				latencyMs: 0,
				attempts: 1,
				at,
				status: 'error',
				errorCode: 'weekly_review_invalid'
			});
		}
	}
	return fallback();
}

/* ------------------------------------------------------------------ */
/* Persistencia de coaching.weekly_reviews                            */
/* ------------------------------------------------------------------ */

interface ReviewRow {
	id: string;
	week_start: string;
	decision: string;
	decision_reason: string | null;
	plan_adjustment_id: string | null;
	message: string;
	message_source: string;
	student_note: string | null;
	student_goal: string | null;
	status: string;
	no_production: boolean;
	created_at: Date;
	opened_at: Date | null;
	completed_at: Date | null;
	mode: string;
	signals: unknown;
}

const REVIEW_COLUMNS = `id, week_start::text as week_start, decision, decision_reason, plan_adjustment_id,
	message, message_source, student_note, student_goal, status, no_production, created_at, opened_at, completed_at, mode, signals`;

async function findReview(
	pool: Pool,
	learnerId: string,
	weekStart: string
): Promise<ReviewRow | null> {
	const rows = await pool.query<ReviewRow>(
		`select ${REVIEW_COLUMNS} from coaching.weekly_reviews where learner_id = $1 and week_start = $2`,
		[learnerId, weekStart]
	);
	return rows.rows[0] ?? null;
}

async function findLatestReview(pool: Pool, learnerId: string): Promise<ReviewRow | null> {
	const rows = await pool.query<ReviewRow>(
		`select ${REVIEW_COLUMNS} from coaching.weekly_reviews
		  where learner_id = $1 order by week_start desc, created_at desc limit 1`,
		[learnerId]
	);
	return rows.rows[0] ?? null;
}

export interface WeeklyReviewAdjustmentView {
	id: string;
	kind: string;
	skill: Skill | null;
	weightPercent: number | null;
	deltaPoints: number | null;
	weeks: number | null;
	reason: string;
	validFrom: string;
	validTo: string | null;
	status: string;
}

export interface WeeklyReviewView {
	id: string;
	weekStart: string;
	mode: string;
	status: string;
	decision: string;
	decisionReason: string | null;
	message: string;
	messageSource: string;
	noProduction: boolean;
	signals: WeeklySignals | Record<string, unknown>;
	studentNote: string | null;
	/** H-612 · meta elegida por el estudiante para la semana siguiente (0038). */
	studentGoal: string | null;
	createdAt: string;
	openedAt: string | null;
	completedAt: string | null;
	/** Cambio de plan aplicado esta semana (motivo, vigencia, delta) o null. */
	adjustment: WeeklyReviewAdjustmentView | null;
}

function toReviewView(row: ReviewRow, adjustment: AdjustmentRow | null): WeeklyReviewView {
	const params = adjustment ? parseJson(adjustment.params) : {};
	return {
		id: row.id,
		weekStart: row.week_start,
		mode: row.mode,
		status: row.status,
		decision: row.decision,
		decisionReason: row.decision_reason,
		message: row.message,
		messageSource: row.message_source,
		noProduction: row.no_production,
		signals: parseJson(row.signals),
		studentNote: row.student_note,
		studentGoal: row.student_goal,
		createdAt: row.created_at.toISOString(),
		openedAt: row.opened_at ? row.opened_at.toISOString() : null,
		completedAt: row.completed_at ? row.completed_at.toISOString() : null,
		adjustment: adjustment
			? {
					id: adjustment.id,
					kind: adjustment.kind,
					skill: adjustment.skill,
					weightPercent:
						typeof params.weightPercent === 'number' ? params.weightPercent : null,
					deltaPoints: typeof params.deltaPoints === 'number' ? params.deltaPoints : null,
					weeks: typeof params.weeks === 'number' ? params.weeks : null,
					reason: adjustment.reason,
					validFrom: adjustment.valid_from,
					validTo: adjustment.valid_to,
					status: adjustment.status
				}
			: null
	};
}

async function loadAdjustment(pool: Pool, id: string | null): Promise<AdjustmentRow | null> {
	if (!id) return null;
	const rows = await pool.query<AdjustmentRow>(
		`select id, kind, skill, params, reason, valid_from::text as valid_from, valid_to::text as valid_to, status
		   from planning.plan_adjustments where id = $1`,
		[id]
	);
	return rows.rows[0] ?? null;
}

/**
 * H-612 · API de lectura de la revisión. Sin args de semana devuelve la última
 * (puede ser `initial_assessment` de H-404). Incluye resumen/mensaje, decisión
 * y motivo, cambio de plan, señales y estado; el alumno no puede rechazar el
 * ajuste (se aplica siempre). La nota y la autoevaluación las escribe H-612.
 */
export interface LatestTrajectoryReview {
	weekStart: string;
	signals: WeeklySignals;
}

/**
 * H-704 · última revisión SEMANAL con `signals.trajectory` de H-611. Progreso
 * lee de aquí la alerta Off trajectory (mismo cálculo/umbral que la revisión
 * semanal; no recalcula una revisión extra). Devuelve null si aún no hay una
 * revisión semanal con trayectoria (p. ej. solo la inicial de H-404).
 */
export async function getLatestTrajectoryReview(
	learnerId: string,
	pool: Pool = appPool
): Promise<LatestTrajectoryReview | null> {
	const rows = await pool.query<{ week_start: string; signals: unknown }>(
		`select week_start::text as week_start, signals
		   from coaching.weekly_reviews
		  where learner_id = $1
		    and mode = 'weekly'
		    and jsonb_typeof(signals->'trajectory') = 'array'
		  order by week_start desc, created_at desc
		  limit 1`,
		[learnerId]
	);
	const row = rows.rows[0];
	if (!row) return null;
	const signals = parseJson(row.signals) as unknown as WeeklySignals;
	if (!Array.isArray(signals.trajectory)) return null;
	return { weekStart: row.week_start, signals };
}

export async function getLatestWeeklyReviewView(
	learnerId: string,
	pool: Pool = appPool
): Promise<WeeklyReviewView | null> {
	const row = await findLatestReview(pool, learnerId);
	if (!row) return null;
	return toReviewView(row, await loadAdjustment(pool, row.plan_adjustment_id));
}

export async function getWeeklyReviewView(
	learnerId: string,
	weekStart: string,
	pool: Pool = appPool
): Promise<WeeklyReviewView | null> {
	const row = await findReview(pool, learnerId, weekStart);
	if (!row) return null;
	return toReviewView(row, await loadAdjustment(pool, row.plan_adjustment_id));
}

/* ------------------------------------------------------------------ */
/* H-612 · Acciones del estudiante (abrir, meta/nota, terminar)       */
/* ------------------------------------------------------------------ */

export type WeeklyReviewActionErrorCode =
	| 'review_not_found'
	| 'review_stale'
	| 'review_closed'
	| 'goal_too_long'
	| 'note_too_long';

/** Error de validación/estado de las acciones del estudiante sobre la revisión. */
export class WeeklyReviewActionError extends Error {
	readonly code: WeeklyReviewActionErrorCode;
	readonly status: number;

	constructor(code: WeeklyReviewActionErrorCode, status = 400) {
		super(code);
		this.name = 'WeeklyReviewActionError';
		this.code = code;
		this.status = status;
	}
}

export interface WeeklyReviewActionOptions {
	now?: Date;
	pool?: Pool;
}

export interface WeeklyReviewResponseInput {
	reviewId: string;
	studentGoal?: string | null;
	studentNote?: string | null;
}

const REVIEW_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function findReviewById(
	pool: Pool,
	learnerId: string,
	reviewId: string
): Promise<ReviewRow | null> {
	if (!REVIEW_UUID_PATTERN.test(reviewId)) return null;
	const rows = await pool.query<ReviewRow>(
		`select ${REVIEW_COLUMNS} from coaching.weekly_reviews where learner_id = $1 and id = $2`,
		[learnerId, reviewId]
	);
	return rows.rows[0] ?? null;
}

/**
 * Si el UPDATE con guarda de "última revisión" no tocó filas, explica por qué:
 * no existe / no es del alumno, ya no es la última (otra semana la sustituyó) o
 * está cerrada (`skipped`). Nunca actualiza una revisión de otra semana.
 */
async function throwWeeklyReviewActionError(
	pool: Pool,
	learnerId: string,
	reviewId: string
): Promise<never> {
	const row = await findReviewById(pool, learnerId, reviewId);
	if (!row) throw new WeeklyReviewActionError('review_not_found', 404);
	const latest = await findLatestReview(pool, learnerId);
	if (!latest || latest.id !== row.id) throw new WeeklyReviewActionError('review_stale', 409);
	throw new WeeklyReviewActionError('review_closed', 409);
}

function normalizeResponse(input: WeeklyReviewResponseInput): {
	reviewId: string;
	studentGoal: string | null;
	studentNote: string | null;
} {
	const reviewId = typeof input.reviewId === 'string' ? input.reviewId.trim() : '';
	if (!REVIEW_UUID_PATTERN.test(reviewId)) {
		throw new WeeklyReviewActionError('review_not_found', 404);
	}
	const studentGoal = normalizeWeeklyGoal(input.studentGoal);
	if (studentGoal && studentGoal.length > WEEKLY_GOAL_MAX_LENGTH) {
		throw new WeeklyReviewActionError('goal_too_long', 400);
	}
	const studentNote = normalizeWeeklyNote(input.studentNote);
	if (studentNote && studentNote.length > WEEKLY_NOTE_MAX_LENGTH) {
		throw new WeeklyReviewActionError('note_too_long', 400);
	}
	return { reviewId, studentGoal, studentNote };
}

async function viewAfterAction(
	pool: Pool,
	learnerId: string,
	weekStart: string
): Promise<WeeklyReviewView> {
	const row = await findReview(pool, learnerId, weekStart);
	if (!row) throw new WeeklyReviewActionError('review_not_found', 404);
	return toReviewView(row, await loadAdjustment(pool, row.plan_adjustment_id));
}

/**
 * H-612 · abre la última revisión (incluida la `initial_assessment` de H-404):
 * marca `opened_at` la primera vez si está `ready`/`done`; `skipped` no se
 * reabre. Devuelve la vista actualizada o `null` si aún no hay revisión.
 */
export async function openLatestWeeklyReview(
	learnerId: string,
	options: WeeklyReviewActionOptions = {}
): Promise<WeeklyReviewView | null> {
	const pool = options.pool ?? appPool;
	const now = options.now ?? new Date();
	const row = await findLatestReview(pool, learnerId);
	if (!row) return null;
	if (row.status === 'ready' || row.status === 'done') {
		await pool.query(
			`update coaching.weekly_reviews
			    set opened_at = coalesce(opened_at, $3)
			  where id = $1 and learner_id = $2 and status in ('ready', 'done')`,
			[row.id, learnerId, now]
		);
	}
	return getLatestWeeklyReviewView(learnerId, pool);
}

/**
 * H-612 · guarda meta/nota sin cerrar la revisión (`ready` sigue `ready`;
 * `done` sigue `done` y conserva `completed_at`). Solo actualiza la última
 * revisión del alumno: si otra semana la sustituyó → `review_stale` (409);
 * `skipped` → `review_closed` (409). Idempotente.
 */
export async function saveWeeklyReviewResponse(
	learnerId: string,
	input: WeeklyReviewResponseInput,
	options: WeeklyReviewActionOptions = {}
): Promise<WeeklyReviewView> {
	const pool = options.pool ?? appPool;
	const now = options.now ?? new Date();
	const { reviewId, studentGoal, studentNote } = normalizeResponse(input);
	const result = await pool.query<{ week_start: string }>(
		`update coaching.weekly_reviews
		    set student_goal = $3,
		        student_note = $4,
		        opened_at = coalesce(opened_at, $5)
		  where id = $1
		    and learner_id = $2
		    and status in ('ready', 'done')
		    and id = (
		      select id from coaching.weekly_reviews
		       where learner_id = $2
		       order by week_start desc, created_at desc
		       limit 1
		    )
		  returning week_start::text as week_start`,
		[reviewId, learnerId, studentGoal, studentNote, now]
	);
	const updated = result.rows[0];
	if (!updated) await throwWeeklyReviewActionError(pool, learnerId, reviewId);
	return viewAfterAction(pool, learnerId, updated.week_start);
}

/**
 * H-612 · termina la revisión: guarda meta/nota, pasa `ready` → `done` y fija
 * `completed_at` (y `opened_at` si faltaba). Si ya estaba `done`, actualiza
 * meta/nota y conserva el `completed_at` original. Idempotente; misma guarda
 * de "última revisión" y mismo rechazo de `skipped` que el guardado.
 */
export async function completeWeeklyReview(
	learnerId: string,
	input: WeeklyReviewResponseInput,
	options: WeeklyReviewActionOptions = {}
): Promise<WeeklyReviewView> {
	const pool = options.pool ?? appPool;
	const now = options.now ?? new Date();
	const { reviewId, studentGoal, studentNote } = normalizeResponse(input);
	const result = await pool.query<{ week_start: string }>(
		`update coaching.weekly_reviews
		    set student_goal = $3,
		        student_note = $4,
		        opened_at = coalesce(opened_at, $5),
		        status = 'done',
		        completed_at = coalesce(completed_at, $5)
		  where id = $1
		    and learner_id = $2
		    and status in ('ready', 'done')
		    and id = (
		      select id from coaching.weekly_reviews
		       where learner_id = $2
		       order by week_start desc, created_at desc
		       limit 1
		    )
		  returning week_start::text as week_start`,
		[reviewId, learnerId, studentGoal, studentNote, now]
	);
	const updated = result.rows[0];
	if (!updated) await throwWeeklyReviewActionError(pool, learnerId, reviewId);
	return viewAfterAction(pool, learnerId, updated.week_start);
}

/* ------------------------------------------------------------------ */
/* Generación de una revisión                                         */
/* ------------------------------------------------------------------ */

interface GenerationResult {
	created: boolean;
	existing: boolean;
	skippedExistingInitial?: boolean;
	reviewId: string | null;
	decision: string | null;
	adjustmentId: string | null;
	messageSource: string | null;
	weekStart: string;
}

async function generateOne(params: {
	pool: Pool;
	learnerId: string;
	now: Date;
	timezone: string;
	weekStart: string;
	plan: WeeklyPlanSnapshot;
	planning: WeeklyPlanningApi;
}): Promise<GenerationResult> {
	const { pool, learnerId, now, timezone, weekStart, plan, planning } = params;
	const existing = await findReview(pool, learnerId, weekStart);
	if (existing) {
		return {
			created: false,
			existing: true,
			skippedExistingInitial: existing.mode === 'initial_assessment',
			reviewId: existing.id,
			decision: existing.decision,
			adjustmentId: existing.plan_adjustment_id,
			messageSource: existing.message_source,
			weekStart
		};
	}
	const signals = await loadSignals({ pool, learnerId, now, weekStart, timezone, plan });
	let proposal = proposeWeeklyDecision(signals);
	const localDay = localClock(now, timezone).localDay;
	let adjustmentForMessage: WeeklyMessageAdjustment | null = null;
	let appliedAdjustmentId: string | null = null;

	if (proposal.decision === 'adjust' && proposal.adjustment) {
		const skill = proposal.adjustment.skill;
		const proposalWeight = await planning.proposeWeightAdjustment(learnerId, skill, 10);
		if (proposalWeight.ok && proposalWeight.targetWeightPercent !== null) {
			try {
				const applied = await planning.applyPlanAdjustment(learnerId, {
					kind: 'weight',
					skill,
					weightPercent: proposalWeight.targetWeightPercent,
					reason: proposal.reason,
					validFrom: localDay,
					validTo: adjustmentValidTo(localDay, ADJUSTMENT_WEEKS)
				});
				appliedAdjustmentId = applied.adjustment.id;
				const delta = applied.adjustment.params?.deltaPoints;
				adjustmentForMessage = {
					kind: 'weight',
					skill,
					deltaPoints:
						typeof delta === 'number' && Number.isFinite(delta)
							? delta
							: proposalWeight.deltaPoints,
					weeks: ADJUSTMENT_WEEKS
				};
			} catch (error) {
				const code = (error as { code?: unknown })?.code;
				if (code !== 'adjustment_invalid') throw error;
			}
		}
		if (!adjustmentForMessage) {
			// La guarda no permite subir el peso (o el ajuste no cabe): keep explicado.
			proposal = {
				decision: 'keep',
				rule: 2,
				reason: `${skillLabel(skill)} is below its path, but your plan can't give it more time without breaking the balance.`
			};
		}
	}

	const message = await buildMessage({
		pool,
		learnerId,
		signals,
		proposal,
		adjustment: adjustmentForMessage
	});
	const reviewId = randomUUID();
	const inserted = await pool.query<{ id: string }>(
		`insert into coaching.weekly_reviews
		 (id, learner_id, week_start, decision, decision_reason, plan_adjustment_id, message,
		  message_source, student_note, status, no_production, created_at, opened_at, completed_at,
		  mode, signals)
		 values ($1,$2,$3::date,$4,$5,$6,$7,$8,null,'ready',$9,$10,null,null,'weekly',$11::jsonb)
		 on conflict (learner_id, week_start) do nothing
		 returning id`,
		[
			reviewId,
			learnerId,
			weekStart,
			proposal.decision,
			proposal.reason,
			appliedAdjustmentId,
			message.message,
			message.messageSource,
			signals.noProduction,
			now,
			JSON.stringify(signals)
		]
	);
	if (inserted.rows.length === 0) {
		// Carrera con otro tick: no pisar la existente (done/skipped/initial).
		const raced = await findReview(pool, learnerId, weekStart);
		return {
			created: false,
			existing: true,
			reviewId: raced?.id ?? null,
			decision: raced?.decision ?? null,
			adjustmentId: raced?.plan_adjustment_id ?? null,
			messageSource: raced?.message_source ?? null,
			weekStart
		};
	}
	// RN-83: la revisión semanal anterior sin abrir pasa a skipped; su ajuste
	// se mantiene (el plan no se toca). La initial_assessment de H-404 no se toca.
	await pool.query(
		`update coaching.weekly_reviews
		    set status = 'skipped'
		  where learner_id = $1 and mode = 'weekly' and status = 'ready' and week_start < $2::date`,
		[learnerId, weekStart]
	);
	return {
		created: true,
		existing: false,
		reviewId,
		decision: proposal.decision,
		adjustmentId: appliedAdjustmentId,
		messageSource: message.messageSource,
		weekStart
	};
}

/* ------------------------------------------------------------------ */
/* Tick: generación (00:30) + N-L11 (08:00)                           */
/* ------------------------------------------------------------------ */

export interface WeeklyReviewTickSummary {
	now: string;
	scanned: number;
	due: number;
	generated: number;
	existing: number;
	skippedNoPlan: number;
	failed: number;
	notificationsCreated: number;
	notificationsDeduped: number;
	pushSent: number;
	pushFailed: number;
	emailSent: number;
	emailFailed: number;
}

interface RecipientRow {
	id: string;
	timezone: string;
}

async function listRecipients(pool: Pool): Promise<RecipientRow[]> {
	const rows = await pool.query<RecipientRow>(
		`select u.id, coalesce(p.timezone, 'America/Bogota') as timezone
		   from identity.users u
		   join identity.user_roles r on r.user_id = u.id and r.role = 'learner'
		   left join learner.profiles p on p.learner_id = u.id
		  where u.status = 'active'
		  order by u.id`
	);
	return rows.rows;
}

/**
 * Un tick del worker (cada 15 min) para la hora `now`. Idempotente por semana:
 * - lunes local ≥ 00:30: genera la revisión de la semana revisada si no existe;
 * - lunes local ≥ 08:00: manda N-L11 de la revisión `ready` de esa semana.
 * Sin PII en el resumen.
 */
export async function runWeeklyReviewTick(params: {
	now?: Date;
	pool?: Pool;
	notifications?: ReturnType<typeof createNotificationsForPool>;
	planning: WeeklyPlanningApi;
}): Promise<WeeklyReviewTickSummary> {
	const at = params.now ?? new Date();
	const pool = params.pool ?? appPool;
	const { planning } = params;
	const notifications = params.notifications ?? createNotificationsForPool(pool);
	const summary: WeeklyReviewTickSummary = {
		now: at.toISOString(),
		scanned: 0,
		due: 0,
		generated: 0,
		existing: 0,
		skippedNoPlan: 0,
		failed: 0,
		notificationsCreated: 0,
		notificationsDeduped: 0,
		pushSent: 0,
		pushFailed: 0,
		emailSent: 0,
		emailFailed: 0
	};
	const recipients = await listRecipients(pool);
	const expireAdjustmentsFor = async (learnerId: string, today: string): Promise<void> => {
		if (typeof planning.expirePlanAdjustments !== 'function') return;
		try {
			await planning.expirePlanAdjustments(learnerId, today);
		} catch {
			// H-701: un vencimiento no tumba el tick de la revisión semanal.
		}
	};
	for (const recipient of recipients) {
		summary.scanned += 1;
		const clock = localClock(at, recipient.timezone);
		if (clock.isoWeekday !== 1 || clock.localMinute < 30) {
			// H-701: el worker (cada 15 min) marca vencidos aunque no toque revisión.
			await expireAdjustmentsFor(recipient.id, clock.localDay);
			continue;
		}
		summary.due += 1;
		const weekStart = reviewedWeekStart(clock.localDay);
		try {
			let plan: WeeklyPlanSnapshot | null = null;
			try {
				plan = await planning.ensureProvisionalPlan(recipient.id);
			} catch (error) {
				const code = (error as { code?: unknown })?.code;
				if (
					code === 'estimates_missing' ||
					code === 'placement_missing' ||
					code === 'plan_not_ready'
				) {
					summary.skippedNoPlan += 1;
					continue;
				}
				throw error;
			}
			if (!plan) {
				summary.skippedNoPlan += 1;
				continue;
			}
			const generation = await generateOne({
				pool,
				learnerId: recipient.id,
				now: at,
				timezone: recipient.timezone,
				weekStart,
				plan,
				planning
			});
			if (generation.created) summary.generated += 1;
			else summary.existing += 1;

			// N-L11 a las 08:00 locales; no se manda si la revisión ya está
			// done/skipped o es la evaluación inicial de H-404.
			if (clock.localMinute >= 8 * 60) {
				const review = await findReview(pool, recipient.id, weekStart);
				if (review && review.mode === 'weekly' && review.status === 'ready') {
					const notification = await notifications.notifyWeeklyReviewReady({
						learnerId: recipient.id,
						weekStart,
						now: at
					});
					if (notification.created) summary.notificationsCreated += 1;
					else if (notification.deduped) summary.notificationsDeduped += 1;
					summary.pushSent += notification.pushSent;
					summary.pushFailed += notification.pushFailed;
					if (notification.emailSent) summary.emailSent += 1;
					if (notification.emailFailed) summary.emailFailed += 1;
				}
			}
			// H-701: la revisión se genera antes de marcar vencidos para que la
			// señal de ajuste que vence (H-611) entre en esta revisión; después se
			// marca `expired` y se recalcula la semana siguiente.
			await expireAdjustmentsFor(recipient.id, clock.localDay);
		} catch {
			// Un aprendiz con datos incompletos no tumba al resto del tick.
			summary.failed += 1;
		}
	}
	return summary;
}

/** Cierra recursos del composition root (worker/CLI); no usar desde la app. */
export async function closeCoaching(): Promise<void> {
	await appPool.end().catch(() => undefined);
}
