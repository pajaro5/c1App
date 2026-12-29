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

/**
 * H-608 · Rutas permitidas a una cuenta con borrado en gracia: solo MyData
 * (cancelar, ver estado y descargar una exportación existente), la descarga,
 * el flujo de Auth.js/sign-in y los recursos estáticos necesarios. El resto de
 * la app queda bloqueado; las APIs distintas de la descarga responden 403.
 */
function isDeletionGraceExemptPath(pathname: string): boolean {
	return (
		pathname === '/my-data' ||
		pathname.startsWith('/my-data/') ||
		pathname.startsWith('/api/my-data/') ||
		pathname === '/api/health' ||
		pathname === '/auth' ||
		pathname.startsWith('/auth/') ||
		pathname === '/sign-in' ||
		pathname.startsWith('/sign-in/') ||
		pathname === '/legal' ||
		pathname.startsWith('/legal/') ||
		pathname === '/offline-shell' ||
		pathname.startsWith('/_app/') ||
		pathname.startsWith('/icons/') ||
		pathname.startsWith('/content/') ||
		pathname.startsWith('/media/') ||
		pathname === '/favicon.svg' ||
		pathname === '/manifest.webmanifest' ||
		pathname === '/robots.txt'
	);
}

export const authorizationHandle: Handle = async ({ event, resolve }) => {
	const access = policyForRequest(event.request.method, event.url.pathname);
	// H-608 · Cuenta en gracia (o procesándose): solo MyData; se comprueba
	// antes de la política porque algunas rutas (p. ej. `/`) no tienen access.
	if (!isDeletionGraceExemptPath(event.url.pathname)) {
		const graceActor = await getActor(event);
		if (graceActor) {
			const pending = await getIdentity().getActiveDeletion(graceActor.userId);
			if (pending) {
				if (event.url.pathname.startsWith('/api/')) {
					return new Response(
						JSON.stringify({
							type: 'about:blank',
							title: 'Account deletion pending',
							status: 403,
							detail: 'Your account is scheduled for deletion. Cancel it in MyData.'
						}),
						{
							status: 403,
							headers: { 'content-type': 'application/problem+json' }
						}
					);
				}
				throw redirect(303, '/my-data');
			}
		}
	}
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
