/**
 * H-611 · dominio puro de la revisión semanal del tutor IA.
 *
 * - `proposeWeeklyDecision`: reglas deterministas de consola-tutor.md §5
 *   (CU-56 paso 2; RN-38 anulada por ADR-041: el tutor IA aplica la propuesta).
 * - Formato de semana local (lunes) y vigencia de 3 semanas del ajuste.
 * - Datos del prompt `weekly-review-v1`: SOLO cifras agregadas y nombres de
 *   destrezas; nunca textos del estudiante, su nota ni ítems/claves.
 * - Render de `content/notifications/weekly-review.yaml` (plantillas, sin LLM).
 *
 * Sin BD, red ni reloj propio. Las señales llegan ya calculadas por la
 * infraestructura; si falta un dato (p. ej. trayectoria/mastery) se representa
 * como `null` y se documenta, no se inventa.
 */

export type Skill = 'reading' | 'use_of_english' | 'writing' | 'listening' | 'speaking';
export type WeeklyDecision = 'keep' | 'adjust' | 'assign';

export const SKILL_LABELS: Record<Skill, string> = {
	reading: 'Reading',
	use_of_english: 'Use of English',
	writing: 'Writing',
	listening: 'Listening',
	speaking: 'Speaking'
};

export const GENRE_LABELS: Record<string, string> = {
	essay: 'essay',
	email_letter: 'email or letter',
	proposal: 'proposal',
	report: 'report',
	review: 'review'
};

export const CRITERION_LABELS: Record<string, string> = {
	content: 'Content',
	communicative_achievement: 'Communicative achievement',
	organisation: 'Organisation',
	language: 'Language'
};

export const WEEKLY_REVIEW_HREF = '/app/weekly-review';
export const NL11_ACTION_HREF = WEEKLY_REVIEW_HREF;
export const NL11_TEMPLATE = 'N-L11';
export const NL11_TITLE = 'Your weekly review is ready';
export const NL11_BODY = 'See what changed this week and why.';
export const NL11_ACTION_LABEL = 'Open review';
export const ADJUSTMENT_WEEKS = 3;

/**
 * H-612 · respuesta del estudiante en la revisión semanal (pantalla
 * `WeeklyReview`). La nota tiene el máximo de la spec (280 caracteres,
 * `notificaciones.md` §4 y `tutor-ia.md` §3); la meta es una línea corta
 * (el mockup usa un input de texto, no una lista) con un máximo de
 * implementación de 120 caracteres para que quepa en una línea.
 */
export const WEEKLY_GOAL_MAX_LENGTH = 120;
export const WEEKLY_NOTE_MAX_LENGTH = 280;

/** Meta de una línea: espacios colapsados y sin extremos; vacío → null. */
export function normalizeWeeklyGoal(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const value = raw.replace(/\s+/g, ' ').trim();
	return value.length > 0 ? value : null;
}

/** Nota: se conservan los saltos de línea; sin extremos; vacío → null. */
export function normalizeWeeklyNote(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const value = raw.replace(/\r\n?/g, '\n').trim();
	return value.length > 0 ? value : null;
}

export interface TrajectorySkillSignal {
	skill: Skill;
	estimate: number | null;
	path: number | null;
	gap: number | null;
	trend: 'up' | 'down' | 'stable';
	provisional: boolean;
	/** Semanas seguidas con brecha < −3 (incluida la revisión actual). */
	consecutiveBelow: number;
	offTrack: boolean;
}

export interface WeeklyActiveAdjustmentSignal {
	id: string;
	kind: string;
	skill: Skill | null;
	validTo: string | null;
	params: Record<string, unknown>;
}

export interface WeeklyExpiringAdjustmentSignal {
	id: string;
	kind: string;
	skill: Skill | null;
	validTo: string;
	daysLeft: number;
}

export interface WeeklyOpenChallengeSignal {
	id: string;
	criterion: string;
	label: string;
}

export interface WeeklySignals {
	/** Lunes local de la semana revisada (la que terminó el domingo). */
	weekStart: string;
	computedAt: string;
	timezone: string;
	sessionsDone: number;
	sessionsPlanned: number;
	daysWithSession: number;
	adherenceLow: boolean;
	inactive: boolean;
	daysSinceLastSession: number | null;
	productions: number;
	noProduction: boolean;
	openChallenges: WeeklyOpenChallengeSignal[];
	expiringAdjustments: WeeklyExpiringAdjustmentSignal[];
	activeAdjustments: WeeklyActiveAdjustmentSignal[];
	trajectory: TrajectorySkillSignal[];
	/** Destrezas con dos revisiones seguidas < −3 y estimación no provisional. */
	offTrack: Array<{ skill: Skill; gap: number; weeks: number }>;
	hasStudentNote: boolean;
	writingGenre: string | null;
	bestSkill: Skill | null;
}

