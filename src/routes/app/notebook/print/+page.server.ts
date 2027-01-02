/** H-811 · `/app/notebook/print` (solo dueño; no-store; sin nav interactiva). */
import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	listNotebookEntries,
	recordNotebookErrors,
	recordNotebookReadingVerified,
	recordNotebookSpeaking
} from '$lib/server/notebook';

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	event.setHeaders({ 'cache-control': 'no-store' });
	// H-811 · misma proyección fail-open que /app/notebook (Speaking/errores).
	await recordNotebookReadingVerified(actor.userId).catch(() => undefined);
	await recordNotebookSpeaking(actor.userId).catch(() => undefined);
	await recordNotebookErrors(actor.userId).catch(() => undefined);
	const entries = await listNotebookEntries(actor.userId);
	return { entries, generatedAt: new Date().toISOString() };
};
