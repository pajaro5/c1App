/**
 * H-411 · normalización de la UI de Writing (entrega y resultado/feedback).
 *
 * El contrato de load lo publica auth-dev; aquí se toleran alias razonables
 * para no acoplar la UI a un nombre concreto. Las citas se convierten siempre
 * a offsets JS `[start, end)` sobre el texto del dueño para resaltar
 * `text.slice(start, end)`. Sin texto/citas en URL, logs ni `data-*`.
 */
import {
  WRITING_CRITERIA,
  type WritingCriterionCode,
  type WritingCriterionFeedback,
  type WritingEvaluationStatus,
  type WritingFeedbackView,
  type WritingImprovement,
  type WritingQuote,
  type WritingResultView,
  type WritingRewriteComparison,
  type WritingRewriteView,
  type WritingStrength,
  type WritingSubmitView
} from '$lib/components/writing/types';
import type { WritingPriority } from '$lib/shared/writing-priorities';

type Rec = Record<string, unknown>;

const STATUSES: readonly WritingEvaluationStatus[] = [
  'queued',
  'running',
  'completed',
  'partial',
  'pending',
  'not_authorized',
  'changed',
  'empty',
  'error'
];
const FEEDBACK_STATUSES: readonly WritingEvaluationStatus[] = ['completed', 'partial', 'changed'];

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
function consentOf(...values: unknown[]): boolean {
  for (const value of values) {
    const b = bool(value);
    if (b !== null) return b;
    const s = str(value)?.toLowerCase();
    if (s === 'granted' || s === 'on' || s === 'yes') return true;
    if (s === 'missing' || s === 'off' || s === 'no' || s === 'declined') return false;
  }
  return true;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const s = str(value);
  if (s && (allowed as readonly string[]).includes(s)) return s as T;
  return fallback;
}

export function isWritingCriterion(value: string): value is WritingCriterionCode {
  return (WRITING_CRITERIA as readonly string[]).includes(value);
}

export function criterionCode(value: unknown): WritingCriterionCode | null {
  const s = str(value)?.toLowerCase().replace(/[-\s]+/g, '_');
  if (!s) return null;
  if (isWritingCriterion(s)) return s;
  if (s === 'communicativeachievement' || s === 'communicative' || s === 'achievement') {
    return 'communicative_achievement';
  }
  if (s === 'organization' || s === 'org') return 'organisation';
  if (s === 'content_relevance' || s === 'task' || s === 'task_achievement') return 'content';
  if (s === 'language_resources' || s === 'lexis' || s === 'grammar') return 'language';
  return null;
}

/** Palabras del texto (tokens separados por espacios; el vacío cuenta 0). */
export function writingWordCount(text: string): number {
  return text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length;
}

export function wordCountHint(
  text: string,
  minWords: number,
  maxWords: number
): { words: number; hint: 'below' | 'within' | 'above' | 'empty' } {
  const words = writingWordCount(text);
  if (words === 0) return { words, hint: 'empty' };
  if (words < minWords) return { words, hint: 'below' };
  if (words > maxWords) return { words, hint: 'above' };
  return { words, hint: 'within' };
}

export function normalizeWritingSubmit(data: unknown, formError?: string | null): WritingSubmitView {
  const root = rec(data) ?? {};
  const writing = rec(root.writing) ?? root;
  const task = rec(writing.task) ?? rec(root.task) ?? {};
  const minWords = Math.max(1, Math.trunc(num(task.minWords ?? writing.minWords ?? root.minWords) ?? 150));
  const maxWords = Math.max(
    minWords,
    Math.trunc(num(task.maxWords ?? writing.maxWords ?? root.maxWords) ?? 180)
  );
  const consent = consentOf(
    writing.consent,
    writing.llmTransfer,
    writing.consentGranted,
    root.consent,
    root.llmTransfer,
    root.consentGranted
  );
  const stateRaw = oneOf(
    writing.state ?? writing.writingState ?? root.writingState ?? root.state,
    ['idle', 'not_authorized', 'error'] as const,
    'idle'
  );
  const error = str(formError) ?? str(writing.error ?? root.writingError ?? root.error);
  return {
    taskTitle: str(task.title ?? task.label ?? task.name ?? writing.taskTitle ?? root.taskTitle) ?? 'Writing',
    taskPrompt: str(
      task.prompt ?? task.instructions ?? task.text ?? writing.taskPrompt ?? root.taskPrompt ?? writing.prompt ?? root.prompt
    ) ?? '',
    minWords,
    maxWords,
    attemptId: str(writing.attemptId ?? root.attemptId) ?? '',
    text: str(writing.text ?? writing.draft ?? writing.answer ?? root.text ?? root.draft) ?? '',
    consent,
    state: error ? 'error' : stateRaw,
    error
  };
}

