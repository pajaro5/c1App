/**
 * H-401 · app root de la evaluación inicial, bloque 2 (CU-02d/02e):
 * etapa 2 (UoE 1–4 + Reading 5; C-02 fácil/difícil, 14 ítems) y Listening
 * (LX1/LX3, 6 preguntas, audio C-02, máx. 2 reproducciones por extracto).
 *
 * - Sin migración: el avance vive en `assessment.placement_sessions` bloque 2
 *   (`result.stage2` y `result.listening`); bloque 1/estimaciones intactos;
 *   bloque 2 `in_progress → completed`; bloque 3 queda `not_started` (H-402).
 * - C-02 se lee de `content/placement/` (mismo criterio que H-106/H-107):
 *   `answer`/`answer_text`/`explanation` nunca salen al cliente.
 * - Audio: en `block` solo se entrega como data URL en `?/play` (el contador
 *   atómico máximo 2 se incrementa ANTES de servir el audio; 3.ª →
 *   409 `no_plays_left`); en `review` se entrega `audioUrl` para velocidad
 *   0.75/1/1.25 en cliente. La transcripción es `script` unido (solo review);
 *   H-313 añade `turns` (nombre completo de `voices[].name` o etiqueta actual),
 *   también solo en review: nunca durante la prueba.
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { pool } from './db/client';
import {
	computePlacementEstimates,
	ESTIMATE_CONVERSION_VERSION,
	ESTIMATE_MODEL_VERSION,
	type EstimateObservation,
	type EstimateSkill
} from './modules/assessment/domain/estimates';
import { normalizeStage1Answer } from './modules/assessment/domain/stage1';
import type { PlacementRound } from './modules/assessment/domain/placement';
import {
	transcriptTurnsOf,
	type ListeningTranscriptTurn,
	type ListeningVoice
} from './modules/assessment/domain/listening-transcript';
import { listeningSelectionAt } from '$lib/shared/listening-words';
import { getContent } from './content';
import type { CaptureView } from './ports/content';

export const STAGE2_MAX_PLAYS = 2;
export const STAGE2_PARTS = [1, 2, 3, 4, 5] as const;
export type Stage2Route = 'easy' | 'hard';
export type Stage2Part = (typeof STAGE2_PARTS)[number];

export interface Placement2ErrorCarrier {
	status: number;
	code: string;
}
export class Placement2Error extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string) {
		super(code);
		this.name = 'Placement2Error';
		this.status = status;
		this.code = code;
	}
}

interface Stage2ItemRaw {
	id: string;
	part: number;
	prompt: string;
	options?: string[];
	answer?: number;
	answer_text?: string[];
	passage?: string;
	explanation?: string;
}
interface Stage2Content {
	stage: 'easy' | 'hard';
	part4_instructions: string;
	items: Stage2ItemRaw[];
	passages: Array<{ id: string; title?: string; text: string }>;
}
interface ListeningItemRaw {
	id: string;
	prompt: string;
	options: string[];
	answer: number;
	explanation?: string;
}
interface ListeningExtractRaw {
	id: string;
	part: number;
	context: string;
	audio: string;
	/** #249: nombres inventados de hablante (`speaker` → `name`); solo review. */
	voices?: ListeningVoice[];
	script: Array<{ speaker: string; text: string }>;
	items: ListeningItemRaw[];
}
interface ListeningContent {
	plays: number;
	extracts: ListeningExtractRaw[];
}

/** H-405: la ronda `reassessment` (C-10) vive en `content/reassessment`. */
function contentDirOf(round: PlacementRound): string {
	return path.resolve(process.cwd(), 'content', round === 'reassessment' ? 'reassessment' : 'placement');
}

async function readYaml<T>(file: string, round: PlacementRound = 'initial'): Promise<T> {
	return parseYaml(await readFile(path.join(contentDirOf(round), file), 'utf8')) as T;
}

export async function loadStage2Content(
	route: Stage2Route,
	round: PlacementRound = 'initial'
): Promise<Stage2Content> {
	return readYaml<Stage2Content>(`stage2-${route}.yaml`, round);
}

export async function loadListeningContent(
	round: PlacementRound = 'initial'
): Promise<ListeningContent> {
	return readYaml<ListeningContent>('listening.yaml', round);
}

function transcriptOf(extract: ListeningExtractRaw): string {
	return extract.script.map((line) => `${line.speaker}: ${line.text}`).join('\n');
}

async function audioDataUrl(
	extract: ListeningExtractRaw,
	round: PlacementRound = 'initial'
): Promise<string> {
	const filePath = path.resolve(contentDirOf(round), extract.audio);
	const bytes = await readFile(filePath);
	return `data:audio/mpeg;base64,${bytes.toString('base64')}`;
}

type BlockRow = {
	id: string;
	status: string;
	result: Record<string, unknown> | null;
	content_release_id: string;
	stage2_route: string | null;
};

type Stage2State = {
	route: Stage2Route;
	currentPart: Stage2Part;
	answers: Record<string, string>;
	submittedAt?: string | null;
};
type ListeningState = {
	answers: Record<string, string>;
	plays: Record<string, number>;
	submittedExtracts: string[];
	submittedAt: string | null;
};

interface Block2Result {
	version: 1;
	scoringVersion: string;
	wordAnswers: Record<string, boolean>;
	phaveAnswers: Record<string, number>;
	stage2?: Stage2State;
	listening?: ListeningState;
}

