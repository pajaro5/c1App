/**
 * H-405 · Reevaluación de la semana 3 (CU-02a, `reparto-papeles.md` §7,
 * `puntuacion.md` §4, `tutor-ia.md` §4).
 *
 * Decisión de alcance (documentada en `docs/trazabilidad.md`):
 * - La reevaluación es una segunda ronda de la evaluación (`placement_sessions`
 *   con `round = 'reassessment'`) con ítems NUEVOS de `content/reassessment/`
 *   (C-10, forma B): etapa 1 (routing), etapa 2, Listening, Writing y Speaking.
 * - Reutiliza el flujo y los componentes de H-401/H-402/H-403/H-404; no repite
 *   los bloques de vocabulario/PHaVE (H-106): H-405 empieza en la etapa 1 y el
 *   contenido C-10 de vocabulario/PHaVE queda cargado para una historia futura.
 * - Elegibilidad: la evaluación inicial debe estar completa (bloque 3
 *   `completed`) y deben haber pasado **21 días** desde
 *   `block3.completed_at` de la ronda inicial. Es la única fecha fiable
 *   almacenada; si falta, no se habilita la reevaluación (decisión conservadora).
 * - Se permite **una** reevaluación: si ya existe una ronda `reassessment`
 *   completada, el hub muestra el resultado y no se puede repetir.
 * - Las observaciones de la reevaluación se guardan con
 *   `source = 'reassessment'`; al cerrar los tres bloques, la estimación de cada
 *   destreza se recalcula con todas las observaciones (iniciales y de la
 *   reevaluación) y deja de ser provisional si `sd <= 8` y hay evidencia
 *   posterior a la inicial (`puntuacion.md` §4.2). El plan se recalcula con
 *   versiones nuevas (`plan.md` §7): la semana en curso conserva los slots
 *   hechos y solo cambia lo que falta; la siguiente semana se genera de nuevo.
 * - La evaluación inicial se conserva como histórica: esta ronda no toca sus
 *   filas ni sus evaluaciones; el resultado inicial sigue mostrando sus datos.
 */
import 'dotenv/config';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getPlanning } from './planning';
import type { Actor } from './auth/identity';
import { createYamlPlacementContentGateway } from './modules/assessment/infrastructure/placement-content-loader';
import type {
	PlacementStage1Content,
	PlacementStage1Item
} from './ports/assessment';
import {
	gradeStage1,
	isStage1AnswerCorrect,
	isValidStage1AnswerFormat
} from './modules/assessment/domain/stage1';
import {
	PLACEMENT_SCORING_VERSION,
	type PlacementRound,
	type Stage1AnswerRecord,
	type StoredStage1Result
} from './modules/assessment/domain/placement';
import {
	ESTIMATE_CONVERSION_VERSION,
	ESTIMATE_MODEL_VERSION,
	ESTIMATE_Q_PER_WEEK,
	ESTIMATE_SKILLS,
	ESTIMATE_SOURCE_SELF_ASSESSMENT,
	isEstimateProvisional,
	kalmanEstimate,
	roundToTenth,
	stage1ScaleScore,
	type EstimateObservation,
	type EstimateObservationSource,
	type EstimateSkill
} from './modules/assessment/domain/estimates';
import type { Stage1ItemView, Stage1View } from './modules/assessment/application/service';

export const REASSESSMENT_ROUND: PlacementRound = 'reassessment';
/** 3 semanas desde el fin de la evaluación inicial (decisión H-405). */
export const REASSESSMENT_DELAY_DAYS = 21;
const REASSESSMENT_SOURCE = 'reassessment';
const REASSESSMENT_STAGE1_SIGMA = 11;
const DAY_MS = 24 * 60 * 60 * 1000;

export class ReassessmentError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string) {
		super(code);
		this.name = 'ReassessmentError';
		this.status = status;
		this.code = code;
	}
}

export type ReassessmentStep = 'stage1' | 'stage2' | 'listening' | 'writing' | 'speaking' | 'result';

export interface ReassessmentHubState {
	status: 'initial_incomplete' | 'too_early' | 'eligible' | 'in_progress' | 'completed';
	initialCompletedAt: string | null;
	availableAt: string | null;
	completedAt: string | null;
	nextStep: ReassessmentStep | null;
}

