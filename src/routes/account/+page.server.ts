import { error, fail, redirect } from '@sveltejs/kit';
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
import {
	getLearnerReset,
	isLearnerResetAllowed,
	LearnerResetUnavailableError
} from '$lib/server/auth/learner-reset';
import {
	getLearner,
	LearnerRuleError,
	readProfileForm
} from '$lib/server/learner';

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
	const saved = event.url.searchParams.get('saved') === '1';
	const resetDone = event.url.searchParams.get('reset') === '1';
	const base = {
		user: { email: actor.email, role: actor.role, displayName: actor.displayName },
		saved,
		// #190: el reset de progreso solo existe para el propio learner y con
		// ALLOW_LEARNER_RESET=true; admin/tutor y flag off no lo ven.
		resetAvailable: actor.role === 'learner' && isLearnerResetAllowed(),
		resetDone
	};
	// Metas y preferencias (CU-03): solo el aprendiz las tiene; admin/tutor no
	// ven datos de aprendizaje (autorizacion.md §6).
	if (actor.role !== 'learner') {
		return { ...base, goals: null, interestsOptions: null };
	}
	const learner = getLearner();
	const profile = await learner.getProfile(actor);
	// Sin fila de perfil (aprendiz nuevo o tras el reset #190) no hay metas que
	// editar: la UI no pinta la sección y el CTA correcto está en /app.
	if (!profile.exists) {
		return { ...base, goals: null, interestsOptions: null };
	}
	return {
		...base,
		goals: {
			examDate: profile.examDate,
			horizonMonths: profile.horizonMonths,
			minutes: profile.sessionTargetMinutes,
			interests: profile.interests
		},
		interestsOptions: learner.getInterestOptions()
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
	},

	/**
	 * `?/goals` (CU-03; H-105): cambia fecha de examen (o "sin fecha"), minutos
	 * diarios e intereses sin tocar la autoevaluación guardada. Solo learner:
	 * si admin/tutor lo envía, 403 `{ goalsError: 'forbidden' }` y auditoría.
	 * El plan se regenera "desde el día siguiente" cuando exista H-108; aquí
	 * solo se persiste el perfil (deuda documentada, no se simula).
	 */
	goals: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const form = await event.request.formData();
		const parsed = readProfileForm(form, { withSelfAssessment: false });
		try {
			await getLearner().saveProfile(actor, {
				examDate: parsed.examDate,
				sessionTargetMinutes: parsed.sessionTargetMinutes,
				interests: parsed.interests
			});
		} catch (caught) {
			if (caught instanceof LearnerRuleError) {
				return fail(400, { goalsError: caught.code, values: parsed.values });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, {
					goalsError: 'forbidden',
					values: parsed.values
				});
			}
			throw caught;
		}
		throw redirect(303, '/account?saved=1');
	},

	/**
	 * `?/reset` (#190, Phase 2): reset de progreso del aprendiz de prueba.
	 * - Solo el propio learner (`authorize('learner.data.delete', owner)`); la
	 *   sesión y la cuenta siguen intactas.
	 * - Requiere `ALLOW_LEARNER_RESET=true`: con flag off → 403
	 *   `{ resetError: 'disabled' }` (se comprueba antes de autorizar).
	 * - Admin/tutor con flag on → 403 `{ resetError: 'forbidden' }` y auditoría
	 *   de la denegación. Error inesperado → 500 `{ resetError: 'unknown' }`.
	 * - Éxito → 303 `/account?reset=1` (PRG). Idempotente.
	 * - Sin confirmación en servidor: la UI hace la confirmación en dos pasos;
	 *   el POST es la confirmación. No se lee ningún campo del form.
	 */
	reset: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		try {
			await (await getLearnerReset()).resetForActor(actor);
		} catch (caught) {
			if (caught instanceof LearnerResetUnavailableError) {
				return fail(403, { resetError: 'disabled' });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.delete', caught.decision);
				return fail(403, { resetError: 'forbidden' });
			}
			// Nunca se registran datos personales ni contenido; solo el fallo.
			console.error('[account] no se pudo resetear el progreso del aprendiz');
			return fail(500, { resetError: 'unknown' });
		}
		throw redirect(303, '/account?reset=1');
	}
};
