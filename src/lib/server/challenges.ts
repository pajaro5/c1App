/**
 * H-613 · impugnación Writing + panel IA (evaluacion.md §8/§8.1; CU-18/CU-25a).
 * - `?/challenge`: 1 criterio + cita literal + banda pedida; crea `queued`
 *   (sin LLM síncrono). `?/escalate`: solo `kept` → `panel_queued`.
 * - Worker `--challenges --once`: `challenge-v1` rerun (1 corrida) y panel
 *   (3 corridas independientes, anclas C-04 de banda dada/pedida, mediana).
 * - Cambio de banda = nueva fila `evaluations` (versión+1, original
 *   conservada, anterior `changed`), `score_observations` reemplazada si
 *   existe; sin recalcular estimaciones/plan. Outbox sin texto/quote/reason.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { getCalibration } from './calibration';
import type { Actor } from './auth/identity';

export const CHALLENGE_CRITERIA = ['content', 'communicative_achievement', 'organisation', 'language'] as const;
export type ChallengeCriterion = (typeof CHALLENGE_CRITERIA)[number];
export type ChallengeStatus =
	| 'queued'
	| 'running'
	| 'kept'
	| 'changed'
	| 'panel_queued'
	| 'panel_running'
	| 'panel_kept'
	| 'panel_changed'
	| 'pending'
	| 'not_authorized';

export class ChallengeActionError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'ChallengeActionError';
		this.code = code;
		this.status = status;
	}
}

interface EvaluationRow {
	id: string;
	learner_id: string;
	attempt_id: string;
	kind: string;
	genre: string | null;
	task_ref: string;
	status: string;
	output: unknown;
	runs: unknown;
	low_confidence: boolean;
	bands: Record<string, number | null> | null;
	self_assessment: unknown;
	self_assessment_at: Date | null;
	rubric_version: string;
	prompt_version: string;
	anchor_set_version: string;
	provider: string;
	model: string;
	calibrated: boolean;
	version: number;
	parent_evaluation_id: string | null;
	superseded_by: string | null;
	created_at: Date;
	completed_at: Date | null;
}

interface ChallengeRow {
	id: string;
	evaluation_id: string;
	learner_id: string;
	criterion: ChallengeCriterion;
	quote: string;
	quote_start: number;
	quote_end: number;
	reason: string | null;
	original_band: number;
	requested_band: number;
	status: ChallengeStatus;
	rerun_band: number | null;
	rerun_evaluation_id: string | null;
	panel_bands: number[] | null;
	panel_runs: Array<Record<string, unknown>> | null;
	panel_candidate: boolean;
	final_band: number | null;
	final_evaluation_id: string | null;
	failure_code: string | null;
	escalated_at: Date | null;
	created_at: Date;
	updated_at: Date;
	completed_at: Date | null;
}

const EVAL_COLUMNS = `id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs,
 low_confidence, bands, self_assessment, self_assessment_at, rubric_version, prompt_version,
 anchor_set_version, provider, model, calibrated, version, parent_evaluation_id, superseded_by,
 created_at, completed_at`;
const CHALLENGE_COLUMNS = `id, evaluation_id, learner_id, criterion, quote, quote_start, quote_end,
 reason, original_band, requested_band, status, rerun_band, rerun_evaluation_id, panel_bands,
 panel_runs, panel_candidate, final_band, final_evaluation_id, failure_code, escalated_at,
 created_at, updated_at, completed_at`;

async function evaluationById(id: string): Promise<EvaluationRow | null> {
	const rows = await pool.query<EvaluationRow>(`select ${EVAL_COLUMNS} from assessment.evaluations where id=$1`, [id]);
	return rows.rows[0] ?? null;
}

/** Resuelve la punta de la cadena de versiones a partir de un id (original o hija). */
export async function resolveLatestEvaluationId(learnerId: string, evaluationId: string): Promise<string | null> {
	let row = await evaluationById(evaluationId);
	if (!row || row.learner_id !== learnerId) return null;
	for (let i = 0; i < 20 && row.superseded_by; i += 1) {
		const next = await evaluationById(row.superseded_by);
		if (!next) break;
		row = next;
	}
	return row.id;
}

