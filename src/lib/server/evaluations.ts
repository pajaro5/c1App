/**
 * H-411 · app root de evaluaciones Writing (CU-16; evaluacion.md §3–§10).
 *
 * - Entrega (`?/submit`): registra el Attempt `writing` (learner) y crea
 *   `assessment.evaluations` `queued` + job pg-boss `writing-evaluation`; sin
 *   consentimiento `llm_transfer` → `not_authorized`, 0 LLM/0 job.
 * - Evaluación asíncrona (worker): 2 corridas (1 reintento interno de H-410 por
 *   corrida); 3.ª si difieren ≥2 bandas; JSON/criterios inválidos o proveedor
 *   caído → `pending`; banda final media floor / mediana; Low confidence por
 *   calibración H-410 o dispersión; σ 15/10; versiones RN-11.
 * - Lectura (`/app/result/[evaluationId]`): carga y acciones NUNCA llaman al
 *   LLM; hasta la autoevaluación (inmutable) se omiten bandas/evidencia/
 *   strength/improvements/why/lowConfidence/versiones.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from './db/client';
import * as assessmentSchema from './modules/assessment/infrastructure/schema';
import {
	createEvaluationRepository,
	type EvaluationRow,
	type EvaluationRunRecord,
	type EvaluationStatus
} from './modules/assessment/infrastructure/evaluations-repository';
import {
	aggregateBands,
	composeFinalOutput,
	emptyBands,
	lowConfidenceFor,
	needsThirdRun,
	parseSelfAssessment,
	sameSelfAssessment,
	WRITING_EVAL_CRITERIA,
	type WritingBands,
	type WritingSelfAssessment
} from './modules/assessment/domain/evaluations';
import { getCalibration } from './calibration';
import { getContent } from './content';
import { evaluateWriting } from './ai';
import { enqueueWritingEvaluation } from './writing-evaluation-queue';
import type { Actor } from './auth/identity';
import type { WritingFeedbackView } from './ports/content';
import { deriveWritingPriorities } from './writing-priorities';
import type { WritingPriority } from '$lib/shared/writing-priorities';
import { recordNotebookWritingEvaluation } from './notebook';

export type EvaluationOrigin = 'placement' | 'weekly' | 'practice';

export const WRITING_TASK = {
	taskRef: 'PW-1',
	genre: 'essay' as const,
	title: 'Writing · PW-1',
	prompt:
		'Some people believe that studying abroad is the best way to learn a language. To what extent do you agree or disagree? Give reasons for your answer and include any relevant examples from your own knowledge or experience.',
	minWords: 150,
	maxWords: 180
} as const;

export const WRITING_EVALUATION_QUEUE = 'writing-evaluation';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asStatus(value: string): EvaluationStatus {
	return value as EvaluationStatus;
}
function asLowSource(
	value: string | null
): 'calibration' | 'dispersion' | 'both' | null {
	return value as 'calibration' | 'dispersion' | 'both' | null;
}
function asSigma(value: number | null, low: boolean): 15 | 10 {
	return value === 15 || value === 10 ? value : low ? 15 : 10;
}

export type EvaluationActionErrorCode =
	| 'invalid_attempt'
	| 'invalid_text'
	| 'evaluation_not_found'
	| 'self_assessment_locked'
	| 'invalid_self_assessment'
	| 'evaluation_not_ready'
	| 'not_retryable'
	| 'not_eligible'
	| 'consent_required'
	| 'unknown';

export class EvaluationActionError extends Error {
	readonly code: EvaluationActionErrorCode;
	constructor(code: EvaluationActionErrorCode) {
		super(code);
		this.name = 'EvaluationActionError';
		this.code = code;
	}
}

export type EvaluationSelfAssessmentMap = WritingSelfAssessment;

export interface EvaluationFeedbackView {
	feedback: WritingFeedbackView;
	compare: Array<{ criterion: string; selfBand: number; aiBand: number | null }>;
}

export interface EvaluationView {
	evaluationId: string;
	attemptId: string;
	status: EvaluationStatus;
	consent: boolean;
	polling: boolean;
	text: string;
	task: typeof WRITING_TASK;
	/** H-316: origen real de la evaluación (placement, semanal o práctica H-411). */
	origin: EvaluationOrigin;
	taskRef: string;
	createdAt: string;
	/** H-316: 2–3 prioridades derivadas del feedback existente (sin LLM nuevo). */
	priorities: WritingPriority[];
	evaluation: {
		id: string;
		attemptId: string;
		status: EvaluationStatus;
		selfAssessed: boolean;
		selfAssessment: EvaluationSelfAssessmentMap | null;
		lowConfidence: boolean | null;
		lowConfidenceSource: 'calibration' | 'dispersion' | 'both' | null;
		sigma: 15 | 10 | null;
		partial: boolean | null;
		runCount: 2 | 3 | null;
		thirdRun: boolean | null;
		canRetry: boolean;
		canSelfAssess: boolean;
		versions: {
			rubricVersion: string;
			promptVersion: string;
			anchorSetVersion: string;
			provider: string;
			model: string;
			calibrated: boolean;
		} | null;
		compare: Array<{ criterion: string; selfBand: number; aiBand: number | null }> | null;
		feedback: WritingFeedbackView | null;
	};
}