export interface WeeklyProposalAdjustment {
	kind: 'weight';
	skill: Skill;
	deltaPoints: number;
	weeks: number;
	pathGap: number;
}

export interface WeeklyProposalAssignment {
	kind: 'challenge' | 'writing';
	criterion?: string;
	genre?: string | null;
}

export interface WeeklyProposal {
	decision: WeeklyDecision;
	/** 1..5, en el orden de consola-tutor.md §5. */
	rule: 1 | 2 | 3 | 4 | 5;
	reason: string;
	adjustment?: WeeklyProposalAdjustment;
	assignment?: WeeklyProposalAssignment;
	/** true si la regla 4 (adherencia < 3 días) disparó el keep. */
	lowAdherence?: boolean;
}

function round1(value: number): number {
	return Math.round(value * 10) / 10;
}

export function skillLabel(skill: string | null): string {
	if (skill && skill in SKILL_LABELS) return SKILL_LABELS[skill as Skill];
	return skill ?? '';
}

export function genreLabel(genre: string | null): string {
	if (!genre) return 'writing task';
	return GENRE_LABELS[genre] ?? genre;
}

export function criterionLabel(criterion: string): string {
	return CRITERION_LABELS[criterion] ?? criterion;
}

/** Suma días a una fecha ISO `YYYY-MM-DD` (UTC, sin hora). */
export function addDays(isoDate: string, days: number): string {
	const [y, m, d] = isoDate.split('-').map(Number);
	const date = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
	date.setUTCDate(date.getUTCDate() + days);
	return date.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
	const from = Date.parse(`${fromIso}T00:00:00Z`);
	const to = Date.parse(`${toIso}T00:00:00Z`);
	return Math.round((to - from) / 86_400_000);
}

export interface LocalClock {
	localDay: string;
	localMinute: number;
	/** 1 = lunes … 7 = domingo (ISO). */
	isoWeekday: number;
}

/** Día/minuto local y día de la semana ISO; `Intl` (sin dependencias de otro dominio). */
export function localClock(at: Date, timezone: string): LocalClock {
	let resolved = timezone;
	try {
		new Intl.DateTimeFormat('en-CA', { timeZone: resolved }).format(at);
	} catch {
		resolved = 'UTC';
	}
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: resolved,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	}).formatToParts(at);
	const num = (type: Intl.DateTimeFormatPartTypes): number =>
		Number(parts.find((part) => part.type === type)?.value ?? 0);
	const y = num('year');
	const m = num('month');
	const d = num('day');
	const localDay = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
	const localMinute = num('hour') * 60 + num('minute');
	const weekdayUtc = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	const isoWeekday = weekdayUtc === 0 ? 7 : weekdayUtc;
	return { localDay, localMinute, isoWeekday };
}

/**
 * Lunes local de la semana que termina el domingo anterior al lunes `monday`.
 * La revisión del lunes 00:30 se guarda con `week_start` = lunes de la semana
 * revisada (notificaciones.md §4.1: "se crea la WeeklyReview de la semana que
 * terminó").
 */
export function reviewedWeekStart(mondayLocalDay: string): string {
	return addDays(mondayLocalDay, -7);
}

/** Vigencia de un ajuste de `weeks` semanas desde el lunes `validFrom`: lunes a domingo inclusive. */
export function adjustmentValidTo(validFrom: string, weeks: number = ADJUSTMENT_WEEKS): string {
	return addDays(validFrom, weeks * 7 - 1);
}

/**
 * Reglas de consola-tutor.md §5, en orden. Pura y determinista.
 * - Regla 1: impugnación abierta → assign (resolverla en la revisión; la
 *   reevaluación la ejecuta H-613).
 * - Regla 2: destreza off_track sin ajuste vigente → adjust (+10 durante 3
 *   semanas para la más atrasada; la guarda la valida planning).
 * - Regla 3: sin producción la semana pasada → assign (escritura del género).
 * - Regla 4: adherencia < 3 días → keep con mensaje de apoyo.
 * - Regla 5: keep ("On track in all skills.").
 */
