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
import {
	ChallengeActionError,
	escalateChallenge,
	getEvaluationChallengesView,
	openChallenge,
	retryChallenge
} from '$lib/server/challenges';
import {
	RewriteError,
	getRewriteView,
	retryRewrite,
	submitRewrite
} from '$lib/server/writing-rewrites';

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
	// H-613: la ruta resuelve la punta de versiones; se conserva el H-411 base.
	const challenges = await getEvaluationChallengesView(actor, event.params.evaluationId);
	const evaluationId = challenges.tipId || event.params.evaluationId;
	const view = await getEvaluationView(actor, evaluationId);
	if (!view) throw error(404, 'Not Found');
	// H-316: Rewrite v1→v2 (práctica y ensayo inicial; la semanal usa H-504).
	const rewrite = await getRewriteView(actor, view.evaluationId);
	if (!challenges.view) return { ...view, rewrite };
	return {
		...view,
		rewrite,
		challenges: challenges.view.byCriterion,
		challengeOpen: challenges.view.challengeOpen,
		evaluation: {
			...view.evaluation,
			version: challenges.view.version,
			isLatest: challenges.view.isLatest,
			challengeOpen: challenges.view.challengeOpen,
			// H-613: bandas de la punta solo cuando el feedback ya se muestra (tras
			// autoevaluación) y hubo challenge; H-411 base sin challenge no cambia.
			...(view.evaluation.feedback && challenges.view.hasChallenges
				? { bands: challenges.view.bands }
				: {})
		}
	};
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

function challengeFail(caught: unknown) {
	if (caught instanceof ChallengeActionError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

async function challengeAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const evaluationId = evaluationIdFrom(event, form);
	const criterion = formString(form, 'criterion').trim();
	const quote = formString(form, 'quote');
	const requestedRaw = formString(form, 'requestedBand').trim();
	const requestedBand = /^\d+$/.test(requestedRaw) ? Number(requestedRaw) : NaN;
	const reason = formString(form, 'reason');
	try {
		await openChallenge(actor, { evaluationId, criterion, quote, requestedBand, reason });
		throw redirect(303, `/app/result/${event.params.evaluationId}`);
	} catch (caught) {
		return challengeFail(caught);
	}
}

async function escalateAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const challengeId = formString(form, 'challengeId').trim();
	try {
		await escalateChallenge(actor, challengeId);
		throw redirect(303, `/app/result/${event.params.evaluationId}`);
	} catch (caught) {
		return challengeFail(caught);
	}
}

async function retryChallengeAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const challengeId = formString(form, 'challengeId').trim();
	try {
		await retryChallenge(actor, challengeId);
		throw redirect(303, `/app/result/${event.params.evaluationId}`);
	} catch (caught) {
		return challengeFail(caught);
	}
}

function rewriteFail(caught: unknown) {
	if (caught instanceof RewriteError) {
		return fail(caught.status, { error: caught.code });
	}
	throw caught;
}

async function rewriteSubmitAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const baseEvaluationId = evaluationIdFrom(event, form);
	const attemptId = formString(form, 'attemptId').trim();
	const text = formString(form, 'text');
	try {
		await submitRewrite(actor, { baseEvaluationId, attemptId, text });
		throw redirect(303, `/app/result/${baseEvaluationId}`);
	} catch (caught) {
		return rewriteFail(caught);
	}
}

async function rewriteRetryAction(event: RequestEvent) {
	const actor = await requireLearner(event);
	const form = await event.request.formData();
	const baseEvaluationId = formString(form, 'baseEvaluationId').trim();
	const v2EvaluationId = formString(form, 'v2EvaluationId').trim();
	try {
		await retryRewrite(actor, {
			baseEvaluationId,
			...(v2EvaluationId ? { v2EvaluationId } : {})
		});
		throw redirect(303, `/app/result/${baseEvaluationId}`);
	} catch (caught) {
		return rewriteFail(caught);
	}
}

export const actions: Actions = {
	'self-assessment': selfAssessmentAction,
	'retry-evaluation': retryAction,
	challenge: challengeAction,
	escalate: escalateAction,
	'retry-challenge': retryChallengeAction,
	'rewrite-submit': rewriteSubmitAction,
	'rewrite-retry': rewriteRetryAction
};