export interface WritingPageView {
	task: typeof WRITING_TASK;
	attemptId: string;
	consent: boolean;
}

const repo = createEvaluationRepository(drizzle(pool, { schema: assessmentSchema }));

export function countWords(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * H-316: origen real de una evaluación Writing, por evidencia:
 * - `WEEKLY` → tarea semanal H-503;
 * - el `evaluationId` guardado en el bloque 3 de `placement_sessions` → ensayo
 *   inicial H-402 (placement);
 * - el resto (PW-1 de `/app/writing`) → práctica H-411.
 * No se asume que `PW-1` sea placement: ambas comparten `task_ref`.
 */
export async function getEvaluationOrigin(
	learnerId: string,
	evaluation: { id: string; taskRef: string }
): Promise<EvaluationOrigin> {
	if (evaluation.taskRef === 'WEEKLY') return 'weekly';
	const rows = await pool.query(
		`select 1 from assessment.placement_sessions
		  where learner_id=$1 and block=3
		    and result->'writing'->>'evaluationId' = $2
		  limit 1`,
		[learnerId, evaluation.id]
	);
	return rows.rows.length > 0 ? 'placement' : 'practice';
}

async function hasTransferConsent(learnerId: string): Promise<boolean> {
	try {
		// tsx-safe (worker y Vite): lectura directa de `identity.consents`
		// (misma condición que `hasActive`); evita `./consents`/content `?raw`
		// y `getIdentity()` en el worker tsx. Fail-closed si falla la lectura.
		const rows = await pool.query<{ active: number }>(
			`select 1 as active from identity.consents
			  where user_id = $1 and kind = 'llm_transfer' and revoked_at is null
			  limit 1`,
			[learnerId]
		);
		return rows.rows.length > 0;
	} catch {
		return false;
	}
}

function textOfAttempt(attempt: { attempt: { response: unknown } } | null): string | null {
	if (!attempt || !attempt.attempt.response || typeof attempt.attempt.response !== 'object') {
		return null;
	}
	const value = (attempt.attempt.response as { text?: unknown }).text;
	return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function storedSelfAssessment(row: EvaluationRow): EvaluationSelfAssessmentMap | null {
	const parsed = parseSelfAssessment(row.selfAssessment);
	return parsed.ok ? parsed.value : null;
}

function selfAssessmentInput(map: WritingSelfAssessment): Array<{ criterion: string; band: number }> {
	return WRITING_EVAL_CRITERIA.map((criterion) => ({ criterion, band: map[criterion] }));
}

function buildCompare(
	feedback: WritingFeedbackView,
	self: WritingSelfAssessment
): Array<{ criterion: string; selfBand: number; aiBand: number | null }> {
	return feedback.criteria.map((criterion) => ({
		criterion: criterion.criterion,
		selfBand: self[criterion.criterion],
		aiBand: criterion.band
	}));
}

/** `/app/writing` (load): tarea PW-1, attemptId fresco y consentimiento. */
export async function getWritingPageView(actor: Actor): Promise<WritingPageView> {
	return {
		task: WRITING_TASK,
		attemptId: randomUUID(),
		consent: await hasTransferConsent(actor.userId)
	};
}

/**
 * `?/submit`: registra el Attempt Writing (idempotente por attemptId), crea la
 * evaluación `queued` (o `not_authorized` sin consentimiento; 0 job/LLM) y
 * encola el job si procede. Devuelve el id de la evaluación.
 */
export async function submitWriting(
	actor: Actor,
	input: { attemptId: string; text: string }
): Promise<{ evaluationId: string; status: EvaluationStatus }> {
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new EvaluationActionError('invalid_attempt');
	const text = typeof input.text === 'string' ? input.text.trim() : '';
	const wordCount = countWords(text);
	if (wordCount < WRITING_TASK.minWords || wordCount > WRITING_TASK.maxWords) {
		throw new EvaluationActionError('invalid_text');
	}
	const learnerId = actor.userId;
	const consent = await hasTransferConsent(learnerId);
	// Import dinámico: el worker (tsx) no debe cargar el root de learner (su
	// fuente C-01 usa `?raw`, que tsx no resuelve); las rutas sí lo hacen.
	const { getLearner } = await import('./learner');
	const learner = getLearner();
	try {
		await learner.recordWritingAttempt(learnerId, {
			attemptId,
			text,
			taskRef: WRITING_TASK.taskRef,
			genre: WRITING_TASK.genre,
			wordCount
		});
	} catch {
		throw new EvaluationActionError('invalid_attempt');
	}
	const existing = await repo.findByAttempt(learnerId, attemptId);
	if (existing) {
		// Idempotente por attemptId; si estaba not_authorized y ya hay
		// consentimiento, el reenvío la reencola (mismo attempt/evaluation).
		if (existing.status === 'not_authorized' && consent) {
			const retried = await repo.retryQueued(existing.id);
			if (retried) {
				await enqueueWritingEvaluation(existing.id).catch(() => undefined);
				return { evaluationId: existing.id, status: 'queued' };
			}
		}
		return { evaluationId: existing.id, status: asStatus(existing.status) };
	}
	const id = randomUUID();
	const created = await repo.create({
		id,
		learnerId,
		attemptId,
		taskRef: WRITING_TASK.taskRef,
		genre: WRITING_TASK.genre,
		status: consent ? 'queued' : 'not_authorized',
		createdAt: new Date()
	});
	if (created.status === 'queued') {
		await enqueueWritingEvaluation(created.id).catch(() => undefined);
	}
	return { evaluationId: created.id, status: asStatus(created.status) };
}

export interface PlacementEvaluationBand {
	criterion: 'content' | 'communicative_achievement' | 'organisation' | 'language';
	band: number;
}

/** H-402 · vista de evaluación para PlacementWriting (sin autoevaluación). */
export interface PlacementEvaluationView {
	evaluationId: string;
	status: EvaluationStatus;
	consent: boolean;
	polling: boolean;
	lowConfidence: boolean | null;
	partial: boolean | null;
	canRetry: boolean;
	bands: PlacementEvaluationBand[] | null;
	/** H-316: mismas prioridades derivadas del feedback H-411 existente. */
	priorities: WritingPriority[];
}

/**
 * H-402 · `?/submit`: mismo motor H-411 (Attempt Writing + evaluation +
 * `writing-evaluation`), pero solo exige ≥150 palabras (no hay máximo 180) y
 * no usa autoevaluación. Idempotente por `attemptId`; sin consentimiento →
 * `not_authorized` (0 LLM/0 job). El consentimiento lo valida el motor H-411.
 */
export async function submitPlacementWriting(
	actor: Actor,
	input: { attemptId: string; text: string },
	options?: { taskRef: string; genre: 'essay'; minWords: number }
): Promise<{ evaluationId: string; status: EvaluationStatus }> {
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new EvaluationActionError('invalid_attempt');
	const text = typeof input.text === 'string' ? input.text.trim() : '';
	const taskRef = options?.taskRef ?? WRITING_TASK.taskRef;
	const genre = options?.genre ?? WRITING_TASK.genre;
	const minWords = options?.minWords ?? WRITING_TASK.minWords;
	if (text.length === 0 || countWords(text) < minWords) {
		throw new EvaluationActionError('invalid_text');
	}
	const learnerId = actor.userId;
	const consent = await hasTransferConsent(learnerId);
	const { getLearner } = await import('./learner');
	const learner = getLearner();
	try {
		await learner.recordWritingAttempt(learnerId, {
			attemptId,
			text,
			taskRef,
			genre,
			wordCount: countWords(text)
		});
	} catch {
		throw new EvaluationActionError('invalid_attempt');
	}
	const existing = await repo.findByAttempt(learnerId, attemptId);
	if (existing) {
		if (existing.status === 'not_authorized' && consent) {
			const retried = await repo.retryQueued(existing.id);
			if (retried) {
				await enqueueWritingEvaluation(existing.id).catch(() => undefined);
				return { evaluationId: existing.id, status: 'queued' };
			}
		}
		return { evaluationId: existing.id, status: asStatus(existing.status) };
	}
	const id = randomUUID();
	const created = await repo.create({
		id,
		learnerId,
		attemptId,
		taskRef,
		genre,
		status: consent ? 'queued' : 'not_authorized',
		createdAt: new Date()
	});
	if (created.status === 'queued') {
		await enqueueWritingEvaluation(created.id).catch(() => undefined);
	}
	return { evaluationId: created.id, status: asStatus(created.status) };
}

/**
 * H-402 · bandas directamente (sin autoevaluación y sin evidencia/why):
 * solo 4 criterios 0–5, Low confidence y partial. Nunca llama al LLM.
 */
export async function getPlacementEvaluationView(
	actor: Actor,
	evaluationId: string
): Promise<PlacementEvaluationView | null> {
	const row = await repo.findByIdForLearner(evaluationId, actor.userId);
	if (!row) return null;
	const { getLearner } = await import('./learner');
	const attempt = await getLearner().getAttempt(actor.userId, row.attemptId);
	const text = textOfAttempt(attempt);
	if (text === null) return null;
	const consent = await hasTransferConsent(actor.userId);
	const ready = row.status === 'completed' || row.status === 'partial';
	const canRetry = row.status === 'pending' || (row.status === 'not_authorized' && consent);
	let bands: PlacementEvaluationBand[] | null = null;
	let priorities: WritingPriority[] = [];
	let partial: boolean | null = ready ? row.status === 'partial' : null;
	if (ready) {
		const content = getContent().evaluation;
		const result = await content.writingFeedback({
			output: row.output,
			text,
			lowConfidence: row.lowConfidence,
			lowConfidenceSource: asLowSource(row.lowConfidenceSource),
			sigma: row.sigma ?? (row.lowConfidence ? 15 : 10),
			versions: {
				promptVersion: row.promptVersion,
				rubricVersion: row.rubricVersion,
				anchorSetVersion: row.anchorSetVersion,
				model: row.model
			}
		});
		if (result.ok) {
			const byCriterion = new Map(result.feedback.criteria.map((c) => [c.criterion, c.band]));
			const ordered: PlacementEvaluationBand['criterion'][] = [
				'content',
				'communicative_achievement',
				'organisation',
				'language'
			];
			bands = ordered
				.map((criterion) => ({ criterion, band: byCriterion.get(criterion) }))
				.filter((entry): entry is PlacementEvaluationBand => typeof entry.band === 'number');
			partial = partial === true || result.feedback.partial === true;
			priorities = deriveWritingPriorities(result.feedback);
		}
	}
	return {
		evaluationId: row.id,
		status: asStatus(row.status),
		consent,
		polling: row.status === 'queued' || row.status === 'running',
		lowConfidence: ready ? row.lowConfidence : null,
		partial,
		canRetry,
		bands,
		priorities
	};
}

/**
 * Load de `/app/result/[evaluationId]` (solo dueño). Oculta TODA la evidencia/
 * bandas hasta la autoevaluación; nunca llama al LLM.
 */
export async function getEvaluationView(
	actor: Actor,
	evaluationId: string
): Promise<EvaluationView | null> {
	const row = await repo.findByIdForLearner(evaluationId, actor.userId);
	if (!row) return null;
	const { getLearner } = await import('./learner');
	const attempt = await getLearner().getAttempt(actor.userId, row.attemptId);
	const text = textOfAttempt(attempt);
	if (text === null) return null;
	const consent = await hasTransferConsent(actor.userId);
	const self = storedSelfAssessment(row);
	const selfAssessed = self !== null;
	const origin = await getEvaluationOrigin(actor.userId, { id: row.id, taskRef: row.taskRef });
	// H-316: placement y semanal no tienen autoevaluación; su feedback se
	// muestra directo. La práctica H-411 mantiene la autoevaluación previa.
	const autoFeedback = origin !== 'practice';
	const ready = row.status === 'completed' || row.status === 'partial';
	const canRetry = row.status === 'pending' || (row.status === 'not_authorized' && consent);
	const canSelfAssess = origin === 'practice' && ready && !selfAssessed;
	let feedback: WritingFeedbackView | null = null;
	let compare: Array<{ criterion: string; selfBand: number; aiBand: number | null }> | null = null;
	let versions: EvaluationView['evaluation']['versions'] = null;
	if (ready && ((selfAssessed && self) || autoFeedback)) {
		const content = getContent().evaluation;
		const result = await content.writingFeedback({
			output: row.output,
			text,
			...(self ? { selfAssessment: selfAssessmentInput(self) } : {}),
			lowConfidence: row.lowConfidence,
			lowConfidenceSource: asLowSource(row.lowConfidenceSource),
			sigma: row.sigma ?? (row.lowConfidence ? 15 : 10),
			versions: {
				promptVersion: row.promptVersion,
				rubricVersion: row.rubricVersion,
				anchorSetVersion: row.anchorSetVersion,
				model: row.model
			}
		});
		if (result.ok) {
			feedback = result.feedback;
			compare = self ? buildCompare(feedback, self) : null;
		}
		versions = {
			rubricVersion: row.rubricVersion,
			promptVersion: row.promptVersion,
			anchorSetVersion: row.anchorSetVersion,
			provider: row.provider,
			model: row.model,
			calibrated: row.calibrated
		};
	}
	const shown = ready && feedback !== null && (selfAssessed || autoFeedback);
	const priorities = shown && feedback ? deriveWritingPriorities(feedback) : [];
	const runCount = Array.isArray(row.runs) ? (row.runs as unknown[]).length : 2;
	return {
		evaluationId: row.id,
		attemptId: row.attemptId,
		status: asStatus(row.status),
		consent,
		polling: row.status === 'queued' || row.status === 'running',
		text,
		task: WRITING_TASK,
		origin,
		taskRef: row.taskRef,
		createdAt: row.createdAt.toISOString(),
		priorities,
		evaluation: {
			id: row.id,
			attemptId: row.attemptId,
			status: asStatus(row.status),
			selfAssessed,
			selfAssessment: self,
			// Hasta autoevaluar no se filtra nada de la IA (ni Low confidence/σ).
			lowConfidence: shown ? row.lowConfidence : null,
			lowConfidenceSource: shown ? asLowSource(row.lowConfidenceSource) : null,
			sigma: shown ? asSigma(row.sigma, row.lowConfidence) : null,
			partial: shown ? (feedback?.partial ?? row.status === 'partial') : null,
			runCount: shown ? (runCount === 3 ? 3 : 2) : null,
			thirdRun: shown ? runCount === 3 : null,
			canRetry,
			canSelfAssess,
			versions: shown ? versions : null,
			compare: shown ? compare : null,
			feedback: shown ? feedback : null
		}
	};
}

/** `?/self-assessment`: 4 criterios 0–5; una sola vez, inmutable. */
export async function submitSelfAssessment(
	actor: Actor,
	input: {
		evaluationId: string;
		selfAssessment: unknown;
	}
): Promise<{ selfAssessment: WritingSelfAssessment }> {
	const row = await repo.findByIdForLearner(input.evaluationId, actor.userId);
	if (!row) throw new EvaluationActionError('evaluation_not_found');
	// H-316: solo la práctica H-411 tiene autoevaluación; placement y semanal
	// muestran el feedback directo (sin pedirla).
	const origin = await getEvaluationOrigin(actor.userId, { id: row.id, taskRef: row.taskRef });
	if (origin !== 'practice') throw new EvaluationActionError('not_eligible');
	const parsed = parseSelfAssessment(input.selfAssessment);
	if (!parsed.ok) throw new EvaluationActionError('invalid_self_assessment');
	const existing = storedSelfAssessment(row);
	if (existing) {
		if (sameSelfAssessment(existing, parsed.value)) return { selfAssessment: existing };
		throw new EvaluationActionError('self_assessment_locked');
	}
	if (row.status !== 'completed' && row.status !== 'partial') {
		throw new EvaluationActionError('evaluation_not_ready');
	}
	const saved = await repo.saveSelfAssessment(row.id, actor.userId, parsed.value, new Date());
	if (saved) return { selfAssessment: parsed.value };
	const reloaded = await repo.findByIdForLearner(row.id, actor.userId);
	const now = reloaded ? storedSelfAssessment(reloaded) : null;
	if (now && sameSelfAssessment(now, parsed.value)) return { selfAssessment: now };
	throw new EvaluationActionError('self_assessment_locked');
}

/** `?/retry-evaluation`: solo pending o not_authorized (con consentimiento). */
export async function retryEvaluation(
	actor: Actor,
	evaluationId: string
): Promise<{ status: EvaluationStatus }> {
	const row = await repo.findByIdForLearner(evaluationId, actor.userId);
	if (!row) throw new EvaluationActionError('evaluation_not_found');
	const retryable = row.status === 'pending' || row.status === 'not_authorized';
	if (!retryable) return { status: asStatus(row.status) };
	if (row.status === 'not_authorized' && !(await hasTransferConsent(actor.userId))) {
		throw new EvaluationActionError('consent_required');
	}
	const retried = await repo.retryQueued(row.id);
	if (retried) {
		await enqueueWritingEvaluation(row.id).catch(() => undefined);
		return { status: 'queued' };
	}
	const current = await repo.findByIdForLearner(row.id, actor.userId);
	return { status: asStatus(current?.status ?? row.status) };
}

/** Un fallo de corrida (H-410 error / validación content) → pending. */
type RunResult =
	| {
			status: 'ok';
			output: unknown;
			bands: WritingBands;
			run: EvaluationRunRecord;
	  }
	| { status: 'not_authorized' }
	| { status: 'error' };

/** H-503: consigna semanal custom del borrador (solo `task_ref='WEEKLY'`). */
async function weeklyTaskText(row: EvaluationRow): Promise<string | null> {
	const rows = await pool.query<{ task: { taskText?: unknown } | null }>(
		`select task from learner.drafts where learner_id=$1 and evaluation_id=$2 limit 1`,
		[row.learnerId, row.id]
	);
	let taskText = rows.rows[0]?.task?.taskText;
	if (typeof taskText !== 'string' || taskText.trim().length === 0) {
		// H-504: la evaluación v2 de `?/submit-v2` vive en `upgrade_passes.v2_evaluation_id`
		// y la consigna semanal (taskText) sigue en el `drafts` de esa producción.
		const v2Rows = await pool.query<{ task: { taskText?: unknown } | null }>(
			`select d.task
			   from learner.upgrade_passes p
			   join learner.drafts d on d.id = p.draft_id
			  where p.learner_id=$1 and p.v2_evaluation_id=$2 limit 1`,
			[row.learnerId, row.id]
		);
		taskText = v2Rows.rows[0]?.task?.taskText;
	}
	return typeof taskText === 'string' && taskText.trim().length > 0 ? taskText : null;
}

/**
 * H-405 · consigna de Writing de la reevaluación (C-10, PW-2). Se evalúa con
 * el mismo motor H-411 y el mismo prompt/rúbrica que PW-1, pero con la
 * consigna real de la forma B; el texto del YAML no sale al cliente.
 */
async function reassessmentWritingTaskText(): Promise<string | null> {
	try {
		const raw = parseYaml(
			await readFile(
				path.resolve(process.cwd(), 'content', 'reassessment', 'production-prompts.yaml'),
				'utf8'
			)
		) as { writing?: { instructions?: unknown; notes?: unknown } };
		const instructions =
			typeof raw.writing?.instructions === 'string' ? raw.writing.instructions.trim() : '';
		if (!instructions) return null;
		const lines = [`Instructions: ${instructions}`];
		const notes = raw.writing?.notes;
		if (notes && typeof notes === 'object' && !Array.isArray(notes)) {
			const entries = Object.entries(notes as Record<string, unknown>);
			if (entries.length > 0) lines.push('Notes:');
			for (const [key, value] of entries) {
				if (Array.isArray(value)) {
					lines.push(`${key}:`);
					for (const entry of value) {
						lines.push(`- ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`);
					}
				} else if (typeof value === 'string') {
					lines.push(`${key}: ${value}`);
				}
			}
		}
		return lines.join('\n');
	} catch {
		return null;
	}
}

async function runOnce(row: EvaluationRow, text: string): Promise<RunResult> {
	const content = getContent().evaluation;
	const taskText =
		row.taskRef === 'WEEKLY'
			? await weeklyTaskText(row)
			: row.taskRef === 'PW-2'
				? await reassessmentWritingTaskText()
				: null;
	const result = await evaluateWriting({
		text,
		genre: (row.genre === 'email_letter' ? 'email_letter' : 'essay'),
		taskRef: row.taskRef,
		learnerId: row.learnerId,
		allowExtraImprovements: true,
		...(taskText ? { taskText, purpose: 'weekly_writing' as const } : {})
	});
	if (result.status === 'not_authorized') return { status: 'not_authorized' };
	if (result.status !== 'ok') return { status: 'error' };
	// Validación determinista de content: schema/criterios inválidos → fallo de
	// corrida; citas inválidas se descartan y banda sin evidencia = null.
	const validation = await content.validateWritingOutput({ output: result.output, text });
	if (!validation.ok) return { status: 'error' };
	const runFeedback = await content.writingFeedback({ output: result.output, text });
	if (!runFeedback.ok) return { status: 'error' };
	const bands = emptyBands();
	for (const criterion of runFeedback.feedback.criteria) {
		bands[criterion.criterion] = criterion.band;
	}
	return {
		status: 'ok',
		output: validation.output,
		bands,
		run: {
			output: validation.output,
			bands,
			usage: result.usage,
			provider: result.provider,
			model: result.model,
			promptVersion: result.promptVersion,
			rubricVersion: result.rubricVersion,
			anchorSetVersion: result.anchorSetVersion,
			attempts: result.attempts
		}
	};
}

/**
 * Procesa una evaluación `queued` (worker/scan): claim atómico, consentimiento
 * fail-closed, 2 corridas (+3.ª si dispersión ≥2), valida con content, agrega y
 * persiste. Idempotente: si otro worker la reclamó, no hace nada.
 * Nunca guarda el texto del alumno en la evaluación ni en logs.
 */
export async function processWritingEvaluation(
	evaluationId: string
): Promise<EvaluationStatus | null> {
	const claimed = await repo.claimQueued(evaluationId, new Date());
	const row = await repo.findById(evaluationId);
	if (!row) return null;
	if (!claimed) return asStatus(row.status);
	const at = new Date();
	try {
		// Worker: lectura directa del texto del Attempt (solo dueño; no se
		// guarda en evaluations ni en logs). Evita cargar el root de learner en
		// tsx (su fuente C-01 usa `?raw`, no resoluble fuera de Vite).
		const attemptRows = await pool.query<{ response: unknown }>(
			'select response from learner.attempts where id = $1 and learner_id = $2',
			[row.attemptId, row.learnerId]
		);
		const response = attemptRows.rows[0]?.response;
		const textValue =
			response && typeof response === 'object'
				? (response as { text?: unknown }).text
				: null;
		const text = typeof textValue === 'string' && textValue.trim().length > 0 ? textValue : null;
		if (text === null) {
			await repo.markPending(row.id, at);
			return 'pending';
		}
		if (!(await hasTransferConsent(row.learnerId))) {
			await repo.markNotAuthorized(row.id, at);
			return 'not_authorized';
		}
		let calibrationLow = true;
		let calibrated = false;
		try {
			const cal = await getCalibration().getAdminCalibration();
			calibrated = cal.state === 'approved' && cal.run?.passes === true;
			calibrationLow =
				cal.lowConfidence ||
				cal.state !== 'approved' ||
				cal.run?.passes !== true ||
				cal.run?.externalReference?.currentPassing !== true;
		} catch {
			calibrationLow = true;
			calibrated = false;
		}
		const runs: RunResult[] = [];
		const first = await runOnce(row, text);
		if (first.status === 'not_authorized') {
			await repo.markNotAuthorized(row.id, at);
			return 'not_authorized';
		}
		if (first.status !== 'ok') {
			await repo.markPending(row.id, at);
			return 'pending';
		}
		runs.push(first);
		const second = await runOnce(row, text);
		if (second.status === 'not_authorized') {
			await repo.markNotAuthorized(row.id, at);
			return 'not_authorized';
		}
		if (second.status !== 'ok') {
			await repo.markPending(row.id, at);
			return 'pending';
		}
		runs.push(second);
		if (needsThirdRun(first.bands, second.bands)) {
			const third = await runOnce(row, text);
			if (third.status === 'not_authorized') {
				await repo.markNotAuthorized(row.id, at);
				return 'not_authorized';
			}
			if (third.status !== 'ok') {
				await repo.markPending(row.id, at);
				return 'pending';
			}
			runs.push(third);
		}
		const okRuns = runs.filter(
			(run): run is Extract<RunResult, { status: 'ok' }> => run.status === 'ok'
		);
		const aggregate = aggregateBands(okRuns.map((run) => run.bands));
		const low = lowConfidenceFor(calibrationLow, aggregate.dispersion);
		const base = okRuns[0];
		const finalOutput = composeFinalOutput(base.output, aggregate.bands);
		const versions = {
			promptVersion: base.run.promptVersion,
			rubricVersion: base.run.rubricVersion,
			anchorSetVersion: base.run.anchorSetVersion,
			model: base.run.model
		};
		// `partial` = banda omitida o strength inválido, según content (RN-10).
		const feedback = await getContent().evaluation.writingFeedback({
			output: finalOutput,
			text,
			lowConfidence: low.lowConfidence,
			lowConfidenceSource: low.lowConfidenceSource,
			sigma: low.sigma,
			versions
		});
		if (!feedback.ok) {
			await repo.markPending(row.id, at);
			return 'pending';
		}
		const partial = feedback.feedback.partial;
		const status: EvaluationStatus = partial ? 'partial' : 'completed';
		await repo.complete(row.id, {
			status,
			output: finalOutput,
			runs: okRuns.map((run) => run.run),
			bands: aggregate.bands,
			lowConfidence: low.lowConfidence,
			lowConfidenceSource: low.lowConfidenceSource,
			sigma: low.sigma,
			rubricVersion: versions.rubricVersion,
			promptVersion: versions.promptVersion,
			anchorSetVersion: versions.anchorSetVersion,
			provider: base.run.provider,
			model: base.run.model,
			calibrated,
			completedAt: at
		});
		// H-811 · hook fail-open: el feedback ya está persistido; si la Libreta
		// falla, la evaluación sigue completada y el backfill la recupera.
		await recordNotebookWritingEvaluation(row.id).catch(() => undefined);
		return status;
	} catch {
		await repo.markPending(row.id, at).catch(() => undefined);
		return 'pending';
	}
}

export interface WritingEvaluationScanSummary {
	processed: number;
	completed: number;
	partial: number;
	pending: number;
	notAuthorized: number;
	failed: number;
}

/** `pnpm worker -- --writing-evaluations --once`: procesa cola y sale. */
export async function runWritingEvaluationsOnce(): Promise<WritingEvaluationScanSummary> {
	const summary: WritingEvaluationScanSummary = {
		processed: 0,
		completed: 0,
		partial: 0,
		pending: 0,
		notAuthorized: 0,
		failed: 0
	};
	const queued = await repo.listQueued(50);
	for (const row of queued) {
		summary.processed += 1;
		try {
			const status = await processWritingEvaluation(row.id);
			if (status === 'completed') summary.completed += 1;
			else if (status === 'partial') summary.partial += 1;
			else if (status === 'pending') summary.pending += 1;
			else if (status === 'not_authorized') summary.notAuthorized += 1;
			else if (status === null) summary.failed += 1;
		} catch {
			summary.failed += 1;
		}
	}
	return summary;
}

/** Cierra el pool de la app (solo worker `--writing-evaluations --once`). */
export async function closeEvaluations(): Promise<void> {
	await pool.end().catch(() => undefined);
}

/** Worker de cola: procesa un job `{evaluationId}`. */
export async function processWritingEvaluationJob(evaluationId: string): Promise<EvaluationStatus | null> {
	return processWritingEvaluation(evaluationId);
}

export { WRITING_EVAL_CRITERIA };
export type { EvaluationRow, EvaluationStatus };
