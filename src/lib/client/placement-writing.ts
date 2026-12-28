/**
 * H-402 · normalización de `PlacementWriting` (`/app/placement/writing`).
 *
 * Contrato de auth (placement.md §7): escritura y resultado en la misma ruta;
 * el resultado reutiliza el motor de H-411 pero NO su autoevaluación ni su
 * pantalla. Sin evidencia/strength/mejoras/why/σ; solo bandas 0–5, Low
 * confidence y estructuras C1 deterministas usadas/evitadas. Texto solo dueño.
 */
import type { WritingPriority } from '$lib/shared/writing-priorities';

export const WRITING_CRITERIA = [
  'content',
  'communicative_achievement',
  'organisation',
  'language'
] as const;
export type WritingCriterion = (typeof WRITING_CRITERIA)[number];

export type PlacementWritingState =
  | 'writing'
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'pending'
  | 'not_authorized'
  | 'error';

export interface WritingStructure {
  code: string;
  name: string;
  group: string;
}

export interface WritingBand {
  criterion: WritingCriterion;
  band: number | null;
  noEvidence: boolean;
}

export interface WritingEvaluationView {
  id: string | null;
  status: PlacementWritingState;
  consent: boolean;
  polling: boolean;
  lowConfidence: boolean;
  partial: boolean;
  canRetry: boolean;
  bands: WritingBand[];
  /** H-316: prioridades derivadas del feedback H-411 existente. */
  priorities: WritingPriority[];
}

export interface PlacementWritingView {
  state: PlacementWritingState;
  title: string;
  instructions: string;
  notesTitle: string;
  notesMethods: string[];
  notesOpinions: string[];
  minWords: number;
  maxWords: number;
  timeMinutes: number;
  attemptId: string;
  draft: string;
  remainingMs: number;
  deadlineAt: string | null;
  structuresUsed: WritingStructure[];
  structuresAvoided: WritingStructure[];
  evaluation: WritingEvaluationView | null;
  /** H-316: enlace al resultado H-411 cuando la corrección está lista. */
  feedbackHref: string;
  continueHref: string;
  error: string | null;
  consent: boolean;
  polling: boolean;
}

type Rec = Record<string, unknown>;

const STATES: readonly PlacementWritingState[] = [
  'writing',
  'queued',
  'running',
  'completed',
  'partial',
  'pending',
  'not_authorized',
  'error'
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
function pickState(value: unknown): PlacementWritingState | null {
  const s = str(value);
  return s && (STATES as readonly string[]).includes(s) ? (s as PlacementWritingState) : null;
}
function criterionOf(value: unknown): WritingCriterion | null {
  const s = str(value)?.toLowerCase().replace(/[-\s]+/g, '_');
  if (!s) return null;
  if ((WRITING_CRITERIA as readonly string[]).includes(s)) return s as WritingCriterion;
  if (s === 'communicative' || s === 'communicativeachievement') return 'communicative_achievement';
  if (s === 'organization' || s === 'org') return 'organisation';
  return null;
}

function structuresFrom(raw: unknown): WritingStructure[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: WritingStructure[] = [];
  for (const entry of list) {
    if (typeof entry === 'string') {
      const name = entry.trim();
      if (name) out.push({ code: name, name, group: '' });
      continue;
    }
    const obj = rec(entry);
    if (!obj) continue;
    const name = str(obj.name ?? obj.label ?? obj.structure ?? obj.title);
    if (!name) continue;
    const rawGroup = obj.group ?? obj.groupName ?? obj.group_name;
    const groupNumber = num(rawGroup);
    out.push({
      code: str(obj.code ?? obj.id) ?? name,
      name,
      // content/auth pueden mandar `group` numérico (1–4) o string ("g1"/"1").
      group: str(rawGroup) ?? (groupNumber !== null ? String(Math.trunc(groupNumber)) : '')
    });
  }
  return out;
}

function bandsFrom(raw: unknown): WritingBand[] {
  const byCriterion = new Map<WritingCriterion, number | null>();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const obj = rec(entry);
      if (!obj) continue;
      const criterion = criterionOf(obj.criterion ?? obj.code ?? obj.name);
      if (!criterion) continue;
      const value = num(obj.band ?? obj.value ?? obj.score);
      const shown = bool(obj.shown);
      byCriterion.set(
        criterion,
        shown === false ? null : value !== null ? Math.max(0, Math.min(5, Math.round(value))) : null
      );
    }
  } else {
    const map = rec(raw);
    if (map) {
      for (const [key, value] of Object.entries(map)) {
        const criterion = criterionOf(key);
        if (!criterion) continue;
        const obj = rec(value);
        const parsed = obj ? num(obj.band ?? obj.value ?? obj.score) : num(value);
        byCriterion.set(criterion, parsed !== null ? Math.max(0, Math.min(5, Math.round(parsed))) : null);
      }
    }
  }
  return WRITING_CRITERIA.map((criterion) => {
    const band = byCriterion.has(criterion) ? (byCriterion.get(criterion) ?? null) : null;
    return { criterion, band, noEvidence: band === null };
  });
}

