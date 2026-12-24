/**
 * Capa HTTP de sync (H-205): lógica pura de las rutas `/api/v1/sync/push` y
 * `/api/v1/sync/pull`, con dependencias inyectables para tests sin servidor.
 *
 * - Autenticación: `resolveActor` (getActor); si no hay actor → 401 RFC 9457
 *   con `code` = `session_expired` | `session_revoked` (`describeMissingSession`
 *   + cookie de sesión; el hook de autorización ya lo resuelve en la app, esto
 *   es el fallback de la ruta). Rol distinto de learner → 403 `forbidden_role`.
 * - JSON obligatorio en push (415 `unsupported_media_type`); mismo origen
 *   (`Origin`/`Sec-Fetch-Site`; 403 `invalid_origin`); CSRF de SvelteKit para
 *   formularios no aplica a JSON, por eso se comprueba aquí.
 * - Errores de sobre (`SyncRuleError`) → 400 `invalid_batch` |
 *   `batch_too_large` | `invalid_cursor`; error interno → 500 `internal_error`
 *   sin datos personales en el log ni en la respuesta.
 * - `cache-control: no-store` en todas las respuestas (datos del aprendiz).
 */
import { json, type RequestEvent } from '@sveltejs/kit';
import { missingSessionProblem, problem } from './auth/problem';
import { readSessionToken } from './auth/session-cookie';
import type { Actor } from './modules/identity/application/authorization';
import { SyncRuleError } from './modules/sync/application/errors';
import type { SyncPullResult, SyncPushResult } from './ports/sync';

export type SyncHttpEvent = Pick<RequestEvent, 'request' | 'url' | 'cookies' | 'locals'>;

export interface SyncHttpDeps {
	resolveActor(event: SyncHttpEvent): Promise<Actor | null>;
	describeMissingSession(rawToken: string | null): Promise<'session_expired' | 'session_revoked'>;
	push(learnerId: string, body: unknown): Promise<SyncPushResult>;
	pull(learnerId: string, cursor: number): Promise<SyncPullResult>;
	/** H-205 PR3: bundle de sesión offline; null = sin plan (404). */
	offlineSession?: (learnerId: string) => Promise<unknown>;
}

const JSON_HEADERS = { 'cache-control': 'no-store' } as const;

function isJsonContentType(event: SyncHttpEvent): boolean {
	const header = event.request.headers.get('content-type') ?? '';
	const mediaType = header.split(';')[0]?.trim().toLowerCase() ?? '';
	return mediaType === 'application/json';
}

/** Mismo origen: `Origin` (si viene) debe coincidir; `Sec-Fetch-Site` cross-site se rechaza. */
function originProblem(event: SyncHttpEvent): Response | null {
	const origin = event.request.headers.get('origin');
	if (origin !== null && origin !== event.url.origin) return problem(403, 'invalid_origin');
	const site = event.request.headers.get('sec-fetch-site');
	if (site === 'cross-site') return problem(403, 'invalid_origin');
	return null;
}

async function authenticate(
	event: SyncHttpEvent,
	deps: SyncHttpDeps
): Promise<{ actor: Actor } | { response: Response }> {
	const actor = await deps.resolveActor(event);
	if (!actor) {
		const code = await deps.describeMissingSession(readSessionToken(event));
		return { response: missingSessionProblem(code) };
	}
	if (actor.role !== 'learner') {
		return { response: problem(403, 'forbidden_role') };
	}
	return { actor };
}

export function createSyncHttpHandlers(deps: SyncHttpDeps) {
	async function push(event: SyncHttpEvent): Promise<Response> {
		const auth = await authenticate(event, deps);
		if ('response' in auth) return auth.response;
		if (!isJsonContentType(event)) return problem(415, 'unsupported_media_type');
		const origin = originProblem(event);
		if (origin) return origin;
		let body: unknown;
		try {
			body = await event.request.json();
		} catch {
			return problem(400, 'invalid_batch');
		}
		try {
			const result = await deps.push(auth.actor.userId, body);
			return json(result, { headers: JSON_HEADERS });
		} catch (caught) {
			if (caught instanceof SyncRuleError) return problem(400, caught.code);
			// Nunca datos personales ni contenido del aprendiz en el log.
			console.error('[sync] push falló');
			return problem(500, 'internal_error');
		}
	}

	async function pull(event: SyncHttpEvent): Promise<Response> {
		const auth = await authenticate(event, deps);
		if ('response' in auth) return auth.response;
		const origin = originProblem(event);
		if (origin) return origin;
		const rawCursor = event.url.searchParams.get('cursor');
		let cursor = 0;
		if (rawCursor !== null && rawCursor !== '') {
			if (!/^\d+$/.test(rawCursor)) return problem(400, 'invalid_cursor');
			cursor = Number(rawCursor);
			if (!Number.isSafeInteger(cursor)) return problem(400, 'invalid_cursor');
		}
		try {
			const result = await deps.pull(auth.actor.userId, cursor);
			return json(result, { headers: JSON_HEADERS });
		} catch (caught) {
			if (caught instanceof SyncRuleError) return problem(400, caught.code);
			console.error('[sync] pull falló');
			return problem(500, 'internal_error');
		}
	}

	/**
	 * H-205 PR3: `GET /api/v1/sync/offline-session`. Misma sesión/rol/origen que
	 * push/pull; 404 `not_found` si no hay plan; `no-store`.
	 */
	async function offlineSession(event: SyncHttpEvent): Promise<Response> {
		const auth = await authenticate(event, deps);
		if ('response' in auth) return auth.response;
		const origin = originProblem(event);
		if (origin) return origin;
		if (!deps.offlineSession) return problem(404, 'not_found');
		try {
			const result = await deps.offlineSession(auth.actor.userId);
			if (result === null) return problem(404, 'not_found');
			return json(result, { headers: JSON_HEADERS });
		} catch (caught) {
			if (caught instanceof SyncRuleError) return problem(400, caught.code);
			console.error('[sync] offline-session falló');
			return problem(500, 'internal_error');
		}
	}

	return { push, pull, offlineSession };
}