interface BlockRow {
	id: string;
	block: number;
	status: string;
	result: Record<string, unknown> | null;
	content_release_id: string;
	started_at: Date;
	completed_at: Date | null;
}

type StoredReassessmentStage1 = StoredStage1Result;

async function initialBlock3(learnerId: string): Promise<BlockRow | null> {
	const rows = await pool.query<BlockRow>(
		`select id, block, status, result, content_release_id, started_at, completed_at
		   from assessment.placement_sessions
		  where learner_id=$1 and round='initial' and block=3 limit 1`,
		[learnerId]
	);
	return rows.rows[0] ?? null;
}

async function reassessmentBlocks(learnerId: string): Promise<Map<number, BlockRow>> {
	const rows = await pool.query<BlockRow>(
		`select id, block, status, result, content_release_id, started_at, completed_at
		   from assessment.placement_sessions
		  where learner_id=$1 and round=$2 and block in (1,2,3) order by block`,
		[learnerId, REASSESSMENT_ROUND]
	);
	return new Map(rows.rows.map((row) => [row.block, row]));
}

function stepOf(blocks: Map<number, BlockRow>): ReassessmentStep {
	const block1 = blocks.get(1);
	if (!block1 || block1.status !== 'completed') return 'stage1';
	const block2 = blocks.get(2);
	if (!block2 || block2.status !== 'completed') {
		const stage2 = block2?.result?.stage2 as { submittedAt?: string } | undefined;
		return stage2?.submittedAt ? 'listening' : 'stage2';
	}
	const block3 = blocks.get(3);
	if (!block3 || block3.status !== 'completed') {
		const writing = block3?.result?.writing as { submittedAt?: string } | undefined;
		return writing?.submittedAt ? 'speaking' : 'writing';
	}
	return 'result';
}

/**
 * Estado del hub `/app/reassessment`. No crea filas. Si la reevaluación ya está
 * completa, intenta cerrar estimaciones/plan de forma idempotente (por si el
 * estudiante vuelve antes de que termine la evaluación asíncrona).
 */
export async function getReassessmentHubState(learnerId: string): Promise<ReassessmentHubState> {
	const initial = await initialBlock3(learnerId);
	if (!initial || initial.status !== 'completed' || !initial.completed_at) {
		return {
			status: 'initial_incomplete',
			initialCompletedAt: null,
			availableAt: null,
			completedAt: null,
			nextStep: null
		};
	}
	const initialCompletedAt = initial.completed_at;
	const availableAt = new Date(initialCompletedAt.getTime() + REASSESSMENT_DELAY_DAYS * DAY_MS);
	const blocks = await reassessmentBlocks(learnerId);
	const block3 = blocks.get(3);
	if (block3?.status === 'completed') {
		await finalizeReassessment(learnerId).catch(() => undefined);
		return {
			status: 'completed',
			initialCompletedAt: initialCompletedAt.toISOString(),
			availableAt: availableAt.toISOString(),
			completedAt: block3.completed_at ? block3.completed_at.toISOString() : null,
			nextStep: 'result'
		};
	}
	const now = new Date();
	if (blocks.size === 0 && now.getTime() < availableAt.getTime()) {
		return {
			status: 'too_early',
			initialCompletedAt: initialCompletedAt.toISOString(),
			availableAt: availableAt.toISOString(),
			completedAt: null,
			nextStep: null
		};
	}
	return {
		status: blocks.size === 0 ? 'eligible' : 'in_progress',
		initialCompletedAt: initialCompletedAt.toISOString(),
		availableAt: availableAt.toISOString(),
		completedAt: null,
		nextStep: stepOf(blocks)
	};
}

async function requireInitialReady(learnerId: string): Promise<{ initial: BlockRow; availableAt: Date }> {
	const initial = await initialBlock3(learnerId);
	if (!initial || initial.status !== 'completed' || !initial.completed_at) {
		throw new ReassessmentError(409, 'initial_incomplete');
	}
	const availableAt = new Date(initial.completed_at.getTime() + REASSESSMENT_DELAY_DAYS * DAY_MS);
	const blocks = await reassessmentBlocks(learnerId);
	if (blocks.size === 0 && new Date().getTime() < availableAt.getTime()) {
		throw new ReassessmentError(409, 'too_early');
	}
	if (blocks.get(3)?.status === 'completed') throw new ReassessmentError(409, 'already_completed');
	return { initial, availableAt };
}

