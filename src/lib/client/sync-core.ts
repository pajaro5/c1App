/**
 * H-205 PR2 · Núcleo del cliente de sincronización (sin Dexie ni Svelte).
 *
 * - `runSync`: un intento de push→pull (lotes ≤200 en orden; pull por cursor).
 *   No programa reintentos: devuelve `retry` y el controlador (`sync.ts`)
 *   aplica la espera exponencial 2 s, 4 s… hasta 5 min.
 * - `createSyncStatusStore`: store con contrato de Svelte (`subscribe`) para el
 *   estado discreto de la UI; también se usa en tests de Node.
 * - `uuidv7`: ids ordenados por tiempo para las mutaciones de la outbox.
 * - Sin ítems ni claves del banco: los payloads son los hechos del estudiante.
 * - H-302: el pull incluye `captures` (capturas propias del lector, con su
 *   `sentence` privada y la glosa/triage que content completa al sincronizar).
 * - H-303: el pull incluye `contexts` (contextos propios, delta por cursor;
 *   `book` privado del dueño); la reconciliación de borrados se hace en
 *   `applyPullPage` con la captura actualizada (ver `db.ts`).
 */
import type { SyncCaptureRecord } from './captures-core';

export const OUTBOX_BATCH_SIZE = 200;
export const SYNC_INTERVAL_MS = 5 * 60 * 1000;
export const RETRY_BASE_MS = 2000;
export const RETRY_MAX_MS = 5 * 60 * 1000;

export interface OutboxMutation {
  /** Idempotencia de la mutación (UUID v7). */
  mutation_id: string;
  /** `attempt.recorded` | `first_encounter.completed` (PR2). */
  type: string;
  payload: unknown;
  occurred_at: string;
  /** Número de envíos intentados (se incrementa al fallar un lote). */
  attempts: number;
  created_at: number;
}

export interface RejectedAnswer {
  mutation_id: string;
  type: string;
  payload: unknown;
  occurred_at: string;
  /** Motivo del servidor (`invalid_payload`, `item_not_found`, …). */
  reason: string;
  rejected_at: number;
}

export interface SyncLearnerItemRecord {
  id: string;
  serverSeq?: number;
  [key: string]: unknown;
}

export interface SyncAttemptRecord {
  id: string;
  serverSeq?: number;
  [key: string]: unknown;
}

export interface SyncPlanRecord {
  id: string;
  serverSeq?: number;
  [key: string]: unknown;
}

/** H-303: contexto propio tal como llega en el pull (`book` privado del dueño). */
export interface SyncContextRecord {
  id: string;
  learnerItemId: string;
  kind: 'authentic' | 'personal' | 'book';
  text: string;
  source: string | null;
  createdAt: string;
  serverSeq?: number | null;
  [key: string]: unknown;
}

export interface SyncPullPage {
  cursor: number;
  hasMore: boolean;
  learnerItems: SyncLearnerItemRecord[];
  attempts: SyncAttemptRecord[];
  plans: SyncPlanRecord[];
  /** H-302: capturas propias (opcional por compatibilidad con servidores PR2). */
  captures?: SyncCaptureRecord[];
  /** H-303: contextos propios (opcional por compatibilidad con servidores previos). */
  contexts?: SyncContextRecord[];
  estimates: unknown;
  contentVersion: string | null;
}

export interface SyncPushResultPayload {
  mutation_id: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  reason?: string;
}

/** Almacén local que usa el motor (`db.ts` lo implementa con Dexie). */
export interface SyncStore {
  /** Outbox en orden de ocurrencia (occurred_at, mutation_id). */
  listOutbox(): Promise<OutboxMutation[]>;
  countOutbox(): Promise<number>;
  /** Quita aceptadas/duplicadas y mueve rechazadas de outbox a rechazados. */
  applyPushResults(input: { acceptedIds: string[]; rejected: RejectedAnswer[] }): Promise<void>;
  /** Suma un intento de envío a las mutaciones que siguen en la outbox. */
  incrementOutboxAttempts(ids: string[]): Promise<void>;
  getCursor(): Promise<number>;
  /** Aplica una página de pull en una transacción local (upsert por id y cursor). */
  applyPullPage(page: SyncPullPage): Promise<void>;
  markSynced(at: number): Promise<void>;
}

export interface RunSyncOptions {
  store: SyncStore;
  fetch?: typeof fetch;
  /** El controlador pasa `navigator.onLine`; si es false no se toca la red. */
  online?: boolean;
  now?: () => number;
}

export type SyncRetryError = 'network' | 'server';
export type SyncTerminalError = 'forbidden' | 'client' | 'unknown';

export type SyncResult =
  | { kind: 'synced'; pushed: number; pulled: number; cursor: number; serverTime?: string }
  | { kind: 'offline' }
  | { kind: 'expired' }
  | { kind: 'revoked' }
  | { kind: 'retry'; error: SyncRetryError; pending: number }
  | { kind: 'error'; error: SyncTerminalError; pending: number };

