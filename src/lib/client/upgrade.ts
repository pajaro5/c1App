/**
 * H-504 · normalización de `Upgrade` (`/app/writing/upgrade`): pasada de
 * mejora (CU-44; lectura-escritura.md §4.4). Muestra 3 frases del borrador con
 * un rasgo C1 + marco y un ejemplo de OTRO contenido; nunca una frase reescrita
 * del alumno. Pistas máx. 2; descartar/regenerar; v2 con autosave; comparación
 * v1→v2 (rasgos, métricas, bandas). Sin tutor/pass/fail; sin texto del libro.
 */
export type UpgradeState =
  | 'pending'
  | 'not_authorized'
  | 'ready'
  | 'insufficient'
  | 'submitted'
  | 'comparing'
  | 'error';

export type UpgradeCriterion =
  | 'content'
  | 'communicative_achievement'
  | 'organisation'
  | 'language';

export type UpgradeBands = Record<UpgradeCriterion, number | null>;

export interface UpgradeFeature {
  type: 'frame' | 'structure';
  code: string;
  name: string;
  frame: string;
}

export interface UpgradeHint {
  text: string;
  example: string;
}

export interface UpgradeSuggestion {
  id: string;
  sentence: string;
  start: number | null;
  end: number | null;
  feature: UpgradeFeature;
  example: string;
  hint: string;
  why: string;
  hints: UpgradeHint[];
  hintCount: number;
  maxHints: number;
  dismissed: boolean;
  target: boolean;
}

export interface UpgradeVersion {
  text: string;
  evaluationId: string;
  status: string;
  createdAt: string;
  bands: UpgradeBands | null;
  lowConfidence: boolean;
}

export interface UpgradeTargetFeature {
  code: string;
  name: string;
  type: string;
  v1: boolean | null;
  v2: boolean | null;
  pending: boolean;
}

export interface UpgradeMetrics {
  words: number;
  sentences: number;
  avgSentenceLength: number;
  longSentencePct: number;
  contentLemmaDiversity: number;
}

export interface UpgradeComparison {
  targetFeatures: UpgradeTargetFeature[];
  metrics: { v1: UpgradeMetrics | null; v2: UpgradeMetrics | null };
  bands: { v1: UpgradeBands | null; v2: UpgradeBands | null };
  lowConfidence: boolean;
}

export interface UpgradeView {
  kind: 'upgrade';
  state: UpgradeState;
  weekStart: string;
  genre: string;
  taskText: string;
  v1: UpgradeVersion;
  suggestions: UpgradeSuggestion[];
  v2: UpgradeVersion | null;
  comparison: UpgradeComparison | null;
  retryable: boolean;
  todayHref: string;
  creativeHref: string;
}

export const UPGRADE_CRITERIA: readonly UpgradeCriterion[] = [
  'content',
  'communicative_achievement',
  'organisation',
  'language'
];

type Rec = Record<string, unknown>;

