/**
 * H-608 · Helpers de las rutas MyData: exigen learner dueño de sus datos y
 * envían el enlace mágico de re-autenticación para borrar la cuenta.
 * Los códigos de error no llevan PII; la UI traduce códigos estables.
 */
import { error, isRedirect, redirect, type RequestEvent } from '@sveltejs/kit';
import { authorize, type Actor } from '../modules/identity/application/authorization';
import { authSignInAction } from './auth';
import { createAuthFormEvent } from './auth-form';
import { getActor } from './actor';
import { auditDenial } from './guards';
import { getIdentity } from './identity';

export type LearnerDataAction = 'learner.data.read' | 'learner.data.delete';

/** Sesión + acción de dueño (`learner.data.*`): solo el propio aprendiz. */
export async function requireLearnerData(
	event: RequestEvent,
	action: LearnerDataAction
): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	const decision = authorize(actor, action, { ownerId: actor.userId });
	if (!decision.allowed) {
		await auditDenial(actor, action, decision, actor.userId);
		throw error(decision.status === 404 ? 404 : 403, decision.status === 404 ? 'Not Found' : 'Forbidden');
	}
	return actor;
}

/**
 * Pide a Auth.js el envío de un enlace mágico con `redirectTo` (para volver a
 * MyData tras re-autenticarse). Reutiliza el flujo y el límite de 5/hora de
 * `prepareSignInLink`; no imprime correo ni token.
 */
export async function sendDeletionMagicLink(
	event: RequestEvent,
	email: string,
	redirectTo: string
): Promise<'sent' | 'rate_limited' | 'unavailable' | 'unknown'> {
	await event.locals.auth();
	const outcome = await getIdentity().prepareSignInLink(email);
	if (outcome === 'rate_limited') return 'rate_limited';
	if (outcome !== 'send') return 'unavailable';
	try {
		await authSignInAction(
			createAuthFormEvent(event, {
				providerId: 'email',
				email,
				redirectTo
			})
		);
	} catch (caught) {
		if (!isRedirect(caught)) {
			console.error('[privacy] no se pudo enviar el enlace de confirmación de borrado');
			return 'unknown';
		}
	}
	return 'sent';
}
