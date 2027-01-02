/**
 * H-205 PR2 · Base local (Dexie/IndexedDB) por usuario y metadatos de sesión.
 *
 * - `c1app-<user_id>`: una base por aprendiz con outbox, rechazados y caché de
 *   lo que devuelve el pull (ítems, intentos, plan, estimaciones, contenido,
 *   cola y fichas). Otra cuenta en el mismo navegador no abre ni ve esta base.
 * - `c1app-meta`: `user:<id>` (userId, role, displayName, lastValidatedAt,
 *   offlineUntil), `lastUser` y `lost:<id>` (cuántas respuestas pendientes se
 *   perdieron al revocar la sesión). Sin tokens, cookies ni correos.
 * - No guarda respuestas `/api` ni HTML: solo hechos y estado de aprendizaje.
 *
 * Versión de esquema: `USER_DB_VERSION`. Las migraciones futuras se añaden con
 * `this.version(n).stores({...}).upgrade(...)` sin editar versiones aplicadas.
 */
import Dexie, { type Table } from 'dexie';
import {
  uuidv7,
  type OutboxMutation,
  type RejectedAnswer,
  type SyncAttemptRecord,
  type SyncContextRecord,
  type SyncLearnerItemRecord,
  type SyncPlanRecord,
  type SyncPullPage,
  type SyncStore
} from './sync-core';
import type {
  OfflineItemPatch,
  OfflineLocalState,
  OfflineSessionBundle
} from './offline-core';
import {
  applyCaptureUpdate,
  buildCaptureCreatedPayload,
  buildCaptureUpdatePayload,
  localCaptureFromDraft,
  reconcileCaptureContexts,
  selectContextRemovalIds,
  validateCaptureDraft,
  validateCaptureUpdateFields,
  type CaptureChannel,
  type CaptureUpdateFields,
  type SyncCaptureRecord
} from './captures-core';

export const USER_DB_PREFIX = 'c1app-';
/**
 * v2 (H-302): añade `captures`; v3 (H-303): añade `contexts`. Las versiones
 * anteriores no se editan; una base v2 existente migra a v3 añadiendo la tabla
 * sin perder captures/outbox/rechazados.
 */
export const USER_DB_VERSION = 3;
export const META_DB_NAME = 'c1app-meta';
/** Ventana de sesión sin conexión (pwa-seguridad.md §3; RN-58). */
export const OFFLINE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface SyncQueueRecord {
  id: string;
  date?: string;
  [key: string]: unknown;
}

export interface SyncEncounterRecord {
  id: string;
  [key: string]: unknown;
}

interface SyncStateRecord {
  id: 'state';
  cursor: number;
  lastSyncAt: number | null;
}

interface EstimatesRecord {
  id: 'current';
  value: unknown;
}

interface ContentRecord {
  id: 'current';
  version: string | null;
}

interface UserDatabase extends Dexie {
  outbox: Table<OutboxMutation, string>;
  rejected: Table<RejectedAnswer, string>;
  learnerItems: Table<SyncLearnerItemRecord, string>;
  attempts: Table<SyncAttemptRecord, string>;
  plans: Table<SyncPlanRecord, string>;
  estimates: Table<EstimatesRecord, string>;
  content: Table<ContentRecord, string>;
  queue: Table<SyncQueueRecord, string>;
  encounters: Table<SyncEncounterRecord, string>;
  syncState: Table<SyncStateRecord, string>;
  /** H-302: capturas del lector (propias; incluye `sentence` privada del dueño). */
  captures: Table<SyncCaptureRecord, string>;
  /** H-303: contextos propios (delta por cursor; `book` privado del dueño). */
  contexts: Table<SyncContextRecord, string>;
}

const userDbs = new Map<string, UserDatabase>();

