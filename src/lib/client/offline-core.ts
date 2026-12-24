/**
 * H-205 PR3 · Núcleo puro del modo sin conexión (sin Dexie ni DOM).
 *
 * El servidor expone `GET /api/v1/sync/offline-session` con la sesión del día
 * ya preparada: turnos de práctica (con `grading` para calificar sin red y
 * `outcomes` con el estado/FSRS/fedback resultante de cada nota), fichas de
 * primer encuentro (`itemAfter`) y la vista de Today. El cliente solo itera
 * turnos, califica, aplica el `item` de su `outcome` y encola las mutaciones:
 * `attempt.recorded` (result null para producción abierta → pending),
 * `first_encounter.completed` y `session.completed`. El servidor es
 * autoritativo: al volver la red, push→pull sustituye el estado local.
 *
 * Aquí NO se reimplementan cola, actividades ni FSRS: la nota se decide con
 * `mapAttemptToGrade` de `$lib/shared/fsrs` y el estado viene en el bundle.
 */
import { mapAttemptToGrade, type MappingFamily } from '$lib/shared/fsrs/mapping';
import type {
  ActivityFeedback,
  ActivityItem,
  FirstEncounterItem
} from '../components/practice/types';

export const OFFLINE_DAY_MS = 24 * 60 * 60 * 1000;
export const OFFLINE_WINDOW_DAYS = 7;
export const BACKUP_NOTICE_DAYS = 3;

export type OfflineGrade = 'again' | 'hard' | 'good' | 'easy';

/** Parche de `learnerItems` que el servidor calcula para cada outcome. */
export interface OfflineItemPatch {
  masteryState: string;
  receptiveFsrs: unknown;
  productiveFsrs: unknown;
  advanceDays?: string[];
  consecutiveAgain?: { receptive: number; productive: number };
  version?: number;
}

export interface OfflineAttemptFacts {
  correct: boolean;
  minorErrorAccepted?: boolean;
  secondAttempt?: boolean;
  hintsUsed?: number;
  latencyMs?: number;
  detected?: boolean;
  alsoReviewReceptive?: boolean;
}

export interface OfflineOutcome {
  attemptResult?: {
    correct?: boolean;
    minorErrorAccepted?: boolean;
    secondAttempt?: boolean;
    hintsUsed?: number;
    latencyMs?: number;
    detected?: boolean;
  };
  feedback: ActivityFeedback;
  item: OfflineItemPatch | null;
  movedUp: boolean;
}

export type OfflineGrading =
  | { kind: 'multiple_choice'; correctIndex: number; minusIndex?: number }
  | { kind: 'drag_words'; correctIndices: number[] }
  | { kind: 'fill_blanks'; exact: string[]; minor?: string[] }
  | { kind: 'write_definition'; exact?: string[]; minor?: string[] };

export interface OfflineActivityTurn {
  kind: 'activity';
  turnId: string;
  /** Texto para "You moved up…" / "One chunk for tomorrow". */
  label?: string;
  learnerItemId: string;
  activityType: string;
  family: string;
  track?: string;
  examPart?: string;
  subskillCodes?: string[];
  attemptNumber?: 1 | 2;
  pendingEvaluation?: boolean;
  pending?: boolean;
  alsoReviewReceptive?: boolean;
  activity: ActivityItem;
  grading?: OfflineGrading | null;
  outcomes?: Partial<Record<OfflineGrade, OfflineOutcome>> | null;
}

export interface OfflineEncounterTurn {
  kind: 'first_encounter';
  learnerItemId: string;
  senseId?: string;
  label?: string;
  pendingEvaluation?: boolean;
  firstEncounter: FirstEncounterItem;
  itemAfter?: OfflineItemPatch | null;
}

export type OfflineTurn = OfflineActivityTurn | OfflineEncounterTurn;

export interface OfflineSessionInfo {
  state: string;
  targetMinutes?: number;
  capMinutes?: number;
  startedAt?: string | null;
  offerFinish?: boolean;
  capReached?: boolean;
  sessionClosed?: boolean;
}

