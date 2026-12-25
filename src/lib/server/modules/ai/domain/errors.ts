/**
 * H-410 · Errores del cliente LLM. Sin textos del aprendiz ni claves en el
 * mensaje (solo código/estado/contadores); quien los captura decide si la
 * evaluación queda pendiente o si el CLI sale con error.
 */
export type LlmErrorCode =
	| 'config'
	| 'timeout'
	| 'network'
	| 'http'
	| 'rate_limit'
	| 'invalid_response'
	| 'invalid_json'
	| 'invalid_output';

export class LlmClientError extends Error {
	readonly code: LlmErrorCode;
	readonly retryable: boolean;
	readonly status: number | null;
	readonly attempts: number;
	readonly issues: string[];
	constructor(
		code: LlmErrorCode,
		options: {
			retryable?: boolean;
			status?: number | null;
			attempts?: number;
			issues?: string[];
			message?: string;
		} = {}
	) {
		super(options.message ?? `LLM ${code}${options.status ? ` (HTTP ${options.status})` : ''}`);
		this.name = 'LlmClientError';
		this.code = code;
		this.retryable = options.retryable ?? false;
		this.status = options.status ?? null;
		this.attempts = options.attempts ?? 0;
		this.issues = options.issues ?? [];
	}
}
