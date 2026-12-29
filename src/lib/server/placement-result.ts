/**
 * H-404 · punto de partida inicial (`/app/placement/result`, placement.md §9):
 * agrega las estimaciones H-401–H-403 (UoE/Reading/Listening/Writing/Speaking),
 * asegura de forma idempotente Writing/Speaking desde evaluaciones
 * completed|partial, crea la primera revisión semanal `initial_assessment`
 * (0026) y devuelve la vista `mode='initial'`. Sin LLM/calibración real; no
 * sobrescribe estimaciones existentes; H-108 (`mode='block1'`) intacto.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getPlanning } from './planning';
import { computePlacementEstimates } from './modules/assessment/domain/estimates';
import type { Actor } from './auth/identity';

const PROVISIONAL_TEXT = 'Provisional · we will check your level again in week 3';
const INITIAL_MESSAGE = 'Your starting point is ready. We will check your level again in week 3.';

export type InitialSkillKey = 'use_of_english' | 'reading' | 'listening' | 'writing' | 'speaking';
type SkillStatus = 'ready' | 'pending' | 'partial' | 'not_authorized' | 'self_assessment_only';

export interface InitialSkillView {
	key: InitialSkillKey;
	label: string;
	status: SkillStatus;
	estimate: {
		/** Media de la estimación (solo presentación: prioridades del resumen H-404). */
		mean: number;
		lo: number;
		hi: number;
		provisional: true;
		basis: 'placement' | 'production_llm' | 'self_assessment' | 'mixed';
		sd: number | null;
	} | null;
	lowConfidence: boolean;
	aiLabel: boolean;
	noMic?: boolean;
	note: string | null;
}

export interface WeeklyReviewView {
	id: string;
	weekStart: string;
	mode: 'initial_assessment';
	status: string;
	createdAt: string;
}

export interface InitialPlacementResultView {
	mode: 'initial';
	displayName: string | null;
	completedBlocks: 3;
	provisional: true;
	provisionalText: string;
	skills: InitialSkillView[];
	goal: { target: number; examDate: string | null; horizonMonths: number };
	plan: Awaited<ReturnType<ReturnType<typeof getPlanning>['getPlacementResultView']>> extends infer R
		? R extends { plan: infer P }
			? P
			: never
		: never;
	weeklyReview: WeeklyReviewView;
	todayHref: '/app/today';
	accountHref: '/account';
}

interface EstimateRow {
	skill: string;
	mean: string;
	lo: string;
	hi: string;
	sd: string;
	source: string;
	provisional: boolean;
	computed_at: Date;
}
interface EvaluationLite {
	id: string;
	status: string;
	bands: Record<string, unknown> | null;
	low_confidence: boolean;
	created_at: Date;
}

async function latestEstimates(learnerId: string): Promise<Map<string, EstimateRow>> {
	const rows = await pool.query<EstimateRow>(
		`select distinct on (skill) skill, mean::text mean, lo::text lo, hi::text hi, sd::text sd, source, provisional, computed_at
		   from assessment.estimates where learner_id=$1
		  order by skill, computed_at desc, id desc`,
		[learnerId]
	);
	return new Map(rows.rows.map((row) => [row.skill, row]));
}

