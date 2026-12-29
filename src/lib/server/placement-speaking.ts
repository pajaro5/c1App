/**
 * H-403 · app root `/app/placement/speaking` (CU-02g/CU-24b, placement.md §8):
 * consentimiento `voice_recording`, 3 grabaciones (PS-2 + 2×PS-4), subida
 * servidor a H-412 (`speaking_eval`, scripted=false), evaluación Speaking
 * (GR/LR/DM LLM `speaking-v1` sobre transcripción combinada + S.PRON desde
 * `PronScore`), pending/retry, no-mic 5a (σ=25) y cierre de bloque 3.
 *
 * - Sin migración propia: `learner.attempts` + `assessment.evaluations`
 *   (kind='speaking') + `assessment.speech_assessments` (0025 pron_score) +
 *   `placement_sessions` block 3 `result.speaking`.
 * - Audio nunca al LLM; la transcripción combinada sí (minimizada por content).
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { getCalibration } from './calibration';
import {
	SpeechApiError,
	createSpeechAssessment,
	retrySpeechAssessment
} from './speech';
import {
	lowConfidenceFor,
	needsThirdRun as needsThirdWritingRun,
	type WritingBands
} from './modules/assessment/domain/evaluations';
import { computePlacementEstimates } from './modules/assessment/domain/estimates';
import type { PlacementRound } from './modules/assessment/domain/placement';

export class PlacementSpeakingError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'PlacementSpeakingError';
		this.code = code;
		this.status = status;
	}
}

type SpeakingBandKey = 'grammatical_resource' | 'lexical_resource' | 'discourse_management' | 'pronunciation';
type SpeakingBands = Partial<Record<SpeakingBandKey, number>>;
const LLM_CRITERIA = ['grammatical_resource', 'lexical_resource', 'discourse_management'] as const;

interface SpeakingClip {
	key: 'long_turn' | 'part4_1' | 'part4_2';
	attemptId: string;
	examPart: 'S2' | 'S4';
	taskRef: string;
	questionIndex?: number;
}

interface BlockRow {
	id: string;
	round: PlacementRound;
	status: string;
	result: Record<string, unknown> | null;
	content_release_id: string;
}

interface SpeakingResult {
	status?: string;
	evaluationId?: string;
	attemptIds?: { longTurn: string; part4q1: string; part4q2: string };
	speechAssessmentIds?: string[];
	noMic?: boolean;
	selfAssessmentOnly?: boolean;
	prior?: string;
	sigma?: number;
}

interface SpeakingConfig {
	longTurnId: string;
	part4Id: string;
	longTurn: { instructions: string; timeSeconds: number; pictures: Array<{ id: string; description: string; url: string }> };
	part4: { questions: string[]; timeSeconds: number };
}

async function loadSpeakingContent(round: PlacementRound = 'initial'): Promise<SpeakingConfig> {
	const folder = round === 'reassessment' ? 'reassessment' : 'placement';
	const dir = path.resolve(process.cwd(), 'content', folder);
	const raw = parseYaml(await readFile(path.join(dir, 'production-prompts.yaml'), 'utf8')) as {
		speaking?: {
			long_turn?: {
				id?: string;
				instructions?: string;
				time_seconds?: number;
				pictures?: Array<{ id?: string; description?: string; image?: string | null }>;
			};
			discussion?: { id?: string; questions?: string[]; time_seconds_per_question?: number };
		};
	};
	const lt = raw.speaking?.long_turn;
	const disc = raw.speaking?.discussion;
	return {
		longTurnId: lt?.id ?? 'PS-2',
		part4Id: disc?.id ?? 'PS-4',
		longTurn: {
			instructions: lt?.instructions ?? '',
			timeSeconds: lt?.time_seconds ?? 60,
			pictures: (lt?.pictures ?? []).map((picture) => ({
				id: String(picture.id ?? ''),
				description: picture.description ?? '',
				url: picture.image ? `/media/${folder}/${picture.image}` : ''
			}))
		},
		part4: {
			questions: Array.isArray(disc?.questions) ? disc.questions : [],
			timeSeconds: disc?.time_seconds_per_question ?? 60
		}
	};
}

/**
 * H-405: en la reevaluación puede haber dos filas bloque 3 (inicial y
 * reevaluación). El worker localiza la fila por el `evaluationId` que guarda,
 * no por "la primera"; así evalúa la ronda correcta sin una carrera entre
 * rondas.
 */
async function block3ForEvaluation(learnerId: string, evaluationId: string): Promise<BlockRow | null> {
	const rows = await pool.query<BlockRow>(
		`select id, round, status, result, content_release_id from assessment.placement_sessions
		  where learner_id=$1 and block=3
		    and result->'speaking'->>'evaluationId' = $2
		  limit 1`,
		[learnerId, evaluationId]
	);
	return rows.rows[0] ?? null;
}

