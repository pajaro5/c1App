/**
 * H-316 · Rewrite de un texto evaluado (CU-44; ajustes-pruebas-r2.md §8).
 *
 * - Práctica (H-411 `/app/result/[evaluationId]`) y ensayo inicial (H-402):
 *   crea un Attempt Writing append-only (id cliente) + evaluación v2 con el
 *   worker H-411 (`task_ref` del original) y guarda la comparación v1→v2 en
 *   `assessment.writing_rewrites`. v1 no se modifica; el resultado/plan
 *   inicial no cambia (H-404 excluye `v2_evaluation_id` y `WEEKLY`).
 * - Semanal (H-503): no crea un v2 paralelo; Rewrite lleva a H-504 Upgrade.
 * - La IA nunca escribe la producción (ADR-016): v2 es el texto del alumno.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { enqueueWritingEvaluation } from './writing-evaluation-queue';
import { retryEvaluation } from './evaluations';
import type { Actor } from './auth/identity';

export class RewriteError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'RewriteError';
		this.code = code;
		this.status = status;
	}
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_WORDS = 150;

type Bands = Record<string, number | null>;

export interface RewriteComparison {
	bands: { v1: Bands | null; v2: Bands | null };
	lowConfidence: { v1: boolean; v2: boolean };
}

export interface RewriteView {
	baseEvaluationId: string;
	state: 'in_progress' | 'failed' | 'ready';
	v2Text: string;
	v2EvaluationId: string;
	v2Status: string;
	canRetry: boolean;
	createdAt: string;
	submittedAt: string;
	comparison: RewriteComparison | null;
}

interface BaseRow {
	id: string;
	learner_id: string;
	attempt_id: string;
	kind: string;
	genre: string | null;
	task_ref: string;
	status: string;
	bands: Bands | null;
	low_confidence: boolean;
	created_at: Date;
}

interface RewriteRow {
	id: string;
	learner_id: string;
	base_evaluation_id: string;
	v2_text: string;
	v2_attempt_id: string;
	v2_evaluation_id: string;
	comparison: RewriteComparison | null;
	submitted_at: Date;
	created_at: Date;
}

interface EvalLite {
	id: string;
	status: string;
	bands: Bands | null;
	low_confidence: boolean;
	created_at: Date;
}

async function hasTransferConsent(learnerId: string): Promise<boolean> {
	try {
		const rows = await pool.query(
			`select 1 from identity.consents where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
			[learnerId]
		);
		return rows.rows.length > 0;
	} catch {
		return false;
	}
}

function countWords(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

async function baseEvaluation(learnerId: string, evaluationId: string): Promise<BaseRow | null> {
	const rows = await pool.query<BaseRow>(
		`select id, learner_id, attempt_id, kind, genre, task_ref, status, bands, low_confidence, created_at
		   from assessment.evaluations
		  where learner_id=$1 and id=$2 and kind='writing' limit 1`,
		[learnerId, evaluationId]
	);
	return rows.rows[0] ?? null;
}

async function rewriteForBase(learnerId: string, baseId: string): Promise<RewriteRow | null> {
	const rows = await pool.query<RewriteRow>(
		`select id, learner_id, base_evaluation_id, v2_text, v2_attempt_id, v2_evaluation_id, comparison,
		        submitted_at, created_at
		   from assessment.writing_rewrites
		  where learner_id=$1 and base_evaluation_id=$2 limit 1`,
		[learnerId, baseId]
	);
	return rows.rows[0] ?? null;
}

async function evaluationById(learnerId: string, id: string): Promise<EvalLite | null> {
	const rows = await pool.query<EvalLite>(
		`select id, status, bands, low_confidence, created_at
		   from assessment.evaluations
		  where learner_id=$1 and id=$2 and kind='writing' limit 1`,
		[learnerId, id]
	);
	return rows.rows[0] ?? null;
}

function stateOf(status: string): 'in_progress' | 'failed' | 'ready' {
	if (status === 'queued' || status === 'running') return 'in_progress';
	if (status === 'completed' || status === 'partial') return 'ready';
	return 'failed';
}

function comparisonOf(base: BaseRow, v2: EvalLite): RewriteComparison {
	return {
		bands: { v1: base.bands, v2: v2.bands },
		lowConfidence: { v1: base.low_confidence, v2: v2.low_confidence }
	};
}

async function currentView(
	base: BaseRow,
	rewrite: RewriteRow
): Promise<{ view: RewriteView; v2: EvalLite | null }> {
	const v2 = await evaluationById(base.learner_id, rewrite.v2_evaluation_id);
	if (!v2) {
		return {
			v2: null,
			view: {
				baseEvaluationId: base.id,
				state: 'failed',
				v2Text: rewrite.v2_text,
				v2EvaluationId: rewrite.v2_evaluation_id,
				v2Status: 'pending',
				canRetry: true,
				createdAt: rewrite.submitted_at.toISOString(),
				submittedAt: rewrite.submitted_at.toISOString(),
				comparison: null
			}
		};
	}
	const state = stateOf(v2.status);
	const comparison = state === 'ready' ? comparisonOf(base, v2) : null;
	if (comparison && JSON.stringify(rewrite.comparison) !== JSON.stringify(comparison)) {
		await pool.query(
			`update assessment.writing_rewrites set comparison=$2::jsonb, updated_at=$3 where id=$1`,
			[rewrite.id, JSON.stringify(comparison), new Date()]
		);
	}
	return {
		v2,
		view: {
			baseEvaluationId: base.id,
			state,
			v2Text: rewrite.v2_text,
			v2EvaluationId: rewrite.v2_evaluation_id,
			v2Status: v2.status,
			canRetry: v2.status === 'pending' || v2.status === 'not_authorized',
			createdAt: v2.created_at.toISOString(),
			submittedAt: rewrite.submitted_at.toISOString(),
			comparison
		}
	};
}

/**
 * Load del Rewrite para una evaluación base (práctica o ensayo inicial).
 * Devuelve null si no hay rewrite; la semanal no tiene rewrite (H-504).
 */
