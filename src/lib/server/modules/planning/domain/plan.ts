/**
 * `plan-v1` (plan.md §4–§8; H-108, CU-59). Función pura y determinista:
 * las mismas entradas dan el mismo plan. No usa fechas "ahora" ni azar.
 *
 * - Reparto entre 5 destrezas: brecha = max(0, g − e) + 0,25 × (hi − lo)/2;
 *   w = 10 % + 50 % × brecha / Σ brecha (o 20 % si Σ = 0). Piso 10 %, techo 60 %.
 * - Writing recibe la tarea semanal (35 min); si su peso es mayor que la tarea,
 *   recibe además slots de bloque (con n ≥ 5). El resto de slots se reparte por
 *   Hamilton entre las demás; G7 garantiza presencia (ventana de 2 semanas si
 *   n < 4, con mensaje de alternancia).
 * - Foco y parte del examen por `ScoreBand` (C-09); género de escritura RN-18;
 *   guardas G1/G3/G4/G5/G7 y `guards_applied`; explicaciones sin "pass"/"fail".
 * - Slots sin actividad en R1 (Reading, Listening, Speaking) son tareas guiadas
 *   `self_reported`; Writing es la tarea semanal `weekly_writing`; UoE es
 *   `in_app`. Las tareas guiadas llevan título, instrucciones y pregunta de
 *   reflexión (contenido C-19 si existe; si no, respaldo).
 */
import {
	GENRE_DESCRIPTIONS,
	GENRE_LABELS,
	GENRE_PARTS,
	R1_IN_APP_SKILLS,
	R1_SELF_REPORTED_SKILLS,
	SKILLS,
	SKILL_LABELS,
	WEEKDAY_LABELS,
	WRITING_GENRES,
	type Skill,
	type WritingGenre
} from './plan-types';
import { pickGuidedTask, type GuidedTaskTemplate } from './guided-tasks';

export const ALGORITHM_VERSION = 'plan-v1' as const;
export const DEFAULT_GOAL = 193;
export const DEFAULT_UNCERTAINTY_FACTOR = 0.25;
export const DEFAULT_WEEKLY_WRITING_MINUTES = 35;
export const MIN_SKILL_PERCENT = 10;
export const MAX_SKILL_PERCENT = 60;
export const MAX_NEW_ITEMS_SYSTEM = 15;
export const NEW_ITEMS_PER_DAY_HIGH_T = 10;
export const NEW_ITEMS_PER_DAY_LOW_T = 6;
export const HIGH_T_THRESHOLD_MINUTES = 15;

export interface SkillEstimate {
	mean: number;
	lo: number;
	hi: number;
	provisional?: boolean;
	source?: string;
}

export interface PlanProfileInput {
	sessionTargetMinutes: number;
	sessionsPerWeek: number;
	sessionDays: readonly number[];
}

export const PLAN_ADJUSTMENT_KINDS = [
	'weight',
	'focus',
	'pace',
	'exam_date',
	'task',
	'pin',
	'core',
	'pause'
] as const;
export type PlanAdjustmentKind = (typeof PLAN_ADJUSTMENT_KINDS)[number];

export interface PlanAdjustmentInput {
	kind: string;
	skill: Skill | null;
	params: Record<string, unknown>;
	/** H-701: id/reason del `plan_adjustment` (para la tarea que ocupa el slot). */
	id?: string;
	reason?: string;
}

/** H-701 · tarea del tutor que ocupa un slot (consola-tutor.md §4, CU-51c). */
export interface PlanTaskAssignment {
	title: string;
	instructions: string;
	examPart: number;
	subskills: string[];
	minutes: number;
	dueDate: string;
	genre: WritingGenre | null;
	reflectionPrompt: string;
}

