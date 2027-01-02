/** Helpers HTTP de las APIs de significado/captura del lector (puntos 51/55). */
import { json, type RequestEvent } from '@sveltejs/kit';
import { getActor } from '$lib/server/auth/actor';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export function fail(status: number, code: string): Response {
	return json({ error: code }, { status, headers: NO_STORE });
}

export function okJson(body: unknown, status = 200): Response {
	return json(body, { status, headers: NO_STORE });
}

export async function requireLearner(
	event: RequestEvent
): Promise<
	| { ok: true; actor: { userId: string; role: string } }
	| { ok: false; response: Response }
> {
	const actor = await getActor(event);
	if (!actor) return { ok: false, response: fail(401, 'unauthorized') };
	if (actor.role !== 'learner') return { ok: false, response: fail(403, 'forbidden_role') };
	return { ok: true, actor: { userId: actor.userId, role: actor.role } };
}

export async function readJson(event: RequestEvent): Promise<Record<string, unknown> | null> {
	try {
		const body: unknown = await event.request.json();
		if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
		return body as Record<string, unknown>;
	} catch {
		return null;
	}
}

export function str(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

export function optionalStr(value: unknown): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	return typeof value === 'string' ? value : undefined;
}

export function parseDate(value: unknown): Date | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value !== 'string' || value.trim().length === 0) return undefined;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? undefined : date;
}

export function mapMutationError(code: string): Response {
	if (code === 'capture_not_found' || code === 'chapter_not_found' || code === 'article_not_found') {
		return fail(404, 'not_found');
	}
	if (code === 'capture_conflict') return fail(409, 'capture_conflict');
	if (code === 'invalid_meaning') return fail(400, 'invalid_meaning');
	if (code === 'invalid_choice') return fail(400, 'invalid_choice');
	if (code === 'invalid_payload') return fail(400, 'invalid_payload');
	return fail(500, 'internal_error');
}
