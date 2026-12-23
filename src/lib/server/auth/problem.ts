/**
 * Respuestas de error de la API (RFC 9457, `application/problem+json`).
 * Códigos de autorizacion.md §4 y pwa-seguridad.md §3:
 * 401 `session_expired` / `session_revoked`; 403 `forbidden_role` /
 * `missing_capability`; 404 `not_found`.
 */
import type { DenialDecision } from '../modules/identity/application/authorization';

export interface ProblemBody {
	type: string;
	title: string;
	status: number;
	code: string;
	detail?: string;
	/** Capacidad que faltaba, solo en `missing_capability`. */
	required?: string;
}

export function titleForStatus(status: number): string {
	if (status === 401) return 'Unauthorized';
	if (status === 403) return 'Forbidden';
	if (status === 404) return 'Not Found';
	return 'Error';
}

export function problem(
	status: number,
	code: string,
	title: string = titleForStatus(status),
	extra?: { detail?: string; required?: string; headers?: Record<string, string> }
): Response {
	const body: ProblemBody = {
		type: `https://c1app.test/problems/${code}`,
		title,
		status,
		code,
		...(extra?.detail ? { detail: extra.detail } : {}),
		...(extra?.required ? { required: extra.required } : {})
	};
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/problem+json; charset=utf-8',
			'cache-control': 'no-store',
			...(extra?.headers ?? {})
		}
	});
}

export function problemForDecision(decision: DenialDecision): Response {
	return problem(decision.status, decision.code, titleForStatus(decision.status), {
		...(decision.requiredCapability ? { required: decision.requiredCapability } : {})
	});
}

export function missingSessionProblem(code: 'session_expired' | 'session_revoked'): Response {
	return problem(401, code, code === 'session_revoked' ? 'Session revoked' : 'Session expired');
}