/** Nombre seguro de la base del usuario; el id viene del servidor (`/me`). */
export function userDbName(userId: string): string {
  const id = String(userId ?? '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)) {
    throw new Error('Invalid learner id for the local database');
  }
  return `${USER_DB_PREFIX}${id}`;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Copia JSON-safe antes de guardar en IndexedDB: los objetos que vienen de
 * `$state` de Svelte son proxies y `structuredClone`/Dexie lanzan DataCloneError.
 */
function plainClone<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function createUserDatabase(name: string): UserDatabase {
  const db = new Dexie(name) as UserDatabase;
  // v1 (H-205 PR2/PR3): no se edita; las bases existentes la conservan.
  db.version(1).stores({
    outbox: 'mutation_id, occurred_at, type',
    rejected: 'mutation_id, rejected_at, occurred_at',
    learnerItems: 'id, serverSeq',
    attempts: 'id, learnerItemId, occurredAt, serverSeq',
    plans: 'id, serverSeq, weekStart',
    estimates: 'id',
    content: 'id',
    queue: 'id, date',
    encounters: 'id',
    syncState: 'id'
  });
  // v2 (H-302): capturas del lector (se indexan por capítulo y serverSeq).
  db.version(2).stores({
    captures: 'id, chapterId, serverSeq'
  });
  // v3 (H-303): contextos propios (por ítem y serverSeq). Sin pérdida de datos:
  // Dexie añade la tabla al abrir una base v2 existente.
  db.version(3).stores({
    contexts: 'id, learnerItemId, serverSeq'
  });
  return db;
}

/** Abre (o reutiliza) la base local del usuario. Solo en el navegador. */
export function getUserDb(userId: string): UserDatabase {
  const name = userDbName(userId);
  let db = userDbs.get(name);
  if (!db) {
    db = createUserDatabase(name);
    userDbs.set(name, db);
  }
  return db;
}

/** Borra la base local del usuario (sin tocar `c1app-meta`). */
export async function deleteUserDatabase(userId: string): Promise<void> {
  const name = userDbName(userId);
  const cached = userDbs.get(name);
  if (cached) {
    cached.close();
    userDbs.delete(name);
  }
  if (!hasIndexedDb()) return;
  try {
    await Dexie.delete(name);
  } catch {
    /* base inexistente o bloqueada: no es un error de la UI */
  }
}

/** `navigator.storage.persist()`: evita que el navegador borre la base. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage) return null;
  const storage = navigator.storage as StorageManager & { persist?: () => Promise<boolean> };
  if (typeof storage.persist !== 'function') return null;
  try {
    return await storage.persist();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// c1app-meta
// ---------------------------------------------------------------------------

interface MetaUserRecord {
  key: string;
  kind: 'user';
  userId: string;
  role: string;
  displayName: string;
  lastValidatedAt: number;
  offlineUntil: number;
}

interface MetaLastUserRecord {
  key: 'lastUser';
  kind: 'lastUser';
  userId: string;
}

interface MetaLostRecord {
  key: string;
  kind: 'lost';
  userId: string;
  count: number;
  recordedAt: number;
}

/**
 * Cierre de sesión sin red con pendientes (pwa-seguridad.md §4.2): la sesión
 * del servidor se revoca en el siguiente arranque online (`POST
 * /account?/signout`).
 */
interface MetaPendingRevokeRecord {
  key: string;
  kind: 'pendingRevoke';
  userId: string;
  requestedAt: number;
}

type MetaRecord =
  | MetaUserRecord
  | MetaLastUserRecord
  | MetaLostRecord
  | MetaPendingRevokeRecord;

interface MetaDatabase extends Dexie {
  meta: Table<MetaRecord, string>;
}

let metaDb: MetaDatabase | null = null;

function getMetaDb(): MetaDatabase {
  if (!metaDb) {
    const db = new Dexie(META_DB_NAME) as MetaDatabase;
    db.version(1).stores({ meta: 'key' });
    metaDb = db;
  }
  return metaDb;
}

async function readMeta(key: string): Promise<MetaRecord | undefined> {
  if (!hasIndexedDb()) return undefined;
  try {
    return await getMetaDb().meta.get(key);
  } catch {
    return undefined;
  }
}

async function writeMeta(record: MetaRecord): Promise<void> {
  if (!hasIndexedDb()) return;
  await getMetaDb().meta.put(record);
}

function isMetaUser(record: MetaRecord | undefined): record is MetaUserRecord {
  return Boolean(record) && record?.kind === 'user';
}

function isMetaLost(record: MetaRecord | undefined): record is MetaLostRecord {
  return Boolean(record) && record?.kind === 'lost';
}

function isMetaPendingRevoke(record: MetaRecord | undefined): record is MetaPendingRevokeRecord {
  return Boolean(record) && record?.kind === 'pendingRevoke';
}

export interface RememberedUser {
  userId: string;
  role: string;
  displayName: string;
  lastValidatedAt: number;
  offlineUntil: number;
}

export interface LearnerIdentityInput {
  userId: string;
  role: string;
  displayName: string;
}

/** Guarda la identidad validada por `/api/v1/me` (sin correo ni tokens). */
export async function rememberLearner(input: LearnerIdentityInput, now: number): Promise<void> {
  const name = userDbName(input.userId);
  const id = name.slice(USER_DB_PREFIX.length);
  const record: MetaUserRecord = {
    key: `user:${id}`,
    kind: 'user',
    userId: id,
    role: input.role,
    displayName: input.displayName,
    lastValidatedAt: now,
    offlineUntil: now + OFFLINE_WINDOW_MS
  };
  await writeMeta(record);
  await writeMeta({ key: 'lastUser', kind: 'lastUser', userId: id });
}

/** Renueva `lastValidatedAt`/`offlineUntil` tras una respuesta autenticada. */
export async function renewValidation(userId: string, now: number): Promise<void> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  const existing = await readMeta(`user:${id}`);
  if (!isMetaUser(existing)) return;
  await writeMeta({ ...existing, lastValidatedAt: now, offlineUntil: now + OFFLINE_WINDOW_MS });
}

