/**
 * H-402 · app root `/app/placement/writing` (CU-02f): PW-1 (150–180, 25 min),
 * timer de servidor, borrador en `placement_sessions` bloque 3, envío con el
 * motor H-411 (Attempt Writing + evaluation `writing-evaluation`, sin
 * autoevaluación) y estructuras C1 usadas/evitadas deterministas de C-07.
 *
 * - Sin migración: bloque 3 `in_progress` con `result`
 *   `{version:1, scoringVersion:'placement-block3-v1', writing:{...}}`;
 *   el bloque no se completa en H-402 (falta H-403 Speaking).
 * - Guardas: bloque 1 → stage1; bloque 2/etapa 2/Listening → stage2/listening.
 * - Sin claves/C-02 al cliente; el texto es solo del dueño (lo lee H-411).
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { pool } from './db/client';
import type { Actor } from './auth/identity';
import type { PlacementRound } from './modules/assessment/domain/placement';

export class PlacementWritingError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'PlacementWritingError';
		this.code = code;
		this.status = status;
	}
}

export type PlacementWritingGuard = 'block1_incomplete' | 'stage2_incomplete' | 'listening_incomplete';

interface Pw1 {
	id: string;
	genre: string;
	words: { min: number; max: number };
	time_minutes: number;
	instructions: string;
	notes: { title: string; methods: string[]; opinions: string[] };
}

async function loadPw1(round: PlacementRound = 'initial'): Promise<Pw1> {
	const dir = path.resolve(process.cwd(), 'content', round === 'reassessment' ? 'reassessment' : 'placement');
	const raw = parseYaml(await readFile(path.join(dir, 'production-prompts.yaml'), 'utf8')) as {
		writing?: Pw1;
	};
	if (!raw.writing) throw new PlacementWritingError('content_unavailable', 500);
	return raw.writing;
}

export interface C1Structure {
	code: string;
	name: string;
	group: number | string;
	seedOrder: number;
}

interface StructureRow {
	code: string;
	name: string;
	group: number | string;
	detect?: string | null;
	check?: string | null;
	exam_target?: { part?: string } | null;
	also_in?: string[] | null;
}
interface PatternRow {
	id: string;
	detect: string;
}
interface C1Content {
	seed_order?: string[];
	structures: StructureRow[];
}
interface PatternContent {
	patterns: PatternRow[];
}

/**
 * Detección determinista C-07 (misma semántica que `getContent().c07` de
 * content): 13 patrones regex; estructuras sin detector/`check:llm` fuera.
 * `used` = detectadas (cualquiera de las 13); `avoided` = detectables con W1
 * en `exam_target.part` o `also_in` y no detectadas; orden de siembra.
 */
/**
 * Preferencia: API de content `getContent().c07.detectStructures(text)` (la
 * fuente canónica de C-07). Si aún no está disponible en el árbol, se usa el
 * mismo algoritmo local sobre `structures.yaml`/`patterns.yaml`.
 */
async function detectC1ForWriting(
	text: string
): Promise<{ used: C1Structure[]; avoided: C1Structure[] }> {
	try {
		const { getContent } = await import('./content');
		const c07 = getContent().c07 as unknown as {
			detectStructures?: (input: string) => Promise<{
				used: Array<C1Structure & { seedOrder?: number }>;
				avoided: Array<C1Structure & { seedOrder?: number }>;
			}>;
		};
		if (typeof c07.detectStructures === 'function') {
			const result = await c07.detectStructures(text);
			return { used: result.used, avoided: result.avoided };
		}
	} catch {
		// Sin content disponible → detector local equivalente.
	}
	return detectC1Structures(text);
}

