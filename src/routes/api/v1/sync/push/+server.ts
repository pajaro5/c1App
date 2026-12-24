/**
 * H-205 · `POST /api/v1/sync/push` (sync.md §3.2; api-eventos §2.1).
 * Lógica en `src/lib/server/sync-http.ts` (inyectable para tests); aquí solo
 * se cablean `getActor`, `getIdentity().describeMissingSession` y `getSync()`.
 * El hook de autorización ya devuelve 401 `session_expired|session_revoked`
 * para `/api/v1/*`; la ruta mantiene el fallback con el mismo `code`.
 */
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getIdentity } from '$lib/server/auth/identity';
import { createSyncHttpHandlers } from '$lib/server/sync-http';
import { getSync } from '$lib/server/sync';

const handlers = createSyncHttpHandlers({
	resolveActor: (event) => getActor(event),
	describeMissingSession: (raw) => getIdentity().describeMissingSession(raw),
	push: (learnerId, body) => getSync().push(learnerId, body),
	pull: (learnerId, cursor) => getSync().pull(learnerId, cursor)
});

export const POST: RequestHandler = (event) => handlers.push(event);