function emptyBlock2Result(route: Stage2Route): Block2Result {
	return {
		version: 1,
		scoringVersion: 'placement-block2-v1',
		wordAnswers: {},
		phaveAnswers: {},
		stage2: { route, currentPart: 1, answers: {}, submittedAt: null },
		listening: { answers: {}, plays: {}, submittedExtracts: [], submittedAt: null }
	};
}

/** Orden determinista por aprendiz+ítem: estable entre recargas y para H-404. */
function shuffleOptions(learnerId: string, itemId: string, options: string[]): string[] {
	return options
		.map((option, index) => ({
			option,
			index,
			key: createHash('sha256').update(`${learnerId}\n${itemId}\n${index}`).digest('hex')
		}))
		.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index))
		.map((entry) => entry.option);
}

async function blockRow(
	learnerId: string,
	block: 1 | 2,
	round: PlacementRound = 'initial'
): Promise<BlockRow | null> {
	const rows = await pool.query<BlockRow>(
		`select id, status, result, content_release_id, stage2_route
		   from assessment.placement_sessions
		  where learner_id=$1 and round=$2 and block=$3 limit 1`,
		[learnerId, round, block]
	);
	return rows.rows[0] ?? null;
}

async function requireBlock1(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<{
	row: BlockRow;
	route: Stage2Route;
}> {
	const row = await blockRow(learnerId, 1, round);
	const stage1 = row?.result?.stage1 as { route?: string; completedAt?: string } | undefined;
	const route = stage1?.route === 'hard' ? 'hard' : stage1?.route === 'easy' ? 'easy' : null;
	if (!row || row.status !== 'completed' || !stage1?.completedAt || !route) {
		throw new Placement2Error(409, 'block1_incomplete');
	}
	return { row, route };
}

async function requireBlock2(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<{
	row: BlockRow;
	route: Stage2Route;
	result: Block2Result;
}> {
	const { row: block1, route } = await requireBlock1(learnerId, round);
	let row = await blockRow(learnerId, 2, round);
	if (!row) {
		const result = emptyBlock2Result(route);
		const inserted = await pool.query(
			`insert into assessment.placement_sessions
			 (id, learner_id, round, block, status, stage2_route, content_release_id, started_at, result)
			 values ($1,$2,$3,2,'in_progress',$4,$5,now(),$6::jsonb)
			 on conflict (learner_id, round, block) do nothing`,
			[
				randomUUID(),
				learnerId,
				round,
				route,
				block1.content_release_id,
				JSON.stringify(result)
			]
		);
		if ((inserted.rowCount ?? 0) === 0) row = await blockRow(learnerId, 2, round);
		else row = await blockRow(learnerId, 2, round);
	}
	if (!row) throw new Placement2Error(500, 'block2_unavailable');
	const raw = (row.result ?? {}) as Partial<Block2Result>;
	const result: Block2Result = {
		...emptyBlock2Result(route),
		...raw,
		stage2: { ...emptyBlock2Result(route).stage2!, ...(raw.stage2 ?? {}) },
		listening: { ...emptyBlock2Result(route).listening!, ...(raw.listening ?? {}) }
	};
	result.stage2!.route = route;
	return { row, route, result };
}

async function saveBlock2(
	learnerId: string,
	expected: Block2Result,
	next: Block2Result,
	status?: 'in_progress' | 'completed',
	round: PlacementRound = 'initial'
): Promise<boolean> {
	const updated = await pool.query(
		`update assessment.placement_sessions
		    set result=$3::jsonb
		        ${status ? ', status=$4' : ''}
		        ${status === 'completed' ? ', completed_at=now()' : ''}
		  where learner_id=$1 and round=$5 and block=2 and result=$2::jsonb`,
		status
			? [learnerId, JSON.stringify(expected), JSON.stringify(next), status, round]
			: [learnerId, JSON.stringify(expected), JSON.stringify(next), round]
	);
	return (updated.rowCount ?? 0) > 0;
}

async function mutateBlock2<T>(
	learnerId: string,
	mutator: (result: Block2Result, route: Stage2Route) => Promise<{ result: Block2Result; value: T; status?: 'in_progress' | 'completed' } | { error: Placement2Error }>,
	round: PlacementRound = 'initial'
): Promise<T> {
	for (let attempt = 0; attempt < 3; attempt += 1) {
		const { result, route } = await requireBlock2(learnerId, round);
		const outcome = await mutator(result, route);
		if ('error' in outcome) throw outcome.error;
		const ok = await saveBlock2(learnerId, result, outcome.result, outcome.status, round);
		if (ok) return outcome.value;
	}
	throw new Placement2Error(409, 'stale');
}

function publicStage2Item(content: Stage2Content, item: Stage2ItemRaw, learnerId: string) {
	const passage =
		item.passage != null
			? content.passages.find((candidate) => candidate.id === item.passage) ?? null
			: null;
	return {
		id: item.id,
		part: item.part,
		kind: item.options ? ('choice' as const) : ('open' as const),
		prompt: item.prompt,
		options: item.options ? shuffleOptions(learnerId, item.id, item.options) : null,
		passage: passage ? { title: passage.title ?? null, text: passage.text } : null,
		instructions: item.part === 4 ? content.part4_instructions : null
	};
}

export interface Placement2HubState {
	block2: 'not_started' | 'in_progress' | 'completed';
	state: 'not_started' | 'stage2' | 'listening' | 'review';
	stage2Done: boolean;
	listeningSubmitted: boolean;
	nextStep: 'stage2' | 'listening' | 'block3';
	href: string;
	completedBlocks: number;
}

/** Estado para el hub `/app` (solo si bloque 1 completo). */
export async function getPlacement2HubState(learnerId: string): Promise<Placement2HubState> {
	const { route } = await requireBlock1(learnerId);
	const row = await blockRow(learnerId, 2);
	if (!row) {
		return {
			block2: 'not_started',
			state: 'not_started',
			stage2Done: false,
			listeningSubmitted: false,
			nextStep: 'stage2',
			href: '/app/placement/stage2',
			completedBlocks: 1
		};
	}
	const result = (row.result ?? {}) as Partial<Block2Result>;
	const stage2Done = Boolean(result.stage2?.submittedAt);
	const listeningSubmitted = Boolean(result.listening?.submittedAt);
	const completed = row.status === 'completed' || listeningSubmitted;
	void route;
	return {
		block2: completed ? 'completed' : 'in_progress',
		state: completed ? 'review' : stage2Done ? 'listening' : 'stage2',
		stage2Done,
		listeningSubmitted,
		nextStep: completed ? 'block3' : stage2Done ? 'listening' : 'stage2',
		href: completed
			? '/app/placement/listening'
			: stage2Done
				? '/app/placement/listening'
				: '/app/placement/stage2',
		completedBlocks: completed ? 2 : 1
	};
}

export interface Stage2View {
	route: Stage2Route;
	parts: Array<{
		part: Stage2Part;
		items: ReturnType<typeof publicStage2Item>[];
		answered: number;
	}>;
	currentPart: Stage2Part;
	answers: Record<string, string>;
	progress: { answered: number; total: number };
	state: 'in_progress';
}

export type Stage2LoadOutcome =
	| { status: 'ok'; view: Stage2View }
	| { status: 'block1_incomplete' }
	| { status: 'stage2_completed' }
	| { status: 'listening_started' };

export async function getStage2View(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<Stage2LoadOutcome> {
	let route: Stage2Route;
	let result: Block2Result;
	try {
		({ route } = await requireBlock1(learnerId, round));
		({ result } = await requireBlock2(learnerId, round));
	} catch (caught) {
		if (caught instanceof Placement2Error && caught.code === 'block1_incomplete') {
			return { status: 'block1_incomplete' };
		}
		throw caught;
	}
	const stage2 = result.stage2!;
	if (stage2.submittedAt || result.listening?.submittedAt) return { status: 'stage2_completed' };
	const content = await loadStage2Content(route, round);
	const answers = stage2.answers ?? {};
	const parts = STAGE2_PARTS.map((part) => {
		const items = content.items.filter((item) => item.part === part);
		return {
			part,
			items: items.map((item) => publicStage2Item(content, item, learnerId)),
			answered: items.filter((item) => typeof answers[item.id] === 'string' && answers[item.id].length > 0).length
		};
	});
	const firstIncomplete = parts.find((part) => part.answered < part.items.length)?.part ?? 5;
	const currentPart = STAGE2_PARTS.includes(stage2.currentPart)
		? (stage2.currentPart)
		: firstIncomplete;
	const answered = content.items.filter(
		(item) => typeof answers[item.id] === 'string' && answers[item.id].length > 0
	).length;
	return {
		status: 'ok',
		view: {
			route,
			parts,
			currentPart,
			answers: { ...answers },
			progress: { answered, total: content.items.length },
			state: 'in_progress'
		}
	};
}

function parseAnswersJson(raw: string): Record<string, string> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Placement2Error(400, 'invalid_answers');
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Placement2Error(400, 'invalid_answers');
	}
	const out: Record<string, string> = {};
	for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
		if (typeof value !== 'string') throw new Placement2Error(400, 'invalid_answers');
		out[key] = value;
	}
	return out;
}

