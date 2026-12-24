/**
 * H-205 PR1 · Registro global del service worker y detección de actualización.
 *
 * - Un único registro para toda la app (`/sw.js`, scope `/`). Se reutiliza la
 *   registration existente (`getRegistration()`) para no volver a registrar en
 *   cada carga ni duplicar el registro del flujo push de H-208 ("Remind me").
 * - El SW nuevo queda en `waiting` (no hace `skipWaiting` solo): la UI muestra
 *   "Update ready · Restart" y manda `{ type: 'SKIP_WAITING' }` al aceptar,
 *   fuera de una sesión de práctica.
 * - Funciones defensivas: en tests/e2e el objeto `navigator.serviceWorker` o la
 *   registration pueden ser stubs sin `addEventListener`/`update`/`controller`.
 */

export const SW_URL = '/sw.js';
export const SW_SCOPE = '/';
export const SKIP_WAITING_MESSAGE = { type: 'SKIP_WAITING' } as const;

function serviceWorkerContainer(): ServiceWorkerContainer | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  return navigator.serviceWorker ?? null;
}

/** Contenedor de service workers para escuchar `controllerchange` (o null). */
export function serviceWorkerContainerForEvents(): ServiceWorkerContainer | null {
  return serviceWorkerContainer();
}

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

/** Devuelve la registration existente o registra `/sw.js` una sola vez. */
export function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (registrationPromise) return registrationPromise;
  const container = serviceWorkerContainer();
  if (!container || typeof container.register !== 'function') return Promise.resolve(null);

  registrationPromise = (async () => {
    try {
      if (typeof container.getRegistration === 'function') {
        const existing = await container.getRegistration();
        if (existing) return existing;
      }
      const registration = await container.register(SW_URL, {
        scope: SW_SCOPE,
        updateViaCache: 'none'
      });
      return registration ?? null;
    } catch {
      // Sin red o SW no permitido: se permite reintentar en la próxima llamada.
      registrationPromise = null;
      return null;
    }
  })();

  return registrationPromise;
}

/**
 * Vigila si hay un SW nuevo esperando. Llama a `onWaiting` si ya hay
 * `registration.waiting` o cuando un `updatefound` termina en `installed`
 * con un SW controlando la página (o con `waiting` ya disponible).
 * Devuelve una función para dejar de vigilar.
 */
export function watchServiceWorkerUpdate(
  registration: ServiceWorkerRegistration,
  onWaiting: () => void
): () => void {
  const container = serviceWorkerContainer();
  let disposed = false;
  let stopInstalling: (() => void) | undefined;

  const notify = () => {
    if (!disposed) onWaiting();
  };

  // Solo es una *actualización* si ya había un SW controlando la página. En la
  // primera instalación `controller` es null; ahí el navegador activa el SW
  // directamente y no debe salir el banner "Update ready · Restart".
  const isControlled = () => Boolean(container?.controller);

  const watchInstalling = (installing: ServiceWorker | null | undefined) => {
    if (!installing) return;
    const onStateChange = () => {
      if (disposed) return;
      if (installing.state === 'installed' && isControlled()) notify();
    };
    stopInstalling?.();
    installing.addEventListener?.('statechange', onStateChange);
    stopInstalling = () => installing.removeEventListener?.('statechange', onStateChange);
    onStateChange();
  };

  if (registration.waiting && isControlled()) notify();

  const onUpdateFound = () => watchInstalling(registration.installing);
  registration.addEventListener?.('updatefound', onUpdateFound);
  watchInstalling(registration.installing);

  // Fuerza una comprobación de actualización al cargar (si el navegador lo permite).
  try {
    if (typeof registration.update === 'function') {
      void registration.update().catch(() => undefined);
    }
  } catch {
    /* stub o navegador sin update: seguimos con waiting/updatefound */
  }

  return () => {
    disposed = true;
    registration.removeEventListener?.('updatefound', onUpdateFound);
    stopInstalling?.();
  };
}

/** Manda `SKIP_WAITING` al SW en espera. Devuelve false si no hay ninguno. */
export function requestServiceWorkerActivation(registration: ServiceWorkerRegistration | null): boolean {
  const waiting = registration?.waiting;
  if (!waiting) return false;
  if (typeof waiting.postMessage === 'function') {
    waiting.postMessage(SKIP_WAITING_MESSAGE);
    return true;
  }
  return false;
}

export function isServiceWorkerControlled(): boolean {
  return Boolean(serviceWorkerContainer()?.controller);
}