function clampOffset(value: number, length: number): number {
  return Math.max(0, Math.min(length, Math.trunc(value)));
}

function locateQuote(text: string, raw: string, ordinal: number): WritingQuote | null {
  const needle = raw.trim();
  if (!needle) return null;
  let from = 0;
  if (ordinal > 0) {
    const first = text.indexOf(needle);
    if (first < 0) return null;
    from = first + 1;
  }
  const start = text.indexOf(needle, from);
  if (start < 0) return null;
  return { start, end: start + needle.length, text: text.slice(start, start + needle.length) };
}

function quoteFromObject(obj: Rec, text: string, ordinal: number): WritingQuote | null {
  const rawText = str(obj.quote ?? obj.text ?? obj.snippet ?? obj.quoteText ?? obj.excerpt);
  const rawStart = num(obj.start ?? obj.quoteStart ?? obj.startOffset ?? obj.from);
  const rawEnd = num(obj.end ?? obj.quoteEnd ?? obj.endOffset ?? obj.to);
  if (rawStart !== null && rawEnd !== null) {
    let start = Math.trunc(rawStart);
    let end = Math.trunc(rawEnd);
    if (start > end) [start, end] = [end, start];
    if (text.length > 0) {
      start = clampOffset(start, text.length);
      end = clampOffset(end, text.length);
      if (end > start) {
        return { start, end, text: text.slice(start, end) };
      }
      return null;
    }
    if (rawText) return { start, end, text: rawText };
    return null;
  }
  if (rawText && text.length > 0) {
    const located = locateQuote(text, rawText, ordinal);
    if (located) return located;
  }
  return null;
}

function quotesFrom(source: Rec | null, text: string): WritingQuote[] {
  if (!source) return [];
  const candidates: unknown[] = [];
  for (const key of ['quotes', 'evidence', 'citations', 'quoteList', 'cites']) {
    if (Array.isArray(source[key])) candidates.push(...arr(source[key]));
    else if (rec(source[key])) candidates.push(source[key]);
    else if (typeof source[key] === 'string') candidates.push(source[key]);
  }
  if (source.quote !== undefined) candidates.push(source.quote);
  if (source.citation !== undefined) candidates.push(source.citation);
  if (source.quoteStart !== undefined || source.start !== undefined) candidates.push(source);
  const seen = new Set<string>();
  const quotes: WritingQuote[] = [];
  candidates.forEach((candidate, index) => {
    let quote: WritingQuote | null = null;
    if (typeof candidate === 'string') {
      quote = locateQuote(text, candidate, index);
    } else {
      const obj = rec(candidate);
      if (obj) quote = quoteFromObject(obj, text, index);
    }
    if (!quote) return;
    const key = `${quote.start}:${quote.end}`;
    if (seen.has(key)) return;
    seen.add(key);
    quotes.push(quote);
  });
  return quotes.sort((a, b) => a.start - b.start || a.end - b.end);
}

function bandOf(value: unknown, min = 0, max = 5): number | null {
  const n = num(rec(value)?.band ?? rec(value)?.value ?? rec(value)?.score ?? value);
  if (n === null) return null;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function normalizeSelfMap(raw: unknown): Partial<Record<WritingCriterionCode, number>> {
  const out: Partial<Record<WritingCriterionCode, number>> = {};
  const direct = rec(raw);
  if (direct) {
    const maybeBands = rec(direct.bands ?? direct.selfAssessment ?? direct.self);
    const source = maybeBands ?? direct;
    for (const code of WRITING_CRITERIA) {
      const value = bandOf(source[code]);
      if (value !== null) out[code] = value;
    }
    return out;
  }
  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => {
      const obj = rec(entry);
      if (obj) {
        const code = criterionCode(obj.criterion ?? obj.code ?? obj.name);
        const value = bandOf(obj.band ?? obj.value ?? obj.selfBand);
        if (code && value !== null) out[code] = value;
      } else {
        const value = bandOf(entry);
        const code = WRITING_CRITERIA[index];
        if (code && value !== null) out[code] = value;
      }
    });
  }
  return out;
}

