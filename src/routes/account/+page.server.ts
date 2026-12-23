import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import {
	AuthorizationError,
	authorize,
	getIdentity,
	type Action,
	type Actor,
	type DenialDecision
} from '$lib/server/auth/identity';
import { performSignOut } from '$lib/server/auth/signout';

async function requireActor(event: Parameters<PageServerLoad>[0]): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	return actor;
}

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function authorizeOrDeny(actor: Actor, action: Action): Promise<void> {
	const decision = authorize(actor, action);
	if (!decision.allowed) {
		await auditDenial(actor, action, decision);
		denyPage(decision);
	}
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireActor(event);
	await authorizeOrDeny(actor, 'account.read');
	return {
		user: { email: actor.email, role: actor.role, displayName: actor.displayName }
	};
};

export const actions: Actions = {
	/** Cerrar sesión: revoca la sesión en el servidor, borra la cookie y va a SignIn. */
	signout: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		await authorizeOrDeny(actor, 'account.sign_out');
		await performSignOut(event);
	},

	/**
	 * Cerrar sesión en todos los dispositivos (CU-01 *b, RN-58): borra todas las
	 * sesiones de la cuenta (también la actual) y audita las revocaciones.
	 * Implementado en servidor; la UI de R0 no lo pinta (Account → Security).
	 */
	'signout-all': async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		await authorizeOrDeny(actor, 'account.sign_out_all');
		try {
			await getIdentity().revokeAllSessions(actor);
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'account.sign_out_all', caught.decision);
				denyPage(caught.decision);
			}
			throw caught;
		}
		await performSignOut(event);
	}
};