/** `?/save`: guarda una parte completa y avanza; la última → listening. */
export async function saveStage2Part(
	learnerId: string,
	input: { part: number; answers: string },
	round: PlacementRound = 'initial'
): Promise<{ completed: boolean; nextPart: Stage2Part }> {
	if (!STAGE2_PARTS.includes(input.part as Stage2Part)) {
		throw new Placement2Error(400, 'invalid_part');
	}
	const part = input.part as Stage2Part;
	const incoming = parseAnswersJson(input.answers);
	return mutateBlock2(learnerId, async (result, route) => {
		const content = await loadStage2Content(route, round);
		const stage2 = result.stage2!;
		if (stage2.submittedAt) throw new Placement2Error(409, 'stage2_completed');
		const partItems = content.items.filter((item) => item.part === part);
		if (partItems.length === 0) throw new Placement2Error(400, 'invalid_part');
		const nextAnswers: Record<string, string> = { ...stage2.answers };
		for (const [itemId, value] of Object.entries(incoming)) {
			const item = partItems.find((candidate) => candidate.id === itemId);
			if (!item) throw new Placement2Error(400, 'invalid_answers');
			if (item.options) {
				const index = Number(value);
				if (value !== '' && (!Number.isInteger(index) || index < 0 || index >= item.options.length)) {
					throw new Placement2Error(400, 'invalid_answers');
				}
			}
			// Respuesta vacía permitida (se guarda como vacía); sin índice original.
			nextAnswers[itemId] = item.options ? (value === '' ? '' : String(Number(value))) : value.trim();
		}
		for (const item of partItems) {
			if (!(item.id in nextAnswers)) nextAnswers[item.id] = '';
		}
		const isLast = part === 5;
		const next: Block2Result = {
			...result,
			stage2: {
				...stage2,
				answers: nextAnswers,
				currentPart: isLast ? 5 : ((part + 1) as Stage2Part),
				submittedAt: isLast ? new Date().toISOString() : null
			}
		};
		return { result: next, value: { completed: isLast, nextPart: next.stage2!.currentPart } };
	}, round);
}