export async function getUserMeta(userId: string): Promise<RememberedUser | null> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  const record = await readMeta(`user:${id}`);
  if (!isMetaUser(record)) return null;
  return {
    userId: record.userId,
    role: record.role,
    displayName: record.displayName,
    lastValidatedAt: record.lastValidatedAt,
    offlineUntil: record.offlineUntil
  };
}

/** Último usuario validado en este navegador (o null). */
export async function getLastUserId(): Promise<string | null> {
  const record = await readMeta('lastUser');
  if (!record || record.kind !== 'lastUser') return null;
  return record.userId;
}

/**
 * Al entrar tutor/admin no hay modo sin conexión: se olvida el último aprendiz
 * para que un arranque offline posterior no abra su base local. Su base se
 * conserva para cuando vuelva a entrar con conexión.
 */
export async function clearLastUserId(): Promise<void> {
  if (!hasIndexedDb()) return;
  try {
    await getMetaDb().meta.delete('lastUser');
  } catch {
    /* nada */
  }
}

/**
 * Borra la entrada `user:<id>` y `lastUser` si coincide. Conserva `lost:<id>`
 * para poder avisar cuántas respuestas pendientes se perdieron al revocar.
 */
export async function forgetUser(userId: string): Promise<void> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  if (!hasIndexedDb()) return;
  try {
    const db = getMetaDb();
    const last = await db.meta.get('lastUser');
    await db.meta.delete(`user:${id}`);
    if (last && last.kind === 'lastUser' && last.userId === id) {
      await db.meta.delete('lastUser');
    }
  } catch {
    /* sin meta: nada que borrar */
  }
}

/** Suma respuestas pendientes perdidas por `session_revoked` (solo el número). */
export async function recordLostAnswers(userId: string, count: number, now = Date.now()): Promise<void> {
  if (count <= 0) return;
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  const existing = await readMeta(`lost:${id}`);
  const previous = isMetaLost(existing) ? existing.count : 0;
  await writeMeta({
    key: `lost:${id}`,
    kind: 'lost',
    userId: id,
    count: previous + count,
    recordedAt: now
  });
}

export async function getLostAnswers(userId: string): Promise<number> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  const record = await readMeta(`lost:${id}`);
  return isMetaLost(record) ? record.count : 0;
}

export async function clearLostAnswers(userId: string): Promise<void> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  if (!hasIndexedDb()) return;
  try {
    await getMetaDb().meta.delete(`lost:${id}`);
  } catch {
    /* nada */
  }
}

// ---------------------------------------------------------------------------
// Outbox, rechazados y caché de pull
// ---------------------------------------------------------------------------

export interface OutboxMutationInput {
  type: string;
  payload: unknown;
  /** Hora del hecho (ISO UTC); por defecto ahora. */
  occurredAt?: string;
  /** Solo para tests/reintentos idempotentes; por defecto UUID v7 nuevo. */
  mutationId?: string;
}

