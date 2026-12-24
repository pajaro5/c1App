/**
 * Errores de petición de sync (H-205): se traducen a 400 RFC 9457 en la ruta.
 * Los rechazos por mutación viajan en `results[].reason`, no como error HTTP.
 */
export type SyncRuleErrorCode =
	| 'invalid_batch'
	| 'batch_too_large'
	| 'invalid_cursor'
	| 'invalid_mutation';

export class SyncRuleError extends Error {
	readonly code: SyncRuleErrorCode;

	constructor(code: SyncRuleErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'SyncRuleError';
		this.code = code;
	}
}
