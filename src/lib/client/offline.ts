/**
 * H-205 PR3 · Motor local de la sesión sin conexión (Dexie + bundle del día).
 *
 * Lo usa `/offline-shell` cuando el SW lo sirve para una ruta de aprendiz:
 * - `resolveOfflineBoot` decide si hay sesión local válida (≤7 días) y qué
 *   vista toca; el resto de rutas enseñan el shell genérico.
 * - Cada respuesta offline se califica con `offline-core`, se aplica el parche
 *   de estado que viene en el outcome y se encola la mutación
 *   (`attempt.recorded` / `first_encounter.completed` / `session.completed`).
 * - Al cerrar, `session.completed` va después de los intentos/FE; al volver la
 *   red, `SyncBoot`/`sync.ts` hacen push→pull y el servidor reconcilia.
 * - Sin red no se hace ninguna petición a `/api`; todo sale de Dexie.
 */
import {
  buildOfflineAttemptMutation,
  buildOfflineCloseData,
  buildOfflineFirstEncounterMutation,
  buildOfflineSessionCompletedMutation,
  emptyOfflineState,
  gradeOfflineTurn,
  isBackupOverdue,
  isOfflineExpired,
  nextOfflineTurn,
  offlineTurnKey,
  type OfflineActivityTurn,
  type OfflineEncounterTurn,
  type OfflineLocalState,
  type OfflineSessionBundle,
  type OfflineTurn
} from './offline-core';
import {
  applyLocalItemPatch,
  enqueueMutation,
  getCachedLearnerItems,
  getLastUserId,
  getOfflineBundle,
  getOfflineLocalState,
  getUserMeta,
  getUserSyncCounts,
  saveOfflineLocalState,
  userDatabaseExists,
  type RememberedUser
} from './db';
import { uuidv7 } from './sync-core';

export type OfflineView = 'today' | 'practice' | 'progress' | 'account' | 'generic';

export interface OfflineBoot {
  view: OfflineView;
  userId?: string;
  meta?: RememberedUser;
  bundle?: OfflineSessionBundle | null;
  state?: OfflineLocalState;
  /** `now > offlineUntil` (7 días): se muestra lo cacheado, sin cola nueva. */
  expired?: boolean;
  /** ≥3 días sin validar: aviso suave "Connect to back up your progress." */
  backupDue?: boolean;
}

/** Rutas que pueden abrir la app local si hay sesión de aprendiz en el dispositivo. */
export function isLocalLearnerPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/app' ||
    pathname === '/app/today' ||
    pathname === '/app/practice/session' ||
    pathname === '/app/progress' ||
    pathname === '/account'
  );
}

export function viewForPath(pathname: string): OfflineView {
  if (pathname === '/app/practice/session') return 'practice';
  if (pathname === '/account') return 'account';
  if (pathname === '/app/progress') return 'progress';
  if (pathname === '/' || pathname === '/app' || pathname === '/app/today') return 'today';
  return 'generic';
}

/**
 * Resuelve el arranque local a partir de `location.pathname`:
 * - `/offline-shell` directo, staff/auth/placement, sin base o rol no aprendiz
 *   → `generic` (shell actual "This area needs a connection.").
 * - Ruta de aprendiz con `c1app-meta` (rol learner), base `c1app-<id>` y
 *   `lastUser` → vista local, con `expired`/`backupDue` según meta.
 */
export async function resolveOfflineBoot(pathname: string, now = Date.now()): Promise<OfflineBoot> {
  if (!isLocalLearnerPath(pathname)) return { view: 'generic' };
  const last = await getLastUserId();
  if (!last) return { view: 'generic' };
  const meta = await getUserMeta(last);
  if (!meta || meta.role !== 'learner') return { view: 'generic' };
  if (!(await userDatabaseExists(last))) return { view: 'generic' };
  const bundle = await getOfflineBundle(last);
  const state = (await getOfflineLocalState(last)) ?? emptyOfflineState(bundle?.localDay ?? '');
  const normalized: OfflineLocalState = {
    ...state,
    startedAt: state.startedAt ?? bundle?.session?.startedAt ?? null
  };
  return {
    view: viewForPath(pathname),
    userId: last,
    meta,
    bundle,
    state: normalized,
    expired: isOfflineExpired(meta, now),
    backupDue: isBackupOverdue(meta, now)
  };
}