async function evaluationChain(learnerId: string, anyId: string): Promise<EvaluationRow[]> {
	const row = await evaluationById(anyId);
	if (!row || row.learner_id !== learnerId) return [];
	let root = row;
	for (let i = 0; i < 20 && root.parent_evaluation_id; i += 1) {
		const parent = await evaluationById(root.parent_evaluation_id);
		if (!parent) break;
		root = parent;
	}
	const chain: EvaluationRow[] = [root];
	for (let i = 0; i < 20 && chain[chain.length - 1].superseded_by; i += 1) {
		const next = await evaluationById(chain[chain.length - 1].superseded_by!);
		if (!next) break;
		chain.push(next);
	}
	return chain;
}

async function attemptText(attemptId: string): Promise<string> {
	const rows = await pool.query<{ text: string | null }>(
		`select response->>'text' as text from learner.attempts where id=$1 limit 1`,
		[attemptId]
	);
	return rows.rows[0]?.text ?? '';
}

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

async function emitChallengeOutbox(
	eventType: 'ChallengeOpened' | 'ChallengeEscalated' | 'ChallengeCompleted',
	challenge: ChallengeRow
): Promise<void> {
	await pool.query(
		`insert into assessment.challenge_outbox (id, event_type, challenge_id, evaluation_id, learner_id, payload, created_at)
		 values ($1,$2,$3,$4,$5,$6::jsonb,now())`,
		[
			randomUUID(),
			eventType,
			challenge.id,
			challenge.evaluation_id,
			challenge.learner_id,
			JSON.stringify({
				challengeId: challenge.id,
				evaluationId: challenge.evaluation_id,
				learnerId: challenge.learner_id,
				criterion: challenge.criterion,
				originalBand: challenge.original_band,
				requestedBand: challenge.requested_band,
				status: challenge.status,
				finalBand: challenge.final_band,
				finalEvaluationId: challenge.final_evaluation_id
			})
		]
	);
}

async function challengeById(id: string): Promise<ChallengeRow | null> {
	const rows = await pool.query<ChallengeRow>(`select ${CHALLENGE_COLUMNS} from assessment.challenges where id=$1`, [id]);
	return rows.rows[0] ?? null;
}

async function challengesForChain(chainIds: string[]): Promise<ChallengeRow[]> {
	if (chainIds.length === 0) return [];
	const rows = await pool.query<ChallengeRow>(
		`select ${CHALLENGE_COLUMNS} from assessment.challenges
		  where evaluation_id = any($1::uuid[]) order by created_at asc`,
		[chainIds]
	);
	return rows.rows;
}

export interface ChallengeCriterionView {
	status: ChallengeStatus | 'none';
	challengeId?: string;
	canChallenge: boolean;
	canEscalate: boolean;
	originalBand: number;
	requestedBand: number | null;
	newBand?: number;
	panel?: {
		status: ChallengeStatus;
		bands: number[] | null;
		median: number | null;
		finalBand: number | null;
		candidate: boolean;
	};
	quote?: string;
	requested?: { band: number; reason: string | null; quote: string };
	failureCode?: string | null;
}

export interface EvaluationChallengesView {
	version: number;
	isLatest: true;
	challengeOpen: boolean;
	/** H-613: bandas de la punta (el load solo las expone tras autoevaluación y si hubo challenge). */
	bands: Record<ChallengeCriterion, number | null>;
	hasChallenges: boolean;
	byCriterion: Record<ChallengeCriterion, ChallengeCriterionView>;
}

function openStatus(status: ChallengeStatus): boolean {
	return ['queued', 'running', 'panel_queued', 'panel_running'].includes(status);
}

