/**
 * Cookies propias del flujo de inicio de sesión:
 * - `c1_pending_email`: correo tecleado, firmado con HMAC y HttpOnly, para que
 *   check-email y la verificación del código no lo lleven en la URL. Se pone
 *   SIEMPRE (haya o no invitación) para no filtrar nada (RN-59).
 * - `c1_auth_via_google`: marca de 10 minutos para distinguir "Google sin
 *   invitación" (AccessDenied tras OAuth) de otros errores de Auth.js.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { isValidEmail, normalizeEmail } from '../modules/identity/domain/identity';
import { readAuthEnv } from './env';

export const PENDING_EMAIL_COOKIE = 'c1_pending_email';
export const GOOGLE_MARKER_COOKIE = 'c1_auth_via_google';
export const PENDING_EMAIL_PATH = '/sign-in';

const PENDING_EMAIL_MAX_AGE = 60 * 60;
const GOOGLE_MARKER_MAX_AGE = 10 * 60;

export function isSecureRequest(event: RequestEvent): boolean {
	const configured = process.env.AUTH_URL?.trim() ?? '';
	if (configured.startsWith('https://')) return true;
	return event.url.protocol === 'https:';
}

function sign(payload: string): string {
	return createHmac('sha256', readAuthEnv().authSecret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8');
	const right = Buffer.from(b, 'utf8');
	if (left.length !== right.length) return false;
	return timingSafeEqual(left, right);
}

export function setPendingEmailCookie(event: RequestEvent, rawEmail: string): void {
	const email = normalizeEmail(rawEmail);
	const payload = Buffer.from(email, 'utf8').toString('base64url');
	event.cookies.set(PENDING_EMAIL_COOKIE, `${payload}.${sign(payload)}`, {
		path: PENDING_EMAIL_PATH,
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecureRequest(event),
		maxAge: PENDING_EMAIL_MAX_AGE
	});
}

/** Devuelve el correo firmado si la cookie es válida; si no, null. */
export function readPendingEmail(event: RequestEvent): string | null {
	const raw = event.cookies.get(PENDING_EMAIL_COOKIE);
	if (!raw) return null;
	const dot = raw.lastIndexOf('.');
	if (dot <= 0) return null;
	const payload = raw.slice(0, dot);
	const signature = raw.slice(dot + 1);
	if (!safeEqual(signature, sign(payload))) return null;
	try {
		const email = normalizeEmail(Buffer.from(payload, 'base64url').toString('utf8'));
		return isValidEmail(email) ? email : null;
	} catch {
		return null;
	}
}

export function clearPendingEmailCookie(event: RequestEvent): void {
	// Se borra siempre: la ruta `/auth/complete` no recibe una cookie con path
	// `/sign-in`, pero sí puede emitir el Set-Cookie que la expira.
	event.cookies.delete(PENDING_EMAIL_COOKIE, { path: PENDING_EMAIL_PATH });
}

export function setGoogleMarkerCookie(event: RequestEvent): void {
	event.cookies.set(GOOGLE_MARKER_COOKIE, '1', {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: isSecureRequest(event),
		maxAge: GOOGLE_MARKER_MAX_AGE
	});
}

/** Lee la marca de Google y la borra (se consume una sola vez). */
export function readAndClearGoogleMarker(event: RequestEvent): boolean {
	const had = event.cookies.get(GOOGLE_MARKER_COOKIE) === '1';
	if (had) event.cookies.delete(GOOGLE_MARKER_COOKIE, { path: '/' });
	return had;
}

export function clearGoogleMarkerCookie(event: RequestEvent): void {
	event.cookies.delete(GOOGLE_MARKER_COOKIE, { path: '/' });
}
