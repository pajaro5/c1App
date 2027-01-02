/**
 * H-503 · normalización de `Creative` (`/app/writing/creative`): producción
 * creativa semanal (CU-33/CU-15; lectura-escritura.md §4.2–4.3).
 *
 * La pantalla muestra la consigna semanal (sin el pasaje del libro), los 3–5
 * marcos C-07 obligatorios (plan H-502 + due SRS), el borrador con autosave,
 * la evaluación H-411 semanal (4 bandas, sin autoevaluación ni Result H-411) y
 * el feedback por chunk (Good/Easy/Hard/Again). El texto del libro nunca llega
 * a esta UI ni a URLs/logs; `?/save`/`?/submit` los gestiona el servidor.
 */
import { normalizeWritingGuide } from '$lib/client/writing-guide';

export type CreativeState =
  | 'no_chapter'
  | 'not_authorized'
  | 'chunks_unavailable'
  | 'generating'
  | 'writing'
  | 'submitting'
  | 'evaluating'
  | 'feedback'
  | 'error';

export type CreativeCriterion =
  | 'content'
  | 'communicative_achievement'
  | 'organisation'
  | 'language';

export type CreativeRating = 'good' | 'easy' | 'hard' | 'absent';

export interface CreativePlanRef {
  structureId: string;
  chunkIds: string[];
  c1: { code: string; name: string } | null;
}

export interface CreativeRequiredChunk {
  id: string;
  frameId: string;
  frame: string;
  lemma: string;
  function: string;
  use: string[];
  register: string[];
  source: 'plan' | 'due' | 'new';
  state: string;
  example: string;
}

export interface CreativeTask {
  version: string;
  promptVersion: string;
  genre: string;
  taskText: string;
  reader: string;
  purpose: string;
  points: string[];
  wordCount: { min: number; max: number };
  chunkIds: string[];
  generatedAt: string;
}

export interface CreativeDraft {
  text: string;
  wordCount: number;
  savedAt: string;
  attemptId: string;
  evaluationId: string;
  submittedAt: string;
}

export interface CreativeEvaluation {
  evaluationId: string;
  status: string;
  bands: Record<CreativeCriterion, number | null> | null;
  lowConfidence: boolean;
  partial: boolean;
  canRetry: boolean;
  polling: boolean;
  /** H-317: inicio de la corrección (aviso de >2 min en curso). */
  createdAt: string;
}

export interface CreativeChunkFeedback {
  state: 'none' | 'pending' | 'ready' | 'error';
  confirmedAt: string;
  chunks: Array<{
    chunkId: string;
    rating: CreativeRating;
    feedback: string;
    example: string;
    /** H-311: feedback de phrasal verb (misma forma que un chunk). */
    kind?: 'phrasal_verb';
    verb?: string;
    meaning?: string;
  }>;
}

export interface CreativePhrasalVerb {
  id: string;
  senseId: string;
  verb: string;
  meaning: string;
  state: string;
  example: string;
}

export interface CreativeView {
  kind: 'creative';
  weekStart: string;
  state: CreativeState;
  genre: string;
  genreLabel: string;
  plan: CreativePlanRef | null;
  /** 56: el plan se saltó (H-502 `plan_skipped`); paso 3 con párrafos del género. */
  planSkipped: boolean;
  planGenreMismatch: boolean;
  /** H-315: guía + inicios de párrafo (solo práctica). */
  scaffolding: import('$lib/client/writing-guide').WritingGuideView | null;
  requiredChunks: CreativeRequiredChunk[];
  task: CreativeTask | null;
  taskPending: boolean;
  /** H-311: phrasal verbs ya practicados que pide la tarea (verb + meaning). */
  requiredPhrasalVerbs: CreativePhrasalVerb[];
  phrasalFeedback: CreativeChunkFeedback;
  draft: CreativeDraft;
  evaluation: CreativeEvaluation | null;
  chunkFeedback: CreativeChunkFeedback;
  upgradeHref: string;
  todayHref: string;
}

export const CREATIVE_CRITERIA: readonly CreativeCriterion[] = [
  'content',
  'communicative_achievement',
  'organisation',
  'language'
];

type Rec = Record<string, unknown>;

