/**
 * H-208 · Web Push en el navegador (recordatorio diario N-L1).
 *
 * Reglas:
 * - El permiso de notificaciones NO se pide al cargar: solo cuando el
 *   estudiante pulsa "Remind me" (`enableBrowserPush` se llama desde el click
 *   y llama a `Notification.requestPermission()` antes de cualquier `await`).
 * - H-205: el service worker (`/sw.js`) se registra globalmente al cargar la
 *   app (`src/lib/client/sw.ts`); aquí solo se reutiliza esa registration (sin
 *   un segundo `register`) para suscribir el push.
 * - La clave VAPID pública llega del load de `/account`; la privada es solo
 *   del servidor/worker.
 * - Si ya existe una suscripción local se reutiliza; si no, se crea con
 *   `applicationServerKey` (base64url → Uint8Array).
 */
import { ensureServiceWorkerRegistration } from './sw';

export type PushCapability = 'off' | 'unsupported' | 'ios' | 'blocked' | 'unavailable';

export interface PushSubscriptionFields {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type EnablePushResult =
  | { ok: true; subscription: PushSubscriptionFields }
  | { ok: false; reason: 'permission' | 'blocked' | 'unsupported' | 'error' };

export type DisablePushResult = { ok: boolean; endpoint: string };

interface PushWindow extends Window {
  PushManager?: unknown;
  Notification?: unknown;
}

interface PushNavigator extends Navigator {
  standalone?: boolean;
}

function pushWindow(): PushWindow | null {
  return typeof window === 'undefined' ? null : window;
}

function pushNavigator(): PushNavigator | null {
  return typeof navigator === 'undefined' ? null : navigator;
}

/** iPhone/iPad Safari sin la PWA instalada: Web Push solo funciona instalada. */
export function detectIosNeedsInstall(): boolean {
  const win = pushWindow();
  const nav = pushNavigator();
  if (!win || !nav) return false;
  const ua = nav.userAgent ?? '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && 'ontouchend' in document);
  if (!ios) return false;
  const standalone =
    (typeof win.matchMedia === 'function' &&
      win.matchMedia('(display-mode: standalone)').matches === true) ||
    nav.standalone === true;
  return !standalone;
}

/** `serviceWorker` + `PushManager` + `Notification` disponibles. */
export function detectPushSupport(): boolean {
  const win = pushWindow();
  const nav = pushNavigator();
  if (!win || !nav) return false;
  const PushManagerCtor = win.PushManager;
  const NotificationCtor = win.Notification;
  return (
    'serviceWorker' in nav &&
    typeof PushManagerCtor === 'function' &&
    typeof NotificationCtor === 'function' &&
    typeof (NotificationCtor as { requestPermission?: unknown }).requestPermission === 'function'
  );
}

export function browserPermission(): NotificationPermission | 'unsupported' {
  const win = pushWindow();
  const NotificationCtor = win?.Notification as
    | (typeof Notification & { permission?: NotificationPermission })
    | undefined;
  if (!NotificationCtor || typeof NotificationCtor.permission !== 'string') return 'unsupported';
  return NotificationCtor.permission;
}

/**
 * Estado de la UI para el botón de push. Orden: iOS sin instalar → no
 * soportado → permiso bloqueado → sin clave pública → disponible.
 */
export function detectPushCapability(vapidPublicKey: string | null | undefined): PushCapability {
  if (detectIosNeedsInstall()) return 'ios';
  if (!detectPushSupport()) return 'unsupported';
  if (browserPermission() === 'denied') return 'blocked';
  if (!vapidPublicKey || vapidPublicKey.trim().length === 0) return 'unavailable';
  return 'off';
}

/** Convierte la clave pública VAPID (base64url) a Uint8Array para `applicationServerKey`. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

function fieldsFromSubscription(subscription: PushSubscription): PushSubscriptionFields | null {
  const json = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
  const endpoint = json?.endpoint ?? subscription.endpoint ?? '';
  const p256dh = json?.keys?.p256dh ?? '';
  const auth = json?.keys?.auth ?? '';
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth };
}

/**
 * Pide permiso (si hace falta), registra `/sw.js` y suscribe el navegador.
 * Debe llamarse directamente desde el click de "Remind me".
 */
export async function enableBrowserPush(
  vapidPublicKey: string
): Promise<EnablePushResult> {
  const win = pushWindow();
  const nav = pushNavigator();
  if (!win || !nav || !vapidPublicKey.trim()) return { ok: false, reason: 'unsupported' };
  if (detectIosNeedsInstall()) return { ok: false, reason: 'unsupported' };
  if (!detectPushSupport()) return { ok: false, reason: 'unsupported' };

  try {
    // Primero el permiso: la llamada ocurre dentro del gesto del click.
    let permission = browserPermission();
    if (permission === 'default') {
      const NotificationCtor = win.Notification as typeof Notification;
      permission = await NotificationCtor.requestPermission();
    }
    if (permission === 'denied') return { ok: false, reason: 'blocked' };
    if (permission !== 'granted') return { ok: false, reason: 'permission' };

    // Reutiliza la registration global de H-205 (getRegistration/registro
    // único); si aún no existe, `ensure` registra `/sw.js` una sola vez.
    const registration = await ensureServiceWorkerRegistration();
    if (!registration) return { ok: false, reason: 'error' };
    await nav.serviceWorker.ready;

    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      const fields = fieldsFromSubscription(existing);
      if (fields) return { ok: true, subscription: fields };
    }

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey)
    });
    const fields = fieldsFromSubscription(subscription);
    if (!fields) return { ok: false, reason: 'error' };
    return { ok: true, subscription: fields };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** Cancela la suscripción local (si existe) y devuelve su endpoint. */
export async function disableBrowserPush(): Promise<DisablePushResult> {
  const nav = pushNavigator();
  if (!nav || !('serviceWorker' in nav)) return { ok: true, endpoint: '' };
  try {
    const registration = await nav.serviceWorker.getRegistration();
    if (!registration) return { ok: true, endpoint: '' };
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return { ok: true, endpoint: '' };
    const endpoint = subscription.endpoint ?? '';
    const unsubscribed = await subscription.unsubscribe();
    return { ok: unsubscribed !== false, endpoint };
  } catch {
    return { ok: false, endpoint: '' };
  }
}
