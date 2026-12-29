/**
 * H-703 · Mapa de conocimiento (`MyMap`): dominio `mastery-v1` por subdestreza
 * de C-03, con su evidencia (CU-57, CU-57a; `practica-examen.md` §4,
 * `puntuacion.md` §6).
 *
 * Decisión de datos (docs/trazabilidad.md · H-703):
 * - Se calcula **bajo demanda** en este app root, sin migración, sin worker y
 *   sin `analytics.mastery_current`/`mastery_snapshots` (límite anotado). La
 *   fórmula `p = (1 + Σ w·score)/(2 + Σ w)`, `w = 0.5^(días/45)` se evalúa con
 *   los últimos 20 intentos por subdestreza; la tendencia compara `p` de hoy
 *   con `p` de hace 14 días (mismo cálculo con la evidencia hasta esa fecha).
 * - Fuentes: `learner.attempts` (puntuación 0–1; `verdict` de comprensión:
 *   `partial` = 0,5; `result.score`/`earned`/`marks` con su máximo si existe;
 *   en RUE4 sin máximo, 2 → 1 y 1 con `correct:false` → 0,5), y las bandas de
 *   criterio de las
 *   evaluaciones H-411/H-403 vigentes por intento (`banda/5` → `W1.*`/`W2.*`
 *   o `S.GR`/`S.LR`/`S.DM`/`S.PRON`). Los intentos sin puntuación (primer
 *   encuentro, ronda rápida, pending/ungraded) no son evidencia.
 * - Para intentos de comprensión (H-501) se muestra la pregunta y la
 *   respuesta del alumno; **nunca** el pasaje (ADR-010). No se leen textos de
 *   producciones ni respuestas de writing/speaking.
 * - Sin N+1: 2 consultas (intentos con su pregunta de comprensión, y
 *   evaluaciones con bandas); la C-03 se carga una vez de
 *   `content/subskills/subskills.yaml` (mismo criterio que H-401 leyendo
 *   `content/placement/`).
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { pool } from './db/client';

export const MASTERY_MODEL = 'mastery-v1' as const;
export const MASTERY_EVIDENCE_LIMIT = 20;
export const MASTERY_HALF_LIFE_DAYS = 45;
export const MASTERY_TREND_DAYS = 14;
const DAY_MS = 86_400_000;
const SKILL_ORDER = ['reading', 'use_of_english', 'writing', 'listening', 'speaking'] as const;
type MapSkill = (typeof SKILL_ORDER)[number];

export type MasteryLevel = 'insufficient' | 'emerging' | 'developing' | 'secure';
export type MasteryTrend = 'up' | 'down' | 'stable';

export interface KnowledgeMapEvidence {
	id: string;
	occurredAt: string;
	dateLabel: string;
	/** `activity_type` del intento (`writing`/`speaking` para bandas, `comprehension`, …). */
	activity: string;
	/** 0–1 (bandas: banda/5) para la fórmula; `scoreLabel` es lo que se muestra. */
	score: number;
	scoreLabel: string;
	source: 'attempt' | 'band';
	/** H-501: pregunta (stem) y respuesta del alumno; nunca el pasaje. */
	question: string | null;
	answer: string | null;
	/** H-702: ítem del banco si existe; null si el intento no viene de un ítem. */
	examItemId: string | null;
}

export interface KnowledgeMapCell {
	code: string;
	name: string;
	description: string;
	level: MasteryLevel;
	trend: MasteryTrend;
	evidenceCount: number;
	/** p de mastery-v1 con los últimos 20 intentos (redondeado a 3 decimales). */
	p: number;
	/** Últimos 20 intentos (más recientes primero). */
	evidence: KnowledgeMapEvidence[];
}

export interface KnowledgeMapRow {
	key: string;
	paper: string;
	part: number | null;
	/** Tipo de tarea de C-03 (p. ej. `Word formation`). */
	taskType: string;
	cells: KnowledgeMapCell[];
}

