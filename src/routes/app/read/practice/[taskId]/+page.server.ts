/**
 * H-808/CU-63 · `/app/read/practice/[taskId]` — solo `read-03` presente en el
 * Today real del aprendiz y skill reading (si no → 404). `read-01`/`read-02`
 * siguen externas. Acciones `?/generate`, `?/answer`, `?/done` (Done H-108
 * siempre disponible, aunque no haya consentimiento/generación).
 */
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { AuthorizationError, type Actor } from '$lib/server/auth/identity';
import { auditDenial } from '$lib/server/auth/guards';
import { getPlanning, PlanningRuleError, type TodayTaskView, type TodayView } from '$lib/server/planning';
import {
	ReadingP8Error,
	answerReadingP8,
	generateReadingP8,
	getReadingP8Page,
	isReadingP8Task
} from '$lib/server/reading-p8';

async function requireLearner(event: { locals: App.Locals }): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

async function requireTodayReadingTask(
	actor: Actor,
	taskId: string
): Promise<TodayTaskView> {
	if (!isReadingP8Task(taskId)) throw error(404, 'Not found');
	let view: TodayView;
	try {
		const loaded = await getPlanning().getTodayView(actor);
		if (!loaded) throw error(404, 'Not found');
		view = loaded;
	} catch (caught) {
		if (caught instanceof AuthorizationError) {
			await auditDenial(actor, 'learner.data.read', caught.decision);
			throw error(caught.decision.status === 404 ? 404 : 403, 'Not found');
		}
		if (caught instanceof PlanningRuleError) throw error(404, 'Not found');
		throw caught;
	}
	if (!view) throw error(404, 'Not found');
	const task = view.tasks.find(
		(candidate) => candidate.skill === 'reading' && candidate.guidedTaskId === taskId
	);
	if (!task) throw error(404, 'Not found');
	return task;
}

function formText(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function failFrom(caught: unknown) {
	if (caught instanceof ReadingP8Error) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const task = await requireTodayReadingTask(actor, event.params.taskId);
	const page = await getReadingP8Page(actor.userId, event.params.taskId);
	if (!page) throw error(404, 'Not found');
	return {
		...page,
		task: {
			id: task.id,
			guidedTaskId: task.guidedTaskId,
			title: task.title,
			reflectionPrompt: task.reflectionPrompt,
			done: task.done,
			reflection: task.reflection
		}
	};
};

export const actions: Actions = {
	generate: async (event) => {
		const actor = await requireLearner(event);
		await requireTodayReadingTask(actor, event.params.taskId);
		const form = await event.request.formData();
		try {
			await generateReadingP8(actor.userId, {
				title: formText(form, 'title'),
				sourceUrl: formText(form, 'sourceUrl'),
				sections: {
					A: formText(form, 'sectionA'),
					B: formText(form, 'sectionB'),
					C: formText(form, 'sectionC'),
					D: formText(form, 'sectionD')
				}
			});
			return { ok: true as const };
		} catch (caught) {
			return failFrom(caught);
		}
	},

	answer: async (event) => {
		const actor = await requireLearner(event);
		await requireTodayReadingTask(actor, event.params.taskId);
		const form = await event.request.formData();
		const questionIndex = Number.parseInt(formText(form, 'questionIndex'), 10);
		try {
			const feedback = await answerReadingP8(actor.userId, event.params.taskId, {
				questionIndex,
				chosenSection: formText(form, 'chosenSection'),
				attemptId: formText(form, 'attemptId')
			});
			return { ok: true as const, feedback };
		} catch (caught) {
			return failFrom(caught);
		}
	},

	done: async (event) => {
		const actor = await requireLearner(event);
		const task = await requireTodayReadingTask(actor, event.params.taskId);
		const form = await event.request.formData();
		const reflection = formText(form, 'reflection');
		try {
			await getPlanning().completeGuidedTask(actor, { taskId: task.id, reflection });
		} catch (caught) {
			if (caught instanceof PlanningRuleError) {
				return fail(400, { error: caught.code === 'reflection_too_long' ? 'reflection_too_long' : caught.code });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, { error: 'forbidden' });
			}
			throw caught;
		}
		throw redirect(303, '/app/today?saved=1');
	}
};