/** ¿La sesión local ya está cerrada (T o cierre offline)? */
export function isOfflineSessionDone(
  bundle: OfflineSessionBundle | null | undefined,
  state: OfflineLocalState
): boolean {
  return Boolean(state.closedAt) || bundle?.session?.state === 'done';
}

/**
 * Prepara la sesión local al entrar en Practice: fija `startedAt`/`sessionId`
 * si aún no existen (el bundle puede traer `startedAt` de una sesión online).
 */
export async function startOfflineSession(
  userId: string,
  bundle: OfflineSessionBundle | null | undefined,
  state: OfflineLocalState
): Promise<OfflineLocalState> {
  if (state.startedAt && state.sessionId) return state;
  const next: OfflineLocalState = {
    ...state,
    startedAt: state.startedAt ?? bundle?.session?.startedAt ?? new Date().toISOString(),
    sessionId: state.sessionId ?? uuidv7()
  };
  await saveOfflineLocalState(userId, next);
  return next;
}

export interface OfflineAnswerResult {
  feedback: ReturnType<typeof gradeOfflineTurn>['feedback'];
  pending: boolean;
  grade: ReturnType<typeof gradeOfflineTurn>['grade'];
  movedUp: boolean;
}

/**
 * Responde un turno de actividad offline: califica, encola `attempt.recorded`,
 * aplica el parche local del outcome (salvo pending) y avanza el estado local.
 */
export async function answerOfflineActivity(
  userId: string,
  bundle: OfflineSessionBundle,
  state: OfflineLocalState,
  turn: OfflineActivityTurn,
  input: { attemptId: string; response: string; latencyMs: number }
): Promise<{ state: OfflineLocalState; result: OfflineAnswerResult }> {
  const occurredAt = new Date().toISOString();
  const graded = gradeOfflineTurn(turn, {
    response: input.response,
    latencyMs: input.latencyMs
  });
  const mutation = buildOfflineAttemptMutation(turn, {
    attemptId: input.attemptId,
    response: input.response,
    occurredAt,
    facts: graded.facts,
    pending: graded.pending
  });
  await enqueueMutation(mutation, userId);

  const key = offlineTurnKey(turn);
  const next: OfflineLocalState = {
    ...state,
    answeredTurnIds: state.answeredTurnIds.includes(key)
      ? state.answeredTurnIds
      : [...state.answeredTurnIds, key],
    pendingTurnIds: graded.pending
      ? state.pendingTurnIds.includes(key)
        ? state.pendingTurnIds
        : [...state.pendingTurnIds, key]
      : state.pendingTurnIds
  };

  let movedUp = false;
  if (!graded.pending && graded.outcome) {
    if (graded.outcome.item) {
      await applyLocalItemPatch(userId, turn.learnerItemId, graded.outcome.item);
    }
    movedUp = Boolean(graded.outcome.movedUp ?? graded.feedback?.movedUp);
    if (movedUp) {
      const label = turn.label?.trim() || graded.feedback?.expected || 'Chunk';
      if (!next.movedUp.some((entry) => entry.itemId === turn.learnerItemId)) {
        next.movedUp = [
          ...next.movedUp,
          {
            itemId: turn.learnerItemId,
            label,
            from: turn.activity.state ?? '',
            to: graded.feedback?.state ?? ''
          }
        ];
      }
    }
  }
  await saveOfflineLocalState(userId, next);
  return {
    state: next,
    result: {
      feedback: graded.feedback,
      pending: graded.pending,
      grade: graded.grade,
      movedUp
    }
  };
}

/** Completa un FirstEncounter offline: encola FE, aplica `itemAfter` y avanza. */
export async function completeOfflineFirstEncounter(
  userId: string,
  bundle: OfflineSessionBundle,
  state: OfflineLocalState,
  turn: OfflineEncounterTurn,
  input: {
    attemptId: string;
    answer: string;
    attempts: 1 | 2 | 3;
    copied: boolean;
    latencyMs: number;
    personalSentence?: string | null;
  }
): Promise<{ state: OfflineLocalState }> {
  const occurredAt = new Date().toISOString();
  const mutation = buildOfflineFirstEncounterMutation(turn, {
    attemptId: input.attemptId,
    answer: input.answer,
    attempts: input.attempts,
    copied: input.copied,
    latencyMs: input.latencyMs,
    personalSentence: input.personalSentence ?? null,
    occurredAt
  });
  await enqueueMutation(mutation, userId);
  if (turn.itemAfter) {
    await applyLocalItemPatch(userId, turn.learnerItemId, turn.itemAfter);
  }
  const key = offlineTurnKey(turn);
  const next: OfflineLocalState = {
    ...state,
    answeredTurnIds: state.answeredTurnIds.includes(key)
      ? state.answeredTurnIds
      : [...state.answeredTurnIds, key]
  };
  await saveOfflineLocalState(userId, next);
  return { state: next };
}

