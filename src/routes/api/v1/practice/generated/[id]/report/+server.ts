/** H-810 · Report de ejercicio generado (retira; idempotente; ownership). */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { reportGeneratedExercise } from '$lib/server/generated-exercises';

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	let reason: string | null;
	try {
		const body = (await event.request.json()) as { reason?: unknown };
		reason = typeof body?.reason === 'string' ? body.reason : null;
	} catch {
		reason = null;
	}
	const ok = await reportGeneratedExercise(actor.userId, event.params.id, reason);
	if (!ok) return json({ error: 'not_found' }, { status: 404 });
	return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
};