function normalizeDescriptors(raw: unknown): Record<number, string> | null {
  const record = rec(raw);
  const list = Array.isArray(raw) ? raw : null;
  const out: Record<number, string> = {};
  if (record) {
    for (let band = 0; band <= 5; band += 1) {
      const label = str(record[String(band)] ?? record[band]);
      if (label) out[band] = label;
    }
  }
  if (list) {
    list.forEach((entry, index) => {
      const label = str(entry) ?? str(rec(entry)?.label ?? rec(entry)?.text ?? rec(entry)?.descriptor);
      if (label) out[index] = label;
    });
  }
  return Object.keys(out).length > 0 ? out : null;
}

function rawCriteria(source: Rec | null): unknown[] {
  if (!source) return [];
  const list = source.criteria ?? source.bands ?? source.criterionFeedback;
  if (Array.isArray(list)) return list;
  const map = rec(list);
  if (map) {
    return Object.entries(map).map(([key, value]) => {
      const obj = rec(value);
      return obj ? { code: key, ...obj } : { code: key, band: value };
    });
  }
  return [];
}

function normalizeCriteria(
  source: Rec | null,
  text: string,
  selfMap: Partial<Record<WritingCriterionCode, number>>
): WritingCriterionFeedback[] {
  const raw = rawCriteria(source);
  const byCode = new Map<WritingCriterionCode, Rec>();
  for (const entry of raw) {
    const obj = rec(entry);
    if (!obj) continue;
    const code = criterionCode(obj.code ?? obj.criterion ?? obj.name ?? obj.id);
    if (code) byCode.set(code, obj);
  }
  const bandsMap = rec(source?.bands ?? source?.bandByCriterion);
  return WRITING_CRITERIA.map((code) => {
    const obj = byCode.get(code) ?? null;
    const why = rec(obj?.why);
    const quotes = quotesFrom(obj, text);
    const rawBand =
      bandOf(obj?.band ?? obj?.finalBand ?? obj?.aiBand ?? obj?.bandFinal ?? obj?.score) ??
      bandOf(bandsMap?.[code]);
    // RN-10: sin evidencia válida —o con `shown:false`— no se muestra banda
    // (aunque el servidor la haya mandado); `partial`/aviso lo reflejan.
    const shown = bool(obj?.shown);
    const band = quotes.length > 0 && shown !== false ? rawBand : null;
    return {
      code,
      band,
      quotes,
      descriptor: str(
        why?.descriptor ??
          obj?.descriptor ??
          obj?.bandDescriptor ??
          obj?.bandLabel ??
          obj?.bandDescription
      ),
      reason: str(
        why?.reason ?? obj?.reason ?? obj?.explanation ?? source?.reason ?? source?.why
      ),
      nextStep: str(
        why?.nextStep ??
          why?.next_step ??
          obj?.nextStep ??
          obj?.next_step ??
          obj?.next ??
          obj?.improvement ??
          source?.nextStep ??
          source?.next_step
      ),
      nextBand: bandOf(why?.nextBand ?? why?.next_band ?? obj?.nextBand ?? obj?.next_band ?? obj?.nextBandValue),
      nextBandNextStep: str(why?.nextBandNextStep ?? why?.next_band_next_step ?? obj?.nextBandNextStep),
      selfBand: selfMap[code] ?? null
    };
  });
}

function normalizeStrength(source: Rec | null, text: string): WritingStrength | null {
  const raw =
    source?.strength ?? source?.whatWorked ?? source?.what_worked ?? source?.achievement ?? null;
  if (typeof raw === 'string') {
    const value = str(raw);
    return value ? { text: value, quotes: [] } : null;
  }
  const obj = rec(raw);
  if (!obj) return null;
  const value = str(
    obj.note ?? obj.text ?? obj.summary ?? obj.description ?? obj.whatWorked ?? obj.strength
  );
  if (!value) return null;
  return { text: value, quotes: quotesFrom(obj, text) };
}

function normalizeImprovements(source: Rec | null, text: string): WritingImprovement[] {
  const raw = source?.improvements ?? source?.improvement ?? source?.nextSteps ?? source?.next_steps ?? [];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: WritingImprovement[] = [];
  for (const entry of list) {
    if (out.length >= 2) break;
    if (typeof entry === 'string') {
      const value = str(entry);
      if (value) out.push({ text: value, frame: null, quotes: [] });
      continue;
    }
    const obj = rec(entry);
    if (!obj) continue;
    const value = str(obj.text ?? obj.suggestion ?? obj.description ?? obj.improvement ?? obj.tip);
    if (!value) continue;
    out.push({
      text: value,
      frame: str(obj.frame ?? obj.tryThis ?? obj.try_this ?? obj.frameText ?? obj.pattern ?? obj.model),
      quotes: quotesFrom(obj, text)
    });
  }
  return out;
}