export async function detectC1Structures(
	text: string
): Promise<{ used: C1Structure[]; avoided: C1Structure[] }> {
	const dir = path.resolve(process.cwd(), 'content', 'grammar');
	const [structuresRaw, patternsRaw] = await Promise.all([
		readFile(path.join(dir, 'structures.yaml'), 'utf8'),
		readFile(path.join(dir, 'patterns.yaml'), 'utf8')
	]);
	const structuresContent = parseYaml(structuresRaw) as C1Content;
	const patternsContent = parseYaml(patternsRaw) as PatternContent;
	const patterns = new Map(patternsContent.patterns.map((pattern) => [pattern.id, pattern]));
	const order = new Map((structuresContent.seed_order ?? []).map((code, index) => [code, index]));
	const ordered = [...structuresContent.structures].sort((a, b) => {
		const ai = order.get(a.code) ?? Number.MAX_SAFE_INTEGER;
		const bi = order.get(b.code) ?? Number.MAX_SAFE_INTEGER;
		return ai - bi;
	});
	const used: C1Structure[] = [];
	const avoided: C1Structure[] = [];
	for (const structure of ordered) {
		if (typeof structure.detect !== 'string' || structure.detect.length === 0) continue;
		if (structure.check === 'llm') continue;
		const pattern = patterns.get(structure.detect);
		if (!pattern || typeof pattern.detect !== 'string' || pattern.detect.length === 0) continue;
		let matches: boolean;
		try {
			matches = new RegExp(pattern.detect, 'i').test(text);
		} catch {
			continue;
		}
		const seedOrder = order.get(structure.code) ?? 0;
		const item: C1Structure = {
			code: structure.code,
			name: structure.name,
			group: structure.group,
			seedOrder
		};
		if (matches) {
			used.push(item);
			continue;
		}
		const w1 =
			structure.exam_target?.part === 'W1' ||
			(Array.isArray(structure.also_in) && structure.also_in.includes('W1'));
		if (w1) avoided.push(item);
	}
	return { used, avoided };
}

type BlockRow = {
	block: number;
	status: string;
	result: Record<string, unknown> | null;
	content_release_id: string;
};

type WritingState = {
	startedAt: string;
	deadlineAt: string;
	remainingMs: number;
	pausedAt?: string | null;
	draft?: string;
	attemptId?: string;
	evaluationId?: string;
	submittedAt?: string;
	structuresUsed?: C1Structure[];
	structuresAvoided?: C1Structure[];
};

interface Block3Result {
	version: 1;
	scoringVersion: 'placement-block3-v1';
	writing: WritingState;
}

const BLOCK3_VERSION = 'placement-block3-v1' as const;