async function block3(learnerId: string, round: PlacementRound = 'initial'): Promise<BlockRow | null> {
	const rows = await pool.query<BlockRow>(
		`select id, round, status, result, content_release_id from assessment.placement_sessions
		  where learner_id=$1 and round=$2 and block=3 limit 1`,
		[learnerId, round]
	);
	return rows.rows[0] ?? null;
}

function speakingOf(row: BlockRow | null): SpeakingResult {
	return row?.result?.speaking ?? {};
}

function writingSubmitted(row: BlockRow | null): boolean {
	const writing = row?.result?.writing as { submittedAt?: string } | undefined;
	return Boolean(writing?.submittedAt);
}

async function requireSession(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<BlockRow> {
	const row = await block3(learnerId, round);
	if (!row || !writingSubmitted(row)) throw new PlacementSpeakingError('session_not_ready', 409);
	return row;
}

async function hasVoiceConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents
		  where user_id=$1 and kind='voice_recording' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents
		  where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

/** `?/consent`: crea/activa voice_recording (idempotente, dueño). */
export async function grantSpeakingConsent(learnerId: string): Promise<void> {
	if (await hasVoiceConsent(learnerId)) return;
	await pool.query(
		`insert into identity.consents (id, user_id, kind, document_version, granted_at)
		 values ($1,$2,'voice_recording','voice-recording-v1',now())`,
		[randomUUID(), learnerId]
	);
}

/** `?/skip-speaking` (5a): sin audio; prior C-01 y Speaking σ=25; cierra bloque 3. */
export async function skipSpeaking(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	const row = await requireSession(learnerId, round);
	const current = speakingOf(row);
	if (current.noMic && row.status === 'completed') return;
	if (current.evaluationId || current.speechAssessmentIds?.length) {
		throw new PlacementSpeakingError('invalid_state', 409);
	}
	const now = new Date();
	const nextSpeaking: SpeakingResult = {
		status: 'no_mic',
		noMic: true,
		selfAssessmentOnly: true,
		prior: 'self_assessment',
		sigma: 25
	};
	await pool.query(
		`update assessment.placement_sessions
		    set status='completed', completed_at=coalesce(completed_at, $4),
		        result=$2::jsonb
		  where learner_id=$1 and round=$3 and block=3`,
		[
			learnerId,
			JSON.stringify({ ...(row.result ?? {}), speaking: nextSpeaking, reviewSignal: 'speaking_self_assessment_only' }),
			round,
			now
		]
	);
	// H-405: la reevaluación sin micrófono no fija una estimación aquí; su
	// cierre recalcula las 5 destrezas (Speaking queda con el prior y σ=25).
	if (round === 'reassessment') return;
	// Speaking = solo prior C-01, σ=25, provisional; sin score_observations.
	const { getLearner } = await import('./learner');
	const profile = await getLearner().getProfileForLearner(learnerId);
	const self = profile.selfAssessment;
	if (self?.priors?.speaking) {
		const prior = self.priors.speaking;
		const mean = Math.round(prior.score * 10) / 10;
		const sd = 25;
		const lo = Math.max(142, Math.round((prior.score - 1.2816 * sd) * 10) / 10);
		const hi = Math.min(210, Math.round((prior.score + 1.2816 * sd) * 10) / 10);
		await pool.query(
			`insert into assessment.estimates
			 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
			  evidence_count, computed_at, conversion_version)
			 values ($1,$2,'speaking',$3,$4,$5,$6,true,'self_assessment','estimate-v1',0,$7,'conversion-v1')`,
			[randomUUID(), learnerId, mean, lo, hi, sd, now]
		);
	}
}

/** `?/submit`: 3 audios → 3 speech H-412 + 3 attempts + 1 evaluation speaking; idempotente. */
export async function submitSpeaking(
	learnerId: string,
	input: {
		audios: Array<{ key: SpeakingClip['key']; attemptId: string; bytes: Buffer; mimeType: string }>;
		attemptIds: { longTurn: string; part4q1: string; part4q2: string };
		durations?: Partial<Record<SpeakingClip['key'], number>>;
	},
	round: PlacementRound = 'initial'
): Promise<void> {
	const row = await requireSession(learnerId, round);
	const current = speakingOf(row);
	const sameIds =
		current.attemptIds &&
		current.attemptIds.longTurn === input.attemptIds.longTurn &&
		current.attemptIds.part4q1 === input.attemptIds.part4q1 &&
		current.attemptIds.part4q2 === input.attemptIds.part4q2;
	if (current.evaluationId && sameIds) return; // idempotente: mismo estado, 0 assessments nuevos
	if (row.status === 'completed' || current.evaluationId || current.speechAssessmentIds?.length) {
		throw new PlacementSpeakingError('invalid_state', 409);
	}
	if (!(await hasVoiceConsent(learnerId))) {
		throw new PlacementSpeakingError('voice_consent_required', 403);
	}
	if (input.audios.length !== 3) throw new PlacementSpeakingError('audio_missing', 400);
	const byKey = new Map(input.audios.map((clip) => [clip.key, clip]));
	const speakingContent = await loadSpeakingContent(round);
	const clipDefs: SpeakingClip[] = [
		{ key: 'long_turn', attemptId: input.attemptIds.longTurn, examPart: 'S2', taskRef: speakingContent.longTurnId },
		{ key: 'part4_1', attemptId: input.attemptIds.part4q1, examPart: 'S4', taskRef: speakingContent.part4Id, questionIndex: 0 },
		{ key: 'part4_2', attemptId: input.attemptIds.part4q2, examPart: 'S4', taskRef: speakingContent.part4Id, questionIndex: 1 }
	];
	const clips: Array<SpeakingClip & { bytes: Buffer; mimeType: string }> = clipDefs.map((clip) => {
		const audio = byKey.get(clip.key);
		if (!audio) throw new PlacementSpeakingError('audio_missing', 400);
		return { ...clip, bytes: audio.bytes, mimeType: audio.mimeType };
	});
	const content = getContent();
	const pack = await content.evaluation.calibrationPack();
	const speakingPack = pack.speaking;
	const config = loadAiConfig();
	const now = new Date();

	// 1) H-412: 3 speech assessments (misma validación que la API; idempotente por attemptId).
	const speechIds: string[] = [];
	try {
		for (const clip of clips) {
			const view = await createSpeechAssessment({
				learnerId,
				audio: clip.bytes,
				mimeType: clip.mimeType,
				attemptId: clip.attemptId,
				context: 'speaking_eval',
				referenceText: null
			});
			speechIds.push(view.id);
		}
	} catch (caught) {
		if (caught instanceof SpeechApiError) {
			if (caught.code === 'voice_consent_required') throw new PlacementSpeakingError('voice_consent_required', 403);
			if (caught.code === 'audio_too_large') throw new PlacementSpeakingError('audio_too_large', 413);
			if (caught.code === 'unsupported_audio') throw new PlacementSpeakingError('unsupported_audio', 415);
			if (caught.code === 'audio_required') throw new PlacementSpeakingError('audio_missing', 400);
			throw new PlacementSpeakingError(caught.code, caught.status);
		}
		throw caught;
	}

	// 2) 3 Attempts speaking (append-only; id = attemptId cliente; sin audio/transcript).
	const subskills = {
		longTurn: ['S2.COMPARE', 'S2.SPECULATE'],
		part4: ['S4.DISCUSS', 'S4.JUSTIFY']
	};
	for (const clip of clips) {
		await pool.query(
			`insert into learner.attempts
			 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
			 values ($1,$2,'speaking','productive',$3,$4::text[],'speak',$5::jsonb,null,$6,'free_production')
			 on conflict (id) do nothing`,
			[
				clip.attemptId,
				learnerId,
				clip.examPart,
				clip.examPart === 'S2' ? subskills.longTurn : subskills.part4,
				JSON.stringify({
					taskRef: clip.taskRef,
					...(clip.questionIndex !== undefined ? { questionIndex: clip.questionIndex } : {}),
					...(input.durations?.[clip.key] !== undefined ? { durationMs: input.durations[clip.key] } : {})
				}),
				now
			]
		);
	}

	// 3) Una evaluación kind='speaking' (attempt_id = long turn; self_assessment null).
	const evaluationId = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at,
		  rubric_version, prompt_version, anchor_set_version, provider, model, calibrated, created_at)
		 values ($1,$2,$3,'speaking','long_turn',$10,'queued',null,null,false,null,null,null,null,null,
		         $4,$5,$6,$7,$8,false,$9)
		 on conflict (attempt_id) where parent_evaluation_id is null do nothing`,
		[
			evaluationId,
			learnerId,
			input.attemptIds.longTurn,
			speakingPack.rubricVersion,
			speakingPack.promptVersion,
			speakingPack.anchorSetVersion,
			config.provider,
			config.model,
			now,
			speakingContent.longTurnId
		]
	);
	const evaluationRow = await pool.query<{ id: string }>(
		`select id from assessment.evaluations where attempt_id=$1 limit 1`,
		[input.attemptIds.longTurn]
	);
	const finalEvaluationId = evaluationRow.rows[0]?.id ?? evaluationId;

	// 4) Bloque 3 completed con mapping speaking.
	const nextSpeaking: SpeakingResult = {
		status: 'pending',
		evaluationId: finalEvaluationId,
		attemptIds: input.attemptIds,
		speechAssessmentIds: speechIds
	};
	await pool.query(
		`update assessment.placement_sessions
		    set status='completed', completed_at=coalesce(completed_at, $4), result=$2::jsonb
		  where learner_id=$1 and round=$3 and block=3`,
		[learnerId, JSON.stringify({ ...(row.result ?? {}), speaking: nextSpeaking }), round, now]
	);
}

export interface SpeakingEvaluationView {
	id: string;
	status: 'queued' | 'running' | 'completed' | 'partial' | 'pending' | 'not_authorized';
	bands: Array<{ criterion: 'S.GR' | 'S.LR' | 'S.DM' | 'S.PRON'; band: number }> | null;
	partial: boolean;
	pronMissing: boolean;
	lowConfidence: boolean | null;
	retryable: boolean;
	polling: boolean;
}

export interface PlacementSpeakingView {
	state: 'consent' | 'record' | 'pending' | 'feedback' | 'not_authorized' | 'no_mic' | 'error';
	consent: { active: boolean; href: string };
	tasks: Array<{
		key: 'long_turn' | 'part4_1' | 'part4_2';
		kind: 'long_turn' | 'part4';
		title: string;
		prompt: string;
		instructions: string;
		pictures: Array<{ id: string; url: string; alt: string }>;
		questions: string[];
		seconds: number;
	}>;
	evaluation: SpeakingEvaluationView | null;
	block3Saved: boolean;
	continueHref: string | null;
}

const PRON_TABLE: Array<[number, number]> = [
	[90, 5],
	[80, 4],
	[70, 3],
	[60, 2],
	[45, 1]
];

export function pronBand(pronScore: number | null): number | null {
	if (pronScore == null || !Number.isFinite(pronScore)) return null;
	for (const [min, band] of PRON_TABLE) {
		if (pronScore >= min) return band;
	}
	return 0;
}

function bandRows(bands: SpeakingBands | null | undefined): Array<{ criterion: 'S.GR' | 'S.LR' | 'S.DM' | 'S.PRON'; band: number }> | null {
	if (!bands) return null;
	const map: Array<[SpeakingBandKey, 'S.GR' | 'S.LR' | 'S.DM' | 'S.PRON']> = [
		['grammatical_resource', 'S.GR'],
		['lexical_resource', 'S.LR'],
		['discourse_management', 'S.DM'],
		['pronunciation', 'S.PRON']
	];
	const rows: Array<{ criterion: 'S.GR' | 'S.LR' | 'S.DM' | 'S.PRON'; band: number }> = [];
	for (const [key, criterion] of map) {
		const band = bands[key];
		if (typeof band === 'number') rows.push({ criterion, band });
	}
	return rows.sort((a, b) => a.criterion.localeCompare(b.criterion));
}

interface EvaluationRow {
	id: string;
	status: 'queued' | 'running' | 'completed' | 'partial' | 'pending' | 'not_authorized' | 'changed';
	bands: SpeakingBands | null;
	low_confidence: boolean;
}

async function evaluationRow(learnerId: string, id: string): Promise<EvaluationRow | null> {
	const rows = await pool.query<EvaluationRow>(
		`select id, status, bands, low_confidence from assessment.evaluations
		  where learner_id=$1 and id=$2 and kind='speaking' limit 1`,
		[learnerId, id]
	);
	return rows.rows[0] ?? null;
}

async function speechRows(learnerId: string, ids: string[]): Promise<
	Array<{
		id: string;
		status: string;
		pron_score: string | null;
		transcript: string | null;
		words: unknown;
		locale: string;
	}>
> {
	if (ids.length === 0) return [];
	const rows = await pool.query<{
		id: string;
		status: string;
		pron_score: string | null;
		transcript: string | null;
		words: unknown;
		locale: string;
	}>(
		`select id, status, pron_score, transcript, words, locale from assessment.speech_assessments
		  where learner_id=$1 and id = any($2::uuid[])`,
		[learnerId, ids]
	);
	return rows.rows;
}

function speechRetryable(rows: Array<{ status: string }>): boolean {
	return rows.some((row) => row.status !== 'done');
}

export async function getSpeakingEvaluationView(
	learnerId: string,
	evaluationId: string
): Promise<SpeakingEvaluationView | null> {
	const row = await evaluationRow(learnerId, evaluationId);
	if (!row) return null;
	const block = await block3ForEvaluation(learnerId, evaluationId);
	const speechIds = speakingOf(block).speechAssessmentIds ?? [];
	const speech = await speechRows(learnerId, speechIds);
	const consentLlm = await hasLlmConsent(learnerId);
	const status = row.status === 'changed' ? 'pending' : row.status;
	const pronMissing = status === 'partial' || !row.bands?.pronunciation;
	const retryable =
		status === 'pending'
			? speechRetryable(speech) || true
			: status === 'not_authorized'
				? consentLlm
				: status === 'partial'
					? speechRetryable(speech) || pronMissing
					: false;
	return {
		id: row.id,
		status,
		bands: bandRows(row.bands),
		partial: status === 'partial' || pronMissing,
		pronMissing,
		lowConfidence: status === 'completed' || status === 'partial' ? row.low_confidence : null,
		retryable,
		polling: status === 'queued' || status === 'running'
	};
}

export async function getPlacementSpeakingView(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<PlacementSpeakingView> {
	const row = await requireSession(learnerId, round);
	const content = await loadSpeakingContent(round);
	const active = await hasVoiceConsent(learnerId);
	const speaking = speakingOf(row);
	const block3Saved = row.status === 'completed';
	const tasks: PlacementSpeakingView['tasks'] = [
		{
			key: 'long_turn',
			kind: 'long_turn',
			title: 'Long turn',
			prompt: content.longTurn.instructions,
			instructions: content.longTurn.instructions,
			pictures: content.longTurn.pictures.map((picture) => ({
				id: picture.id,
				url: picture.url,
				alt: picture.description
			})),
			questions: [],
			seconds: content.longTurn.timeSeconds
		},
		{
			key: 'part4_1',
			kind: 'part4',
			title: 'Part 4 · question 1',
			prompt: content.part4.questions[0] ?? '',
			instructions: '',
			pictures: [],
			questions: content.part4.questions.slice(0, 1),
			seconds: content.part4.timeSeconds
		},
		{
			key: 'part4_2',
			kind: 'part4',
			title: 'Part 4 · question 2',
			prompt: content.part4.questions[1] ?? '',
			instructions: '',
			pictures: [],
			questions: content.part4.questions.slice(1, 2),
			seconds: content.part4.timeSeconds
		}
	];
	if (speaking.noMic && block3Saved) {
		return {
			state: 'no_mic',
			consent: { active, href: '/account' },
			tasks,
			evaluation: null,
			block3Saved: true,
			continueHref:
				round === 'reassessment' ? '/app/reassessment/result' : '/app/placement/result'
		};
	}
	let evaluation: SpeakingEvaluationView | null = null;
	let state: PlacementSpeakingView['state'] = active ? 'record' : 'consent';
	if (speaking.evaluationId) {
		evaluation = await getSpeakingEvaluationView(learnerId, speaking.evaluationId);
		if (evaluation) {
			state =
				evaluation.status === 'completed' || evaluation.status === 'partial'
					? 'feedback'
					: evaluation.status === 'not_authorized'
						? 'not_authorized'
						: 'pending';
		} else {
			state = 'error';
		}
	}
	return {
		state,
		consent: { active, href: '/account' },
		tasks,
		evaluation,
		block3Saved,
		continueHref: block3Saved
			? round === 'reassessment'
				? '/app/reassessment/result'
				: '/app/placement/result'
			: null
	};
}

/** `?/retry-evaluation`: reintenta speech pendientes vía H-412 y re-encola. */
export async function retrySpeakingEvaluation(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	const row = await requireSession(learnerId, round);
	const speaking = speakingOf(row);
	if (!speaking.evaluationId) throw new PlacementSpeakingError('invalid_state', 409);
	const evaluation = await evaluationRow(learnerId, speaking.evaluationId);
	if (!evaluation) throw new PlacementSpeakingError('invalid_state', 409);
	if (evaluation.status === 'completed') throw new PlacementSpeakingError('not_retryable', 409);
	if (evaluation.status === 'not_authorized' && !(await hasLlmConsent(learnerId))) {
		throw new PlacementSpeakingError('not_retryable', 409);
	}
	const speech = await speechRows(learnerId, speaking.speechAssessmentIds ?? []);
	for (const item of speech) {
		if (item.status !== 'done') {
			await retrySpeechAssessment(learnerId, item.id).catch(() => undefined);
		}
	}
	await pool.query(
		`update assessment.evaluations set status='queued', completed_at=null where id=$1 and kind='speaking'`,
		[evaluation.id]
	);
}

// ---------------------------------------------------------------------------
// Motor Speaking (H-403): worker `--speaking-evaluations --once`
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

function durationOf(words: unknown): number {
	if (!Array.isArray(words)) return 0;
	let max = 0;
	for (const word of words) {
		const end = (word as { endMs?: unknown })?.endMs;
		if (typeof end === 'number' && end > max) max = end;
	}
	return max;
}

function speakingFakeOutput(transcript: string): unknown {
	const words = transcript.replace(/\[[^\]]+\]/g, ' ').trim().split(/\s+/).filter(Boolean);
	const quote = words.slice(0, 8).join(' ') || transcript.slice(0, 60);
	const criterion = (name: 'grammatical_resource' | 'lexical_resource' | 'discourse_management') => ({
		criterion: name,
		band: 4,
		evidence: [{ quote, note: 'Synthetic evidence for the fake evaluator.' }],
		reason: 'Synthetic band for the fake evaluator.'
	});
	return {
		schema_version: 'eval-output-v1',
		task_fulfilled: true,
		off_topic: false,
		criteria: [
			criterion('grammatical_resource'),
			criterion('lexical_resource'),
			criterion('discourse_management')
		],
		strength: { criterion: 'grammatical_resource', quote, note: 'Synthetic strength.' },
		improvements: [
			{ criterion: 'lexical_resource', quote, suggestion: 'Try a wider range of linking words.' },
			{ criterion: 'discourse_management', quote, suggestion: 'Signpost the next point clearly.' }
		]
	};
}

function speakingBandDiff(a: WritingBands, b: WritingBands): boolean {
	return needsThirdWritingRun(a, b);
}

function aggregateSpeaking(runs: Array<Record<string, number>>): {
	bands: SpeakingBands;
	dispersion: boolean;
	runCount: 2 | 3;
} {
	const criteria = LLM_CRITERIA;
	const out: SpeakingBands = {};
	let dispersion = false;
	const count = runs.length >= 3 ? 3 : 2;
	for (const criterion of criteria) {
		const values = runs.slice(0, count).map((run) => run[criterion] ?? 0);
		if (count === 2) out[criterion] = Math.floor((values[0] + values[1]) / 2);
		else {
			const sorted = [...values].sort((a, b) => a - b);
			out[criterion] = sorted[1]!;
			if (sorted[2] - sorted[0] > 1) dispersion = true;
		}
	}
	return { bands: out, dispersion, runCount: count };
}

async function runSpeakingLlm(
	combinedTranscript: string,
	timing: { durationSeconds: number; longPauses: number; wordsPerMinute: number },
	options: { taskRef?: string; taskText?: string } = {}
): Promise<
	| { ok: true; run: { output: unknown; bands: Record<string, number>; promptVersion: string; rubricVersion: string; anchorSetVersion: string; model: string } }
	| { ok: false; notAuthorized?: boolean }
> {
	const content = getContent();
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	const rendered = await content.evaluation.renderPrompt({
		kind: 'speaking',
		genre: 'long_turn',
		taskRef: options.taskRef ?? 'PS-2',
		learnerText: combinedTranscript,
		mode: 'monologue',
		timing,
		...(options.taskText
			? { purpose: 'reassessment_speaking' as const, taskText: options.taskText }
			: {})
	});
	if (!rendered) return { ok: false };
	const validate = (data: unknown) => {
		const validated = content.evaluation.validateSpeakingOutput({ output: data, transcript: combinedTranscript });
		return validated.ok ? { ok: true as const, value: data } : { ok: false as const, issues: validated.reasons };
	};
	if (fake) {
		const output = speakingFakeOutput(combinedTranscript);
		const validated = content.evaluation.validateSpeakingOutput({ output, transcript: combinedTranscript });
		if (!validated.ok) return { ok: false };
		const bands: Record<string, number> = {};
		for (const criterion of LLM_CRITERIA) bands[criterion] = validated.bands[criterion];
		return {
			ok: true,
			run: {
				output,
				bands,
				promptVersion: rendered.promptVersion,
				rubricVersion: rendered.rubricVersion,
				anchorSetVersion: rendered.anchorSetVersion,
				model: config.model
			}
		};
	}
	const client = createDeepSeekClient({ config });
	try {
		const result = await client.completeJson<unknown>({
			purpose: 'speaking_eval',
			messages: [
				{ role: 'system', content: 'You are an experienced C1 Advanced examiner. Reply only with JSON.' },
				{ role: 'user', content: rendered.prompt }
			],
			temperature: 0.2,
			timeoutMs: config.rubricTimeoutMs,
			validate
		});
		const at = new Date();
		await recordAiUsage({
			learnerId: null,
			purpose: 'speaking_eval',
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
		const validated = content.evaluation.validateSpeakingOutput({ output: result.data, transcript: combinedTranscript });
		if (!validated.ok) return { ok: false };
		const bands: Record<string, number> = {};
		for (const criterion of LLM_CRITERIA) bands[criterion] = validated.bands[criterion];
		return {
			ok: true,
			run: {
				output: result.data,
				bands,
				promptVersion: rendered.promptVersion,
				rubricVersion: rendered.rubricVersion,
				anchorSetVersion: rendered.anchorSetVersion,
				model: result.model
			}
		};
	} catch {
		return { ok: false };
	}
}

function convertSpeaking(raw75: number): { scaleScore: number; belowScale: boolean } {
	const points: Array<[number, number]> = [
		[17, 142],
		[30, 160],
		[45, 180],
		[66, 200],
		[75, 210]
	];
	if (raw75 < points[0][0]) return { scaleScore: 142, belowScale: true };
	for (let i = 0; i < points.length - 1; i += 1) {
		const [r0, s0] = points[i];
		const [r1, s1] = points[i + 1];
		if (raw75 >= r0 && raw75 <= r1) {
			return {
				scaleScore: Math.round((s0 + ((s1 - s0) * (raw75 - r0)) / (r1 - r0)) * 10) / 10,
				belowScale: false
			};
		}
	}
	return { scaleScore: 210, belowScale: false };
}

async function writeSpeakingScore(
	learnerId: string,
	block: BlockRow,
	bands: SpeakingBands,
	now: Date
): Promise<void> {
	const values = [
		bands.grammatical_resource,
		bands.lexical_resource,
		bands.discourse_management,
		bands.pronunciation
	].filter((value): value is number => typeof value === 'number');
	if (values.length < 3) return;
	const raw75 = (15 * values.reduce((sum, value) => sum + value, 0)) / values.length;
	const { scaleScore, belowScale } = convertSpeaking(raw75);
	const observationSource = block.round === 'reassessment' ? 'reassessment' : 'placement';
	await pool.query(
		`insert into assessment.score_observations
		 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
		  conversion_version, superseded_by, occurred_at, recorded_at)
		 values ($1,$2,'speaking',$8,$3,$4,75,$5,$6,10,'conversion-v1',null,$7,$7)`,
		[randomUUID(), learnerId, block.id, Math.round(raw75 * 10) / 10, scaleScore, belowScale, now, observationSource]
	);
	// H-405: la reevaluación cierra las estimaciones al final (reassessment.ts);
	// aquí solo se registra la observación, igual que en el bloque 2.
	if (block.round === 'reassessment') return;
	// Worker tsx: NO importar `./learner` (su fuente C-01 usa `?raw` YAML que
	// tsx no resuelve). Priors C-01 leídos directamente de la BD (JSONB).
	const profileRows = await pool.query<{
		self_assessment: { priors?: Record<string, { score: number; sigma: number }> } | null;
	}>(
		`select self_assessment from learner.profiles where learner_id=$1 limit 1`,
		[learnerId]
	);
	const storedPriors = profileRows.rows[0]?.self_assessment?.priors;
	if (storedPriors?.speaking) {
		const priors = {
			reading: storedPriors.reading,
			use_of_english: storedPriors.use_of_english,
			writing: storedPriors.writing,
			listening: storedPriors.listening,
			speaking: storedPriors.speaking
		};
		const estimates = computePlacementEstimates({
			priors,
			extraObservations: {
				speaking: [{ scaleScore, sd: 10, occurredAt: now, source: 'placement' }]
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
}

/** Procesa una evaluación speaking `queued` (worker). */
export async function processSpeakingEvaluation(learnerId: string, evaluationId: string): Promise<string> {
	const evalRow = await evaluationRow(learnerId, evaluationId);
	if (!evalRow || evalRow.status !== 'queued') return 'skipped';
	const block = await block3ForEvaluation(learnerId, evaluationId);
	const speaking = speakingOf(block);
	if (!block || !speaking.speechAssessmentIds?.length) {
		await pool.query(`update assessment.evaluations set status='pending', completed_at=null where id=$1`, [evaluationId]);
		return 'pending';
	}
	const speech = await speechRows(learnerId, speaking.speechAssessmentIds);
	if (speech.length !== speaking.speechAssessmentIds.length || speech.some((row) => row.status !== 'done')) {
		// speech pendiente/DLQ/unavailable: sin bandas; no reintento automático.
		await pool.query(`update assessment.evaluations set status='pending', completed_at=null where id=$1`, [evaluationId]);
		return 'pending';
	}
	const now = new Date();
	if (!(await hasLlmConsent(learnerId))) {
		await pool.query(
			`update assessment.evaluations set status='not_authorized', completed_at=$2 where id=$1`,
			[evaluationId, now]
		);
		return 'not_authorized';
	}
	const byId = new Map(speech.map((row) => [row.id, row]));
	const ordered = speaking.speechAssessmentIds.map((id) => byId.get(id)!).slice(0, 3);
	// PRON: media ponderada por duración (último endMs); sin pronScore → sin banda.
	let weighted = 0;
	let weight = 0;
	let pronMissing = false;
	for (const row of ordered) {
		if (row.pron_score == null) {
			pronMissing = true;
			continue;
		}
		const duration = Math.max(1, durationOf(row.words) || 1000);
		weighted += Number(row.pron_score) * duration;
		weight += duration;
	}
	const pronScore = !pronMissing && weight > 0 ? weighted / weight : null;
	const pron = pronBand(pronScore);
	const content = getContent();
	const prompts = await loadSpeakingContent(block.round);
	const q = prompts.part4.questions;
	const combined = [
		`[Long turn – ${prompts.longTurnId}]`,
		ordered[0].transcript ?? '',
		``,
		`[Part 4 – question 1]`,
		`Question: ${q[0] ?? ''}`,
		ordered[1].transcript ?? '',
		``,
		`[Part 4 – question 2]`,
		`Question: ${q[1] ?? ''}`,
		ordered[2].transcript ?? ''
	].join('\n').trim();
	const durationSeconds = Math.max(
		1,
		Math.round(ordered.reduce((sum, row) => sum + Math.max(0, durationOf(row.words)), 0) / 1000)
	);
	const wordsCount = combined.split(/\s+/).filter(Boolean).length;
	const timing = {
		durationSeconds,
		longPauses: 0,
		wordsPerMinute: Math.round((wordsCount / durationSeconds) * 60)
	};
	// H-405: la forma B usa su propia consigna (PS-6/PS-8) como `{{task}}` del
	// prompt de Speaking; el resto del prompt/rúbrica es el mismo. Sin fotos,
	// las descripciones son el contexto de la tarea.
	const reassessmentTaskText =
		block.round === 'reassessment'
			? [
					prompts.longTurn.instructions,
					...prompts.longTurn.pictures
						.map((picture) => (picture.description ? `- ${picture.description}` : ''))
						.filter(Boolean),
					...q.map((question, index) => `Part 4 question ${index + 1}: ${question}`)
				]
					.filter(Boolean)
					.join('\n')
			: '';
	const llmOptions =
		block.round === 'reassessment'
			? { taskRef: prompts.longTurnId, taskText: reassessmentTaskText }
			: {};
	const first = await runSpeakingLlm(combined, timing, llmOptions);
	if (!first.ok || !first.run) {
		await pool.query(`update assessment.evaluations set status='pending', completed_at=null where id=$1`, [evaluationId]);
		return 'pending';
	}
	const second = await runSpeakingLlm(combined, timing, llmOptions);
	if (!second.ok || !second.run) {
		await pool.query(`update assessment.evaluations set status='pending', completed_at=null where id=$1`, [evaluationId]);
		return 'pending';
	}
	const toWritingBands = (bands: Record<string, number>): WritingBands => ({
		content: bands.grammatical_resource ?? null,
		communicative_achievement: bands.lexical_resource ?? null,
		organisation: bands.discourse_management ?? null,
		language: null
	});
	const runs = [first.run, second.run];
	if (speakingBandDiff(toWritingBands(first.run.bands), toWritingBands(second.run.bands))) {
		const third = await runSpeakingLlm(combined, timing, llmOptions);
		if (!third.ok || !third.run) {
			await pool.query(`update assessment.evaluations set status='pending', completed_at=null where id=$1`, [evaluationId]);
			return 'pending';
		}
		runs.push(third.run);
	}
	const aggregated = aggregateSpeaking(runs.map((run) => run.bands));
	const cal = await calibrationLow();
	const low = lowConfidenceFor(cal.calibrationLow, aggregated.dispersion);
	const bands: SpeakingBands = { ...aggregated.bands, ...(pron != null ? { pronunciation: pron } : {}) };
	const partial = pron == null;
	const status = partial ? 'partial' : 'completed';
	await pool.query(
		`update assessment.evaluations
		    set status=$2, bands=$3::jsonb, output=$4::jsonb, low_confidence=$5, low_confidence_source=$6,
		        sigma=$7, completed_at=$8, calibrated=$9, provider=$10, model=$11
		  where id=$1`,
		[
			evaluationId,
			status,
			JSON.stringify(bands),
			JSON.stringify(runs[0].output),
			low.lowConfidence,
			low.lowConfidenceSource,
			low.sigma,
			now,
			cal.calibrated,
			loadAiConfig().provider,
			runs[0].model
		]
	);
	await writeSpeakingScore(learnerId, block, bands, now);
	void content;
	// Bloque 3: mapping actualizado (completed ya en submit; conserva completed_at).
	await pool.query(
		`update assessment.placement_sessions
		    set result = jsonb_set(result, '{speaking,status}', to_jsonb($2::text))
		  where learner_id=$1 and round=$3 and block=3`,
		[learnerId, status, block.round]
	);
	return status;
}

export async function runSpeakingEvaluationsOnce(): Promise<{ scanned: number; completed: number; partial: number; pending: number; notAuthorized: number }> {
	const rows = await pool.query<{ id: string; learner_id: string }>(
		`select id, learner_id from assessment.evaluations
		  where kind='speaking' and status='queued' order by created_at asc limit 25`
	);
	const summary = { scanned: rows.rows.length, completed: 0, partial: 0, pending: 0, notAuthorized: 0 };
	for (const row of rows.rows) {
		const outcome = await processSpeakingEvaluation(row.learner_id, row.id);
		if (outcome === 'completed') summary.completed += 1;
		else if (outcome === 'partial') summary.partial += 1;
		else if (outcome === 'pending') summary.pending += 1;
		else if (outcome === 'not_authorized') summary.notAuthorized += 1;
	}
	return summary;
}

/** Hub `/app`: bloque 3 completed → completedBlocks=3 y nextStep='result'. */
export async function getPlacementSpeakingHubState(
	learnerId: string
): Promise<{ completed: boolean; nextStep: 'result' | null }> {
	const row = await block3(learnerId);
	return { completed: row?.status === 'completed', nextStep: row?.status === 'completed' ? 'result' : null };
}