export interface OfflineTaskView {
  id?: string;
  skill?: string;
  title?: string;
  instructions?: string;
  reflectionPrompt?: string;
  minutes?: number;
  examLabel?: string | null;
  done?: boolean;
  reflection?: string | null;
}

/** Today read-only que manda el bundle (mismo `TodayView` que el servidor). */
export interface OfflineTodayData {
  displayName?: string | null;
  localDate?: string;
  weekStart?: string | null;
  tasks?: OfflineTaskView[] | null;
  goal?: { target?: number } | null;
  blocksPending?: string[];
}

export interface OfflineSessionBundle {
  localDay: string;
  serverTime?: string;
  contentVersion?: string | null;
  profile?: {
    timezone?: string;
    sessionTargetMinutes?: number;
    newItemsPerDay?: number;
    corePacePerDay?: number;
    phaveBand?: number;
  } | null;
  session?: OfflineSessionInfo | null;
  pendingEvaluation?: number;
  turns?: OfflineTurn[] | null;
  encounters?: FirstEncounterItem[] | null;
  counts?: { reviews?: number; firstEncounters?: number } | null;
  today?: OfflineTodayData | null;
}

/** Estado local de la sesión offline (se guarda junto al bundle en Dexie). */
export interface OfflineLocalState {
  localDay: string;
  answeredTurnIds: string[];
  pendingTurnIds: string[];
  movedUp: Array<{ itemId: string; label: string; from?: string; to?: string }>;
  startedAt: string | null;
  closedAt: string | null;
  sessionId: string | null;
  sessionCompleted: boolean;
}

