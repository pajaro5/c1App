/**
 * H-801 · índice `/app/practice/listening` (Listening auténtico, C-12).
 *
 * Lista los extractos del banco y marca los ya entregados; `nextId` es el
 * primer extracto que el aprendiz no ha hecho. No hay claves, explicaciones ni
 * transcripciones en el load (solo id, parte, contexto y estado).
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import { getListeningBankIndex } from '$lib/server/listening-bank';

async function requireLearner(event: { locals: App.Locals }): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	return { index: await getListeningBankIndex(actor.userId) };
};