const GENRE_LABELS: Record<string, string> = {
  essay: 'Essay',
  email_letter: 'Email or letter',
  proposal: 'Proposal',
  report: 'Report',
  review: 'Review'
};
const STATES: readonly CreativeState[] = [
  'no_chapter',
  'not_authorized',
  'chunks_unavailable',
  'generating',
  'writing',
  'submitting',
  'evaluating',
  'feedback',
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

function normalizePlan(raw: unknown): CreativePlanRef | null {
  const obj = rec(raw);
  if (!obj) return null;
  const structureId = str(obj.structureId ?? obj.structure_id);
  const chunkIds = arr(obj.chunkIds ?? obj.chunk_ids)
    .map((entry) => str(entry))
    .filter(Boolean);
  if (!structureId && chunkIds.length === 0) return null;
  const c1Raw = rec(obj.c1);
  const c1Code = c1Raw ? str(c1Raw.code) : '';
  return {
    structureId,
    chunkIds,
    c1: c1Code ? { code: c1Code, name: c1Raw ? str(c1Raw.name) : '' } : null
  };
}

function normalizeRequiredChunk(raw: unknown): CreativeRequiredChunk | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = str(obj.id);
  if (!id) return null;
  const sourceRaw = str(obj.source);
  const source = sourceRaw === 'new' ? 'new' : sourceRaw === 'plan' ? 'plan' : 'due';
  return {
    id,
    frameId: str(obj.frameId ?? obj.frame_id),
    frame: str(obj.frame),
    lemma: str(obj.lemma),
    function: str(obj.function),
    use: stringList(obj.use),
    register: stringList(obj.register),
    source,
    state: str(obj.state),
    example: str(obj.example)
  };
}

function normalizeTask(raw: unknown): CreativeTask | null {
  const obj = rec(raw);
  if (!obj) return null;
  const taskText = str(obj.taskText ?? obj.task_text);
  if (!taskText) return null;
  const wordCountRaw = rec(obj.wordCount ?? obj.word_count);
  const min = num(wordCountRaw?.min) ?? 180;
  const max = num(wordCountRaw?.max) ?? 220;
  return {
    version: str(obj.version) || 'creative-task-v1',
    promptVersion: str(obj.promptVersion ?? obj.prompt_version),
    genre: str(obj.genre),
    taskText,
    reader: str(obj.reader),
    purpose: str(obj.purpose),
    points: stringList(obj.points),
    wordCount: { min: Math.trunc(min), max: Math.trunc(max) },
    chunkIds: arr(obj.chunkIds ?? obj.chunk_ids)
      .map((entry) => str(entry))
      .filter(Boolean),
    generatedAt: str(obj.generatedAt ?? obj.generated_at)
  };
}

function normalizeDraft(raw: unknown): CreativeDraft {
  const obj = rec(raw) ?? {};
  return {
    text: typeof obj.text === 'string' ? obj.text : '',
    wordCount: num(obj.wordCount ?? obj.word_count) ?? 0,
    savedAt: str(obj.savedAt ?? obj.saved_at),
    attemptId: str(obj.attemptId ?? obj.attempt_id),
    evaluationId: str(obj.evaluationId ?? obj.evaluation_id),
    submittedAt: str(obj.submittedAt ?? obj.submitted_at)
  };
}

function normalizeBands(
  raw: unknown
): Record<CreativeCriterion, number | null> | null {
  if (Array.isArray(raw)) {
    const out: Record<CreativeCriterion, number | null> = {
      content: null,
      communicative_achievement: null,
      organisation: null,
      language: null
    };
    let found = false;
    for (const entry of raw) {
      const obj = rec(entry);
      if (!obj) continue;
      const criterion = str(obj.criterion ?? obj.code) as CreativeCriterion;
      if (!CREATIVE_CRITERIA.includes(criterion)) continue;
      out[criterion] = num(obj.band ?? obj.value);
      found = true;
    }
    return found ? out : null;
  }
  const obj = rec(raw);
  if (!obj) return null;
  return {
    content: num(obj.content),
    communicative_achievement: num(obj.communicative_achievement),
    organisation: num(obj.organisation),
    language: num(obj.language)
  };
}