function outboxOrder(a: OutboxMutation, b: OutboxMutation): number {
  const ta = Date.parse(a.occurred_at);
  const tb = Date.parse(b.occurred_at);
  const diff = (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
  if (diff !== 0) return diff;
  return a.mutation_id.localeCompare(b.mutation_id);
}

async function resolveUserId(userId?: string): Promise<string | null> {
  if (userId) return userDbName(userId).slice(USER_DB_PREFIX.length);
  const last = await getLastUserId();
  return last ? userDbName(last).slice(USER_DB_PREFIX.length) : null;
}

/**
 * Encola una mutación en la outbox del usuario (por defecto el activo).
 * La usa PR3 al practicar sin conexión y los tests; no se envía sola: el
 * controlador la sube en el siguiente `requestSync`.
 */
export async function enqueueMutation(
  input: OutboxMutationInput,
  userId?: string
): Promise<OutboxMutation> {
  if (!hasIndexedDb()) throw new Error('IndexedDB is not available');
  if (!input || typeof input.type !== 'string' || !input.type.trim()) {
    throw new Error('A mutation type is required');
  }
  const id = await resolveUserId(userId);
  if (!id) throw new Error('No active learner');
  const db = getUserDb(id);
  const now = Date.now();
  const mutationId = input.mutationId ?? uuidv7(now);
  const occurredAt = input.occurredAt ?? new Date(now).toISOString();
  const record: OutboxMutation = {
    mutation_id: mutationId,
    type: input.type,
    payload: plainClone(input.payload),
    occurred_at: occurredAt,
    attempts: 0,
    created_at: now
  };
  const existing = await db.outbox.get(mutationId);
  if (existing) return existing;
  await db.outbox.add(record);
  return record;
}

/** Outbox del usuario en orden de envío (por defecto el activo). */
export async function listOutbox(userId?: string): Promise<OutboxMutation[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  const rows = await getUserDb(id).outbox.toArray();
  return rows.sort(outboxOrder);
}

/** Rechazados visibles del usuario, del más reciente al más antiguo. */
export async function listRejectedAnswers(userId?: string): Promise<RejectedAnswer[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  try {
    const rows = await getUserDb(id).rejected.toArray();
    return rows.sort((a, b) => {
      if (b.rejected_at !== a.rejected_at) return b.rejected_at - a.rejected_at;
      return b.mutation_id.localeCompare(a.mutation_id);
    });
  } catch {
    return [];
  }
}

export interface UserSyncCounts {
  pending: number;
  rejected: number;
  lastSyncAt: number | null;
  lost: number;
}

/** Contadores para el estado discreto de Account. */
export async function getUserSyncCounts(userId: string): Promise<UserSyncCounts> {
  const empty: UserSyncCounts = { pending: 0, rejected: 0, lastSyncAt: null, lost: 0 };
  if (!hasIndexedDb()) return empty;
  try {
    const db = getUserDb(userId);
    const [pending, rejected, state, lost] = await Promise.all([
      db.outbox.count(),
      db.rejected.count(),
      db.syncState.get('state'),
      getLostAnswers(userId)
    ]);
    return { pending, rejected, lastSyncAt: state?.lastSyncAt ?? null, lost };
  } catch {
    return empty;
  }
}

/** Lectura de la caché del pull (para PR3 y verificación). */
export async function getCachedLearnerItems(userId?: string): Promise<SyncLearnerItemRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  return getUserDb(id).learnerItems.toArray();
}

export async function getCachedAttempts(userId?: string): Promise<SyncAttemptRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  return getUserDb(id).attempts.toArray();
}

export async function getCachedContentVersion(userId?: string): Promise<string | null> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return null;
  return (await getUserDb(id).content.get('current'))?.version ?? null;
}

// ---------------------------------------------------------------------------
// H-302 · capturas del lector: caché local, outbox y LWW optimista
// ---------------------------------------------------------------------------

const DEVICE_ID_KEY = 'c1app-device-id';
let memoryDeviceId: string | null = null;

/**
 * Id de dispositivo para el desempate LWW de `capture.updated` (sync.md §2:
 * `updated_at` y, a igualdad, id de dispositivo mayor). Estable en el
 * navegador (`localStorage`); sin almacenamiento (tests Node) usa uno en
 * memoria. No es PII ni token.
 */
export async function getDeviceId(): Promise<string> {
  if (typeof localStorage !== 'undefined') {
    try {
      const existing = localStorage.getItem(DEVICE_ID_KEY);
      if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
      const fresh = uuidv7();
      localStorage.setItem(DEVICE_ID_KEY, fresh);
      return fresh;
    } catch {
      /* almacenamiento no disponible: id en memoria */
    }
  }
  if (!memoryDeviceId) memoryDeviceId = uuidv7();
  return memoryDeviceId;
}

