/**
 * Errores de regla de notifications (H-208). Las rutas los traducen a
 * `fail(400, …)` con un código estable; sin datos personales ni contenido.
 */
export type NotificationsRuleErrorCode =
	| 'invalid_time'
	| 'invalid_quiet'
	| 'invalid_subscription'
	| 'invalid_user'
	| 'invalid_ids'
	| 'template_not_found'
	| 'template_unsafe';

export class NotificationsRuleError extends Error {
	readonly code: NotificationsRuleErrorCode;

	constructor(code: NotificationsRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'NotificationsRuleError';
		this.code = code;
	}
}
