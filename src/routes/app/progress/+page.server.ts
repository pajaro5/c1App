/**
 * H-206 · Repertoire (CU-19, pantalla `Progress` sección Repertoire).
 *
 * GET de solo lectura: cuenta los `LearnerItem` del aprendiz autenticado por
 * `mastery_state` (captured, noticed, recognized, produced_cued, produced_free,
 * transferred) mediante la API de aplicación de learner
 * (`getLearner().getRepertoireCounts`); no consulta tablas de otros módulos ni
 * expone ítems, definiciones ni claves.
 *
 * Acceso: solo aprendiz dueño de sus datos. Anónimo → `/sign-in` (hook/load);
 * tutor/admin → 403 (política learner de `/app`). No exige perfil ni plan: un
 * aprendiz sin ítems ve el estado vacío.
 */
import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getLearner } from '$lib/server/learner';
import { getPlanning, type PlacementResultView } from '$lib/server/planning';
import { getKnowledgeMap } from '$lib/server/knowledge-map';
import { getProgressTrajectory } from '$lib/server/progress';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	const counts = await getLearner().getRepertoireCounts(actor.userId);
	// #233 · Las cinco tarjetas de destreza leen las estimaciones del Result
	// (H-108), solo lectura. Sin plan/estimaciones (o si planning no está
	// listo) no se redirige: Progress sigue mostrando el estado vacío de H-206.
	let estimates: PlacementResultView['estimates'] | null = null;
	try {
		const view = await getPlanning().getPlacementResultView(actor);
		estimates = view?.estimates ?? null;
	} catch {
		// Sin plan/estimaciones: Progress muestra el estado vacío de H-206.
	}
	// H-703 · MyMap: dominio mastery-v1 por subdestreza (solo el aprendiz dueño;
	// se calcula bajo demanda, sin worker). Si el mapa no se puede calcular, la
	// pantalla conserva el estado honesto de "sin evidencia" sin romper Progress.
	// H-704 · trayectoria/intervalo/meta: lectura de estimates + revisión
	// semanal de H-611 (misma fórmula/umbral; sin recalcular ni inventar una
	// revisión). Si falla, H-704 mantiene un estado honesto sin romper H-703/H-233.
	const [knowledgeMap, trajectory] = await Promise.all([
		getKnowledgeMap(actor.userId).catch(() => null),
		getProgressTrajectory(actor.userId).catch(() => null)
	]);
	return { counts, estimates, knowledgeMap, trajectory };
};
