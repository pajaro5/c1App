/**
 * H-811 · integración de la Libreta (c1_nota_61, datos sintéticos):
 * ingesta idempotente/agrupación, ownership, learned/report/delete+tombstone,
 * Add to review genérico/error deshabilitado y H-608 export/erase.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from './helpers';
import { dedupeKey } from '../../../src/lib/shared/error-review';
import {
	addNotebookEntryToReview,
	closeNotebookPool,
	deleteNotebookEntry,
	eraseNotebookPrivacy,
	exportNotebookPrivacy,
	listNotebookEntries,
	recordNotebookEntries,
	recordNotebookErrors,
	recordNotebookSpeaking,
	setNotebookLearned,
	setNotebookReported,
	type NotebookIngestEntry
} from '../../../src/lib/server/notebook';

const created: string[] = [];
const NOW = new Date('2027-01-02T10:00:00Z');

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeNotebookPool().catch(() => undefined);
	await closeAll();
});
afterEach(async () => {
	for (const id of created) {
		await eraseNotebookPrivacy(pool, id).catch(() => undefined);
		// H-809/48 y H-807/44: limpieza de fixtures propios del test.
		await pool.query('delete from learner.speaking_practice_attempts where learner_id=$1', [id]).catch(() => undefined);
		await pool.query('delete from learner.learner_items where learner_id=$1', [id]).catch(() => undefined);
		await pool.query('delete from learner.error_reviews where learner_id=$1', [id]).catch(() => undefined);
	}
	created.length = 0;
});

function entry(overrides: Partial<NotebookIngestEntry> = {}): NotebookIngestEntry {
	return {
		skill: 'writing',
		sourceKind: 'writing_evaluation',
		sourceRef: 'eval:0',
		sourceHref: '/app/result/eval',
		sourceLabel: 'Weekly writing feedback',
		youKind: 'wrote',
		youText: 'I think the plan is very good',
		occurredAt: NOW,
		recommendation: 'Add a concrete example for your first point.',
		lowConfidence: false,
		reviewKind: null,
		reviewRef: null,
		...overrides
	};
}

describe('H-811 · Libreta (servicio + tablas)', () => {
	it('agrupa misma recomendación normalizada, añade ocurrencias únicas y es idempotente', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		const first = await recordNotebookEntries(learnerId, [
			entry(),
			entry({ sourceRef: 'eval:1', occurredAt: new Date('2027-01-01T10:00:00Z') }),
			entry({ skill: 'reading', sourceKind: 'reading_meaning', sourceRef: 'cap:1', sourceHref: '/app/read', youKind: 'chose', recommendation: 'Meaning: to put off', reviewKind: 'meaning', reviewRef: '00000000-0000-4000-8000-000000000001' })
		]);
		expect(first).toMatchObject({ entriesInserted: 2, occurrencesAdded: 3 });
		const list = await listNotebookEntries(learnerId);
		expect(list).toHaveLength(2);
		const writing = list.find((item) => item.skill === 'writing')!;
		expect(writing.count).toBe(2);
		expect(writing.occurrences.map((occ) => occ.sourceRef).sort()).toEqual(['eval:0', 'eval:1']);
		// Repetir exactamente no duplica ni entradas ni ocurrencias.
		const again = await recordNotebookEntries(learnerId, [entry(), entry({ sourceRef: 'eval:1' })]);
		expect(again).toMatchObject({ entriesInserted: 0, occurrencesAdded: 0, skipped: 2 });
		expect((await listNotebookEntries(learnerId)).find((item) => item.skill === 'writing')!.count).toBe(2);
	});

	it('ownership: otro aprendiz no lee, no marca, no reporta ni borra; el dueño sí', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		const other = await createLearnerUser();
		created.push(learnerId, other.learnerId);
		await recordNotebookEntries(learnerId, [entry()]);
		const list = await listNotebookEntries(learnerId);
		const id = list[0]!.id;
		expect(await listNotebookEntries(other.learnerId)).toEqual([]);
		expect(await setNotebookLearned(other.learnerId, id, true)).toBe(false);
		expect(await setNotebookReported(other.learnerId, id)).toBe(false);
		expect(await deleteNotebookEntry(other.learnerId, id)).toEqual({ status: 'not_found' });
		expect(await setNotebookLearned(learnerId, id, true)).toBe(true);
		expect(await setNotebookReported(learnerId, id)).toBe(true);
		expect(await setNotebookReported(learnerId, id)).toBe(true);
		const after = await listNotebookEntries(learnerId);
		expect(after[0]!.learnedAt).toBeTruthy();
		expect(after[0]!.reportedAt).toBeTruthy();
	});

	it('delete real + tombstone: no resucita al reingestar/backfill; H-608 export y erase', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await recordNotebookEntries(learnerId, [entry(), entry({ sourceRef: 'eval:1' })]);
		const id = (await listNotebookEntries(learnerId))[0]!.id;
		// H-608: export incluye entries + occurrences; sin tombstones.
		const exported = await exportNotebookPrivacy(pool, learnerId);
		expect(exported.notebookEntries).toHaveLength(1);
		expect(exported.notebookOccurrences).toHaveLength(2);
		const deleted = await deleteNotebookEntry(learnerId, id);
		expect(deleted).toEqual({ status: 'deleted', wasInReview: false });
		expect(await listNotebookEntries(learnerId)).toEqual([]);
		expect((await pool.query('select 1 from learner.notebook_entries where learner_id=$1', [learnerId])).rows).toHaveLength(0);
		expect((await pool.query('select 1 from learner.notebook_occurrences where learner_id=$1', [learnerId])).rows).toHaveLength(0);
		expect((await pool.query('select 1 from learner.notebook_tombstones where learner_id=$1', [learnerId])).rows).toHaveLength(1);
		// Reingestar (como haría backfill/forward) no resucita la entrada.
		const again = await recordNotebookEntries(learnerId, [entry(), entry({ sourceRef: 'eval:1' })]);
		expect(again).toMatchObject({ entriesInserted: 0, occurrencesAdded: 0, skipped: 2 });
		expect(await listNotebookEntries(learnerId)).toEqual([]);
		// H-608: erase borra entries/occurrences/tombstones.
		const erased = await eraseNotebookPrivacy(pool, learnerId);
		expect(erased).toMatchObject({ notebook_entries: 0, notebook_occurrences: 0, notebook_tombstones: 1 });
		expect((await pool.query('select 1 from learner.notebook_tombstones where learner_id=$1', [learnerId])).rows).toHaveLength(0);
	});

	it('Add to review: genérico y error deshabilitados (sin inventar ítems); significado exige captura verified', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await recordNotebookEntries(learnerId, [
			entry(),
			entry({ sourceRef: 'err:1', skill: 'use_of_english', sourceKind: 'uoe_error', sourceHref: '/app/practice/uoe/1', reviewKind: 'error', reviewRef: 'err-1', recommendation: 'Use the correct linking word.' }),
			entry({ sourceRef: 'cap:2', skill: 'reading', sourceKind: 'reading_meaning', sourceHref: '/app/read', youKind: 'chose', recommendation: 'Meaning: to put off', reviewKind: 'meaning', reviewRef: '00000000-0000-4000-8000-000000000002' })
		]);
		const list = await listNotebookEntries(learnerId);
		const generic = list.find((item) => item.reviewKind === null)!;
		const error = list.find((item) => item.reviewKind === 'error')!;
		const meaning = list.find((item) => item.reviewKind === 'meaning')!;
		expect(generic.canAddReview).toBe(false);
		expect(generic.reviewUnavailableReason).toBe('generic');
		expect(error.canAddReview).toBe(false);
		expect(error.reviewUnavailableReason).toBe('error_unavailable');
		expect(meaning.canAddReview).toBe(false);
		expect(meaning.reviewUnavailableReason).toBe('meaning_unavailable');
		expect(await addNotebookEntryToReview(learnerId, generic.id)).toEqual({ status: 'unavailable', reason: 'generic' });
		expect(await addNotebookEntryToReview(learnerId, error.id)).toEqual({ status: 'unavailable', reason: 'error_unavailable' });
		expect(await addNotebookEntryToReview(learnerId, meaning.id)).toEqual({ status: 'unavailable', reason: 'meaning_unavailable' });
		// No se ha creado ningún LearnerItem/Attempt/ReviewLog desde la Libreta.
		expect((await pool.query('select 1 from learner.learner_items where learner_id=$1', [learnerId])).rows).toHaveLength(0);
		expect((await pool.query('select 1 from learner.attempts where learner_id=$1', [learnerId])).rows).toHaveLength(0);
	});
});


describe('H-811 · post-merge · proyección/Add de errores y Speaking', () => {
	it('error propuesto: proyección, Add to review vía 48, In review, sin duplicar; confirmado previo → In review', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		// 48 confirma con el dedupe_key calculado (type+correction+pattern); el
		// fixture debe usar el mismo para que la proyección sea idempotente.
		const computedKey = dedupeKey({
			type: 'word_form',
			correction: 'I have gone',
			pattern: 'Present perfect: have + past participle'
		});
		const inserted = await pool.query<{ id: string }>(
			`insert into learner.error_reviews
			 (learner_id, source, source_ref, type, original, correction, pattern, correction_source, status, dedupe_key)
			 values ($1,'uoe_practice','{"part":2}'::jsonb,'word_form','I have went','I have gone','Present perfect: have + past participle','practice_key','proposed',$2)
			 returning id`,
			[learnerId, computedKey]
		);
		const errorId = inserted.rows[0]!.id;
		const counts = await recordNotebookErrors(learnerId);
		expect(counts).toMatchObject({ entriesInserted: 1, occurrencesAdded: 1 });
		let list = await listNotebookEntries(learnerId);
		const errorEntry = list.find((item) => item.reviewKind === 'error')!;
		expect(errorEntry).toMatchObject({
			skill: 'use_of_english',
			reviewKind: 'error',
			reviewRef: errorId,
			inReview: false,
			canAddReview: true
		});
		expect(errorEntry.occurrences[0]).toMatchObject({
			sourceKind: 'uoe_error',
			sourceRef: errorId,
			sourceHref: '/app/practice/uoe/2'
		});
		// Add to review usa 48: confirma y crea LearnerItem; nada entra solo.
		expect(await addNotebookEntryToReview(learnerId, errorEntry.id)).toEqual({ status: 'in_review' });
		const dbError = await pool.query<{ status: string; review_item_id: string | null }>(
			'select status, review_item_id from learner.error_reviews where id=$1 and learner_id=$2',
			[errorId, learnerId]
		);
		expect(dbError.rows[0]!.status).toBe('confirmed');
		expect(dbError.rows[0]!.review_item_id).toBeTruthy();
		const items = await pool.query('select 1 from learner.learner_items where learner_id=$1', [learnerId]);
		expect(items.rows.length).toBeGreaterThanOrEqual(1);
		list = await listNotebookEntries(learnerId);
		const after = list.find((item) => item.id === errorEntry.id)!;
		expect(after).toMatchObject({ inReview: true, canAddReview: false });
		// Idempotente: segunda proyección/Add no duplica.
		expect(await addNotebookEntryToReview(learnerId, errorEntry.id)).toEqual({ status: 'in_review' });
		const again = await recordNotebookErrors(learnerId);
		expect(again).toMatchObject({ entriesInserted: 0, occurrencesAdded: 0 });
		expect((await listNotebookEntries(learnerId)).filter((item) => item.reviewKind === 'error')).toHaveLength(1);
	});

	it('error ya confirmado sin entrada previa se proyecta como In review (no Add)', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await pool.query(
			`insert into learner.error_reviews
			 (learner_id, source, source_ref, type, original, correction, pattern, correction_source, status, dedupe_key, confirmed_at)
			 values ($1,'writing','{}'::jsonb,'collocation','make a photo','take a photo','Collocations with take','practice_key','confirmed','qa-dedupe-writing-1', now())`,
			[learnerId]
		);
		await recordNotebookErrors(learnerId);
		const list = await listNotebookEntries(learnerId);
		const entry = list.find((item) => item.reviewKind === 'error')!;
		expect(entry).toMatchObject({ skill: 'writing', inReview: true, canAddReview: false });
		expect(entry.occurrences[0]).toMatchObject({
			sourceKind: 'error_review',
			sourceHref: '/app/practice/errors'
		});
	});

	it('Speaking: proyección de nextSteps (sin strengths), You said ≤200, idempotente y sin review', async () => {
		await resetLearnerTables();
		const { learnerId } = await createLearnerUser();
		created.push(learnerId);
		await pool.query(
			`insert into learner.speaking_practice_attempts
			 (id, learner_id, task_ref, practice_day, round, transcript, feedback, status)
			 values (gen_random_uuid(), $1,'speak-01','2027-01-02',1,$2,$3::jsonb,'feedback')`,
			[
				learnerId,
				'word '.repeat(120),
				JSON.stringify({ strengths: ['clear structure'], nextSteps: ['Use linking phrases.', 'Slow down at key points.'] })
			]
		);
		const first = await recordNotebookSpeaking(learnerId);
		expect(first).toMatchObject({ entriesInserted: 2, occurrencesAdded: 2, available: true, attempts: 1 });
		const list = await listNotebookEntries(learnerId);
		const speaking = list.filter((item) => item.skill === 'speaking');
		expect(speaking).toHaveLength(2);
		for (const item of speaking) {
			expect(item.reviewKind).toBeNull();
			expect(item.canAddReview).toBe(false);
			expect(item.occurrences[0]).toMatchObject({
				sourceKind: 'speaking_practice',
				youKind: 'said',
				sourceHref: '/app/speaking/speak-01'
			});
			expect(item.occurrences[0]!.youText!.length).toBeLessThanOrEqual(200);
		}
		expect(JSON.stringify(list)).not.toContain('clear structure');
		const again = await recordNotebookSpeaking(learnerId);
		expect(again).toMatchObject({ entriesInserted: 0, occurrencesAdded: 0 });
	});
});
