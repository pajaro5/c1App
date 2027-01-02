/** H-810 · API de ejercicios generados: POST {kind,part} (bajo demanda) / GET metadatos. */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { GeneratedExerciseError, generatedPracticeOverview, getGenerationAvailability, isGeneratedKind, isGeneratedPart, requestGeneratedExercise } from '$lib/server/generated-exercises';

async function learner(event: Parameters<RequestHandler>[0]): Promise<{ error: Response } | { learnerId: string }> {
	const actor = await getActor(event);
	if (!actor) return { error: json({ error: 'unauthorized' }, { status: 401 }) };
	if (actor.role !== 'learner') return { error: json({ error: 'forbidden' }, { status: 403 }) };
	return { learnerId: actor.userId };
}

export const GET: RequestHandler = async (event) => {
	const auth = await learner(event);
	if ('error' in auth) return auth.error;
	const kind = event.url.searchParams.get('kind');
	const part = Number(event.url.searchParams.get('part'));
	if (kind && isGeneratedKind(kind) && part) {
		return json({ ok: true, availability: await getGenerationAvailability(auth.learnerId, kind, part) }, { headers: { 'cache-control': 'no-store' } });
	}
	return json({ ok: true, items: await generatedPracticeOverview(auth.learnerId) }, { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async (event) => {
	const auth = await learner(event);
	if ('error' in auth) return auth.error;
	let body: unknown;
	try {
		body = await event.request.json();
	} catch {
		return json({ error: 'invalid_payload' }, { status: 400 });
	}
	const data = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
	const kind = data.kind;
	const part = Number(data.part);
	if (!isGeneratedKind(kind) || !isGeneratedPart(kind, part)) return json({ error: 'invalid_payload' }, { status: 400 });
	try {
		const result = await requestGeneratedExercise(auth.learnerId, kind, part);
		if (result.exercise.status !== 'validated') {
			return json({ ok: false, error: result.exercise.failureCode ?? 'generation_failed', exercise: result.exercise }, { status: 422, headers: { 'cache-control': 'no-store' } });
		}
		return json({ ok: true, cached: result.cached, exercise: result.exercise }, { headers: { 'cache-control': 'no-store' } });
	} catch (caught) {
		if (caught instanceof GeneratedExerciseError) return json({ error: caught.code }, { status: caught.status });
		throw caught;
	}
};

