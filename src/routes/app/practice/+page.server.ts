/**
 * Encargo tanda 3 §13 · Practice hub (`/app/practice`).
 *
 * `/app/practice` pasa a ser el índice de práctica: sesión diaria (H-204, que
 * se movió a `/app/practice/session`), Use of English (H-702, Parts 2–4) y
 * Listening auténtico (H-801, Parts 1/3/4). Solo se lee el estado de sesión de
 * `getTodayView` (para el CTA Start/Continue y los minutos); no se crea sesión
 * ni se modifican datos aquí. Sin plan (bloque 1 incompleto) → `/app`, igual
 * que la sesión.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getErrorsSummary } from '$lib/server/error-review';
import { hasValidatedDictogloss, promoteDictoglossNewItems } from '$lib/server/dictogloss';
import { AuthorizationError, type Actor } from '$lib/server/auth/identity';
import { getPlanning, PlanningRuleError, type TodayView } from '$lib/server/planning';
import { generatedPracticeOverview } from '$lib/server/generated-exercises';

async function requireLearner(
	event: Pick<Parameters<PageServerLoad>[0], 'locals'>
): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	let view: TodayView | null;
	try {
		view = await getPlanning().getTodayView(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError || caught instanceof PlanningRuleError) {
			throw redirect(303, '/app');
		}
		throw caught;
	}
	if (!view) throw redirect(303, '/app');
	// H-802: promueve New confirmados capturados (tope diario/pending) al entrar
	// en Practice; idempotente.
	await promoteDictoglossNewItems(actor.userId);
	const errors = await getErrorsSummary(actor.userId);
	const generated = await generatedPracticeOverview(actor.userId);
	return {
		generated,
		session: view.session ?? null,
		errors: { due: errors.due, pending: errors.pending, new: errors.new, total: errors.items.length },
		// H-802: la tarjeta solo se pinta si hay al menos un texto C-13 validado.
		dictoglossAvailable: hasValidatedDictogloss()
	};
};