export interface CreateOfflineCaptureInput {
  chapterId: string;
  selection: string;
  /** Frase privada opcional (≤40 palabras). */
  sentence?: string | null;
  channel: CaptureChannel;
  /** Encargo tanda 2 · glosa/significado elegido (rail + capture.created). */
  gloss?: string | null;
  /** Encargo tanda 2 · acepción PHaVE elegida (si el significado es PHaVE). */
  senseId?: string | null;
  /** Puntos 51/55 · campos nuevos opcionales (se envían en capture.created). */
  reviewChoice?: 'review' | 'skip' | null;
  reviewReason?: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
  meaningStatus?: 'verified' | 'unverified';
  meaningCheckedAt?: string | null;
  now?: number;
}

export interface OfflineCaptureResult {
  capture: SyncCaptureRecord;
  mutation: OutboxMutation;
}

/**
 * H-302 · captura sin conexión (o cuando falla el create online): guarda la
 * captura en Dexie **sin glosa ni triage** y encola `capture.created` en la
 * outbox. Al sincronizar, el pull trae la misma captura con `gloss` y el
 * triage/estado que content calcule (H-303 completa triage).
 *
 * - `id` de captura y `mutation_id`: UUID v7 del cliente.
 * - `sentence` es privada: solo se guarda en la base local del usuario y se
 *   envía al propio servidor; nunca a logs/URLs.
 */
export async function createOfflineCapture(
  input: CreateOfflineCaptureInput,
  userId?: string
): Promise<OfflineCaptureResult> {
  if (!hasIndexedDb()) throw new Error('IndexedDB is not available');
  const id = await resolveUserId(userId);
  if (!id) throw new Error('No active learner');
  const validation = validateCaptureDraft({
    chapterId: input.chapterId,
    selection: input.selection,
    sentence: input.sentence,
    channel: input.channel,
    gloss: input.gloss ?? null,
    senseId: input.senseId ?? null,
    reviewChoice: input.reviewChoice ?? null,
    reviewReason: input.reviewReason ?? null,
    meaningStatus: input.meaningStatus ?? 'unverified',
    meaningCheckedAt: input.meaningCheckedAt ?? null
  });
  if (!validation.ok) throw new Error(validation.error);
  const db = getUserDb(id);
  const nowMs = input.now ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const captureId = uuidv7(nowMs);
  const mutationId = uuidv7(nowMs);
  const capture = localCaptureFromDraft({
    id: captureId,
    draft: validation.value,
    createdAt: nowIso
  });
  const mutation: OutboxMutation = {
    mutation_id: mutationId,
    type: 'capture.created',
    payload: plainClone(
      buildCaptureCreatedPayload({
        id: captureId,
        chapterId: validation.value.chapterId,
        selection: validation.value.selection,
        sentence: validation.value.sentence,
        channel: validation.value.channel,
        gloss: validation.value.gloss,
        senseId: validation.value.senseId,
        // Solo se envían los campos nuevos si el llamante los aportó. Si no
        // (captura offline sin comprobar/glosa), el outbox va sin
        // meaning_status/review_* y el servidor aplica sus defaults por la
        // vía legacy; si se enviara `meaning_status:'unverified'` sin
        // gloss/sense, createReaderCapture lo rechazaría como invalid_meaning.
        reviewChoice: input.reviewChoice,
        reviewReason: input.reviewReason,
        meaningStatus: input.meaningStatus,
        meaningCheckedAt: input.meaningCheckedAt ?? null
      })
    ),
    occurred_at: nowIso,
    attempts: 0,
    created_at: nowMs
  };
  await db.transaction('rw', [db.captures, db.outbox], async () => {
    await db.captures.put(plainClone(capture));
    await db.outbox.add(mutation);
  });
  return { capture, mutation };
}

export interface UpdateCaptureOfflineInput {
  captureId: string;
  fields: CaptureUpdateFields;
  now?: number;
}

/**
 * H-302/H-303 · edición de una captura (triage, chunk, frase…) con LWW por
 * campo: aplica el cambio de forma optimista en Dexie y encola
 * `capture.updated` (`updated_at` del cliente + `device_id`). El servidor
 * resuelve empates y el pull trae la versión vigente. H-302 no lo usa desde la
 * UI (el triage es H-303); queda listo para Reader/H-303.
 */
