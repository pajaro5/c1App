/**
 * Guardas de servidor (H-005): aplican la política de grupo de rutas antes de
 * resolver, auditan las denegaciones de usuarios autenticados y responden
 * 403/404 (páginas) o problem+json 401/403/404 (API).
 *
 * El hook corre después de Auth.js; las acciones y endpoints vuelven a llamar
 * a `authorize` (o a un caso de uso que lo hace) para su acción concreta.
 */
import { error, redirect, type Handle, type RequestEvent } from '@sveltejs/kit';
import {
	authorize,
	type Actor,
	type DenialDecision
} from '../modules/identity/application/authorization';
import { getActor } from './actor';
import { getIdentity } from './identity';
import { missingSessionProblem, problemForDecision } from './problem';
import { policyForRequest } from './route-access';
import { readSessionToken } from './session-cookie';
import {
	PRIVACY_CONSENT_PATH,
	getConsentFlows,
	isGatedConsentPath,
	isSignOutAction
} from '../consents';

/**
 * Audita una denegación de un usuario autenticado (autorizacion.md §7).
 * Sin correo ni nombre en `details`; el dueño del recurso, si lo hay, va como
 * `subject_id` (UUID), nunca como dato personal en claro. Si la auditoría
 * falla, la denegación sigue adelante.
 */
export async function auditDenial(
	actor: Actor,
	action: string,
	decision: DenialDecision,
	ownerId?: string
): Promise<void> {
	try {
		await getIdentity().recordAccessDenied({
			actorId: actor.userId,
			action,
			status: decision.status,
			code: decision.code,
			ownerId
		});
	} catch {
		console.error('[auth] no se pudo auditar una denegación');
	}
}

async function missingSessionCode(
	event: RequestEvent
): Promise<'session_expired' | 'session_revoked'> {
	try {
		return await getIdentity().describeMissingSession(readSessionToken(event));
	} catch {
		return 'session_expired';
	}
}

export const authorizationHandle: Handle = async ({ event, resolve }) => {
	const access = policyForRequest(event.request.method, event.url.pathname);
	if (!access) return resolve(event);

	const actor = await getActor(event);
	if (!actor) {
		if (access.kind === 'api') {
			return missingSessionProblem(await missingSessionCode(event));
		}
		throw redirect(303, '/sign-in');
	}

	const decision = authorize(actor, access.action);
	if (!decision.allowed) {
		await auditDenial(actor, access.action, decision);
		if (access.kind === 'api') return problemForDecision(decision);
		// Página: 403 por rol/capacidad (404 solo saldría de una política de dueño,
		// que no se aplica a nivel de grupo de rutas).
		throw error(decision.status === 404 ? 404 : 403, decision.status === 404 ? 'Not Found' : 'Forbidden');
	}

	// H-306 · gate de aviso de privacidad (lead): toda cuenta autenticada
	// (learner, admin y tutor) sin `privacy_notice` activo con la versión
	// vigente es redirigida a `/consent/privacy` desde cualquier página de app
	// (`/app*`, `/account`, `/admin*`). Las APIs no se bloquean; sign-out de
	// `/account` queda exento para no atrapar a la cuenta en el aviso.
	if (
		access.kind === 'page' &&
		isGatedConsentPath(event.url.pathname) &&
		!isSignOutAction(event.url)
	) {
		if (await getConsentFlows().needsPrivacyNotice(actor.userId)) {
			throw redirect(303, PRIVACY_CONSENT_PATH);
		}
	}

	const response = await resolve(event);
	// pwa-seguridad §2: nada de caché para respuestas autenticadas.
	if (!response.headers.has('cache-control')) {
		response.headers.set('cache-control', 'no-store');
	}
	return response;
};
