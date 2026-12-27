/**
 * H-403 · normalización de `PlacementSpeaking` (`/app/placement/speaking`).
 *
 * Contrato `placement.md` §8: consentimiento `voice_recording` antes de grabar;
 * 3 clips (PS-2 long turn + 2 PS-4), revisión local y `?/submit` multipart;
 * evaluación asíncrona (H-412 + H-410) con bandas S.GR/S.LR/S.DM/S.PRON;
 * skip 5a sin micrófono; cierre de bloque 3 y CTA a H-404. Sin transcripción,
 * audio ni texto del alumno en el load; audio solo dueño y nunca al LLM.
 */
export const SPEAKING_CRITERIA = ['S.GR', 'S.LR', 'S.DM', 'S.PRON'] as const;
export type SpeakingCriterion = (typeof SPEAKING_CRITERIA)[number];

export type PlacementSpeakingState =
  | 'consent'
  | 'record'
  | 'review'
  | 'submitting'
  | 'pending'
  | 'feedback'
  | 'not_authorized'
  | 'no_mic'
  | 'error';

export type SpeakingTaskKey = 'long_turn' | 'part4_1' | 'part4_2';

export interface SpeakingPicture {
  id: string;
  description: string;
  imageUrl: string | null;
}

export interface SpeakingTask {
  key: SpeakingTaskKey;
  kind: 'long_turn' | 'part4';
  title: string;
  prompt: string;
  instructions: string;
  pictures: SpeakingPicture[];
  questions: string[];
  seconds: number;
}

export interface SpeakingBand {
  criterion: SpeakingCriterion;
  band: number | null;
  noEvidence: boolean;
}

export interface SpeakingEvaluationView {
  id: string | null;
  status: 'queued' | 'running' | 'completed' | 'partial' | 'pending' | 'not_authorized';
  bands: SpeakingBand[];
  partial: boolean;
  pronMissing: boolean;
  lowConfidence: boolean;
  canRetry: boolean;
  polling: boolean;
}

export interface PlacementSpeakingView {
  state: 'consent' | 'record' | 'pending' | 'feedback' | 'not_authorized' | 'no_mic' | 'error';
  consentActive: boolean;
  consentHref: string;
  tasks: SpeakingTask[];
  evaluation: SpeakingEvaluationView | null;
  block3Saved: boolean;
  continueHref: string | null;
  error: string | null;
}

type Rec = Record<string, unknown>;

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
function pickState(value: unknown): PlacementSpeakingView['state'] | null {
  const valueStr = str(value);
  if (!valueStr) return null;
  if (
    valueStr === 'consent' ||
    valueStr === 'record' ||
    valueStr === 'pending' ||
    valueStr === 'feedback' ||
    valueStr === 'not_authorized' ||
    valueStr === 'no_mic' ||
    valueStr === 'error'
  ) {
    return valueStr;
  }
  if (valueStr === 'completed' || valueStr === 'partial') return 'feedback';
  if (valueStr === 'queued' || valueStr === 'running') return 'pending';
  return null;
}

function taskKey(raw: unknown, index: number): SpeakingTaskKey {
  const value = str(raw);
  if (value === 'long_turn' || value === 'part4_1' || value === 'part4_2') return value;
  return index === 0 ? 'long_turn' : index === 1 ? 'part4_1' : 'part4_2';
}

function picturesFrom(raw: unknown): SpeakingPicture[] {
  const out: SpeakingPicture[] = [];
  for (const entry of arr(raw)) {
    if (typeof entry === 'string') {
      const description = entry.trim();
      if (description) out.push({ id: description, description, imageUrl: null });
      continue;
    }
    const obj = rec(entry);
    if (!obj) continue;
    const description = str(obj.description ?? obj.alt ?? obj.caption) ?? '';
    const imageUrl = str(obj.imageUrl ?? obj.image_url ?? obj.url);
    if (!description && !imageUrl) continue;
    out.push({
      id: str(obj.id) ?? imageUrl ?? description,
      description,
      imageUrl
    });
  }
  return out;
}

function tasksFrom(raw: unknown): SpeakingTask[] {
  const out: SpeakingTask[] = [];
  arr(raw).forEach((entry, index) => {
    const obj = rec(entry);
    if (!obj) return;
    const key = taskKey(obj.key ?? obj.id, index);
    const kind = key === 'long_turn' ? 'long_turn' : 'part4';
    out.push({
      key,
      kind,
      title: str(obj.title) ?? key,
      prompt: str(obj.prompt) ?? '',
      instructions: str(obj.instructions) ?? '',
      pictures: picturesFrom(obj.pictures),
      questions: arr(obj.questions).map((question) => str(question) ?? '').filter(Boolean),
      seconds: Math.max(1, Math.trunc(num(obj.seconds ?? obj.maxSeconds) ?? 60))
    });
  });
  return out.sort((a, b) => {
    const order: Record<SpeakingTaskKey, number> = { long_turn: 0, part4_1: 1, part4_2: 2 };
    return order[a.key] - order[b.key];
  });
}