export async function updateCaptureOffline(
  input: UpdateCaptureOfflineInput,
  userId?: string
): Promise<OfflineCaptureResult> {
  if (!hasIndexedDb()) throw new Error('IndexedDB is not available');
  const id = await resolveUserId(userId);
  if (!id) throw new Error('No active learner');
  const validation = validateCaptureUpdateFields(input.fields);
  if (!validation.ok) throw new Error(validation.error);
  const db = getUserDb(id);
  const existing = await db.captures.get(input.captureId);
  if (!existing) throw new Error('capture_not_found');
  const nowMs = input.now ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const deviceId = await getDeviceId();
  const updated = applyCaptureUpdate(existing, validation.value);
  const mutation: OutboxMutation = {
    mutation_id: uuidv7(nowMs),
    type: 'capture.updated',
    payload: plainClone(
      buildCaptureUpdatePayload({
        captureId: input.captureId,
        fields: validation.value,
        updatedAt: nowIso,
        deviceId
      })
    ),
    occurred_at: nowIso,
    attempts: 0,
    created_at: nowMs
  };
  await db.transaction('rw', [db.captures, db.outbox], async () => {
    await db.captures.put(plainClone(updated));
    await db.outbox.add(mutation);
  });
  return { capture: updated, mutation };
}

/** Capturas locales del usuario (orden de creación) para Reader/lista. */
export async function listLocalCaptures(userId?: string): Promise<SyncCaptureRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  const rows = await getUserDb(id).captures.toArray();
  return rows.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/** Capturas locales de un capítulo (incluye las offline aún sin glosa/triage). */
export async function listChapterCaptures(
  chapterId: string,
  userId?: string
): Promise<SyncCaptureRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  const rows = await getUserDb(id).captures.where('chapterId').equals(chapterId).toArray();
  return rows.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

export async function getLocalCapture(
  captureId: string,
  userId?: string
): Promise<SyncCaptureRecord | null> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return null;
  return (await getUserDb(id).captures.get(captureId)) ?? null;
}

/** Cachea (o actualiza) una captura del servidor en la base local, sin encolar. */
export async function saveLocalCapture(
  capture: SyncCaptureRecord,
  userId?: string
): Promise<void> {
  if (!hasIndexedDb()) return;
  const id = await resolveUserId(userId);
  if (!id) return;
  await getUserDb(id).captures.put(plainClone(capture));
}

/** H-303: contextos locales del usuario (orden por `serverSeq`/creación). */
export async function listLocalContexts(userId?: string): Promise<SyncContextRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  const rows = await getUserDb(id).contexts.toArray();
  return rows.sort((a, b) => {
    const sa = typeof a.serverSeq === 'number' ? a.serverSeq : 0;
    const sb = typeof b.serverSeq === 'number' ? b.serverSeq : 0;
    if (sa !== sb) return sa - sb;
    return a.id.localeCompare(b.id);
  });
}

