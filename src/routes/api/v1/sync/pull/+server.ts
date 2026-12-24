/**
 * H-205 · `GET /api/v1/sync/pull?cursor=<n>` (sync.md §3.3).
 * Lógica en `src/lib/server/sync-http.ts`; aquí solo se cablean `getActor`,
 * `getIdentity().describeMissingSession` y `getSync()`. 401 (también en GET)
 * `session_expired|session_revoked`; 403 `forbidden_role`; 400 `invalid_cursor`.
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

export const GET: RequestHandler = (event) => handlers.pull(event);
