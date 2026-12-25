import type { DenialDecision } from './authorization';

/** Denegación de la capa de autorización; las rutas la traducen a 401/403/404. */
export class AuthorizationError extends Error {
	readonly decision: DenialDecision;

	constructor(decision: DenialDecision) {
		super(`Authorization denied: ${decision.code}`);
		this.name = 'AuthorizationError';
		this.decision = decision;
	}
}

export type IdentityRuleErrorCode =
	| 'invalid_email'
	| 'invalid_role'
	| 'invalid_capabilities'
	| 'invitation_exists'
	| 'invitation_not_found'
	| 'account_exists'
	| 'user_not_found'
	| 'cannot_disable_self'
	| 'cannot_change_own_role'
	| 'bootstrap_admin_exists'
	| 'invalid_consent_kind'
	| 'invalid_document_version'
	| 'invalid_consent_subject';

/** Violación de una regla de identidad; las rutas la traducen a un error de formulario. */
export class IdentityRuleError extends Error {
	readonly code: IdentityRuleErrorCode;

	constructor(code: IdentityRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'IdentityRuleError';
		this.code = code;
	}
}
