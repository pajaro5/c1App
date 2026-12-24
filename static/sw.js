/*
 * H-208 · Service worker mínimo para Web Push.
 *
 * Solo gestiona la notificación del recordatorio diario (N-L1): muestra el
 * aviso y abre/enfoca la app al pulsarlo. No almacena respuestas ni
 * intercepta peticiones de red; H-205 lo ampliará para el modo sin conexión.
 */
const DEFAULT_TITLE = 'C1 Advanced';
const DEFAULT_URL = '/app/today';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let raw = '';
  try {
    raw = event.data ? event.data.text() : '';
  } catch {
    raw = '';
  }

  let payload = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      payload = parsed && typeof parsed === 'object' ? parsed : { body: raw };
    } catch {
      payload = { body: raw };
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim().length > 0
      ? payload.title.trim()
      : DEFAULT_TITLE;
  const body = typeof payload.body === 'string' ? payload.body : '';
  const action = payload.action && typeof payload.action === 'object' ? payload.action : null;
  const candidate =
    typeof payload.url === 'string'
      ? payload.url
      : action && typeof action.href === 'string'
        ? action.href
        : DEFAULT_URL;
  const url = candidate.startsWith('/') ? candidate : DEFAULT_URL;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: typeof payload.tag === 'string' && payload.tag.length > 0 ? payload.tag : 'reminder',
      data: { url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data && typeof event.notification.data === 'object'
    ? event.notification.data
    : {};
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : DEFAULT_URL;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(url);
            } catch {
              /* Si la ventana no se puede navegar, al menos queda enfocada. */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })()
  );
});