// ---------------------------------------------------------------------------
// Etapa 1 (C-10 routing-stage1): reutiliza el dominio de stage1 y el componente
// de H-107. No repite vocabulario/PHaVE (ver cabecera).
// ---------------------------------------------------------------------------

let stage1ContentPromise: Promise<PlacementStage1Content> | null = null;

function loadReassessmentStage1Content(): Promise<PlacementStage1Content> {
	if (!stage1ContentPromise) {
		const gateway = createYamlPlacementContentGateway({
			contentDir: path.resolve(process.cwd(), 'content', 'reassessment')
		});
		stage1ContentPromise = gateway.loadStage1();
	}
	return stage1ContentPromise;
}

function stage1PassageText(content: PlacementStage1Content, item: PlacementStage1Item): string | null {
	const passage = item.passageId ? content.passages[item.passageId] : null;
	if (!passage) return null;
	return passage.title ? `${passage.title}\n\n${passage.text}` : passage.text;
}

function toStage1ItemView(content: PlacementStage1Content, item: PlacementStage1Item): Stage1ItemView {
	const isChoice = Array.isArray(item.options);
	return {
		id: item.id,
		part: item.part,
		kind: isChoice ? 'choice' : 'open',
		prompt: item.prompt,
		passage: stage1PassageText(content, item),
		options: isChoice ? [...item.options!] : null,
		instructions: item.part === 4 ? content.part4Instructions : null
	};
}

function stage1AnswersOf(row: BlockRow): Record<string, Stage1AnswerRecord> {
	const stage1 = row.result?.stage1 as { answers?: Record<string, Stage1AnswerRecord> } | undefined;
	return stage1?.answers ?? {};
}

async function releaseIdForReassessment(learnerId: string, initial: BlockRow): Promise<string> {
	const rows = await pool.query<{ content_release_id: string }>(
		`select content_release_id from assessment.placement_sessions
		  where learner_id=$1 and round='initial' and block=1 limit 1`,
		[learnerId]
	);
	return rows.rows[0]?.content_release_id ?? initial.content_release_id;
}

async function ensureReassessmentBlock1(learnerId: string, initial: BlockRow): Promise<BlockRow> {
	const existing = (await reassessmentBlocks(learnerId)).get(1);
	if (existing) return existing;
	const releaseId = await releaseIdForReassessment(learnerId, initial);
	const now = new Date();
	const result = {
		version: 1,
		scoringVersion: PLACEMENT_SCORING_VERSION,
		wordAnswers: {},
		phaveAnswers: {},
		stage1: { answers: {} }
	};
	await pool.query(
		`insert into assessment.placement_sessions
		 (id, learner_id, round, block, status, stage2_route, content_release_id, started_at, result)
		 values ($1,$2,$3,1,'in_progress',null,$4,$5,$6::jsonb)
		 on conflict (learner_id, round, block) do nothing`,
		[randomUUID(), learnerId, REASSESSMENT_ROUND, releaseId, now, JSON.stringify(result)]
	);
	const row = (await reassessmentBlocks(learnerId)).get(1);
	if (!row) throw new ReassessmentError(500, 'reassessment_unavailable');
	return row;
}

/** Vista de la etapa 1 de la reevaluación; null si ya está completada. */
export async function getReassessmentStage1View(learnerId: string): Promise<Stage1View | null> {
	const { initial } = await requireInitialReady(learnerId);
	const row = await ensureReassessmentBlock1(learnerId, initial);
	if (row.status === 'completed') return null;
	const content = await loadReassessmentStage1Content();
	const answers = stage1AnswersOf(row);
	const answered = content.items.filter((item) => item.id in answers).length;
	const pending = content.items.find((item) => !(item.id in answers));
	if (!pending) return null;
	return { progress: { current: answered + 1, total: content.items.length }, item: toStage1ItemView(content, pending) };
}