export function emptyOfflineState(localDay: string): OfflineLocalState {
  return {
    localDay,
    answeredTurnIds: [],
    pendingTurnIds: [],
    movedUp: [],
    startedAt: null,
    closedAt: null,
    sessionId: null,
    sessionCompleted: false
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isOfflineTurn(value: unknown): value is OfflineTurn {
  if (!isRecord(value) || typeof value.kind !== 'string') return false;
  if (value.kind === 'first_encounter') {
    return typeof value.learnerItemId === 'string' && isRecord(value.firstEncounter);
  }
  return (
    value.kind === 'activity' &&
    typeof value.learnerItemId === 'string' &&
    typeof value.activityType === 'string' &&
    typeof value.family === 'string' &&
    isRecord(value.activity)
  );
}

/** Valida y normaliza el JSON de `GET /api/v1/sync/offline-session`. */
export function parseOfflineBundle(raw: unknown): OfflineSessionBundle | null {
  if (!isRecord(raw) || typeof raw.localDay !== 'string' || !raw.localDay) return null;
  if (!Array.isArray(raw.turns)) return null;
  const turns = raw.turns.filter(isOfflineTurn);
  if (turns.length !== raw.turns.length) return null;
  const rawEncounters: unknown[] = Array.isArray(raw.encounters) ? raw.encounters : [];
  const encounters = rawEncounters.filter(
    (entry): entry is FirstEncounterItem => isRecord(entry) && typeof entry.learnerItemId === 'string'
  );
  const profile: OfflineSessionBundle['profile'] = isRecord(raw.profile) ? raw.profile : null;
  const sessionRaw = isRecord(raw.session) ? raw.session : null;
  const session: OfflineSessionInfo | null = sessionRaw
    ? {
        state: typeof sessionRaw.state === 'string' ? sessionRaw.state : 'in_progress',
        targetMinutes:
          typeof sessionRaw.targetMinutes === 'number' ? sessionRaw.targetMinutes : undefined,
        capMinutes: typeof sessionRaw.capMinutes === 'number' ? sessionRaw.capMinutes : undefined,
        startedAt: typeof sessionRaw.startedAt === 'string' ? sessionRaw.startedAt : null,
        offerFinish: sessionRaw.offerFinish === true,
        capReached: sessionRaw.capReached === true,
        sessionClosed: sessionRaw.sessionClosed === true
      }
    : null;
  const counts: OfflineSessionBundle['counts'] = isRecord(raw.counts) ? raw.counts : null;
  const today: OfflineTodayData | null = isRecord(raw.today) ? raw.today : null;
  return {
    localDay: raw.localDay,
    serverTime: typeof raw.serverTime === 'string' ? raw.serverTime : undefined,
    contentVersion: typeof raw.contentVersion === 'string' ? raw.contentVersion : null,
    profile,
    session,
    pendingEvaluation: typeof raw.pendingEvaluation === 'number' ? raw.pendingEvaluation : 0,
    turns,
    encounters,
    counts,
    today
  };
}

export function offlineTurnKey(turn: OfflineTurn): string {
  if (turn.kind === 'first_encounter') return `fe:${turn.learnerItemId}`;
  return `turn:${turn.turnId || turn.learnerItemId}`;
}

/** Siguiente turno sin responder, o null si ya no quedan. */
export function nextOfflineTurn(
  bundle: OfflineSessionBundle,
  state: Pick<OfflineLocalState, 'answeredTurnIds'>
): OfflineTurn | null {
  const answered = new Set(state.answeredTurnIds);
  const turns = bundle.turns ?? [];
  for (const turn of turns) {
    if (!answered.has(offlineTurnKey(turn))) return turn;
  }
  return null;
}

export function isTurnPending(turn: OfflineActivityTurn): boolean {
  return turn.pendingEvaluation === true || turn.pending === true;
}

/** `lastValidatedAt`/`offlineUntil` (7 días) — pasados, sin cola nueva. */
export function isOfflineExpired(meta: { offlineUntil?: number | null }, now: number): boolean {
  if (typeof meta.offlineUntil !== 'number' || !Number.isFinite(meta.offlineUntil)) return true;
  return now > meta.offlineUntil;
}

/** Aviso suave a los 3 días sin sincronizar. */
export function isBackupOverdue(
  meta: { lastValidatedAt?: number | null },
  now: number
): boolean {
  if (typeof meta.lastValidatedAt !== 'number' || !Number.isFinite(meta.lastValidatedAt)) {
    return false;
  }
  return now - meta.lastValidatedAt >= BACKUP_NOTICE_DAYS * OFFLINE_DAY_MS;
}

/** Normaliza como el dominio: NFKC, comillas rectas, minúsculas, espacios. */
export function normalizeFillResponse(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/^[.,;:!?]+|[.,;:!?]+$/g, '')
    .trim();
}

function sameNumberArray(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, index) => Number(value) === Number(b[index]));
}

export interface OfflineGradeInput {
  response: string;
  latencyMs?: number;
}

export interface OfflineGradeResult {
  pending: boolean;
  facts: OfflineAttemptFacts;
  grade: OfflineGrade | null;
  outcome: OfflineOutcome | null;
  feedback: ActivityFeedback | null;
}

/**
 * Califica un turno offline con su `grading` y elige el `outcome`.
 * - Deterministas (`multiple_choice`, `drag_words`, `fill_blanks`): hechos +
 *   `mapAttemptToGrade` (shared) → `outcomes[grade]` (si falta `easy` usa
 *   `good`; si no hay outcomes, feedback mínimo sin parche de estado).
 * - `pendingEvaluation` (producción abierta): no califica; feedback pending.
 */
