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
  clearPendingRevoke,
  createDexieSyncStore,
  deleteUserCaches,
  deleteUserDatabase,
  enqueueMutation,
  forgetUser,
  getLastUserId,
  getUserMeta,
  getUserSyncCounts,
  listPendingRevokes,
  listRejectedAnswers,
  recordLostAnswers,
  recordPendingRevoke,
  rememberLearner,
  renewValidation,
  requestPersistentStorage,
  saveOfflineBundle,
  type LearnerIdentityInput,
  type OutboxMutationInput
} from './db';
import { parseOfflineBundle } from './offline-core';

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
let authChannel: BroadcastChannel | null = null;
let booted = false;
let bootOffline = false;
let activeRole: string | null = null;
let userId: string | null = null;
let store: SyncStore | null = null;
let running: Promise<void> | null = null;
/**
 * H-303: si `requestSync()` llega mientras hay un run en curso, se encola UN
 * rerun al terminar (p. ej. `sendTriage` encola `capture.updated` durante la
 * fase de pull del run anterior). Sin esto, la mutación quedaba en outbox hasta
 * el siguiente disparador (5 min / recarga) y el estado optimista no se
 * confirmaba. El rerun solo ocurre si el run terminó en `synced` (`doSync`
 * devuelve true); en retry/offline/expired/revoked ya hay su propio manejo.
 */
let queuedSync = false;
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
 * H-306: `/consent/privacy` y `/consent/llm` se resuelven con el load del
 * servidor (identidad/consentimientos); no deben arrancar sync ni `/me` antes
 * de aceptar el aviso.
 */
