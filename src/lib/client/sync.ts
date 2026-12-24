/**
 * H-205 PR2 · Controlador de sincronización en el navegador.
 *
 * - Identidad: `/api/v1/me` → solo `learner` sincroniza; tutor/admin no tienen
 *   base local ni cola (pwa-seguridad.md §3).
 * - Al abrir, al recuperar `online`, cada 5 min y al terminar una sesión
 *   (`notifySessionEnded`, que usará PR3): push primero y pull después.
 * - Reintentos con espera exponencial 2 s, 4 s… hasta 5 min ante red/5xx.
 * - 401 `session_expired`: conserva cola y base; `session_revoked`: borra la
 *   base sin subirla, cuenta las respuestas perdidas en `c1app-meta` y vuelve
 *   a `/sign-in`.
 * - El estado visible está en `syncStatus` (lo pinta Account para learners).
 */
import {
  backoffDelay,
  createSyncStatusStore,
  INITIAL_SYNC_STATUS,
  readProblemCode,
  runSync,
  SYNC_INTERVAL_MS,
  type OutboxMutation,
  type RejectedAnswer,
  type SyncStatus,
  type SyncStore
} from './sync-core';
import {
  clearLastUserId,
  clearLostAnswers,
  createDexieSyncStore,
  deleteUserDatabase,
  enqueueMutation,
  forgetUser,
  getLastUserId,
  getUserMeta,
  getUserSyncCounts,
  listRejectedAnswers,
  recordLostAnswers,
  rememberLearner,
  renewValidation,
  requestPersistentStorage,
  type LearnerIdentityInput,
  type OutboxMutationInput
} from './db';

export const syncStatus = createSyncStatusStore();

type IdentityLookup =
  | { kind: 'learner'; identity: LearnerIdentityInput }
  | { kind: 'not_learner'; identity: LearnerIdentityInput }
  | { kind: 'expired' }
  | { kind: 'revoked' }
  | { kind: 'offline' }
  | { kind: 'retry' }
  | { kind: 'error' };

let started = false;
let booted = false;
let bootOffline = false;
let activeRole: string | null = null;
let userId: string | null = null;
let store: SyncStore | null = null;
let running: Promise<void> | null = null;
let retryAttempt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function setStatus(patch: Partial<SyncStatus>): void {
  syncStatus.set({ ...syncStatus.get(), ...patch });
}

function resetRetry(): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(): void {
  if (retryTimer !== null || !isOnline()) return;
  const delay = backoffDelay(Math.max(1, retryAttempt));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (isOnline()) void requestSync();
  }, delay);
}

function clearIdentityInMemory(): void {
  userId = null;
  store = null;
  booted = false;
  bootOffline = false;
  activeRole = null;
}

async function refreshFromDb(patch: Partial<SyncStatus> = {}): Promise<void> {
  if (!store || !userId) {
    setStatus(patch);
    return;
  }
  try {
    const counts = await getUserSyncCounts(userId);
    setStatus({
      pending: counts.pending,
      rejected: counts.rejected,
      lost: counts.lost,
      lastSyncAt: counts.lastSyncAt,
      ...patch
    });
  } catch {
    setStatus(patch);
  }
}

async function lookupIdentity(): Promise<IdentityLookup> {
  let response: Response;
  try {
    response = await fetch('/api/v1/me', {
      headers: { accept: 'application/json' },
      credentials: 'same-origin'
    });
  } catch {
    return { kind: 'offline' };
  }
  if (response.status === 401) {
    const code = await readProblemCode(response);
    return { kind: code === 'session_revoked' ? 'revoked' : 'expired' };
  }
  if (response.status === 403) return { kind: 'error' };
  if (response.status >= 500) return { kind: 'retry' };
  if (!response.ok) return { kind: 'error' };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: 'retry' };
  }
  if (!body || typeof body !== 'object') return { kind: 'error' };
  const user = (body as { user?: unknown }).user;
  if (!user || typeof user !== 'object') return { kind: 'error' };
  const { id, role, displayName } = user as { id?: unknown; role?: unknown; displayName?: unknown };
  if (typeof id !== 'string' || typeof role !== 'string') return { kind: 'error' };
  const identity: LearnerIdentityInput = {
    userId: id,
    role,
    displayName: typeof displayName === 'string' ? displayName : ''
  };
  return role === 'learner' ? { kind: 'learner', identity } : { kind: 'not_learner', identity };
}

/**
 * Rutas públicas (sin sesión): no se consulta `/api/v1/me`, no se abre la base
 * ni se redirige. Evita 401 en consola en `/sign-in*`, `/auth*` y
 * `/offline-shell` (el shell offline también existe en la PWA de PR1).
 */
export function isPublicSyncPath(pathname: string): boolean {
  return (
    pathname === '/sign-in' ||
    pathname.startsWith('/sign-in/') ||
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/offline-shell' ||
    pathname.startsWith('/offline-shell/')
  );
}

