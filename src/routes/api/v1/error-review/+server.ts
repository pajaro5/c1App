/**
 * H-809/CU-64 · API de errores → repaso (48). Cookie learner; sin CSRF extra;
 * no-store; errores sin texto. `POST` con `action`:
 * confirm | discard | edit | report | first | answer.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getEvaluationView } from '$lib/server/evaluations';
import {
	answerErrorReview,
	extractWritingErrors,
	confirmErrorReview,
	discardErrorReview,
	editErrorReview,
	getErrorsSummary,
	listErrorReviews,
	reportErrorReview
} from '$lib/server/error-review';

function learner(actor: Awaited<ReturnType<typeof getActor>>) {
	if (!actor) return null;
	return actor.role === 'learner' ? actor : null;
}

export const GET: RequestHandler = async (event) => {
	const actor = learner(await getActor(event));
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	const sourceRef = event.url.searchParams.get('sourceRef') ?? undefined;
	const source = event.url.searchParams.get('source') ?? undefined;
	const statuses = (event.url.searchParams.get('status') ?? '')
		.split(',')
		.map((value) => value.trim())
		.filter(Boolean);
	const items = await listErrorReviews(actor.userId, {
		...(source ? { source } : {}),
		...(sourceRef ? { sourceRef } : {}),
		...(statuses.length ? { statuses } : {})
	});
	const summary = await getErrorsSummary(actor.userId);
	return json({ items, summary }, { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async (event) => {
	const actor = learner(await getActor(event));
	if (!actor) return json({ error: 'unauthorized' }, { status: 401 });
	let body: Record<string, unknown>;
	try {
		body = (await event.request.json()) as Record<string, unknown>;
	} catch {
		return json({ error: 'invalid_payload' }, { status: 400 });
	}
	const id = typeof body.id === 'string' ? body.id : '';
	if (!id) return json({ error: 'invalid_payload' }, { status: 400 });
	const edits = {
		...(body.type !== undefined ? { type: body.type } : {}),
		...(body.correction !== undefined ? { correction: body.correction } : {}),
		...(body.pattern !== undefined ? { pattern: body.pattern } : {})
	};
	switch (body.action) {
		case 'confirm': {
			const result = await confirmErrorReview(actor.userId, id, edits);
			if (!result.ok) {
				return json(
					{ error: result.error },
					{ status: result.error === 'not_found' ? 404 : result.error === 'not_reusable' ? 409 : 400 }
				);
			}
			return json(result, { headers: { 'cache-control': 'no-store' } });
		}
		case 'discard': {
			const ok = await discardErrorReview(actor.userId, id);
			return json({ ok }, { status: ok ? 200 : 404, headers: { 'cache-control': 'no-store' } });
		}
		case 'edit': {
			const item = await editErrorReview(actor.userId, id, edits);
			return json({ item }, { status: item ? 200 : 400, headers: { 'cache-control': 'no-store' } });
		}
		case 'report': {
			const reason = typeof body.reason === 'string' ? body.reason : null;
			const item = await reportErrorReview(actor.userId, id, reason);
			return json({ item }, { status: item ? 200 : 404, headers: { 'cache-control': 'no-store' } });
		}
		case 'writing_extract': {
			const evaluationId = typeof body.evaluationId === 'string' ? body.evaluationId : '';
			if (!evaluationId) return json({ error: 'invalid_payload' }, { status: 400 });
			const view = await getEvaluationView(actor, evaluationId);
			if (!view) return json({ error: 'not_found' }, { status: 404 });
			if (!['practice', 'weekly'].includes(view.origin))
				return json({ status: 'not_eligible', error: 'not_eligible' }, { status: 200, headers: { 'cache-control': 'no-store' } });
			const feedbackView = (view as unknown as { feedback?: { improvements?: Array<{ frame?: string | null; quotes?: Array<{ text?: string }> }> } }).feedback;
			if (view.evaluation.status !== 'completed' || view.evaluation.lowConfidence === true || !feedbackView)
				return json({ status: 'not_eligible', error: 'not_eligible' }, { status: 200, headers: { 'cache-control': 'no-store' } });
			const improvements = (feedbackView.improvements ?? []).map((improvement) => ({
				quote: improvement.quotes?.[0]?.text ?? '',
				suggestion: improvement.frame?.trim() || 'clearer wording'
			}));
			const result = await extractWritingErrors(actor.userId, {
				evaluationId,
				text: view.text,
				origin: view.origin,
				status: view.evaluation.status,
				lowConfidence: view.evaluation.lowConfidence,
				improvements
			});
			if (result.status === 'ok') return json(result, { headers: { 'cache-control': 'no-store' } });
			if (result.status === 'not_authorized') return json({ status: 'not_authorized', error: 'not_authorized' }, { status: 200, headers: { 'cache-control': 'no-store' } });
			return json({ status: result.status, error: result.status }, { status: 200, headers: { 'cache-control': 'no-store' } });
		}
		case 'first':
		case 'answer': {
			const result = await answerErrorReview(actor.userId, id, {
				mode: body.action === 'first' ? 'first' : typeof body.mode === 'string' ? body.mode : undefined,
				...(typeof body.choice === 'string' ? { choice: body.choice } : {}),
				...(typeof body.answer === 'string' ? { answer: body.answer } : {})
			});
			return json(result, { status: result.ok ? 200 : 404, headers: { 'cache-control': 'no-store' } });
		}
		default:
			return json({ error: 'invalid_action' }, { status: 400 });
	}
};