export function isPublicSyncPath(pathname: string): boolean {
  return (
    pathname === '/sign-in' ||
    pathname.startsWith('/sign-in/') ||
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/offline-shell' ||
    pathname.startsWith('/offline-shell/') ||
    pathname === '/consent/privacy' ||
    pathname.startsWith('/consent/privacy/') ||
    pathname === '/consent/llm' ||
    pathname.startsWith('/consent/llm/')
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
  // Cierre de sesión sin red con pendientes (pwa §4.2): si este usuario tiene
  // un `pendingRevoke`, se revoca su sesión antes de abrir/crear nada.
  if (lookup.kind === 'learner' || lookup.kind === 'not_learner') {
    const signedOut = await processPendingRevokeForIdentity(lookup.identity.userId);
    if (signedOut) {
      setStatus({ ...INITIAL_SYNC_STATUS });
      if (window.location.pathname !== '/sign-in') window.location.assign('/sign-in');
      return false;
    }
  }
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

/**
 * `POST /account?/signout` sin enhancement (FormData, same-origin): revoca la
 * sesión actual del servidor. Cualquier respuesta HTTP cuenta como atendida;
 * un fallo de red conserva `pendingRevoke` para el siguiente arranque online.
 */
async function postSignOutAction(): Promise<boolean> {
  try {
    const response = await fetch('/account?/signout', {
      method: 'POST',
      body: new FormData(),
      credentials: 'same-origin',
      redirect: 'follow'
    });
    return Boolean(response);
  } catch {
    return false;
  }
}

/** Atiende el `pendingRevoke` del usuario que acaba de validarse con `/me`. */
async function processPendingRevokeForIdentity(identityUserId: string): Promise<boolean> {
  if (!isOnline()) return false;
  let pending: Array<{ userId: string; requestedAt: number }>;
  try {
    pending = await listPendingRevokes();
  } catch {
    return false;
  }
  if (!pending.some((entry) => entry.userId === identityUserId)) return false;
  const done = await postSignOutAction();
  if (!done) return false;
  await clearPendingRevoke(identityUserId);
  clearIdentityInMemory();
  return true;
}

/**
 * En rutas públicas (p. ej. `/sign-in` tras un cierre offline) se atiende un
 * `pendingRevoke` pendiente: si la cookie actual es de ese usuario, se revoca
 * su sesión con `POST /account?/signout`; si no hay sesión, se descarta (ya no
 * hay nada que revocar). Sin `pendingRevoke` no hace ninguna petición.
 */
export async function processPendingRevokeOnPublic(): Promise<void> {
  if (typeof window === 'undefined' || !isOnline()) return;
  let pending: Array<{ userId: string; requestedAt: number }>;
  try {
    pending = await listPendingRevokes();
  } catch {
    return;
  }
  if (pending.length === 0) return;
  try {
    const me = await fetch('/api/v1/me', {
      headers: { accept: 'application/json' },
      credentials: 'same-origin'
    });
    if (me.status === 401) {
      for (const entry of pending) await clearPendingRevoke(entry.userId);
      return;
    }
    if (!me.ok) return;
    const body: unknown = await me.json();
    const uid =
      body && typeof body === 'object'
        ? ((body as { user?: { id?: unknown } }).user?.id ?? null)
        : null;
    if (typeof uid !== 'string') return;
    for (const entry of pending) {
      if (entry.userId !== uid) await clearPendingRevoke(entry.userId);
    }
    if (!pending.some((entry) => entry.userId === uid)) return;
    const done = await postSignOutAction();
    if (done) {
      await clearPendingRevoke(uid);
      if (window.location.pathname !== '/sign-in') window.location.assign('/sign-in');
    }
  } catch {
    /* red: se reintenta en el próximo arranque online */
  }
}

/**
 * Cierre de sesión sin red (pwa-seguridad.md §4.2): guarda `pendingRevoke`,
 * borra `c1app-<id>` y su entrada en `c1app-meta`, limpia cachés de usuario,
 * avisa a otras pestañas por `BroadcastChannel('c1app-auth')` y va a /sign-in.
 */
export async function offlineSignOut(): Promise<void> {
  const id = userId ?? (await getLastUserId());
  if (id) {
    await recordPendingRevoke(id, Date.now());
    await deleteUserDatabase(id);
    await clearLostAnswers(id);
    await forgetUser(id);
    await deleteUserCaches(id);
    try {
      const channel = new BroadcastChannel('c1app-auth');
      channel.postMessage({ type: 'sign-out', userId: id });
      channel.close();
    } catch {
      /* sin BroadcastChannel */
    }
  }
  clearIdentityInMemory();
  resetRetry();
  retryAttempt = 0;
  syncStatus.set({ ...INITIAL_SYNC_STATUS });
  if (typeof window !== 'undefined' && window.location.pathname !== '/sign-in') {
    window.location.assign('/sign-in');
  }
}

/**
 * Descarga y cachea `GET /api/v1/sync/offline-session` (cola/fichas/Today).
 * Se llama al sincronizar y al navegar online por Today/Practice.
 * H-205 PR3: solo en esas dos rutas; en placement/app/account/etc. no se pide
 * (el endpoint genera la sesión/cola y en placement bloqueaba `networkidle`).
 * Sin red o sin plan no hace nada; 401 se delega al manejo de sesión de PR2.
 */
const OFFLINE_BUNDLE_ROUTES = new Set(['/app/today', '/app/practice/session']);

export async function refreshOfflineBundle(): Promise<void> {
  if (typeof window === 'undefined' || !isOnline()) return;
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  if (isPublicSyncPath(pathname) || !OFFLINE_BUNDLE_ROUTES.has(pathname)) return;
  const id = userId ?? (await getLastUserId());
  if (!id) return;
  let response: Response;
  try {
    response = await fetch('/api/v1/sync/offline-session', {
      headers: { accept: 'application/json' },
      credentials: 'same-origin'
    });
  } catch {
    return;
  }
  if (response.status === 401) {
    const code = await readProblemCode(response);
    if (code === 'session_revoked') {
      await handleRevoked();
    } else {
      clearIdentityInMemory();
      setStatus({ state: 'expired', error: null });
    }
    return;
  }
  if (!response.ok) return;
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return;
  }
  const bundle = parseOfflineBundle(raw);
  if (!bundle) return;
  try {
    await saveOfflineBundle(id, bundle);
    // H-205 PR3: marca estable para e2e (el bundle ya está en Dexie).
    document.documentElement.dataset.offlineBundle = bundle.localDay;
  } catch {
    delete document.documentElement.dataset.offlineBundle;
    /* sin IndexedDB o cuota: no es bloqueante */
  }
  if (bundle.serverTime) {
    const ts = Date.parse(bundle.serverTime);
    if (Number.isFinite(ts)) await renewValidation(id, ts);
  }
}

/** Devuelve true si el run terminó en `synced` (para decidir el rerun encolado). */
async function doSync(): Promise<boolean> {
  if (!booted || bootOffline || !store || !userId || activeRole !== 'learner') {
    const ready = await boot();
    if (!ready) return false;
  }
  if (!store || !userId) return false;

  resetRetry();
  if (!isOnline()) {
    await refreshFromDb({ state: 'offline', error: null });
    return false;
  }

  // Si quedó un cierre de sesión offline pendiente de revocar, se atiende antes
  // de seguir sincronizando (no debe subirse nada de una sesión ya cerrada).
  if (userId) {
    const signedOut = await processPendingRevokeForIdentity(userId);
    if (signedOut) {
      if (window.location.pathname !== '/sign-in') window.location.assign('/sign-in');
      return false;
    }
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
      const serverNow = result.serverTime ? Date.parse(result.serverTime) : Number.NaN;
      await renewValidation(userId, Number.isFinite(serverNow) ? serverNow : Date.now());
      await refreshFromDb({ state: 'synced', error: null });
      // Refresca el bundle offline (cola/fichas/Today) tras sincronizar.
      void refreshOfflineBundle();
      return true;
    }
    case 'offline': {
      await refreshFromDb({ state: 'offline', error: null });
      return false;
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
      return false;
    }
    case 'revoked': {
      await handleRevoked();
      return false;
    }
    case 'retry': {
      retryAttempt += 1;
      await refreshFromDb({
        state: isOnline() ? 'retrying' : 'offline',
        error: result.error
      });
      scheduleRetry();
      return false;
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
      return false;
    }
  }
}

