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
	| 'plan_build_failed';

export class PlanningRuleError extends Error {
	readonly code: PlanningRuleErrorCode;

	constructor(code: PlanningRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'PlanningRuleError';
		this.code = code;
	}
}