export async function submitReassessmentStage1Answer(
	learnerId: string,
	input: { itemId: string; answer: string }
): Promise<{ completed: boolean }> {
	const { initial } = await requireInitialReady(learnerId);
	const row = await ensureReassessmentBlock1(learnerId, initial);
	if (row.status === 'completed') throw new ReassessmentError(409, 'already_completed');
	const content = await loadReassessmentStage1Content();
	const answers = stage1AnswersOf(row);
	const pending = content.items.find((item) => !(item.id in answers));
	if (!pending) throw new ReassessmentError(409, 'already_completed');
	if (input.itemId !== pending.id) throw new ReassessmentError(400, 'stale_item');
	if (!isValidStage1AnswerFormat(pending, input.answer)) {
		throw new ReassessmentError(400, 'invalid_answer');
	}
	const now = new Date();
	const nextAnswers: Record<string, Stage1AnswerRecord> = {
		...answers,
		[pending.id]: {
			answer: input.answer,
			correct: isStage1AnswerCorrect(pending, input.answer),
			examPart: pending.examPart,
			subskill: pending.subskill
		}
	};
	const isLast = content.items.every((item) => item.id in nextAnswers);
	const resultBase = { ...(row.result ?? {}) };
	if (!isLast) {
		const next = { ...resultBase, stage1: { answers: nextAnswers } };
		const updated = await pool.query(
			`update assessment.placement_sessions
			    set result=$3::jsonb
			  where learner_id=$1 and round=$2 and block=1 and result=$4::jsonb`,
			[learnerId, REASSESSMENT_ROUND, JSON.stringify(next), JSON.stringify(row.result)]
		);
		if ((updated.rowCount ?? 0) === 0) throw new ReassessmentError(409, 'stale_item');
		return { completed: false };
	}
	const rawAnswers: Record<string, string> = {};
	for (const item of content.items) rawAnswers[item.id] = nextAnswers[item.id]?.answer ?? '';
	const grade = gradeStage1(content.items, rawAnswers, content.routingThreshold);
	if (!grade.completed || grade.route === null) throw new ReassessmentError(409, 'unknown');
	const stage1: StoredReassessmentStage1 = {
		answers: nextAnswers,
		correct: grade.correct,
		total: grade.total,
		route: grade.route,
		sections: {
			reading: { ...grade.sections.reading },
			use_of_english: { ...grade.sections.use_of_english }
		},
		completedAt: now.toISOString()
	};
	const next = { ...resultBase, stage1 };
	const updated = await pool.query(
		`update assessment.placement_sessions
		    set result=$3::jsonb, status='completed', stage2_route=$4,
		        completed_at=coalesce(completed_at, $5)
		  where learner_id=$1 and round=$2 and block=1 and result=$6::jsonb`,
		[
			learnerId,
			REASSESSMENT_ROUND,
			JSON.stringify(next),
			grade.route,
			now,
			JSON.stringify(row.result)
		]
	);
	if ((updated.rowCount ?? 0) === 0) throw new ReassessmentError(409, 'stale_item');
	for (const skill of ['reading', 'use_of_english'] as const) {
		const section = grade.sections[skill];
		await ensureReassessmentObservation({
			learnerId,
			skill,
			refId: row.id,
			raw: section.marksEarned,
			rawMax: section.marksPossible,
			scaleScore: stage1ScaleScore(section),
			belowScale: false,
			sd: REASSESSMENT_STAGE1_SIGMA,
			occurredAt: now
		});
	}
	return { completed: true };
}

// ---------------------------------------------------------------------------
// Observaciones, cierre y recálculo (estimaciones + plan)
// ---------------------------------------------------------------------------

interface ReassessmentObservationInput {
	learnerId: string;
	skill: EstimateSkill;
	refId: string;
	raw: number | null;
	rawMax: number | null;
	scaleScore: number;
	belowScale: boolean;
	sd: number;
	occurredAt: Date;
}

async function ensureReassessmentObservation(input: ReassessmentObservationInput): Promise<void> {
	const existing = await pool.query(
		`select 1 from assessment.score_observations
		  where learner_id=$1 and skill=$2 and ref_id=$3 and source=$4 limit 1`,
		[input.learnerId, input.skill, input.refId, REASSESSMENT_SOURCE]
	);
	if (existing.rows[0]) return;
	const now = new Date();
	await pool.query(
		`insert into assessment.score_observations
		 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
		  conversion_version, superseded_by, occurred_at, recorded_at)
		 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,null,$12,$13)`,
		[
			randomUUID(),
			input.learnerId,
			input.skill,
			REASSESSMENT_SOURCE,
			input.refId,
			input.raw,
			input.rawMax,
			input.scaleScore,
			input.belowScale,
			input.sd,
			ESTIMATE_CONVERSION_VERSION,
			input.occurredAt,
			now
		]
	);
}

