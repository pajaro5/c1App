/**
 * H-410 · Lógica pura de la sección **Calibration** de `/admin` (sin Svelte).
 *
 * - La puerta se guarda por combinación (prompt, rúbrica, anclas, modelo) y
 *   Pablo/admin la aprueba o rechaza tras ver las métricas de `pnpm calibrate`
 *   (evaluacion.md §6, llm.md §5). La UI solo pinta métricas/versiones y
 *   recoge la decisión; nunca calcula bandas ni decide por su cuenta.
 * - “Low confidence” mientras la puerta no esté aprobada, o si la corrida no
 *   pasa (≥80 % a ±1 y sesgo −0,5..+0,5 en total y por criterio) o falta la
 *   referencia externa de Cambridge (§6.4). Sin claves, emails, textos de
 *   anclas ni ítems: solo métricas, versiones, fecha y notas.
 * - `normalizeCalibrationView` acepta nombres alternativos del load/API
 *   (`state`/`status`, `run`/`latest`, `total`/`overall`, `criteria`/`byCriterion`,
 *   etc.) para no acoplar el render a un alias concreto; `run.passes` y
 *   `run.lowConfidence` del servidor mandan si vienen informados.
 */
export type CalibrationGateState = 'empty' | 'pending' | 'approved' | 'rejected';
export type CalibrationTriggerReason =
  | 'prompt_changed'
  | 'rubric_changed'
  | 'anchors_changed'
  | 'model_changed'
  | 'monthly'
  | 'manual'
  | 'unknown';

export interface CalibrationMetrics {
  within1Pct: number | null;
  exactPct: number | null;
  meanBias: number | null;
  kappa: number | null;
  reliabilityPct: number | null;
}

export interface CalibrationCriterionView {
  code: string;
  metrics: CalibrationMetrics;
}

export interface CalibrationExternalReference {
  present: boolean;
  /** El check externo corresponde a la combinación actual (prompt/rúbrica/anclas/modelo). */
  current?: boolean;
  /** El check externo vigente pasa §6.4 (≥80 % a ±1 y sesgo −0,5..+0,5). */
  currentPassing?: boolean;
  referenceRubric?: string | null;
  note: string | null;
}

export interface CalibrationRunView {
  id: string | null;
  createdAt: string | null;
  promptVersion: string;
  rubricVersion: string;
  anchorSetVersion: string;
  model: string;
  externalReference: CalibrationExternalReference;
  total: CalibrationMetrics;
  criteria: CalibrationCriterionView[];
  passes: boolean;
  lowConfidence: boolean;
  autoTrigger: { reason: CalibrationTriggerReason; at: string | null } | null;
}

export interface CalibrationDecisionView {
  decision: 'approved' | 'rejected';
  decidedAt: string | null;
  reason: string | null;
  decidedBy: string | null;
}

export interface AdminCalibrationView {
  state: CalibrationGateState;
  /** La corrida corresponde a la combinación actual de versiones. */
  current: boolean;
  run: CalibrationRunView | null;
  decision: CalibrationDecisionView | null;
  /** Low confidence de la puerta (lo calcula auth; fallback local si falta). */
  lowConfidence: boolean;
  /** Error de carga/consulta (el componente pinta alerta y reintento). */
  error: string | null;
}

