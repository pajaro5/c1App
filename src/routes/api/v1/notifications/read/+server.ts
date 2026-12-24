/**
 * H-208 · `POST /api/v1/notifications/read`: marca leídas notificaciones
 * propias del aprendiz. Body JSON `{ ids?: string[] }`; sin `ids` (o `null`)
 * marca todas las no leídas. Devuelve `{ updated, unreadCount }`.
 * 401 sin sesión; 403 si no es learner; 400 `{ error: 'invalid_ids' }`.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { NotificationsRuleError, getNotifications } from '$lib/server/notifications';

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		return json({ error: 'invalid_ids' }, { status: 400 });
	}
	let ids: string[] | null = null;
	if (body !== null && typeof body === 'object' && 'ids' in body) {
		const raw = (body as { ids?: unknown }).ids;
		if (raw !== undefined && raw !== null) {
			if (
				!Array.isArray(raw) ||
				raw.some((id) => typeof id !== 'string' || id.trim().length === 0)
			) {
				return json({ error: 'invalid_ids' }, { status: 400 });
			}
			ids = raw as string[];
		}
	}
	try {
		const result = await getNotifications().markRead(actor, { ids });
		return json({ updated: result.updated, unreadCount: result.unreadCount });
	} catch (caught) {
		if (caught instanceof NotificationsRuleError) {
			return json({ error: caught.code === 'invalid_ids' ? 'invalid_ids' : 'unknown' }, { status: 400 });
		}
		throw caught;
	}
};