export type OfflineCloseOutcome =
  | { ok: true; state: OfflineLocalState }
  | { ok: false; error: 'chunk_required' | 'invalid_chunk' | 'unknown' };

/**
 * Cierra la sesión offline: encola `session.completed` (después de intentos/FE;
 * el orden de la outbox es por `occurred_at`) y marca la sesión local cerrada.
 * `chunkId` es obligatorio si hubo ítems que subieron de estado.
 */
export async function closeOfflineSession(
  userId: string,
  bundle: OfflineSessionBundle | null | undefined,
  state: OfflineLocalState,
  chunkId: string | null
): Promise<OfflineCloseOutcome> {
  const movedIds = new Set(state.movedUp.map((entry) => entry.itemId));
  const chosen = typeof chunkId === 'string' && chunkId.trim().length > 0 ? chunkId.trim() : null;
  if (movedIds.size > 0) {
    if (!chosen) return { ok: false, error: 'chunk_required' };
    if (!movedIds.has(chosen)) return { ok: false, error: 'invalid_chunk' };
  } else if (chosen) {
    return { ok: false, error: 'invalid_chunk' };
  }
  if (state.sessionCompleted && state.closedAt) {
    return { ok: true, state };
  }
  const endedAt = new Date().toISOString();
  const startedAt = state.startedAt ?? bundle?.session?.startedAt ?? endedAt;
  const sessionId = state.sessionId ?? uuidv7();
  const mutation = buildOfflineSessionCompletedMutation({
    sessionId,
    startedAt,
    endedAt,
    chunkForTomorrow: chosen
  });
  await enqueueMutation(mutation, userId);
  const next: OfflineLocalState = {
    ...state,
    sessionId,
    startedAt,
    closedAt: endedAt,
    sessionCompleted: true
  };
  await saveOfflineLocalState(userId, next);
  return { ok: true, state: next };
}

/** Datos para `SessionClose.svelte` en modo offline. */
export function offlineCloseData(
  state: OfflineLocalState,
  bundle: OfflineSessionBundle | null | undefined,
  pendingEvaluation?: number
) {
  return buildOfflineCloseData(state, bundle ?? { localDay: state.localDay }, {
    pendingEvaluation
  });
}

/** Próximo turno y estado efectivo para la vista Practice offline. */
export function offlinePracticeSnapshot(
  bundle: OfflineSessionBundle | null | undefined,
  state: OfflineLocalState
): {
  done: boolean;
  closing: boolean;
  turn: OfflineTurn | null;
  current: number;
  total: number;
} {
  const turns = bundle?.turns ?? [];
  const done = isOfflineSessionDone(bundle, state);
  const turn = done ? null : nextOfflineTurn(bundle ?? { localDay: state.localDay }, state);
  const closing = done || (!turn && turns.length > 0) || bundle?.session?.state === 'closing';
  const total = Math.max(1, turns.length);
  const answered = state.answeredTurnIds.length;
  return {
    done,
    closing: closing && !done ? true : done,
    turn: done ? null : turn,
    current: Math.min(total, answered + 1),
    total
  };
}

/** Contadores del repertorio (Progress offline) desde `learnerItems` cacheado. */
export async function getOfflineRepertoireCounts(
  userId: string
): Promise<Record<string, number>> {
  const items = await getCachedLearnerItems(userId);
  const counts: Record<string, number> = {
    captured: 0,
    noticed: 0,
    recognized: 0,
    produced_cued: 0,
    produced_free: 0,
    transferred: 0
  };
  for (const item of items) {
    const state = typeof item.masteryState === 'string' ? item.masteryState : '';
    if (state && state in counts) counts[state] += 1;
  }
  return counts;
}

/** Respuestas pendientes de envío del usuario (para el diálogo de cierre). */
export async function getOfflinePendingCount(userId: string): Promise<number> {
  try {
    const counts = await getUserSyncCounts(userId);
    return counts.pending;
  } catch {
    return 0;
  }
}
