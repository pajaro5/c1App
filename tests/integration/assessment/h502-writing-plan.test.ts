/**
 * H-502 · integración (c1_test): load WritingPlan (género/plantillas/C1 por
 * registro/chunks de marcos C-07), guardar en drafts.plan, saltos consecutivos
 * (idempotencia, reset al guardar, racha 3 = señal sin outbox) y validaciones.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let currentPlan: { weekStart: string; writingGenre: string } | null = {
	weekStart: '2026-03-02',
	writingGenre: 'essay'
};
vi.mock('../../../src/lib/server/planning', () => ({
	getPlanning: () => ({ getCurrentPlan: async () => currentPlan })
}));

import { acquireTestLock, closeAll, createLearnerUser, pool, resetLearnerTables } from '../learner/helpers';
import {
	WritingPlanError,
	getWritingPlanView,
	saveWritingPlan,
	skipWritingPlan
} from '../../../src/lib/server/writing-plan';

const FRAME_IDS: string[] = [];
const SENSE_IDS: string[] = [];
const LEARNER_ITEM_IDS: string[] = [];
const LEX_IDS: string[] = [];
const FSRS = JSON.stringify({
	due: '2026-03-01T00:00:00.000Z',
	stability: 1,
	difficulty: 5,
	elapsed_days: 0,
	scheduled_days: 1,
	reps: 1,
	lapses: 0,
	state: 2,
	last_review: '2026-02-28T00:00:00.000Z'
});

async function seedFrame(learnerId: string, index: number, mastery: 'recognized' | 'produced_cued') {
	const lexId = randomUUID();
	const senseId = randomUUID();
	const frameId = `fr-h502-${index}`;
	const itemId = randomUUID();
	LEX_IDS.push(lexId);
	SENSE_IDS.push(senseId);
	FRAME_IDS.push(frameId);
	LEARNER_ITEM_IDS.push(itemId);
	await pool.query(
		`insert into content.lexical_items (id, lemma, kind, origin) values ($1,$2,'frame','list')`,
		[lexId, `H502 frame ${index}`]
	);
	await pool.query(
		`insert into content.lexical_senses (id, lexical_item_id, definition) values ($1,$2,$3)`,
		[senseId, lexId, `Meaning of frame ${index}`]
	);
	await pool.query(
		`insert into content.frame_details
		 (sense_id, frame_id, function, function_order, use, wave, register, seed_order, detect, example)
		 values ($1,$2,'addition',1,$3::text[],1,$4::text[],$5,'x','Example frame')`,
		[senseId, frameId, ['essay', 'email_letter', 'review', 'report_proposal'], ['formal', 'neutral'], index]
	);
	await pool.query(
		`insert into learner.learner_items
		 (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin)
		 values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,'core')`,
		[itemId, learnerId, senseId, mastery, FSRS, FSRS]
	);
}

async function cleanup(learnerId: string): Promise<void> {
	await pool.query(`delete from learner.drafts where learner_id=$1`, [learnerId]);
	await pool.query(`delete from learner.learner_items where learner_id=$1`, [learnerId]);
	LEARNER_ITEM_IDS.splice(0);
	for (const id of FRAME_IDS.splice(0)) await pool.query(`delete from content.frame_details where frame_id=$1`, [id]);
	for (const id of SENSE_IDS.splice(0)) await pool.query(`delete from content.lexical_senses where id=$1`, [id]);
	for (const id of LEX_IDS.splice(0)) await pool.query(`delete from content.lexical_items where id=$1`, [id]);
	await pool.query(`delete from learner.profiles where learner_id=$1`, [learnerId]);
}

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await resetLearnerTables();
	await closeAll();
});
beforeEach(() => {
	currentPlan = { weekStart: '2026-03-02', writingGenre: 'essay' };
});

describe('H-502 · WritingPlan', () => {
	it('load: género/plantillas/registro, chunks C-07 (recognized/produced_cued), C1 por registro; guardar y recargar', async () => {
		const { learnerId, actor } = await createLearnerUser();
		try {
			await seedFrame(learnerId, 1, 'recognized');
			await seedFrame(learnerId, 2, 'produced_cued');
			const view = await getWritingPlanView(actor);
			expect(view).not.toBeNull();
			expect(view!.kind).toBe('writing_plan');
			expect(view!.genre).toBe('essay');
			expect(view!.weekStart).toBe('2026-03-02');
			expect(view!.requiredChunks).toEqual({ min: 2, max: 3 });
			expect(view!.templates.map((template) => template.id)).toContain('essay-balanced');
			// Email informal: registro efectivo informal y C1 sin inversión (RN-25).
			currentPlan = { weekStart: '2026-03-02', writingGenre: 'email_letter' };
			const emailView = await getWritingPlanView(actor);
			const informal = emailView!.templates.find((template) => template.id === 'letter-informal');
			expect(informal?.register).toEqual(['informal']);
			const informalCodes = (informal?.c1Structures ?? []).map((structure) => structure.code);
			expect(informalCodes.some((code) => code.startsWith('GS.INV'))).toBe(false);
			// Ensayo: formal/neutral (inversión/cleft sí).
			currentPlan = { weekStart: '2026-03-02', writingGenre: 'essay' };
			expect(view!.chunks.map((chunk) => chunk.id).sort()).toEqual(
				[LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!].sort()
			);
			expect(view!.chunks.map((chunk) => chunk.frameId).sort()).toEqual(['fr-h502-1', 'fr-h502-2']);
			expect(view!.chunks.map((chunk) => chunk.state).sort()).toEqual(['produced_cued', 'recognized']);
			expect(view!.chunks.every((chunk) => chunk.function === 'addition')).toBe(true);
			const template = view!.templates.find((entry) => entry.id === 'essay-balanced')!;
			const c1Code = template.c1Structures[0]?.code ?? null;
			if (template.c1Structures.length > 0) expect(c1Code).toMatch(/^GS\./);
			await saveWritingPlan(actor, {
				structureId: 'essay-balanced',
				chunkIds: [LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!],
				c1Code
			});
			const saved = await getWritingPlanView(actor);
			expect(saved!.savedPlan).toMatchObject({
				version: 'writing-plan-v1',
				genre: 'essay',
				structureId: 'essay-balanced',
				register: ['formal', 'neutral'],
				chunkIds: [LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!]
			});
			expect(saved!.savedPlan!.structure.length).toBeGreaterThan(0);
			expect(saved!.savedPlan!.savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
			expect(saved!.skipped).toBe(false);
			expect(saved!.skipStreak).toBe(0);
			const draft = await pool.query<{ plan_skipped: boolean; skip_streak: number; plan: Record<string, unknown> }>(
				`select plan_skipped, skip_streak, plan from learner.drafts where learner_id=$1 and week_start='2026-03-02'`,
				[learnerId]
			);
			expect(draft.rows[0]).toMatchObject({ plan_skipped: false, skip_streak: 0 });
			expect(draft.rows[0]!.plan).toMatchObject({ version: 'writing-plan-v1', structureId: 'essay-balanced' });
			// Editable/resave: 3 chunks válidos y reset de racha.
			await saveWritingPlan(actor, {
				structureId: 'essay-balanced',
				chunkIds: [LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!],
				c1Code
			});
			// Validaciones de servidor.
			await expect(
				saveWritingPlan(actor, { structureId: 'nope', chunkIds: [LEARNER_ITEM_IDS[0]!], c1Code })
			).rejects.toMatchObject({ code: 'invalid_structure' });
			await expect(
				saveWritingPlan(actor, { structureId: 'essay-balanced', chunkIds: [LEARNER_ITEM_IDS[0]!], c1Code })
			).rejects.toMatchObject({ code: 'invalid_chunks' });
			await expect(
				saveWritingPlan(actor, { structureId: 'essay-balanced', chunkIds: [LEARNER_ITEM_IDS[0]!, randomUUID()], c1Code })
			).rejects.toMatchObject({ code: 'invalid_chunks' });
			if (c1Code) {
				await expect(
					saveWritingPlan(actor, {
						structureId: 'essay-balanced',
						chunkIds: [LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!],
						c1Code: 'GS.NOPE'
					})
				).rejects.toMatchObject({ code: 'invalid_c1' });
			}
		} finally {
			await cleanup(learnerId);
		}
	});

	it('skip: confirmed/plan_saved, idempotencia, racha consecutiva y 3 → señal en drafts (sin outbox); guardar resetea', async () => {
		const { learnerId, actor } = await createLearnerUser();
		try {
			await seedFrame(learnerId, 1, 'recognized');
			await seedFrame(learnerId, 2, 'produced_cued');
			// Semana 1: salto → streak 1.
			await skipWritingPlan(actor);
			let row = await pool.query<{ plan: unknown; plan_skipped: boolean; skip_streak: number }>(
				`select plan, plan_skipped, skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-02'`,
				[learnerId]
			);
			expect(row.rows[0]).toEqual({ plan: null, plan_skipped: true, skip_streak: 1 });
			// Re-skip misma semana: idempotente (no incrementa).
			await skipWritingPlan(actor);
			row = await pool.query(
				`select plan, plan_skipped, skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-02'`,
				[learnerId]
			);
			expect(row.rows[0]!.skip_streak).toBe(1);
			// Semana 2: streak 2 (idempotente).
			currentPlan = { weekStart: '2026-03-09', writingGenre: 'essay' };
			await skipWritingPlan(actor);
			await skipWritingPlan(actor);
			row = await pool.query(
				`select plan, plan_skipped, skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-09'`,
				[learnerId]
			);
			expect(row.rows[0]!.skip_streak).toBe(2);
			// Semana 3: streak 3 = señal para H-612; sin tabla outbox nueva.
			currentPlan = { weekStart: '2026-03-16', writingGenre: 'essay' };
			await skipWritingPlan(actor);
			row = await pool.query(
				`select plan, plan_skipped, skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-16'`,
				[learnerId]
			);
			expect(row.rows[0]).toEqual({ plan: null, plan_skipped: true, skip_streak: 3 });
			// Semana 4: streak 4 (la señal ya quedó en la semana 3).
			currentPlan = { weekStart: '2026-03-23', writingGenre: 'essay' };
			await skipWritingPlan(actor);
			row = await pool.query(
				`select skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-23'`,
				[learnerId]
			);
			expect(row.rows[0]!.skip_streak).toBe(4);
			// Guardar en la semana 4 resetea la racha a 0; luego skip → plan_saved (no salta).
			const view = await getWritingPlanView(actor);
			const template = view!.templates.find((entry) => entry.id === 'essay-balanced')!;
			await saveWritingPlan(actor, {
				structureId: 'essay-balanced',
				chunkIds: [LEARNER_ITEM_IDS[0]!, LEARNER_ITEM_IDS[1]!],
				c1Code: template.c1Structures[0]?.code ?? null
			});
			row = await pool.query(
				`select plan_skipped, skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-23'`,
				[learnerId]
			);
			expect(row.rows[0]).toEqual({ plan_skipped: false, skip_streak: 0 });
			await expect(skipWritingPlan(actor)).rejects.toMatchObject({ code: 'plan_saved' });
			// La semana siguiente a un plan guardado vuelve a 1.
			currentPlan = { weekStart: '2026-03-30', writingGenre: 'essay' };
			await skipWritingPlan(actor);
			row = await pool.query(
				`select skip_streak from learner.drafts where learner_id=$1 and week_start='2026-03-30'`,
				[learnerId]
			);
			expect(row.rows[0]!.skip_streak).toBe(1);
			// Las semanas anteriores no se borran.
			const all = await pool.query<{ n: number }>(
				`select count(*)::int n from learner.drafts where learner_id=$1`,
				[learnerId]
			);
			expect(all.rows[0]!.n).toBe(5);
		} finally {
			await cleanup(learnerId);
		}
	});

	it('sin plan vigente → null (la ruta redirige a /app); <2 chunks no permite guardar (not_enough_chunks)', async () => {
		const { learnerId, actor } = await createLearnerUser();
		try {
			currentPlan = null;
			expect(await getWritingPlanView(actor)).toBeNull();
			currentPlan = { weekStart: '2026-03-02', writingGenre: 'essay' };
			await seedFrame(learnerId, 1, 'recognized');
			const view = await getWritingPlanView(actor);
			expect(view!.chunks).toHaveLength(1);
			await expect(
				saveWritingPlan(actor, { structureId: 'essay-balanced', chunkIds: [LEARNER_ITEM_IDS[0]!], c1Code: null })
			).rejects.toMatchObject({ code: 'not_enough_chunks' });
		} finally {
			await cleanup(learnerId);
		}
	});
});

void WritingPlanError;