export const CALIBRATION_THRESHOLDS = {
  within1Pct: 80,
  exactPct: 50,
  biasMin: -0.5,
  biasMax: 0.5,
  kappa: 0.6,
  reliabilityPct: 90
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pct(value: unknown): number | null {
  const n = num(value);
  if (n === null) return null;
  // Acepta 0.8 (fracción) o 80 (porcentaje).
  const normalized = n >= 0 && n <= 1 ? n * 100 : n;
  return Math.round(normalized * 10) / 10;
}

function normalizeMetrics(raw: unknown): CalibrationMetrics {
  const r = isRecord(raw) ? raw : {};
  const within1 = pct(
    r.within1Pct ?? r.within1_pct ?? r.within1 ?? r.agreementWithin1 ?? r.adjacent_agreement ?? r.adjacentAgreement
  );
  const exact = pct(r.exactPct ?? r.exact_pct ?? r.exact ?? r.exactAgreement ?? r.exact_agreement);
  const biasRaw = r.meanBias ?? r.mean_bias ?? r.bias;
  const bias = num(biasRaw);
  const kappa = num(r.kappa ?? r.quadraticKappa ?? r.quadratic_kappa);
  const reliability = pct(
    r.reliabilityPct ?? r.reliability_pct ?? r.runReliability ?? r.run_reliability ?? r.reliability
  );
  return {
    within1Pct: within1,
    exactPct: exact,
    meanBias: bias,
    kappa,
    reliabilityPct: reliability
  };
}

function normalizeState(raw: unknown): CalibrationGateState {
  const value = text(raw).toLowerCase();
  if (value === 'pending') return 'pending';
  if (value === 'approved' || value === 'passed' || value === 'pass') return 'approved';
  if (value === 'rejected' || value === 'failed' || value === 'fail') return 'rejected';
  return 'empty';
}

function normalizeTrigger(raw: unknown): CalibrationRunView['autoTrigger'] {
  if (!isRecord(raw)) return null;
  const reasonRaw = text(raw.reason ?? raw.code ?? raw.trigger).toLowerCase();
  const known: CalibrationTriggerReason[] = [
    'prompt_changed',
    'rubric_changed',
    'anchors_changed',
    'model_changed',
    'monthly',
    'manual'
  ];
  const reason = (known as string[]).includes(reasonRaw)
    ? (reasonRaw as CalibrationTriggerReason)
    : 'unknown';
  const at = text(raw.at ?? raw.atIso ?? raw.triggeredAt ?? raw.triggered_at) || null;
  return { reason, at };
}

function normalizeExternal(raw: unknown): CalibrationExternalReference {
  if (raw === true) {
    return { present: true, current: true, currentPassing: true, referenceRubric: null, note: null };
  }
  if (raw === false || raw === null || raw === undefined) {
    return { present: false, current: false, currentPassing: false, referenceRubric: null, note: null };
  }
  if (isRecord(raw)) {
    const present =
      raw.present === true ||
      raw.ran === true ||
      raw.available === true ||
      text(raw.status).toLowerCase() === 'present' ||
      text(raw.status).toLowerCase() === 'passed';
    const current = typeof raw.current === 'boolean' ? raw.current : present;
    const currentPassing =
      typeof raw.currentPassing === 'boolean'
        ? raw.currentPassing
        : typeof raw.current_passing === 'boolean'
          ? raw.current_passing
          : present;
    return {
      present,
      current,
      currentPassing: present ? currentPassing : false,
      referenceRubric: text(raw.referenceRubric ?? raw.reference_rubric) || null,
      note: text(raw.note ?? raw.summary) || null
    };
  }
  const value = text(raw);
  return {
    present: value.length > 0,
    current: value.length > 0,
    currentPassing: value.length > 0,
    referenceRubric: null,
    note: value.length > 0 ? value : null
  };
}

function normalizeCriteria(raw: unknown): CalibrationCriterionView[] {
  const list: Array<{ code: string; metrics: CalibrationMetrics }> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!isRecord(item)) continue;
      const code = text(item.code ?? item.criterion ?? item.id);
      if (!code) continue;
      list.push({ code, metrics: normalizeMetrics(item) });
    }
    return list;
  }
  if (isRecord(raw)) {
    for (const [code, value] of Object.entries(raw)) {
      if (!isRecord(value)) continue;
      list.push({ code, metrics: normalizeMetrics(value) });
    }
  }
  return list;
}

const PASS_BIAS = { min: CALIBRATION_THRESHOLDS.biasMin, max: CALIBRATION_THRESHOLDS.biasMax };