export interface PlanTaskDraft {
	title: string | null;
	instructions: string | null;
	examPart: number | null;
	subskills: string[];
	minutes: number | null;
	dueDate: string | null;
	genre: string | null;
	reflectionPrompt: string | null;
	slotKey: string | null;
	taskId: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function textOrNull(value: unknown): string | null {
	return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * H-701 · lee la tarea de `params` aceptando la forma normalizada
 * (`params.task`) y la plana (`params.examPart/subskills/minutes/dueDate`), más
 * `examTarget: {part, subskills}`. Sin campos inventados: devuelve null en lo
 * que falte y la validación aplica G3/consola §4.
 */
export function readPlanTaskParams(params: Record<string, unknown>): PlanTaskDraft {
	const nested = asRecord(params.task);
	const target = asRecord(nested.examTarget ?? params.examTarget);
	const pick = (key: string): unknown =>
		nested[key] !== undefined ? nested[key] : params[key];
	const rawPart = pick('examPart') ?? target.part ?? target.examPart;
	const examPart =
		typeof rawPart === 'number' && Number.isInteger(rawPart) && rawPart > 0 ? rawPart : null;
	const rawSubskills = pick('subskills') ?? pick('subskillCodes') ?? target.subskills;
	const subskills = Array.isArray(rawSubskills)
		? [
				...new Set(
					rawSubskills
						.filter((value): value is string => typeof value === 'string')
						.map((value) => value.trim())
						.filter(Boolean)
				)
			]
		: [];
	const rawMinutes = pick('minutes') ?? pick('estimatedMinutes');
	const minutes =
		typeof rawMinutes === 'number' && Number.isFinite(rawMinutes) && rawMinutes > 0
			? Math.round(rawMinutes)
			: null;
	return {
		title: textOrNull(pick('title')),
		instructions: textOrNull(pick('instructions') ?? pick('description')),
		examPart,
		subskills,
		minutes,
		dueDate: textOrNull(pick('dueDate')),
		genre: textOrNull(pick('genre')),
		reflectionPrompt: textOrNull(pick('reflectionPrompt') ?? pick('reflectionQuestion')),
		slotKey: textOrNull(params.slotKey ?? nested.slotKey),
		taskId: textOrNull(pick('taskId') ?? pick('taskRef'))
	};
}

/** Tarea utilizable por el plan (G3: parte + subdestreza; minutos y entrega). */
export function planTaskFromDraft(
	draft: PlanTaskDraft,
	skill: Skill
): PlanTaskAssignment | null {
	if (draft.examPart === null || draft.subskills.length === 0 || draft.minutes === null || !draft.dueDate) {
		return null;
	}
	return {
		title: draft.title ?? `Tutor task: ${SKILL_LABELS[skill]}`,
		instructions:
			draft.instructions ??
			`Complete this ${SKILL_LABELS[skill]} task chosen for you by your tutor. Follow the task brief and write a one-line reflection when you finish.`,
		examPart: draft.examPart,
		subskills: [...draft.subskills],
		minutes: draft.minutes,
		dueDate: draft.dueDate,
		genre:
			draft.genre && (WRITING_GENRES as readonly string[]).includes(draft.genre)
				? (draft.genre as WritingGenre)
				: null,
		reflectionPrompt: draft.reflectionPrompt ?? 'What did you learn from this task?'
	};
}

export interface PlanHistoryEntry {
	weekStart: string;
	genre: string;
}

export interface ScoreBandInput {
	skill: Skill;
	min: number;
	max: number;
	focus: string;
	parts: readonly number[];
}

export interface BuildPlanInput {
	learnerId: string;
	weekStart: string;
	estimates: Record<Skill, SkillEstimate>;
	profile: PlanProfileInput;
	phaveBand: number;
	scoreBands: readonly ScoreBandInput[];
	guidedTasks?: Partial<Record<string, readonly GuidedTaskTemplate[]>>;
	adjustments?: readonly PlanAdjustmentInput[];
	history?: readonly PlanHistoryEntry[];
	goal?: number;
	uncertaintyFactor?: number;
	weeklyWritingMinutes?: number;
	maxNewItems?: number;
}

export type SlotKind = 'in_app' | 'self_reported' | 'weekly_writing';

export interface PlanSlotGuidedTask {
	id: string | null;
	title: string;
	instructions: string;
	reflectionPrompt: string;
}

/** H-701 · tarea del tutor que ocupa este slot (consola-tutor.md §4). */
export interface PlanSlotTask {
	id: string;
	title: string;
	instructions: string;
	examPart: number;
	subskills: string[];
	minutes: number;
	dueDate: string;
	reason: string;
}

export interface PlanSlot {
	slotKey: string;
	weekStart: string;
	day: number | null;
	date: string | null;
	weekday: string | null;
	skill: Skill;
	examPart: number | null;
	examLabel: string | null;
	focus: string;
	kind: SlotKind;
	minutes: number;
	guidedTask: PlanSlotGuidedTask | null;
	/** Solo en el slot que ocupa una tarea del tutor (H-701). */
	task?: PlanSlotTask | null;
}

export interface GuardApplication {
	guard: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G7' | 'G8';
	applied: boolean;
	detail: string;
}

export interface PlanInputsSnapshot {
	algorithmVersion: typeof ALGORITHM_VERSION;
	goal: number;
	estimates: Record<Skill, { mean: number; lo: number; hi: number; provisional: boolean; source: string | null }>;
	profile: {
		sessionTargetMinutes: number;
		sessionsPerWeek: number;
		sessionDays: number[];
		blockMinutes: number;
		weeklyWritingMinutes: number;
		assignableMinutes: number;
	};
	adjustments: Array<{ kind: string; skill: Skill | null; params: Record<string, unknown> }>;
	history: Array<{ weekStart: string; genre: string }>;
	uncertaintyFactor: number;
	phaveBand: number;
	newItemsPerDay: number;
	writingGenre: WritingGenre;
	writingGenreRule: 'essay_rule' | 'rotation_rule';
	selfReportedSkills: Skill[];
	inAppSkills: Skill[];
}

export interface PlanWeek {
	weekStart: string;
	version: number;
	status: 'provisional';
	algorithmVersion: typeof ALGORITHM_VERSION;
	inputs: PlanInputsSnapshot;
	allocation: Record<Skill, number>;
	slots: PlanSlot[];
	writingGenre: WritingGenre;
	guardsApplied: GuardApplication[];
	explanations: string[];
	phaveBand: number;
	newItemsPerDay: number;
	newItemsLimit: number;
	assignableMinutes: number;
	writingTaskMinutes: number;
}

export interface PlanWindow {
	weeks: [PlanWeek, PlanWeek];
}

export class PlanValidationError extends Error {
	readonly code: 'below_min' | 'above_max' | 'other_below_min';
	readonly skill: Skill | null;
	readonly suggested: number | null;

	constructor(
		message: string,
		code: 'below_min' | 'above_max' | 'other_below_min',
		skill: Skill | null,
		suggested: number | null
	) {
		super(message);
		this.name = 'PlanValidationError';
		this.code = code;
		this.skill = skill;
		this.suggested = suggested;
	}
}

// ---------------------------------------------------------------------------
// Fechas (solo fechas ISO 'YYYY-MM-DD'; sin zonas: weekStart ya es local)
// ---------------------------------------------------------------------------

export function isoDateAddDays(isoDate: string, days: number): string {
	const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
	const date = new Date(Date.UTC(y, m - 1, d + days));
	const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
	const dd = String(date.getUTCDate()).padStart(2, '0');
	return `${String(date.getUTCFullYear()).padStart(4, '0')}-${mm}-${dd}`;
}

/** Día ISO de la semana: 1 = lunes … 7 = domingo. */
export function isoWeekday(isoDate: string): number {
	const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
	const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return dow === 0 ? 7 : dow;
}

/** Lunes de la semana local que contiene `isoDate`. */
export function weekStartOf(isoDate: string): string {
	return isoDateAddDays(isoDate, -(isoWeekday(isoDate) - 1));
}

export function daysBetween(fromIso: string, toIso: string): number {
	const parse = (value: string) => {
		const [y, m, d] = value.split('-').map(Number) as [number, number, number];
		return Date.UTC(y, m - 1, d);
	};
	return Math.round((parse(toIso) - parse(fromIso)) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Pesos (capa 1) y ajustes de peso (capa 2, G1)
// ---------------------------------------------------------------------------

function zeroSkills(): Record<Skill, number> {
	return { reading: 0, use_of_english: 0, writing: 0, listening: 0, speaking: 0 };
}

/** Brecha por destreza (§4.2): max(0, g − e) + factor × (hi − lo)/2. */
export function skillGaps(
	estimates: Record<Skill, SkillEstimate>,
	goal: number = DEFAULT_GOAL,
	uncertaintyFactor: number = DEFAULT_UNCERTAINTY_FACTOR
): { gaps: Record<Skill, number>; sum: number } {
	const gaps = zeroSkills();
	let sum = 0;
	for (const skill of SKILLS) {
		const estimate = estimates[skill];
		const gap =
			Math.max(0, goal - estimate.mean) + uncertaintyFactor * (estimate.hi - estimate.lo) / 2;
		gaps[skill] = gap;
		sum += gap;
	}
	return { gaps, sum };
}

/** Pesos automáticos (capa 1) sin redondear; suman 100. */
export function automaticWeights(
	estimates: Record<Skill, SkillEstimate>,
	goal: number = DEFAULT_GOAL,
	uncertaintyFactor: number = DEFAULT_UNCERTAINTY_FACTOR
): Record<Skill, number> {
	const { gaps, sum } = skillGaps(estimates, goal, uncertaintyFactor);
	const weights = zeroSkills();
	if (sum <= 0) {
		for (const skill of SKILLS) weights[skill] = 20;
		return weights;
	}
	for (const skill of SKILLS) {
		weights[skill] = MIN_SKILL_PERCENT + (50 * gaps[skill]) / sum;
	}
	return weights;
}

/** Reparte (100 − fijados) entre las destrezas no fijadas en proporción a sus pesos automáticos. */
function rescaleWithFixed(
	automatic: Record<Skill, number>,
	fixed: Partial<Record<Skill, number>>
): Record<Skill, number> {
	const result = zeroSkills();
	const freeSkills = SKILLS.filter((skill) => fixed[skill] === undefined);
	const fixedSum = SKILLS.reduce((sum, skill) => sum + (fixed[skill] ?? 0), 0);
	const freeAutomaticSum = freeSkills.reduce((sum, skill) => sum + automatic[skill], 0);
	for (const skill of SKILLS) {
		if (fixed[skill] !== undefined) {
			result[skill] = fixed[skill];
		} else {
			result[skill] = freeAutomaticSum > 0 ? ((100 - fixedSum) * automatic[skill]) / freeAutomaticSum : 0;
		}
	}
	return result;
}

export type WeightValidation =
	| { ok: true; weights: Record<Skill, number> }
	| {
			ok: false;
			code: 'below_min' | 'above_max' | 'other_below_min';
			skill: Skill;
			message: string;
			suggested: number;
	  };

/**
 * Valida un ajuste de peso del tutor (G1; plan.md §5 y §8 Ejemplo 3).
 * - Peso < 10 % → se rechaza con "<Skill> can't go below 10 %." y se propone 10.
 * - Peso > 60 % → se rechaza y se propone 60.
 * - Si al reescalar las demás alguna baja de 10 %, se rechaza y se propone el
 *   mayor peso permitido para la destreza fijada.
 */
export function validateWeightAdjustment(
	automatic: Record<Skill, number>,
	skill: Skill,
	percent: number
): WeightValidation {
	const label = SKILL_LABELS[skill];
	if (!Number.isFinite(percent) || percent < MIN_SKILL_PERCENT) {
		return {
			ok: false,
			code: 'below_min',
			skill,
			message: `${label} can't go below ${MIN_SKILL_PERCENT} %.`,
			suggested: MIN_SKILL_PERCENT
		};
	}
	if (percent > MAX_SKILL_PERCENT) {
		return {
			ok: false,
			code: 'above_max',
			skill,
			message: `${label} can't go above ${MAX_SKILL_PERCENT} %.`,
			suggested: MAX_SKILL_PERCENT
		};
	}
	const weights = rescaleWithFixed(automatic, { [skill]: percent });
	const offending = SKILLS.filter((other) => other !== skill && weights[other] < MIN_SKILL_PERCENT - 1e-9);
	if (offending.length > 0) {
		// Mayor peso permitido para la destreza fijada sin que otra baje de 10 %.
		let maxAllowed = MAX_SKILL_PERCENT;
		for (const other of SKILLS) {
			if (other === skill || automatic[other] <= 0) continue;
			const bound =
				100 - (MIN_SKILL_PERCENT * (100 - automatic[skill])) / automatic[other];
			maxAllowed = Math.min(maxAllowed, bound);
		}
		const suggested = Math.max(
			MIN_SKILL_PERCENT,
			Math.min(MAX_SKILL_PERCENT, Math.floor(maxAllowed * 10) / 10)
		);
		const worst = offending.sort((a, b) => weights[a] - weights[b])[0];
		return {
			ok: false,
			code: 'other_below_min',
			skill: worst,
			message: `${SKILL_LABELS[worst]} can't go below ${MIN_SKILL_PERCENT} %.`,
			suggested
		};
	}
	return { ok: true, weights };
}

export interface PlanAdjustmentValidationInput {
	kind: 'weight';
	skill: Skill;
	/** Peso objetivo absoluto (10–60). Si falta, se usa `weightPercent` automático + `deltaPoints`. */
	weightPercent?: number | null;
	deltaPoints?: number;
}

export interface PlanAdjustmentValidation {
	ok: boolean;
	/** Peso objetivo solicitado (redondeado a 0,1). */
	targetWeightPercent: number;
	automaticWeight: number;
	/** Incremento real solicitado (`target - automatic`). */
	deltaPoints: number;
	suggestedWeightPercent: number | null;
	suggestedDeltaPoints: number;
	suggestedOk: boolean;
	message: string | null;
	weights: Record<Skill, number> | null;
}

function roundWeight(value: number): number {
	return Math.round(value * 10) / 10;
}

/**
 * H-611 · validación de un ajuste de peso del tutor IA con las guardas del plan
 * (plan.md §5–6; G1 y el reescalado que mantiene ≥ 10 % a las demás).
 *
 * - `weightPercent` es el peso final de la destreza; si no se da, se propone
 *   `automatic + deltaPoints` (por defecto +10, la propuesta de consola §5).
 * - Si el peso pedido no cabe, devuelve el máximo permitido (`suggested*`).
 * - Solo cubre `weight`: focus/pace/task/pin/core/pause no tienen todavía
 *   semántica de aplicación en el plan (H-701); no se inventan aquí.
 */
export function validatePlanAdjustment(
	estimates: Record<Skill, SkillEstimate>,
	input: PlanAdjustmentValidationInput,
	goal: number = DEFAULT_GOAL
): PlanAdjustmentValidation {
	const automatic = automaticWeights(estimates, goal);
	const automaticWeight = roundWeight(automatic[input.skill]);
	const delta = input.deltaPoints ?? 10;
	const requested =
		typeof input.weightPercent === 'number' && Number.isFinite(input.weightPercent)
			? roundWeight(input.weightPercent)
			: roundWeight(automaticWeight + delta);
	const primary = validateWeightAdjustment(automatic, input.skill, requested);
	if (primary.ok) {
		return {
			ok: true,
			targetWeightPercent: requested,
			automaticWeight,
			deltaPoints: roundWeight(requested - automaticWeight),
			suggestedWeightPercent: null,
			suggestedDeltaPoints: 0,
			suggestedOk: false,
			message: null,
			weights: primary.weights
		};
	}
	const suggested = roundWeight(primary.suggested);
	const secondary = validateWeightAdjustment(automatic, input.skill, suggested);
	const suggestedDelta = secondary.ok ? roundWeight(suggested - automaticWeight) : 0;
	return {
		ok: false,
		targetWeightPercent: requested,
		automaticWeight,
		deltaPoints: roundWeight(requested - automaticWeight),
		suggestedWeightPercent: suggested,
		suggestedDeltaPoints: suggestedDelta,
		// G1: el valor permitido más cercano también vale cuando el tutor pedía
		// bajar (p. ej. Speaking 12 % → 5 % queda en 10 %). H-611 solo propone
		// subidas, así que su flujo no cambia.
		suggestedOk: secondary.ok,
		message: primary.message,
		weights: null
	};
}

function weightAdjustmentPercent(adjustment: PlanAdjustmentInput): number | null {
	const raw = adjustment.params.weightPercent ?? adjustment.params.weight ?? adjustment.params.percent;
	return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/** Aplica los ajustes de peso vigentes (capa 2) sobre los pesos automáticos. */
export function applyWeightAdjustments(
	automatic: Record<Skill, number>,
	adjustments: readonly PlanAdjustmentInput[]
): { weights: Record<Skill, number>; adjusted: Skill[] } {
	const weightAdjustments = adjustments.filter(
		(adjustment) => adjustment.kind === 'weight' && adjustment.skill && weightAdjustmentPercent(adjustment) !== null
	);
	if (weightAdjustments.length === 0) return { weights: { ...automatic }, adjusted: [] };

	const fixed: Partial<Record<Skill, number>> = {};
	for (const adjustment of weightAdjustments) {
		const skill = adjustment.skill as Skill;
		const percent = weightAdjustmentPercent(adjustment) as number;
		if (!Number.isFinite(percent) || percent < MIN_SKILL_PERCENT) {
			throw new PlanValidationError(
				`${SKILL_LABELS[skill]} can't go below ${MIN_SKILL_PERCENT} %.`,
				'below_min',
				skill,
				MIN_SKILL_PERCENT
			);
		}
		if (percent > MAX_SKILL_PERCENT) {
			throw new PlanValidationError(
				`${SKILL_LABELS[skill]} can't go above ${MAX_SKILL_PERCENT} %.`,
				'above_max',
				skill,
				MAX_SKILL_PERCENT
			);
		}
		fixed[skill] = percent;
	}
	const weights = rescaleWithFixed(automatic, fixed);
	const low = SKILLS.filter((skill) => weights[skill] < MIN_SKILL_PERCENT - 1e-9);
	if (low.length > 0) {
		throw new PlanValidationError(
			`${SKILL_LABELS[low[0]]} can't go below ${MIN_SKILL_PERCENT} %.`,
			'other_below_min',
			low[0],
			null
		);
	}
	return { weights, adjusted: Object.keys(fixed) as Skill[] };
}

/**
 * H-701 · capa 2 `pause`: la destreza (o todas si `skill` es null) queda a 0
 * durante la pausa; las demás se reescalan en proporción a su peso. G8 limita
 * la pausa a 2 semanas y esta es la única excepción a G1 (piso 10 %) y G7
 * (presencia), documentada en plan.md §6.
 */
export function applyPauseAdjustments(
	weights: Record<Skill, number>,
	adjustments: readonly PlanAdjustmentInput[]
): { weights: Record<Skill, number>; paused: Skill[] } {
	const pausedSet = new Set<Skill>();
	for (const adjustment of adjustments) {
		if (adjustment.kind !== 'pause') continue;
		if (adjustment.skill === null) {
			for (const skill of SKILLS) pausedSet.add(skill);
		} else if ((SKILLS as readonly string[]).includes(adjustment.skill)) {
			pausedSet.add(adjustment.skill);
		}
	}
	if (pausedSet.size === 0) return { weights: { ...weights }, paused: [] };
	const paused = SKILLS.filter((skill) => pausedSet.has(skill));
	const kept = SKILLS.filter((skill) => !pausedSet.has(skill));
	const keptSum = kept.reduce((sum, skill) => sum + Math.max(0, weights[skill]), 0);
	const out = zeroSkills();
	if (keptSum > 0) {
		for (const skill of kept) out[skill] = (Math.max(0, weights[skill]) * 100) / keptSum;
	}
	return { weights: out, paused };
}

// ---------------------------------------------------------------------------
// Reparto a slots (Hamilton) y presencia (G7)
// ---------------------------------------------------------------------------

function hamilton(entries: Array<{ skill: Skill; weight: number }>, seats: number): Record<Skill, number> {
	const counts = zeroSkills();
	const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.weight), 0);
	if (seats <= 0 || total <= 0) return counts;
	const quotas = entries.map((entry) => {
		const exact = (Math.max(0, entry.weight) / total) * seats;
		const base = Math.floor(exact + 1e-9);
		return { skill: entry.skill, exact, remainder: exact - base };
	});
	let used = 0;
	for (const quota of quotas) {
		counts[quota.skill] = Math.floor(quota.exact + 1e-9);
		used += counts[quota.skill];
	}
	let remaining = seats - used;
	const order = [...quotas].sort(
		(a, b) =>
			b.remainder - a.remainder ||
			b.exact - a.exact ||
			SKILLS.indexOf(a.skill) - SKILLS.indexOf(b.skill)
	);
	let index = 0;
	while (remaining > 0 && order.length > 0) {
		const target = order[index % order.length] as { skill: Skill };
		counts[target.skill] += 1;
		remaining -= 1;
		index += 1;
	}
	return counts;
}

function ensurePresence(counts: Record<Skill, number>, skills: readonly Skill[], weights: Record<Skill, number>): void {
	for (const skill of skills) {
		if (counts[skill] > 0) continue;
		// Los donantes pueden ser cualquier destreza con más de 1 slot (incluida
		// Writing cuando recibe slots de bloque por encima de su tarea semanal).
		const donors = SKILLS
			.filter((other) => other !== skill && counts[other] > 1)
			.sort(
				(a, b) =>
					counts[b] - counts[a] ||
					weights[b] - weights[a] ||
					SKILLS.indexOf(a) - SKILLS.indexOf(b)
			);
		const donor = donors[0];
		if (donor) {
			counts[donor] -= 1;
			counts[skill] += 1;
		}
	}
}

export interface SlotCounts {
	week1: Record<Skill, number>;
	week2: Record<Skill, number>;
	writingHasBlockSlots: boolean;
	alternationMessage: string | null;
}

function formatList(labels: readonly string[]): string {
	if (labels.length === 0) return '';
	if (labels.length === 1) return labels[0];
	return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * Cuenta de slots de bloque por destreza para las dos semanas (plan.md §4.3).
 * - Writing recibe la tarea semanal (35/A); solo recibe slots de bloque si su
 *   peso supera esa tarea y hay al menos 5 sesiones (G7 manda con n < 5).
 * - Las 4 destrezas restantes se reparten los n slots por Hamilton con sus
 *   pesos; G7 asegura ≥ 1 por semana (n ≥ 4) o en ventana de 2 semanas (n < 4).
 */
export function computeSlotCounts(input: {
	weights: Record<Skill, number>;
	sessionsPerWeek: number;
	assignableMinutes: number;
	weeklyWritingMinutes: number;
	/** H-701: destrezas en pausa (G8); no reciben slots ni tarea semanal. */
	pausedSkills?: readonly Skill[];
}): SlotCounts {
	const n = Math.max(2, Math.min(7, Math.round(input.sessionsPerWeek)));
	const paused = new Set(input.pausedSkills ?? []);
	const writingPaused = paused.has('writing');
	const otherSkills = SKILLS.filter((skill) => skill !== 'writing' && !paused.has(skill));
	const writingSharePct = (input.weeklyWritingMinutes / input.assignableMinutes) * 100;
	const writingHasBlockSlots = !writingPaused && input.weights.writing > writingSharePct && n >= 5;
	const week1 = zeroSkills();
	const week2 = zeroSkills();
	if (otherSkills.length === 0 && writingPaused) {
		return { week1, week2, writingHasBlockSlots: false, alternationMessage: null };
	}

	if (writingHasBlockSlots) {
		const counts = hamilton(
			SKILLS.map((skill) => ({ skill, weight: input.weights[skill] })),
			n
		);
		if (counts.writing === 0) counts.writing = 1;
		ensurePresence(counts, otherSkills, input.weights);
		return { week1: { ...counts }, week2: { ...counts }, writingHasBlockSlots, alternationMessage: null };
	}

	if (n >= 4) {
		const counts = hamilton(
			otherSkills.map((skill) => ({ skill, weight: input.weights[skill] })),
			n
		);
		ensurePresence(counts, otherSkills, input.weights);
		return { week1: { ...counts }, week2: { ...counts }, writingHasBlockSlots, alternationMessage: null };
	}

	// n < 4: G7 se cumple en una ventana de 2 semanas.
	const first = hamilton(
		otherSkills.map((skill) => ({ skill, weight: input.weights[skill] })),
		n
	);
	week1.reading = first.reading;
	week1.use_of_english = first.use_of_english;
	week1.listening = first.listening;
	week1.speaking = first.speaking;
	const missing = otherSkills.filter((skill) => week1[skill] === 0);
	for (const skill of missing) week2[skill] += 1;
	const remaining = n - missing.length;
	if (remaining > 0) {
		const others = otherSkills.filter((skill) => !missing.includes(skill));
		const extras = hamilton(
			others.map((skill) => ({ skill, weight: input.weights[skill] })),
			remaining
		);
		for (const skill of others) week2[skill] += extras[skill];
	}
	const labels = missing.map((skill) => SKILL_LABELS[skill]);
	const alternationMessage =
		labels.length > 0
			? `With ${n} sessions a week, ${formatList(labels)} ${labels.length === 1 ? 'comes' : 'come'} every other week.`
			: null;
	return { week1, week2, writingHasBlockSlots, alternationMessage };
}

/** Asigna los slots de una semana a los días de sesión, intercalando (no repite destreza en días seguidos si se puede). */
function assignDaysToSkills(
	counts: Record<Skill, number>,
	sessionDays: readonly number[],
	weights: Record<Skill, number>
): Array<{ day: number; skill: Skill }> {
	const remaining = { ...counts };
	const sequence: Skill[] = [];
	let previous: Skill | null = null;
	for (let index = 0; index < sessionDays.length; index += 1) {
		const available = SKILLS.filter((skill) => remaining[skill] > 0);
		if (available.length === 0) break;
		const notPrevious = available.filter((skill) => skill !== previous);
		const candidates = notPrevious.length > 0 ? notPrevious : available;
		candidates.sort(
			(a, b) =>
				remaining[b] - remaining[a] ||
				weights[b] - weights[a] ||
				SKILLS.indexOf(a) - SKILLS.indexOf(b)
		);
		const chosen = candidates[0];
		remaining[chosen] -= 1;
		sequence.push(chosen);
		previous = chosen;
	}
	return sessionDays.slice(0, sequence.length).map((day, index) => ({ day, skill: sequence[index] }));
}

// ---------------------------------------------------------------------------
// Género de escritura (RN-18) y bandas de foco
// ---------------------------------------------------------------------------

export interface GenreSelection {
	genre: WritingGenre;
	rule: 'essay_rule' | 'rotation_rule';
}

/**
 * RN-18 / plan.md §4.5:
 * 1. Si no hubo ensayo en las 2 semanas anteriores → ensayo.
 * 2. Si lo hubo → género no escrito en las últimas 5 semanas (sin estimaciones
 *    por género en R1 se rota por el orden del catálogo).
 */
export function selectWritingGenre(
	history: readonly PlanHistoryEntry[],
	weekStart: string
): GenreSelection {
	const offsetOf = (entry: PlanHistoryEntry) => daysBetween(entry.weekStart, weekStart);
	const lastTwo = history.filter((entry) => {
		const offset = offsetOf(entry);
		return offset >= 1 && offset <= 14;
	});
	if (!lastTwo.some((entry) => entry.genre === 'essay')) {
		return { genre: 'essay', rule: 'essay_rule' };
	}
	const lastFive = new Set(
		history
			.filter((entry) => {
				const offset = offsetOf(entry);
				return offset >= 1 && offset <= 35;
			})
			.map((entry) => entry.genre)
	);
	const rotationOrder = WRITING_GENRES.filter((genre) => genre !== 'essay');
	const chosen = rotationOrder.find((genre) => !lastFive.has(genre)) ?? (rotationOrder[0]);
	return { genre: chosen, rule: 'rotation_rule' };
}

function bandFor(skill: Skill, mean: number, scoreBands: readonly ScoreBandInput[]): ScoreBandInput | null {
	const bands = scoreBands
		.filter((band) => band.skill === skill)
		.slice()
		.sort((a, b) => a.min - b.min);
	if (bands.length === 0) return null;
	const exact = bands.find((band) => mean >= band.min && mean <= band.max);
	if (exact) return exact;
	if (mean < (bands[0]).min) return bands[0];
	return bands[bands.length - 1];
}

function round1(value: number): number {
	return Math.round(value * 10) / 10;
}

/** Puntos para textos: 1 decimal como máximo y sin ".0" (evita 12.800000000000011). */
function formatPoints(value: number): string {
	return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '');
}

/** Porcentaje para textos: hasta 1 decimal, sin ".0". */
function formatPercent(value: number): string {
	return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '');
}

/** Redondea a 1 decimal ajustando la mayor para que la suma sea exactamente 100,0. */
function allocationPercentages(weights: Record<Skill, number>): Record<Skill, number> {
	const result = zeroSkills();
	for (const skill of SKILLS) result[skill] = round1(weights[skill]);
	const sum = SKILLS.reduce((acc, skill) => acc + result[skill], 0);
	// H-701: una pausa global deja todas las destrezas a 0; no se reparte el 100 %.
	if (sum <= 0) return result;
	const diff = round1(100 - sum);
	if (diff !== 0) {
		const largest = [...SKILLS].sort((a, b) => weights[b] - weights[a] || SKILLS.indexOf(a) - SKILLS.indexOf(b))[0];
		result[largest] = round1(result[largest] + diff);
	}
	return result;
}

function normalizeSessionDays(sessionDays: readonly number[], n: number): number[] {
	const days = [...new Set(sessionDays.filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))].sort(
		(a, b) => a - b
	);
	for (let day = 1; day <= 7 && days.length < n; day += 1) {
		if (!days.includes(day)) days.push(day);
	}
	return days.sort((a, b) => a - b).slice(0, n);
}

function resolveAssignable(input: {
	sessionTargetMinutes: number;
	sessionsPerWeek: number;
	weeklyWritingMinutes: number;
}): { blockMinutes: number; assignableMinutes: number; n: number } {
	const n = Math.max(2, Math.min(7, Math.round(input.sessionsPerWeek)));
	const target = Math.max(5, Math.min(60, Math.round(input.sessionTargetMinutes)));
	// Para reproducir plan.md §8: bloque_min = 0,45 × T redondeado a minutos (8 con T=18);
	// A = n × bloque_min + 35 (83 con 6 sesiones; 59 con 3).
	const blockMinutes = Math.max(1, Math.round(0.45 * target));
	const assignableMinutes = n * blockMinutes + input.weeklyWritingMinutes;
	return { blockMinutes, assignableMinutes, n };
}

function buildWeek(input: {
	base: BuildPlanInput;
	weekStart: string;
	weights: Record<Skill, number>;
	allocation: Record<Skill, number>;
	counts: Record<Skill, number>;
	n: number;
	sessionDays: number[];
	blockMinutes: number;
	assignableMinutes: number;
	weeklyWritingMinutes: number;
	newItemsPerDay: number;
	goal: number;
	uncertaintyFactor: number;
	genre: GenreSelection;
	alternationMessage: string | null;
	writingHasBlockSlots: boolean;
	adjustedSkills: Skill[];
	/** H-701: destrezas en pausa (G8); no tienen slots ni tarea semanal. */
	pausedSkills: Skill[];
	previousWeekSlots?: readonly PlanSlot[];
}): PlanWeek {
	const { base, weekStart } = input;
	const assignment = assignDaysToSkills(input.counts, input.sessionDays, input.weights);
	const slots: PlanSlot[] = [];
	const skillSlotIndex = zeroSkills();
	const guidedTemplates = base.guidedTasks;
	const adjustments = base.adjustments ?? [];

	for (const { day, skill } of assignment) {
		const index = skillSlotIndex[skill];
		skillSlotIndex[skill] += 1;
		const band = bandFor(skill, base.estimates[skill].mean, base.scoreBands);
		const parts = band && band.parts.length > 0 ? band.parts : [1];
		const focusAdjustment = adjustments.find(
			(adjustment) =>
				adjustment.kind === 'focus' &&
				adjustment.skill === skill &&
				typeof adjustment.params.focus === 'string'
		);
		const examPartFromAdjustment = focusAdjustment?.params.examPart;
		const isSelfReported = R1_SELF_REPORTED_SKILLS.includes(skill);
		// El ExamTarget del slot es la parte del ScoreBand (C-09); la tarea guiada
		// de contenido (C-19) se elige priorizando las variantes de esa parte.
		const examPart =
			typeof examPartFromAdjustment === 'number'
				? examPartFromAdjustment
				: (parts[index % parts.length]);
		const guided = isSelfReported
			? pickGuidedTask({ skill, index, preferredExamPart: examPart, templates: guidedTemplates })
			: null;
		const focus =
			typeof focusAdjustment?.params.focus === 'string'
				? focusAdjustment.params.focus
				: (band?.focus ?? `Practise ${SKILL_LABELS[skill]} for the exam`);
		const minutes = guided?.minutes ?? input.blockMinutes;
		slots.push({
			slotKey: `${weekStart}:${day}:${skill}`,
			weekStart,
			day,
			date: isoDateAddDays(weekStart, day - 1),
			weekday: WEEKDAY_LABELS[day - 1] ?? null,
			skill,
			examPart,
			examLabel: `${SKILL_LABELS[skill]} · Part ${examPart}`,
			focus,
			kind: isSelfReported ? 'self_reported' : 'in_app',
			minutes,
			guidedTask: guided
				? {
						id: guided.id,
						title: guided.title,
						instructions: guided.instructions,
						reflectionPrompt: guided.reflectionPrompt
					}
				: null
		});
	}

	// Tarea semanal de Writing (35 min): `weekly_writing`, guiada fuera de la app en R1.
	const writingBand = bandFor('writing', base.estimates.writing.mean, base.scoreBands);
	const writingTask = pickGuidedTask({
		skill: 'writing',
		index: 0,
		templates: guidedTemplates
	});
	const writingPart = GENRE_PARTS[input.genre.genre];
	const writingPaused = input.pausedSkills.includes('writing');
	if (!writingPaused) {
		slots.push({
			slotKey: `${weekStart}:weekly-writing`,
			weekStart,
			day: null,
			date: null,
			weekday: null,
			skill: 'writing',
			examPart: writingPart,
			examLabel: `Writing · Part ${writingPart}`,
			focus: writingBand?.focus ?? 'Write a clear, well-structured text for the exam',
			kind: 'weekly_writing',
			minutes: writingTask?.minutes ?? input.weeklyWritingMinutes,
			guidedTask: {
				id: writingTask?.id ?? 'fallback-write-01',
				title: writingTask?.title ?? 'Writing · weekly task',
				instructions:
					writingTask?.instructions ??
					`Write this week’s ${GENRE_DESCRIPTIONS[input.genre.genre]}. Plan your main points, write it in one pass, then check it once.`,
				reflectionPrompt:
					writingTask?.reflectionPrompt ??
					'What did you write about, and what will you check next time?'
			}
		});
	}

	// H-701 · tarea del tutor (CU-51c): ocupa un slot existente de su destreza
	// (uno de Writing si hay dos), conserva el número de slots y el tiempo total
	// A; el slot pasa a `self_reported` salvo que ya fuera `weekly_writing`.
	for (const adjustment of adjustments) {
		if (adjustment.kind !== 'task' || !adjustment.skill) continue;
		const skill = adjustment.skill;
		const draft = readPlanTaskParams(adjustment.params);
		const task = planTaskFromDraft(draft, skill);
		if (!task || !/^\d{4}-\d{2}-\d{2}$/.test(task.dueDate)) continue;
		// La tarea se materializa en la semana de su fecha de entrega; en las
		// demás semanas activas el ajuste no ocupa slot.
		if (weekStart !== weekStartOf(task.dueDate)) continue;
		const candidates = slots.filter((slot) => slot.skill === skill);
		if (candidates.length === 0) continue;
		const target = draft.slotKey
			? candidates.find((slot) => slot.slotKey === draft.slotKey)
			: skill === 'writing'
				? (candidates.find((slot) => slot.kind === 'weekly_writing') ?? candidates[0])
				: candidates[0];
		if (!target) continue;
		const taskId = adjustment.id ?? draft.taskId ?? `${target.slotKey}:task`;
		target.examPart = task.examPart;
		target.examLabel = `${SKILL_LABELS[skill]} · Part ${task.examPart}`;
		target.focus = task.title;
		if (target.kind !== 'weekly_writing') target.kind = 'self_reported';
		target.minutes = task.minutes;
		target.guidedTask = {
			id: draft.taskId ?? taskId,
			title: task.title,
			instructions: task.instructions,
			reflectionPrompt: task.reflectionPrompt
		};
		target.task = {
			id: taskId,
			title: task.title,
			instructions: task.instructions,
			examPart: task.examPart,
			subskills: [...task.subskills],
			minutes: task.minutes,
			dueDate: task.dueDate,
			reason: adjustment.reason ?? ''
		};
	}

	// Explicaciones para el estudiante (sin "pass" ni "fail").
	const explanations: string[] = [
		'This plan is provisional: it starts from your self-assessment and stage 1, and it will become more accurate as you practise.'
	];
	const byAllocation = [...SKILLS].sort(
		(a, b) => input.allocation[b] - input.allocation[a] || SKILLS.indexOf(a) - SKILLS.indexOf(b)
	);
	for (const skill of byAllocation) {
		const estimate = base.estimates[skill];
		const gap = Math.max(0, input.goal - estimate.mean);
		const percent = formatPercent(input.allocation[skill]);
		explanations.push(
			gap > 0
				? `${SKILL_LABELS[skill]} gets ${percent}% of your week: its gap to your goal is ${formatPoints(gap)} points.`
				: `${SKILL_LABELS[skill]} keeps ${percent}% of your week so it stays strong.`
		);
	}
	if (!writingPaused) {
		explanations.push(
			`Writing also has the weekly task (${input.weeklyWritingMinutes} min); this week it is ${GENRE_DESCRIPTIONS[input.genre.genre]}.`
		);
	}
	if (input.adjustedSkills.length > 0) {
		const adjusted = input.adjustedSkills.map((skill) => SKILL_LABELS[skill]).join(', ');
		explanations.push(`Your tutor set the time for ${adjusted}; the other skills were adjusted to keep the week balanced.`);
	}
	const taskSlots = slots.filter((slot) => slot.task);
	for (const slot of taskSlots) {
		const task = slot.task!;
		explanations.push(
			`Your tutor assigned a ${SKILL_LABELS[slot.skill]} task, “${task.title}”, due ${task.dueDate}. It takes the place of one of your ${SKILL_LABELS[slot.skill]} slots, so your total time does not change. Reason: ${task.reason || 'see your plan'}.`
		);
	}
	if (input.pausedSkills.length > 0) {
		const paused = input.pausedSkills.map((skill) => SKILL_LABELS[skill]).join(', ');
		explanations.push(
			`${paused} ${input.pausedSkills.length === 1 ? 'is' : 'are'} paused for now; the rest of your plan keeps your weekly time.`
		);
	}
	const selfReportedWithSlots = R1_SELF_REPORTED_SKILLS.filter((skill) => input.counts[skill] > 0);
	if (selfReportedWithSlots.includes('listening')) {
		explanations.push(
			'Listening: practise here with one extract, and optionally expand outside with three short extracts. Mark the task Done in Today and add a one-line reflection.'
		);
	}
	const outsideGuidedSlots = selfReportedWithSlots.filter((skill) => skill !== 'listening');
	if (outsideGuidedSlots.length > 0) {
		explanations.push(
			`${formatList(outsideGuidedSlots.map((skill) => SKILL_LABELS[skill]))}: guided tasks outside the app. Mark them Done in Today and add a one-line reflection.`
		);
	}
	if (input.alternationMessage) explanations.push(input.alternationMessage);
	explanations.push(
		`You start with PHaVE band ${base.phaveBand}, with up to ${input.newItemsPerDay} new items a day.`
	);

	const paused = input.pausedSkills.length > 0;
	const taskCount = slots.filter((slot) => slot.task).length;
	const guardsApplied: GuardApplication[] = [
		{
			guard: 'G1',
			applied: input.adjustedSkills.length > 0 || paused,
			detail:
				paused
					? 'Tutor weight kept every active skill at 10 % or more; paused skills are the G8 exception.'
					: input.adjustedSkills.length > 0
						? 'Tutor weight kept every skill at 10 % or more.'
						: 'Every skill gets at least 10 % of the week.'
		},
		{
			guard: 'G3',
			applied: true,
			detail:
				taskCount > 0
					? `Every block slot and tutor task (${taskCount}) has an exam part and a subskill (ExamTarget).`
					: 'Every block slot has an exam part and a focus (ExamTarget).'
		},
		{
			guard: 'G4',
			applied: (base.maxNewItems ?? MAX_NEW_ITEMS_SYSTEM) > MAX_NEW_ITEMS_SYSTEM,
			detail: `New items a day: ${input.newItemsPerDay} (system maximum ${MAX_NEW_ITEMS_SYSTEM}; tutor limit ${Math.min(base.maxNewItems ?? MAX_NEW_ITEMS_SYSTEM, MAX_NEW_ITEMS_SYSTEM)}).`
		},
		{
			guard: 'G5',
			applied: input.genre.rule === 'rotation_rule',
			detail:
				input.genre.rule === 'essay_rule'
					? 'An essay is scheduled because no essay was written in the last two weeks.'
					: `Writing genre: ${GENRE_LABELS[input.genre.genre]} (rotation; an essay was written recently).`
		},
		{
			guard: 'G7',
			applied: input.n < 4 || paused,
			detail:
				paused
					? `Presence across active skills${input.n < 4 ? ' over two weeks' : ''}; paused skills are the G8 exception.`
					: input.n < 4
						? `Presence across two weeks with ${input.n} sessions a week.`
						: 'Every skill has at least one block slot this week.'
		}
	];
	if (paused) {
		guardsApplied.push({
			guard: 'G8',
			applied: true,
			detail: 'Pause capped at 2 consecutive weeks per skill; paused skills are exempt from G1/G7 only for that window.'
		});
	}

	const inputsSnapshot: PlanInputsSnapshot = {
		algorithmVersion: ALGORITHM_VERSION,
		goal: input.goal,
		estimates: Object.fromEntries(
			SKILLS.map((skill) => [
				skill,
				{
					mean: base.estimates[skill].mean,
					lo: base.estimates[skill].lo,
					hi: base.estimates[skill].hi,
					provisional: base.estimates[skill].provisional ?? true,
					source: base.estimates[skill].source ?? null
				}
			])
		) as PlanInputsSnapshot['estimates'],
		profile: {
			sessionTargetMinutes: base.profile.sessionTargetMinutes,
			sessionsPerWeek: input.n,
			sessionDays: [...input.sessionDays],
			blockMinutes: input.blockMinutes,
			weeklyWritingMinutes: input.weeklyWritingMinutes,
			assignableMinutes: input.assignableMinutes
		},
		adjustments: adjustments.map((adjustment) => ({
			kind: adjustment.kind,
			skill: adjustment.skill,
			params: { ...adjustment.params }
		})),
		history: (base.history ?? []).map((entry) => ({ ...entry })),
		uncertaintyFactor: input.uncertaintyFactor,
		phaveBand: base.phaveBand,
		newItemsPerDay: input.newItemsPerDay,
		writingGenre: input.genre.genre,
		writingGenreRule: input.genre.rule,
		selfReportedSkills: [...R1_SELF_REPORTED_SKILLS],
		inAppSkills: [...R1_IN_APP_SKILLS]
	};

	return {
		weekStart,
		version: 1,
		status: 'provisional',
		algorithmVersion: ALGORITHM_VERSION,
		inputs: inputsSnapshot,
		allocation: input.allocation,
		slots,
		writingGenre: input.genre.genre,
		guardsApplied,
		explanations,
		phaveBand: base.phaveBand,
		newItemsPerDay: input.newItemsPerDay,
		newItemsLimit: input.newItemsPerDay,
		assignableMinutes: input.assignableMinutes,
		writingTaskMinutes: input.weeklyWritingMinutes
	};
}

/**
 * Construye el plan provisional de 2 semanas (semana actual + siguiente) con
 * `plan-v1`. La primera semana es la que devuelve `buildPlan`.
 */
export function buildPlanWindow(input: BuildPlanInput): PlanWindow {
	const goal = input.goal ?? DEFAULT_GOAL;
	const uncertaintyFactor = input.uncertaintyFactor ?? DEFAULT_UNCERTAINTY_FACTOR;
	const weeklyWritingMinutes = input.weeklyWritingMinutes ?? DEFAULT_WEEKLY_WRITING_MINUTES;
	const maxNewItems = Math.min(MAX_NEW_ITEMS_SYSTEM, input.maxNewItems ?? MAX_NEW_ITEMS_SYSTEM);
	for (const skill of SKILLS) {
		const estimate = input.estimates[skill];
		if (!estimate || !Number.isFinite(estimate.mean) || !Number.isFinite(estimate.lo) || !Number.isFinite(estimate.hi)) {
			throw new Error(`plan-v1: falta la estimación de ${skill}`);
		}
	}
	if (!Number.isFinite(input.phaveBand) || input.phaveBand < 1 || input.phaveBand > 6) {
		throw new Error('plan-v1: phaveBand debe estar entre 1 y 6');
	}
	const { n, blockMinutes, assignableMinutes } = resolveAssignable({
		sessionTargetMinutes: input.profile.sessionTargetMinutes,
		sessionsPerWeek: input.profile.sessionsPerWeek,
		weeklyWritingMinutes
	});
	const sessionDays = normalizeSessionDays(input.profile.sessionDays, n);
	const automatic = automaticWeights(input.estimates, goal, uncertaintyFactor);
	const weighted = applyWeightAdjustments(automatic, input.adjustments ?? []);
	const { weights, paused } = applyPauseAdjustments(weighted.weights, input.adjustments ?? []);
	const adjusted = weighted.adjusted;
	const allocation = allocationPercentages(weights);
	const counts = computeSlotCounts({
		weights,
		sessionsPerWeek: n,
		assignableMinutes,
		weeklyWritingMinutes,
		pausedSkills: paused
	});
	const genre = selectWritingGenre(input.history ?? [], input.weekStart);
	const newItemsPerDay = Math.min(
		maxNewItems,
		input.profile.sessionTargetMinutes >= HIGH_T_THRESHOLD_MINUTES
			? NEW_ITEMS_PER_DAY_HIGH_T
			: NEW_ITEMS_PER_DAY_LOW_T
	);

	const baseArgs = {
		base: input,
		weights,
		allocation,
		n,
		sessionDays,
		blockMinutes,
		assignableMinutes,
		weeklyWritingMinutes,
		newItemsPerDay,
		goal,
		uncertaintyFactor,
		genre,
		alternationMessage: counts.alternationMessage,
		writingHasBlockSlots: counts.writingHasBlockSlots,
		adjustedSkills: adjusted,
		pausedSkills: paused
	};
	const week1 = buildWeek({ ...baseArgs, weekStart: input.weekStart, counts: counts.week1 });
	const week2 = buildWeek({
		...baseArgs,
		weekStart: isoDateAddDays(input.weekStart, 7),
		counts: counts.week2
	});
	return { weeks: [week1, week2] };
}

/** Plan de una semana (la primera de la ventana de 2). */
export function buildPlan(input: BuildPlanInput): PlanWeek {
	return buildPlanWindow(input).weeks[0];
}

export { SKILLS, SKILL_LABELS, GENRE_LABELS, WRITING_GENRES, R1_SELF_REPORTED_SKILLS, R1_IN_APP_SKILLS };
export type { Skill, WritingGenre };

/**
 * H-503 · RN-18: género de la próxima semana creativa a partir del historial
 * cronológico de géneros con tarea generada (`drafts.task`).
 * - Sin historial → `essay`.
 * - Ensayo al menos cada 3: si las 2 semanas previas no incluyen ensayo → `essay`.
 * - 5 géneros en 6 semanas como máximo: se elige entre los que no aparecen en
 *   las últimas 5; si ya están todos, entre todos.
 * - Empate → el que lleva más tiempo sin salir (última aparición más antigua);
 *   si nunca salió o empatan, orden fijo de `WRITING_GENRES`.
 */
export function nextGenre(history: readonly string[]): WritingGenre {
	const valid = history.filter((genre): genre is WritingGenre =>
		(WRITING_GENRES as readonly string[]).includes(genre)
	);
	if (valid.length === 0) return 'essay';
	const lastTwo = valid.slice(-2);
	if (!lastTwo.includes('essay')) return 'essay';
	const recentFive = new Set(valid.slice(-5));
	const notRecent = WRITING_GENRES.filter((genre) => !recentFive.has(genre));
	const pool = notRecent.length > 0 ? [...notRecent] : [...WRITING_GENRES];
	const lastIndex = (genre: WritingGenre): number => {
		for (let i = valid.length - 1; i >= 0; i -= 1) if (valid[i] === genre) return i;
		return -1;
	};
	return pool.reduce((best, genre) => {
		const a = lastIndex(genre);
		const b = lastIndex(best);
		if (a !== b) return a < b ? genre : best;
		return WRITING_GENRES.indexOf(genre) < WRITING_GENRES.indexOf(best) ? genre : best;
	}, pool[0]);
}