function toCriterionView(
	row: EvaluationRow,
	challenges: ChallengeRow[],
	criterion: ChallengeCriterion
): ChallengeCriterionView {
	const band = row.bands?.[criterion];
	const current = typeof band === 'number' ? band : 0;
	const history = challenges.filter((challenge) => challenge.criterion === criterion);
	const latest = history[history.length - 1];
	const anyOpen = challenges.some((challenge) => openStatus(challenge.status));
	const selfDone = row.self_assessment !== null && row.self_assessment !== undefined;
	const eligibleStatus = ['completed', 'partial', 'changed'].includes(row.status) && row.kind === 'writing';
	if (!latest) {
		return {
			status: 'none',
			canChallenge: eligibleStatus && selfDone && current < 5 && !anyOpen,
			canEscalate: false,
			originalBand: current,
			requestedBand: null
		};
	}
	const open = openStatus(latest.status);
	const final = ['changed', 'panel_changed', 'panel_kept', 'kept'].includes(latest.status);
	return {
		status: latest.status,
		challengeId: latest.id,
		canChallenge: eligibleStatus && selfDone && current < 5 && !anyOpen && history.length === 0,
		canEscalate: latest.status === 'kept' && !latest.escalated_at,
		originalBand: latest.original_band,
		requestedBand: latest.requested_band,
		...(['changed', 'panel_changed'].includes(latest.status) && latest.final_band != null
			? { newBand: latest.final_band }
			: {}),
		...(latest.status.startsWith('panel') || latest.escalated_at
			? {
					panel: {
						status: latest.status,
						bands: latest.panel_bands,
						median: latest.panel_bands?.length === 3 ? [...latest.panel_bands].sort((a, b) => a - b)[1] ?? null : null,
						finalBand: latest.final_band,
						candidate: latest.panel_candidate
					}
				}
			: {}),
		...(final || open || latest.status === 'pending' || latest.status === 'not_authorized'
			? {
					quote: latest.quote,
					requested: { band: latest.requested_band, reason: latest.reason, quote: latest.quote }
				}
			: {}),
		failureCode: latest.failure_code
	};
}

/** Load extendido para `/app/result/[evaluationId]` (H-411 + bloque challenge). */
export async function getEvaluationChallengesView(
	actor: Actor,
	evaluationId: string
): Promise<{ tipId: string; view: EvaluationChallengesView | null }> {
	const tipId = await resolveLatestEvaluationId(actor.userId, evaluationId);
	if (!tipId) return { tipId: '', view: null };
	const tip = await evaluationById(tipId);
	if (!tip) return { tipId: '', view: null };
	const chain = await evaluationChain(actor.userId, tipId);
	const challenges = await challengesForChain(chain.map((row) => row.id));
	const byCriterion = {} as Record<ChallengeCriterion, ChallengeCriterionView>;
	for (const criterion of CHALLENGE_CRITERIA) byCriterion[criterion] = toCriterionView(tip, challenges, criterion);
	const bands = {} as Record<ChallengeCriterion, number | null>;
	for (const criterion of CHALLENGE_CRITERIA) {
		const band = tip.bands?.[criterion];
		bands[criterion] = typeof band === 'number' ? band : null;
	}
	return {
		tipId,
		view: {
			version: tip.version,
			isLatest: true,
			challengeOpen: challenges.some((challenge) => openStatus(challenge.status)),
			bands,
			hasChallenges: challenges.length > 0,
			byCriterion
		}
	};
}

