/** H-810 · pantalla Practice de ejercicios generados (bajo demanda, AI label, Report). */
import { error, fail, redirect } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { AuthorizationError, type Actor } from '$lib/server/auth/identity';
import { getPlanning, PlanningRuleError } from '$lib/server/planning';
import {
	GeneratedExerciseError,
	getGeneratedExercise,
	getGenerationAvailability,
	hasAnsweredGenerated,
	listGeneratedExercises,
	reportGeneratedExercise,
	requestGeneratedExercise,
	submitGeneratedExercise,
	isGeneratedKind,
	isGeneratedPart,
	type GeneratedExerciseView,
	type GeneratedKind
} from '$lib/server/generated-exercises';

async function requireLearner(event: { locals: App.Locals }): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}
function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}
function parseQuery(url: URL): { kind: GeneratedKind | null; part: number | null } {
	const rawKind = url.searchParams.get('kind');
	const part = Number(url.searchParams.get('part'));
	return { kind: rawKind && isGeneratedKind(rawKind) ? rawKind : null, part: Number.isInteger(part) ? part : null };
}
function stripForServing(view: GeneratedExerciseView, answered: boolean): GeneratedExerciseView & { answered: boolean } {
	if (!view.payload) return { ...view, answered };
	const p: Record<string, unknown> = structuredClone(view.payload);
	const items = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>).map((item) => {
		const copy = { ...item };
		delete copy.answerIndex;
		delete copy.accepted;
		delete copy.explanation;
		return copy;
	}) : p.items;
	if (Array.isArray(items)) p.items = items;
	if (Array.isArray(p.questions)) {
		p.questions = (p.questions as Array<Record<string, unknown>>).map((q) => {
			const copy = { ...q };
			delete copy.answerIndex;
			delete copy.explanation;
			return copy;
		});
	}
	if (!answered) {
		delete p.script;
		delete p.explanation;
	}
	return { ...view, payload: p, answered };
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	try {
		const view = await getPlanning().getTodayView(actor);
		if (!view) throw redirect(303, '/app');
	} catch (caught) {
		if (caught instanceof AuthorizationError || caught instanceof PlanningRuleError) throw redirect(303, '/app');
		throw caught;
	}
	const id = event.url.searchParams.get('id');
	if (id) {
		const exercise = await getGeneratedExercise(actor.userId, id, { includePayload: true });
		if (!exercise) throw error(404, 'Not Found');
		const answered = await hasAnsweredGenerated(actor.userId, id);
		return { mode: 'exercise' as const, exercise: stripForServing(exercise, answered), kind: exercise.kind, part: exercise.part };
	}
	const { kind, part } = parseQuery(event.url);
	const valid = kind && part !== null && isGeneratedPart(kind, part) ? { kind, part } : null;
	const [availability, generated] = valid
		? [await getGenerationAvailability(actor.userId, valid.kind, valid.part), await listGeneratedExercises(actor.userId, { kind: valid.kind, part: valid.part })]
		: [null, await listGeneratedExercises(actor.userId)];
	return { mode: 'hub' as const, kind: valid?.kind ?? null, part: valid?.part ?? null, availability, generated };
};

export const actions: Actions = {
	generate: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const kind = formText(form, 'kind');
		const part = Number(formText(form, 'part'));
		if (!isGeneratedKind(kind) || !isGeneratedPart(kind, part)) return fail(400, { error: 'invalid_payload' });
		try {
			const result = await requestGeneratedExercise(actor.userId, kind, part);
			if (result.exercise.status !== 'validated') return fail(422, { error: result.exercise.failureCode ?? 'generation_failed' });
			throw redirect(303, `/app/practice/generated?id=${result.exercise.id}`);
		} catch (caught) {
			if (caught instanceof GeneratedExerciseError) return fail(caught.status, { error: caught.code });
			throw caught;
		}
	},
	answer: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const id = formText(form, 'id');
		const answers: string[] = [];
		for (let i = 0; i < 12; i += 1) {
			if (!form.has(`answer_${i}`)) continue;
			answers[i] = formText(form, `answer_${i}`);
		}
		try {
			const feedback = await submitGeneratedExercise(actor.userId, id, {
				answers,
				attemptId: formText(form, 'attemptId') || randomUUID(),
				reflection: formText(form, 'reflection')
			});
			return { ok: true as const, feedback };
		} catch (caught) {
			if (caught instanceof GeneratedExerciseError) return fail(caught.status, { error: caught.code });
			throw caught;
		}
	},
	report: async (event) => {
		const actor = await requireLearner(event);
		const form = await event.request.formData();
		const id = formText(form, 'id');
		const ok = await reportGeneratedExercise(actor.userId, id, formText(form, 'reason'));
		if (!ok) return fail(404, { error: 'not_found' });
		throw redirect(303, '/app/practice/generated?reported=1');
	}
};