/** Código de sesión de un 401 problem+json; por defecto `session_expired`. */
export async function readProblemCode(response: Response): Promise<'session_expired' | 'session_revoked'> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const code = (body as { code?: unknown }).code;
      if (code === 'session_revoked') return 'session_revoked';
    }
  } catch {
    /* cuerpo no JSON: conservador, conservar la cola */
  }
  return 'session_expired';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidPullPage(value: unknown): value is SyncPullPage {
  if (!isRecord(value)) return false;
  if (typeof value.cursor !== 'number' || !Number.isFinite(value.cursor) || value.cursor < 0) return false;
  if (typeof value.hasMore !== 'boolean') return false;
  if (!Array.isArray(value.learnerItems) || !Array.isArray(value.attempts) || !Array.isArray(value.plans)) {
    return false;
  }
  if (value.captures !== undefined && !Array.isArray(value.captures)) return false;
  if (value.contexts !== undefined && !Array.isArray(value.contexts)) return false;
  if (value.contentVersion !== null && typeof value.contentVersion !== 'string') return false;
  return true;
}

function resultsFromBody(body: unknown): SyncPushResultPayload[] | null {
  if (!isRecord(body) || !Array.isArray(body.results)) return null;
  const results: SyncPushResultPayload[] = [];
  for (const raw of body.results) {
    if (!isRecord(raw)) continue;
    const { mutation_id: id, status, reason } = raw;
    if (typeof id !== 'string' || typeof status !== 'string') continue;
    if (status !== 'accepted' && status !== 'duplicate' && status !== 'rejected') continue;
    results.push({
      mutation_id: id,
      status,
      ...(typeof reason === 'string' ? { reason } : {})
    });
  }
  return results;
}

/**
 * Un intento de sincronización: push de la outbox (lotes ≤200 en orden) y
 * después pull por cursor (páginas hasta `hasMore=false`).
 *
 * El servidor es idempotente: si un lote falla a medias se reintenta entero.
 * Los rechazados salen de la outbox y se guardan en `rejected` para que el
 * estudiante no pierda su texto.
 */