/** ¿Pasa las métricas mínimas de §6.1 (total y cada criterio)? */
export function metricsPass(metrics: CalibrationMetrics): boolean {
  if (metrics.within1Pct === null || metrics.within1Pct < CALIBRATION_THRESHOLDS.within1Pct) return false;
  if (metrics.exactPct !== null && metrics.exactPct < CALIBRATION_THRESHOLDS.exactPct) return false;
  if (
    metrics.meanBias === null ||
    metrics.meanBias < PASS_BIAS.min ||
    metrics.meanBias > PASS_BIAS.max
  ) {
    return false;
  }
  if (metrics.reliabilityPct !== null && metrics.reliabilityPct < CALIBRATION_THRESHOLDS.reliabilityPct) {
    return false;
  }
  return true;
}

/**
 * ¿Pasa la corrida? Total + todos los criterios + referencia externa (§6.1 y
 * §6.4). `passes` del servidor manda si viene; si no, se calcula con los
 * umbrales. La referencia externa ausente nunca “pasa”.
 */
export function calibrationPasses(run: CalibrationRunView): boolean {
  if (typeof run.passes === 'boolean') return run.passes;
  if (!metricsPass(run.total)) return false;
  return run.criteria.every((criterion) => metricsPass(criterion.metrics));
}

/**
 * “Low confidence” (evaluacion §6.2/§6.4): la puerta no está aprobada, la
 * corrida no pasa o falta la referencia externa. Si el servidor manda
 * `lowConfidence`, se respeta (pero nunca se oculta una puerta sin aprobar o
 * una referencia externa ausente).
 */
export function calibrationLowConfidence(state: CalibrationGateState, run: CalibrationRunView | null): boolean {
  if (!run) return true;
  if (state !== 'approved') return true;
  const externalPassing = run.externalReference.currentPassing ?? run.externalReference.present;
  return run.lowConfidence || !run.passes || !externalPassing;
}

function normalizeRun(raw: unknown): CalibrationRunView | null {
  if (!isRecord(raw)) return null;
  const totalRaw = raw.total ?? raw.overall ?? raw.metrics ?? raw;
  const total = normalizeMetrics(totalRaw);
  const criteria = normalizeCriteria(raw.criteria ?? raw.byCriterion ?? raw.by_criterion ?? raw.criterionMetrics);
  const externalReference = normalizeExternal(
    raw.externalReference ?? raw.external_reference ?? raw.external
  );
  const autoTrigger = normalizeTrigger(raw.autoTrigger ?? raw.auto_trigger ?? raw.trigger);
  // `passes` es el resultado interno de §6.1 (total + criterios); la
  // referencia externa se mide aparte con `currentPassing` (§6.4).
  const computedPasses = metricsPass(total) && criteria.every((criterion) => metricsPass(criterion.metrics));
  const passes = typeof raw.passes === 'boolean' ? raw.passes : computedPasses;
  const externalPassing = externalReference.currentPassing ?? externalReference.present;
  const run: CalibrationRunView = {
    id: text(raw.id ?? raw.runId ?? raw.run_id) || null,
    createdAt: text(raw.createdAt ?? raw.created_at ?? raw.ranAt ?? raw.ran_at) || null,
    promptVersion: text(raw.promptVersion ?? raw.prompt_version ?? raw.prompt) || '—',
    rubricVersion: text(raw.rubricVersion ?? raw.rubric_version ?? raw.rubric) || '—',
    anchorSetVersion: text(raw.anchorSetVersion ?? raw.anchor_set_version ?? raw.anchors) || '—',
    model: text(raw.model ?? raw.modelId ?? raw.model_id) || '—',
    externalReference,
    total,
    criteria,
    passes,
    lowConfidence: typeof raw.lowConfidence === 'boolean' ? raw.lowConfidence : !passes || !externalPassing,
    autoTrigger
  };
  return run;
}

