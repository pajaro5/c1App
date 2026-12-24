/**
 * H-208 · `GET /api/v1/notifications`: bandeja in-app del aprendiz
 * autenticado (solo propias). JSON:
 * `{ items: [{ id, template, title, body, action: { label, href }, createdAt,
 * readAt }], unreadCount }`.
 * 401 sin sesión; 403 si no es learner; nunca datos de otro usuario.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getNotifications } from '$lib/server/notifications';

export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	const view = await getNotifications().listInApp(actor, { limit: 30 });
	return json({
		items: view.items.map((item) => ({
			id: item.id,
			template: item.template,
			title: item.title,
			body: item.body,
			action: item.action,
			createdAt: item.createdAt,
			readAt: item.readAt
		})),
		unreadCount: view.unreadCount
	});
};