/** `?/challenge`: valida y crea `queued` (sin LLM síncrono). */
export async function openChallenge(
	actor: Actor,
	input: { evaluationId: string; criterion: string; quote: string; requestedBand: number; reason?: string }
): Promise<{ challengeId: string; idempotent: boolean }> {
	const learnerId = actor.userId;
	const tipId = await resolveLatestEvaluationId(learnerId, input.evaluationId);
	if (!tipId) throw new ChallengeActionError('not_found', 404);
	const tip = (await evaluationById(tipId))!;
	if (tip.kind !== 'writing') throw new ChallengeActionError('not_eligible', 409);
	if (!['completed', 'partial', 'changed'].includes(tip.status)) throw new ChallengeActionError('not_eligible', 409);
	if (tip.self_assessment === null || tip.self_assessment === undefined) {
		throw new ChallengeActionError('not_eligible', 409);
	}
	const criterion = input.criterion as ChallengeCriterion;
	if (!CHALLENGE_CRITERIA.includes(criterion)) throw new ChallengeActionError('invalid_criterion', 400);
	const band = tip.bands?.[criterion];
	if (typeof band !== 'number' || band >= 5) throw new ChallengeActionError('not_eligible', 409);
	const quote = typeof input.quote === 'string' ? input.quote.trim() : '';
	if (quote.length < 3 || quote.length > 200) throw new ChallengeActionError('invalid_quote', 400);
	const text = await attemptText(tip.attempt_id);
	const start = text.indexOf(quote);
	if (start < 0) throw new ChallengeActionError('quote_not_found', 400);
	const requestedBand = input.requestedBand;
	if (!Number.isInteger(requestedBand) || requestedBand < 0 || requestedBand > 5 || requestedBand <= band) {
		throw new ChallengeActionError('invalid_band', 400);
	}
	const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
	if (reason.length > 240) throw new ChallengeActionError('invalid_reason', 400);
	const chain = await evaluationChain(learnerId, tipId);
	const existing = await challengesForChain(chain.map((row) => row.id));
	const sameCriterion = existing.find((challenge) => challenge.criterion === criterion);
	if (sameCriterion) {
		if (openStatus(sameCriterion.status)) return { challengeId: sameCriterion.id, idempotent: true };
		throw new ChallengeActionError('criterion_challenged', 409);
	}
	if (existing.some((challenge) => openStatus(challenge.status))) {
		throw new ChallengeActionError('challenge_open', 409);
	}
	const now = new Date();
	const id = randomUUID();
	try {
		await pool.query(
			`insert into assessment.challenges
			 (id, evaluation_id, learner_id, criterion, quote, quote_start, quote_end, reason,
			  original_band, requested_band, status, rerun_band, rerun_evaluation_id, panel_bands,
			  panel_runs, panel_candidate, final_band, final_evaluation_id, failure_code,
			  escalated_at, created_at, updated_at, completed_at)
			 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued',null,null,null,null,false,null,null,
			         null,null,$11,$11,null)`,
			[id, tipId, learnerId, criterion, quote, start, start + quote.length, reason || null, band, requestedBand, now]
		);
	} catch (caught) {
		const message = caught instanceof Error ? caught.message : '';
		if (message.includes('challenges_evaluation_criterion_unique')) throw new ChallengeActionError('criterion_challenged', 409);
		if (message.includes('challenges_one_open')) throw new ChallengeActionError('challenge_open', 409);
		throw caught;
	}
	const created = (await challengeById(id))!;
	await emitChallengeOutbox('ChallengeOpened', created);
	return { challengeId: id, idempotent: false };
}

/** `?/escalate`: solo `kept` → `panel_queued` (idempotente si ya está en panel/final). */
export async function escalateChallenge(actor: Actor, challengeId: string): Promise<void> {
	if (!challengeId) throw new ChallengeActionError('invalid_state', 400);
	const challenge = await challengeById(challengeId);
	if (!challenge || challenge.learner_id !== actor.userId) throw new ChallengeActionError('not_found', 404);
	if (['panel_queued', 'panel_running', 'panel_kept', 'panel_changed'].includes(challenge.status)) return;
	if (challenge.status !== 'kept') throw new ChallengeActionError('not_escalatable', 409);
	// Otra impugnación abierta en la evaluación impide escalar (una abierta por evaluación).
	const chain = await evaluationChain(actor.userId, challenge.evaluation_id);
	const openOther = (await challengesForChain(chain.map((row) => row.id))).some(
		(other) => other.id !== challenge.id && openStatus(other.status)
	);
	if (openOther) throw new ChallengeActionError('challenge_open', 409);
	const now = new Date();
	const updated = await pool.query(
		`update assessment.challenges set status='panel_queued', escalated_at=coalesce(escalated_at,$2), updated_at=$2
		  where id=$1 and status='kept'`,
		[challengeId, now]
	);
	if ((updated.rowCount ?? 0) > 0) {
		await emitChallengeOutbox('ChallengeEscalated', (await challengeById(challengeId))!);
	}
}

/** `?/retry-challenge`: pending/not_authorized (o panel pending) → re-encola el paso fallido. */
export async function retryChallenge(actor: Actor, challengeId: string): Promise<void> {
	if (!challengeId) throw new ChallengeActionError('invalid_state', 400);
	const challenge = await challengeById(challengeId);
	if (!challenge || challenge.learner_id !== actor.userId) throw new ChallengeActionError('not_found', 404);
	if (!['pending', 'not_authorized'].includes(challenge.status)) throw new ChallengeActionError('not_retryable', 409);
	const nextStatus: ChallengeStatus = challenge.escalated_at ? 'panel_queued' : 'queued';
	await pool.query(
		`update assessment.challenges set status=$2, failure_code=null, updated_at=$3 where id=$1`,
		[challengeId, nextStatus, new Date()]
	);
}

