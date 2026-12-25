/** Errores de regla del módulo learner; las rutas los traducen a errores de formulario. */
export type LearnerRuleErrorCode =
	| 'item_not_found'
	| 'invalid_target'
	| 'invalid_origin'
	| 'invalid_state_transition'
	| 'invalid_learner_id'
	| 'invalid_sense_id'
	| 'minutes_out_of_range'
	| 'invalid_exam_date'
	| 'exam_date_in_past'
	| 'invalid_interests'
	| 'invalid_speech_locale'
	| 'missing_assessment'
	// H-201 (intentos): intento mal formado, conflicto de id/versión o ítem no practicable.
	| 'invalid_attempt'
	| 'attempt_conflict'
	| 'item_not_practicable'
	// H-303 (capturas): captura/triage mal formados.
	| 'invalid_capture'
	| 'invalid_triage';

export class LearnerRuleError extends Error {
	readonly code: LearnerRuleErrorCode;

	constructor(code: LearnerRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'LearnerRuleError';
		this.code = code;
	}
}