function prioritiesFrom(raw: unknown): WritingPriority[] {
  const out: WritingPriority[] = [];
  for (const entry of arr(raw)) {
    const obj = rec(entry);
    if (!obj) continue;
    const criterion = str(obj.criterion);
    if (!criterion || !(WRITING_CRITERIA as readonly string[]).includes(criterion)) continue;
    const what = str(obj.what);
    const quote = str(obj.quote);
    const how = str(obj.how);
    if (!what || !quote || !how) continue;
    out.push({
      criterion: criterion as WritingPriority['criterion'],
      what,
      quote,
      how,
      example: str(obj.example)
    });
  }
  return out.slice(0, 3);
}

export function normalizePlacementWriting(data: unknown): PlacementWritingView {
  const root = rec(data) ?? {};
  const source = rec(root.placementWriting) ?? root;
  const task = rec(source.task) ?? {};
  const notes = rec(task.notes) ?? {};
  const timer = rec(source.timer) ?? {};
  const evaluationRaw = rec(source.evaluation);
  const stateFromEval = pickState(evaluationRaw?.status);
  let state =
    pickState(source.state ?? source.status) ?? stateFromEval ?? 'writing';
  const error = str(source.error ?? root.error ?? source.loadError);
  if (error && state === 'writing') state = 'error';

  const minWords = Math.max(1, Math.trunc(num(task.minWords ?? task.min_words) ?? 150));
  const maxWords = Math.max(
    minWords,
    Math.trunc(num(task.maxWords ?? task.max_words) ?? 180)
  );
  const timeMinutes = Math.max(1, Math.trunc(num(task.timeMinutes ?? task.time_minutes) ?? 25));
  const deadlineAt = str(timer.deadlineAt ?? timer.deadline_at ?? source.deadlineAt);
  let remainingMs = num(timer.remainingMs ?? timer.remaining_ms ?? source.remainingMs);
  if (remainingMs === null) {
    if (deadlineAt) {
      const parsed = Date.parse(deadlineAt);
      remainingMs = Number.isFinite(parsed) ? Math.max(0, parsed - Date.now()) : timeMinutes * 60_000;
    } else {
      remainingMs = state === 'writing' ? timeMinutes * 60_000 : 0;
    }
  }
  remainingMs = Math.max(0, Math.trunc(remainingMs));

  const stateValue = state as string;
  const evaluationStatus = stateFromEval ?? state;
  const consent =
    bool(evaluationRaw?.consent ?? source.consent ?? root.consent) ?? true;
  const polling =
    bool(evaluationRaw?.polling ?? source.polling) ?? (state === 'queued' || state === 'running');
  const lowConfidence =
    bool(evaluationRaw?.lowConfidence ?? evaluationRaw?.low_confidence ?? source.lowConfidence) === true;
  const rawBands = evaluationRaw?.bands ?? source.bands;
  const bands = bandsFrom(rawBands);
  const partial =
    bool(evaluationRaw?.partial ?? source.partial) === true ||
    stateValue === 'partial' ||
    ((stateValue === 'completed' || stateValue === 'partial') && bands.some((band) => band.noEvidence));
  const canRetry =
    bool(evaluationRaw?.canRetry ?? evaluationRaw?.can_retry ?? source.canRetry) ??
    (stateValue === 'pending' || (stateValue === 'not_authorized' && consent));
  const evaluation: WritingEvaluationView | null =
    evaluationRaw || source.structuresUsed || ['queued', 'running', 'completed', 'partial', 'pending', 'not_authorized'].includes(stateValue)
      ? {
          id: str(evaluationRaw?.id ?? evaluationRaw?.evaluationId ?? source.evaluationId),
          status: evaluationStatus,
          consent,
          polling,
          lowConfidence,
          partial,
          canRetry,
          bands,
          priorities: prioritiesFrom(evaluationRaw?.priorities ?? source.priorities)
        }
      : null;

  return {
    state,
    title: str(task.title) ?? 'Writing · short essay',
    instructions: str(task.instructions ?? task.prompt) ?? '',
    notesTitle: str(notes.title) ?? '',
    notesMethods: arr(notes.methods).map((entry) => str(entry) ?? '').filter(Boolean),
    notesOpinions: arr(notes.opinions).map((entry) => str(entry) ?? '').filter(Boolean),
    minWords,
    maxWords,
    timeMinutes,
    attemptId: str(source.attemptId ?? source.attempt_id) ?? '',
    draft: str(source.draft ?? source.text) ?? '',
    remainingMs,
    deadlineAt,
    structuresUsed: structuresFrom(source.structuresUsed ?? source.structures_used),
    structuresAvoided: structuresFrom(source.structuresAvoided ?? source.structures_avoided),
    evaluation,
    feedbackHref: str(source.feedbackHref ?? source.feedback_href) ?? '',
    continueHref: str(source.continueHref ?? source.continue_href) ?? '/app/placement/speaking',
    error,
    consent,
    polling
  };
}

/** `true` si el criterio tiene banda mostrable. */
export function hasBand(band: WritingBand): boolean {
  return band.band !== null && !band.noEvidence;
}
