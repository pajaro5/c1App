/**
 * H-811 · integración de la Libreta (c1_nota_61, datos sintéticos):
 * ingesta idempotente/agrupación, ownership, learned/report/delete+tombstone,
 * Add to review genérico/error deshabilitado y H-608 export/erase.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from './helpers';
import {
	addNotebookEntryToReview,
	closeNotebookPool,
	deleteNotebookEntry,
	eraseNotebookPrivacy,
	exportNotebookPrivacy,
	listNotebookEntries,
	recordNotebookEntries,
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
