import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getPlanning, PlanningRuleError } from '$lib/server/planning';

/**
 * H-305 · `GET /api/v1/plan/queue`: cola diaria del aprendiz autenticado
 * (repaso + `newItems` PHaVE/C-07 + firstEncounters), para QA/UI. Solo
 * learner (401/403); sin `sentence`/frase privada; `cache-control: no-store`.
 * `newItems` incluye PHaVE (`QueueNewItem`) y C-07 (`QueueC07NewItem`:
 * `itemType:'frame'|'structure'`, `learnerItemId`, `senseId`/`structureId`,
 * `frameId`/`code`, `label`, `functionId`, `wave`/`group`, `origin`,
 * `unserved`). La cola C-07 cuenta en RN-01 junto a PHaVE.
 */
export const GET: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) {
		return json({ error: 'unauthorized' }, { status: 401, headers: { 'cache-control': 'no-store' } });
	}
	if (actor.role !== 'learner') {
		return json(
			{ error: 'forbidden_role' },
			{ status: 403, headers: { 'cache-control': 'no-store' } }
		);
	}
	try {
		const queue = await getPlanning().getDailyQueue(actor.userId);
		return json({ queue }, { headers: { 'cache-control': 'no-store' } });
	} catch (caught) {
		if (caught instanceof PlanningRuleError) {
			const status = caught.code === 'invalid_learner_id' ? 400 : 503;
			return json(
				{ error: caught.code },
				{ status, headers: { 'cache-control': 'no-store' } }
			);
		}
		throw caught;
	}
};
