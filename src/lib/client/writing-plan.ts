/**
 * H-502 · normalización de `WritingPlan` (`/app/writing/plan`, pantalla propia;
 * no sustituye `/app/writing` H-411 ni `/app/placement/writing` H-402).
 *
 * El plan de la semana se construye con: una plantilla de párrafos del género
 * (`templates[].paragraphs`), 2–3 marcos C-07 del repertorio propio
 * (`chunks`: learnerItemId visibles; nunca ítems/claves del banco) y una
 * estructura C1 que encaja en el registro de la plantilla. Sin LLM y sin
 * texto del alumno: H-502 no guarda frases ni chunks como texto en el plan.
 */
export interface WritingPlanParagraph {
  function: string;
  guide: string;
}

export interface WritingPlanC1 {
  code: string;
  name: string;
  group: string;
  register: string[];
}

export interface WritingPlanTemplate {
  id: string;
  label: string;
  register: string[];
  paragraphs: WritingPlanParagraph[];
  c1Structures: WritingPlanC1[];
}

export interface WritingPlanChunk {
  id: string;
  frameId: string;
  frame: string;
  function: string;
  use: string[];
  register: string[];
  state: string;
  meaning: string;
}

export interface SavedWritingPlan {
  version: string;
  genre: string;
  structureId: string;
  structure: WritingPlanParagraph[];
  register: string[];
  chunkIds: string[];
  c1: { code: string; name: string } | null;
  savedAt: string;
}

export interface WritingPlanView {
  kind: 'writing_plan';
  weekStart: string;
  genre: string;
  genreLabel: string;
  /** H-315: guía + inicios de párrafo (solo práctica); null si no hay guía. */
  scaffolding: import('$lib/client/writing-guide').WritingGuideView | null;
  templates: WritingPlanTemplate[];
  chunks: WritingPlanChunk[];
  requiredChunks: { min: number; max: number };
  savedPlan: SavedWritingPlan | null;
  saved: boolean;
  skipped: boolean;
  skipStreak: number;
  todayHref: string;
}

type Rec = Record<string, unknown>;

const GENRE_LABELS: Record<string, string> = {
  essay: 'Essay',
  email_letter: 'Email or letter',
  proposal: 'Proposal',
  report: 'Report',
  review: 'Review'
};

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
}
function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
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
function stringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  return arr(value)
    .map((entry) => str(entry))
    .filter(Boolean);
}

import { normalizeWritingGuide } from '$lib/client/writing-guide';

function normalizeParagraph(raw: unknown): WritingPlanParagraph | null {
  const obj = rec(raw);
  if (!obj) return null;
  return { function: str(obj.function), guide: str(obj.guide) };
}

function normalizeC1(raw: unknown): WritingPlanC1 | null {
  const obj = rec(raw);
  if (!obj) return null;
  const code = str(obj.code);
  if (!code) return null;
  return {
    code,
    name: str(obj.name),
    group:
      str(obj.group) || (typeof obj.group === 'number' ? String(obj.group) : ''),
    register: stringList(obj.register)
  };
}

function normalizeTemplate(raw: unknown): WritingPlanTemplate | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = str(obj.id);
  if (!id) return null;
  return {
    id,
    label: str(obj.label),
    register: stringList(obj.register),
    paragraphs: arr(obj.paragraphs)
      .map(normalizeParagraph)
      .filter((entry): entry is WritingPlanParagraph => entry !== null),
    c1Structures: arr(obj.c1Structures ?? obj.c1_structures)
      .map(normalizeC1)
      .filter((entry): entry is WritingPlanC1 => entry !== null)
  };
}

function normalizeChunk(raw: unknown): WritingPlanChunk | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = str(obj.id);
  if (!id) return null;
  return {
    id,
    frameId: str(obj.frameId ?? obj.frame_id),
    frame: str(obj.frame),
    function: str(obj.function),
    use: stringList(obj.use),
    register: stringList(obj.register),
    state: str(obj.state),
    meaning: str(obj.meaning)
  };
}

function normalizeSavedPlan(raw: unknown): SavedWritingPlan | null {
  const obj = rec(raw);
  if (!obj) return null;
  const structureId = str(obj.structureId ?? obj.structure_id);
  const chunkIds = arr(obj.chunkIds ?? obj.chunk_ids)
    .map((entry) => str(entry))
    .filter(Boolean);
  if (!structureId) return null;
  const c1Raw = rec(obj.c1);
  const c1Code = c1Raw ? str(c1Raw.code) : '';
  return {
    version: str(obj.version) || 'writing-plan-v1',
    genre: str(obj.genre),
    structureId,
    structure: arr(obj.structure)
      .map(normalizeParagraph)
      .filter((entry): entry is WritingPlanParagraph => entry !== null),
    register: stringList(obj.register),
    chunkIds,
    c1: c1Code
      ? { code: c1Code, name: c1Raw ? str(c1Raw.name) : '' }
      : null,
    savedAt: str(obj.savedAt ?? obj.saved_at)
  };
}

export function normalizeWritingPlan(data: unknown): WritingPlanView {
  const root = rec(data) ?? {};
  const source = rec(root.writingPlan) ?? root;
  const genre = str(source.genre);
  const savedPlan = normalizeSavedPlan(source.savedPlan ?? source.saved_plan);
  const minRaw = num(rec(source.requiredChunks ?? source.required_chunks)?.min);
  const maxRaw = num(rec(source.requiredChunks ?? source.required_chunks)?.max);
  const min = minRaw !== null ? Math.max(1, Math.trunc(minRaw)) : 2;
  const max = maxRaw !== null ? Math.max(min, Math.trunc(maxRaw)) : 3;
  return {
    kind: 'writing_plan',
    weekStart: str(source.weekStart ?? source.week_start),
    genre,
    genreLabel:
      str(source.genreLabel ?? source.genre_label) || GENRE_LABELS[genre] || genre,
    scaffolding: normalizeWritingGuide(source.scaffolding ?? source.guide ?? null),
    templates: arr(source.templates)
      .map(normalizeTemplate)
      .filter((entry): entry is WritingPlanTemplate => entry !== null),
    chunks: arr(source.chunks)
      .map(normalizeChunk)
      .filter((entry): entry is WritingPlanChunk => entry !== null),
    requiredChunks: { min, max },
    savedPlan,
    saved: savedPlan !== null,
    skipped: bool(source.skipped) === true,
    skipStreak: num(source.skipStreak ?? source.skip_streak) ?? 0,
    todayHref: str(source.todayHref ?? source.today_href) || '/app'
  };
}
