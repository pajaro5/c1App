/**
 * H-405 · `/app/reassessment/speaking` (C-10, PS-6 + 2×PS-8). Mismo contrato
 * que H-403/`placement/speaking`; la ronda es `reassessment`. Las fotos de
 * Speaking de C-10 aún no existen: la vista usa solo las descripciones y el
 * componente funciona sin imagen (marcador honesto, sin inventar URLs).
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	PlacementSpeakingError,
	getPlacementSpeakingView,
	grantSpeakingConsent,
	retrySpeakingEvaluation,
	skipSpeaking,
	submitSpeaking
} from '$lib/server/placement-speaking';

const SPEAKING = '/app/reassessment/speaking';
const WRITING = '/app/reassessment/writing';
const ROUND = 'reassessment' as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireLearner(event: Pick<RequestEvent, 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function failFrom(caught: unknown) {
	if (caught instanceof PlacementSpeakingError) {
		if (caught.code === 'session_not_ready') throw redirect(303, WRITING);
		if (caught.code === 'voice_consent_required') {
			return fail(403, { error: 'voice_consent_required' as const });
		}
		if (caught.code === 'audio_missing') return fail(400, { error: 'audio_missing' as const });
		if (caught.code === 'audio_too_large') return fail(413, { error: 'audio_too_large' as const });
		if (caught.code === 'unsupported_audio') return fail(415, { error: 'unsupported_audio' as const });
		if (caught.code === 'invalid_attempt_id') {
			return fail(400, { error: 'invalid_attempt_id' as const });
		}
		if (caught.code === 'not_retryable') return fail(409, { error: 'not_retryable' as const });
		if (caught.code === 'invalid_state') return fail(409, { error: 'invalid_state' as const });
		return fail(400, { error: 'unknown' as const });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	try {
		return await getPlacementSpeakingView(actor.userId, ROUND);
	} catch (caught) {
		if (caught instanceof PlacementSpeakingError && caught.code === 'session_not_ready') {
			throw redirect(303, WRITING);
		}
		throw caught;
	}
};

export const actions: Actions = {
	consent: async (event) => {
		const actor = await requireLearner(event);
		try {
			await getPlacementSpeakingView(actor.userId, ROUND);
			await grantSpeakingConsent(actor.userId);
			throw redirect(303, SPEAKING);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	submit: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const attemptIds = {
			longTurn: formText(form, 'attemptIdLongTurn').trim(),
			part4q1: formText(form, 'attemptIdPart4Q1').trim(),
			part4q2: formText(form, 'attemptIdPart4Q2').trim()
		};
		if (
			!UUID_RE.test(attemptIds.longTurn) ||
			!UUID_RE.test(attemptIds.part4q1) ||
			!UUID_RE.test(attemptIds.part4q2)
		) {
			return fail(400, { error: 'invalid_attempt_id' as const });
		}
		const specs: Array<{
			key: 'long_turn' | 'part4_1' | 'part4_2';
			field: string;
			attemptId: string;
			durationField: string;
		}> = [
			{ key: 'long_turn', field: 'audioLongTurn', attemptId: attemptIds.longTurn, durationField: 'durationLongTurn' },
			{ key: 'part4_1', field: 'audioPart4Q1', attemptId: attemptIds.part4q1, durationField: 'durationPart4Q1' },
			{ key: 'part4_2', field: 'audioPart4Q2', attemptId: attemptIds.part4q2, durationField: 'durationPart4Q2' }
		];
		const audios: Array<{
			key: 'long_turn' | 'part4_1' | 'part4_2';
			attemptId: string;
			bytes: Buffer;
			mimeType: string;
		}> = [];
		const durations: Partial<Record<'long_turn' | 'part4_1' | 'part4_2', number>> = {};
		for (const spec of specs) {
			const file = form.get(spec.field);
			if (!(file instanceof File) || file.size === 0) return fail(400, { error: 'audio_missing' as const });
			if (!file.type.startsWith('audio/')) return fail(415, { error: 'unsupported_audio' as const });
			audios.push({
				key: spec.key,
				attemptId: spec.attemptId,
				bytes: Buffer.from(await file.arrayBuffer()),
				mimeType: file.type || 'audio/webm'
			});
			const duration = Number(formText(form, spec.durationField));
			if (Number.isFinite(duration) && duration > 0) durations[spec.key] = Math.round(duration);
		}
		try {
			await submitSpeaking(actor.userId, { audios, attemptIds, durations }, ROUND);
			throw redirect(303, SPEAKING);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'retry-evaluation': async (event) => {
		const actor = await requireLearner(event);
		try {
			await retrySpeakingEvaluation(actor.userId, ROUND);
			throw redirect(303, SPEAKING);
		} catch (caught) {
			return failFrom(caught);
		}
	},
	'skip-speaking': async (event) => {
		const actor = await requireLearner(event);
		try {
			await skipSpeaking(actor.userId, ROUND);
			throw redirect(303, SPEAKING);
		} catch (caught) {
			return failFrom(caught);
		}
	}
};
