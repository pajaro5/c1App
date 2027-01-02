/**
 * H-503 · producción creativa semanal (`/app/writing/creative`; lectura-escritura.md
 * §4.2/§4.2.1; CU-33/RN-18). Género semanal con `nextGenre(history)`, capítulo
 * más reciente del dueño (H-301; pasaje al LLM solo con `llm_transfer`, nunca
 * guardado/mostrado), consigna `creative-task-v1` síncrona (9-gramas contra el
 * pasaje), chunks obligatorios 3–5 (plan H-502 + due SRS), autosave en
 * `drafts.text`, envío a H-411 (`task_ref='WEEKLY'`, taskText custom), uso de
 * chunks por lema + `chunk-use-v1` con SRS/ReviewLog idempotente. Sin outbox.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { nextGenre, WRITING_GENRES, type WritingGenre } from './modules/planning/domain/plan';
import { phrasalVerbCountsForProductive } from '$lib/shared/phrasal-verbs';
import { getLearner } from './learner';
import { retryEvaluation } from './evaluations';
import { getWritingScaffolding } from './writing-guides';
import type { Actor } from './auth/identity';

export class CreativeError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'CreativeError';
		this.code = code;
		this.status = status;
	}
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENRE_LABELS: Record<WritingGenre, string> = {
	essay: 'Essay',
	email_letter: 'Email or letter',
	proposal: 'Proposal',
	report: 'Report',
	review: 'Review'
};
const WEEKLY_TASK_REF = 'WEEKLY';
const MODEL_TASK_VERSION = 'creative-task-v1';

type ChunkSource = 'plan' | 'due' | 'new';
interface RequiredChunk {
	id: string;
	frameId: string;
	frame: string;
	lemma: string;
	function: string;
	use: string[];
	register: string[];
	source: ChunkSource;
	state: string;
	example: string;
}
/**
 * H-311 · phrasal verb de PHaVE ya practicado (`recognized` o superior) que la
 * tarea semanal pide usar. Se congela en `drafts.task.phrasalVerbs` al generar
 * la consigna; la UI muestra verbo + significado y nunca lo exige en la
 * evaluación inicial (H-402/H-411).
 */
export interface RequiredPhrasalVerb {
	id: string;
	senseId: string;
	verb: string;
	meaning: string;
	state: string;
	example: string | null;
}
interface CreativeTask {
	version: string;
	promptVersion: string;
	genre: WritingGenre;
	taskText: string;
	reader: string;
	purpose: string;
	points: string[];
	wordCount: { min: 180; max: 220 };
	chunkIds: string[];
	/**
	 * Encargo tanda 3 · H-503: marcos C-07 nuevos que completan la tarea cuando
	 * plan+due no llegan a 3. Se guardan como snapshot (id = frameId, sin
	 * LearnerItem); no crean Attempt/ReviewLog ni entran al repertorio.
	 */
	newChunks?: RequiredChunk[];
	/** H-311: hasta 2 phrasal verbs ya practicados (snapshot al generar). */
	phrasalVerbs?: RequiredPhrasalVerb[];
	generatedAt: string;
}
interface ChunkResult {
	chunkId: string;
	rating: 'good' | 'easy' | 'hard' | 'absent';
	feedback: string;
	example?: string | null;
	attemptId?: string;
	reviewLogId?: string;
	/** H-311: resultados de phrasal verbs (misma forma, otra pista). */
	kind?: 'phrasal_verb';
	verb?: string;
	meaning?: string;
}
interface ChunkUsage {
	state?: 'ready' | 'pending';
	confirmedAt?: string;
	chunks: ChunkResult[];
}
interface DraftRow {
	id: string;
	week_start: string;
	genre: string;
	plan_skipped: boolean;
	plan: { genre?: string; chunkIds?: string[]; structureId?: string; c1?: { code: string; name: string } | null } | null;
	text: string | null;
	task: CreativeTask | null;
	task_prompt_version: string | null;
	attempt_id: string | null;
	evaluation_id: string | null;
	submitted_at: Date | null;
	chunk_usage: ChunkUsage | null;
	updated_at: Date;
}

const RECOGNIZED_OR_HIGHER = ['recognized', 'produced_cued', 'produced_free', 'transferred'];

/**
 * H-311 · phrasal verbs ya practicados (estado `recognized` o superior, RN-101):
 * hasta 2, en orden del catálogo PHaVE (rank/acepción). Si solo hay 1, se pide
 * ese; si no hay ninguno, la tarea sigue sin phrasal verbs.
 */
async function requiredPhrasalVerbs(learnerId: string): Promise<RequiredPhrasalVerb[]> {
	const rows = await pool.query<{ id: string; sense_id: string; mastery_state: string }>(
		`select id, sense_id, mastery_state
		   from learner.learner_items
		  where learner_id=$1
		    and sense_id is not null
		    and mastery_state = any($2::text[])`,
		[learnerId, RECOGNIZED_OR_HIGHER]
	);
	if (rows.rows.length === 0) return [];
	const bySense = new Map(rows.rows.map((row) => [row.sense_id, row]));
	const catalog = await getContent().phave.list();
	const picked: RequiredPhrasalVerb[] = [];
	for (const sense of catalog) {
		const item = bySense.get(sense.senseId);
		if (!item) continue;
		picked.push({
			id: item.id,
			senseId: sense.senseId,
			verb: sense.displayVerb,
			meaning: sense.definition,
			state: item.mastery_state,
			example: sense.example ?? null
		});
		if (picked.length >= 2) break;
	}
	return picked;
}

function useForGenre(genre: WritingGenre): string {
	return genre === 'report' || genre === 'proposal' ? 'report_proposal' : genre;
}

