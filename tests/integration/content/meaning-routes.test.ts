/**
 * Puntos 51/55 · rutas HTTP reales (handlers + actor de sesión):
 * 401 sin sesión, 403 rol admin, 404 capítulo/captura ajena, `Cache-Control:
 * no-store` y verificación de que una captura ajena no se modifica.
 * Test dirigido (no suite completa).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import {
	acquireContentTestLock,
	closeContentTest,
	contentService,
	pool,
	resetContentTables
} from './helpers';
import { POST as meaningsPOST } from '../../../src/routes/api/v1/reading/meanings/+server';
import { POST as captureMeaningPOST } from '../../../src/routes/api/v1/reading/captures/[captureId]/meaning/+server';
import { POST as capturesPOST } from '../../../src/routes/api/v1/reading/captures/+server';

interface TestActor {
	id: string;
	email: string;
	role: 'learner' | 'admin';
}

let learnerA: TestActor;
let learnerB: TestActor;
let admin: TestActor;
let chapterA: string;
let captureA: string;
const createdUserIds: string[] = [];
const postMeanings = meaningsPOST as unknown as (event: RequestEvent) => Promise<Response>;
const postCaptureMeaning = captureMeaningPOST as unknown as (
	event: RequestEvent
) => Promise<Response>;
const postCaptures = capturesPOST as unknown as (event: RequestEvent) => Promise<Response>;

function session(actor: TestActor | null) {
	if (!actor) return null;
	return {
		user: {
			id: actor.id,
			email: actor.email,
			name: actor.email,
			displayName: actor.email,
			role: actor.role,
			capabilities: []
		},
		expires: new Date(Date.now() + 86_400_000).toISOString()
	};
}

function makeEvent(input: {
	actor: TestActor | null;
	path: string;
	body: unknown;
	captureId?: string;
}): RequestEvent {
	const url = new URL(input.path, 'http://localhost:5173');
	const request = new Request(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(input.body)
	});
	return {
		url,
		request,
		locals: { auth: async () => session(input.actor) },
		params: { captureId: input.captureId ?? '' }
	} as unknown as RequestEvent;
}

async function makeActor(label: string, role: 'learner' | 'admin'): Promise<TestActor> {
	const id = randomUUID();
	const email = `m51-route-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`Route ${label}`
	]);
	createdUserIds.push(id);
	return { id, email, role };
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `w${index + 1}`).join(' ');
}

beforeAll(async () => {
	await acquireContentTestLock();
	learnerA = await makeActor('a', 'learner');
	learnerB = await makeActor('b', 'learner');
	admin = await makeActor('admin', 'admin');
}, 60_000);

beforeEach(async () => {
	await resetContentTables();
	const svc = contentService();
	const book = await svc.reading.createBook(learnerA.id, { title: 'Route book', author: 'Author' });
	if (!book.ok) throw new Error('expected book');
	const chapter = await svc.reading.createChapter(learnerA.id, {
		bookId: book.book.id,
		number: 1,
		title: 'Route chapter',
		passage: `${filler(150)} routemarker.`
	});
	if (!chapter.ok) throw new Error('expected chapter');
	chapterA = chapter.chapter.id;
	const capture = await svc.captures.createCapture(learnerA.id, {
		chapterId: chapterA,
		selection: 'climb',
		sentence: 'They climb the hill every morning.',
		channel: 'manual'
	});
	if (!capture.ok) throw new Error('expected capture');
	captureA = capture.capture.id;
}, 30_000);

afterAll(async () => {
	try {
		await resetContentTables();
		await pool.query('delete from identity.users where id = any($1::uuid[])', [createdUserIds]);
	} finally {
		await closeContentTest();
	}
}, 60_000);

describe('Puntos 51/55 · rutas HTTP: auth, no-store y ownership', () => {
	it('401 sin sesión, 403 admin, en /meanings; siempre no-store', async () => {
		const body = { selection: 'climb', sentence: 'They climb the hill.' };
		const noAuth = await postMeanings(
			makeEvent({ actor: null, path: '/api/v1/reading/meanings', body })
		);
		expect(noAuth.status).toBe(401);
		expect(noAuth.headers.get('cache-control')).toBe('no-store');
		expect(await noAuth.json()).toEqual({ error: 'unauthorized' });

		const forbidden = await postMeanings(
			makeEvent({ actor: admin, path: '/api/v1/reading/meanings', body })
		);
		expect(forbidden.status).toBe(403);
		expect(forbidden.headers.get('cache-control')).toBe('no-store');
		expect(await forbidden.json()).toEqual({ error: 'forbidden_role' });
	});

	it('404 capítulo ajeno en /meanings (sin escribir)', async () => {
		const response = await postMeanings(
			makeEvent({
				actor: learnerB,
				path: '/api/v1/reading/meanings',
				body: { selection: 'climb', sentence: 'They climb the hill.', chapterId: chapterA }
			})
		);
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ error: 'not_found' });
	});

	it('404 captura ajena en /captures/{id}/meaning; no escribe y devuelve no-store', async () => {
		const before = await pool.query<{
			gloss: string | null;
			meaning_status: string;
			sense_id: string | null;
			learner_item_id: string | null;
		}>(
			'select gloss, meaning_status, sense_id, learner_item_id from content.captures where id = $1',
			[captureA]
		);
		const response = await postCaptureMeaning(
			makeEvent({
				actor: learnerB,
				path: `/api/v1/reading/captures/${captureA}/meaning`,
				captureId: captureA,
				body: {
					gloss: 'go upward with gradual or continuous progress',
					senseId: null,
					meaningStatus: 'unverified'
				}
			})
		);
		expect(response.status).toBe(404);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(await response.json()).toEqual({ error: 'not_found' });
		const after = await pool.query(
			'select gloss, meaning_status, sense_id, learner_item_id from content.captures where id = $1',
			[captureA]
		);
		expect(after.rows[0]).toEqual(before.rows[0]);
	});

	it('POST /captures manual sin significado (Review y Don\'t review) guarda sin ítem y sin error', async () => {
		const reviewId = randomUUID();
		const reviewRes = await postCaptures(
			makeEvent({
				actor: learnerA,
				path: '/api/v1/reading/captures',
				body: {
					captureId: reviewId,
					chapterId: chapterA,
					selection: 'climb',
					sentence: 'They climb the hill.',
					channel: 'manual',
					gloss: null,
					senseId: null,
					meaningStatus: 'unverified',
					meaningCheckedAt: null,
					reviewChoice: 'review',
					reviewReason: 'user'
				}
			})
		);
		expect(reviewRes.status).toBe(200);
		expect(reviewRes.headers.get('cache-control')).toBe('no-store');
		const reviewBody = (await reviewRes.json()) as {
			ok: boolean;
			capture: {
				id: string;
				gloss: string | null;
				senseId: string | null;
				learnerItemId: string | null;
				meaningStatus: string;
				reviewChoice: string;
				reviewReason: string;
				status: string;
				serverSeq: number;
			};
			review: { choice: string; reason: string };
			srs: { learnerItemId: string | null; created: boolean; reset: boolean };
		};
		expect(reviewBody.ok).toBe(true);
		expect(reviewBody.capture).toMatchObject({
			id: reviewId,
			gloss: null,
			senseId: null,
			learnerItemId: null,
			meaningStatus: 'unverified',
			reviewChoice: 'review',
			reviewReason: 'user',
			status: 'triaged'
		});
		expect(reviewBody.capture.serverSeq).toBeTypeOf('number');
		expect(reviewBody.srs).toMatchObject({ learnerItemId: null, created: false, reset: false });

		const skipId = randomUUID();
		const skipRes = await postCaptures(
			makeEvent({
				actor: learnerA,
				path: '/api/v1/reading/captures',
				body: {
					captureId: skipId,
					chapterId: chapterA,
					selection: 'climb',
					sentence: 'They climb the hill.',
					channel: 'manual',
					gloss: null,
					senseId: null,
					meaningStatus: 'unverified',
					reviewChoice: 'skip',
					reviewReason: 'user'
				}
			})
		);
		expect(skipRes.status).toBe(200);
		const skipBody = (await skipRes.json()) as {
			ok: boolean;
			capture: {
				id: string;
				learnerItemId: string | null;
				reviewChoice: string;
				reviewReason: string;
				status: string;
			};
			srs: { learnerItemId: string | null; created: boolean; reset: boolean };
		};
		expect(skipBody.ok).toBe(true);
		expect(skipBody.capture).toMatchObject({
			id: skipId,
			learnerItemId: null,
			reviewChoice: 'skip',
			reviewReason: 'user',
			status: 'resolved'
		});
		expect(skipBody.srs).toMatchObject({ learnerItemId: null, created: false, reset: false });
		const rows = await pool.query<{
			gloss: string | null;
			sense_id: string | null;
			learner_item_id: string | null;
			meaning_status: string;
			review_choice: string | null;
			status: string;
		}>(
			'select gloss, sense_id, learner_item_id, meaning_status, review_choice, status from content.captures where id = any($1::uuid[]) order by id',
			[[reviewId, skipId]]
		);
		expect(rows.rows).toHaveLength(2);
		for (const row of rows.rows) {
			expect(row).toMatchObject({
				gloss: null,
				sense_id: null,
				learner_item_id: null,
				meaning_status: 'unverified'
			});
		}
	});

});