async function latestEvaluation(learnerId: string, kind: 'writing' | 'speaking'): Promise<EvaluationLite | null> {
	// H-405: la evaluación inicial se conserva histórica. Si su bloque 3 guarda
	// el evaluationId de esta destreza, se usa ESE; así la reevaluación de la
	// semana 3 (otra fila de bloque 3, misma tabla) no cambia el resultado
	// inicial. El fallback mantiene el comportamiento previo con datos viejos.
	const initial = await pool.query<{ result: Record<string, unknown> | null }>(
		`select result from assessment.placement_sessions
		  where learner_id=$1 and round='initial' and block=3 limit 1`,
		[learnerId]
	);
	const stored = initial.rows[0]?.result ?? {};
	const rawId =
		kind === 'writing'
			? (stored.writing as { evaluationId?: unknown } | undefined)?.evaluationId
			: (stored.speaking as { evaluationId?: unknown } | undefined)?.evaluationId;
	if (typeof rawId === 'string' && rawId.length > 0) {
		const byId = await pool.query<EvaluationLite>(
			`select e.id, e.status, e.bands, e.low_confidence, e.created_at
			   from assessment.evaluations e
			  where e.learner_id=$1 and e.kind=$2 and e.id=$3 limit 1`,
			[learnerId, kind, rawId]
		);
		if (byId.rows[0]) return byId.rows[0];
	}
	// H-316: la evaluación inicial (Writing) no se contamina con la tarea
	// semanal (H-503, task_ref WEEKLY) ni con las versiones 2 de Rewrite
	// (`assessment.writing_rewrites.v2_evaluation_id`): el resultado y el plan
	// inicial no cambian al reescribir como práctica.
	const rows = await pool.query<EvaluationLite>(
		`select e.id, e.status, e.bands, e.low_confidence, e.created_at
		   from assessment.evaluations e
		  where e.learner_id=$1 and e.kind=$2
		    and (e.task_ref is null or e.task_ref <> 'WEEKLY')
		    and not exists (
		      select 1 from assessment.writing_rewrites r where r.v2_evaluation_id = e.id
		    )
		  order by e.created_at desc, e.id desc limit 1`,
		[learnerId, kind]
	);
	return rows.rows[0] ?? null;
}

async function priorsOf(learnerId: string): Promise<Record<string, { score: number; sigma: number }> | null> {
	const rows = await pool.query<{ self_assessment: { priors?: Record<string, { score: number; sigma: number }> } | null }>(
		`select self_assessment from learner.profiles where learner_id=$1 limit 1`,
		[learnerId]
	);
	return rows.rows[0]?.self_assessment?.priors ?? null;
}

function scaleFromTable(raw: number, points: Array<[number, number]>, maxRaw: number): { scale: number; below: boolean } {
	if (raw < points[0][0]) return { scale: 142, below: true };
	for (let i = 0; i < points.length - 1; i += 1) {
		const [r0, s0] = points[i];
		const [r1, s1] = points[i + 1];
		if (raw >= r0 && raw <= r1) {
			return { scale: Math.round((s0 + ((s1 - s0) * (raw - r0)) / (r1 - r0)) * 10) / 10, below: false };
		}
	}
	void maxRaw;
	return { scale: 210, below: false };
}

function writingScale(sumBands: number): { scale: number; below: boolean } {
	const raw40 = Math.max(0, Math.min(40, sumBands * 2));
	return scaleFromTable(raw40, [[10, 142], [16, 160], [24, 180], [34, 200], [40, 210]], 40);
}

function speakingScale(meanBand: number): { scale: number; below: boolean } {
	const raw75 = Math.max(0, Math.min(75, 15 * meanBand));
	return scaleFromTable(raw75, [[17, 142], [30, 160], [45, 180], [66, 200], [75, 210]], 75);
}