async function boot(): Promise<boolean> {
  // En rutas públicas no se abre la base ni se pide /me: tras una revocación
  // se vuelve a /sign-in y no hay que recrear la base antes de entrar; en
  // /sign-in/check-email (y /auth*, /offline-shell) no hay sesión que validar.
  if (typeof window !== 'undefined' && isPublicSyncPath(window.location.pathname)) return false;
  if (booted && store) return true;
  if (booted && activeRole && activeRole !== 'learner') return false;

  // Sin red: si el último usuario validado era aprendiz, se abre su base para
  // mostrar el estado y los pendientes; no se pide identidad hasta que vuelva.
  if (!isOnline()) {
    const last = await getLastUserId();
    if (last) {
      const meta = await getUserMeta(last);
      if (meta?.role === 'learner') {
        userId = last;
        store = createDexieSyncStore(last);
        booted = true;
        bootOffline = true;
        activeRole = 'learner';
        await refreshFromDb({ state: 'offline', error: null });
        return true;
      }
    }
    setStatus({ state: 'offline', error: null });
    return false;
  }

  const lookup = await lookupIdentity();
  switch (lookup.kind) {
    case 'learner': {
      const now = Date.now();
      await rememberLearner(lookup.identity, now);
      userId = lookup.identity.userId;
      activeRole = 'learner';
      store = createDexieSyncStore(userId);
      booted = true;
      bootOffline = false;
      await requestPersistentStorage();
      await refreshFromDb({ state: 'idle', error: null });
      return true;
    }
    case 'not_learner': {
      // Tutor/admin: sin base local ni cola; se olvida el último aprendiz para
      // que un arranque offline no abra su base.
      await clearLastUserId();
      activeRole = lookup.identity.role;
      booted = true;
      bootOffline = false;
      userId = null;
      store = null;
      setStatus({
        state: 'not_learner',
        pending: 0,
        rejected: 0,
        lost: 0,
        lastSyncAt: null,
        error: null
      });
      return false;
    }
    case 'expired': {
      booted = false;
      setStatus({ state: 'expired', error: null });
      return false;
    }
    case 'revoked': {
      await handleRevoked();
      return false;
    }
    case 'offline': {
      if (isOnline()) {
        // El fetch falló aunque el navegador se cree online: reintentar.
        retryAttempt += 1;
        setStatus({ state: 'retrying', error: 'network' });
        scheduleRetry();
      } else {
        setStatus({ state: 'offline', error: null });
      }
      return false;
    }
    case 'retry': {
      retryAttempt += 1;
      setStatus({ state: 'retrying', error: 'server' });
      scheduleRetry();
      return false;
    }
    case 'error': {
      setStatus({ state: 'error', error: 'unknown' });
      return false;
    }
  }
}

async function handleRevoked(): Promise<void> {
  let lost = 0;
  try {
    const id = userId ?? (await getLastUserId());
    if (id) {
      // Cuenta las respuestas pendientes antes de borrar la base; no se sube nada.
      try {
        lost = store && userId === id ? await store.countOutbox() : 0;
      } catch {
        lost = 0;
      }
      if (lost === 0) {
        try {
          lost = (await getUserSyncCounts(id)).pending;
        } catch {
          lost = 0;
        }
      }
      await deleteUserDatabase(id);
      if (lost > 0) await recordLostAnswers(id, lost, Date.now());
      await forgetUser(id);
    }
  } finally {
    clearIdentityInMemory();
    resetRetry();
    retryAttempt = 0;
  }
  setStatus({ state: 'revoked', pending: 0, rejected: 0, lost, lastSyncAt: null, error: null });
  if (typeof window !== 'undefined' && !isPublicSyncPath(window.location.pathname)) {
    // "Vuelve a SignIn" (pwa-seguridad.md §3.4). La base local ya se borró.
    // Se deja resolver el `requestSync()` en curso antes de navegar para que
    // quien lo espera reciba el resultado (y la UI pinte el estado un instante).
    // En rutas públicas (p. ej. /sign-in/check-email) no se redirige.
    window.setTimeout(() => {
      if (!isPublicSyncPath(window.location.pathname)) window.location.assign('/sign-in');
    }, 150);
  }
}

