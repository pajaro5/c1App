/**
 * H-412 · normalización del bloque admin de voz (`#admin-voice-usage`).
 *
 * El load de `/admin` lo publica auth-dev; aquí se toleran alias razonables.
 * Solo cifras agregadas y estados de assessments pendientes: nunca audio,
 * transcripción, texto ni PII del aprendiz.
 */
export type VoiceBudgetState = 'ok' | 'warning' | 'exhausted';

export interface VoiceBreakdownRow {
  key: string;
  costUsd: number;
  units: number | null;
}

export interface VoicePendingAssessment {
  assessmentId: string;
  status: string;
  retryCount: number | null;
  context: string | null;
  failureCode: string | null;
  /** El job agotó los reintentos y está en la cola de errores/DLQ. */
  dlq: boolean;
  createdAt: string | null;
}

export interface VoiceAdminView {
  month: string | null;
  limitUsd: number;
  spentUsd: number;
  percent: number;
  state: VoiceBudgetState;
  learnersWithUsage: number;
  learnersAt80: number;
  learnersExceeded: number;
  byProvider: VoiceBreakdownRow[];
  byType: VoiceBreakdownRow[];
  byWeek: VoiceBreakdownRow[];
  pending: VoicePendingAssessment[];
}

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Rec)
    : null;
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

function rowKey(entry: unknown, fallback: string): string {
  const obj = rec(entry);
  if (!obj) return fallback;
  return (
    str(
      obj.provider ??
        obj.capability ??
        obj.type ??
        obj.kind ??
        obj.week ??
        obj.weekStart ??
        obj.label ??
        obj.key ??
        obj.name
    ) ?? fallback
  );
}

function rowsFrom(raw: unknown, costKeys: string[], unitKeys: string[] = []): VoiceBreakdownRow[] {
  if (Array.isArray(raw)) {
    const out: VoiceBreakdownRow[] = [];
    for (const entry of raw) {
      const obj = rec(entry);
      if (!obj) continue;
      const key = rowKey(obj, '');
      if (!key) continue;
      let cost = 0;
      for (const name of costKeys) {
        const value = num(obj[name]);
        if (value !== null) {
          cost = value;
          break;
        }
      }
      let units: number | null = null;
      for (const name of unitKeys) {
        const value = num(obj[name]);
        if (value !== null) {
          units = value;
          break;
        }
      }
      const existing = out.find((row) => row.key === key);
      if (existing) {
        existing.costUsd += cost;
        if (units !== null) existing.units = (existing.units ?? 0) + units;
      } else {
        out.push({ key, costUsd: cost, units });
      }
    }
    return out.sort((a, b) => b.costUsd - a.costUsd);
  }
  const map = rec(raw);
  if (map) {
    return Object.entries(map)
      .map(([key, value]) => {
        const obj = rec(value);
        if (obj) {
          let cost = 0;
          for (const name of costKeys) {
            const parsed = num(obj[name]);
            if (parsed !== null) {
              cost = parsed;
              break;
            }
          }
          let units: number | null = null;
          for (const name of unitKeys) {
            const parsed = num(obj[name]);
            if (parsed !== null) {
              units = parsed;
              break;
            }
          }
          return { key, costUsd: cost, units };
        }
        return { key, costUsd: num(value) ?? 0, units: null };
      })
      .sort((a, b) => b.costUsd - a.costUsd);
  }
  return [];
}

function pendingFrom(raw: unknown): VoicePendingAssessment[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(rec(raw)?.items)
      ? (rec(raw)?.items as unknown[])
      : Array.isArray(rec(raw)?.pending)
        ? (rec(raw)?.pending as unknown[])
        : [];
  const out: VoicePendingAssessment[] = [];
  for (const entry of list) {
    const obj = rec(entry);
    if (!obj) continue;
    const id = str(
      obj.assessmentId ?? obj.assessment_id ?? obj.id ?? obj.speechAssessmentId ?? obj.speech_assessment_id
    );
    if (!id) continue;
    const status = str(obj.status) ?? 'pending';
    const retryCount = num(obj.retryCount ?? obj.retry_count ?? obj.attempts ?? obj.retries) ?? null;
    // `dlq` explícito si el server lo expone; si no, un pending con 5+
    // reintentos agotados está en la cola de errores (voz.md §11.2).
    const dlq =
      bool(obj.dlq ?? obj.deadLetter ?? obj.inDlq ?? obj.in_dlq ?? obj.dead_letter) ??
      (status === 'pending' && retryCount !== null && retryCount >= 5);
    out.push({
      assessmentId: id,
      status,
      retryCount,
      context: str(obj.context ?? obj.kind ?? obj.mode) ?? null,
      failureCode: str(obj.failureCode ?? obj.failure_code ?? obj.errorCode ?? obj.error_code) ?? null,
      dlq,
      createdAt: str(obj.createdAt ?? obj.created_at ?? obj.updatedAt ?? obj.updated_at) ?? null
    });
  }
  return out;
}