/** Normaliza el load/API (`{calibration}` o el objeto directo) a la vista. */
export function normalizeCalibrationView(raw: unknown): AdminCalibrationView {
  const outer = isRecord(raw) ? raw : {};
  const inner = isRecord(outer.calibration) ? outer.calibration : outer;
  const error =
    text(inner.error ?? outer.calibrationError ?? outer.error) ||
    null;
  if (error) {
    return {
      state: 'empty',
      current: false,
      run: null,
      decision: null,
      lowConfidence: true,
      error
    };
  }
  const run = normalizeRun(inner.run ?? inner.latest ?? inner.lastRun ?? inner.last_run ?? null);
  const rawState = normalizeState(inner.state ?? inner.status ?? inner.gate ?? (run ? 'pending' : 'empty'));
  const state: CalibrationGateState = run ? rawState : 'empty';
  const decisionRaw = isRecord(inner.decision) ? inner.decision : null;
  const decisionValue = text(decisionRaw?.decision ?? inner.decisionState ?? inner.decision_state).toLowerCase();
  const decision: CalibrationDecisionView | null =
    decisionValue === 'approved' || decisionValue === 'rejected'
      ? {
          decision: decisionValue,
          decidedAt: text(decisionRaw?.decidedAt ?? decisionRaw?.decided_at) || null,
          reason: text(decisionRaw?.reason ?? decisionRaw?.notes) || null,
          decidedBy: text(decisionRaw?.decidedBy ?? decisionRaw?.decided_by) || null
        }
      : null;
  const current = run ? inner.current !== false : false;
  const externalPassing = run
    ? (run.externalReference.currentPassing ?? run.externalReference.present)
    : false;
  const computedLow = calibrationLowConfidence(state, run);
  const lowConfidence =
    typeof inner.lowConfidence === 'boolean'
      ? inner.lowConfidence || state !== 'approved' || !run || !run.passes || !externalPassing
      : computedLow;
  return { state, current, run, decision, lowConfidence, error: null };
}

/** Atributos `data-*` de la sección para QA (sin depender de copy). */
export function calibrationDataAttributes(view: AdminCalibrationView): Record<string, string> {
  const run = view.run;
  return {
    'data-calibration-gate': view.state,
    'data-state': view.state,
    'data-passes': run ? (calibrationPasses(run) ? 'true' : 'false') : 'false',
    'data-low-confidence': view.lowConfidence ? 'true' : 'false',
    'data-current': view.current ? 'true' : 'false',
    'data-external-reference': run ? (run.externalReference.present ? 'true' : 'false') : 'false',
    'data-external-passing': run
      ? (run.externalReference.currentPassing ?? run.externalReference.present)
        ? 'true'
        : 'false'
      : 'false',
    'data-trigger': run?.autoTrigger?.reason ?? '',
    'data-run-id': run?.id ?? ''
  };
}

/** ¿Se puede decidir? Solo con corrida y puerta pendiente. */
export function canDecideCalibration(view: AdminCalibrationView): boolean {
  return view.state === 'pending' && view.run !== null && view.current && view.error === null;
}

/** Motivo obligatorio al rechazar; al aprobar es opcional. */
export function decisionReasonError(decision: 'approved' | 'rejected', reason: string): string | null {
  if (decision === 'rejected' && reason.trim().length === 0) return 'reject_reason_required';
  if (reason.trim().length > 500) return 'reason_too_long';
  return null;
}

/** Códigos de criterio → clave de copy (sin inventar si llega uno nuevo). */
export function criterionLabelKey(code: string): string {
  const known: Record<string, string> = {
    content: 'content',
    communicative_achievement: 'communicativeAchievement',
    organisation: 'organisation',
    language: 'language',
    task_achievement: 'taskAchievement',
    grammar: 'grammar',
    vocabulary: 'vocabulary',
    pronunciation: 'pronunciation',
    fluency: 'fluency',
    coherence: 'coherence'
  };
  return known[code] ?? '';
}

/** Motivo de auto-disparo → clave de copy. */
export function triggerLabelKey(reason: CalibrationTriggerReason): string {
  const known: Record<CalibrationTriggerReason, string> = {
    prompt_changed: 'promptChanged',
    rubric_changed: 'rubricChanged',
    anchors_changed: 'anchorsChanged',
    model_changed: 'modelChanged',
    monthly: 'monthly',
    manual: 'manual',
    unknown: 'unknown'
  };
  return known[reason];
}