interface EvaluationLite {
	id: string;
	status: string;
	bands: Record<string, unknown> | null;
	low_confidence: boolean;
	completed_at: Date | null;
}

async function evaluationLite(learnerId: string, id: string): Promise<EvaluationLite | null> {
	if (!id) return null;
	const rows = await pool.query<EvaluationLite>(
		`select id, status, bands, low_confidence, completed_at
		   from assessment.evaluations where learner_id=$1 and id=$2 limit 1`,
		[learnerId, id]
	);
	return rows.rows[0] ?? null;
}

function scaleFromTable(raw: number, points: Array<[number, number]>): { scale: number; below: boolean } {
	if (raw < points[0][0]) return { scale: 142, below: true };
	for (let index = 0; index < points.length - 1; index += 1) {
		const [raw0, score0] = points[index];
		const [raw1, score1] = points[index + 1];
		if (raw >= raw0 && raw <= raw1) {
			return {
				scale: Math.round((score0 + ((score1 - score0) * (raw - raw0)) / (raw1 - raw0)) * 10) / 10,
				below: false
			};
		}
	}
	return { scale: 210, below: false };
}

function writingScale(sumBands: number): { scale: number; below: boolean } {
	return scaleFromTable(Math.max(0, Math.min(40, sumBands * 2)), [
		[10, 142],
		[16, 160],
		[24, 180],
		[34, 200],
		[40, 210]
	]);
}

function speakingScale(meanBand: number): { scale: number; below: boolean } {
	return scaleFromTable(Math.max(0, Math.min(75, 15 * meanBand)), [
		[17, 142],
		[30, 160],
		[45, 180],
		[66, 200],
		[75, 210]
	]);
}

async function ensureReassessmentWritingObservation(
	learnerId: string,
	block: BlockRow
): Promise<void> {
	const writing = (block.result?.writing ?? {}) as { evaluationId?: string };
	if (!writing.evaluationId) return;
	const evaluation = await evaluationLite(learnerId, writing.evaluationId);
	if (!evaluation || (evaluation.status !== 'completed' && evaluation.status !== 'partial')) return;
	const bands = evaluation.bands ?? {};
	const sum = ['content', 'communicative_achievement', 'organisation', 'language'].reduce(
		(total, key) => total + (typeof bands[key] === 'number' ? bands[key] : 0),
		0
	);
	if (sum <= 0) return;
	const { scale, below } = writingScale(sum);
	await ensureReassessmentObservation({
		learnerId,
		skill: 'writing',
		refId: evaluation.id,
		raw: sum,
		rawMax: 20,
		scaleScore: scale,
		belowScale: below,
		sd: evaluation.low_confidence ? 15 : 10,
		occurredAt: evaluation.completed_at ?? new Date()
	});
}

async function ensureReassessmentSpeakingObservation(
	learnerId: string,
	block: BlockRow
): Promise<void> {
	const speaking = (block.result?.speaking ?? {}) as { evaluationId?: string; noMic?: boolean };
	if (speaking.noMic || !speaking.evaluationId) return;
	const evaluation = await evaluationLite(learnerId, speaking.evaluationId);
	if (!evaluation || (evaluation.status !== 'completed' && evaluation.status !== 'partial')) return;
	const bands = evaluation.bands ?? {};
	const values = ['grammatical_resource', 'lexical_resource', 'discourse_management', 'pronunciation']
		.map((key) => bands[key])
		.filter((value): value is number => typeof value === 'number');
	if (values.length < 3) return;
	const meanBand = values.reduce((total, value) => total + value, 0) / values.length;
	const { scale, below } = speakingScale(meanBand);
	await ensureReassessmentObservation({
		learnerId,
		skill: 'speaking',
		refId: block.id,
		raw: Math.round(15 * meanBand * 10) / 10,
		rawMax: 75,
		scaleScore: scale,
		belowScale: below,
		sd: evaluation.low_confidence ? 15 : 10,
		occurredAt: evaluation.completed_at ?? new Date()
	});
}

