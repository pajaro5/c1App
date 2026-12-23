import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getAssessment } from '$lib/server/auth/assessment';
import { getPlanning } from '$lib/server/planning';

const STAGE1_PATH = '/app/placement/stage1';
const RESULT_PATH = '/app/placement/result';
const PROFILE_PATH = '/app/placement/profile';
const VOCAB_PATH = '/app/placement/vocab';

/**
 * H-107 · Etapa 1 de Use of English y Reading (12 ítems de enrutamiento).
 *
 * Contrato con la UI (ui-dev):
 * - `load` devuelve directamente `{ progress: {current,total}, item }` con el
 *   ítem pendiente: `{ id, part, kind:'choice'|'open', prompt, passage,
 *   options, instructions }`. Nunca incluye `answer`/`answer_text`/`explanation`.
 * - Acción `?/answer` con `itemId` + `answer` (`'0'..'3'` en opción múltiple;
 *   texto en abierta). Éxito → 303 a esta ruta; último ítem → 303 a
 *   `/app/placement/result` (PlacementResult, H-108). Fallo →
 *   `fail(400, { error: 'invalid_answer' | 'stale_item' | 'unknown' })`.
 * - Retoma: cada respuesta se guarda en `placement_sessions.result.stage1`;
 *   recargar devuelve el ítem pendiente con su progreso (1-based). No se puede
 *   volver atrás ni cambiar una respuesta (repetir = `stale_item`).
 * - Acceso: perfil H-105 → `/app/placement/profile`; H-106 → `/app/placement/vocab`;
 *   etapa ya hecha → `/app/placement/result`.
 * - Al completar se califica (ruta etapa 2: ≥8/12 ítems → hard; si no easy),
 *   se marcan `status='completed'`, `stage2_route`, `completed_at` y se guardan
 *   las estimaciones `estimate-v1` en la misma transacción. Después se asegura
 *   el plan provisional (`getPlanning().ensureProvisionalPlan`) para que
 *   PlacementResult sea pintable; el load del resultado también lo asegura.
 */
export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');

	const outcome = await getAssessment().getStage1View(actor.userId);
	if (outcome.status === 'profile_incomplete') throw redirect(303, PROFILE_PATH);
	if (outcome.status === 'prerequisites_incomplete') throw redirect(303, VOCAB_PATH);
	if (outcome.status === 'completed') throw redirect(303, RESULT_PATH);
	return outcome.view;
};

export const actions: Actions = {
	answer: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') throw error(403, 'Forbidden');

		const form = await event.request.formData();
		const rawItemId = form.get('itemId');
		const rawAnswer = form.get('answer');
		const outcome = await getAssessment().submitStage1Answer(actor.userId, {
			itemId: typeof rawItemId === 'string' ? rawItemId : '',
			answer: typeof rawAnswer === 'string' ? rawAnswer : ''
		});

		if (outcome.status === 'profile_incomplete') throw redirect(303, PROFILE_PATH);
		if (outcome.status === 'prerequisites_incomplete') throw redirect(303, VOCAB_PATH);
		if (outcome.status === 'already_completed') throw redirect(303, RESULT_PATH);
		if (outcome.status === 'error') return fail(400, { error: outcome.error });

		if (outcome.completed) {
			// El result load de planning también asegura el plan (idempotente); si esta
			// llamada fallara, el estudiante sigue pudiendo abrir su resultado.
			try {
				await getPlanning().ensureProvisionalPlan(actor.userId);
			} catch {
				// Sin log de datos personales; el result load reintenta el asegurado.
			}
			throw redirect(303, RESULT_PATH);
		}
		throw redirect(303, STAGE1_PATH);
	}
};
