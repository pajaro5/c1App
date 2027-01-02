/**
 * Nota DEV 44 · `/app/speaking/[taskId]` (H-807/CU-62; `speaking-guiado.md`).
 * Solo `speak-01` y solo si está en el Today real del aprendiz; el resto de
 * Speaking sigue externa. Load: pregunta de la tarea, intentos del día (sin
 * audio), consentimientos y presupuesto de voz; null ⇒ 404.
 *
 * Acciones (mismo origen; sin audio en logs/URLs):
 * - `?/submit`: valida voz/presupuesto/ronda y sube el clip a H-412
 *   (`speaking_eval`, `scripted=false`, `attemptId` cliente).
 * - `?/feedback`: transcript H-412 + feedback `speaking-practice-v1` (H-410)
 *   y lo guarda en `speaking_practice_attempts` (consentimiento fail-closed).
 * - `?/retry`: reproceso H-412 del intento propio.
 * - `?/done`: reflexión ≤280 + tarea guiada Done; nunca bloqueado por voz/IA.
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import type { Actor } from '$lib/server/auth/identity';
import {
	SPEAKING_PRACTICE_TASK_ID,
	applySpeakingPracticeFeedback,
	completeSpeakingPractice,
	getSpeakingPracticeView,
	retrySpeakingPracticeAssessment,
	submitSpeakingPracticeAudio
} from '$lib/server/speaking-practice';
import { SPEECH_MAX_AUDIO_BYTES } from '$lib/server/speech';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireLearner(
	event: Pick<Parameters<PageServerLoad>[0], 'locals'>
): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function onlySpeak01(taskId: string): void {
	if (taskId !== SPEAKING_PRACTICE_TASK_ID) throw error(404, "This page isn't available.");
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function submitFailure(code: string) {
	switch (code) {
		case 'voice_consent_required':
			return fail(403, { success: false as const, errorCode: code });
		case 'voice_budget':
		case 'round_used':
		case 'attempt_conflict':
			return fail(409, { success: false as const, errorCode: code });
		case 'audio_too_large':
			return fail(413, { success: false as const, errorCode: code });
		case 'unsupported_audio':
			return fail(415, { success: false as const, errorCode: code });
		case 'not_available':
			return fail(404, { success: false as const, errorCode: code });
		case 'audio_required':
		case 'invalid_round':
		case 'invalid_attempt_id':
		case 'round_required':
			return fail(400, { success: false as const, errorCode: code });
		default:
			return fail(400, { success: false as const, errorCode: 'voice_failed' });
	}
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	onlySpeak01(event.params.taskId);
	const view = await getSpeakingPracticeView(actor);
	if (!view) throw error(404, "This page isn't available.");
	return view;
};

export const actions: Actions = {
	submit: async (event) => {
		const actor = await requireLearner(event);
		onlySpeak01(event.params.taskId);
		const form = await event.request.formData();
		const round = Number(formText(form, 'round'));
		const attemptId = formText(form, 'attemptId').trim();
		const file = form.get('audio');
		if (!(file instanceof File) || file.size === 0) {
			return fail(400, { success: false as const, errorCode: 'audio_required' });
		}
		if (file.size > SPEECH_MAX_AUDIO_BYTES) {
			return fail(413, { success: false as const, errorCode: 'audio_too_large' });
		}
		if (!file.type.startsWith('audio/')) {
			return fail(415, { success: false as const, errorCode: 'unsupported_audio' });
		}
		if (!UUID_RE.test(attemptId)) {
			return fail(400, { success: false as const, errorCode: 'invalid_attempt_id' });
		}
		try {
			const result = await submitSpeakingPracticeAudio(actor, {
				round,
				attemptId,
				audio: Buffer.from(await file.arrayBuffer()),
				mimeType: file.type || 'audio/webm'
			});
			if (!result.ok) return submitFailure(result.error);
			return {
				success: true as const,
				assessmentId: result.value.assessmentId,
				round: result.value.round,
				status: result.value.status
			};
		} catch {
			return fail(500, { success: false as const, errorCode: 'save_failed' });
		}
	},

	feedback: async (event) => {
		const actor = await requireLearner(event);
		onlySpeak01(event.params.taskId);
		const form = await event.request.formData();
		const assessmentId = formText(form, 'assessmentId').trim();
		const round = Number(formText(form, 'round'));
		try {
			const result = await applySpeakingPracticeFeedback(actor, { assessmentId, round });
			if (result.state === 'not_found') {
				return fail(404, { success: false as const, errorCode: 'not_found' });
			}
			if (result.state === 'not_available') {
				return fail(404, { success: false as const, errorCode: 'not_available' });
			}
			return { success: true as const, ...result };
		} catch {
			return fail(500, { success: false as const, errorCode: 'feedback_failed' });
		}
	},

	retry: async (event) => {
		const actor = await requireLearner(event);
		onlySpeak01(event.params.taskId);
		const form = await event.request.formData();
		const assessmentId = formText(form, 'assessmentId').trim();
		try {
			const result = await retrySpeakingPracticeAssessment(actor, assessmentId);
			if (!result.ok) {
				return fail(result.error === 'not_found' ? 404 : 409, {
					success: false as const,
					errorCode: result.error
				});
			}
			return { success: true as const, status: result.value.status };
		} catch {
			return fail(500, { success: false as const, errorCode: 'retry_failed' });
		}
	},

	done: async (event) => {
		const actor = await requireLearner(event);
		onlySpeak01(event.params.taskId);
		const form = await event.request.formData();
		const reflection = formText(form, 'reflection');
		try {
			const result = await completeSpeakingPractice(actor, reflection);
			if (!result.ok) {
				const failure: {
					success: false;
					errorCode: string;
					values: { reflection: string };
				} = { success: false, errorCode: result.error, values: { reflection } };
				return fail(400, failure);
			}
			return { success: true as const, saved: true as const };
		} catch {
			return fail(500, {
				success: false as const,
				errorCode: 'unknown',
				values: { reflection }
			});
		}
	}
};
