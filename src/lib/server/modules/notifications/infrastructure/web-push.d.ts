/**
 * Declaración mínima de `web-push@4` (CJS sin tipos propios en el paquete).
 * Solo lo que usa `web-push-sender.ts`; mantener si se actualiza la librería.
 */
declare module 'web-push' {
	export interface WebPushSubscription {
		endpoint: string;
		keys: { p256dh: string; auth: string };
	}
	export interface WebPushError extends Error {
		statusCode?: number;
		body?: string;
		headers?: Record<string, string>;
	}
	export interface WebPushSendResult {
		statusCode: number;
		body: string;
		headers: Record<string, string>;
	}
	export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
	export function sendNotification(
		subscription: WebPushSubscription,
		payload?: string | Buffer,
		options?: Record<string, unknown>
	): Promise<WebPushSendResult>;
}