function norm(value: string): string {
	return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function countWords(text: string): number {
	const trimmed = text.trim();
	return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

function localMonday(now: Date, timezone: string): string {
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

async function profileOf(learnerId: string): Promise<{ timezone: string }> {
	const rows = await pool.query<{ timezone: string }>(
		`select timezone from learner.profiles where learner_id=$1 limit 1`,
		[learnerId]
	);
	return { timezone: rows.rows[0]?.timezone ?? 'UTC' };
}

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

async function latestChapterPassage(learnerId: string): Promise<string | null> {
	// H-301: books/chapters solo los consulta el módulo content; aquí se usa su API.
	return getContent().reading.latestChapterPassage(learnerId);
}

async function draftFor(learnerId: string, weekStart: string): Promise<DraftRow | null> {
	const rows = await pool.query<DraftRow>(
		`select id, week_start::text as week_start, genre, plan, plan_skipped, text, task, task_prompt_version,
		        attempt_id, evaluation_id, submitted_at, chunk_usage, updated_at
		   from learner.drafts
		  where learner_id=$1 and kind='weekly_writing' and week_start=$2 limit 1`,
		[learnerId, weekStart]
	);
	return rows.rows[0] ?? null;
}

async function historyBefore(learnerId: string, weekStart: string): Promise<WritingGenre[]> {
	const rows = await pool.query<{ genre: string }>(
		`select genre from learner.drafts
		  where learner_id=$1 and kind='weekly_writing' and week_start < $2 and task is not null
		  order by week_start asc`,
		[learnerId, weekStart]
	);
	return rows.rows.map((row) => row.genre as WritingGenre).filter((genre) => WRITING_GENRES.includes(genre));
}

interface FrameRow {
	learner_item_id: string;
	frame_id: string;
	frame: string;
	lemma: string;
	function: string;
	use: string[];
	register: string[];
	state: string;
	example: string;
	due: string | null;
	seed_order: number;
}

const FRAME_SELECT = `select li.id as learner_item_id, fd.frame_id, it.lemma as frame, it.lemma as lemma,
	fd.function, fd.use, fd.register, li.mastery_state as state, fd.example,
	li.productive_fsrs->>'dueAt' as due, fd.seed_order
	from learner.learner_items li
	join content.lexical_senses ls on ls.id = li.sense_id
	join content.lexical_items it on it.id = ls.lexical_item_id
	join content.frame_details fd on fd.sense_id = ls.id`;

async function chunksByIds(learnerId: string, ids: string[]): Promise<FrameRow[]> {
	if (ids.length === 0) return [];
	const rows = await pool.query<FrameRow>(
		`${FRAME_SELECT} where li.learner_id=$1 and li.id = any($2::uuid[])`,
		[learnerId, ids]
	);
	const byId = new Map(rows.rows.map((row) => [row.learner_item_id, row]));
	return ids.map((id) => byId.get(id)).filter((row): row is FrameRow => Boolean(row));
}

async function dueFrameChunks(
	learnerId: string,
	use: string,
	register: string[],
	exclude: Set<string>
): Promise<FrameRow[]> {
	const rows = await pool.query<FrameRow>(
		`${FRAME_SELECT}
		  where li.learner_id=$1
		    and li.mastery_state in ('recognized','produced_cued')
		    and $2 = any(fd.use)
		    and fd.register && $3::text[]
		    and li.productive_fsrs->>'dueAt' is not null
		    and (li.productive_fsrs->>'dueAt')::timestamptz <= now()
		  order by (li.productive_fsrs->>'dueAt')::timestamptz asc, fd.seed_order asc, li.id asc
		  limit 10`,
		[learnerId, use, register]
	);
	return rows.rows.filter((row) => !exclude.has(row.learner_item_id));
}

async function genreRegister(genre: WritingGenre): Promise<string[]> {
	const genres = await getContent().writingPlan.genres();
	const entry = genres.find((item) => item.genre === genre);
	return entry?.register?.length ? entry.register : ['formal', 'neutral'];
}

/**
 * Encargo tanda 3 · H-503: sentidos C-07 que el aprendiz ya tiene en su
 * repertorio (`learner.learner_items`); un marco con sentido en el repertorio
 * no se ofrece como nuevo.
 */
async function repertoireSenseIds(learnerId: string): Promise<Set<string>> {
	const rows = await pool.query<{ sense_id: string }>(
		`select li.sense_id::text as sense_id
		   from learner.learner_items li
		  where li.learner_id=$1 and li.sense_id is not null`,
		[learnerId]
	);
	return new Set(rows.rows.map((row) => row.sense_id));
}

/**
 * H-503 · marcos C-07 nuevos para completar la tarea (mínimo 3): mismo
 * `frame.use` efectivo del género, registro compatible, fuera del repertorio
 * y de la lista actual, en orden determinista de catálogo (`seedOrder`).
 * Cada uno lleva `example` de otro tema del catálogo; nunca texto del alumno.
 */
async function newFrameChunks(
	learnerId: string,
	genre: WritingGenre,
	excludeFrameIds: Set<string>,
	limit: number
): Promise<RequiredChunk[]> {
	if (limit <= 0) return [];
	const use = useForGenre(genre);
	const [catalog, repertoire] = await Promise.all([
		getContent().c07.catalog(),
		repertoireSenseIds(learnerId)
	]);
	const register = await genreRegister(genre);
	const candidates = catalog.frames
		.filter(
			(entry) =>
				entry.use.includes(use) &&
				entry.register.some((item) => register.includes(item)) &&
				!repertoire.has(entry.senseId) &&
				!excludeFrameIds.has(entry.frameId) &&
				entry.example.trim().length > 0
		)
		.sort((a, b) => a.seedOrder - b.seedOrder || a.frameId.localeCompare(b.frameId));
	const picked: RequiredChunk[] = [];
	for (const entry of candidates) {
		if (picked.length >= limit) break;
		excludeFrameIds.add(entry.frameId);
		picked.push({
			id: entry.frameId,
			frameId: entry.frameId,
			frame: entry.frame,
			lemma: entry.lemma,
			function: entry.functionLabel || entry.functionId,
			use: [...entry.use],
			register: [...entry.register],
			source: 'new',
			state: 'new',
			example: entry.example
		});
	}
	return picked;
}

async function computeChunks(
	learnerId: string,
	genre: WritingGenre,
	plan: DraftRow['plan']
): Promise<{ chunks: RequiredChunk[]; planGenreMismatch: boolean }> {
	const planMatches = Boolean(plan?.genre === genre && Array.isArray(plan.chunkIds) && plan.chunkIds.length > 0);
	const planIds = planMatches ? plan!.chunkIds! : [];
	const seen = new Set(planIds);
	const chunks: FrameRow[] = [];
	const planRows = await chunksByIds(learnerId, planIds);
	for (const row of planRows) {
		if (!seen.has(row.learner_item_id)) continue;
		chunks.push(row);
	}
	const use = useForGenre(genre);
	const register = await genreRegister(genre);
	const dueRows = await dueFrameChunks(learnerId, use, register, new Set(chunks.map((row) => row.learner_item_id)));
	for (const row of dueRows) {
		if (chunks.length >= 5) break;
		chunks.push(row);
	}
	const result: RequiredChunk[] = chunks.map((row) => ({
		id: row.learner_item_id,
		frameId: row.frame_id,
		frame: row.frame,
		lemma: row.lemma,
		function: row.function,
		use: row.use,
		register: row.register,
		source: planIds.includes(row.learner_item_id) ? 'plan' : 'due',
		state: row.state,
		example: row.example
	}));
	if (result.length < 3) {
		const exclude = new Set(result.map((chunk) => chunk.frameId));
		result.push(...(await newFrameChunks(learnerId, genre, exclude, 3 - result.length)));
	}
	return {
		planGenreMismatch: Boolean(plan && !planMatches && plan.genre),
		chunks: result
	};
}

async function taskChunks(learnerId: string, task: CreativeTask, planIds: string[] = []): Promise<RequiredChunk[]> {
	const newChunks = task.newChunks ?? [];
	const newIds = new Set(newChunks.map((chunk) => chunk.id));
	const learnerIds = task.chunkIds.filter((id) => !newIds.has(id));
	const rows = await chunksByIds(learnerId, learnerIds);
	const planSet = new Set(planIds);
	const byId = new Map<string, RequiredChunk>();
	for (const row of rows) {
		byId.set(row.learner_item_id, {
			id: row.learner_item_id,
			frameId: row.frame_id,
			frame: row.frame,
			lemma: row.lemma,
			function: row.function,
			use: row.use,
			register: row.register,
			source: planSet.has(row.learner_item_id) ? 'plan' : 'due',
			state: row.state,
			example: row.example
		});
	}
	for (const chunk of newChunks) {
		byId.set(chunk.id, {
			...chunk,
			source: 'new',
			state: 'new'
		});
	}
	// Respeta el orden congelado en `task.chunkIds` (plan, due, new).
	return task.chunkIds
		.map((id) => byId.get(id))
		.filter((chunk): chunk is RequiredChunk => Boolean(chunk));
}

interface EvaluationView {
	evaluationId: string;
	status: 'queued' | 'running' | 'completed' | 'partial' | 'pending' | 'not_authorized';
	bands: { content: number | null; communicative_achievement: number | null; organisation: number | null; language: number | null } | null;
	lowConfidence: boolean | null;
	lowConfidenceSource: string | null;
	partial: boolean;
	canRetry: boolean;
	polling: boolean;
	/** H-317: inicio de la corrección para el aviso de >2 min en curso. */
	createdAt: string;
}

export interface CreativeView {
	kind: 'creative';
	weekStart: string;
	state:
		| 'no_chapter'
		| 'not_authorized'
		| 'chunks_unavailable'
		| 'generating'
		| 'writing'
		| 'submitting'
		| 'evaluating'
		| 'feedback'
		| 'error';
	genre: WritingGenre;
	genreLabel: string;
	plan: { structureId?: string; chunkIds?: string[]; c1?: { code: string; name: string } | null } | null;
	planSkipped: boolean;
	planGenreMismatch: boolean;
	/** H-315: guía + inicios de párrafo (solo práctica; nunca evaluación inicial). */
	scaffolding: import('$lib/client/writing-guide').WritingGuideView | null;
	requiredChunks: Array<{
		id: string;
		frameId: string;
		frame: string;
		lemma: string;
		function: string;
		use: string[];
		register: string[];
		source: ChunkSource;
		state: string;
		/** Ejemplo de otro tema (C-07) para marcos nuevos; también en plan/due. */
		example: string;
	}>;
	task: CreativeTask | null;
	taskPending: boolean;
	/** H-311: phrasal verbs que pide la tarea (verb + meaning); [] si no hay. */
	requiredPhrasalVerbs: RequiredPhrasalVerb[];
	/** H-311: feedback de uso de los phrasal verbs (bien/mal/sin usar). */
	phrasalFeedback: { state: 'none' | 'pending' | 'ready' | 'error'; confirmedAt?: string; chunks: ChunkResult[] };
	draft: {
		text: string;
		wordCount: number;
		savedAt: string | null;
		attemptId: string | null;
		evaluationId: string | null;
		submittedAt: string | null;
	};
	evaluation: EvaluationView | null;
	chunkFeedback: { state: 'none' | 'pending' | 'ready' | 'error'; confirmedAt?: string; chunks: ChunkResult[] };
	upgradeHref: '/app/writing/upgrade';
	todayHref: '/app';
}

async function evaluationView(learnerId: string, evaluationId: string): Promise<EvaluationView | null> {
	const rows = await pool.query<{
		id: string;
		status: string;
		bands: Record<string, number | null> | null;
		low_confidence: boolean;
		low_confidence_source: string | null;
		created_at: Date;
	}>(
		`select id, status, bands, low_confidence, low_confidence_source, created_at from assessment.evaluations
		  where learner_id=$1 and id=$2 and kind='writing' limit 1`,
		[learnerId, evaluationId]
	);
	const row = rows.rows[0];
	if (!row) return null;
	const status =
		row.status === 'completed' || row.status === 'partial' || row.status === 'pending' || row.status === 'not_authorized'
			? row.status
			: row.status === 'queued'
				? 'queued'
				: row.status === 'running'
					? 'running'
					: 'pending';
	const bands = row.bands
		? {
				content: row.bands.content ?? null,
				communicative_achievement: row.bands.communicative_achievement ?? null,
				organisation: row.bands.organisation ?? null,
				language: row.bands.language ?? null
			}
		: null;
	return {
		evaluationId: row.id,
		status,
		bands,
		lowConfidence: status === 'completed' || status === 'partial' ? row.low_confidence : null,
		lowConfidenceSource: status === 'completed' || status === 'partial' ? row.low_confidence_source : null,
		partial: status === 'partial',
		canRetry: status === 'pending' || status === 'not_authorized',
		polling: status === 'queued' || status === 'running',
		createdAt: row.created_at.toISOString()
	};
}

/** Load `/app/writing/creative` (solo dueño; nunca expone el pasaje). */
export async function getCreativeView(actor: Actor): Promise<CreativeView> {
	const now = new Date();
	const profile = await profileOf(actor.userId);
	const weekStart = localMonday(now, profile.timezone);
	const draft = await draftFor(actor.userId, weekStart);
	const history = await historyBefore(actor.userId, weekStart);
	const genre = draft?.task?.genre ?? nextGenre(history);
	const plan = draft?.plan?.genre === genre ? draft.plan : null;
	const passage = await latestChapterPassage(actor.userId);
	const consent = await hasLlmConsent(actor.userId);
	const computed = await computeChunks(actor.userId, genre, draft?.plan ?? null);
	const required = draft?.task
		? await taskChunks(actor.userId, draft.task, draft.plan?.chunkIds ?? [])
		: computed.chunks.map((chunk) => chunk);
	const computedPhrasalVerbs = await requiredPhrasalVerbs(actor.userId);
	const requiredPhrasal = draft?.task
		? (draft.task.phrasalVerbs ?? computedPhrasalVerbs)
		: computedPhrasalVerbs;
	const requiredChunks = required.map((chunk) => ({
		id: chunk.id,
		frameId: chunk.frameId,
		frame: chunk.frame,
		lemma: chunk.lemma,
		function: chunk.function,
		use: chunk.use,
		register: chunk.register,
		source: chunk.source,
		state: chunk.state,
		example: chunk.example
	}));
	const task = draft?.task ?? null;
	const text = draft?.text ?? '';
	const evaluation = draft?.evaluation_id ? await evaluationView(actor.userId, draft.evaluation_id) : null;
	const usage = draft?.chunk_usage ?? null;
	const scaffolding = await getWritingScaffolding(actor.userId, genre);
	const allFeedback = usage?.chunks ?? [];
	const chunkFeedback: CreativeView['chunkFeedback'] = !usage
		? { state: 'none', chunks: [] }
		: usage.state === 'pending'
			? { state: 'pending', chunks: [] }
			: {
					state: 'ready',
					confirmedAt: usage.confirmedAt,
					chunks: allFeedback.filter((entry) => entry.kind !== 'phrasal_verb')
				};
	const phrasalFeedback: CreativeView['phrasalFeedback'] = !usage
		? { state: 'none', chunks: [] }
		: usage.state === 'pending'
			? { state: 'pending', chunks: [] }
			: {
					state: 'ready',
					confirmedAt: usage.confirmedAt,
					chunks: allFeedback.filter((entry) => entry.kind === 'phrasal_verb')
				};
	let state: CreativeView['state'];
	if (!passage) state = 'no_chapter';
	else if (!consent) state = 'not_authorized';
	else if (!task && requiredChunks.length < 3) state = 'chunks_unavailable';
	else if (draft?.submitted_at) {
		state = evaluation && (evaluation.status === 'completed' || evaluation.status === 'partial') ? 'feedback' : 'evaluating';
	} else state = 'writing';
	return {
		kind: 'creative',
		weekStart,
		state,
		genre,
		genreLabel: GENRE_LABELS[genre] ?? genre,
		plan: plan
			? {
					structureId: plan.structureId,
					chunkIds: plan.chunkIds,
					c1: plan.c1 ?? null
				}
			: null,
		planSkipped: Boolean(draft?.plan_skipped),
		planGenreMismatch: computed.planGenreMismatch,
		scaffolding,
		requiredChunks,
		task,
		taskPending: false,
		requiredPhrasalVerbs: requiredPhrasal,
		phrasalFeedback,
		draft: {
			text,
			wordCount: countWords(text),
			savedAt: draft?.updated_at ? draft.updated_at.toISOString() : null,
			attemptId: draft?.attempt_id ?? null,
			evaluationId: draft?.evaluation_id ?? null,
			submittedAt: draft?.submitted_at ? draft.submitted_at.toISOString() : null
		},
		evaluation,
		chunkFeedback,
		upgradeHref: '/app/writing/upgrade',
		todayHref: '/app'
	};
}

// ---------------------------------------------------------------------------
// Consigna `creative-task-v1` (síncrona; 15 s/1 reintento; 9-gramas)
// ---------------------------------------------------------------------------

const FAKE_TASK_SENTENCES = [
	'This week you are writing for a reader who wants to hear a clear opinion about a familiar question.',
	'Choose two points that matter to you and explain why one of them is more important than the other.',
	'Use a short opening, two developed paragraphs and a conclusion that returns to your main idea.',
	'Give a concrete example for each point and connect your paragraphs with clear linking words.',
	'Try to use the required frames naturally and keep your sentences varied in length and structure.',
	'Your purpose is to persuade the reader with reasons rather than to list every possible argument.',
	'Keep the tone appropriate for the genre and address the reader directly where it helps your purpose.',
	'Check that each paragraph has one main idea and that your conclusion does not introduce a new point.',
	'Write between one hundred and eighty and two hundred and twenty words in total.',
	'Plan your answer first, then write it in one pass and leave a minute to revise your grammar.'
];
// ~195 palabras (180–220): 10 frases + las 2 primeras repetidas.
const FAKE_TASK_TEXT = [...FAKE_TASK_SENTENCES, ...FAKE_TASK_SENTENCES.slice(0, 2)].join(' ');

function fakeTaskOutput(genre: WritingGenre) {
	return {
		taskText: FAKE_TASK_TEXT,
		reader: 'An educated reader, such as your teacher or a panel',
		purpose: `Write a ${GENRE_LABELS[genre] ?? genre} for an educated reader and support your view.`,
		points: ['Explain your first point with an example.', 'Explain your second point and compare it.', 'Say which point matters more and why.'],
		wordCount: { min: 180, max: 220 }
	};
}

interface TaskRun {
	promptVersion: string;
	output: {
		taskText: string;
		reader: string;
		purpose: string;
		points: string[];
		wordCount: { min: 180; max: 220 };
	};
}

async function generateTaskOutput(
	passage: string,
	genre: WritingGenre,
	chunks: RequiredChunk[],
	phrasalVerbs: RequiredPhrasalVerb[] = []
): Promise<TaskRun> {
	const content = getContent().creative;
	const config = loadAiConfig();
	const rendered = await content.renderTaskPrompt({
		passage,
		genre,
		chunks: [
			...chunks.map((chunk) => ({ frame: chunk.frame, lemma: chunk.lemma, function: chunk.function })),
			// H-311: la consigna pide también los phrasal verbs ya practicados; se
			// presentan como lenguaje obligatorio (verbo + función) sin respuesta.
			...phrasalVerbs.map((pv) => ({ frame: pv.verb, lemma: pv.verb, function: 'phrasal verb' }))
		]
	});
	if (!rendered) throw new CreativeError('task_invalid', 422);
	const validate = (data: unknown) => {
		const v = content.validateTaskOutput({ output: data, passage });
		return v.ok ? { ok: true as const, value: v.output } : { ok: false as const, issues: v.reasons };
	};
	const fake = config.mode === 'fake' || config.provider === 'fake';
	if (fake) {
		const output = fakeTaskOutput(genre);
		const v = content.validateTaskOutput({ output, passage });
		if (!v.ok) throw new CreativeError('task_invalid', 422);
		return { promptVersion: rendered.promptVersion, output: v.output };
	}
	const client = createDeepSeekClient({ config });
	let lastInvalid = false;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			const at = new Date();
			const result = await client.completeJson<TaskRun['output']>({
				purpose: 'creative_task',
				messages: [
					{ role: 'system', content: 'You are an experienced C1 Advanced examiner writing a weekly writing task. Reply only with JSON.' },
					{ role: 'user', content: rendered.prompt }
				],
				temperature: 0.2,
				timeoutMs: 15_000,
				validate
			});
			const validated = content.validateTaskOutput({ output: result.data, passage });
			if (!validated.ok) {
				lastInvalid = true;
				continue;
			}
			await recordAiUsage({
				learnerId: null,
				purpose: 'creative_task',
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				rubricVersion: 'writing-v2',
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
			return { promptVersion: rendered.promptVersion, output: validated.output };
		} catch {
			lastInvalid = false;
			continue;
		}
	}
	if (lastInvalid) throw new CreativeError('task_invalid', 422);
	throw new CreativeError('task_pending', 503);
}

/** `?/generate`: consigna síncrona; idempotente si `drafts.task` ya existe. */
export async function generateCreativeTask(actor: Actor): Promise<void> {
	const view = await getCreativeView(actor);
	if (view.state === 'no_chapter') throw new CreativeError('no_chapter', 409);
	if (view.state === 'not_authorized') throw new CreativeError('not_authorized', 403);
	if (view.task) return;
	if (view.requiredChunks.length < 3) throw new CreativeError('chunks_unavailable', 409);
	const passage = await latestChapterPassage(actor.userId);
	if (!passage) throw new CreativeError('no_chapter', 409);
	const phrasalVerbs = await requiredPhrasalVerbs(actor.userId);
	const requiredChunks = view.requiredChunks as RequiredChunk[];
	const newChunks = requiredChunks.filter((chunk) => chunk.source === 'new');
	const run = await generateTaskOutput(passage, view.genre, requiredChunks, phrasalVerbs);
	const now = new Date();
	const promptVersion = run.promptVersion;
	const task: CreativeTask = {
		version: MODEL_TASK_VERSION,
		promptVersion,
		genre: view.genre,
		taskText: run.output.taskText,
		reader: run.output.reader,
		purpose: run.output.purpose,
		points: run.output.points,
		wordCount: { min: 180, max: 220 },
		chunkIds: requiredChunks.map((chunk) => chunk.id),
		...(newChunks.length > 0 ? { newChunks } : {}),
		phrasalVerbs,
		generatedAt: now.toISOString()
	};
	await pool.query(
		`insert into learner.drafts
		 (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at,
		  task, task_prompt_version, task_generated_at, source)
		 values ($1,$2,'weekly_writing',$3,$4,null,false,0,null,$5,$5,$6::jsonb,$7,$5,'book')
		 on conflict (learner_id, kind, week_start) do update
		    set genre=excluded.genre, task=excluded.task, task_prompt_version=excluded.task_prompt_version,
		        task_generated_at=excluded.task_generated_at, source='book', updated_at=excluded.updated_at`,
		[randomUUID(), actor.userId, view.weekStart, view.genre, now, JSON.stringify(task), promptVersion]
	);
}

/** `?/save`: autosave del texto (200 `{saved:true,wordCount}`); sin LLM. */
export async function saveCreativeDraft(actor: Actor, text: string): Promise<{ saved: true; wordCount: number }> {
	const safeText = typeof text === 'string' ? text : '';
	const wordCount = countWords(safeText);
	const now = new Date();
	const profile = await profileOf(actor.userId);
	const weekStart = localMonday(now, profile.timezone);
	const draft = await draftFor(actor.userId, weekStart);
	if (draft) {
		await pool.query(`update learner.drafts set text=$2, updated_at=$3 where id=$1`, [draft.id, safeText, now]);
	} else {
		const genre = nextGenre(await historyBefore(actor.userId, weekStart));
		await pool.query(
			`insert into learner.drafts
			 (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at, source)
			 values ($1,$2,'weekly_writing',$3,$4,null,false,0,$5,$6,$6,'book')
			 on conflict (learner_id, kind, week_start) do update set text=excluded.text, updated_at=excluded.updated_at`,
			[randomUUID(), actor.userId, weekStart, genre, safeText, now]
		);
	}
	return { saved: true, wordCount };
}

// ---------------------------------------------------------------------------
// Uso de chunks: lema determinista + `chunk-use-v1` + SRS/ReviewLog
// ---------------------------------------------------------------------------

async function chunkUseLlm(
	text: string,
	genre: WritingGenre,
	present: RequiredChunk[],
	phrasalVerbs: Array<{ chunkId: string; frame: string; lemma?: string; function?: string }> = []
): Promise<Array<{ chunkId: string; rating: 'good' | 'easy' | 'hard' | 'absent'; feedback: string; example: string | null }>> {
	const content = getContent().creative;
	const config = loadAiConfig();
	const inputChunks = [
		...present.map((chunk) => ({ chunkId: chunk.id, frame: chunk.frame, lemma: chunk.lemma, function: chunk.function })),
		...phrasalVerbs
	];
	const rendered = await content.renderChunkUsePrompt({ learnerText: text, genre, chunks: inputChunks });
	if (!rendered) throw new Error('chunk_use_render');
	const validate = (data: unknown) => {
		const v = content.validateChunkUseOutput({ output: data, learnerText: text, chunks: inputChunks });
		return v.ok ? { ok: true as const, value: v.output } : { ok: false as const, issues: v.reasons };
	};
	const fake = config.mode === 'fake' || config.provider === 'fake';
	if (fake) {
		const normalized = norm(text);
		const output = {
			results: inputChunks.map((chunk) => {
				// H-311: un phrasal verb ausente no se penaliza (no se registra).
				if (chunk.function === 'phrasal verb') {
					const used = normalized.includes(norm(chunk.frame));
					return used
						? {
								chunkId: chunk.chunkId,
								rating: 'good' as const,
								feedback: 'You used this phrasal verb correctly in context.',
								example: null
							}
						: {
								chunkId: chunk.chunkId,
								rating: 'absent' as const,
								feedback: "You did not use this phrasal verb. That's okay: it is not required.",
								example: null
							};
				}
				return {
					chunkId: chunk.chunkId,
					rating: 'good' as const,
					feedback: 'You used this chunk correctly in context.',
					example: null
				};
			})
		};
		const check = content.validateChunkUseOutput({ output, learnerText: text, chunks: inputChunks });
		if (!check.ok) throw new Error('chunk_use_invalid');
		return check.output.results;
	}
	const client = createDeepSeekClient({ config });
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			const at = new Date();
			const result = await client.completeJson<{ results: Array<{ chunkId: string; rating: 'good' | 'easy' | 'hard' | 'absent'; feedback: string; example: string | null }> }>({
				purpose: 'chunk_use',
				messages: [
					{ role: 'system', content: 'You are an experienced C1 Advanced writing examiner. Reply only with JSON.' },
					{ role: 'user', content: rendered.prompt }
				],
				temperature: 0.2,
				timeoutMs: 15_000,
				validate
			});
			const check = content.validateChunkUseOutput({ output: result.data, learnerText: text, chunks: inputChunks });
			if (!check.ok) continue;
			await recordAiUsage({
				learnerId: null,
				purpose: 'chunk_use',
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				rubricVersion: 'writing-v2',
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
			return check.output.results;
		} catch {
			continue;
		}
	}
	throw new Error('chunk_use_failed');
}

async function recordChunkAttempt(
	learnerId: string,
	chunk: RequiredChunk,
	rating: 'good' | 'easy' | 'hard' | 'absent',
	now: Date
): Promise<{ attemptId: string; reviewLogId: string }> {
	const learner = getLearner();
	const attemptId = randomUUID();
	// H-201: `production` solo desde produced_cued|produced_free|transferred;
	// los marcos `recognized` (p. ej. del plan H-502) entran por `cued_recall`
	// y avanzan a produced_cued al usarse bien.
	const family = chunk.state === 'recognized' ? 'cued_recall' : 'production';
	// H-201 aplica map-v1 + FSRS + ReviewLog en una transacción idempotente.
	const facts =
		rating === 'absent'
			? { correct: false }
			: rating === 'hard'
				? { correct: true, minorErrorAccepted: true }
				: { correct: true };
	const outcome = await learner.recordAttempt(learnerId, {
		attemptId,
		learnerItemId: chunk.id,
		activityType: 'chunk_use',
		family,
		examPart: 'W1',
		subskillCodes: ['W1.CONTENT'],
		verb: 'use',
		response: { chunkId: chunk.frameId, rating },
		occurredAt: now,
		result: facts
	});
	return { attemptId, reviewLogId: outcome.reviewLog?.id ?? '' };
}

/**
 * H-311: usar bien un phrasal verb cuenta en la pista productiva (Attempt +
 * ReviewLog/FSRS). Solo se llama con `good`/`easy`; `hard`/`absent` no tocan
 * el SRS (mal usado solo feedback; no usarlo no penaliza).
 */
async function recordPhrasalVerbAttempt(
	learnerId: string,
	pv: RequiredPhrasalVerb,
	rating: 'good' | 'easy' | 'hard' | 'absent',
	now: Date
): Promise<{ attemptId: string; reviewLogId: string }> {
	const attemptId = randomUUID();
	const family = pv.state === 'recognized' ? 'cued_recall' : 'production';
	const outcome = await getLearner().recordAttempt(learnerId, {
		attemptId,
		learnerItemId: pv.id,
		activityType: 'phrasal_verb_use',
		family,
		examPart: 'RUE1',
		subskillCodes: ['RUE1.PHRV'],
		verb: 'use',
		response: { phrasalVerbId: pv.senseId, rating },
		occurredAt: now,
		result: { correct: true }
	});
	return { attemptId, reviewLogId: outcome.reviewLog?.id ?? '' };
}

/** Detecta lema + confirma uso; escribe `chunk_usage` y SRS/ReviewLog (idempotente por draft). */
async function confirmChunkUsage(actor: Actor, draft: DraftRow, task: CreativeTask, text: string): Promise<ChunkUsage> {
	if (draft.chunk_usage?.state !== 'pending' && draft.chunk_usage?.chunks?.length) return draft.chunk_usage;
	const chunks = await taskChunks(actor.userId, task, draft.plan?.chunkIds ?? []);
	const normalizedText = norm(text);
	const present: RequiredChunk[] = [];
	const absent: RequiredChunk[] = [];
	for (const chunk of chunks) {
		const needle = norm(chunk.lemma || chunk.frame);
		if (needle.length > 0 && normalizedText.includes(needle)) present.push(chunk);
		else absent.push(chunk);
	}
	const phrasalVerbs = task.phrasalVerbs ?? [];
	const pvInputs = phrasalVerbs.map((pv) => ({
		chunkId: pv.id,
		frame: pv.verb,
		lemma: pv.verb,
		function: 'phrasal verb'
	}));
	let presentResults: Array<{ chunkId: string; rating: 'good' | 'easy' | 'hard' | 'absent'; feedback: string; example: string | null }> = [];
	if (present.length > 0 || pvInputs.length > 0) {
		presentResults = await chunkUseLlm(text, task.genre, present, pvInputs);
	}
	const byId = new Map(presentResults.map((result) => [result.chunkId, result]));
	const now = new Date();
	const results: ChunkResult[] = [];
	for (const chunk of chunks) {
		const fromLlm = byId.get(chunk.id);
		if (fromLlm) {
			results.push({
				chunkId: chunk.id,
				rating: fromLlm.rating,
				feedback: fromLlm.feedback,
				...(fromLlm.example ? { example: fromLlm.example } : {})
			});
		} else {
			results.push({
				chunkId: chunk.id,
				rating: 'absent',
				feedback: 'You did not use this chunk in your writing.',
				example: chunk.example.slice(0, 160)
			});
		}
	}
	// H-311: los phrasal verbs se añaden al feedback con la misma forma; si no
	// aparecen, el LLM (o el fake) devuelve `absent` y no se penaliza.
	for (const pv of phrasalVerbs) {
		const fromLlm = byId.get(pv.id);
		results.push({
			chunkId: pv.id,
			kind: 'phrasal_verb',
			verb: pv.verb,
			meaning: pv.meaning,
			rating: fromLlm?.rating ?? 'absent',
			feedback:
				fromLlm?.feedback ??
				"You did not use this phrasal verb. That's okay: it is not required.",
			...(fromLlm?.example ? { example: fromLlm.example } : {})
		});
	}
	for (const result of results) {
		if (result.kind === 'phrasal_verb') {
			// Solo el uso correcto cuenta en la pista productiva; `hard`/`absent`
			// se quedan en feedback (sin Attempt ni ReviewLog).
			if (!phrasalVerbCountsForProductive(result.rating)) continue;
			const pv = phrasalVerbs.find((entry) => entry.id === result.chunkId);
			if (!pv) continue;
			const srs = await recordPhrasalVerbAttempt(actor.userId, pv, result.rating, now);
			result.attemptId = srs.attemptId;
			result.reviewLogId = srs.reviewLogId;
			continue;
		}
		const chunk = chunks.find((entry) => entry.id === result.chunkId);
		if (!chunk) continue;
		// Encargo tanda 3: los marcos nuevos no tienen LearnerItem; se evalúan
		// y quedan en `chunk_usage`, pero no crean Attempt/ReviewLog ni entran
		// al repertorio SRS.
		if (chunk.source === 'new') continue;
		const srs = await recordChunkAttempt(actor.userId, chunk, result.rating, now);
		result.attemptId = srs.attemptId;
		result.reviewLogId = srs.reviewLogId;
	}
	return { state: 'ready', confirmedAt: now.toISOString(), chunks: results };
}

/** `?/retry-chunks`: reintenta la confirmación pendiente (SRS no se toca si falla). */
export async function retryCreativeChunks(actor: Actor): Promise<void> {
	const now = new Date();
	const profile = await profileOf(actor.userId);
	const weekStart = localMonday(now, profile.timezone);
	const draft = await draftFor(actor.userId, weekStart);
	if (!draft?.task || !draft.submitted_at) throw new CreativeError('invalid_state', 409);
	try {
		const usage = await confirmChunkUsage(actor, { ...draft, chunk_usage: null }, draft.task, draft.text ?? '');
		await pool.query(`update learner.drafts set chunk_usage=$2::jsonb, updated_at=$3 where id=$1`, [
			draft.id,
			JSON.stringify(usage),
			now
		]);
	} catch {
		await pool.query(`update learner.drafts set chunk_usage=$2::jsonb, updated_at=$3 where id=$1`, [
			draft.id,
			JSON.stringify({ state: 'pending', chunks: [] }),
			now
		]);
		throw new CreativeError('chunk_pending', 409);
	}
}

// ---------------------------------------------------------------------------
// `?/submit`: Attempt writing + evaluación H-411 WEEKLY + chunk usage
// ---------------------------------------------------------------------------

async function evaluationVersions(): Promise<{ rubricVersion: string; promptVersion: string; anchorSetVersion: string }> {
	const pack = await getContent().evaluation.calibrationPack();
	return pack.writing;
}

export async function submitCreative(
	actor: Actor,
	input: { attemptId: string; text: string }
): Promise<{ evaluationId: string }> {
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new CreativeError('invalid_attempt', 400);
	const view = await getCreativeView(actor);
	if (view.state === 'no_chapter') throw new CreativeError('no_chapter', 409);
	if (view.state === 'not_authorized') throw new CreativeError('not_authorized', 403);
	if (view.state === 'chunks_unavailable') throw new CreativeError('chunks_unavailable', 409);
	if (!view.task) throw new CreativeError('invalid_state', 409);
	const text = typeof input.text === 'string' ? input.text.trim() : '';
	if (countWords(text) < 180) throw new CreativeError('too_short', 400);
	const profile = await profileOf(actor.userId);
	const weekStart = localMonday(new Date(), profile.timezone);
	const draft = await draftFor(actor.userId, weekStart);
	if (!draft) throw new CreativeError('invalid_state', 409);
	if (draft.submitted_at) return { evaluationId: draft.evaluation_id ?? '' };
	const existingAttempt = await pool.query<{ id: string }>(`select id from learner.attempts where id=$1 limit 1`, [attemptId]);
	if (existingAttempt.rows[0]) throw new CreativeError('invalid_attempt', 409);
	const now = new Date();
	const wordCount = countWords(text);
	const examPart = view.genre === 'essay' ? 'W1' : 'W2';
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'writing','productive',$3,$4::text[],'write',$5::jsonb,null,$6,'free_production')`,
		[
			attemptId,
			actor.userId,
			examPart,
			['W1.CONTENT'],
			JSON.stringify({ text, taskRef: WEEKLY_TASK_REF, genre: view.genre, wordCount }),
			now
		]
	);
	const versions = await evaluationVersions();
	const config = loadAiConfig();
	const evaluationId = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
		 values ($1,$2,$3,'writing',$4,'WEEKLY','queued',null,null,false,null,null,null,null,null,
		         $5,$6,$7,$8,$9,false,$10,null)`,
		[
			evaluationId,
			actor.userId,
			attemptId,
			view.genre,
			versions.rubricVersion,
			versions.promptVersion,
			versions.anchorSetVersion,
			config.provider,
			config.model,
			now
		]
	);
	await pool.query(
		`update learner.drafts
		    set text=$2, attempt_id=$3, evaluation_id=$4, submitted_at=$5, genre=$6, updated_at=$5,
		        chunk_usage=$7::jsonb
		  where id=$1`,
		[draft.id, text, attemptId, evaluationId, now, view.genre, JSON.stringify({ state: 'pending', chunks: [] })]
	);
	let usage: ChunkUsage;
	try {
		usage = await confirmChunkUsage(actor, { ...draft, chunk_usage: null }, view.task, text);
		await pool.query(`update learner.drafts set chunk_usage=$2::jsonb, updated_at=$3 where id=$1`, [
			draft.id,
			JSON.stringify(usage),
			now
		]);
	} catch {
		await pool.query(`update learner.drafts set chunk_usage=$2::jsonb, updated_at=$3 where id=$1`, [
			draft.id,
			JSON.stringify({ state: 'pending', chunks: [] }),
			now
		]);
	}
	return { evaluationId };
}

/** `?/retry-evaluation`: H-411 pending/not_authorized → queued (mismo attempt/eval). */
export async function retryCreativeEvaluation(actor: Actor, evaluationId?: string): Promise<void> {
	const profile = await profileOf(actor.userId);
	const weekStart = localMonday(new Date(), profile.timezone);
	const draft = await draftFor(actor.userId, weekStart);
	const id = evaluationId?.trim() || draft?.evaluation_id || '';
	if (!id || !draft?.submitted_at) throw new CreativeError('invalid_state', 409);
	try {
		await retryEvaluation(actor, id);
	} catch {
		throw new CreativeError('invalid_state', 409);
	}
}