export function proposeWeeklyDecision(signals: WeeklySignals): WeeklyProposal {
	const challenge = signals.openChallenges[0];
	if (challenge) {
		return {
			decision: 'assign',
			rule: 1,
			reason: `Open challenge on ${challenge.label}.`,
			assignment: { kind: 'challenge', criterion: challenge.criterion }
		};
	}

	const activeSkills = new Set(
		signals.activeAdjustments
			.map((adjustment) => adjustment.skill)
			.filter((skill): skill is Skill => skill !== null)
	);
	const offTrack = signals.offTrack
		.filter((item) => !activeSkills.has(item.skill))
		.sort((a, b) => a.gap - b.gap)[0];
	if (offTrack) {
		const gap = round1(Math.abs(offTrack.gap));
		const weeks = Math.max(1, Math.round(offTrack.weeks));
		return {
			decision: 'adjust',
			rule: 2,
			reason: `${SKILL_LABELS[offTrack.skill]} is ${gap.toFixed(1)} below its path for ${weeks} ${weeks === 1 ? 'week' : 'weeks'}.`,
			adjustment: {
				kind: 'weight',
				skill: offTrack.skill,
				deltaPoints: 10,
				weeks: ADJUSTMENT_WEEKS,
				pathGap: gap
			}
		};
	}

	if (signals.noProduction) {
		const genre = genreLabel(signals.writingGenre);
		const writingWord = signals.writingGenre === 'essay' ? 'essays' : genre;
		return {
			decision: 'assign',
			rule: 3,
			reason: `No writing last week; ${writingWord} due this week.`,
			assignment: { kind: 'writing', genre: signals.writingGenre }
		};
	}

	if (signals.daysWithSession < 3) {
		const reason =
			signals.sessionsDone === 0
				? 'No sessions this week: keep the plan and check in.'
				: `${signals.sessionsDone} sessions this week: keep the plan and check in.`;
		return { decision: 'keep', rule: 4, reason, lowAdherence: true };
	}

	return { decision: 'keep', rule: 5, reason: 'On track in all skills.' };
}

export interface WeeklyMessageAdjustment {
	kind: 'weight';
	skill: Skill;
	deltaPoints: number;
	weeks: number;
}

/**
 * Datos agregados que recibe el LLM (`weekly-review-v1`). NO se incluyen
 * textos del estudiante, su nota (solo `has_student_note`), pasajes, ítems ni
 * claves. `best_mastery_gain` queda null: no hay `mastery_snapshots`/analytics
 * de mastery en el repo todavía (se documenta en la nota H-611).
 */
export function buildWeeklyPromptData(input: {
	weekStart: string;
	signals: WeeklySignals;
	proposal: WeeklyProposal;
	appliedAdjustment?: WeeklyMessageAdjustment | null;
}): Record<string, unknown> {
	const { signals, proposal, appliedAdjustment } = input;
	const best = signals.trajectory.find((item) => item.skill === signals.bestSkill);
	const adjustment = appliedAdjustment ?? proposal.adjustment ?? null;
	return {
		week_start: input.weekStart,
		sessions_done: signals.sessionsDone,
		sessions_planned: signals.sessionsPlanned,
		decision: proposal.decision,
		decision_rule: proposal.rule,
		...(adjustment
			? {
					adjustment: {
						kind: adjustment.kind,
						skill: adjustment.skill,
						delta_points: adjustment.deltaPoints,
						weeks: adjustment.weeks
					}
				}
			: {}),
		...(signals.writingGenre && proposal.rule === 3 ? { genre: signals.writingGenre } : {}),
		skills: signals.trajectory.map((item) => ({
			name: item.skill,
			estimate: item.estimate === null ? null : Math.round(item.estimate),
			path: item.path === null ? null : Math.round(item.path),
			trend: item.trend
		})),
		best_skill: signals.bestSkill
			? {
					name: signals.bestSkill,
					trend: best?.trend ?? 'stable'
				}
			: null,
		// Sin mastery_snapshots/mastery_current en el repo: no se inventa.
		best_mastery_gain: null,
		productions: signals.productions,
		has_student_note: signals.hasStudentNote,
		path_gap: proposal.adjustment ? proposal.adjustment.pathGap : null
	};
}

export interface WeeklyTemplateVars {
	sessions_done: number;
	sessions_planned: number;
	best_skill: string;
	best_subskill: string | null;
	adjusted_skill: string | null;
	delta_points: number | null;
	weeks: number | null;
	path_gap: number | null;
	genre: string | null;
	has_student_note: boolean;
}