export async function runSync(options: RunSyncOptions): Promise<SyncResult> {
  const { store } = options;
  const now = options.now ?? Date.now;
  const fetchFn = options.fetch ?? globalThis.fetch;
  if (options.online === false) return { kind: 'offline' };
  if (typeof fetchFn !== 'function') {
    return { kind: 'retry', error: 'network', pending: await store.countOutbox() };
  }

  const pending = () => store.countOutbox();
  let pushed = 0;
  /** Hora del servidor de la última respuesta 200 (push/pull); PR3 la usa para lastValidatedAt. */
  let serverTime: string | undefined;

  // ---- push: en orden, lotes ≤200, sin pasar al pull si queda cola ----
  for (let guard = 0; guard < 100_000; guard += 1) {
    const all = await store.listOutbox();
    const batch = all.slice(0, OUTBOX_BATCH_SIZE);
    if (batch.length === 0) break;
    const ids = batch.map((m) => m.mutation_id);
    const body = {
      mutations: batch.map(({ mutation_id, type, occurred_at, payload }) => ({
        mutation_id,
        type,
        occurred_at,
        payload
      }))
    };

    let response: Response;
    try {
      response = await fetchFn('/api/v1/sync/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body)
      });
    } catch {
      await store.incrementOutboxAttempts(ids);
      return { kind: 'retry', error: 'network', pending: await pending() };
    }

    if (response.status === 401) {
      await store.incrementOutboxAttempts(ids);
      const code = await readProblemCode(response);
      return code === 'session_revoked' ? { kind: 'revoked' } : { kind: 'expired' };
    }
    if (response.status === 403) {
      return { kind: 'error', error: 'forbidden', pending: await pending() };
    }
    if (response.status >= 500) {
      await store.incrementOutboxAttempts(ids);
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    if (!response.ok) {
      return { kind: 'error', error: 'client', pending: await pending() };
    }

    let rawBody: unknown;
    try {
      rawBody = await response.json();
    } catch {
      await store.incrementOutboxAttempts(ids);
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    if (isRecord(rawBody) && typeof rawBody.serverTime === 'string') serverTime = rawBody.serverTime;
    const results = resultsFromBody(rawBody);
    if (!results) {
      await store.incrementOutboxAttempts(ids);
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    const byId = new Map(results.map((r) => [r.mutation_id, r]));
    if (batch.some((m) => !byId.has(m.mutation_id))) {
      // Respuesta incompleta: se reintenta el lote entero (idempotente).
      await store.incrementOutboxAttempts(ids);
      return { kind: 'retry', error: 'server', pending: await pending() };
    }

    const acceptedIds: string[] = [];
    const rejected: RejectedAnswer[] = [];
    for (const mutation of batch) {
      const result = byId.get(mutation.mutation_id);
      if (!result) continue;
      if (result.status === 'rejected') {
        rejected.push({
          mutation_id: mutation.mutation_id,
          type: mutation.type,
          payload: mutation.payload,
          occurred_at: mutation.occurred_at,
          reason: result.reason ?? 'unknown',
          rejected_at: now()
        });
      } else {
        acceptedIds.push(mutation.mutation_id);
      }
    }
    await store.applyPushResults({ acceptedIds, rejected });
    pushed += acceptedIds.length;
  }

  // ---- pull: push primero, luego páginas por cursor hasta hasMore=false ----
  let cursor = await store.getCursor();
  let pulled = 0;
  for (let guard = 0; guard < 100_000; guard += 1) {
    let response: Response;
    try {
      response = await fetchFn(`/api/v1/sync/pull?cursor=${encodeURIComponent(String(cursor))}`, {
        headers: { accept: 'application/json' },
        credentials: 'same-origin'
      });
    } catch {
      return { kind: 'retry', error: 'network', pending: await pending() };
    }

    if (response.status === 401) {
      const code = await readProblemCode(response);
      return code === 'session_revoked' ? { kind: 'revoked' } : { kind: 'expired' };
    }
    if (response.status === 403) {
      return { kind: 'error', error: 'forbidden', pending: await pending() };
    }
    if (response.status >= 500) {
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    if (!response.ok) {
      return { kind: 'error', error: 'client', pending: await pending() };
    }

    let rawPage: unknown;
    try {
      rawPage = await response.json();
    } catch {
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    if (!isValidPullPage(rawPage)) {
      return { kind: 'retry', error: 'server', pending: await pending() };
    }
    const page = rawPage;
    if (isRecord(rawPage) && typeof rawPage.serverTime === 'string') serverTime = rawPage.serverTime;
    await store.applyPullPage(page);
    pulled +=
      page.learnerItems.length +
      page.attempts.length +
      page.plans.length +
      (page.captures?.length ?? 0) +
      (page.contexts?.length ?? 0);
    cursor = page.cursor;
    if (!page.hasMore) break;
  }

  await store.markSynced(now());
  return { kind: 'synced', pushed, pulled, cursor, ...(serverTime ? { serverTime } : {}) };
}

/** Espera exponencial: 2 s, 4 s, 8 s… con tope de 5 min. */
export function backoffDelay(
  attempt: number,
  baseMs: number = RETRY_BASE_MS,
  maxMs: number = RETRY_MAX_MS
): number {
  const safeAttempt = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  return Math.min(maxMs, baseMs * 2 ** (safeAttempt - 1));
}

/** UUID v7 (48 bits de tiempo en ms + aleatorio), ordenado por creación. */
export function uuidv7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  const cryptoObj = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let timestamp = Math.max(0, Math.floor(Number.isFinite(nowMs) ? nowMs : Date.now()));
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // versión 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------------------------------------------------------------------------
// Estado de sincronización (store con contrato de Svelte)
// ---------------------------------------------------------------------------

export type SyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'retrying'
  | 'expired'
  | 'revoked'
  | 'error'
  | 'not_learner';

export interface SyncStatus {
  state: SyncState;
  /** Mutaciones pendientes en la outbox. */
  pending: number;
  /** Respuestas rechazadas visibles en Account. */
  rejected: number;
  /** Respuestas pendientes perdidas al revocar la sesión (c1app-meta). */
  lost: number;
  lastSyncAt: number | null;
  error: 'network' | 'server' | 'forbidden' | 'client' | 'unknown' | null;
}

export const INITIAL_SYNC_STATUS: SyncStatus = {
  state: 'idle',
  pending: 0,
  rejected: 0,
  lost: 0,
  lastSyncAt: null,
  error: null
};

export interface SyncStatusStore {
  subscribe(run: (value: SyncStatus) => void): () => void;
  get(): SyncStatus;
  set(value: SyncStatus): void;
}

/** Store mínima compatible con `$store` de Svelte y con Node (tests). */
export function createSyncStatusStore(initial: SyncStatus = INITIAL_SYNC_STATUS): SyncStatusStore {
  let value: SyncStatus = { ...initial };
  const subscribers = new Set<(value: SyncStatus) => void>();
  return {
    subscribe(run) {
      run(value);
      subscribers.add(run);
      return () => {
        subscribers.delete(run);
      };
    },
    get() {
      return value;
    },
    set(next) {
      if (next === value) return;
      value = next;
      for (const run of subscribers) run(value);
    }
  };
}

// ---------------------------------------------------------------------------
// Utilidades de presentación de rechazados (sin datos del banco)
// ---------------------------------------------------------------------------

/** Texto que escribió el estudiante en una respuesta rechazada (si lo hay). */
export function rejectedAnswerText(item: Pick<RejectedAnswer, 'type' | 'payload'>): string {
  if (!isRecord(item.payload)) return '';
  if (item.type === 'attempt.recorded') {
    const attempt = item.payload.attempt;
    if (!isRecord(attempt)) return '';
    const response = attempt.response;
    if (typeof response === 'string') return response;
    if (response === null || response === undefined) return '';
    try {
      return JSON.stringify(response);
    } catch {
      return '';
    }
  }
  if (item.type === 'first_encounter.completed') {
    return typeof item.payload.now_you === 'string' ? item.payload.now_you : '';
  }
  return '';
}

/** Hora local corta y estable para la lista de rechazados. */
export function formatRejectedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