export interface KnowledgeMapSection {
	skill: MapSkill;
	rows: KnowledgeMapRow[];
}

export interface KnowledgeMapView {
	model: typeof MASTERY_MODEL;
	generatedAt: string;
	basedOn: typeof MASTERY_EVIDENCE_LIMIT;
	halfLifeDays: typeof MASTERY_HALF_LIFE_DAYS;
	trendDays: typeof MASTERY_TREND_DAYS;
	/** Suma de evidencias usadas (≤20 por celda); 0 = mapa vacío honesto. */
	totalEvidence: number;
	sections: KnowledgeMapSection[];
}

interface SubskillDefinition {
	code: string;
	name: string;
	description: string;
	paper: string;
	part: number | null;
	scoreSection: MapSkill;
	taskType: string;
}

interface AttemptDbRow {
	id: string;
	activity_type: string;
	exam_part: string | null;
	subskill_codes: string[] | null;
	result: unknown;
	occurred_at: Date;
	exam_item_id: string | null;
	comp_answer: string | null;
	comp_stem: string | null;
	comp_options: unknown;
}

interface EvaluationBandRow {
	attempt_id: string;
	kind: string;
	bands: unknown;
}

interface RawEvidence {
	code: string;
	id: string;
	occurredAt: Date;
	activity: string;
	score: number;
	scoreLabel: string;
	source: 'attempt' | 'band';
	question: string | null;
	answer: string | null;
	examItemId: string | null;
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
	day: 'numeric',
	month: 'short',
	year: 'numeric',
	timeZone: 'UTC'
});