export function buildWeeklyTemplateVars(input: {
	signals: WeeklySignals;
	proposal: WeeklyProposal;
	appliedDeltaPoints?: number | null;
}): WeeklyTemplateVars {
	const { signals, proposal } = input;
	const adjustment = proposal.adjustment;
	const delta = input.appliedDeltaPoints ?? adjustment?.deltaPoints ?? null;
	return {
		sessions_done: signals.sessionsDone,
		sessions_planned: signals.sessionsPlanned,
		best_skill: skillLabel(signals.bestSkill) || 'your strongest skill',
		best_subskill: null,
		adjusted_skill: adjustment ? skillLabel(adjustment.skill) : null,
		delta_points: delta,
		weeks: adjustment?.weeks ?? null,
		path_gap: adjustment ? adjustment.pathGap : null,
		genre: signals.writingGenre,
		has_student_note: signals.hasStudentNote
	};
}

/** Mensaje de `weekly-review.yaml` (sin LLM). Se valida con el tono RN-34. */
export interface WeeklyMessageTemplate {
	went_well: Array<{ when: string; text: string }>;
	this_week: {
		keep: string;
		keep_low_adherence: string;
		adjust: string;
		assign_writing: string;
		assign_challenge: string;
	};
	note_line: string;
	goal: string[];
}

function conditionTrue(condition: string, vars: WeeklyTemplateVars): boolean {
	const trimmed = condition.trim();
	if (trimmed === 'true') return true;
	if (trimmed === 'best_subskill != null') return vars.best_subskill !== null;
	if (trimmed === 'best_subskill == null') return vars.best_subskill === null;
	if (trimmed === 'has_student_note') return vars.has_student_note;
	const comparison = /^([a-z_]+)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(trimmed);
	if (comparison) {
		const left = vars[comparison[1] as keyof WeeklyTemplateVars];
		const right = Number(comparison[3]);
		if (typeof left !== 'number') return false;
		switch (comparison[2]) {
			case '>=':
				return left >= right;
			case '<=':
				return left <= right;
			case '>':
				return left > right;
			case '<':
				return left < right;
			case '==':
				return left === right;
			case '!=':
				return left !== right;
			default:
				return false;
		}
	}
	throw new Error(`weekly-review.yaml: condición no soportada: ${condition}`);
}

function renderVariables(text: string, vars: WeeklyTemplateVars): string {
	return text.replace(/\{\{([a-z_]+)\}\}/g, (_match, name: string) => {
		const value = vars[name as keyof WeeklyTemplateVars];
		if (value === null || value === undefined) return '';
		return String(value);
	});
}

/**
 * Renderiza la plantilla de mensaje de content (`weekly-review.yaml`).
 * - `went_well`: primera condición verdadera.
 * - `this_week`: según decisión/regla.
 * - `note_line`: solo si `has_student_note` (nunca el texto de la nota).
 * - `goal`: una meta determinista (regla 4 → primera; escritura → segunda;
 *   ajuste/keep → práctica cronometrada de `best_skill`).
 */
export function renderWeeklyTemplateMessage(
	template: WeeklyMessageTemplate,
	vars: WeeklyTemplateVars,
	proposal: WeeklyProposal
): string {
	const wentWell = template.went_well.find((line) => conditionTrue(line.when, vars));
	if (!wentWell) throw new Error('weekly-review.yaml: went_well sin línea aplicable');
	const key =
		proposal.decision === 'adjust'
			? 'adjust'
			: proposal.decision === 'assign'
				? proposal.rule === 1
					? 'assign_challenge'
					: 'assign_writing'
				: proposal.lowAdherence
					? 'keep_low_adherence'
					: 'keep';
	const thisWeek = template.this_week[key];
	const goalIndex =
		proposal.rule === 4 ? 0 : proposal.decision === 'assign' && proposal.rule === 3 ? 1 : 2;
	const goal = template.goal[Math.min(goalIndex, template.goal.length - 1)] ?? '';
	const parts = [
		renderVariables(wentWell.text, vars),
		renderVariables(thisWeek, vars),
		...(vars.has_student_note ? [renderVariables(template.note_line, vars)] : []),
		renderVariables(goal, vars)
	]
		.map((part) => part.trim())
		.filter(Boolean);
	return parts.join(' ');
}

// RN-34/RN-84: el mensaje semanal no usa rachas ni culpa.
const FORBIDDEN_TONE = /\b(?:streak|streaks|missed|lost)\b/i;
export function isWeeklyMessageToneSafe(message: string): boolean {
	return !FORBIDDEN_TONE.test(message);
}