/** `?/pause`: guarda lo respondido de la parte y vuelve al hub `/app`. */
export async function pauseStage2(
	learnerId: string,
	input: { part: number; answers: string },
	round: PlacementRound = 'initial'
): Promise<void> {
	if (!STAGE2_PARTS.includes(input.part as Stage2Part)) {
		throw new Placement2Error(400, 'invalid_part');
	}
	const part = input.part as Stage2Part;
	const incoming = parseAnswersJson(input.answers);
	await mutateBlock2(learnerId, async (result, route) => {
		const content = await loadStage2Content(route, round);
		const stage2 = result.stage2!;
		if (stage2.submittedAt) throw new Placement2Error(409, 'stage2_completed');
		const partItems = content.items.filter((item) => item.part === part);
		const nextAnswers: Record<string, string> = { ...stage2.answers };
		for (const [itemId, value] of Object.entries(incoming)) {
			const item = partItems.find((candidate) => candidate.id === itemId);
			if (!item) continue;
			if (value.trim() === '') {
				delete nextAnswers[itemId];
				continue;
			}
			if (item.options) {
				const index = Number(value);
				if (!Number.isInteger(index) || index < 0 || index >= item.options.length) continue;
			}
			nextAnswers[itemId] = value.trim();
		}
		return {
			result: { ...result, stage2: { ...stage2, answers: nextAnswers, currentPart: part } },
			value: undefined
		};
	}, round);
}

/**
 * H-401 · corrección + observaciones/estimates/CU-59 al entregar LX3
 * (idempotente; sin UI de score). σ: etapa 2 = 9, Listening = 12.
 *
 * H-405: en la ronda `reassessment` solo se registran las observaciones
 * (`source='reassessment'`); las estimaciones y el plan se recalculan al
 * terminar los tres bloques (ver `reassessment.ts`), no a mitad de la ronda.
 */