// ---------------------------------------------------------------------------
// Worker `--challenges --once`
// ---------------------------------------------------------------------------

async function calibrationLow(): Promise<{ calibrationLow: boolean; calibrated: boolean }> {
	try {
		const cal = await getCalibration().getAdminCalibration();
		return {
			calibrated: cal.state === 'approved' && cal.run?.passes === true,
			calibrationLow:
				cal.lowConfidence ||
				cal.state !== 'approved' ||
				cal.run?.passes !== true ||
				cal.run?.externalReference?.currentPassing !== true
		};
	} catch {
		return { calibrationLow: true, calibrated: false };
	}
}

interface ContentChallengeApi {
	renderChallengePrompt: (input: {
		mode: 'rerun' | 'panel';
		criterion: ChallengeCriterion;
		firstBand: number;
		requestedBand: number;
		quote: string;
		reason?: string;
		learnerText: string;
		taskRef: string;
		genre?: string;
	}) => Promise<{
		prompt: string;
		promptVersion: string;
		rubricVersion: string;
		anchorSetVersion: string;
	} | null>;
	validateChallengeOutput: (input: {
		output: unknown;
		learnerText: string;
		learnerQuote: string;
		criterion: ChallengeCriterion;
		requestedBand: number;
	}) => { ok: true; band: number; supportsHigherBand: boolean } | { ok: false; reasons: string[] };
}

function contentChallengeApi(): ContentChallengeApi {
	return getContent().evaluation as unknown as ContentChallengeApi;
}

interface RunResult {
	band: number;
	supportsHigherBand: boolean;
	promptVersion: string;
	rubricVersion: string;
	anchorSetVersion: string;
	provider: string;
	model: string;
}

function fakeChallengeBand(mode: 'rerun' | 'panel', originalBand: number, requestedBand: number): number {
	if (mode === 'panel') return Math.min(5, requestedBand);
	const gap = requestedBand - originalBand;
	return gap >= 2 ? Math.min(5, originalBand + 1) : originalBand;
}

function fakeChallengeOutput(criterion: ChallengeCriterion, band: number, learnerText: string, supports: boolean) {
	const quote = learnerText.trim().split(/\s+/).slice(0, 6).join(' ') || learnerText.slice(0, 20);
	return {
		schema_version: 'challenge-v1',
		criterion,
		band,
		evidence: [{ quote, note: 'Synthetic evidence for the fake evaluator.' }],
		explanation: 'Synthetic band for the fake evaluator.',
		learner_quote_supports_higher_band: supports
	};
}