function criterionOf(value: unknown): SpeakingCriterion | null {
  const raw = str(value)?.toUpperCase().replace(/[-_\s]+/g, '.');
  if (!raw) return null;
  if (raw === 'S.GR' || raw === 'GR' || raw === 'GRAMMATICAL RESOURCE') return 'S.GR';
  if (raw === 'S.LR' || raw === 'LR' || raw === 'LEXICAL RESOURCE') return 'S.LR';
  if (raw === 'S.DM' || raw === 'DM' || raw === 'DISCOURSE MANAGEMENT') return 'S.DM';
  if (raw === 'S.PRON' || raw === 'PRON' || raw === 'PRONUNCIATION') return 'S.PRON';
  return null;
}

function bandsFrom(raw: unknown): SpeakingBand[] {
  const byCriterion = new Map<SpeakingCriterion, number | null>();
  if (Array.isArray(raw)) {
    for (const entry of arr(raw)) {
      const obj = rec(entry);
      if (!obj) continue;
      const criterion = criterionOf(obj.criterion ?? obj.code ?? obj.name);
      if (!criterion) continue;
      const value = num(obj.band ?? obj.value ?? obj.score);
      byCriterion.set(
        criterion,
        value !== null ? Math.max(0, Math.min(5, Math.round(value))) : null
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
        byCriterion.set(
          criterion,
          parsed !== null ? Math.max(0, Math.min(5, Math.round(parsed))) : null
        );
      }
    }
  }
  return SPEAKING_CRITERIA.map((criterion) => {
    const band = byCriterion.has(criterion) ? (byCriterion.get(criterion) ?? null) : null;
    return { criterion, band, noEvidence: band === null };
  });
}

export function normalizePlacementSpeaking(data: unknown): PlacementSpeakingView {
  const root = rec(data) ?? {};
  const source = rec(root.placementSpeaking) ?? rec(root.speaking) ?? root;
  const consent = rec(source.consent);
  const evaluationRaw = rec(source.evaluation);
  let state: PlacementSpeakingView['state'] =
    pickState(source.state ?? source.status) ?? pickState(evaluationRaw?.status) ?? 'record';

  const error = str(source.error ?? root.error);
  if (error && state === 'record') state = 'error';

  const consentActive =
    bool(consent?.active ?? consent?.granted ?? source.consentActive ?? root.consentActive) ??
    state !== 'consent';
  if (!consentActive && state === 'record') state = 'consent';
  if (consentActive && state === 'consent') state = 'record';

  const evaluationStatusRaw = str(evaluationRaw?.status) ?? '';
  const evaluationStatus: SpeakingEvaluationView['status'] =
    evaluationStatusRaw === 'queued' ||
    evaluationStatusRaw === 'running' ||
    evaluationStatusRaw === 'completed' ||
    evaluationStatusRaw === 'partial' ||
    evaluationStatusRaw === 'pending' ||
    evaluationStatusRaw === 'not_authorized'
      ? evaluationStatusRaw
      : state === 'feedback'
        ? 'completed'
        : state === 'not_authorized'
          ? 'not_authorized'
          : 'queued';

  const bands = bandsFrom(evaluationRaw?.bands ?? source.bands);
  const pronMissing =
    bool(evaluationRaw?.pronMissing ?? evaluationRaw?.pron_missing) === true ||
    (evaluationStatus === 'partial' && bands.find((band) => band.criterion === 'S.PRON')?.band === null);
  const partial =
    bool(evaluationRaw?.partial ?? source.partial) === true ||
    evaluationStatus === 'partial' ||
    state === 'feedback' && bands.some((band) => band.noEvidence);
  const lowConfidence =
    bool(evaluationRaw?.lowConfidence ?? evaluationRaw?.low_confidence ?? source.lowConfidence) === true;
  const polling =
    bool(evaluationRaw?.polling ?? source.polling) ?? state === 'pending';
  const canRetry =
    bool(
      evaluationRaw?.canRetry ??
        evaluationRaw?.can_retry ??
        evaluationRaw?.retryable ??
        source.canRetry ??
        source.retryable
    ) ??
    (state === 'not_authorized' ||
      (state === 'feedback' && partial) ||
      (state === 'pending' && evaluationStatus === 'pending'));

  const evaluation: SpeakingEvaluationView | null =
    evaluationRaw ||
    ['pending', 'feedback', 'not_authorized'].includes(state)
      ? {
          id: str(evaluationRaw?.id ?? evaluationRaw?.evaluationId ?? source.evaluationId),
          status: evaluationStatus,
          bands,
          partial,
          pronMissing,
          lowConfidence,
          canRetry,
          polling
        }
      : null;

  return {
    state,
    consentActive,
    consentHref: str(consent?.href ?? source.consentHref) ?? '/account',
    tasks: tasksFrom(source.tasks),
    evaluation,
    block3Saved: bool(source.block3Saved ?? source.block3_saved ?? root.block3Saved) === true,
    continueHref:
      str(source.continueHref ?? source.continue_href ?? root.continueHref) ??
      (state === 'pending' || state === 'feedback' || state === 'not_authorized' || state === 'no_mic'
        ? '/app/placement/result'
        : null),
    error
  };
}