function normalizeEvaluation(raw: unknown): CreativeEvaluation | null {
  const obj = rec(raw);
  if (!obj) return null;
  return {
    evaluationId: str(obj.evaluationId ?? obj.evaluation_id ?? obj.id),
    status: str(obj.status),
    bands: normalizeBands(obj.bands),
    lowConfidence: bool(obj.lowConfidence ?? obj.low_confidence) === true,
    partial: bool(obj.partial) === true,
    canRetry: bool(obj.canRetry ?? obj.can_retry) === true,
    polling: bool(obj.polling) === true,
    createdAt: str(obj.createdAt ?? obj.created_at)
  };
}

function normalizeChunkFeedback(raw: unknown): CreativeChunkFeedback {
  const obj = rec(raw) ?? {};
  const stateRaw = str(obj.state);
  const state: CreativeChunkFeedback['state'] =
    stateRaw === 'pending' || stateRaw === 'ready' || stateRaw === 'error' ? stateRaw : 'none';
  const chunks = arr(obj.chunks)
    .map((entry) => {
      const chunk = rec(entry);
      if (!chunk) return null;
      const chunkId = str(chunk.chunkId ?? chunk.chunk_id);
      if (!chunkId) return null;
      const ratingRaw = str(chunk.rating).toLowerCase();
      const rating: CreativeRating =
        ratingRaw === 'good' || ratingRaw === 'easy' || ratingRaw === 'hard'
          ? ratingRaw
          : 'absent';
      const kind = str(chunk.kind);
      return {
        chunkId,
        rating,
        feedback: str(chunk.feedback),
        example: str(chunk.example),
        ...(kind === 'phrasal_verb'
          ? {
              kind: 'phrasal_verb' as const,
              verb: str(chunk.verb),
              meaning: str(chunk.meaning)
            }
          : {})
      };
    })
    .filter((entry): entry is CreativeChunkFeedback['chunks'][number] => entry !== null);
  return {
    state,
    confirmedAt: str(obj.confirmedAt ?? obj.confirmed_at),
    chunks
  };
}

function normalizePhrasalVerbs(raw: unknown): CreativePhrasalVerb[] {
  return arr(raw)
    .map((entry) => {
      const pv = rec(entry);
      if (!pv) return null;
      const id = str(pv.id);
      const verb = str(pv.verb);
      if (!id || !verb) return null;
      return {
        id,
        senseId: str(pv.senseId ?? pv.sense_id),
        verb,
        meaning: str(pv.meaning),
        state: str(pv.state),
        example: str(pv.example)
      };
    })
    .filter((entry): entry is CreativePhrasalVerb => entry !== null);
}

export function normalizeCreative(data: unknown): CreativeView {
  const root = rec(data) ?? {};
  const source = rec(root.creative) ?? root;
  const genre = str(source.genre);
  const stateRaw = str(source.state);
  const state: CreativeState =
    stateRaw && (STATES as readonly string[]).includes(stateRaw)
      ? (stateRaw as CreativeState)
      : 'writing';
  return {
    kind: 'creative',
    weekStart: str(source.weekStart ?? source.week_start),
    state,
    genre,
    genreLabel:
      str(source.genreLabel ?? source.genre_label) || GENRE_LABELS[genre] || genre,
    plan: normalizePlan(source.plan),
    planSkipped: bool(source.planSkipped ?? source.plan_skipped) === true,
    planGenreMismatch:
      bool(source.planGenreMismatch ?? source.plan_genre_mismatch) === true ||
      bool(rec(source.plan)?.genreMismatch) === true,
    scaffolding: normalizeWritingGuide(source.scaffolding ?? null),
    requiredChunks: arr(source.requiredChunks ?? source.required_chunks)
      .map(normalizeRequiredChunk)
      .filter((entry): entry is CreativeRequiredChunk => entry !== null),
    task: normalizeTask(source.task),
    taskPending: bool(source.taskPending ?? source.task_pending) === true,
    requiredPhrasalVerbs: normalizePhrasalVerbs(
      source.requiredPhrasalVerbs ?? source.required_phrasal_verbs
    ),
    phrasalFeedback: normalizeChunkFeedback(
      source.phrasalFeedback ?? source.phrasal_feedback
    ),
    draft: normalizeDraft(source.draft),
    evaluation: normalizeEvaluation(source.evaluation),
    chunkFeedback: normalizeChunkFeedback(source.chunkFeedback ?? source.chunk_feedback),
    upgradeHref:
      str(source.upgradeHref ?? source.upgrade_href) || '/app/writing/upgrade',
    todayHref: str(source.todayHref ?? source.today_href) || '/app'
  };
}