interface PriorsRow {
	self_assessment: { priors?: Record<string, { score: number; sigma: number }> } | null;
}

async function priorsOf(learnerId: string): Promise<Record<EstimateSkill, { score: number; sigma: number }> | null> {
	const rows = await pool.query<PriorsRow>(
		`select self_assessment from learner.profiles where learner_id=$1 limit 1`,
		[learnerId]
	);
	const priors = rows.rows[0]?.self_assessment?.priors;
	if (!priors) return null;
	for (const skill of ESTIMATE_SKILLS) {
		if (!priors[skill]) return null;
	}
	return priors;
}

function mapObservationSource(source: string): EstimateObservationSource | null {
	if (source === 'self_assessment') return null;
	if (source === 'placement') return 'placement';
	if (source === 'reassessment') return 'reassessment';
	if (source === 'production_llm' || source === 'part_practice') return 'practice';
	if (source === 'section_mock' || source === 'full_mock') return 'mock';
	return null;
}

interface ObservationRow {
	skill: string;
	source: string;
	scale_score: string;
	sd: string;
	occurred_at: Date;
}

interface LatestEstimateRow {
	skill: string;
	mean: string;
	lo: string;
	hi: string;
	sd: string;
	provisional: boolean;
	source: string;
	evidence_count: number;
}

async function latestEstimateRows(learnerId: string): Promise<Map<string, LatestEstimateRow>> {
	const rows = await pool.query<LatestEstimateRow>(
		`select distinct on (skill) skill, mean::text mean, lo::text lo, hi::text hi, sd::text sd,
		        provisional, source, evidence_count
		   from assessment.estimates
		  where learner_id=$1
		  order by skill, computed_at desc, id desc`,
		[learnerId]
	);
	return new Map(rows.rows.map((row) => [row.skill, row]));
}

function estimateFingerprint(values: Array<{ skill: string; mean: number; lo: number; hi: number; sd: number; provisional: boolean }>): string {
	return JSON.stringify(
		values
			.slice()
			.sort((a, b) => a.skill.localeCompare(b.skill))
			.map((value) => [value.skill, value.mean, value.lo, value.hi, value.sd, value.provisional])
	);
}

/**
 * Cierre idempotente de la reevaluación: asegura observaciones de Writing y
 * Speaking, recalcula las 5 estimaciones con todas las observaciones (inicial
 * + reevaluación + práctica) y recalcula el plan si el resultado cambió.
 * No toca la evaluación inicial. Devuelve si hubo cambios.
 */
