/**
 * Nota DEV 44 · `/consent/voice` (H-807): activa `voice_recording` antes de
 * grabar en Speaking P1. Mismo kind/versión que H-403 (`voice-recording-v1`);
 * exige el aviso de privacidad vigente; no toca `llm_transfer` ni otros
 * consentimientos. `returnTo` interno saneado; idempotente.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import { getIdentity } from '$lib/server/auth/identity';
import { getConsentFlows, sanitizeReturnTo } from '$lib/server/consents';
import { grantVoiceRecordingConsent } from '$lib/server/speaking-practice';

async function requireLearner(event: RequestEvent): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function returnToOf(event: RequestEvent, form?: FormData): string {
	const candidates = [form?.get('returnTo'), event.url.searchParams.get('returnTo')];
	for (const candidate of candidates) {
		if (typeof candidate === 'string' && candidate.trim().length > 0) {
			return sanitizeReturnTo(candidate, '/account');
		}
	}
	return '/account';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const versions = await getConsentFlows().getVersions();
	const privacy = await getIdentity().consents.getActive(actor.userId, 'privacy_notice');
	if (!privacy || privacy.documentVersion !== versions.privacyNotice) {
		throw redirect(303, '/consent/privacy');
	}
	const active = await getIdentity().consents.getActive(actor.userId, 'voice_recording');
	return {
		granted: active !== null,
		returnTo: returnToOf(event)
	};
};

export const actions: Actions = {
	grant: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const returnTo = returnToOf(event, form);
		try {
			const result = await grantVoiceRecordingConsent(actor);
			if (!result.ok) return fail(403, { success: false as const, errorCode: 'forbidden' });
		} catch {
			return fail(500, { success: false as const, errorCode: 'unknown' });
		}
		throw redirect(303, returnTo);
	},
	decline: async (event) => {
		await requireLearner(event);
		throw redirect(303, returnToOf(event));
	}
};