/** H-303: contextos locales de un `LearnerItem` (p. ej. `book` para H-304). */
export async function listItemContexts(
  learnerItemId: string,
  userId?: string
): Promise<SyncContextRecord[]> {
  const id = await resolveUserId(userId);
  if (!id || !hasIndexedDb()) return [];
  const rows = await getUserDb(id).contexts.where('learnerItemId').equals(learnerItemId).toArray();
  return rows.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/** Implementación Dexie de `SyncStore` para el motor (`sync-core.runSync`). */
export function createDexieSyncStore(userId: string): SyncStore {
  const db = getUserDb(userId);
  return {
    async listOutbox() {
      const rows = await db.outbox.toArray();
      return rows.sort(outboxOrder);
    },
    async countOutbox() {
      return db.outbox.count();
    },
    async applyPushResults({ acceptedIds, rejected }) {
      await db.transaction('rw', db.outbox, db.rejected, async () => {
        if (acceptedIds.length > 0) await db.outbox.bulkDelete(acceptedIds);
        if (rejected.length > 0) {
          await db.rejected.bulkPut(rejected);
          await db.outbox.bulkDelete(rejected.map((item) => item.mutation_id));
        }
      });
    },
    async incrementOutboxAttempts(ids) {
      if (ids.length === 0) return;
      await db.transaction('rw', db.outbox, async () => {
        await db.outbox
          .where('mutation_id')
          .anyOf(ids)
          .modify((row) => {
            row.attempts = (row.attempts ?? 0) + 1;
          });
      });
    },
    async getCursor() {
      return (await db.syncState.get('state'))?.cursor ?? 0;
    },
    async applyPullPage(page: SyncPullPage) {
      await db.transaction(
        'rw',
        [
          db.learnerItems,
          db.attempts,
          db.plans,
          db.captures,
          db.contexts,
          db.estimates,
          db.content,
          db.syncState
        ],
        async () => {
          if (page.learnerItems.length > 0) await db.learnerItems.bulkPut(page.learnerItems);
          if (page.attempts.length > 0) await db.attempts.bulkPut(page.attempts);
          if (page.plans.length > 0) await db.plans.bulkPut(page.plans);
          // H-302: el servidor manda; la captura creada offline (mismo id) recibe
          // aquí su glosa/triage y `serverSeq`.
          //
          // H-303 (aprobado A): `contexts` es delta por cursor sin tombstones; los
          // borrados se reconcilian con la captura actualizada:
          // - `learnerItemId` local X → null: el ítem X se borró por re-triage
          //   (prístino); fuera el ítem local y TODOS sus contexts.
          // - captura que deja de ser `high_value` con sense (book_only /
          //   low_frequency / high sin sense) e ítem conservado: fuera solo el
          //   context `source=captureId` (si el ítem se borró, ya cayó arriba).
          // - `high_value` + sense + ítem: el context llega en el delta y se
          //   conserva; un context nuevo/actualizado se aplica por `bulkPut`.
          if (page.captures && page.captures.length > 0) {
            if (page.contexts !== undefined) {
              for (const capture of page.captures) {
                const previous = await db.captures.get(capture.id);
                const reconciliation = reconcileCaptureContexts(previous, capture);
                // `source` NO es índice de `contexts` (v3: id, learnerItemId, serverSeq):
                // un `.where('source')` lanzaría SchemaError. Se seleccionan los ids en
                // memoria (función pura testeada) y se borran con bulkDelete; los contexts
                // del ítem borrado caen por la misma selección (cascada lógica en cliente).
                if (
                  reconciliation.deleteItemId === null &&
                  reconciliation.removeSourceContextCaptureId === null
                ) {
                  continue;
                }
                const allContexts = await db.contexts.toArray();
                const contextIds = selectContextRemovalIds(allContexts, reconciliation);
                if (contextIds.length > 0) await db.contexts.bulkDelete(contextIds);
                if (reconciliation.deleteItemId) {
                  await db.learnerItems.delete(reconciliation.deleteItemId);
                }
              }
            }
            await db.captures.bulkPut(page.captures);
          }
          // H-303: contexts propios (delta por cursor; `book` privado del dueño).
          if (page.contexts !== undefined && page.contexts.length > 0) {
            await db.contexts.bulkPut(page.contexts);
          }
          await db.estimates.put({ id: 'current', value: page.estimates ?? null });
          await db.content.put({ id: 'current', version: page.contentVersion ?? null });
          const previous = await db.syncState.get('state');
          await db.syncState.put({
            id: 'state',
            cursor: page.cursor,
            lastSyncAt: previous?.lastSyncAt ?? null
          });
        }
      );
    },
    async markSynced(at: number) {
      await db.transaction('rw', db.syncState, async () => {
        const previous = await db.syncState.get('state');
        await db.syncState.put({ id: 'state', cursor: previous?.cursor ?? 0, lastSyncAt: at });
      });
    }
  };
}

// ---------------------------------------------------------------------------
// H-205 PR3 · Sesión offline: bundle de Today/practice, estado local y
// mutaciones pendientes de revocar / borrado de cachés de usuario.
// ---------------------------------------------------------------------------

const OFFLINE_BUNDLE_KEY = 'offline-session';
const OFFLINE_STATE_KEY = 'offline-state';

/** Guarda el bundle de `GET /api/v1/sync/offline-session` (cola/fichas/Today). */
export async function saveOfflineBundle(
  userId: string,
  bundle: OfflineSessionBundle
): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = getUserDb(userId);
  await db.queue.put({ id: OFFLINE_BUNDLE_KEY, date: bundle.localDay, bundle: plainClone(bundle) });
  const existing = await db.queue.get(OFFLINE_STATE_KEY);
  const state = existing?.state as OfflineLocalState | undefined;
  if (!state || state.localDay !== bundle.localDay) {
    await db.queue.put({
      id: OFFLINE_STATE_KEY,
      date: bundle.localDay,
      state: {
        localDay: bundle.localDay,
        answeredTurnIds: [],
        pendingTurnIds: [],
        movedUp: [],
        startedAt: null,
        closedAt: null,
        sessionId: null,
        sessionCompleted: false
      } satisfies OfflineLocalState
    });
  }
}