const STATES: readonly UpgradeState[] = [
  'pending',
  'not_authorized',
  'ready',
  'insufficient',
  'submitted',
  'comparing',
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

function normalizeBands(raw: unknown): UpgradeBands | null {
  const obj = rec(raw);
  if (!obj) return null;
  return {
    content: num(obj.content),
    communicative_achievement: num(obj.communicative_achievement),
    organisation: num(obj.organisation),
    language: num(obj.language)
  };
}

function normalizeFeature(raw: unknown): UpgradeFeature {
  const obj = rec(raw) ?? {};
  return {
    type: str(obj.type) === 'structure' ? 'structure' : 'frame',
    code: str(obj.code),
    name: str(obj.name),
    frame: str(obj.frame)
  };
}

function normalizeSuggestion(raw: unknown): UpgradeSuggestion | null {
  const obj = rec(raw);
  if (!obj) return null;
  const id = str(obj.id);
  if (!id) return null;
  const hints = arr(obj.hints)
    .map((entry) => {
      const hint = rec(entry);
      if (!hint) return null;
      return { text: str(hint.text), example: str(hint.example) };
    })
    .filter((entry): entry is UpgradeHint => entry !== null);
  const hintCountRaw = num(obj.hintCount ?? obj.hint_count);
  const maxRaw = num(obj.maxHints ?? obj.max_hints);
  return {
    id,
    sentence: str(obj.sentence),
    start: num(obj.start),
    end: num(obj.end),
    feature: normalizeFeature(obj.feature),
    example: str(obj.example),
    hint: str(obj.hint),
    why: str(obj.why),
    hints,
    hintCount: hintCountRaw ?? hints.length,
    maxHints: maxRaw !== null ? Math.max(0, Math.trunc(maxRaw)) : 2,
    dismissed: bool(obj.dismissed) === true,
    target: bool(obj.target) === true
  };
}

function normalizeVersion(raw: unknown): UpgradeVersion | null {
  const obj = rec(raw);
  if (!obj) return null;
  return {
    text: typeof obj.text === 'string' ? obj.text : '',
    evaluationId: str(obj.evaluationId ?? obj.evaluation_id),
    status: str(obj.status),
    createdAt: str(obj.createdAt ?? obj.created_at),
    bands: normalizeBands(obj.bands),
    lowConfidence: bool(obj.lowConfidence ?? obj.low_confidence) === true
  };
}

function normalizeTargetFeature(raw: unknown): UpgradeTargetFeature | null {
  const obj = rec(raw);
  if (!obj) return null;
  const code = str(obj.code ?? obj.featureCode ?? obj.feature_code);
  if (!code) return null;
  return {
    code,
    name: str(obj.name ?? obj.featureName ?? obj.feature_name) || code,
    type: str(obj.type) || 'frame',
    v1: bool(obj.v1 ?? obj.inV1 ?? obj.in_v1),
    v2: bool(obj.v2 ?? obj.inV2 ?? obj.in_v2),
    pending: bool(obj.pending) === true
  };
}

function normalizeMetrics(raw: unknown): UpgradeMetrics | null {
  const obj = rec(raw);
  if (!obj) return null;
  return {
    words: num(obj.words) ?? 0,
    sentences: num(obj.sentences) ?? 0,
    avgSentenceLength: num(obj.avgSentenceLength ?? obj.avg_sentence_length) ?? 0,
    longSentencePct: num(obj.longSentencePct ?? obj.long_sentence_pct) ?? 0,
    contentLemmaDiversity:
      num(obj.contentLemmaDiversity ?? obj.content_lemma_diversity) ?? 0
  };
}

function normalizeComparison(raw: unknown): UpgradeComparison | null {
  const obj = rec(raw);
  if (!obj) return null;
  const metrics = rec(obj.metrics);
  const bands = rec(obj.bands);
  const lowRaw = obj.lowConfidence ?? obj.low_confidence;
  const lowObj = rec(lowRaw);
  return {
    targetFeatures: arr(obj.targetFeatures ?? obj.target_features)
      .map(normalizeTargetFeature)
      .filter((entry): entry is UpgradeTargetFeature => entry !== null),
    metrics: {
      v1: normalizeMetrics(metrics?.v1),
      v2: normalizeMetrics(metrics?.v2)
    },
    bands: {
      v1: normalizeBands(bands?.v1),
      v2: normalizeBands(bands?.v2)
    },
    lowConfidence:
      bool(lowRaw) === true ||
      bool(lowObj?.v1) === true ||
      bool(lowObj?.v2) === true
  };
}

export function normalizeUpgrade(data: unknown): UpgradeView {
  const root = rec(data) ?? {};
  const source = rec(root.upgrade) ?? root;
  const stateRaw = str(source.state);
  const state: UpgradeState =
    stateRaw && (STATES as readonly string[]).includes(stateRaw)
      ? (stateRaw as UpgradeState)
      : 'ready';
  const v1Raw = normalizeVersion(source.v1);
  const v1: UpgradeVersion = v1Raw ?? {
    text: '',
    evaluationId: '',
    status: '',
    createdAt: '',
    bands: null,
    lowConfidence: false
  };
  return {
    kind: 'upgrade',
    state,
    weekStart: str(source.weekStart ?? source.week_start),
    genre: str(source.genre),
    taskText: str(source.taskText ?? source.task_text),
    v1,
    suggestions: arr(source.suggestions)
      .map(normalizeSuggestion)
      .filter((entry): entry is UpgradeSuggestion => entry !== null),
    v2: normalizeVersion(source.v2),
    comparison: normalizeComparison(source.comparison),
    retryable: bool(source.retryable) === true,
    todayHref: str(source.todayHref ?? source.today_href) || '/app/today',
    creativeHref:
      str(source.creativeHref ?? source.creative_href) || '/app/writing/creative'
  };
}
