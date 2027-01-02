/**
 * H-811 / CU-66 · `/app/notebook` (Libreta de recomendaciones).
 * Solo dueño (learner); acciones POST online, idempotentes y sin texto en
 * errores/URLs/logs; `Cache-Control: no-store`; sin IA/worker/sync.
 */
import { error, fail, redirect, type Actions, type RequestEvent } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	addNotebookEntryToReview,
	recordNotebookReadingVerified,
	recordNotebookSpeaking,
	recordNotebookErrors,
	deleteNotebookEntry,
	isNotebookId,
	listNotebookEntries,
	setNotebookLearned,
	setNotebookReported
} from '$lib/server/notebook';

const NOTEBOOK = '/app/notebook';

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value.trim() : '';
}

function entryIdOf(form: FormData): string | null {
	const id = formText(form, 'entryId');
	return isNotebookId(id) ? id : null;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	event.setHeaders({ 'cache-control': 'no-store' });
	// H-811 · hook online: las capturas verificadas (create/change meaning/
	// Review, online o sync) se proyectan al abrir la Libreta; fail-open y
	// sin llamadas IA. El backfill queda como red de seguridad.
	await recordNotebookReadingVerified(actor.userId).catch(() => undefined);
	// H-811 · proyección fail-open post-merge: Speaking (H-807/44) y errores
	// (H-809/48) al abrir la Libreta; si fallan, la página sigue y el backfill
	// los recupera. Add to review de errores usa 48 (nunca confirma solo).
	await recordNotebookSpeaking(actor.userId).catch(() => undefined);
	await recordNotebookErrors(actor.userId).catch(() => undefined);
	const entries = await listNotebookEntries(actor.userId);
	return { entries };
};

export const actions: Actions = {
	learn: async (event) => {
		const actor = await requireLearner(event);
		const entryId = entryIdOf(await event.request.formData());
		if (!entryId) return fail(400, { error: 'invalid_entry' as const });
		const ok = await setNotebookLearned(actor.userId, entryId, true);
		if (!ok) return fail(404, { error: 'not_found' as const });
		throw redirect(303, NOTEBOOK);
	},
	unlearn: async (event) => {
		const actor = await requireLearner(event);
		const entryId = entryIdOf(await event.request.formData());
		if (!entryId) return fail(400, { error: 'invalid_entry' as const });
		const ok = await setNotebookLearned(actor.userId, entryId, false);
		if (!ok) return fail(404, { error: 'not_found' as const });
		throw redirect(303, NOTEBOOK);
	},
	report: async (event) => {
		const actor = await requireLearner(event);
		const entryId = entryIdOf(await event.request.formData());
		if (!entryId) return fail(400, { error: 'invalid_entry' as const });
		const ok = await setNotebookReported(actor.userId, entryId);
		if (!ok) return fail(404, { error: 'not_found' as const });
		throw redirect(303, NOTEBOOK);
	},
	delete: async (event) => {
		const actor = await requireLearner(event);
		const entryId = entryIdOf(await event.request.formData());
		if (!entryId) return fail(400, { error: 'invalid_entry' as const });
		const result = await deleteNotebookEntry(actor.userId, entryId);
		if (result.status !== 'deleted') return fail(404, { error: 'not_found' as const });
		throw redirect(303, NOTEBOOK);
	},
	'add-to-review': async (event) => {
		const actor = await requireLearner(event);
		const entryId = entryIdOf(await event.request.formData());
		if (!entryId) return fail(400, { error: 'invalid_entry' as const });
		const result = await addNotebookEntryToReview(actor.userId, entryId);
		if (result.status === 'in_review' || result.status === 'already') {
			throw redirect(303, NOTEBOOK);
		}
		return fail(result.reason === 'not_found' ? 404 : 409, {
			error: result.reason === 'not_found' ? ('not_found' as const) : ('not_available' as const)
		});
	}
};
