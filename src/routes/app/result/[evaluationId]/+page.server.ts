/**
 * H-411 · `/app/result/[evaluationId]` (Result/feedback Writing; CU-16).
 * - Load: solo dueño (ajeno 404); nunca LLM; hasta `?/self-assessment` oculta
 *   bandas/evidencia/strength/improvements/why/Low confidence/versiones.
 * - `?/self-assessment`: 4 criterios 0–5, inmutable, solo completed|partial.
 * - `?/retry-evaluation`: pending o not_authorized con consentimiento → queued;
 *   restaurar consentimiento y reintentar; idempotente en no reintentables.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import {
	EvaluationActionError,
	getEvaluationView,
	retryEvaluation,
	submitSelfAssessment
} from '$lib/server/evaluations';
import type { Actor } from '$lib/server/auth/identity';

const CRITERIA = ['content', 'communicative_achievement', 'organisation', 'language'] as const;

async function requireLearner(event: Pick<Parameters<PageServerLoad>[0], 'locals'>): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function formString(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

function intField(form: FormData, name: string): number | null {
	const raw = formString(form, name).trim();
	if (!/^\d+$/.test(raw)) return null;
	const value = Number(raw);
	return Number.isInteger(value) && value >= 0 && value <= 5 ? value : null;
}

function evaluationIdFrom(event: RequestEvent, form: FormData): string {
	const fromForm = formString(form, 'evaluationId').trim();
	return fromForm.length > 0 ? fromForm : event.params.evaluationId ?? '';
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearner(event);
	const view = await getEvaluationView(actor, event.params.evaluationId);
	if (!view) throw error(404, 'Not Found');
	return view;
};

async function selfAssessmentAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const evaluationId = evaluationIdFrom(event, form);
	const values: Record<string, number | null> = {};
	for (const criterion of CRITERIA) values[criterion] = intField(form, criterion);
	const incomplete = CRITERIA.some((criterion) => values[criterion] === null);
	try {
		if (incomplete) throw new EvaluationActionError('invalid_self_assessment');
		await submitSelfAssessment(actor, {
			evaluationId,
			selfAssessment: values
		});
		throw redirect(303, `/app/result/${evaluationId}`);
	} catch (caught) {
		if (caught instanceof EvaluationActionError) {
			return fail(400, { error: caught.code });
		}
		throw caught;
	}
}

async function retryAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const evaluationId = evaluationIdFrom(event, form);
	try {
		await retryEvaluation(actor, evaluationId);
		throw redirect(303, `/app/result/${evaluationId}`);
	} catch (caught) {
		if (caught instanceof EvaluationActionError) {
			return fail(400, { error: caught.code });
		}
		throw caught;
	}
}

export const actions: Actions = {
	'self-assessment': selfAssessmentAction,
	'retry-evaluation': retryAction
};
