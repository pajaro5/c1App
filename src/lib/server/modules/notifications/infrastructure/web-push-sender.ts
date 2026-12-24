/**
 * Adapter de envío Web Push con `web-push@4` (H-208; notificaciones.md §2/§6).
 *
 * - VAPID (`subject`, `publicKey`, `privateKey`) se inyecta desde la
 *   composición (env en app/worker; nunca en el cliente ni en el repo).
 * - `410 Gone` / `404` → `{ ok:false, gone:true }` (el servicio borra la
 *   suscripción); `400/401/403` → permanente; 5xx/red → reintentable.
 * - El payload push es `{ title, body, url }` (mismo título/cuerpo que la
 *   plantilla in-app; `url` = `action.href`); lo consume el service worker.
 */
// web-push@4 es CJS con "type":"module" y Node ESM (tsx en worker/CLI) no
// sintetiza default: se importa el namespace (expone setVapidDetails y
// sendNotification). Vite/Vitest también lo aceptan.
import * as webpush from 'web-push';
import {
	classifyPushStatus,
	type PushSendInput,
	type PushSendResult,
	type PushSender
} from '../domain/reminder';

export interface WebPushConfig {
	publicKey: string;
	privateKey: string;
	subject: string;
}

export const DEFAULT_VAPID_SUBJECT = 'mailto:admin@c1app.test';

export function createWebPushSender(config: WebPushConfig): PushSender {
	webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
	return {
		async send(input: PushSendInput): Promise<PushSendResult> {
			const payload = JSON.stringify(input.message);
			try {
				await webpush.sendNotification(
					{ endpoint: input.subscription.endpoint, keys: input.subscription.keys },
					payload
				);
				return { ok: true };
			} catch (caught) {
				const statusCode =
					typeof (caught as { statusCode?: unknown })?.statusCode === 'number'
						? (caught as { statusCode: number }).statusCode
						: null;
				const classified = classifyPushStatus(statusCode);
				if (!classified.retryable && !classified.gone) {
					// 400/401/403 u otro 4xx: fallo permanente, sin borrar suscripción.
					return { ok: false, gone: false, retryable: false, statusCode };
				}
				return {
					ok: false,
					gone: classified.gone,
					retryable: classified.retryable,
					statusCode
				};
			}
		}
	};
}