async function runChallengeOnce(
	mode: 'rerun' | 'panel',
	input: {
		criterion: ChallengeCriterion;
		originalBand: number;
		requestedBand: number;
		quote: string;
		reason: string | null;
		learnerText: string;
		taskRef: string;
		genre: string | null;
	}
): Promise<RunResult | null> {
	const content = contentChallengeApi();
	const config = loadAiConfig();
	const rendered = await content.renderChallengePrompt({
		mode,
		criterion: input.criterion,
		firstBand: input.originalBand,
		requestedBand: input.requestedBand,
		quote: input.quote,
		...(input.reason ? { reason: input.reason } : {}),
		learnerText: input.learnerText,
		taskRef: input.taskRef,
		...(input.genre ? { genre: input.genre } : {})
	});
	if (!rendered) return null;
	const validate = (data: unknown) => {
		const validated = content.validateChallengeOutput({
			output: data,
			learnerText: input.learnerText,
			learnerQuote: input.quote,
			criterion: input.criterion,
			requestedBand: input.requestedBand
		});
		return validated.ok
			? { ok: true as const, value: data }
			: { ok: false as const, issues: validated.reasons };
	};
	const fake = config.mode === 'fake' || config.provider === 'fake';
	if (fake) {
		const band = fakeChallengeBand(mode, input.originalBand, input.requestedBand);
		const output = fakeChallengeOutput(input.criterion, band, input.learnerText, input.requestedBand > input.originalBand);
		const validated = content.validateChallengeOutput({
			output,
			learnerText: input.learnerText,
			learnerQuote: input.quote,
			criterion: input.criterion,
			requestedBand: input.requestedBand
		});
		if (!validated.ok) return null;
		return {
			band: validated.band,
			supportsHigherBand: validated.supportsHigherBand,
			promptVersion: rendered.promptVersion,
			rubricVersion: rendered.rubricVersion,
			anchorSetVersion: rendered.anchorSetVersion,
			provider: 'fake',
			model: config.model
		};
	}
	try {
		const client = createDeepSeekClient({ config });
		const at = new Date();
		const result = await client.completeJson<unknown>({
			purpose: 'challenge_eval',
			messages: [
				{ role: 'system', content: 'You are a second independent C1 Advanced examiner. Reply only with JSON.' },
				{ role: 'user', content: rendered.prompt }
			],
			temperature: 0.2,
			timeoutMs: config.rubricTimeoutMs,
			validate
		});
		await recordAiUsage({
			learnerId: null,
			purpose: 'challenge_eval',
			provider: result.provider,
			model: result.model,
			promptVersion: rendered.promptVersion,
			rubricVersion: rendered.rubricVersion,
			promptTokens: result.usage.promptTokens,
			completionTokens: result.usage.completionTokens,
			totalTokens: result.usage.totalTokens,
			costUsd: estimateLlmCostUsd({
				provider: result.provider,
				model: result.model,
				promptTokens: result.usage.promptTokens,
				completionTokens: result.usage.completionTokens,
				at
			}),
			latencyMs: 0,
			attempts: result.attempts,
			status: 'ok',
			errorCode: null,
			at
		}).catch(() => undefined);
		const validated = content.validateChallengeOutput({
			output: result.data,
			learnerText: input.learnerText,
			learnerQuote: input.quote,
			criterion: input.criterion,
			requestedBand: input.requestedBand
		});
		if (!validated.ok) return null;
		return {
			band: validated.band,
			supportsHigherBand: validated.supportsHigherBand,
			promptVersion: rendered.promptVersion,
			rubricVersion: rendered.rubricVersion,
			anchorSetVersion: rendered.anchorSetVersion,
			provider: result.provider,
			model: result.model
		};
	} catch {
		return null;
	}
}

function writeScale(sum: number): { scale: number; below: boolean } {
	const raw40 = Math.max(0, Math.min(40, sum * 2));
	const points: Array<[number, number]> = [[10, 142], [16, 160], [24, 180], [34, 200], [40, 210]];
	if (raw40 < points[0][0]) return { scale: 142, below: true };
	for (let i = 0; i < points.length - 1; i += 1) {
		const [r0, s0] = points[i];
		const [r1, s1] = points[i + 1];
		if (raw40 >= r0 && raw40 <= r1) {
			return { scale: Math.round((s0 + ((s1 - s0) * (raw40 - r0)) / (r1 - r0)) * 10) / 10, below: false };
		}
	}
	return { scale: 210, below: false };
}