async function ensureWritingEstimate(learnerId: string, evaluation: EvaluationLite, priors: Record<string, { score: number; sigma: number }>): Promise<void> {
	if (evaluation.status !== 'completed' && evaluation.status !== 'partial') return;
	const bands = evaluation.bands ?? {};
	const sum = ['content', 'communicative_achievement', 'organisation', 'language'].reduce(
		(total, key) => total + (typeof bands[key] === 'number' ? (bands[key]) : 0),
		0
	);
	if (sum <= 0) return;
	const existing = await pool.query(
		`select 1 from assessment.score_observations where learner_id=$1 and ref_id=$2 and source='production_llm' limit 1`,
		[learnerId, evaluation.id]
	);
	if (existing.rows[0]) return;
	const { scale, below } = writingScale(sum);
	const now = new Date();
	const sd = evaluation.low_confidence ? 15 : 10;
	await pool.query(
		`insert into assessment.score_observations
		 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
		  conversion_version, superseded_by, occurred_at, recorded_at)
		 values ($1,$2,'writing','production_llm',$3,$4,20,$5,$6,$7,'conversion-v1',null,$8,$8)
		 on conflict do nothing`,
		[randomUUID(), learnerId, evaluation.id, sum, scale, below, sd, now]
	);
	const estimates = computePlacementEstimates({
		priors: {
			reading: priors.reading,
			use_of_english: priors.use_of_english,
			writing: priors.writing,
			listening: priors.listening,
			speaking: priors.speaking
		},
		extraObservations: {
			writing: [{ scaleScore: scale, sd, occurredAt: now, source: 'practice' }]
		}
	});
	const estimate = estimates.writing;
	await pool.query(
		`insert into assessment.estimates
		 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
		  evidence_count, computed_at, conversion_version)
		 values ($1,$2,'writing',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		[
			randomUUID(),
			learnerId,
			estimate.mean,
			estimate.lo,
			estimate.hi,
			estimate.sd,
			estimate.provisional,
			estimate.source,
			estimate.modelVersion,
			estimate.evidenceCount,
			now,
			estimate.conversionVersion
		]
	);
}

async function ensureSpeakingEstimate(
	learnerId: string,
	blockId: string,
	evaluation: EvaluationLite | null,
	priors: Record<string, { score: number; sigma: number }>
): Promise<void> {
	if (!evaluation || (evaluation.status !== 'completed' && evaluation.status !== 'partial')) return;
	const bands = evaluation.bands ?? {};
	const values = ['grammatical_resource', 'lexical_resource', 'discourse_management', 'pronunciation']
		.map((key) => bands[key])
		.filter((value): value is number => typeof value === 'number');
	if (values.length < 3) return;
	const existing = await pool.query(
		`select 1 from assessment.score_observations where learner_id=$1 and ref_id=$2 and skill='speaking' limit 1`,
		[learnerId, blockId]
	);
	if (existing.rows[0]) return;
	const meanBand = values.reduce((sum, value) => sum + value, 0) / values.length;
	const { scale, below } = speakingScale(meanBand);
	const now = new Date();
	const sd = evaluation.low_confidence ? 15 : 10;
	const raw75 = 15 * meanBand;
	await pool.query(
		`insert into assessment.score_observations
		 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
		  conversion_version, superseded_by, occurred_at, recorded_at)
		 values ($1,$2,'speaking','placement',$3,$4,75,$5,$6,$7,'conversion-v1',null,$8,$8)`,
		[randomUUID(), learnerId, blockId, Math.round(raw75 * 10) / 10, scale, below, sd, now]
	);
	const estimates = computePlacementEstimates({
		priors: {
			reading: priors.reading,
			use_of_english: priors.use_of_english,
			writing: priors.writing,
			listening: priors.listening,
			speaking: priors.speaking
		},
		extraObservations: {
			speaking: [{ scaleScore: scale, sd, occurredAt: now, source: 'practice' }]
		}
	});
	const estimate = estimates.speaking;
	await pool.query(
		`insert into assessment.estimates
		 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
		  evidence_count, computed_at, conversion_version)
		 values ($1,$2,'speaking',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		[
			randomUUID(),
			learnerId,
			estimate.mean,
			estimate.lo,
			estimate.hi,
			estimate.sd,
			estimate.provisional,
			estimate.source,
			estimate.modelVersion,
			estimate.evidenceCount,
			now,
			estimate.conversionVersion
		]
	);
}