function cleanText(value: unknown): string {
	return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

function formatAttemptScore(score: number): string {
	if (Number.isInteger(score)) return String(score);
	return String(Math.round(score * 100) / 100);
}

function round3(value: number): number {
	return Math.round(value * 1000) / 1000;
}

async function loadSubskills(): Promise<SubskillDefinition[]> {
	const file = path.resolve(process.cwd(), 'content', 'subskills', 'subskills.yaml');
	const raw = parseYaml(await readFile(file, 'utf8')) as { subskills?: unknown };
	const list = Array.isArray(raw?.subskills) ? raw.subskills : [];
	const out: SubskillDefinition[] = [];
	for (const entry of list) {
		if (!entry || typeof entry !== 'object') continue;
		const row = entry as Record<string, unknown>;
		const code = cleanText(row.code);
		const name = cleanText(row.name);
		const taskType = cleanText(row.task_type);
		const paper = cleanText(row.paper);
		const scoreSection = cleanText(row.score_section) as MapSkill;
		if (
			!code ||
			!name ||
			!taskType ||
			!paper ||
			!(SKILL_ORDER as readonly string[]).includes(scoreSection)
		) {
			continue;
		}
		const part =
			typeof row.part === 'number' && Number.isInteger(row.part) && row.part > 0
				? row.part
				: null;
		out.push({
			code,
			name,
			description: cleanText(row.description),
			paper,
			part,
			scoreSection,
			taskType
		});
	}
	return out;
}

/**
 * Puntuación 0–1 de un intento a partir de su `result` (sin bandas):
 * - `verdict` de comprensión: correct=1, partial=0.5, incorrect=0, ungraded=null.
 * - `partial` explícito → 0.5 antes que `score`.
 * - `score`/`earned`/`marks` numérico: se normaliza con `maxScore`/`max`/
 *   `possible`/`outOf`; en RUE4 sin máximo, 2 → 1 y 1 con `correct:false` →
 *   0,5 (0–1 se toman normalizados).
 * - `correct` booleano → 1/0.
 * - Sin puntuación (pending, first_encounter, quick_round, etc.) → null.
 */
function attemptScore(result: unknown, examPart: string | null): number | null {
	if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
	const row = result as Record<string, unknown>;
	if (typeof row.verdict === 'string') {
		switch (row.verdict) {
			case 'correct':
				return 1;
			case 'partial':
				return 0.5;
			case 'incorrect':
				return 0;
			default:
				return null;
		}
	}
	if (row.partial === true) return 0.5;
	const rawScore =
		typeof row.score === 'number'
			? row.score
			: typeof row.earned === 'number'
				? row.earned
				: typeof row.marks === 'number'
					? row.marks
					: null;
	if (rawScore !== null && Number.isFinite(rawScore)) {
		const rawMax =
			row.maxScore ??
			row.max_score ??
			row.max ??
			row.possible ??
			row.outOf ??
			row.maxMarks ??
			row.totalMarks;
		const max = typeof rawMax === 'number' && Number.isFinite(rawMax) ? rawMax : null;
		if (max !== null && max > 0) return clamp01(rawScore / max);
		if (examPart === 'RUE4') {
			// H-702 (Part 4) puede guardar el bruto 0–2 sin máximo: 2 → 1,
			// 1 con `correct:false` → 0,5; los valores 0–1 se toman como
			// normalizados (p. ej. `score: 0.5` del parcial).
			if (rawScore > 1 && rawScore <= 2) return clamp01(rawScore / 2);
			if (rawScore === 1 && row.correct === false) return 0.5;
			if (rawScore >= 0 && rawScore <= 1) return clamp01(rawScore);
			return null;
		}
		if (rawScore >= 0 && rawScore <= 1) return clamp01(rawScore);
		return null;
	}
	if (typeof row.correct === 'boolean') return row.correct ? 1 : 0;
	return null;
}

const WRITING_BAND_SUFFIX: Record<string, string> = {
	content: 'CONTENT',
	communicative_achievement: 'CA',
	organisation: 'ORG',
	language: 'LANG'
};

const SPEAKING_BAND_CODE: Record<string, string> = {
	grammatical_resource: 'S.GR',
	lexical_resource: 'S.LR',
	discourse_management: 'S.DM',
	pronunciation: 'S.PRON',
	interactive_communication: 'S.IC'
};

function bandValue(value: unknown): number | null {
	if (typeof value !== 'number' || !Number.isFinite(value)) return null;
	if (value < 0 || value > 5) return null;
	return value;
}

/** Convierte las bandas de una evaluación en evidencia por subdestreza (banda/5). */
function bandEvidence(
	attempt: AttemptDbRow,
	evaluation: EvaluationBandRow
): RawEvidence[] {
	if (!evaluation.bands || typeof evaluation.bands !== 'object' || Array.isArray(evaluation.bands)) {
		return [];
	}
	const bands = evaluation.bands as Record<string, unknown>;
	const out: RawEvidence[] = [];
	if (evaluation.kind === 'writing') {
		const prefix = (attempt.exam_part ?? '').startsWith('W2') ? 'W2' : 'W1';
		for (const [criterion, suffix] of Object.entries(WRITING_BAND_SUFFIX)) {
			const band = bandValue(bands[criterion]);
			if (band === null) continue;
			const code = `${prefix}.${suffix}`;
			out.push({
				code,
				id: `${attempt.id}:band:${code}`,
				occurredAt: attempt.occurred_at,
				activity: 'writing',
				score: band / 5,
				scoreLabel: `${band}/5`,
				source: 'band',
				question: null,
				answer: null,
				examItemId: null
			});
		}
	} else if (evaluation.kind === 'speaking') {
		for (const [criterion, code] of Object.entries(SPEAKING_BAND_CODE)) {
			const band = bandValue(bands[criterion]);
			if (band === null) continue;
			out.push({
				code,
				id: `${attempt.id}:band:${code}`,
				occurredAt: attempt.occurred_at,
				activity: 'speaking',
				score: band / 5,
				scoreLabel: `${band}/5`,
				source: 'band',
				question: null,
				answer: null,
				examItemId: null
			});
		}
	}
	return out;
}

/** H-501: stem + respuesta del alumno; nunca el pasaje ni las citas de evidencia. */
function comprehensionQuestionAnswer(attempt: AttemptDbRow): {
	question: string | null;
	answer: string | null;
} {
	if (attempt.activity_type !== 'comprehension') return { question: null, answer: null };
	const stem = cleanText(attempt.comp_stem);
	let answer = cleanText(attempt.comp_answer);
	const options = Array.isArray(attempt.comp_options)
		? attempt.comp_options.filter((entry): entry is string => typeof entry === 'string')
		: [];
	if (/^[A-D]$/.test(answer) && options.length > 0) {
		const index = answer.charCodeAt(0) - 65;
		const option = options[index];
		if (option) answer = `${answer}. ${cleanText(option)}`;
	}
	return { question: stem || null, answer: answer || null };
}

function weightedMastery(evidence: RawEvidence[], reference: Date): number {
	let totalWeight = 0;
	let weightedScore = 0;
	for (const item of evidence) {
		const days = Math.max(0, (reference.getTime() - item.occurredAt.getTime()) / DAY_MS);
		const weight = 0.5 ** (days / MASTERY_HALF_LIFE_DAYS);
		totalWeight += weight;
		weightedScore += weight * item.score;
	}
	return (1 + weightedScore) / (2 + totalWeight);
}

/**
 * H-703 · mapa completo del aprendiz (solo su learnerId; sin PII ni pasajes).
 * Calculado bajo demanda; nunca escribe en BD.
 */
export async function getKnowledgeMap(
	learnerId: string,
	options: { now?: Date } = {}
): Promise<KnowledgeMapView> {
	const now = options.now ?? new Date();
	const subskills = await loadSubskills();
	const knownCodes = new Set(subskills.map((entry) => entry.code));

	const [attemptsResult, evaluationsResult] = await Promise.all([
		pool.query<AttemptDbRow>(
			`select a.id, a.activity_type, a.exam_part, a.subskill_codes, a.result, a.occurred_at,
			        a.exam_item_id,
			        coalesce(a.response ->> 'answer', ca.answer #>> '{}') as comp_answer,
			        (cs.questions -> ca.question_index) ->> 'stem' as comp_stem,
			        (cs.questions -> ca.question_index) -> 'options' as comp_options
			   from learner.attempts a
			   left join learner.comprehension_answers ca on ca.attempt_id = a.id
			   left join learner.comprehension_sets cs on cs.id = ca.set_id
			  where a.learner_id = $1
			  order by a.occurred_at desc, a.id desc`,
			[learnerId]
		),
		pool.query<EvaluationBandRow>(
			`select distinct on (e.attempt_id) e.attempt_id, e.kind, e.bands
			   from assessment.evaluations e
			  where e.learner_id = $1
			    and e.kind in ('writing', 'speaking')
			    and e.bands is not null
			    and e.status in ('completed', 'partial')
			  order by e.attempt_id, e.created_at desc, e.id desc`,
			[learnerId]
		)
	]);
	const evaluations = new Map(evaluationsResult.rows.map((row) => [row.attempt_id, row]));
	const evidenceByCode = new Map<string, RawEvidence[]>();
	const addEvidence = (item: RawEvidence): void => {
		if (!knownCodes.has(item.code)) return;
		const list = evidenceByCode.get(item.code);
		if (list) list.push(item);
		else evidenceByCode.set(item.code, [item]);
	};

	for (const attempt of attemptsResult.rows) {
		const evaluation = evaluations.get(attempt.id);
		if (evaluation) {
			const rows = bandEvidence(attempt, evaluation);
			if (rows.length > 0) {
				for (const row of rows) addEvidence(row);
				continue;
			}
		}
		const score = attemptScore(attempt.result, attempt.exam_part);
		if (score === null) continue;
		const codes = Array.isArray(attempt.subskill_codes) ? attempt.subskill_codes : [];
		if (codes.length === 0) continue;
		const qa = comprehensionQuestionAnswer(attempt);
		for (const code of codes) {
			addEvidence({
				code,
				id: attempt.id,
				occurredAt: attempt.occurred_at,
				activity: attempt.activity_type,
				score,
				scoreLabel: formatAttemptScore(score),
				source: 'attempt',
				question: qa.question,
				answer: qa.answer,
				examItemId: attempt.exam_item_id
			});
		}
	}

	const toViewEvidence = (item: RawEvidence): KnowledgeMapEvidence => ({
		id: item.id,
		occurredAt: item.occurredAt.toISOString(),
		dateLabel: DATE_FORMAT.format(item.occurredAt),
		activity: item.activity,
		score: item.score,
		scoreLabel: item.scoreLabel,
		source: item.source,
		question: item.question,
		answer: item.answer,
		examItemId: item.examItemId
	});

	const cellFor = (subskill: SubskillDefinition): KnowledgeMapCell => {
		const all = (evidenceByCode.get(subskill.code) ?? []).slice().sort((a, b) => {
			const diff = b.occurredAt.getTime() - a.occurredAt.getTime();
			return diff !== 0 ? diff : a.id.localeCompare(b.id);
		});
		const today = all.slice(0, MASTERY_EVIDENCE_LIMIT);
		const pastReference = new Date(now.getTime() - MASTERY_TREND_DAYS * DAY_MS);
		const past = all
			.filter((item) => item.occurredAt.getTime() <= pastReference.getTime())
			.slice(0, MASTERY_EVIDENCE_LIMIT);
		const pNow = weightedMastery(today, now);
		const pPast = weightedMastery(past, pastReference);
		const delta = pNow - pPast;
		const trend: MasteryTrend = delta >= 0.1 - 1e-9 ? 'up' : delta <= -0.1 + 1e-9 ? 'down' : 'stable';
		const level: MasteryLevel =
			today.length < 5 ? 'insufficient' : pNow < 0.5 ? 'emerging' : pNow < 0.8 ? 'developing' : 'secure';
		return {
			code: subskill.code,
			name: subskill.name,
			description: subskill.description,
			level,
			trend,
			evidenceCount: today.length,
			p: round3(pNow),
			evidence: today.map(toViewEvidence)
		};
	};

	const sectionMap = new Map<MapSkill, Map<string, KnowledgeMapRow>>();
	for (const skill of SKILL_ORDER) sectionMap.set(skill, new Map());
	for (const subskill of subskills) {
		const rows = sectionMap.get(subskill.scoreSection);
		if (!rows) continue;
		const rowKey = `${subskill.paper}|${subskill.part ?? 'criteria'}`;
		let row = rows.get(rowKey);
		if (!row) {
			row = {
				key: rowKey,
				paper: subskill.paper,
				part: subskill.part,
				taskType: subskill.taskType,
				cells: []
			};
			rows.set(rowKey, row);
		}
		row.cells.push(cellFor(subskill));
	}
	const sections: KnowledgeMapSection[] = [];
	let totalEvidence = 0;
	for (const skill of SKILL_ORDER) {
		const rows = [...(sectionMap.get(skill)?.values() ?? [])];
		if (rows.length === 0) continue;
		rows.sort((a, b) => {
			if (a.part === null && b.part === null) return a.key.localeCompare(b.key);
			if (a.part === null) return 1;
			if (b.part === null) return -1;
			return a.part - b.part;
		});
		for (const row of rows) {
			for (const cell of row.cells) totalEvidence += cell.evidenceCount;
		}
		sections.push({ skill, rows });
	}
	return {
		model: MASTERY_MODEL,
		generatedAt: now.toISOString(),
		basedOn: MASTERY_EVIDENCE_LIMIT,
		halfLifeDays: MASTERY_HALF_LIFE_DAYS,
		trendDays: MASTERY_TREND_DAYS,
		totalEvidence,
		sections
	};
}