/** Crea la versión nueva (cambio de banda), marca la anterior `changed` y reemplaza la observación si existe. */
async function createVersion(
	learnerId: string,
	chain: EvaluationRow[],
	criterion: ChallengeCriterion,
	newBand: number,
	run: RunResult,
	now: Date
): Promise<{ newId: string; lowConfidence: boolean; sigma: 15 | 10 }> {
	const tip = chain[chain.length - 1];
	const cal = await calibrationLow();
	const bands: Record<string, number | null> = { ...(tip.bands ?? {}) };
	bands[criterion] = newBand;
	const sum = CHALLENGE_CRITERIA.reduce((total, key) => total + (typeof bands[key] === 'number' ? (bands[key]) : 0), 0);
	const lowConfidence = cal.calibrationLow;
	const sigma: 15 | 10 = lowConfidence ? 15 : 10;
	const newId = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at,
		  version, parent_evaluation_id, superseded_by, changed_criterion, changed_at)
		 values ($1,$2,$3,$4,$5,$6,'completed',$7::jsonb,$8::jsonb,$9,$10,$11,$12::jsonb,$13::jsonb,$14,
		         $15,$16,$17,$18,$19,$20,$21,$21,$22,$23,null,$24,$21)`,
		[
			newId,
			learnerId,
			tip.attempt_id,
			tip.kind,
			tip.genre,
			tip.task_ref,
			tip.output == null ? null : JSON.stringify(tip.output),
			tip.runs == null ? null : JSON.stringify(tip.runs),
			lowConfidence,
			lowConfidence ? 'calibration' : null,
			sigma,
			JSON.stringify(bands),
			tip.self_assessment == null ? null : JSON.stringify(tip.self_assessment),
			tip.self_assessment_at,
			run.rubricVersion,
			run.promptVersion,
			run.anchorSetVersion,
			run.provider,
			run.model,
			cal.calibrated,
			now,
			tip.version + 1,
			tip.id,
			criterion
		]
	);
	await pool.query(
		`update assessment.evaluations set status='changed', superseded_by=$2, changed_at=$3 where id=$1`,
		[tip.id, newId, now]
	);
	// `score_observations` de esta evaluación se reemplaza si existe (idempotente); sin estimates/plan.
	const obs = await pool.query<{ id: string; source: string }>(
		`select id, source from assessment.score_observations
		  where learner_id=$1 and skill='writing' and ref_id = any($2::uuid[])`,
		[learnerId, chain.map((row) => row.id)]
	);
	if (obs.rows.length > 0) {
		const { scale, below } = writeScale(sum);
		await pool.query(
			`delete from assessment.score_observations
			  where learner_id=$1 and skill='writing' and ref_id = any($2::uuid[])`,
			[learnerId, chain.map((row) => row.id)]
		);
		await pool.query(
			`insert into assessment.score_observations
			 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
			  conversion_version, superseded_by, occurred_at, recorded_at)
			 values ($1,$2,'writing',$3,$4,$5,20,$6,$7,$8,'conversion-v1',null,$9,$9)`,
			[randomUUID(), learnerId, obs.rows[0].source, newId, sum, scale, below, sigma, now]
		);
	}
	return { newId, lowConfidence, sigma };
}

async function markChallenge(
	challengeId: string,
	patch: {
		status: ChallengeStatus;
		rerunBand?: number | null;
		rerunEvaluationId?: string | null;
		panelBands?: number[] | null;
		panelRuns?: Array<Record<string, unknown>> | null;
		panelCandidate?: boolean;
		finalBand?: number | null;
		finalEvaluationId?: string | null;
		failureCode?: string | null;
		completedAt?: Date | null;
	},
	now: Date
): Promise<void> {
	await pool.query(
		`update assessment.challenges
		    set status=$2,
		        rerun_band=coalesce($3,rerun_band),
		        rerun_evaluation_id=coalesce($4,rerun_evaluation_id),
		        panel_bands=coalesce($5::jsonb,panel_bands),
		        panel_runs=coalesce($6::jsonb,panel_runs),
		        panel_candidate=coalesce($7,panel_candidate),
		        final_band=coalesce($8,final_band),
		        final_evaluation_id=coalesce($9,final_evaluation_id),
		        failure_code=$10,
		        completed_at=coalesce($11,completed_at),
		        updated_at=$12
		  where id=$1`,
		[
			challengeId,
			patch.status,
			patch.rerunBand ?? null,
			patch.rerunEvaluationId ?? null,
			patch.panelBands == null ? null : JSON.stringify(patch.panelBands),
			patch.panelRuns == null ? null : JSON.stringify(patch.panelRuns),
			patch.panelCandidate ?? null,
			patch.finalBand ?? null,
			patch.finalEvaluationId ?? null,
			patch.failureCode ?? null,
			patch.completedAt ?? null,
			now
		]
	);
}

async function processChallenge(challengeId: string): Promise<string> {
	const challenge = await challengeById(challengeId);
	if (!challenge) return 'skipped';
	const tipId = await resolveLatestEvaluationId(challenge.learner_id, challenge.evaluation_id);
	if (!tipId) return 'skipped';
	const chain = await evaluationChain(challenge.learner_id, tipId);
	const tip = chain[chain.length - 1];
	const text = await attemptText(tip.attempt_id);
	const now = new Date();
	const runningStatus: ChallengeStatus = challenge.status === 'panel_queued' ? 'panel_running' : 'running';
	const existing = await pool.query(
		`update assessment.challenges set status=$2, updated_at=$3 where id=$1 and status=$4`,
		[challengeId, runningStatus, now, challenge.status]
	);
	if ((existing.rowCount ?? 0) === 0) return 'skipped';
	if (!(await hasLlmConsent(challenge.learner_id))) {
		await markChallenge(challengeId, { status: 'not_authorized', failureCode: 'llm_transfer_required' }, now);
		return 'not_authorized';
	}
	const base = {
		criterion: challenge.criterion,
		originalBand: challenge.original_band,
		requestedBand: challenge.requested_band,
		quote: challenge.quote,
		reason: challenge.reason,
		learnerText: text,
		taskRef: tip.task_ref,
		genre: tip.genre
	};
	if (challenge.status === 'queued') {
		const run = await runChallengeOnce('rerun', base);
		if (!run) {
			await markChallenge(challengeId, { status: 'pending', failureCode: 'invalid_or_unavailable' }, now);
			return 'pending';
		}
		if (run.band > challenge.original_band) {
			const { newId } = await createVersion(challenge.learner_id, chain, challenge.criterion, run.band, run, now);
			await markChallenge(
				challengeId,
				{
					status: 'changed',
					rerunBand: run.band,
					rerunEvaluationId: newId,
					finalBand: run.band,
					finalEvaluationId: newId,
					completedAt: now
				},
				now
			);
			await emitChallengeOutbox('ChallengeCompleted', (await challengeById(challengeId))!);
			return 'changed';
		}
		await markChallenge(
			challengeId,
			{
				status: 'kept',
				rerunBand: run.band,
				finalBand: challenge.original_band,
				finalEvaluationId: tip.id
			},
			now
		);
		return 'kept';
	}
	// Panel: 3 corridas independientes; cualquier fallo → pending (retry re-ejecuta las 3).
	const runs: RunResult[] = [];
	for (let i = 0; i < 3; i += 1) {
		const run = await runChallengeOnce('panel', base);
		if (!run) {
			await markChallenge(challengeId, { status: 'pending', failureCode: 'panel_invalid_or_unavailable' }, now);
			return 'pending';
		}
		runs.push(run);
	}
	const bands = runs.map((run) => run.band);
	const sorted = [...bands].sort((a, b) => a - b);
	const median = sorted[1];
	const candidate = bands.every((band) => band === bands[0]);
	const changed = median > challenge.original_band;
	let finalEvaluationId = tip.id;
	if (changed) {
		const created = await createVersion(challenge.learner_id, chain, challenge.criterion, median, runs[0], now);
		finalEvaluationId = created.newId;
	}
	await markChallenge(
		challengeId,
		{
			status: changed ? 'panel_changed' : 'panel_kept',
			panelBands: bands,
			panelRuns: runs.map((run) => ({ band: run.band, supportsHigherBand: run.supportsHigherBand })),
			panelCandidate: candidate,
			finalBand: median,
			finalEvaluationId,
			completedAt: now
		},
		now
	);
	await emitChallengeOutbox('ChallengeCompleted', (await challengeById(challengeId))!);
	return changed ? 'panel_changed' : 'panel_kept';
}

export async function runChallengesOnce(): Promise<{
	scanned: number;
	changed: number;
	kept: number;
	panelChanged: number;
	panelKept: number;
	pending: number;
	notAuthorized: number;
}> {
	const rows = await pool.query<{ id: string }>(
		`select id from assessment.challenges where status in ('queued','panel_queued')
		  order by created_at asc limit 10`
	);
	const summary = {
		scanned: rows.rows.length,
		changed: 0,
		kept: 0,
		panelChanged: 0,
		panelKept: 0,
		pending: 0,
		notAuthorized: 0
	};
	for (const row of rows.rows) {
		const result = await processChallenge(row.id);
		if (result === 'changed') summary.changed += 1;
		else if (result === 'kept') summary.kept += 1;
		else if (result === 'panel_changed') summary.panelChanged += 1;
		else if (result === 'panel_kept') summary.panelKept += 1;
		else if (result === 'pending') summary.pending += 1;
		else if (result === 'not_authorized') summary.notAuthorized += 1;
	}
	return summary;
}

/** Exposición para tests/worker: procesa un challenge por id. */
export async function processChallengeById(challengeId: string): Promise<string> {
	return processChallenge(challengeId);
}
