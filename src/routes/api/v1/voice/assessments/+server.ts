/**
 * H-412 · `POST /api/v1/voice/assessments` (multipart: `audio`, `attemptId?`,
 * `context` = shadowing|speaking, `referenceText?`, `locale?`); 202
 * `{evaluation...}`/`{id,status,...}`; 403 `voice_consent_required`; 409
 * `voice_budget` (solo shadowing); 413/415/400. El audio se guarda antes de
 * encolar; nunca se registra en logs.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	SPEECH_MAX_AUDIO_BYTES,
	SpeechApiError,
	createSpeechAssessment,
	type SpeechContext
} from '$lib/server/speech';

export const POST: RequestHandler = async (event) => {
	const actor = await getActor(event);
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	if (actor.role !== 'learner') return json({ error: 'forbidden' }, { status: 403 });
	let form: FormData;
	try {
		form = await event.request.formData();
	} catch {
		return json({ error: 'invalid_request' }, { status: 400 });
	}
	const audio = form.get('audio');
	if (!(audio instanceof File) || audio.size === 0) {
		return json({ error: 'audio_required' }, { status: 400 });
	}
	if (audio.size > SPEECH_MAX_AUDIO_BYTES) {
		return json({ error: 'audio_too_large' }, { status: 413 });
	}
	if (!audio.type.startsWith('audio/')) {
		return json({ error: 'unsupported_audio' }, { status: 415 });
	}
	const formText = (name: string): string => {
		const value = form.get(name);
		return typeof value === 'string' ? value : '';
	};
	const contextRaw = formText('context').trim().toLowerCase();
	if (contextRaw !== 'shadowing' && contextRaw !== 'speaking_eval') {
		return json({ error: 'invalid_context' }, { status: 400 });
	}
	const context: SpeechContext = contextRaw === 'shadowing' ? 'shadowing' : 'speaking_eval';
	const scriptedRaw = formText('scripted').trim().toLowerCase();
	if (scriptedRaw !== 'true' && scriptedRaw !== 'false') {
		return json({ error: 'invalid_scripted' }, { status: 400 });
	}
	// `scripted` y `context` deben ser coherentes: shadowing↔true; speaking_eval↔false.
	if ((scriptedRaw === 'true') !== (context === 'shadowing')) {
		return json({ error: 'invalid_scripted' }, { status: 400 });
	}
	const attemptIdRaw = form.get('attemptId');
	const attemptId = typeof attemptIdRaw === 'string' ? attemptIdRaw.trim() : null;
	const referenceRaw = form.get('referenceText');
	const referenceText = typeof referenceRaw === 'string' ? referenceRaw : null;
	if (context === 'shadowing' && !referenceText?.trim()) {
		return json({ error: 'reference_text_required' }, { status: 400 });
	}
	try {
		const buffer = Buffer.from(await audio.arrayBuffer());
		const view = await createSpeechAssessment({
			learnerId: actor.userId,
			audio: buffer,
			mimeType: audio.type || 'audio/wav',
			attemptId,
			context,
			referenceText: context === 'shadowing' ? referenceText : null
		});
		return json(
			{ assessmentId: view.id, status: 'pending' as const },
			{ status: 202, headers: { 'Cache-Control': 'no-store' } }
		);
	} catch (caught) {
		if (caught instanceof SpeechApiError) {
			return json({ error: caught.code }, { status: caught.status });
		}
		return json({ error: 'unknown' }, { status: 500 });
	}
};