export function gradeOfflineTurn(
  turn: OfflineActivityTurn,
  input: OfflineGradeInput
): OfflineGradeResult {
  const latencyMs = Math.max(0, Math.round(input.latencyMs ?? 0));
  const secondAttempt = turn.attemptNumber === 2;
  if (isTurnPending(turn) || !turn.grading) {
    return {
      pending: true,
      facts: { correct: false, latencyMs, secondAttempt },
      grade: null,
      outcome: null,
      feedback: {
        correct: undefined,
        expected: null,
        explanation: null,
        movedUp: false,
        pendingEvaluation: true
      }
    };
  }

  let correct = false;
  let minorErrorAccepted = false;
  const grading = turn.grading;
  if (grading.kind === 'multiple_choice') {
    const picked = Number(input.response);
    correct = Number.isInteger(picked) && picked === grading.correctIndex;
  } else if (grading.kind === 'drag_words') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.response);
    } catch {
      parsed = undefined;
    }
    correct = sameNumberArray(parsed, grading.correctIndices);
  } else if (grading.kind === 'fill_blanks') {
    const normalized = normalizeFillResponse(input.response);
    const exact = new Set((grading.exact ?? []).map(normalizeFillResponse));
    const minor = new Set((grading.minor ?? []).map(normalizeFillResponse));
    if (exact.has(normalized)) {
      correct = true;
    } else if (minor.has(normalized)) {
      correct = true;
      minorErrorAccepted = true;
    }
  } else {
    // write_definition: solo llega determinista si el servidor lo marcó así.
    const normalized = normalizeFillResponse(input.response);
    const exact = new Set((grading.exact ?? []).map(normalizeFillResponse));
    const minor = new Set((grading.minor ?? []).map(normalizeFillResponse));
    if (exact.has(normalized)) {
      correct = true;
    } else if (minor.has(normalized)) {
      correct = true;
      minorErrorAccepted = true;
    }
  }

  const facts: OfflineAttemptFacts = {
    correct,
    minorErrorAccepted,
    secondAttempt,
    hintsUsed: 0,
    latencyMs
  };
  const family = (turn.family || 'recognition') as MappingFamily;
  let grade: OfflineGrade = mapAttemptToGrade(family, facts);
  const outcomes = turn.outcomes ?? {};
  if (!outcomes[grade]) {
    if (grade === 'easy' && outcomes.good) grade = 'good';
    else if (outcomes.again || outcomes.hard || outcomes.good || outcomes.easy) {
      if (correct) grade = outcomes.good ? 'good' : outcomes.hard ? 'hard' : outcomes.easy ? 'easy' : 'again';
      else grade = 'again';
    }
  }
  const outcome = outcomes[grade] ?? null;
  const feedback: ActivityFeedback = outcome?.feedback
    ? { ...outcome.feedback, movedUp: outcome.movedUp ?? outcome.feedback.movedUp ?? false }
    : {
        correct,
        expected: null,
        explanation: null,
        movedUp: false
      };
  if (outcome?.feedback) {
    // Los hechos mandan en `correct` (minorErrorAccepted cuenta como acierto).
    if (typeof outcome.feedback.correct === 'boolean') feedback.correct = outcome.feedback.correct;
    feedback.movedUp = outcome.movedUp ?? outcome.feedback.movedUp ?? false;
  } else {
    feedback.correct = correct;
  }
  return { pending: false, facts, grade, outcome, feedback };
}

/** Payload de `attempt.recorded` para un turno de actividad offline. */
export function buildOfflineAttemptMutation(
  turn: OfflineActivityTurn,
  input: {
    attemptId: string;
    response: string;
    occurredAt: string;
    facts: OfflineAttemptFacts;
    pending: boolean;
  }
): { type: 'attempt.recorded'; occurredAt: string; payload: unknown } {
  const activity = turn.activity;
  const examPart =
    turn.examPart ?? activity.examTarget?.examPart ?? 'RUE1';
  const subskillCodes =
    turn.subskillCodes && turn.subskillCodes.length > 0
      ? turn.subskillCodes
      : (activity.examTarget?.subskills ?? []);
  const result = input.pending
    ? null
    : {
        correct: input.facts.correct,
        ...(input.facts.minorErrorAccepted ? { minorErrorAccepted: true } : {}),
        ...(input.facts.secondAttempt ? { secondAttempt: true } : {}),
        ...(typeof input.facts.hintsUsed === 'number' ? { hintsUsed: input.facts.hintsUsed } : {}),
        ...(typeof input.facts.latencyMs === 'number' ? { latencyMs: input.facts.latencyMs } : {}),
        ...(typeof input.facts.detected === 'boolean' ? { detected: input.facts.detected } : {}),
        ...(turn.alsoReviewReceptive || input.facts.alsoReviewReceptive
          ? { alsoReviewReceptive: true }
          : {})
      };
  return {
    type: 'attempt.recorded',
    occurredAt: input.occurredAt,
    payload: {
      attempt: {
        id: input.attemptId,
        learner_item_id: turn.learnerItemId,
        activity_type: turn.activityType,
        family: turn.family,
        exam_part: examPart,
        subskill_codes: subskillCodes,
        response: input.response,
        result,
        occurred_at: input.occurredAt
      }
    }
  };
}

