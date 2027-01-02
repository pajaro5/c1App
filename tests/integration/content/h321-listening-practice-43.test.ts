/**
 * Nota 43 · acciones reales `?/check` y `?/finish` de
 * `/app/listening/[taskId]` con RequestEvent sintético (sesión fake; sin BD:
 * estas acciones solo usan auth y el servicio puro de listening-practice).
 * No copia guion/preguntas/respuestas: lee el contenido real en runtime.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import { loadListeningPracticeContent } from '../../../src/lib/server/listening-practice';

interface FakeActor {
	id: string;
	email: string;
	role: 'learner' | 'admin';
}

interface ActionFailureLike {
	status: number;
	data: Record<string, unknown>;
}

type ActionFn = (event: RequestEvent) => Promise<unknown>;
let checkAction: ActionFn;
let finishAction: ActionFn;

beforeAll(async () => {
	// Las acciones no consultan BD; el import de la ruta sí evalúa el cliente DB.
	process.env.DATABASE_URL ??= 'postgres://c1:c1@127.0.0.1:5433/c1_nota_tests';
	const route = await import('../../../src/routes/app/listening/[taskId]/+page.server');
	const actions = route.actions as unknown as Record<string, ActionFn>;
	checkAction = actions.check;
	finishAction = actions.finish;
}, 60_000);

const content = loadListeningPracticeContent();
if (!content) throw new Error('listening-practice real no disponible/validado');
const gapExtract = content.extracts.find((extract) => extract.part === 2);
const choiceExtract = content.extracts.find((extract) => extract.part === 1);
if (!gapExtract || !choiceExtract) throw new Error('faltan extractos Part 2/Part 1');
const gapItems = gapExtract.items.filter((item) => item.kind === 'gap');
const choiceItems = choiceExtract.items.filter((item) => item.kind === 'choice');
const gapTask = gapExtract.guided_task;
const choiceTask = choiceExtract.guided_task;

function makeEvent(input: {
	actor?: FakeActor | null;
	taskId: string;
	form?: Record<string, string>;
}): RequestEvent {
	const url = new URL(`/app/listening/${input.taskId}`, 'http://localhost:5173');
	const body = new FormData();
	for (const [key, value] of Object.entries(input.form ?? {})) body.set(key, value);
	const actor = input.actor ?? null;
	const session = actor
		? {
				user: {
					id: actor.id,
					email: actor.email,
					name: actor.email,
					displayName: actor.email,
					role: actor.role,
					capabilities: []
				},
				expires: new Date(Date.now() + 86_400_000).toISOString()
			}
		: null;
	return {
		url,
		request: new Request(url, { method: 'POST', body }),
		locals: { auth: async () => session },
		params: { taskId: input.taskId },
		cookies: {
			get: () => undefined,
			set: () => undefined,
			delete: () => undefined,
			getAll: () => []
		},
		route: { id: '/app/listening/[taskId]' }
	} as unknown as RequestEvent;
}

const learner: FakeActor = {
	id: '11111111-1111-4111-8111-111111111111',
	email: 'lp43-route@example.test',
	role: 'learner'
};
const admin: FakeActor = { ...learner, id: '22222222-2222-4222-8222-222222222222', role: 'admin' };

async function runAction(
	action: ActionFn,
	event: RequestEvent
): Promise<{
	result: unknown;
	failure: ActionFailureLike | null;
	redirect: { status: number; location: string } | null;
	httpError: { status: number } | null;
}> {
	try {
		const result = await action(event);
		const maybeFailure = result as Partial<ActionFailureLike>;
		const failure =
			maybeFailure && typeof maybeFailure.status === 'number' && maybeFailure.data
				? (maybeFailure as ActionFailureLike)
				: null;
		return { result, failure, redirect: null, httpError: null };
	} catch (caught) {
		if (isRedirect(caught)) {
			return {
				result: null,
				failure: null,
				redirect: { status: caught.status, location: caught.location },
				httpError: null
			};
		}
		if (isHttpError(caught)) {
			return { result: null, failure: null, redirect: null, httpError: { status: caught.status } };
		}
		throw caught;
	}
}

function gapCanonical(item: { accepted: string[] }): string {
	return item.accepted[0]?.trim() ?? '';
}

function allGapAnswers(overrides: { wrong?: boolean; omitOne?: boolean; emptyOne?: boolean } = {}) {
	const answers: Record<string, string> = {};
	gapItems.forEach((item, index) => {
		if (item.kind !== 'gap') return;
		if (overrides.omitOne && index === gapItems.length - 1) return;
		answers[item.id] = overrides.wrong
			? 'wrong-answer-43'
			: overrides.emptyOne && index === 0
				? '   '
				: gapCanonical(item);
	});
	return answers;
}

describe('Nota 43 · ruta real: auth y ?/check de huecos', () => {
	it('sin sesión → redirect /sign-in; admin → 403', async () => {
		const noAuth = await runAction(checkAction, makeEvent({ actor: null, taskId: gapTask, form: {} }));
		expect(noAuth.redirect).toEqual({ status: 303, location: '/sign-in' });
		const forbidden = await runAction(
			checkAction,
			makeEvent({ actor: admin, taskId: gapTask, form: {} })
		);
		expect(forbidden.httpError).toEqual({ status: 403 });
	});

	it('check gap: acierto devuelve kind/correct/correctAnswer/explanation (sin accepted/script); fallo devuelve canónica', async () => {
		const first = gapItems[0];
		if (!first || first.kind !== 'gap') throw new Error('gap item');
		const canonical = gapCanonical(first);
		const correct = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { itemId: first.id, answer: canonical.toUpperCase() }
			})
		);
		expect(correct.failure).toBeNull();
		const ok = correct.result as Record<string, unknown>;
		expect(ok).toMatchObject({
			ok: true,
			itemId: first.id,
			questionId: first.id,
			kind: 'gap',
			correct: true,
			correctAnswer: canonical
		});
		expect(typeof ok.explanation).toBe('string');
		expect(Object.hasOwn(ok, 'accepted')).toBe(false);
		expect(Object.hasOwn(ok, 'script')).toBe(false);
		expect(Object.hasOwn(ok, 'correctIndex')).toBe(false);
		expect(Object.hasOwn(ok, 'transcript')).toBe(false);

		const wrong = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { itemId: first.id, answer: 'zzz-not-an-answer' }
			})
		);
		const wrongResult = wrong.result as Record<string, unknown>;
		expect(wrongResult).toMatchObject({
			ok: true,
			kind: 'gap',
			correct: false,
			correctAnswer: canonical
		});
		expect(Object.hasOwn(wrongResult, 'accepted')).toBe(false);
	});

	it('check gap: vacío → invalid_answer; item desconocido → invalid_question; alias questionId', async () => {
		const first = gapItems[0];
		if (!first || first.kind !== 'gap') throw new Error('gap item');
		const empty = await runAction(
			checkAction,
			makeEvent({ actor: learner, taskId: gapTask, form: { itemId: first.id, answer: '   ' } })
		);
		expect(empty.failure).toMatchObject({ status: 400, data: { error: 'invalid_answer' } });

		const unknown = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { itemId: 'NO-EXISTE', answer: gapCanonical(first) }
			})
		);
		expect(unknown.failure).toMatchObject({ status: 400, data: { error: 'invalid_question' } });

		const alias = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { questionId: first.id, answer: gapCanonical(first) }
			})
		);
		expect(alias.result).toMatchObject({ ok: true, questionId: first.id, kind: 'gap', correct: true });
	});
});

describe('Nota 43 · ruta real: ?/check choice y ?/finish', () => {
	it('check choice (listen-02): option → correctIndex/correctLetter; opción inválida → invalid_option', async () => {
		const first = choiceItems[0];
		if (!first || first.kind !== 'choice') throw new Error('choice item');
		const okRes = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: choiceTask,
				form: { itemId: first.id, option: String(first.answer) }
			})
		);
		expect(okRes.result).toMatchObject({
			ok: true,
			kind: 'choice',
			correct: true,
			correctIndex: first.answer,
			correctLetter: String.fromCharCode(65 + first.answer)
		});
		const badRes = await runAction(
			checkAction,
			makeEvent({
				actor: learner,
				taskId: choiceTask,
				form: { itemId: first.id, option: '9' }
			})
		);
		expect(badRes.failure).toMatchObject({ status: 400, data: { error: 'invalid_option' } });
	});

	it('finish gap: 8 respuestas → transcript; 7 o una vacía → invalid_answers sin transcript; 8 incorrectas no vacías → transcript', async () => {
		const complete = await runAction(
			finishAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { answers: JSON.stringify(allGapAnswers()) }
			})
		);
		expect(complete.failure).toBeNull();
		const completeResult = complete.result as {
			ok: boolean;
			transcript: Array<{ speaker: string; text: string }>;
		};
		expect(completeResult.ok).toBe(true);
		expect(completeResult.transcript).toHaveLength(gapExtract.script.length);

		const seven = await runAction(
			finishAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { answers: JSON.stringify(allGapAnswers({ omitOne: true })) }
			})
		);
		expect(seven.failure).toMatchObject({ status: 400, data: { error: 'invalid_answers' } });
		const sevenResult = seven.result as Record<string, unknown>;
		expect(Object.hasOwn(sevenResult, 'transcript')).toBe(false);

		const emptyOne = await runAction(
			finishAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { answers: JSON.stringify(allGapAnswers({ emptyOne: true })) }
			})
		);
		expect(emptyOne.failure).toMatchObject({ status: 400, data: { error: 'invalid_answers' } });
		expect(Object.hasOwn(emptyOne.result as Record<string, unknown>, 'transcript')).toBe(false);

		// Contrato §3: finish solo exige responder; 8 respuestas no vacías (aunque
		// sean incorrectas) devuelven la transcripción. Se documenta en el test.
		const allWrong = await runAction(
			finishAction,
			makeEvent({
				actor: learner,
				taskId: gapTask,
				form: { answers: JSON.stringify(allGapAnswers({ wrong: true })) }
			})
		);
		const wrongResult = allWrong.result as {
			ok: boolean;
			transcript: unknown[];
		};
		expect(wrongResult.ok).toBe(true);
		expect(wrongResult.transcript).toHaveLength(gapExtract.script.length);

		const badJson = await runAction(
			finishAction,
			makeEvent({ actor: learner, taskId: gapTask, form: { answers: '{not-json' } })
		);
		expect(badJson.failure).toMatchObject({ status: 400, data: { error: 'invalid_answers' } });
	});

	it('finish Part 1 con 2 respuestas → transcript; sin sesión → redirect', async () => {
		const answers = Object.fromEntries(
			choiceItems.map((item) => [item.id, item.kind === 'choice' ? item.answer : 0])
		);
		const res = await runAction(
			finishAction,
			makeEvent({
				actor: learner,
				taskId: choiceTask,
				form: { answers: JSON.stringify(answers) }
			})
		);
		expect(res.failure).toBeNull();
		const result = res.result as { ok: boolean; transcript: unknown[] };
		expect(result.ok).toBe(true);
		expect(result.transcript).toHaveLength(choiceExtract.script.length);

		const noAuth = await runAction(
			finishAction,
			makeEvent({ actor: null, taskId: choiceTask, form: { answers: JSON.stringify(answers) } })
		);
		expect(noAuth.redirect).toEqual({ status: 303, location: '/sign-in' });
	});
});