export async function getOfflineBundle(userId: string): Promise<OfflineSessionBundle | null> {
  if (!hasIndexedDb()) return null;
  try {
    const row = await getUserDb(userId).queue.get(OFFLINE_BUNDLE_KEY);
    const bundle = row?.bundle as OfflineSessionBundle | undefined;
    return bundle ?? null;
  } catch {
    return null;
  }
}

export async function getOfflineLocalState(userId: string): Promise<OfflineLocalState | null> {
  if (!hasIndexedDb()) return null;
  try {
    const row = await getUserDb(userId).queue.get(OFFLINE_STATE_KEY);
    return (row?.state as OfflineLocalState | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function saveOfflineLocalState(
  userId: string,
  state: OfflineLocalState
): Promise<void> {
  if (!hasIndexedDb()) return;
  await getUserDb(userId).queue.put({
    id: OFFLINE_STATE_KEY,
    date: state.localDay,
    state: plainClone(state)
  });
}

/** Aplica el `item` de un outcome (o `itemAfter` de un FE) a la caché local. */
export async function applyLocalItemPatch(
  userId: string,
  learnerItemId: string,
  patch: OfflineItemPatch
): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = getUserDb(userId);
  const safe = plainClone(patch);
  await db.transaction('rw', db.learnerItems, async () => {
    const current = await db.learnerItems.get(learnerItemId);
    if (!current) return;
    const next: SyncLearnerItemRecord = { ...current };
    next.masteryState = safe.masteryState;
    next.receptiveFsrs = safe.receptiveFsrs;
    next.productiveFsrs = safe.productiveFsrs;
    if (safe.advanceDays) next.advanceDays = safe.advanceDays;
    if (safe.consecutiveAgain) next.consecutiveAgain = safe.consecutiveAgain;
    if (typeof safe.version === 'number') next.version = safe.version;
    await db.learnerItems.put(next);
  });
}

/** ¿Existe la base local del usuario? (para decidir el modo local offline). */
export async function userDatabaseExists(userId: string): Promise<boolean> {
  if (!hasIndexedDb()) return false;
  try {
    return await Dexie.exists(userDbName(userId));
  } catch {
    return false;
  }
}

// ---- pendingRevoke (pwa §4.2) ----

export async function recordPendingRevoke(userId: string, now = Date.now()): Promise<void> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  await writeMeta({ key: `pendingRevoke:${id}`, kind: 'pendingRevoke', userId: id, requestedAt: now });
}

export async function getPendingRevoke(userId: string): Promise<MetaPendingRevokeRecord | null> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  const record = await readMeta(`pendingRevoke:${id}`);
  return isMetaPendingRevoke(record) ? record : null;
}

export async function listPendingRevokes(): Promise<Array<{ userId: string; requestedAt: number }>> {
  if (!hasIndexedDb()) return [];
  try {
    const rows = await getMetaDb().meta.toArray();
    return rows
      .filter(isMetaPendingRevoke)
      .map((record) => ({ userId: record.userId, requestedAt: record.requestedAt }));
  } catch {
    return [];
  }
}

export async function clearPendingRevoke(userId: string): Promise<void> {
  const id = userDbName(userId).slice(USER_DB_PREFIX.length);
  if (!hasIndexedDb()) return;
  try {
    await getMetaDb().meta.delete(`pendingRevoke:${id}`);
  } catch {
    /* nada */
  }
}

/** Borra solo cachés de CacheStorage con datos de ese usuario (por §2 no hay). */
export async function deleteUserCaches(userId: string): Promise<void> {
  if (typeof caches === 'undefined' || !userId) return;
  try {
    const keys = await caches.keys();
    for (const key of keys) {
      if (key.includes(userId)) await caches.delete(key);
    }
  } catch {
    /* sin CacheStorage */
  }
}