export async function getRewriteView(
	actor: Actor,
	baseEvaluationId: string
): Promise<RewriteView | null> {
	const base = await baseEvaluation(actor.userId, baseEvaluationId);
	if (!base || base.task_ref === 'WEEKLY') return null;
	const rewrite = await rewriteForBase(actor.userId, base.id);
	if (!rewrite) return null;
	return (await currentView(base, rewrite)).view;
}

/**
 * `?/rewrite-submit`: guarda v2 y crea Attempt + evaluación H-411 v2.
 * Idempotente por evaluación base (una versión 2 por texto); el intento es
 * append-only con id del cliente. v1 (Attempt/evaluación) no se toca.
 */
export async function submitRewrite(
	actor: Actor,
	input: { baseEvaluationId: string; attemptId: string; text: string }
): Promise<{ evaluationId: string }> {
	const baseId = typeof input.baseEvaluationId === 'string' ? input.baseEvaluationId.trim() : '';
	if (!UUID_RE.test(baseId)) throw new RewriteError('not_found', 404);
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new RewriteError('invalid_attempt', 400);
	const base = await baseEvaluation(actor.userId, baseId);
	if (!base) throw new RewriteError('not_found', 404);
	if (base.task_ref === 'WEEKLY') throw new RewriteError('not_eligible', 409);
	if (base.status !== 'completed' && base.status !== 'partial') {
		throw new RewriteError('pending', 409);
	}
	const existing = await rewriteForBase(actor.userId, base.id);
	if (existing) return { evaluationId: existing.v2_evaluation_id };
	const text = typeof input.text === 'string' ? input.text.trim() : '';
	if (countWords(text) < MIN_WORDS) throw new RewriteError('too_short', 400);
	const consent = await hasTransferConsent(actor.userId);
	if (!consent) throw new RewriteError('not_authorized', 403);
	const duplicateAttempt = await pool.query(
		`select 1 from learner.attempts where id=$1 limit 1`,
		[attemptId]
	);
	if (duplicateAttempt.rows[0]) throw new RewriteError('invalid_attempt', 409);

	const now = new Date();
	const wordCount = countWords(text);
	const examPart = base.genre === 'essay' ? 'W1' : 'W2';
	const taskRef = base.task_ref || 'PW-1';
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'writing','productive',$3,$4::text[],'write',$5::jsonb,null,$6,'free_production')`,
		[
			attemptId,
			actor.userId,
			examPart,
			['W1.CONTENT'],
			JSON.stringify({ text, taskRef, genre: base.genre ?? 'essay', wordCount, rewriteOf: base.id }),
			now
		]
	);
	const pack = await getContent().evaluation.calibrationPack();
	const config = loadAiConfig();
	const v2EvaluationId = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
		 values ($1,$2,$3,'writing',$4,$5,'queued',null,null,false,null,null,null,null,null,
		         $6,$7,$8,$9,$10,false,$11,null)`,
		[
			v2EvaluationId,
			actor.userId,
			attemptId,
			base.genre ?? 'essay',
			taskRef,
			pack.writing.rubricVersion,
			pack.writing.promptVersion,
			pack.writing.anchorSetVersion,
			config.provider,
			config.model,
			now
		]
	);
	await pool.query(
		`insert into assessment.writing_rewrites
		 (id, learner_id, base_evaluation_id, v2_text, v2_attempt_id, v2_evaluation_id,
		  comparison, submitted_at, created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,null,$7,$7,$7)`,
		[randomUUID(), actor.userId, base.id, text, attemptId, v2EvaluationId, now]
	);
	await enqueueWritingEvaluation(v2EvaluationId).catch(() => undefined);
	return { evaluationId: v2EvaluationId };
}

/** `?/rewrite-retry`: reintenta la evaluación v2 pendiente/no autorizada. */
export async function retryRewrite(
	actor: Actor,
	input: { baseEvaluationId: string; v2EvaluationId?: string }
): Promise<void> {
	const base = await baseEvaluation(actor.userId, input.baseEvaluationId);
	if (!base) throw new RewriteError('not_found', 404);
	const rewrite = await rewriteForBase(actor.userId, base.id);
	if (!rewrite) throw new RewriteError('not_found', 404);
	if (input.v2EvaluationId && input.v2EvaluationId !== rewrite.v2_evaluation_id) {
		throw new RewriteError('not_found', 404);
	}
	await retryEvaluation(actor, rewrite.v2_evaluation_id);
}