export function normalizeVoiceAdmin(data: unknown): VoiceAdminView {
  const root = rec(data) ?? {};
  const source =
    rec(root.voiceUsage) ??
    rec(root.voiceAdmin) ??
    rec(root.voice) ??
    rec(root.speechUsage) ??
    rec(root.voiceBudget) ??
    root;
  const byProvider = rowsFrom(
    source.byProvider ?? source.providers ?? source.by_provider,
    ['costUsd', 'cost_usd', 'cost', 'spentUsd', 'spent', 'amount'],
    ['units', 'chars', 'seconds', 'count']
  );
  const byType = rowsFrom(
    source.byType ?? source.byCapability ?? source.by_capability ?? source.types ?? source.byKind ?? source.by_kind,
    ['costUsd', 'cost_usd', 'cost', 'spentUsd', 'spent', 'amount'],
    ['units', 'chars', 'seconds', 'count']
  );
  const byWeek = rowsFrom(
    source.byWeek ?? source.by_week ?? source.weeks ?? source.weekly,
    ['costUsd', 'cost_usd', 'cost', 'spentUsd', 'spent', 'amount'],
    ['units', 'chars', 'seconds', 'count']
  );
  const pending = pendingFrom(
    source.pending ??
      source.pendingAssessments ??
      source.pending_assessments ??
      source.pendingSpeech ??
      source.queue ??
      root.voicePending ??
      root.pendingSpeechAssessments ??
      root.pendingAssessments
  );
  const limitUsd =
    num(
      source.limitUsd ??
        source.limit_usd ??
        source.limit ??
        source.budgetUsd ??
        source.budget_usd ??
        source.budget ??
        source.capUsd
    ) ?? 3;
  let spentUsd =
    num(
      source.spentUsd ??
        source.spent_usd ??
        source.spent ??
        source.usedUsd ??
        source.used_usd ??
        source.costUsd ??
        source.cost_usd
    ) ?? null;
  if (spentUsd === null) {
    spentUsd = byProvider.reduce((sum, row) => sum + row.costUsd, 0);
  }
  const rawPercent = num(source.percent ?? source.pct ?? source.spentPct ?? source.spent_pct);
  const computedPercent = limitUsd > 0 ? (spentUsd / limitUsd) * 100 : 0;
  let percent = rawPercent ?? computedPercent;
  if (rawPercent !== null && rawPercent > 0 && rawPercent <= 1 && spentUsd > 0 && limitUsd > 0) {
    // Algunos loaders mandan fracción 0..1; el contrato usa porcentaje 0..100.
    percent = rawPercent * 100;
  }
  percent = Math.max(0, Math.min(999, Math.round(percent * 10) / 10));
  const explicitState = str(source.state ?? source.budgetState ?? source.status);
  const state: VoiceBudgetState =
    explicitState === 'exhausted' || explicitState === 'warning' || explicitState === 'ok'
      ? explicitState
      : computedPercent >= 100 || percent >= 100
        ? 'exhausted'
        : computedPercent >= 80 || percent >= 80
          ? 'warning'
          : 'ok';
  return {
    month: str(source.month ?? source.period) ?? null,
    limitUsd,
    spentUsd: Math.round(spentUsd * 100) / 100,
    percent,
    state,
    learnersWithUsage: Math.trunc(num(source.learnersWithUsage ?? source.learners_with_usage) ?? 0),
    learnersAt80: Math.trunc(num(source.learnersAt80 ?? source.learners_at_80) ?? 0),
    learnersExceeded: Math.trunc(num(source.learnersExceeded ?? source.learners_exceeded) ?? 0),
    byProvider,
    byType,
    byWeek,
    pending
  };
}

/** Atributos `data-*` de `#admin-voice-usage` (solo cifras/estado, sin PII). */
export function voiceAdminAttrs(view: VoiceAdminView): Record<string, string> {
  return {
    'data-voice-month': view.month ?? '',
    'data-voice-spend': String(view.spentUsd),
    'data-voice-limit': String(view.limitUsd),
    'data-voice-percent': String(view.percent),
    'data-voice-state': view.state,
    'data-voice-learners': String(view.learnersWithUsage),
    'data-voice-learners-80': String(view.learnersAt80),
    'data-voice-learners-exceeded': String(view.learnersExceeded)
  };
}

export function voicePendingAttrs(item: VoicePendingAssessment): Record<string, string> {
  return {
    'data-voice-pending': 'true',
    'data-assessment-id': item.assessmentId,
    'data-voice-status': item.status,
    'data-voice-retry-count': item.retryCount !== null ? String(item.retryCount) : '',
    'data-voice-failure': item.failureCode ?? '',
    'data-voice-dlq': item.dlq ? 'true' : 'false'
  };
}

export function isVoiceWarning(state: VoiceBudgetState): boolean {
  return state === 'warning' || state === 'exhausted';
}

/** `true` si el assessment está en un estado reprocesable (pending/unavailable). */
export function canReprocessVoice(item: VoicePendingAssessment): boolean {
  return item.status === 'pending' || item.status === 'unavailable';
}

export { bool as voiceBool };