export async function finalizeReassessment(learnerId: string): Promise<{ changed: boolean }> {
	const blocks = await reassessmentBlocks(learnerId);
	const block3 = blocks.get(3);
	if (!block3 || block3.status !== 'completed') return { changed: false };
	await ensureReassessmentWritingObservation(learnerId, block3);
	await ensureReassessmentSpeakingObservation(learnerId, block3);

	const priors = await priorsOf(learnerId);
	if (!priors) return { changed: false };
	const observations = await pool.query<ObservationRow>(
		`select skill, source, scale_score::text scale_score, sd::text sd, occurred_at
		   from assessment.score_observations
		  where learner_id=$1 and superseded_by is null and source <> 'self_assessment'
		  order by occurred_at, recorded_at`,
		[learnerId]
	);
	const bySkill = new Map<EstimateSkill, EstimateObservation[]>();
	for (const row of observations.rows) {
		if (!(ESTIMATE_SKILLS as readonly string[]).includes(row.skill)) continue;
		const mapped = mapObservationSource(row.source);
		if (!mapped) continue;
		const skill = row.skill as EstimateSkill;
		const list = bySkill.get(skill) ?? [];
		list.push({
			scaleScore: Number(row.scale_score),
			sd: Number(row.sd),
			occurredAt: row.occurred_at,
			source: mapped
		});
		bySkill.set(skill, list);
	}
	const computed = ESTIMATE_SKILLS.map((skill) => {
		const list = bySkill.get(skill) ?? [];
		const kalman = kalmanEstimate(
			{ mean: priors[skill].score, sd: priors[skill].sigma },
			list,
			{ q: ESTIMATE_Q_PER_WEEK }
		);
		return {
			skill,
			mean: roundToTenth(kalman.mean),
			lo: roundToTenth(kalman.lo),
			hi: roundToTenth(kalman.hi),
			sd: roundToTenth(kalman.sd),
			provisional: isEstimateProvisional(list, kalman.sd),
			source: list.length > 0 ? REASSESSMENT_SOURCE : ESTIMATE_SOURCE_SELF_ASSESSMENT,
			evidenceCount: list.length
		};
	});
	const latest = await latestEstimateRows(learnerId);
	const changed = computed.some((value) => {
		const current = latest.get(value.skill);
		return (
			!current ||
			Number(current.mean) !== value.mean ||
			Number(current.lo) !== value.lo ||
			Number(current.hi) !== value.hi ||
			Number(current.sd) !== value.sd ||
			current.provisional !== value.provisional ||
			current.source !== value.source ||
			current.evidence_count !== value.evidenceCount
		);
	});
	const now = new Date();
	if (changed) {
		for (const value of computed) {
			await pool.query(
				`insert into assessment.estimates
				 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
				  evidence_count, computed_at, conversion_version)
				 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
				[
					randomUUID(),
					learnerId,
					value.skill,
					value.mean,
					value.lo,
					value.hi,
					value.sd,
					value.provisional,
					value.source,
					ESTIMATE_MODEL_VERSION,
					value.evidenceCount,
					now,
					ESTIMATE_CONVERSION_VERSION
				]
			);
		}
	}

	const stamp = (block3.result?.reassessment ?? {}) as { planFingerprint?: string };
	const fingerprint = estimateFingerprint(computed);
	const needsPlan = changed || stamp.planFingerprint !== fingerprint;
	if (needsPlan) {
		try {
			await getPlanning().recalculatePlanAfterReassessment(learnerId);
			await pool.query(
				`update assessment.placement_sessions
				    set result = jsonb_set(
				          result,
				          '{reassessment}',
				          coalesce(result->'reassessment', '{}'::jsonb) || $3::jsonb
				        )
				  where learner_id=$1 and round=$2 and block=3`,
				[
					learnerId,
					REASSESSMENT_ROUND,
					JSON.stringify({ planFingerprint: fingerprint, planRecalculatedAt: now.toISOString() })
				]
			);
		} catch {
			// El siguiente load del hub/resultado reintenta (el fingerprint sigue sin coincidir).
		}
	}
	return { changed };
}

// ---------------------------------------------------------------------------
// Resultado de la reevaluación (reutiliza la vista H-404 y su componente)
// ---------------------------------------------------------------------------

const SKILL_LABELS: Record<string, string> = {
	use_of_english: 'Use of English',
	reading: 'Reading',
	listening: 'Listening',
	writing: 'Writing',
	speaking: 'Speaking'
};

export interface ReassessmentSkillView {
	key: string;
	label: string;
	status: 'ready' | 'pending' | 'partial' | 'not_authorized' | 'self_assessment_only';
	estimate: {
		/** Media de la estimación (solo presentación: prioridades del resumen H-404). */
		mean: number;
		lo: number;
		hi: number;
		provisional: boolean;
		basis: string;
		sd: number | null;
	} | null;
	lowConfidence: boolean;
	aiLabel: boolean;
	noMic?: boolean;
	note: string | null;
}

export interface ReassessmentResultView {
	mode: 'reassessment';
	displayName: string | null;
	completedBlocks: 3;
	provisional: boolean;
	provisionalText: string;
	skills: ReassessmentSkillView[];
	goal: Awaited<ReturnType<ReturnType<typeof getPlanning>['getPlacementResultView']>> extends infer R
		? R extends { goal: infer G }
			? G
			: never
		: never;
	plan: Awaited<ReturnType<ReturnType<typeof getPlanning>['getPlacementResultView']>> extends infer R
		? R extends { plan: infer P }
			? P
			: never
		: never;
	todayHref: '/app/today';
	accountHref: '/account';
}

export async function getReassessmentResult(actor: Actor): Promise<ReassessmentResultView | null> {
	const learnerId = actor.userId;
	const blocks = await reassessmentBlocks(learnerId);
	const block3 = blocks.get(3);
	if (!block3 || block3.status !== 'completed') return null;
	await finalizeReassessment(learnerId).catch(() => undefined);
	const estimates = await latestEstimateRows(learnerId);
	const writing = (block3.result?.writing ?? {}) as { evaluationId?: string };
	const speaking = (block3.result?.speaking ?? {}) as {
		evaluationId?: string;
		noMic?: boolean;
		status?: string;
	};
	const noMic = speaking.noMic === true || speaking.status === 'no_mic';
	const writingEval = writing.evaluationId ? await evaluationLite(learnerId, writing.evaluationId) : null;
	const speakingEval = speaking.evaluationId ? await evaluationLite(learnerId, speaking.evaluationId) : null;
	let legacy = await getPlanning().getPlacementResultView(actor).catch(() => null);
	if (!legacy) {
		await getPlanning().ensureProvisionalPlan(learnerId).catch(() => null);
		legacy = await getPlanning().getPlacementResultView(actor).catch(() => null);
	}
	if (!legacy) return null;
	const estimateOf = (skill: string) => {
		const row = estimates.get(skill);
		if (!row) return null;
		return {
			mean: Number(row.mean),
			lo: Number(row.lo),
			hi: Number(row.hi),
			provisional: row.provisional,
			basis: row.source === 'self_assessment' ? 'self_assessment' : row.source,
			sd: Number(row.sd)
		};
	};
	const writingStatus: ReassessmentSkillView['status'] =
		writingEval?.status === 'completed'
			? 'ready'
			: writingEval?.status === 'partial'
				? 'partial'
				: writingEval?.status === 'not_authorized'
					? 'not_authorized'
					: 'pending';
	const speakingStatus: ReassessmentSkillView['status'] = noMic
		? 'self_assessment_only'
		: speakingEval?.status === 'completed'
			? 'ready'
			: speakingEval?.status === 'partial'
				? 'partial'
				: speakingEval?.status === 'not_authorized'
					? 'not_authorized'
					: 'pending';
	const skills: ReassessmentSkillView[] = [
		...(['use_of_english', 'reading', 'listening'] as const).map((key) => {
			const estimate = estimateOf(key);
			return {
				key,
				label: SKILL_LABELS[key],
				status: estimate ? ('ready' as const) : ('pending' as const),
				estimate,
				lowConfidence: false,
				aiLabel: false,
				note: estimate ? null : 'Not available yet.'
			};
		}),
		{
			key: 'writing',
			label: SKILL_LABELS.writing,
			status: writingStatus,
			estimate: estimateOf('writing'),
			lowConfidence: writingEval
				? Boolean(writingEval.low_confidence) &&
					(writingEval.status === 'completed' || writingEval.status === 'partial')
				: false,
			aiLabel: Boolean(writingEval && (writingEval.status === 'completed' || writingEval.status === 'partial')),
			note: null
		},
		{
			key: 'speaking',
			label: SKILL_LABELS.speaking,
			status: speakingStatus,
			estimate: estimateOf('speaking'),
			lowConfidence:
				!noMic && speakingEval
					? Boolean(speakingEval.low_confidence) &&
						(speakingEval.status === 'completed' || speakingEval.status === 'partial')
					: false,
			aiLabel:
				!noMic &&
				Boolean(speakingEval && (speakingEval.status === 'completed' || speakingEval.status === 'partial')),
			...(noMic ? { noMic: true } : {}),
			note: noMic ? 'Speaking uses only your self-assessment with a wide range.' : null
		}
	];
	const anyProvisional = skills.some((skill) => skill.estimate?.provisional === true);
	return {
		mode: 'reassessment',
		displayName: actor.displayName ?? null,
		completedBlocks: 3,
		provisional: anyProvisional,
		provisionalText: anyProvisional
			? 'Updated after your week 3 check · some skills are still provisional.'
			: 'Updated after your week 3 check · not an official score.',
		skills,
		goal: legacy.goal,
		plan: legacy.plan,
		todayHref: '/app/today',
		accountHref: '/account'
	};
}

/** Redirección/estado para las rutas de la reevaluación. */
export function reassessmentStepHref(step: ReassessmentStep): string {
	if (step === 'result') return '/app/reassessment/result';
	return `/app/reassessment/${step}`;
}
