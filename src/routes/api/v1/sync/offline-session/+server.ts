/**
 * H-205 PR3 · `GET /api/v1/sync/offline-session`: bundle de la sesión offline
 * del día local del aprendiz (turnos ya generados + corrección determinista +
 * fichas FE + metadatos; ver `src/lib/server/modules/sync/README.md`).
 * Learner, `no-store`; 401 problem+json `session_expired|session_revoked`;
 * 403 `forbidden_role`; 404 `not_found` si no hay plan.
 */
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getIdentity } from '$lib/server/auth/identity';
import { getOfflineSession } from '$lib/server/offline-session';
import { createSyncHttpHandlers } from '$lib/server/sync-http';

const handlers = createSyncHttpHandlers({
	resolveActor: (event) => getActor(event),
	describeMissingSession: (raw) => getIdentity().describeMissingSession(raw),
	push: async () => {
		throw new Error('offline-session no acepta push');
	},
	pull: async () => {
		throw new Error('offline-session no acepta pull');
	},
	offlineSession: (learnerId) => getOfflineSession().get(learnerId)
});

export const GET: RequestHandler = (event) => handlers.offlineSession(event);