function normalizePriorities(raw: unknown): WritingPriority[] {
  const out: WritingPriority[] = [];
  for (const entry of arr(raw)) {
    const obj = rec(entry);
    if (!obj) continue;
    const criterion = str(obj.criterion);
    const what = str(obj.what);
    const quote = str(obj.quote);
    const how = str(obj.how);
    if (
      !criterion ||
      !(WRITING_CRITERIA as readonly string[]).includes(criterion) ||
      !what ||
      !quote ||
      !how
    ) {
      continue;
    }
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

function bandsFrom(raw: unknown): Record<string, number | null> | null {
  const obj = rec(raw);
  if (!obj) return null;
  const out: Record<string, number | null> = {};
  for (const criterion of WRITING_CRITERIA) out[criterion] = num(obj[criterion]);
  return out;
}

function normalizeRewrite(raw: unknown): WritingRewriteView | null {
  const obj = rec(raw);
  if (!obj) return null;
  const stateRaw = str(obj.state);
  const state: WritingRewriteView['state'] =
    stateRaw === 'in_progress' || stateRaw === 'failed' || stateRaw === 'ready'
      ? stateRaw
      : 'failed';
  const comparisonRaw = rec(obj.comparison);
  let comparison: WritingRewriteComparison | null = null;
  if (comparisonRaw) {
    const bands = rec(comparisonRaw.bands);
    const low = rec(comparisonRaw.lowConfidence ?? comparisonRaw.low_confidence);
    comparison = {
      bands: {
        v1: bandsFrom(bands?.v1),
        v2: bandsFrom(bands?.v2)
      },
      lowConfidence: {
        v1: bool(low?.v1) === true,
        v2: bool(low?.v2) === true
      }
    };
  }
  return {
    baseEvaluationId: str(obj.baseEvaluationId ?? obj.base_evaluation_id) ?? '',
    state,
    v2Text: typeof obj.v2Text === 'string' ? obj.v2Text : '',
    v2EvaluationId: str(obj.v2EvaluationId ?? obj.v2_evaluation_id) ?? '',
    v2Status: str(obj.v2Status ?? obj.v2_status) ?? '',
    canRetry: bool(obj.canRetry ?? obj.can_retry) === true,
    createdAt: str(obj.createdAt ?? obj.created_at) ?? '',
    submittedAt: str(obj.submittedAt ?? obj.submitted_at) ?? '',
    comparison
  };
}

export function normalizeWritingResult(data: unknown, evaluationIdFallback = ''): WritingResultView {
  const root = rec(data) ?? {};
  const writing = rec(root.writing);
  const task = rec(root.task) ?? rec(writing?.task);
  const evaluation = rec(root.evaluation) ?? rec(root.result) ?? root;
  const feedbackRaw = rec(evaluation.feedback) ?? rec(root.feedback);
  const source = feedbackRaw ?? evaluation;
  const essayText =
    str(
      root.essayText ??
        root.text ??
        root.essay ??
        evaluation.essayText ??
        evaluation.text ??
        evaluation.essay ??
        writing?.text
    ) ?? '';
  const selfRaw =
    evaluation.selfAssessment ??
    evaluation.self_assessment ??
    root.selfAssessment ??
    root.self_assessment ??
    root.selfBands ??
    feedbackRaw?.selfAssessment;
  const selfMap = normalizeSelfMap(selfRaw);
  const selfAssessedRaw = bool(evaluation.selfAssessed ?? evaluation.self_assessed ?? root.selfAssessed);
  const selfComplete = WRITING_CRITERIA.every((code) => selfMap[code] !== undefined);
  const selfAssessed = selfAssessedRaw ?? selfComplete;

  let status = oneOf(
    evaluation.status ?? root.status ?? root.evaluationStatus,
    STATUSES,
    'empty'
  );
  if (!str(evaluation.status ?? root.status ?? root.evaluationStatus)) {
    if (str(root.error ?? evaluation.error)) status = 'error';
    else if (str(evaluation.id ?? evaluation.evaluationId ?? root.evaluationId) || essayText) status = 'completed';
    else status = 'empty';
  }
  if (status === 'error') {
    // Un error de carga no pinta feedback ni autoevaluación.
  }

  // H-316: placement y semanal muestran feedback directo (sin autoevaluación);
  // la práctica H-411 conserva la autoevaluación previa.
  const originRaw = str(root.origin ?? evaluation.origin);
  const origin: WritingResultView['origin'] =
    originRaw === 'placement' || originRaw === 'weekly' ? originRaw : 'practice';
  const autoFeedback = origin !== 'practice';
  const feedbackVisible = (selfAssessed || autoFeedback) && FEEDBACK_STATUSES.includes(status);
  const criteria = normalizeCriteria(source, essayText, selfMap);
  // H-613 · la banda mostrada de cada criterio sale de `evaluation.bands` (la
  // punta de versiones). El `output`/feedback original se conserva para
  // evidencia, strength, improvements y why; solo se superpone la banda final
  // (p. ej. changed 3→4 o panel_changed) sin tocar selfBand. En H-411 base no
  // viene `bands` y todo queda igual.
  const tipBands = rec(evaluation.bands) ?? rec(root.bands);
  if (tipBands) {
    for (const criterion of criteria) {
      const rawBand = tipBands[criterion.code] ?? tipBands[criterion.code as string];
      const band = typeof rawBand === 'number' ? rawBand : num(rawBand);
      if (band !== null) criterion.band = band;
    }
  }
  const anyNoEvidence = criteria.some((criterion) => criterion.quotes.length === 0);
  const rawImprovements = normalizeImprovements(source, essayText);
  const strength = normalizeStrength(source, essayText);
  const partial =
    status === 'partial' ||
    bool(evaluation.partial ?? feedbackRaw?.partial ?? root.partial) === true ||
    (feedbackVisible && anyNoEvidence);
  const feedback: WritingFeedbackView | null = feedbackVisible
    ? {
        strength,
        improvements: rawImprovements,
        criteria,
        partial
      }
    : null;

  const calibrationRec = rec(root.calibration);
  const calibrationLow =
    bool(
      root.calibrationLowConfidence ??
        root.calibration_low_confidence ??
        calibrationRec?.lowConfidence ??
        calibrationRec?.low_confidence
    ) ?? false;
  const dispersionLow = bool(evaluation.lowConfidence ?? evaluation.low_confidence ?? feedbackRaw?.lowConfidence);
  const rawLow = bool(evaluation.lowConfidence ?? evaluation.low_confidence ?? root.lowConfidence ?? root.low_confidence);
  const lowConfidence = feedbackVisible && (rawLow ?? (dispersionLow === true || calibrationLow));
  let lowSource = oneOf(
    evaluation.lowConfidenceSource ??
      evaluation.low_confidence_source ??
      root.lowConfidenceSource ??
      root.low_confidence_source ??
      feedbackRaw?.lowConfidenceSource,
    ['calibration', 'dispersion', 'both', 'none'] as const,
    'none'
  );
  if (lowConfidence && lowSource === 'none') {
    lowSource = dispersionLow === true ? 'dispersion' : 'calibration';
  }
  const rawSigma = num(
    evaluation.sigma ??
      evaluation.sigmaPoints ??
      evaluation.lowConfidenceSigma ??
      root.sigma ??
      root.sigmaPoints ??
      feedbackRaw?.sigma
  );
  // Contrato §12.4: σ = 15 si Low confidence; σ = 10 si no lo es. Antes de la
  // autoevaluación no se expone (como el resto del feedback).
  const sigma: 15 | 10 | null = feedbackVisible
    ? rawSigma === 15
      ? 15
      : rawSigma === 10
        ? 10
        : lowConfidence
          ? 15
          : 10
    : null;

  const runCountRaw = num(
    evaluation.runCount ?? evaluation.run_count ?? evaluation.runs ?? root.runCount ?? root.run_count
  );
  const thirdRun =
    bool(evaluation.thirdRun ?? evaluation.third_run ?? root.thirdRun ?? root.third_run) === true;
  const consent = consentOf(
    root.consent,
    root.llmTransfer,
    evaluation.consent,
    evaluation.llmTransfer,
    writing?.consent
  );
  const error = str(root.error ?? evaluation.error ?? root.resultError ?? dataError(root));
  const polling =
    bool(root.polling ?? evaluation.polling) ?? (status === 'queued' || status === 'running');
  const canRetry =
    bool(evaluation.canRetry ?? evaluation.can_retry ?? root.canRetry) ??
    (status === 'pending' || (status === 'not_authorized' && consent));
  const canSelfAssess =
    bool(evaluation.canSelfAssess ?? evaluation.can_self_assess ?? root.canSelfAssess) ??
    (origin === 'practice' && FEEDBACK_STATUSES.includes(status) && !selfAssessed);

  return {
    evaluationId:
      str(evaluation.id ?? evaluation.evaluationId ?? root.evaluationId ?? root.id) ?? evaluationIdFallback,
    attemptId: str(evaluation.attemptId ?? root.attemptId ?? writing?.attemptId) ?? null,
    status,
    origin,
    autoFeedback,
    taskRef: str(root.taskRef ?? root.task_ref ?? evaluation.taskRef) ?? '',
    createdAt: str(root.createdAt ?? root.created_at ?? evaluation.createdAt) ?? '',
    priorities: normalizePriorities(root.priorities),
    rewrite: normalizeRewrite(root.rewrite),
    lowConfidence,
    lowConfidenceSource: lowConfidence ? lowSource : 'none',
    sigma,
    selfAssessed,
    selfAssessment: selfMap,
    selfDescriptors: normalizeDescriptors(
      root.selfDescriptors ??
        root.selfAssessmentDescriptors ??
        root.descriptors ??
        evaluation.selfDescriptors ??
        evaluation.descriptors
    ),
    essayText,
    taskPrompt: str(task?.prompt ?? task?.instructions ?? root.taskPrompt ?? evaluation.taskPrompt ?? writing?.prompt) ?? '',
    taskTitle: str(task?.title ?? root.taskTitle ?? evaluation.taskTitle ?? writing?.taskTitle) ?? 'Writing',
    feedback,
    runCount: runCountRaw !== null ? Math.trunc(runCountRaw) : null,
    thirdRun,
    partial: feedbackVisible ? partial : false,
    error,
    consent,
    polling,
    canRetry,
    canSelfAssess
  };
}

function dataError(root: Rec): unknown {
  return root.error ?? root.loadError;
}

/** Atributos `data-*` de `#result-writing` (estables para QA; sin texto). */
export function writingResultAttrs(view: WritingResultView): Record<string, string> {
  return {
    'data-evaluation-id': view.evaluationId,
    'data-attempt-id': view.attemptId ?? '',
    'data-status': view.status,
    'data-origin': view.origin,
    'data-auto-feedback': view.autoFeedback ? 'true' : 'false',
    'data-rewrite-state': view.rewrite?.state ?? '',
    'data-low-confidence': view.lowConfidence ? 'true' : 'false',
    'data-low-confidence-source': view.lowConfidenceSource,
    'data-sigma': view.sigma !== null ? String(view.sigma) : '',
    'data-self-assessed': view.selfAssessed ? 'true' : 'false',
    'data-partial': view.partial ? 'true' : 'false',
    'data-run-count': view.runCount !== null ? String(view.runCount) : '',
    'data-third-run': view.thirdRun ? 'true' : 'false'
  };
}

export interface WritingSegment {
  text: string;
  quote: WritingQuote | null;
}

/** Divide el texto en segmentos con las citas resaltadas (sin solapes). */
export function highlightSegments(text: string, quotes: readonly WritingQuote[]): WritingSegment[] {
  if (!text) return [];
  const length = text.length;
  const valid = quotes
    .map((quote) => ({
      start: clampOffset(quote.start, length),
      end: clampOffset(quote.end, length),
      text: quote.text
    }))
    .filter((quote) => quote.end > quote.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (valid.length === 0) return [{ text, quote: null }];
  const boundaries = new Set<number>([0, length]);
  for (const quote of valid) {
    boundaries.add(quote.start);
    boundaries.add(quote.end);
  }
  const points = [...boundaries].sort((a, b) => a - b);
  const segments: WritingSegment[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const active = valid.find((quote) => quote.start <= start && quote.end >= end) ?? null;
    segments.push({
      text: text.slice(start, end),
      quote: active ? { start: active.start, end: active.end, text: active.text } : null
    });
  }
  return segments;
}

/** Texto de una cita para mostrarla (preferimos el `slice` real del texto). */
export function quoteText(text: string, quote: WritingQuote): string {
  if (text && quote.start >= 0 && quote.end > quote.start && quote.end <= text.length) {
    return text.slice(quote.start, quote.end);
  }
  return quote.text;
}

export function selfDescriptorFallback(): Record<number, string> {
  return {
    0: 'Not yet',
    1: 'Limited',
    2: 'Developing',
    3: 'Competent',
    4: 'Strong',
    5: 'Excellent'
  };
}

export type WritingResultDataShape = WritingResultView;