async function finalizeBlock2(learnerId: string, round: PlacementRound = 'initial'): Promise<void> {
	const { row, route, result } = await requireBlock2(learnerId, round);
	if (!result.listening?.submittedAt) return;
	const source = round === 'reassessment' ? 'reassessment' : 'placement';
	const existing = await pool.query(
		`select 1 from assessment.score_observations
		  where learner_id=$1 and ref_id=$2 and source=$3 limit 1`,
		[learnerId, row.id, source]
	);
	if (existing.rows[0]) return;
	const block1 = await requireBlock1(learnerId, round);
	const stage1 = block1.row.result?.stage1 as
		| {
				sections: {
					reading: { marksEarned: number; marksPossible: number };
					use_of_english: { marksEarned: number; marksPossible: number };
				};
				completedAt: string;
		  }
		| undefined;
	if (!stage1?.sections || !stage1.completedAt) return;
	const stage2Content = await loadStage2Content(route, round);
	const listeningContent = await loadListeningContent(round);
	const answers = result.stage2?.answers ?? {};
	const listeningAnswers = result.listening.answers ?? {};
	// Marcas C-03: P1 reading 1; P2 UoE 1; P3 UoE 1; P4 UoE 2; P5 reading 2.
	const sectionMarks = {
		reading: { earned: 0, possible: 0 },
		use_of_english: { earned: 0, possible: 0 }
	};
	for (const item of stage2Content.items) {
		const config =
			item.part === 1
				? ({ section: 'reading', marks: 1 } as const)
				: item.part === 5
					? ({ section: 'reading', marks: 2 } as const)
					: item.part === 4
						? ({ section: 'use_of_english', marks: 2 } as const)
						: ({ section: 'use_of_english', marks: 1 } as const);
		sectionMarks[config.section].possible += config.marks;
		const raw = answers[item.id];
		if (typeof raw !== 'string' || raw.trim() === '') continue;
		let correct: boolean;
		if (item.options && item.answer !== undefined) {
			const index = Number(raw);
			const shuffled = shuffleOptions(learnerId, item.id, item.options);
			correct =
				Number.isInteger(index) && index >= 0 && index < shuffled.length
					? shuffled[index] === item.options[item.answer]
					: false;
		} else {
			const accepted = item.answer_text ?? [];
			const normalized = normalizeStage1Answer(raw);
			correct =
				accepted.length > 0 &&
				accepted.some((candidate) => normalizeStage1Answer(candidate) === normalized);
		}
		if (correct) sectionMarks[config.section].earned += config.marks;
	}
	let listeningCorrect = 0;
	let listeningTotal = 0;
	for (const extract of listeningContent.extracts) {
		for (const item of extract.items) {
			listeningTotal += 1;
			const raw = listeningAnswers[item.id];
			if (typeof raw !== 'string' || raw.trim() === '') continue;
			const index = Number(raw);
			const shuffled = shuffleOptions(learnerId, item.id, item.options);
			if (
				Number.isInteger(index) &&
				index >= 0 &&
				index < shuffled.length &&
				shuffled[index] === item.options[item.answer]
			) {
				listeningCorrect += 1;
			}
		}
	}
	const occurredAt = new Date(result.listening.submittedAt);
	const routeBase = route === 'hard' ? 165 : 145;
	const stage2Score = (section: { earned: number; possible: number }): number =>
		Math.round((routeBase + 40 * (section.possible > 0 ? section.earned / section.possible : 0)) * 10) / 10;
	const listeningPoints: Array<[number, number]> = [
		[11, 142],
		[13, 160],
		[18, 180],
		[26, 200],
		[30, 210]
	];
	const rawEquiv = listeningTotal > 0 ? (listeningCorrect / listeningTotal) * 30 : 0;
	let listeningScale = 142;
	let listeningBelow = false;
	if (rawEquiv < listeningPoints[0][0]) {
		listeningBelow = true;
	} else {
		for (let index = 0; index < listeningPoints.length - 1; index += 1) {
			const [raw0, score0] = listeningPoints[index];
			const [raw1, score1] = listeningPoints[index + 1];
			if (rawEquiv >= raw0 && rawEquiv <= raw1) {
				listeningScale = score0 + ((score1 - score0) * (rawEquiv - raw0)) / (raw1 - raw0);
				break;
			}
		}
		if (rawEquiv >= 30) listeningScale = 210;
	}
	listeningScale = Math.round(listeningScale * 10) / 10;
	const extraObservations: Partial<Record<EstimateSkill, EstimateObservation[]>> = {
		reading: [{ scaleScore: stage2Score(sectionMarks.reading), sd: 9, occurredAt, source }],
		use_of_english: [
			{ scaleScore: stage2Score(sectionMarks.use_of_english), sd: 9, occurredAt, source }
		],
		listening: [{ scaleScore: listeningScale, sd: 12, occurredAt, source }]
	};
	const { getLearner } = await import('./learner');
	const profile = await getLearner().getProfileForLearner(learnerId);
	const self = profile.selfAssessment;
	if (!self) return;
	const priors = {
		reading: { score: self.priors.reading.score, sigma: self.priors.reading.sigma },
		use_of_english: { score: self.priors.use_of_english.score, sigma: self.priors.use_of_english.sigma },
		writing: { score: self.priors.writing.score, sigma: self.priors.writing.sigma },
		listening: { score: self.priors.listening.score, sigma: self.priors.listening.sigma },
		speaking: { score: self.priors.speaking.score, sigma: self.priors.speaking.sigma }
	};
	const estimates = computePlacementEstimates({
		priors,
		stage1Sections: stage1.sections,
		stage1CompletedAt: new Date(stage1.completedAt),
		extraObservations
	});
	const now = new Date();
	const observations = [
		{ skill: 'reading', raw: sectionMarks.reading.earned, rawMax: sectionMarks.reading.possible, scaleScore: stage2Score(sectionMarks.reading), belowScale: false, sd: 9 },
		{ skill: 'use_of_english', raw: sectionMarks.use_of_english.earned, rawMax: sectionMarks.use_of_english.possible, scaleScore: stage2Score(sectionMarks.use_of_english), belowScale: false, sd: 9 },
		{ skill: 'listening', raw: listeningCorrect, rawMax: listeningTotal, scaleScore: listeningScale, belowScale: listeningBelow, sd: 12 }
	];
	for (const observation of observations) {
		await pool.query(
			`insert into assessment.score_observations
			 (id, learner_id, skill, source, ref_id, raw, raw_max, scale_score, below_scale, sd,
			  conversion_version, superseded_by, occurred_at, recorded_at)
			 values ($1,$2,$3,$13,$4,$5,$6,$7,$8,$9,$10,null,$11,$12)`,
			[randomUUID(), learnerId, observation.skill, row.id, observation.raw, observation.rawMax, observation.scaleScore, observation.belowScale, observation.sd, ESTIMATE_CONVERSION_VERSION, occurredAt, now, source]
		);
	}
	// H-405: la reevaluación espera al cierre de los tres bloques para
	// recalcular estimaciones (no provisionales) y plan; aquí solo quedan las
	// observaciones (idempotentes por ref_id + source).
	if (round === 'reassessment') return;
	for (const skill of Object.keys(estimates) as EstimateSkill[]) {
		const estimate = estimates[skill];
		await pool.query(
			`insert into assessment.estimates
			 (id, learner_id, skill, mean, lo, hi, sd, provisional, source, model_version,
			  evidence_count, computed_at, conversion_version)
			 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
			[randomUUID(), learnerId, skill, estimate.mean, estimate.lo, estimate.hi, estimate.sd, estimate.provisional, estimate.source, estimate.modelVersion ?? ESTIMATE_MODEL_VERSION, estimate.evidenceCount, now, estimate.conversionVersion ?? ESTIMATE_CONVERSION_VERSION]
		);
	}
	try {
		const { getPlanning } = await import('./planning');
		await getPlanning().ensureProvisionalPlan(learnerId);
	} catch {
		/* el plan se reintenta al abrir /app o el resultado */
	}
}

export interface ListeningExtractView {
	id: string;
	part: number;
	context: string;
	playsUsed: number;
	playsLeft: number;
	submitted: boolean;
	items: Array<{ id: string; prompt: string; options: string[] }>;
	answers: Record<string, string>;
	/** Solo en review. */
	transcript: string | null;
	/**
	 * H-313 · turnos de la transcripción (solo review): nombre completo del
	 * hablante (`voices[].name`) o null → etiqueta actual. En bloque es null:
	 * los nombres nunca se exponen durante la prueba.
	 */
	turns: ListeningTranscriptTurn[] | null;
	/** Solo en review (data URL; en block el audio solo sale de `?/play`). */
	audioUrl: string | null;
}

export interface ListeningView {
	state: 'block' | 'review';
	extracts: ListeningExtractView[];
	currentExtract: string | null;
	progress: { current: number; total: number };
	continueHref: string | null;
	/** H-314 · palabras guardadas desde la transcripción (solo review; en bloque []). */
	savedWords: CaptureView[];
}

export type ListeningLoadOutcome =
	| { status: 'ok'; view: ListeningView }
	| { status: 'block1_incomplete' }
	| { status: 'stage2_incomplete' };

export async function getListeningView(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<ListeningLoadOutcome> {
	let result: Block2Result;
	try {
		await requireBlock1(learnerId, round);
		({ result } = await requireBlock2(learnerId, round));
	} catch (caught) {
		if (caught instanceof Placement2Error && caught.code === 'block1_incomplete') {
			return { status: 'block1_incomplete' };
		}
		throw caught;
	}
	const stage2 = result.stage2!;
	if (!stage2.submittedAt) return { status: 'stage2_incomplete' };
	const content = await loadListeningContent(round);
	const listening = result.listening!;
	const review = Boolean(listening.submittedAt);
	if (review) await finalizeBlock2(learnerId, round).catch(() => undefined);
	const current = review
		? null
		: content.extracts.find((extract) => !listening.submittedExtracts.includes(extract.id))?.id ?? null;
	const extracts: ListeningExtractView[] = [];
	for (const extract of content.extracts) {
		const submitted = listening.submittedExtracts.includes(extract.id);
		const used = listening.plays[extract.id] ?? 0;
		extracts.push({
			id: extract.id,
			part: extract.part,
			context: extract.context,
			playsUsed: used,
			playsLeft: Math.max(0, STAGE2_MAX_PLAYS - used),
			submitted,
			items: extract.items.map((item) => ({
				id: item.id,
				prompt: item.prompt,
				options: shuffleOptions(learnerId, item.id, item.options)
			})),
			answers: Object.fromEntries(
				extract.items
					.filter((item) => typeof listening.answers[item.id] === 'string')
					.map((item) => [item.id, listening.answers[item.id]])
			),
			transcript: review ? transcriptOf(extract) : null,
			turns: review ? transcriptTurnsOf(extract.script, extract.voices) : null,
			audioUrl: review ? await audioDataUrl(extract, round) : null
		});
	}
	const submittedCount = listening.submittedExtracts.length;
	// H-314: solo review; durante el bloque no se exponen palabras guardadas.
	const savedWords: CaptureView[] = review
		? await getContent().captures.listCaptures(learnerId, { origin: 'listening' })
		: [];
	return {
		status: 'ok',
		view: {
			state: review ? 'review' : 'block',
			extracts,
			currentExtract: current,
			progress: { current: review ? content.extracts.length : submittedCount + 1, total: content.extracts.length },
			continueHref: review
				? round === 'reassessment'
					? '/app/reassessment/writing'
					: '/app/placement/writing'
				: null,
			savedWords
		}
	};
}

/**
 * H-314 · exige Listening en review (bloque 2 entregado). Nunca durante la
 * prueba: guardar/triagear antes de entregar LX3 es `invalid_state` 409.
 */
async function requireListeningReview(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	try {
		await requireBlock1(learnerId, round);
		const { result } = await requireBlock2(learnerId, round);
		if (!result.listening?.submittedAt) throw new Placement2Error(409, 'invalid_state');
	} catch (caught) {
		if (caught instanceof Placement2Error && caught.code !== 'invalid_state') {
			throw new Placement2Error(409, 'invalid_state');
		}
		throw caught;
	}
}

export interface ListeningWordInput {
	extractId: string;
	turnIndex: number;
	start: number;
	end: number;
}

export interface ListeningWordTriageInput {
	captureId: string;
	triageFinal?: 'high_value' | 'low_frequency' | 'book_only';
	senseId?: string | null;
	chunkAccepted?: boolean;
}

/**
 * H-314 · user: guardar una palabra/chunk de la transcripción (solo review).
 * Reutiliza content: C-11 (glosa), `triage-v1` (sugerencia + propuesta de
 * chunk) y el gateway content→learner (H-303). La captura queda con
 * `origin='listening'`, `chapter_id=null`, la frase del turno (privada) y se
 * aplica el triage sugerido (el estudiante puede cambiarlo con `?/triage`);
 * high_value crea/reutiliza LearnerItem `captured` + contexto (camino H-304 al
 * primer encuentro). Sin diccionario externo; sin LLM para la glosa.
 */
export async function saveListeningWord(
	learnerId: string,
	input: ListeningWordInput,
	round: PlacementRound = 'initial'
): Promise<{ captureId: string; created: boolean }> {
	await requireListeningReview(learnerId, round);
	const extractId = typeof input?.extractId === 'string' ? input.extractId.trim() : '';
	const turnIndex = input?.turnIndex;
	if (!extractId || typeof turnIndex !== 'number' || !Number.isInteger(turnIndex) || turnIndex < 0) {
		throw new Placement2Error(400, 'invalid_selection');
	}
	const content = await loadListeningContent(round);
	const extract = content.extracts.find((entry) => entry.id === extractId);
	const line = extract?.script[turnIndex];
	if (!extract || !line) throw new Placement2Error(400, 'invalid_selection');
	const selection = listeningSelectionAt(line.text, input?.start, input?.end);
	if (!selection) throw new Placement2Error(400, 'invalid_selection');
	const sentence = line.text;
	const gateway = getContent().captures;
	const existing = (await gateway.listCaptures(learnerId, { origin: 'listening' })).find(
		(entry) => entry.selection === selection && entry.sentence === sentence
	);
	// Idempotente por (selección, frase): volver a guardar la misma palabra no
	// duplica la captura.
	if (existing) return { captureId: existing.id, created: false };
	const created = await gateway.createCapture(learnerId, {
		origin: 'listening',
		chapterId: null,
		selection,
		sentence,
		channel: 'manual'
	});
	if (!created.ok) throw new Placement2Error(502, 'capture_failed');
	const capture = created.capture;
	let current = capture;
	if (capture.triageSuggested) {
		// Mismo triage del lector: se aplica la sugerencia para que la palabra
		// guardada siga el camino a primer encuentro; high_value con varias
		// acepciones queda pendiente de elegir sentido (como en el Reader).
		const now = new Date();
		await gateway.applyCaptureUpdated(learnerId, {
			captureId: capture.id,
			fields: {
				triageFinal: capture.triageSuggested,
				...(capture.triageSuggested === 'high_value' ? { senseId: null } : {})
			},
			updatedAt: now,
			deviceId: 'listening-review',
			receivedAt: now,
			clockSkew: false
		});
		current = (await gateway.getCapture(learnerId, capture.id)) ?? capture;
	}
	return { captureId: current.id, created: true };
}

/**
 * H-314 · user: confirmar/cambiar triage, elegir acepción o aceptar/rechazar
 * la propuesta de chunk de una captura listening (solo review, solo dueño).
 * Reutiliza `applyCaptureUpdated` de H-303 (LWW + gateway learner); una
 * captura de otro learner o de lectura es `invalid_capture` 404.
 */
export async function updateListeningWord(
	learnerId: string,
	input: ListeningWordTriageInput,
	round: PlacementRound = 'initial'
): Promise<void> {
	await requireListeningReview(learnerId, round);
	const captureId = typeof input?.captureId === 'string' ? input.captureId.trim() : '';
	if (!captureId) throw new Placement2Error(400, 'invalid_capture');
	const gateway = getContent().captures;
	const capture = await gateway.getCapture(learnerId, captureId);
	if (!capture || capture.origin !== 'listening') throw new Placement2Error(404, 'invalid_capture');
	const triageFinal = input.triageFinal;
	if (
		triageFinal !== undefined &&
		triageFinal !== 'high_value' &&
		triageFinal !== 'low_frequency' &&
		triageFinal !== 'book_only'
	) {
		throw new Placement2Error(400, 'invalid_triage');
	}
	const fields: {
		triageFinal?: 'high_value' | 'low_frequency' | 'book_only';
		senseId?: string | null;
		chunkAccepted?: boolean;
	} = {};
	if (triageFinal !== undefined) fields.triageFinal = triageFinal;
	if (input.senseId !== undefined) {
		if (input.senseId !== null && typeof input.senseId !== 'string') {
			throw new Placement2Error(400, 'invalid_triage');
		}
		fields.senseId = input.senseId;
	}
	if (input.chunkAccepted !== undefined) {
		if (typeof input.chunkAccepted !== 'boolean') throw new Placement2Error(400, 'invalid_triage');
		fields.chunkAccepted = input.chunkAccepted;
	}
	if (Object.keys(fields).length === 0) throw new Placement2Error(400, 'invalid_triage');
	const now = new Date();
	const outcome = await gateway.applyCaptureUpdated(learnerId, {
		captureId,
		fields,
		updatedAt: now,
		deviceId: 'listening-review',
		receivedAt: now,
		clockSkew: false
	});
	if (outcome.status === 'rejected') {
		if (outcome.reason === 'capture_not_found') throw new Placement2Error(404, 'invalid_capture');
		if (outcome.reason === 'invalid_payload') throw new Placement2Error(400, 'invalid_triage');
		throw new Placement2Error(409, 'triage_failed');
	}
}

/** `?/play`: incremento ATÓMICO del contador (máx 2) antes de servir el audio. */
export async function playListening(
	learnerId: string,
	extractId: string,
	round: PlacementRound = 'initial'
): Promise<{ audioUrl: string; playsUsed: number; playsLeft: number }> {
	const { result } = await requireBlock2(learnerId, round);
	if (result.listening?.submittedAt) throw new Placement2Error(409, 'invalid_state');
	const content = await loadListeningContent(round);
	const extract = content.extracts.find((candidate) => candidate.id === extractId);
	if (!extract) throw new Placement2Error(400, 'invalid_extract');
	const rows = await pool.query<{ result: Block2Result }>(
		`update assessment.placement_sessions
		    set result = jsonb_set(
		          result,
		          '{listening,plays}',
		          coalesce(result->'listening'->'plays', '{}'::jsonb)
		            || jsonb_build_object($3::text, coalesce((result->'listening'->'plays'->>$3::text)::int, 0) + 1)
		        )
		  where learner_id=$1 and round=$4 and block=2
		    and result->'listening'->>'submittedAt' is null
		    and coalesce((result->'listening'->'plays'->>$3::text)::int, 0) < $2
		  returning result`,
		[learnerId, STAGE2_MAX_PLAYS, extractId, round]
	);
	if (rows.rows[0]) {
		const used = rows.rows[0].result.listening?.plays?.[extractId] ?? STAGE2_MAX_PLAYS;
		return {
			audioUrl: await audioDataUrl(extract, round),
			playsUsed: used,
			playsLeft: Math.max(0, STAGE2_MAX_PLAYS - used)
		};
	}
	const latest = await requireBlock2(learnerId, round);
	if (latest.result.listening?.submittedAt) throw new Placement2Error(409, 'invalid_state');
	const used = latest.result.listening?.plays?.[extractId] ?? 0;
	if (used >= STAGE2_MAX_PLAYS) {
		const error = new Placement2Error(409, 'no_plays_left');
		Object.assign(error, { playsUsed: used, playsLeft: 0 });
		throw error;
	}
	throw new Placement2Error(409, 'stale');
}

/** `?/answer` (autosave): solo en block y para el extracto actual o no enviado. */
export async function saveListeningAnswer(
	learnerId: string,
	input: { extractId: string; itemId: string; answer: string },
	round: PlacementRound = 'initial'
): Promise<{ saved: true; answer: string }> {
	const content = await loadListeningContent(round);
	const extract = content.extracts.find((candidate) => candidate.id === input.extractId);
	if (!extract) throw new Placement2Error(400, 'invalid_extract');
	const item = extract.items.find((candidate) => candidate.id === input.itemId);
	if (!item) throw new Placement2Error(400, 'invalid_item');
	const index = Number(input.answer);
	if (!Number.isInteger(index) || index < 0 || index >= item.options.length) {
		throw new Placement2Error(400, 'invalid_answer');
	}
	await mutateBlock2(learnerId, async (result) => {
		const listening = result.listening!;
		if (listening.submittedAt) throw new Placement2Error(409, 'invalid_state');
		if (listening.submittedExtracts.includes(extract.id)) {
			throw new Placement2Error(409, 'invalid_state');
		}
		return {
			result: {
				...result,
				listening: {
					...listening,
					answers: { ...listening.answers, [item.id]: String(index) }
				}
			},
			value: undefined
		};
	}, round);
	return { saved: true, answer: String(index) };
}

/** `?/submit` por extracto; al segundo → review y bloque 2 completed. */
export async function submitListeningExtract(
	learnerId: string,
	extractId: string,
	round: PlacementRound = 'initial'
): Promise<{ review: boolean }> {
	const content = await loadListeningContent(round);
	const extract = content.extracts.find((candidate) => candidate.id === extractId);
	if (!extract) throw new Placement2Error(400, 'invalid_extract');
	const outcome = await mutateBlock2(learnerId, async (result) => {
		const listening = result.listening!;
		if (listening.submittedAt) throw new Placement2Error(409, 'invalid_state');
		if (listening.submittedExtracts.includes(extract.id)) return { result, value: { review: false } };
		const missing = extract.items.some(
			(item) => typeof listening.answers[item.id] !== 'string' || listening.answers[item.id] === ''
		);
		if (missing) throw new Placement2Error(400, 'missing_answers');
		const submittedExtracts = [...listening.submittedExtracts, extract.id];
		const allSubmitted = content.extracts.every((candidate) =>
			submittedExtracts.includes(candidate.id)
		);
		const review = allSubmitted;
		const next: Block2Result = {
			...result,
			listening: {
				...listening,
				submittedExtracts,
				submittedAt: review ? new Date().toISOString() : null
			}
		};
		return { result: next, value: { review }, ...(review ? { status: 'completed' as const } : {}) };
	}, round);
	if (outcome.review) await finalizeBlock2(learnerId, round).catch(() => undefined);
	return outcome;
}

/** `?/continue`: tras review → bloque 3 (`/app/placement/writing`, H-402). */
export async function continueToBlock3(
	learnerId: string,
	round: PlacementRound = 'initial'
): Promise<void> {
	const { result } = await requireBlock2(learnerId, round);
	if (!result.listening?.submittedAt) throw new Placement2Error(409, 'review_required');
	// Bloque 2 ya quedó completed al entregar el segundo extracto; idempotente.
	await finalizeBlock2(learnerId, round).catch(() => undefined);
}

/** Estado mínimo para `/app` (nextStep/completedBlocks) si bloque 1 está completo. */
export async function getPlacement2HubStateOrNull(learnerId: string): Promise<Placement2HubState | null> {
	try {
		return await getPlacement2HubState(learnerId);
	} catch {
		return null;
	}
}
