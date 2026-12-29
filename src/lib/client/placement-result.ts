/**
 * H-404 · normalización de `PlacementResult` en modo `initial` (bloque 3
 * completado). Misma ruta que H-108: si el load no trae `mode:'initial'` se
 * devuelve null y la página sigue pintando el H-108 provisional de siempre.
 *
 * Sin media/score global, sin bandas por criterio y sin `trajectory`: se
 * muestran intervalos `lo–hi` por destreza, meta (`goal`) y plan de 2 semanas.
 * Speaking no-mic usa solo autoevaluación (σ=25) con intervalo ancho; Writing/
 * Speaking sin observación muestran la prior con nota, sin inventar bandas.
 */
export const INITIAL_SKILL_ORDER = [
  'use_of_english',
  'reading',
  'listening',
  'writing',
  'speaking'
] as const;
export type InitialSkillKey = (typeof INITIAL_SKILL_ORDER)[number];

export type InitialSkillStatus =
  | 'ready'
  | 'pending'
  | 'partial'
  | 'not_authorized'
  | 'self_assessment_only';

export interface InitialSkillEstimate {
  /** Media (solo presentación; prioridades H-404). Opcional por compatibilidad de fixtures. */
  mean?: number | null;
  lo: number;
  hi: number;
  provisional: boolean;
  basis: string;
  sd: number | null;
}

export interface InitialSkill {
  key: InitialSkillKey;
  label: string;
  status: InitialSkillStatus;
  estimate: InitialSkillEstimate | null;
  lowConfidence: boolean;
  aiLabel: boolean;
  noMic: boolean;
  note: string;
}

export interface InitialGoal {
  target: number;
  examDate: string | null;
  horizonMonths: number;
}

export interface InitialPlanSlot {
  weekStart: string;
  day: number | null;
  skill: string;
  kind: string;
  focus: string;
  examLabel: string;
  examPart: number | null;
}

export interface InitialPlan {
  status: string;
  weekStarts: string[];
  slots: InitialPlanSlot[];
  explanations: string[];
}

export interface PlacementResultInitialView {
  mode: 'initial' | 'reassessment';
  displayName: string;
  completedBlocks: 3;
  provisionalText: string;
  skills: InitialSkill[];
  goal: InitialGoal;
  plan: InitialPlan;
  todayHref: string;
  accountHref: string;
}

type Rec = Record<string, unknown>;

const STATUSES: readonly InitialSkillStatus[] = [
  'ready',
  'pending',
  'partial',
  'not_authorized',
  'self_assessment_only'
];

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}
function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}
function bool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return null;
}

function skillKey(value: unknown): InitialSkillKey | null {
  const key = str(value)?.toLowerCase().replace(/[-\s]+/g, '_');
  if (!key) return null;
  if (key === 'uoe' || key === 'use_of_english' || key === 'useofenglish') return 'use_of_english';
  if (key === 'reading') return 'reading';
  if (key === 'listening') return 'listening';
  if (key === 'writing') return 'writing';
  if (key === 'speaking') return 'speaking';
  return null;
}

function normalizeSkill(raw: unknown): InitialSkill | null {
  const obj = rec(raw);
  if (!obj) return null;
  const key = skillKey(obj.key ?? obj.skill);
  if (!key) return null;
  const statusRaw = str(obj.status);
  const status: InitialSkillStatus =
    statusRaw && (STATUSES as readonly string[]).includes(statusRaw)
      ? (statusRaw as InitialSkillStatus)
      : 'ready';
  const estimateRaw = rec(obj.estimate);
  let estimate: InitialSkillEstimate | null = null;
  if (estimateRaw) {
    const lo = num(estimateRaw.lo ?? estimateRaw.low);
    const hi = num(estimateRaw.hi ?? estimateRaw.high);
    if (lo !== null && hi !== null) {
      estimate = {
        mean: num(estimateRaw.mean),
        lo,
        hi,
        provisional: bool(estimateRaw.provisional) ?? true,
        basis: str(estimateRaw.basis) ?? '',
        sd: num(estimateRaw.sd)
      };
    }
  }
  return {
    key,
    label: str(obj.label) ?? '',
    status,
    estimate,
    lowConfidence: bool(obj.lowConfidence ?? obj.low_confidence) === true,
    aiLabel: bool(obj.aiLabel ?? obj.ai_label) === true,
    noMic: bool(obj.noMic ?? obj.no_mic) === true || status === 'self_assessment_only',
    note: str(obj.note) ?? ''
  };
}

function normalizePlan(raw: unknown): InitialPlan {
  const obj = rec(raw) ?? {};
  const weekStarts = arr(obj.weekStarts ?? obj.week_starts)
    .map((entry) => str(entry) ?? '')
    .filter(Boolean);
  const slots: InitialPlanSlot[] = [];
  for (const entry of arr(obj.slots)) {
    const slot = rec(entry);
    if (!slot) continue;
    slots.push({
      weekStart: str(slot.weekStart ?? slot.week_start) ?? '',
      day: num(slot.day),
      skill: str(slot.skill) ?? '',
      kind: str(slot.kind) ?? '',
      focus: str(slot.focus) ?? '',
      examLabel: str(slot.examLabel ?? slot.exam_label) ?? '',
      examPart: num(slot.examPart ?? slot.exam_part)
    });
  }
  return {
    status: str(obj.status) ?? 'provisional',
    weekStarts,
    slots,
    explanations: arr(obj.explanations).map((entry) => str(entry) ?? '').filter(Boolean)
  };
}

export function normalizePlacementResultInitial(
  data: unknown
): PlacementResultInitialView | null {
  const root = rec(data);
  const mode = str(root?.mode);
  if (!root || (mode !== 'initial' && mode !== 'reassessment')) return null;
  const source = rec(root.placementResult) ?? root;
  const skills: InitialSkill[] = [];
  for (const entry of arr(source.skills)) {
    const normalized = normalizeSkill(entry);
    if (normalized) skills.push(normalized);
  }
  const order = new Map<InitialSkillKey, number>(
    INITIAL_SKILL_ORDER.map((key, index) => [key, index])
  );
  skills.sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99));

  const goalRaw = rec(source.goal) ?? {};
  const target = num(goalRaw.target) ?? 193;
  const examDate = str(goalRaw.examDate ?? goalRaw.exam_date);
  const horizonMonths = num(goalRaw.horizonMonths ?? goalRaw.horizon_months) ?? 2;

  return {
    mode,
    displayName: str(source.displayName ?? source.display_name) ?? '',
    completedBlocks: 3,
    provisionalText:
      str(source.provisionalText ?? source.provisional_text) ??
      'Provisional · we will check your level again in week 3',
    skills,
    goal: {
      target,
      examDate,
      horizonMonths: Math.max(1, Math.trunc(horizonMonths))
    },
    plan: normalizePlan(source.plan),
    todayHref: str(source.todayHref ?? source.today_href) ?? '/app/today',
    accountHref: str(source.accountHref ?? source.account_href) ?? '/account'
  };
}
