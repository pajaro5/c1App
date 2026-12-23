/**
 * H-105 · Perfil, metas y autoevaluación (CU-02b, CU-03).
 *
 * GET  → load con perfil guardado (o defaults), instrumento C-01 e intereses.
 * POST `?/save` → valida y guarda en `learner.profiles` (perfil + autoevaluación
 *   con priors); éxito 303 a `/app/placement/vocab` (H-106); fallo 400 con
 *   `{ error, values }` para repintar sin JavaScript.
 * Solo learner: `/app` ya está guardado por los hooks (rol learner); además
 * `saveProfile` exige ser dueño de los datos (`authorize`).
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import {
	AuthorizationError,
	type Actor,
	type DenialDecision
} from '$lib/server/auth/identity';
import {
	getLearner,
	LearnerRuleError,
	readProfileForm,
	type LearnerProfileView
} from '$lib/server/learner';

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	return actor;
}

function goalsOf(profile: LearnerProfileView) {
	return {
		examDate: profile.examDate,
		horizonMonths: profile.horizonMonths,
		minutes: profile.sessionTargetMinutes,
		interests: profile.interests
	};
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const learner = getLearner();
	let profile: LearnerProfileView;
	try {
		profile = await learner.getProfile(actor);
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			denyPage(caught.decision);
		}
		throw caught;
	}
	const instrument = learner.getSelfAssessmentInstrument();
	const answers: Record<string, string> = {};
	for (const [id, value] of Object.entries(profile.selfAssessment?.answers ?? {})) {
		answers[id] = String(value);
	}
	return {
		displayName: actor.displayName,
		goals: goalsOf(profile),
		selfAssessment: {
			instructions: instrument.instructions,
			scale: instrument.scale,
			descriptors: instrument.descriptors.map((descriptor) => ({
				id: descriptor.id,
				text: descriptor.text
			})),
			answers
		},
		interestsOptions: learner.getInterestOptions()
	};
};

export const actions: Actions = {
	/** `?/save`: guarda fecha de examen (o "sin fecha"), minutos, intereses y los 10 descriptores. */
	save: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const parsed = readProfileForm(form, { withSelfAssessment: true });
		try {
			await getLearner().saveProfile(actor, {
				examDate: parsed.examDate,
				sessionTargetMinutes: parsed.sessionTargetMinutes,
				interests: parsed.interests,
				selfAssessmentAnswers: parsed.selfAssessmentAnswers
			});
		} catch (caught) {
			if (caught instanceof LearnerRuleError) {
				return fail(400, { error: caught.code, values: parsed.values });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, { error: 'forbidden', values: parsed.values });
			}
			throw caught;
		}
		// Siguiente paso del bloque 1 (H-106).
		throw redirect(303, '/app/placement/vocab');
	}
};