async function doSync(): Promise<void> {
  if (!booted || bootOffline || !store || !userId || activeRole !== 'learner') {
    const ready = await boot();
    if (!ready) return;
  }
  if (!store || !userId) return;

  resetRetry();
  if (!isOnline()) {
    await refreshFromDb({ state: 'offline', error: null });
    return;
  }

  await refreshFromDb({ state: 'syncing', error: null });
  const result = await runSync({
    store,
    fetch: window.fetch.bind(window),
    online: true,
    now: Date.now
  });

  switch (result.kind) {
    case 'synced': {
      retryAttempt = 0;
      await renewValidation(userId, Date.now());
      await refreshFromDb({ state: 'synced', error: null });
      return;
    }
    case 'offline': {
      await refreshFromDb({ state: 'offline', error: null });
      return;
    }
    case 'expired': {
      // La cola y la base se conservan; al volver a entrar con la misma cuenta
      // el siguiente intento revalida `/me` y sube los pendientes.
      const id = userId;
      let counts = { pending: 0, rejected: 0, lastSyncAt: null as number | null, lost: 0 };
      try {
        counts = await getUserSyncCounts(id);
      } catch {
        /* contadores por defecto */
      }
      clearIdentityInMemory();
      retryAttempt = 0;
      setStatus({
        state: 'expired',
        pending: counts.pending,
        rejected: counts.rejected,
        lost: counts.lost,
        lastSyncAt: counts.lastSyncAt,
        error: null
      });
      return;
    }
    case 'revoked': {
      await handleRevoked();
      return;
    }
    case 'retry': {
      retryAttempt += 1;
      await refreshFromDb({
        state: isOnline() ? 'retrying' : 'offline',
        error: result.error
      });
      scheduleRetry();
      return;
    }
    case 'error': {
      if (result.error === 'forbidden' || result.error === 'client') {
        retryAttempt = 0;
        await refreshFromDb({ state: 'error', error: result.error });
      } else {
        retryAttempt += 1;
        await refreshFromDb({ state: 'error', error: result.error });
        scheduleRetry();
      }
      return;
    }
  }
}

/** Un intento de sincronización; si ya hay uno en curso, devuelve el mismo. */
export function requestSync(): Promise<void> {
  if (running) return running;
  running = (async () => {
    try {
      await doSync();
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Arranca el controlador una sola vez (al montar la app). */
export function startSyncController(): void {
  if (typeof window === 'undefined' || started) return;
  started = true;
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  intervalTimer = setInterval(() => {
    if (isOnline()) void requestSync();
  }, SYNC_INTERVAL_MS);
  void requestSync();
}

function handleOnline(): void {
  if (bootOffline) clearIdentityInMemory();
  retryAttempt = 0;
  resetRetry();
  void requestSync();
}

function handleOffline(): void {
  resetRetry();
  void requestSync();
}

/** Para PR3: al cerrar una sesión, push de la cola y pull del estado. */
export function notifySessionEnded(): Promise<void> {
  return requestSync();
}

/** Relee contadores (outbox/rechazados/perdidos) para el estado de Account. */
export async function refreshSyncStatus(): Promise<void> {
  if (store && userId) await refreshFromDb();
}

/**
 * Borra la base local del aprendiz y su aviso de perdidos. La usa el reset de
 * progreso de prueba (#190): el servidor borra su progreso, así que la caché
 * local no debe sobrevivir ni subir intentos viejos. Después hay que volver a
 * sincronizar (pull desde cursor 0).
 */
export async function resetLocalSyncData(): Promise<void> {
  // Si hay un sync en curso (p. ej. el del arranque), se espera antes de borrar
  // la base para que no escriba después sobre la base ya limpiada.
  if (running) {
    try {
      await running;
    } catch {
      /* sin sync en curso */
    }
  }
  const id = userId ?? (await getLastUserId());
  if (id) {
    await deleteUserDatabase(id);
    await clearLostAnswers(id);
    await forgetUser(id);
  }
  clearIdentityInMemory();
  resetRetry();
  retryAttempt = 0;
  syncStatus.set({ ...INITIAL_SYNC_STATUS });
}

/**
 * Al entrar en /sign-in se olvida la identidad en memoria y el estado visible
 * (la base local y `c1app-meta` no se tocan). Tras un login correcto, la
 * navegación a la app vuelve a arrancar identidad y sync.
 */
export function resetSyncAtSignIn(): void {
  clearIdentityInMemory();
  resetRetry();
  retryAttempt = 0;
  syncStatus.set({ ...INITIAL_SYNC_STATUS });
}

/** Rechazados del usuario activo (para la lista visible de Account). */
export async function getSyncRejectedAnswers(): Promise<RejectedAnswer[]> {
  const id = userId ?? (await getLastUserId());
  if (!id) return [];
  return listRejectedAnswers(id);
}

/** Borra el aviso de respuestas perdidas del usuario activo. */
export async function dismissLostAnswers(): Promise<void> {
  const id = userId ?? (await getLastUserId());
  if (!id) {
    setStatus({ lost: 0 });
    return;
  }
  await clearLostAnswers(id);
  if (store && userId) {
    await refreshFromDb({ lost: 0 });
  } else {
    setStatus({ lost: 0 });
  }
}

/** Id del aprendiz activo (o último validado) si lo hay. */
export function getSyncActiveUserId(): string | null {
  return userId;
}

/** Encola una mutación y actualiza el estado discreto (sin enviarla aún). */
export async function enqueueSyncMutation(input: OutboxMutationInput): Promise<OutboxMutation> {
  const record = await enqueueMutation(input);
  await refreshSyncStatus();
  return record;
}

/** Solo para tests: detiene listeners/timers y olvida la identidad en memoria. */
export function stopSyncControllerForTests(): void {
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  }
  resetRetry();
  if (intervalTimer !== null) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
  started = false;
  running = null;
  clearIdentityInMemory();
  syncStatus.set({ ...syncStatus.get(), state: 'idle' });
}