/** Payload de `first_encounter.completed` para un turno FE offline. */
export function buildOfflineFirstEncounterMutation(
  turn: OfflineEncounterTurn,
  input: {
    attemptId: string;
    answer: string;
    attempts: 1 | 2 | 3;
    copied: boolean;
    latencyMs?: number;
    personalSentence?: string | null;
    occurredAt: string;
  }
): { type: 'first_encounter.completed'; occurredAt: string; payload: unknown } {
  const payload: Record<string, unknown> = {
    attempt_id: input.attemptId,
    learner_item_id: turn.learnerItemId,
    now_you: input.answer,
    now_you_attempts: input.attempts,
    copied: input.copied,
    occurred_at: input.occurredAt
  };
  if (typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)) {
    payload.latency_ms = Math.max(0, Math.round(input.latencyMs));
  }
  if (input.personalSentence && input.personalSentence.trim().length > 0) {
    payload.personal_sentence = input.personalSentence.trim();
  }
  return {
    type: 'first_encounter.completed',
    occurredAt: input.occurredAt,
    payload
  };
}

/** Payload de `session.completed` al cerrar la sesión offline. */
export function buildOfflineSessionCompletedMutation(input: {
  sessionId: string;
  startedAt: string;
  endedAt: string;
  chunkForTomorrow?: string | null;
}): { type: 'session.completed'; occurredAt: string; payload: unknown } {
  return {
    type: 'session.completed',
    occurredAt: input.endedAt,
    payload: {
      session_id: input.sessionId,
      started_at: input.startedAt,
      ended_at: input.endedAt,
      chunk_for_tomorrow: input.chunkForTomorrow ?? null
    }
  };
}

/** `close` para `SessionClose.svelte` en modo offline. */
export function buildOfflineCloseData(
  state: OfflineLocalState,
  bundle: OfflineSessionBundle,
  options: { minutes?: number; pendingEvaluation?: number } = {}
) {
  const movedUp = state.movedUp.map((entry) => ({
    itemId: entry.itemId,
    label: entry.label,
    from: entry.from ?? '',
    to: entry.to ?? ''
  }));
  const session: OfflineSessionInfo = bundle.session ?? { state: 'in_progress' };
  const startedAt = state.startedAt ?? session.startedAt ?? null;
  let minutes = options.minutes;
  if (minutes === undefined) {
    if (startedAt && state.closedAt) {
      minutes = Math.max(
        1,
        Math.round((new Date(state.closedAt).getTime() - new Date(startedAt).getTime()) / 60000)
      );
    } else {
      minutes = 1;
    }
  }
  return {
    minutes,
    movedUp,
    chunkChoices: state.movedUp.map((entry) => ({ id: entry.itemId, label: entry.label })),
    chosenChunkId: null as string | null,
    tomorrow: null,
    capReached: Boolean(session.capReached),
    pendingEvaluation: options.pendingEvaluation ?? state.pendingTurnIds.length
  };
}

/** Fecha local corta para la cabecera de Today offline. */
export function formatOfflineDay(localDay: string): string {
  if (!localDay) return '';
  const date = new Date(`${localDay}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return localDay;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC'
    }).format(date);
  } catch {
    return localDay;
  }
}
