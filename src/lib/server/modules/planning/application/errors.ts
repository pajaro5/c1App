/**
 * Errores de regla de planning (H-108). Las rutas los traducen a `fail(400, …)`
 * con un código estable; no incluyen datos personales ni contenido de ítems.
 */
export type PlanningRuleErrorCode =
	| 'invalid_task'
	| 'reflection_required'
	| 'reflection_too_long'
	| 'estimates_missing'
	| 'placement_missing'
	| 'plan_not_ready'
	| 'invalid_learner_id'
	| 'plan_build_failed'
	// H-204 (cierre de sesión): chunk obligatorio si hubo ítems que subieron; inválido si no está entre ellos.
	| 'chunk_required'
	| 'invalid_chunk'
	// H-305 (fin de capítulo / C-07): capítulo inexistente o ajeno; C-07 no disponible.
	| 'chapter_not_found'
	| 'c07_unavailable'
	// H-304 (FirstEncounter de captura/PHaVE): ítem inexistente o no `captured`.
	| 'item_not_found'
	| 'invalid_state_transition'
	// H-311 (ronda rápida): attemptId inválido.
	| 'invalid_attempt'
	// H-611/H-701: ajuste inválido, fuera de las guardas o tipo aún sin efecto.
	| 'adjustment_invalid'
	| 'adjustment_unsupported';

export class PlanningRuleError extends Error {
	readonly code: PlanningRuleErrorCode;

	constructor(code: PlanningRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'PlanningRuleError';
		this.code = code;
	}
}