/**
 * Un intento de sincronización; si ya hay uno en curso, devuelve el mismo y
 * **encola un rerun** al terminar (H-303). El rerun se hace si el run terminó
 * en `synced` y llegó alguna petición mientras tanto; así `updateCaptureOffline`
 * + `requestSync()` durante la fase de pull del run anterior se sube sin
 * esperar al siguiente disparador. Varias peticiones se agrupan en un rerun.
 */
export function requestSync(): Promise<void> {
  if (running) {
    queuedSync = true;
    return running;
  }
  running = (async () => {
    try {
      let synced = false;
      do {
        queuedSync = false;
        synced = await doSync();
      } while (queuedSync && synced);
    } finally {
      running = null;
      queuedSync = false;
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
  // Otra pestaña cerró sesión sin red (pwa §4.2.4): esta se va a /sign-in.
  try {
    authChannel = new BroadcastChannel('c1app-auth');
    authChannel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown } | null;
      if (!data || data.type !== 'sign-out') return;
      clearIdentityInMemory();
      resetRetry();
      retryAttempt = 0;
      syncStatus.set({ ...INITIAL_SYNC_STATUS });
      if (window.location.pathname !== '/sign-in') window.location.assign('/sign-in');
    };
  } catch {
    authChannel = null;
  }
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
  // Si quedó un cierre de sesión sin red, se revoca ahora que hay red.
  void processPendingRevokeOnPublic();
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
  queuedSync = false;
  clearIdentityInMemory();
  syncStatus.set({ ...syncStatus.get(), state: 'idle' });
}