function localWeekStart(now: Date, timezone: string): string {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: timezone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
	const utc = Date.UTC(get('year'), get('month') - 1, get('day'));
	const dow = new Date(utc).getUTCDay();
	return new Date(utc - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

async function ensureInitialWeeklyReview(
	learnerId: string,
	signals: Record<string, unknown>,
	timezone: string,
	now: Date
): Promise<WeeklyReviewView> {
	const weekStart = localWeekStart(now, timezone);
	await pool.query(
		`insert into coaching.weekly_reviews
		 (id, learner_id, week_start, decision, decision_reason, plan_adjustment_id, message,
		  message_source, student_note, status, no_production, created_at, opened_at, completed_at,
		  mode, signals)
		 values ($1,$2,$3,'keep','Initial placement review',null,$4,'template',null,'ready',false,$5,
		         null,null,'initial_assessment',$6::jsonb)
		 on conflict (learner_id, week_start) do nothing`,
		[randomUUID(), learnerId, weekStart, INITIAL_MESSAGE, now, JSON.stringify(signals)]
	);
	const existing = await pool.query<{ id: string; week_start: string; mode: string; status: string; created_at: Date }>(
		`select id, week_start::text as week_start, mode, status, created_at from coaching.weekly_reviews
		  where learner_id=$1 and mode='initial_assessment' limit 1`,
		[learnerId]
	);
	if (existing.rows[0]) {
		const row = existing.rows[0];
		return {
			id: row.id,
			weekStart: row.week_start,
			mode: 'initial_assessment',
			status: row.status,
			createdAt: row.created_at.toISOString()
		};
	}
	throw new Error('weekly_review_not_created');
}

/**
 * Devuelve la vista `mode='initial'` si el bloque 3 está `completed`; `null`
 * si no (la ruta mantiene H-108 `mode='block1'`).
 */
export async function getInitialPlacementResult(actor: Actor): Promise<InitialPlacementResultView | null> {
	const learnerId = actor.userId;
	const blockRows = await pool.query<{ id: string; status: string; result: Record<string, unknown> | null }>(
		`select id, status, result from assessment.placement_sessions
		  where learner_id=$1 and round='initial' and block=3 limit 1`,
		[learnerId]
	);
	const block = blockRows.rows[0];
	if (!block || block.status !== 'completed') return null;
	const speakingResult = (block.result?.speaking ?? {}) as {
		status?: string;
		noMic?: boolean;
		reviewSignal?: string;
	};
	const noMic = speakingResult.noMic === true || speakingResult.status === 'no_mic';
	const writingEval = await latestEvaluation(learnerId, 'writing');
	const speakingEval = await latestEvaluation(learnerId, 'speaking');
	const priors = await priorsOf(learnerId);
	if (priors) {
		if (writingEval) await ensureWritingEstimate(learnerId, writingEval, priors).catch(() => undefined);
		await ensureSpeakingEstimate(learnerId, block.id, speakingEval, priors).catch(() => undefined);
	}
	// Plan/meta existentes H-108 (no se regenera snapshot).
	let legacy = await getPlanning().getPlacementResultView(actor).catch(() => null);
	if (!legacy) {
		await getPlanning().ensureProvisionalPlan(learnerId).catch(() => null);
		legacy = await getPlanning().getPlacementResultView(actor).catch(() => null);
	}
	if (!legacy) return null;
	const estimates = await latestEstimates(learnerId);
	const profile = await pool.query<{ timezone: string }>(
		`select timezone from learner.profiles where learner_id=$1 limit 1`,
		[learnerId]
	);
	const timezone = profile.rows[0]?.timezone ?? 'UTC';
	const now = new Date();

	const writingStatus = (() => {
		const status = writingEval?.status;
		if (status === 'completed') return 'ready' as const;
		if (status === 'partial') return 'partial' as const;
		if (status === 'not_authorized') return 'not_authorized' as const;
		return 'pending' as const;
	})();
	const speakingStatus = (() => {
		if (noMic) return 'self_assessment_only' as const;
		const status = speakingEval?.status;
		if (status === 'completed') return 'ready' as const;
		if (status === 'partial') return 'partial' as const;
		if (status === 'not_authorized') return 'not_authorized' as const;
		return 'pending' as const;
	})();
	const writingAi = Boolean(writingEval && (writingEval.status === 'completed' || writingEval.status === 'partial'));
	const speakingAi = Boolean(speakingEval && (speakingEval.status === 'completed' || speakingEval.status === 'partial') && !noMic);
	const writingHasAiObservation = writingAi
		? (
				await pool.query(
					`select 1 from assessment.score_observations where learner_id=$1 and ref_id=$2 and source='production_llm' limit 1`,
					[learnerId, writingEval!.id]
				)
			).rows.length > 0
		: false;
	const speakingHasObservation = speakingAi
		? (
				await pool.query(
					`select 1 from assessment.score_observations where learner_id=$1 and ref_id=$2 and skill='speaking' limit 1`,
					[learnerId, block.id]
				)
			).rows.length > 0
		: false;
	const priorEstimate = (skill: string): EstimateRow | undefined => {
		const row = estimates.get(skill);
		if (row && row.source === 'self_assessment') return row;
		return [...estimates.values()].find((candidate) => candidate.skill === skill && candidate.source === 'self_assessment');
	};
	const priorView = (skill: string): InitialSkillView['estimate'] => {
		const row = priorEstimate(skill);
		if (!row) return null;
		return {
			mean: Number(row.mean),
			lo: Number(row.lo),
			hi: Number(row.hi),
			provisional: true,
			basis: 'self_assessment',
			sd: Number(row.sd)
		};
	};
	const aiView = (skill: string, evaluation: EvaluationLite, hasObs: boolean): InitialSkillView['estimate'] => {
		const row = estimates.get(skill);
		if (!row || !hasObs) return priorView(skill);
		return {
			mean: Number(row.mean),
			lo: Number(row.lo),
			hi: Number(row.hi),
			provisional: true,
			basis: 'production_llm',
			sd: Number(row.sd)
		};
	};

	const skills: InitialSkillView[] = [
		...(
			[
				['use_of_english', 'Use of English'],
				['reading', 'Reading'],
				['listening', 'Listening']
			] as const
		).map(([key, label]) => {
			const row = estimates.get(key);
			return {
				key,
				label,
				status: row ? ('ready' as const) : ('pending' as const),
				estimate: row
					? {
							mean: Number(row.mean),
							lo: Number(row.lo),
							hi: Number(row.hi),
							provisional: true as const,
							basis: 'placement' as const,
							sd: Number(row.sd)
						}
					: null,
				lowConfidence: false,
				aiLabel: false,
				note: row ? null : 'Not available yet.'
			};
		}),
		{
			key: 'writing',
			label: 'Writing',
			status: writingStatus,
			estimate: writingHasAiObservation && writingEval ? aiView('writing', writingEval, true) : priorView('writing'),
			lowConfidence: writingHasAiObservation && writingAi ? Boolean(writingEval?.low_confidence) : false,
			aiLabel: writingHasAiObservation && writingAi,
			note:
				writingStatus === 'pending'
					? 'Writing feedback is still being checked.'
					: writingStatus === 'not_authorized'
						? 'AI evaluation is off. Turn on AI feedback in Account to get your Writing estimate.'
						: writingStatus === 'partial' && !writingHasAiObservation
							? 'Some feedback is still being checked.'
							: null
		},
		{
			key: 'speaking',
			label: 'Speaking',
			status: speakingStatus,
			estimate:
				noMic || !speakingHasObservation || !speakingEval
					? priorView('speaking')
					: aiView('speaking', speakingEval, true),
			lowConfidence:
				!noMic && speakingHasObservation && speakingAi ? Boolean(speakingEval?.low_confidence) : false,
			aiLabel: !noMic && speakingHasObservation && speakingAi,
			...(noMic ? { noMic: true } : {}),
			note: noMic
				? 'Speaking uses only your self-assessment with a wide range.'
				: speakingStatus === 'pending'
					? 'Speaking feedback is still being checked.'
					: speakingStatus === 'not_authorized'
						? "AI evaluation is off. Turn on AI feedback in Account to get your Speaking estimate."
						: speakingStatus === 'partial' && !speakingHasObservation
							? 'Some feedback is still being checked.'
							: null
		}
	];
	const writingEvidence = writingHasAiObservation
		? 'bands'
		: writingStatus === 'partial'
			? 'partial'
			: writingStatus === 'not_authorized'
				? 'not_authorized'
				: 'pending';
	const speakingEvidence = noMic
		? 'self_assessment_only'
		: speakingHasObservation
			? 'bands'
			: speakingStatus === 'partial'
				? 'partial'
				: speakingStatus === 'not_authorized'
					? 'not_authorized'
					: 'pending';
	const pendingSkills = skills
		.filter((skill) => ['pending', 'partial', 'not_authorized'].includes(skill.status))
		.map((skill) => skill.key);
	const weeklyReview = await ensureInitialWeeklyReview(
		learnerId,
		{
			placementInitial: true,
			noMic,
			speakingEvidence,
			writingEvidence,
			pendingSkills
		},
		timezone,
		now
	);
	return {
		mode: 'initial',
		displayName: actor.displayName ?? null,
		completedBlocks: 3,
		provisional: true,
		provisionalText: PROVISIONAL_TEXT,
		skills,
		goal: legacy.goal,
		plan: legacy.plan,
		weeklyReview,
		todayHref: '/app/today',
		accountHref: '/account'
	};
}
