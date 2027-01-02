/**
 * Puntos 51/55 · contrato de aplicación content (BD + gateway learner fake):
 * candidatos misma POS/ambigüedad/oferta de frase, guardado online con
 * significado validado, Review/Don't review, cambio de significado con SRS y
 * report. El SRS real (retired_at, tarjetas, filtros) se prueba en
 * `tests/integration/learner/meaning-srs.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	PHAVE_JSON,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	pool,
	resetContentTables
} from './helpers';
import { createContentFor } from '../../../src/lib/server/modules/content/infrastructure/composition';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import type {
	CaptureLearnerGateway,
	CaptureLearnerGatewayInput,
	CaptureReviewGatewayInput,
	CaptureReviewGatewayResult,
	CaptureMeaningChangeGatewayInput,
	CaptureMeaningChangeGatewayResult
} from '../../../src/lib/server/ports/content';

const BASE = new Date('2027-01-02T10:00:00.000Z');
const createdEmails: string[] = [];
const createdLearners: string[] = [];

interface FakeItem {
	id: string;
	senseId: string;
	captureId: string | null;
	contexts: Set<string>;
	retired: boolean;
	resets: number;
}

function createFakeLearnerGateway() {
	const items = new Map<string, FakeItem>();
	const reviewCalls: CaptureReviewGatewayInput[] = [];
	const meaningCalls: CaptureMeaningChangeGatewayInput[] = [];
	const triageCalls: CaptureLearnerGatewayInput[] = [];
	const gateway: CaptureLearnerGateway = {
		async applyCaptureTriage(learnerId, input) {
			triageCalls.push(input);
			const target = [...items.values()].find(
				(item) => item.captureId === input.captureId || item.contexts.has(input.captureId)
			);
			return {
				learnerItemId: target?.id ?? null,
				senseId: target?.senseId ?? null,
				created: false,
				contextAdded: false,
				removedItem: false,
				removedContext: false
			};
		},
		async applyCaptureReview(learnerId, input): Promise<CaptureReviewGatewayResult> {
			reviewCalls.push({ ...input });
			if (input.reviewChoice === 'skip') {
				const matching = [...items.values()].filter(
					(item) => item.contexts.has(input.captureId) || item.captureId === input.captureId
				);
				const target = matching.find((item) => !item.retired) ?? matching[0] ?? null;
				if (!target) {
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						contextAdded: false,
						retiredItemId: null,
						shared: false,
						reset: false
					};
				}
				if (!input.itemReferencedByOtherCapture) {
					target.retired = true;
					return {
						learnerItemId: null,
						senseId: null,
						created: false,
						contextAdded: false,
						retiredItemId: target.id,
						shared: false,
						reset: false
					};
				}
				return {
					learnerItemId: target.id,
					senseId: target.senseId,
					created: false,
					contextAdded: false,
					retiredItemId: null,
					shared: true,
					reset: false
				};
			}
			const existing = [...items.values()].find(
				(item) => item.senseId === input.senseId && !item.retired
			);
			if (existing) {
				const contextAdded = !existing.contexts.has(input.captureId);
				existing.contexts.add(input.captureId);
				return {
					learnerItemId: existing.id,
					senseId: existing.senseId,
					created: false,
					contextAdded,
					retiredItemId: null,
					shared: existing.captureId !== input.captureId,
					reset: false
				};
			}
			const item: FakeItem = {
				id: randomUUID(),
				senseId: input.senseId ?? '',
				captureId: input.captureId,
				contexts: new Set([input.captureId]),
				retired: false,
				resets: 0
			};
			items.set(item.id, item);
			return {
				learnerItemId: item.id,
				senseId: item.senseId,
				created: true,
				contextAdded: true,
				retiredItemId: null,
				shared: false,
				reset: false
			};
		},
		async changeCaptureMeaning(learnerId, input): Promise<CaptureMeaningChangeGatewayResult> {
			meaningCalls.push({ ...input });
			const oldItem = input.previousLearnerItemId
				? items.get(input.previousLearnerItemId) ?? null
				: null;
			let target =
				[...items.values()].find((item) => item.senseId === input.senseId && !item.retired) ??
				null;
			let created = false;
			let reset = false;
			let shared = false;
			if (!target) {
				target = {
					id: randomUUID(),
					senseId: input.senseId ?? '',
					captureId: input.captureId,
					contexts: new Set([input.captureId]),
					retired: false,
					resets: 0
				};
				items.set(target.id, target);
				created = true;
				reset = true;
			} else if (oldItem && target.id !== oldItem.id) {
				target.resets += 1;
				reset = true;
				shared = target.captureId !== input.captureId;
				target.contexts.add(input.captureId);
			}
			let retiredItemId: string | null = null;
			if (
				oldItem &&
				oldItem.id !== target.id &&
				oldItem.captureId !== null &&
				!input.itemReferencedByOtherCapture
			) {
				oldItem.retired = true;
				retiredItemId = oldItem.id;
			}
			return {
				learnerItemId: target.id,
				senseId: target.senseId,
				created,
				reset,
				retiredItemId,
				shared,
				contextMoved: oldItem !== null
			};
		}
	};
	return { gateway, items, reviewCalls, meaningCalls, triageCalls };
}

async function makeLearner(label: string): Promise<string> {
	const id = randomUUID();
	const email = `m51-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
		id,
		email,
		`Meaning ${label}`
	]);
	createdEmails.push(email);
	createdLearners.push(id);
	return id;
}

function filler(n: number): string {
	return Array.from({ length: n }, (_, index) => `w${index + 1}`).join(' ');
}

async function bookAndChapter(
	svc: ReturnType<typeof createContentFor>,
	learnerId: string
): Promise<{ bookId: string; chapterId: string }> {
	const book = await svc.reading.createBook(learnerId, { title: 'Meaning book', author: 'Author' });
	if (!book.ok) throw new Error('expected book');
	const chapter = await svc.reading.createChapter(learnerId, {
		bookId: book.book.id,
		number: 1,
		title: 'Meaning chapter',
		passage: `${filler(150)} meaningmarker.`
	});
	if (!chapter.ok) throw new Error('expected chapter');
	return { bookId: book.book.id, chapterId: chapter.chapter.id };
}

function makeService(learner: ReturnType<typeof createFakeLearnerGateway>) {
	return createContentFor(db, {
		releaseRef: { id: 'docs-v0.8.41', commitSha: '26d631bc2d67f86dc5fdf6ca0a819fbc0af63d9d' },
		clock: { now: () => BASE },
		chunkProposerMode: 'noop',
		llmConsent: { hasConsent: async () => false },
		captureLearner: learner.gateway,
		captureLevel: { isC1Plus: async () => false }
	});
}

let learnerId: string;
let chapterId: string;
let fake: ReturnType<typeof createFakeLearnerGateway>;
let captures: ReturnType<typeof createContentFor>['captures'];

beforeAll(async () => {
	await acquireContentTestLock();
}, 60_000);

beforeEach(async () => {
	await resetContentTables();
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	learnerId = await makeLearner('a');
	fake = createFakeLearnerGateway();
	const svc = makeService(fake);
	captures = svc.captures;
	const book = await bookAndChapter(svc, learnerId);
	chapterId = book.chapterId;
}, 30_000);

afterAll(async () => {
	try {
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		if (createdEmails.length > 0) {
			await pool.query('delete from identity.users where email = any($1::text[])', [createdEmails]);
		}
		await closeContentTest();
	}
}, 60_000);

async function candidatesFor(selection: string, sentence: string) {
	const result = await captures.meanings(learnerId, { selection, sentence });
	if (!result.ok) throw new Error('meanings failed');
	return result.value;
}

describe('Punto 51 · /meanings: POS, ambigüedad y frase', () => {
	it('misma POS: verbo en contexto; candidatos etiquetados', async () => {
		const value = await candidatesFor('climb', 'They climb the hill every morning.');
		expect(value.pos).toBe('verb');
		expect(value.posAmbiguous).toBe(false);
		expect(value.posWarning).toBeNull();
		expect(value.candidates.length).toBeGreaterThan(0);
		expect(value.candidates.every((candidate) => candidate.pos === 'verb')).toBe(true);
	});
	it('POS ambigua: devuelve todos los candidatos etiquetados y aviso', async () => {
		const value = await candidatesFor('climb', 'Climb fast.');
		expect(value.pos).toBeNull();
		expect(value.posAmbiguous).toBe(true);
		expect(value.posWarning).toBeTruthy();
		const classes = new Set(value.candidates.map((candidate) => candidate.pos));
		expect(classes.size).toBeGreaterThan(1);
	});
	it('ofrece la frase completa cuando la selección es parte de un chunk', async () => {
		const value = await candidatesFor('give', 'She decided to give up.');
		expect(value.phraseOffer).toEqual({ phrase: 'give up', selection: 'give' });
	});
	it('capítulo ajeno/inexistente → chapter_not_found', async () => {
		const result = await captures.meanings(learnerId, {
			selection: 'climb',
			sentence: 'They climb the hill.',
			chapterId: randomUUID()
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error.code).toBe('chapter_not_found');
	});
});

describe('Punto 55 · guardar captura con Review/Don\'t review', () => {
	it('Review crea ítem; guarda campos, significado verificado y evita duplicado por captureId', async () => {
		const value = await candidatesFor('go on', 'The meeting will go on for hours.');
		const chosen = value.candidates[0];
		if (!chosen) throw new Error('expected candidate');
		const captureId = randomUUID();
		const checkedAt = new Date('2027-01-02T09:59:00.000Z');
		const created = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			meaningStatus: 'verified',
			meaningCheckedAt: checkedAt,
			reviewChoice: 'review'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.id).toBe(captureId);
		expect(created.capture.reviewChoice).toBe('review');
		expect(created.capture.meaningStatus).toBe('verified');
		expect(created.capture.meaningCheckedAt).toBe(checkedAt.toISOString());
		expect(created.capture.learnerItemId).not.toBeNull();
		expect(created.capture.reviewLegacyMapped).toBe(false);
		expect(created.srs.learnerItemId).toBe(created.capture.learnerItemId);
		expect(created.srs.created).toBe(true);
		expect(fake.reviewCalls).toHaveLength(1);
		expect(fake.reviewCalls[0]?.reviewChoice).toBe('review');

		const dup = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			meaningStatus: 'verified',
			meaningCheckedAt: checkedAt,
			reviewChoice: 'review'
		});
		expect(dup.ok).toBe(true);
		if (dup.ok) expect(dup.duplicate).toBe(true);
		expect(fake.reviewCalls).toHaveLength(1);
	});

	it('Don\'t review no crea ítem; no llama al gateway; queda resuelta', async () => {
		const value = await candidatesFor('go on', 'The meeting will go on for hours.');
		const chosen = value.candidates[0];
		if (!chosen) throw new Error('expected candidate');
		const created = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			meaningStatus: 'unverified',
			reviewChoice: 'skip'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.reviewChoice).toBe('skip');
		expect(created.capture.learnerItemId).toBeNull();
		expect(created.srs.created).toBe(false);
		expect(fake.reviewCalls).toHaveLength(0);
	});

	it('rechaza significado que no es candidato real / POS equivocada / verified sin fecha', async () => {
		const value = await candidatesFor('climb', 'They climb the hill.');
		const chosen = value.candidates[0];
		if (!chosen) throw new Error('expected candidate');
		const bad = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: 'definición inventada',
			senseId: null,
			reviewChoice: 'review'
		});
		expect(bad.ok).toBe(false);
		if (!bad.ok) expect(bad.error.code).toBe('invalid_meaning');
		const wrongPos = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: 'noun',
			reviewChoice: 'review'
		});
		expect(wrongPos.ok).toBe(false);
		if (!wrongPos.ok) expect(wrongPos.error.code).toBe('invalid_meaning');
		const noDate = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			meaningStatus: 'verified',
			meaningCheckedAt: null,
			reviewChoice: 'review'
		});
		expect(noDate.ok).toBe(false);
		if (!noDate.ok) expect(noDate.error.code).toBe('invalid_payload');
		expect(fake.reviewCalls).toHaveLength(0);
	});
});

describe('Puntos 51/55 · cambiar significado, Review/Don\'t review y report', () => {
	it('cambia a un sentido existente compartido: reinicia, avisa, retira el anterior y conserva el compartido', async () => {
		const value = await candidatesFor('go on', 'The meeting will go on for hours.');
		const first = value.candidates[0];
		const second = value.candidates[1];
		if (!first || !second) throw new Error('expected >=2 candidates');
		const base = {
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual' as const,
			meaningStatus: 'unverified' as const
		};
		const c1 = await captures.createReaderCapture(learnerId, {
			...base,
			captureId: randomUUID(),
			gloss: first.gloss,
			senseId: first.senseId,
			pos: first.pos,
			reviewChoice: 'review'
		});
		const c2 = await captures.createReaderCapture(learnerId, {
			...base,
			captureId: randomUUID(),
			gloss: second.gloss,
			senseId: second.senseId,
			pos: second.pos,
			reviewChoice: 'review'
		});
		if (!c1.ok || !c2.ok) throw new Error('expected captures');
		const oldItemId = c1.capture.learnerItemId;
		const targetItemId = c2.capture.learnerItemId;
		expect(oldItemId).not.toBeNull();
		expect(targetItemId).not.toBeNull();
		expect(targetItemId).not.toBe(oldItemId);

		const changed = await captures.changeCaptureMeaning(learnerId, c1.capture.id, {
			gloss: second.gloss,
			senseId: second.senseId,
			pos: second.pos,
			meaningStatus: 'unverified',
			meaningCheckedAt: null
		});
		expect(changed.ok).toBe(true);
		if (!changed.ok) return;
		expect(changed.meaning).toMatchObject({ changed: true, meaningStatus: 'unverified' });
		expect(changed.srs.learnerItemId).toBe(targetItemId);
		expect(changed.srs.reset).toBe(true);
		expect(changed.srs.shared).toBe(true);
		expect(changed.srs.warning).toBe('review_restarted');
		expect(changed.srs.retiredItemId).toBe(oldItemId);
		expect(changed.capture.learnerItemId).toBe(targetItemId);
		expect(changed.capture.gloss).toBeTruthy();
		expect(changed.capture.gloss).not.toBe(first.gloss);
		expect(fake.meaningCalls).toHaveLength(1);
		expect(fake.meaningCalls[0]?.previousLearnerItemId).toBe(oldItemId);
		expect(fake.meaningCalls[0]?.itemReferencedByOtherCapture).toBe(false);
		expect(fake.items.get(oldItemId as string)?.retired).toBe(true);
		expect(fake.items.get(targetItemId as string)?.resets).toBe(1);

		// Mismo sentido: no llama, no reinicia.
		const same = await captures.changeCaptureMeaning(learnerId, c1.capture.id, {
			gloss: second.gloss,
			senseId: second.senseId,
			pos: second.pos,
			meaningStatus: 'verified',
			meaningCheckedAt: new Date('2027-01-02T09:59:30.000Z')
		});
		expect(same.ok).toBe(true);
		if (same.ok) {
			expect(same.meaning?.changed).toBe(false);
			expect(same.srs.reset).toBe(false);
			expect(same.srs.warning).toBeNull();
		}
		expect(fake.meaningCalls).toHaveLength(1);

		// Don't review: B aún referencia el ítem → se conserva y se informa shared.
		const skipped = await captures.setCaptureReviewChoice(learnerId, c1.capture.id, 'skip');
		expect(skipped.ok).toBe(true);
		if (!skipped.ok) return;
		expect(skipped.review).toEqual({ choice: 'skip', reason: 'user' });
		expect(skipped.srs.learnerItemId).toBe(targetItemId);
		expect(skipped.srs.retiredItemId).toBeNull();
		expect(skipped.srs.shared).toBe(true);
		expect(fake.reviewCalls.at(-1)?.itemReferencedByOtherCapture).toBe(true);
		expect(fake.items.get(targetItemId as string)?.retired).toBe(false);
	});

	it('Review tras Don\'t review reintenta el ítem; report no toca SRS ni persiste motivo', async () => {
		const value = await candidatesFor('go on', 'The meeting will go on for hours.');
		const chosen = value.candidates[0];
		if (!chosen) throw new Error('expected candidate');
		const created = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			reviewChoice: 'skip'
		});
		if (!created.ok) throw new Error('expected capture');
		const reviewed = await captures.setCaptureReviewChoice(learnerId, created.capture.id, 'review');
		expect(reviewed.ok).toBe(true);
		if (reviewed.ok) {
			expect(reviewed.review).toEqual({ choice: 'review', reason: 'user' });
			expect(reviewed.srs.learnerItemId).not.toBeNull();
		}
		const before = fake.reviewCalls.length;
		const reported = await captures.reportCapture(learnerId, created.capture.id, {
			reason: 'This meaning is wrong for me'
		});
		expect(reported.ok).toBe(true);
		if (!reported.ok) return;
		expect(reported.capture.meaningStatus).toBe('reported');
		expect(reported.capture.reportedAt).toBe(BASE.toISOString());
		expect(reported.srs.reset).toBe(false);
		expect(fake.reviewCalls).toHaveLength(before);
		const row = await pool.query<{
			meaning_status: string;
			reported_at: Date | null;
			review_choice: string | null;
			learner_item_id: string | null;
		}>(
			`select meaning_status, reported_at, review_choice, learner_item_id from content.captures where id = $1`,
			[created.capture.id]
		);
		expect(row.rows[0]?.meaning_status).toBe('reported');
		expect(row.rows[0]?.reported_at).toBeInstanceOf(Date);
		expect(row.rows[0]?.review_choice).toBe('review');
	});

	it('captura ajena → capture_not_found', async () => {
		const other = await makeLearner('b');
		const value = await candidatesFor('go on', 'The meeting will go on for hours.');
		const chosen = value.candidates[0];
		if (!chosen) throw new Error('expected candidate');
		const created = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'go on',
			sentence: 'The meeting will go on for hours.',
			channel: 'manual',
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			reviewChoice: 'skip'
		});
		if (!created.ok) throw new Error('expected capture');
		const foreign = await captures.setCaptureReviewChoice(other, created.capture.id, 'review');
		expect(foreign.ok).toBe(false);
		if (!foreign.ok) expect(foreign.error.code).toBe('capture_not_found');
		const foreignMeaning = await captures.changeCaptureMeaning(other, created.capture.id, {
			gloss: chosen.gloss,
			senseId: chosen.senseId,
			pos: chosen.pos,
			meaningStatus: 'unverified',
			meaningCheckedAt: null
		});
		expect(foreignMeaning.ok).toBe(false);
		if (!foreignMeaning.ok) expect(foreignMeaning.error.code).toBe('capture_not_found');
	});
});

describe('H-302/CU-07a · captura manual online sin significado', () => {
	it('manual sin glosa/sentido guarda unverified sin ítem; Review sin sentido no falla y deja triaged', async () => {
		const captureId = randomUUID();
		const created = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: null,
			senseId: null,
			meaningStatus: 'unverified',
			meaningCheckedAt: null,
			reviewChoice: 'review'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.id).toBe(captureId);
		expect(created.capture.channel).toBe('manual');
		expect(created.capture.selection).toBe('climb');
		expect(created.capture.gloss).toBeNull();
		expect(created.capture.senseId).toBeNull();
		expect(created.capture.learnerItemId).toBeNull();
		expect(created.capture.reviewChoice).toBe('review');
		expect(created.capture.meaningStatus).toBe('unverified');
		expect(created.capture.meaningCheckedAt).toBeNull();
		expect(created.capture.status).toBe('triaged');
		expect(created.capture.serverSeq).toBeTypeOf('number');
		expect(created.review.choice).toBe('review');
		expect(created.srs).toEqual({
			learnerItemId: null,
			created: false,
			retiredItemId: null,
			shared: false,
			reset: false,
			warning: null
		});
		expect(fake.reviewCalls).toHaveLength(0);
		const row = await pool.query<{
			gloss: string | null;
			sense_id: string | null;
			learner_item_id: string | null;
			meaning_status: string;
			review_choice: string | null;
			status: string;
		}>(
			'select gloss, sense_id, learner_item_id, meaning_status, review_choice, status from content.captures where id = $1',
			[captureId]
		);
		expect(row.rows[0]).toMatchObject({
			gloss: null,
			sense_id: null,
			learner_item_id: null,
			meaning_status: 'unverified',
			review_choice: 'review',
			status: 'triaged'
		});
		// Idempotencia: mismo captureId y mismos datos → duplicate, sin ítem.
		const dup = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: null,
			senseId: null,
			meaningStatus: 'unverified',
			meaningCheckedAt: null,
			reviewChoice: 'review'
		});
		expect(dup.ok).toBe(true);
		if (dup.ok) {
			expect(dup.duplicate).toBe(true);
			expect(dup.capture.learnerItemId).toBeNull();
			expect(dup.srs.learnerItemId).toBeNull();
		}
		expect(fake.reviewCalls).toHaveLength(0);
	});

	it('manual sin significado con Don\'t review: persiste skip/user, sin ítem, resuelta y sin gateway', async () => {
		const captureId = randomUUID();
		const created = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: null,
			senseId: null,
			meaningStatus: 'unverified',
			reviewChoice: 'skip',
			reviewReason: 'user'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.reviewChoice).toBe('skip');
		expect(created.capture.reviewReason).toBe('user');
		expect(created.capture.learnerItemId).toBeNull();
		expect(created.capture.senseId).toBeNull();
		expect(created.capture.gloss).toBeNull();
		expect(created.capture.meaningStatus).toBe('unverified');
		expect(created.capture.status).toBe('resolved');
		expect(created.srs).toMatchObject({ learnerItemId: null, created: false, reset: false });
		expect(fake.reviewCalls).toHaveLength(0);
	});

	it('flujo e2e: manual omite meaning/review y luego se fija review-choice skip sin crear ítem', async () => {
		const captureId = randomUUID();
		const created = await captures.createReaderCapture(learnerId, {
			captureId,
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual'
		});
		expect(created.ok).toBe(true);
		if (!created.ok) return;
		expect(created.capture.gloss).toBeNull();
		expect(created.capture.senseId).toBeNull();
		expect(created.capture.meaningStatus).toBe('unverified');
		expect(created.capture.learnerItemId).toBeNull();
		expect(created.srs.learnerItemId).toBeNull();
		const chosen = await captures.setCaptureReviewChoice(learnerId, captureId, 'skip');
		expect(chosen.ok).toBe(true);
		if (!chosen.ok) return;
		expect(chosen.capture.reviewChoice).toBe('skip');
		expect(chosen.capture.reviewReason).toBe('user');
		expect(chosen.capture.learnerItemId).toBeNull();
		expect(chosen.capture.status).toBe('resolved');
		expect(chosen.srs).toMatchObject({ learnerItemId: null, reset: false, warning: null });
		expect(await pool.query('select learner_item_id from content.captures where id = $1', [captureId])).toMatchObject({
			rows: [{ learner_item_id: null }]
		});
	});

	it('tap/meanings siguen exigiendo candidato real de la misma POS; solo manual sin sentido tiene la excepción', async () => {
		const fakeMeaning = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: 'definición que no es candidata',
			senseId: null,
			reviewChoice: 'review'
		});
		expect(fakeMeaning.ok).toBe(false);
		if (!fakeMeaning.ok) expect(fakeMeaning.error.code).toBe('invalid_meaning');

		const onlyPos = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: null,
			senseId: null,
			pos: 'verb',
			reviewChoice: 'review'
		});
		expect(onlyPos.ok).toBe(false);
		if (!onlyPos.ok) expect(onlyPos.error.code).toBe('invalid_meaning');

		const verifiedNoMeaning = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'manual',
			gloss: null,
			senseId: null,
			meaningStatus: 'verified',
			meaningCheckedAt: new Date('2027-01-02T09:59:00.000Z'),
			reviewChoice: 'review'
		});
		expect(verifiedNoMeaning.ok).toBe(false);
		if (!verifiedNoMeaning.ok) expect(verifiedNoMeaning.error.code).toBe('invalid_payload');

		const ocrNoMeaning = await captures.createReaderCapture(learnerId, {
			chapterId,
			selection: 'climb',
			sentence: 'They climb the hill.',
			channel: 'ocr',
			gloss: null,
			senseId: null,
			reviewChoice: 'skip'
		});
		expect(ocrNoMeaning.ok).toBe(false);
		if (!ocrNoMeaning.ok) expect(ocrNoMeaning.error.code).toBe('invalid_meaning');

		expect(fake.reviewCalls).toHaveLength(0);
		// Y las meanings/candidatos no se relajan: siguen exigiendo selección real.
		const meanings = await captures.meanings(learnerId, {
			selection: 'climb',
			sentence: 'They climb the hill.'
		});
		expect(meanings.ok).toBe(true);
	});
});