async function blockRows(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<Map<number, BlockRow>> {
	const rows = await pool.query<BlockRow>(
		`select block, status, result, content_release_id
		   from assessment.placement_sessions
		  where learner_id=$1 and round=$2 and block in (1,2,3)`,
		[learnerId, round]
	);
	return new Map(rows.rows.map((row) => [row.block, row]));
}

function stage1Done(row: BlockRow | undefined): boolean {
	const stage1 = row?.result?.stage1 as { completedAt?: string; route?: string } | undefined;
	return Boolean(row && row.status === 'completed' && stage1?.completedAt && stage1.route);
}

function stage2Done(row: BlockRow | undefined): boolean {
	return Boolean(row?.result?.stage2 && (row.result.stage2 as { submittedAt?: string }).submittedAt);
}

function listeningDone(row: BlockRow | undefined): boolean {
	return Boolean(row?.result?.listening && (row.result.listening as { submittedAt?: string }).submittedAt);
}

/** Devuelve la fila bloque 2 si el bloque 2 está completo; si no, el paso pendiente. */
async function requireBlock2Done(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<{
	rows: Map<number, BlockRow>;
	block2: BlockRow;
}> {
	const rows = await blockRows(learnerId, round);
	const block1 = rows.get(1);
	const block2 = rows.get(2);
	if (!stage1Done(block1)) throw new PlacementWritingError('block1_incomplete', 409);
	if (!block2 || !stage2Done(block2)) throw new PlacementWritingError('stage2_incomplete', 409);
	if (!listeningDone(block2) || block2.status !== 'completed') {
		throw new PlacementWritingError('listening_incomplete', 409);
	}
	return { rows, block2 };
}

function normalizeResult(raw: unknown, fallbackAttemptId: string): Block3Result {
	const source = (raw ?? {}) as Partial<Block3Result> & { writing?: Partial<WritingState> };
	const writing = (source.writing ?? {}) as Partial<WritingState>;
	return {
		version: 1,
		scoringVersion: BLOCK3_VERSION,
		writing: {
			startedAt: writing.startedAt ?? new Date().toISOString(),
			deadlineAt: writing.deadlineAt ?? new Date(Date.now() + 25 * 60_000).toISOString(),
			remainingMs: typeof writing.remainingMs === 'number' ? writing.remainingMs : 25 * 60_000,
			pausedAt: writing.pausedAt ?? null,
			draft: writing.draft ?? '',
			attemptId: writing.attemptId ?? fallbackAttemptId,
			evaluationId: writing.evaluationId,
			submittedAt: writing.submittedAt,
			structuresUsed: Array.isArray(writing.structuresUsed) ? writing.structuresUsed : [],
			structuresAvoided: Array.isArray(writing.structuresAvoided) ? writing.structuresAvoided : []
		}
	};
}

async function updateBlock3(
	learnerId: string,
	expected: Block3Result,
	next: Block3Result,
	round: PlacementRound = 'initial'
): Promise<boolean> {
	const updated = await pool.query(
		`update assessment.placement_sessions
		    set result=$3::jsonb
		  where learner_id=$1 and round=$4 and block=3 and result=$2::jsonb`,
		[learnerId, JSON.stringify(expected), JSON.stringify(next), round]
	);
	return (updated.rowCount ?? 0) > 0;
}

async function mutateBlock3(
	learnerId: string,
	mutator: (result: Block3Result, now: Date) => Promise<{ result: Block3Result; value: unknown } | { error: PlacementWritingError }>,
	round: PlacementRound = 'initial'
): Promise<unknown> {
	for (let attempt = 0; attempt < 4; attempt += 1) {
		const { result } = await ensureBlock3(learnerId, round);
		const outcome = await mutator(result, new Date());
		if ('error' in outcome) throw outcome.error;
		if (await updateBlock3(learnerId, result, outcome.result, round)) return outcome.value;
	}
	throw new PlacementWritingError('stale', 409);
}

/**
 * Garantiza la fila bloque 3 y reanuda el reloj si estaba en pausa.
 * `startedAt` fija el inicio; `?/pause` guarda `remainingMs` + `pausedAt`; al
 * reabrir se reanuda desde el restante (no hay `?/resume`).
 */
export async function ensureBlock3(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<{
	result: Block3Result;
	block3: BlockRow;
}> {
	const { block2 } = await requireBlock2Done(learnerId, round);
	const now = new Date();
	const attemptId = randomUUID();
	const existing = await pool.query<BlockRow>(
		`select block, status, result, content_release_id
		   from assessment.placement_sessions
		  where learner_id=$1 and round=$2 and block=3 limit 1`,
		[learnerId, round]
	);
	let row = existing.rows[0];
	if (!row) {
		const pw1 = await loadPw1(round);
		const startedAt = now.toISOString();
		const base: Block3Result = {
			version: 1,
			scoringVersion: BLOCK3_VERSION,
			writing: {
				startedAt,
				deadlineAt: new Date(now.getTime() + pw1.time_minutes * 60_000).toISOString(),
				remainingMs: pw1.time_minutes * 60_000,
				pausedAt: null,
				draft: '',
				attemptId,
				structuresUsed: [],
				structuresAvoided: []
			}
		};
		await pool.query(
			`insert into assessment.placement_sessions
			 (id, learner_id, round, block, status, stage2_route, content_release_id, started_at, result)
			 values ($1,$2,$3,3,'in_progress',null,$4,$5,$6::jsonb)
			 on conflict (learner_id, round, block) do nothing`,
			[randomUUID(), learnerId, round, block2.content_release_id, now, JSON.stringify(base)]
		);
		row = (
			await pool.query<BlockRow>(
				`select block, status, result, content_release_id
				   from assessment.placement_sessions
				  where learner_id=$1 and round=$2 and block=3 limit 1`,
				[learnerId, round]
			)
		).rows[0];
	}
	if (!row) throw new PlacementWritingError('block3_unavailable', 500);
	let result = normalizeResult(row.result, attemptId);
	const writing = result.writing;
	if (writing.submittedAt) return { result, block3: row };
	// Reanudar tras Pause: el restante se congela; al abrir arranca desde ahí.
	if (writing.pausedAt) {
		const remaining = Math.min(
			Math.max(0, writing.remainingMs),
			(await loadPw1(round)).time_minutes * 60_000
		);
		const next: Block3Result = {
			...result,
			writing: {
				...writing,
				remainingMs: remaining,
				deadlineAt: new Date(now.getTime() + remaining).toISOString(),
				pausedAt: null
			}
		};
		if (await updateBlock3(learnerId, result, next, round)) result = next;
		else {
			// Otra petición reanudó/pausó a la vez: recargar.
			row = (
				await pool.query<BlockRow>(
					`select block, status, result, content_release_id
					   from assessment.placement_sessions
					  where learner_id=$1 and round=$2 and block=3 limit 1`,
					[learnerId, round]
				)
			).rows[0]!;
			result = normalizeResult(row.result, attemptId);
		}
	}
	return { result, block3: row };
}

export interface PlacementWritingTimer {
	startedAt: string;
	deadlineAt: string;
	remainingMs: number;
}

export interface PlacementWritingView {
	state: 'writing' | 'queued' | 'running' | 'completed' | 'partial' | 'pending' | 'not_authorized' | 'error';
	task: {
		id: string;
		genre: string;
		minWords: number;
		maxWords: number;
		timeMinutes: number;
		instructions: string;
		notes: { title: string; methods: string[]; opinions: string[] };
	};
	attemptId: string;
	draft: string;
	timer: PlacementWritingTimer;
	structuresUsed: C1Structure[];
	structuresAvoided: C1Structure[];
	evaluation: {
		id: string;
		status: string;
		consent: boolean;
		polling: boolean;
		lowConfidence: boolean | null;
		partial: boolean | null;
		canRetry: boolean;
		bands: Array<{
			criterion: 'content' | 'communicative_achievement' | 'organisation' | 'language';
			band: number;
		}> | null;
		/** H-316: 2–3 prioridades derivadas del feedback H-411 existente. */
		priorities: Array<{
			criterion: 'content' | 'communicative_achievement' | 'organisation' | 'language';
			what: string;
			quote: string;
			how: string;
			example: string | null;
		}>;
	} | null;
	continueHref: string | null;
	/** H-316: enlace al resultado H-411 cuando la corrección está lista. */
	feedbackHref: string | null;
}

function remainingAt(writing: WritingState, now: Date): number {
	if (writing.pausedAt) return Math.max(0, writing.remainingMs);
	const deadline = Date.parse(writing.deadlineAt);
	if (!Number.isFinite(deadline)) return Math.max(0, writing.remainingMs);
	return Math.max(0, deadline - now.getTime());
}

export async function getPlacementWritingView(
	actor: Actor,
	round: PlacementRound = 'initial'
): Promise<PlacementWritingView> {
	const { result } = await ensureBlock3(actor.userId, round);
	const writing = result.writing;
	const pw1 = await loadPw1(round);
	let evaluation: PlacementWritingView['evaluation'] = null;
	let state: PlacementWritingView['state'] = 'writing';
	if (writing.evaluationId) {
		const { getPlacementEvaluationView } = await import('./evaluations');
		const view = await getPlacementEvaluationView(actor, writing.evaluationId);
		if (view) {
			evaluation = {
				id: view.evaluationId,
				status: view.status,
				consent: view.consent,
				polling: view.polling,
				lowConfidence: view.lowConfidence,
				partial: view.partial,
				canRetry: view.canRetry,
				bands: view.bands,
				priorities: view.priorities
			};
			const status = view.status as PlacementWritingView['state'];
			state =
				status === 'queued' ||
				status === 'running' ||
				status === 'completed' ||
				status === 'partial' ||
				status === 'pending' ||
				status === 'not_authorized'
					? status
					: 'error';
		} else {
			state = 'error';
		}
	}
	return {
		state,
		task: {
			id: pw1.id,
			genre: pw1.genre,
			minWords: pw1.words.min,
			maxWords: pw1.words.max,
			timeMinutes: pw1.time_minutes,
			instructions: pw1.instructions,
			notes: {
				title: pw1.notes.title,
				methods: [...pw1.notes.methods],
				opinions: [...pw1.notes.opinions]
			}
		},
		attemptId: writing.attemptId!,
		draft: writing.draft ?? '',
		timer: {
			startedAt: writing.startedAt,
			deadlineAt: writing.deadlineAt,
			remainingMs: writing.submittedAt ? 0 : remainingAt(writing, new Date())
		},
		structuresUsed: writing.structuresUsed ?? [],
		structuresAvoided: writing.structuresAvoided ?? [],
		evaluation,
		continueHref: writing.evaluationId
			? round === 'reassessment'
				? '/app/reassessment/speaking'
				: '/app/placement/speaking'
			: null,
		feedbackHref:
			writing.evaluationId &&
			(state === 'completed' || state === 'partial')
				? `/app/result/${writing.evaluationId}`
				: null
	};
}

/** `?/save`: autosave/manual del borrador; recalcula el restante en servidor. */
export async function savePlacementDraft(
	learnerId: string,
	draft: string,
	round: PlacementRound = 'initial'
): Promise<{ saved: true; timer: PlacementWritingTimer }> {
	const value = await mutateBlock3(learnerId, async (result, now) => {
		if (result.writing.submittedAt) {
			return { error: new PlacementWritingError('invalid_state', 409) };
		}
		const remainingMs = remainingAt(result.writing, now);
		const next: Block3Result = {
			...result,
			writing: { ...result.writing, draft, remainingMs, pausedAt: null }
		};
		return {
			result: next,
			value: {
				saved: true as const,
				timer: {
					startedAt: next.writing.startedAt,
					deadlineAt: next.writing.deadlineAt,
					remainingMs
				}
			}
		};
	}, round);
	return value as { saved: true; timer: PlacementWritingTimer };
}

/** `?/pause`: guarda borrador + restante y detiene el reloj (303 a `/app`). */
export async function pausePlacementWriting(
	learnerId: string,
	draft: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	await mutateBlock3(learnerId, async (result, now) => {
		if (result.writing.submittedAt) {
			return { error: new PlacementWritingError('invalid_state', 409) };
		}
		const remainingMs = remainingAt(result.writing, now);
		return {
			result: {
				...result,
				writing: {
					...result.writing,
					draft,
					remainingMs,
					pausedAt: now.toISOString()
				}
			},
			value: undefined
		};
	}, round);
}

export interface SubmitPlacementWritingOutcome {
	evaluationId: string;
	status: string;
}

/**
 * `?/submit`: idempotente por `attemptId`; ≥150 palabras; >180 permitido;
 * acepta envío tras deadline; estructuras deterministas; guarda bloque 3.
 * Sin consentimiento el Attempt/texto se guardan y la evaluation queda
 * `not_authorized` (0 LLM/0 job) merced al motor H-411.
 */
export async function submitPlacementWriting(
	actor: Actor,
	input: { attemptId: string; text: string },
	round: PlacementRound = 'initial'
): Promise<SubmitPlacementWritingOutcome> {
	const { result } = await ensureBlock3(actor.userId, round);
	const writing = result.writing;
	const attemptId = input.attemptId.trim();
	// Mismo attemptId = idempotente; otro attemptId (aunque ya enviado) → 400.
	if (attemptId.length === 0 || attemptId !== writing.attemptId) {
		throw new PlacementWritingError('invalid_attempt', 400);
	}
	if (writing.submittedAt && writing.evaluationId) {
		return { evaluationId: writing.evaluationId, status: 'submitted' };
	}
	const text = input.text.trim();
	const pw1 = await loadPw1(round);
	const words = text.split(/\s+/).filter(Boolean).length;
	if (words < pw1.words.min) throw new PlacementWritingError('too_short', 400);
	const { submitPlacementWriting: submitEvaluation, EvaluationActionError } = await import(
		'./evaluations'
	);
	let outcome: { evaluationId: string; status: string };
	try {
		outcome = await submitEvaluation(
			actor,
			{ attemptId, text },
			round === 'reassessment'
				? { taskRef: pw1.id, genre: 'essay', minWords: pw1.words.min }
				: undefined
		);
	} catch (caught) {
		if (caught instanceof EvaluationActionError) {
			if (caught.code === 'invalid_attempt') throw new PlacementWritingError('invalid_attempt', 400);
			if (caught.code === 'invalid_text') throw new PlacementWritingError('too_short', 400);
		}
		throw caught;
	}
	const structures = await detectC1ForWriting(text);
	const now = new Date();
	const remainingMs = remainingAt(writing, now);
	const next: Block3Result = {
		...result,
		writing: {
			...writing,
			draft: text,
			attemptId,
			evaluationId: outcome.evaluationId,
			submittedAt: now.toISOString(),
			remainingMs,
			pausedAt: null,
			structuresUsed: structures.used,
			structuresAvoided: structures.avoided
		}
	};
	if (!(await updateBlock3(actor.userId, result, next, round))) {
		const reloaded = await ensureBlock3(actor.userId, round);
		if (reloaded.result.writing.submittedAt && reloaded.result.writing.evaluationId) {
			return {
				evaluationId: reloaded.result.writing.evaluationId,
				status: outcome.status
			};
		}
		throw new PlacementWritingError('stale', 409);
	}
	return outcome;
}

/** `?/retry-evaluation`: pending o not_authorized con consentimiento (H-411). */
export async function retryPlacementEvaluation(
	actor: Actor,
	evaluationIdInput?: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	const { result } = await ensureBlock3(actor.userId, round);
	const evaluationId = evaluationIdInput?.trim() || result.writing.evaluationId;
	if (!evaluationId) throw new PlacementWritingError('invalid_state', 409);
	const { retryEvaluation } = await import('./evaluations');
	await retryEvaluation(actor, evaluationId);
}

/** Guardas para rutas: traduce el error a redirect/fail. */
export function guardRedirectTarget(
	error: unknown,
	round: PlacementRound = 'initial'
): string | null {
	if (!(error instanceof PlacementWritingError)) return null;
	const base = round === 'reassessment' ? '/app/reassessment' : '/app/placement';
	if (error.code === 'block1_incomplete') return `${base}/stage1`;
	if (error.code === 'stage2_incomplete') return `${base}/stage2`;
	if (error.code === 'listening_incomplete') return `${base}/listening`;
	return null;
}
