/**
 * H-802 · integración propia con C-13 real (DG01) y DB c1_nota_60.
 * Texto de reconstrucción sintético; sin guiones/ítems/claves reales en el test.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '$lib/server/db/client';
import { newFsrsCard } from '$lib/shared/fsrs/scheduling';
import {
	compareDictogloss,
	confirmDictoglossNew,
	declineDictoglossNew,
	getDictoglossIndex,
	getDictoglossPractice,
	promoteDictoglossNewItems,
	dictoglossNewCounts
} from '$lib/server/dictogloss';
import { exportLearnerPrivacy, eraseLearnerPrivacy } from '$lib/server/modules/learner/infrastructure/privacy';
import { getLearner } from '$lib/server/learner';
import type { Actor } from '$lib/server/auth/identity';

const createdEmails: string[] = [];
const TARGETS: Record<string, { rank: number; sense: number }> = {
	findOut: { rank: 6, sense: 1 },
	setUp: { rank: 11, sense: 1 },
	carryOn: { rank: 100, sense: 1 }
};
const senseIds: Record<string, string> = {};

function actorOf(userId: string): Actor {
	return { userId, role: 'learner' } as unknown as Actor;
}

async function makeLearner(label: string, llmConsent = true): Promise<{ id: string; actor: Actor }> {
	const id = randomUUID();
	const email = `h802-${label}-${id.slice(0, 8)}@example.test`;
	await pool.query('insert into identity.users (id, email, display_name) values ($1,$2,$3)', [id, email, `H802 ${label}`]);
	createdEmails.push(email);
	if (llmConsent) {
		await pool.query(
			`insert into identity.consents (id, user_id, kind, document_version, granted_at) values ($1,$2,'llm_transfer','llm-transfer-v1',now())`,
			[randomUUID(), id]
		);
	}
	return { id, actor: actorOf(id) };
}

async function seedItem(learnerId: string, senseId: string, mastery: string): Promise<{ id: string; cards: string }> {
	const id = randomUUID();
	const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
	await pool.query(
		`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
		 values ($1,$2,$3,$4,$5::jsonb,$5::jsonb,'core',1,now(),now())`,
		[id, learnerId, senseId, mastery, card]
	);
	return { id, cards: card };
}

async function attemptIdFor(learnerId: string): Promise<string> {
	const row = await pool.query<{ id: string }>(
		`select id from learner.dictogloss_attempts where learner_id=$1 order by created_at desc limit 1`,
		[learnerId]
	);
	if (!row.rows[0]) throw new Error('sin intento');
	return row.rows[0].id;
}

async function verdicts(learnerId: string): Promise<Record<string, string>> {
	const attemptId = await attemptIdFor(learnerId);
	const rows = await pool.query<{ target_id: string; status: string; new_status: string; in_repertoire: boolean }>(
		`select target_id, status, new_status, in_repertoire from learner.dictogloss_attempt_targets where attempt_id=$1`,
		[attemptId]
	);
	return Object.fromEntries(rows.rows.map((row) => [row.target_id, row.status]));
}

beforeAll(async () => {
	process.env.AI_MODE = 'fake';
	process.env.LLM_PROVIDER = 'fake';
	for (const [key, t] of Object.entries(TARGETS)) {
		const row = await pool.query<{ id: string }>(
			`select ls.id from content.lexical_senses ls where ls.source_rank=$1 and ls.source_sense_no=$2 limit 1`,
			[t.rank, t.sense]
		);
		if (!row.rows[0]) throw new Error(`falta sentido PHaVE ${key}`);
		senseIds[key] = row.rows[0].id;
	}
});

afterAll(async () => {
	if (createdEmails.length) await pool.query('delete from identity.users where email = any($1::text[])', [createdEmails]);
	await pool.end();
});

describe('H-802 · C-13 real, detección, FSRS, New y H-608', () => {
	it('índice/índice recomendado y práctica sin exponer targets antes de compare', async () => {
		const { actor } = await makeLearner('idx');
		const index = await getDictoglossIndex(actor);
		expect(index.empty).toBe(false);
		expect(index.items.length).toBeGreaterThanOrEqual(6);
		expect(index.recommendedId).not.toBeNull();
		const view = await getDictoglossPractice(actor, 'DG01');
		expect(view.targetCount).toBeGreaterThanOrEqual(1);
		const serialized = JSON.stringify({ index, view });
		expect(serialized).not.toContain('PHV-');
		for (const code of ['PHV-006-1', 'PHV-011-1', 'PHV-100-1']) expect(serialized).not.toContain(code);
		await expect(getDictoglossPractice(actor, 'NOEXISTE')).rejects.toMatchObject({ status: 404 });
	});

	it('solo repertorio se reprograma: Used→productive/good; Missing→productive/again', async () => {
		const { id, actor } = await makeLearner('fsrs');
		const item = await seedItem(id, senseIds.findOut!, 'recognized');
		process.env.DICTGLOSS_FAKE = 'missing';
		const result = await compareDictogloss(actor, {
			attemptId: randomUUID(), textId: 'DG01',
			reconstruction: 'I will find out what happens next.', listens: 2
		});
		expect('error' in result).toBe(false);
		const v = await verdicts(id);
		expect(v['PHV-006-1']).toBe('used');
		expect(v['PHV-100-1']).toBe('missing');
		expect(v['PHV-011-1']).toBe('missing');
		const attempts = await pool.query<{ track: string; family: string }>(
			`select track, family from learner.attempts where learner_id=$1 and activity_type='dictogloss'`, [id]
		);
		expect(attempts.rows).toHaveLength(1);
		expect(attempts.rows[0]).toMatchObject({ track: 'productive', family: 'cued_recall' });
		const log = await pool.query<{ track: string; grade: string }>(
			`select rl.track as track, rl.grade from learner.review_logs rl join learner.attempts a on a.id=rl.attempt_id where a.learner_id=$1`, [id]
		);
		expect(log.rows).toEqual([{ track: 'productive', grade: 'good' }]);
		const after = await pool.query<{ mastery_state: string }>(`select mastery_state from learner.learner_items where id=$1`, [item.id]);
		expect(['recognized', 'produced_cued', 'produced_free', 'transferred']).toContain(after.rows[0]?.mastery_state);
		const errors = await pool.query<{ n: number }>(`select count(*)::int n from learner.error_reviews where learner_id=$1`, [id]);
		expect(errors.rows[0]?.n).toBe(0);
	});

	it('Paraphrased NO es producción: recognition/receptive hard, no avanza estado ni productiva', async () => {
		const { id, actor } = await makeLearner('para');
		const item = await seedItem(id, senseIds.setUp!, 'recognized');
		process.env.DICTGLOSS_FAKE = 'paraphrase';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'I will arrange a plan for the weekend.', listens: 1 });
		const v = await verdicts(id);
		expect(v['PHV-011-1']).toBe('paraphrased');
		const attempts = await pool.query<{ track: string; family: string; verb: string }>(
			`select track, family, verb from learner.attempts where learner_id=$1 and activity_type='dictogloss'`, [id]
		);
		expect(attempts.rows).toEqual([{ track: 'receptive', family: 'recognition', verb: 'paraphrase' }]);
		const log = await pool.query<{ track: string; grade: string; state_before: string; state_after: string }>(
			`select rl.track as track, rl.grade, rl.state_before, rl.state_after from learner.review_logs rl join learner.attempts a on a.id=rl.attempt_id where a.learner_id=$1`, [id]
		);
		expect(log.rows).toEqual([{ track: 'receptive', grade: 'hard', state_before: 'recognized', state_after: 'recognized' }]);
		const after = await pool.query<{ mastery_state: string; productive_fsrs: unknown }>(
			`select mastery_state, productive_fsrs from learner.learner_items where id=$1`, [item.id]
		);
		expect(after.rows[0]?.mastery_state).toBe('recognized');
		const before = JSON.parse(item.cards) as { dueAt?: string };
		const productive = after.rows[0]?.productive_fsrs as { dueAt?: string };
		expect(productive).toEqual(before);
	});

	it('Missing en repertorio → productive/again', async () => {
		const { id, actor } = await makeLearner('miss');
		const item = await seedItem(id, senseIds.carryOn!, 'recognized');
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'I will arrange a plan for the weekend.', listens: 1 });
		const log = await pool.query<{ track: string; grade: string }>(
			`select rl.track as track, rl.grade from learner.review_logs rl join learner.attempts a on a.id=rl.attempt_id where a.learner_id=$1`, [id]
		);
		expect(log.rows).toEqual([{ track: 'productive', grade: 'again' }]);
		const after = await pool.query<{ mastery_state: string }>(`select mastery_state from learner.learner_items where id=$1`, [item.id]);
		expect(after.rows[0]?.mastery_state).toBe('recognized');
	});

	it('sin llm_transfer: 0 llamada/0 ledger, used deterministas, unchecked sin New', async () => {
		const { id, actor } = await makeLearner('nollm', false);
		await seedItem(id, senseIds.findOut!, 'recognized');
		const before = (await pool.query<{ n: number }>(`select count(*)::int n from ai.usage_ledger where learner_id=$1 and purpose='dictogloss'`, [id])).rows[0]!.n;
		process.env.DICTGLOSS_FAKE = 'missing';
		const result = await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'I will find out what happens next.', listens: 1 });
		expect(result.attempt.comparisonStatus).toBe('unchecked');
		const v = await verdicts(id);
		expect(v['PHV-006-1']).toBe('used');
		expect(v['PHV-011-1']).toBe('unconfirmed');
		expect(v['PHV-100-1']).toBe('unconfirmed');
		const after = (await pool.query<{ n: number }>(`select count(*)::int n from ai.usage_ledger where learner_id=$1 and purpose='dictogloss'`, [id])).rows[0]!.n;
		expect(after).toBe(before);
		const newRows = await pool.query<{ target_id: string; new_status: string }>(
			`select target_id, new_status from learner.dictogloss_attempt_targets where attempt_id=$1 and target_id in ('PHV-011-1','PHV-100-1')`, [await attemptIdFor(id)]
		);
		expect(newRows.rows.every((row) => row.new_status === 'none')).toBe(true);
	});

	it('New: confirm idempotente, ítem dictogloss UUID + dos pistas, decline, promoción; sin error_reviews/ReviewLog', async () => {
		const { id, actor } = await makeLearner('new');
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		const attemptId = await attemptIdFor(id);
		const first = await confirmDictoglossNew(actor, { attemptId, targetId: 'PHV-006-1' });
		expect(first.pendingCap).toBe(false);
		const target = first.attempt.targets.find((t) => t.targetId === 'PHV-006-1');
		expect(target?.newStatus).toBe('confirmed');
		const itemId = target?.learnerItemId;
		expect(itemId).toBeTruthy();
		const item = await pool.query<{ origin: string; mastery_state: string; sense_id: string; rec: boolean; prod: boolean }>(
			`select origin, mastery_state, sense_id, receptive_fsrs is not null rec, productive_fsrs is not null prod from learner.learner_items where id=$1`, [itemId]
		);
		expect(item.rows[0]).toMatchObject({ origin: 'dictogloss', mastery_state: 'captured', sense_id: senseIds.findOut!, rec: true, prod: true });
		const again = await confirmDictoglossNew(actor, { attemptId, targetId: 'PHV-006-1' });
		expect(again.pendingCap).toBe(false);
		const countItems = await pool.query<{ n: number }>(`select count(*)::int n from learner.learner_items where learner_id=$1 and origin='dictogloss'`, [id]);
		expect(countItems.rows[0]?.n).toBe(1);
		const declined = await declineDictoglossNew(actor, { attemptId, targetId: 'PHV-011-1' });
		expect(declined.targets.find((t) => t.targetId === 'PHV-011-1')?.newStatus).toBe('declined');
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.learner_items where learner_id=$1`, [id])).rows[0]?.n).toBe(1);
		expect((await promoteDictoglossNewItems(id)).valueOf()).toBe(1);
		const promoted = await pool.query<{ mastery_state: string; rec: boolean; prod: boolean }>(
			`select mastery_state, receptive_fsrs is not null rec, productive_fsrs is not null prod from learner.learner_items where id=$1`, [itemId]
		);
		expect(promoted.rows[0]).toMatchObject({ mastery_state: 'noticed', rec: true, prod: true });
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.review_logs rl join learner.attempts a on a.id=rl.attempt_id where a.learner_id=$1`, [id])).rows[0]?.n).toBe(0);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.error_reviews where learner_id=$1`, [id])).rows[0]?.n).toBe(0);
	});

	it('tope RN-01: cupo lleno → ítem captured + pending_for mañana; promoción 5/día (6 pendientes: 5 y 1)', async () => {
		const { id } = await makeLearner('cap', true);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		// 6 capturados de dictogloss con pending_for ayer y target confirmed (como si
		// ayer se hubiera llenado el cupo). El de hoy se simula con created_at ayer.
		const attempt = randomUUID();
		await pool.query(
			`insert into learner.dictogloss_attempts (id, learner_id, text_id, reconstruction, listens, comparison_status, created_at, updated_at)
			 values ($1,$2,'DG01','x',1,'ready',now() - interval '1 day', now() - interval '1 day')`,
			[attempt, id]
		);
		const distinctSenses = (await pool.query<{ id: string }>('select id from content.lexical_senses order by id limit 6')).rows.map((r) => r.id);
		for (let i = 0; i < 6; i += 1) {
			const itemId = randomUUID();
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now() - interval '1 day',now() - interval '1 day')`,
				[itemId, id, distinctSenses[i], card]
			);
			await pool.query(
				`insert into learner.dictogloss_attempt_targets (attempt_id, learner_id, target_id, kind, status, in_repertoire, new_status, learner_item_id, confirmed_at)
				 values ($1,$2,$3,'sense','used',false,'confirmed',$4,now() - interval '1 day')`,
				[attempt, id, `CAP-${i}`, itemId]
			);
			await pool.query(
				`insert into learner.first_encounter_pending (learner_item_id, learner_id, attempt_id, pending_for, created_at)
				 values ($1,$2,$3,$4,now() - interval '1 day')`,
				[itemId, id, attempt, new Date(Date.now() - 86400000).toISOString().slice(0, 10)]
			);
		}
		const now = new Date();
		expect(await promoteDictoglossNewItems(id, now)).toBe(5);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.learner_items where learner_id=$1 and mastery_state='noticed'`, [id])).rows[0]?.n).toBe(5);
		expect(await promoteDictoglossNewItems(id, now)).toBe(0);
		expect(await promoteDictoglossNewItems(id, new Date(now.getTime() + 2 * 86400000))).toBe(1);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.first_encounter_pending where learner_id=$1`, [id])).rows[0]?.n).toBe(0);
		// Cupo lleno real: 5 ítems dictogloss creados hoy → confirm-new crea captured
		// + fila pending_for mañana; no se pierde la confirmación; promueve al día
		// siguiente.
		const capFull = await makeLearner('capfull', true);
		const capCard = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		for (let i = 0; i < 5; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now(),now())`,
				[randomUUID(), capFull.id, distinctSenses[i], capCard]
			);
		}
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(capFull.actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		const capAttempt = await attemptIdFor(capFull.id);
		const capped = await confirmDictoglossNew(capFull.actor, { attemptId: capAttempt, targetId: 'PHV-100-1' });
		expect(capped.pendingCap).toBe(true);
		const cappedTarget = capped.attempt.targets.find((x) => x.targetId === 'PHV-100-1');
		expect(cappedTarget?.newStatus).toBe('confirmed');
		expect(cappedTarget?.learnerItemId).toBeTruthy();
		const cappedItem = await pool.query<{ mastery_state: string }>(`select mastery_state from learner.learner_items where id=$1`, [cappedTarget?.learnerItemId]);
		expect(cappedItem.rows[0]?.mastery_state).toBe('captured');
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.first_encounter_pending where learner_id=$1`, [capFull.id])).rows[0]?.n).toBe(1);
		expect(await promoteDictoglossNewItems(capFull.id, new Date())).toBe(0);
		expect(await promoteDictoglossNewItems(capFull.id, new Date(Date.now() + 2 * 86400000))).toBe(1);
	});

	it('RN-01 global compartido: 7 núcleo + 3 dictogloss → el 4.º New no entra (pending)', async () => {
		const { id, actor } = await makeLearner('rn01a', true);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		const others = (await pool.query<{ id: string }>('select id from content.lexical_senses where id <> $1 order by id limit 10', [senseIds.carryOn!])).rows.map((r) => r.id);
		for (let i = 0; i < 7; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'recognized',$4::jsonb,$4::jsonb,'core',1,now(),now())`,
				[randomUUID(), id, others[i], card]
			);
		}
		for (let i = 0; i < 3; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now(),now())`,
				[randomUUID(), id, others[7 + i], card]
			);
		}
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		const attemptId = await attemptIdFor(id);
		const capped = await confirmDictoglossNew(actor, { attemptId, targetId: 'PHV-100-1' });
		expect(capped.pendingCap).toBe(true);
		const target = capped.attempt.targets.find((x) => x.targetId === 'PHV-100-1');
		expect(target?.newStatus).toBe('confirmed');
		const item = await pool.query<{ mastery_state: string; origin: string }>(`select mastery_state, origin from learner.learner_items where id=$1`, [target?.learnerItemId]);
		expect(item.rows[0]).toMatchObject({ mastery_state: 'captured', origin: 'dictogloss' });
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.first_encounter_pending where learner_id=$1`, [id])).rows[0]?.n).toBe(1);
		// La promoción respeta el cupo global (10 usados): no entra hoy.
		expect(await promoteDictoglossNewItems(id, new Date())).toBe(0);
	});

	it('RN-01 global compartido: 5 error_review + 5 dictogloss → 10; el siguiente no entra', async () => {
		const { id, actor } = await makeLearner('rn01b', true);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		const others = (await pool.query<{ id: string }>('select id from content.lexical_senses where id <> $1 order by id limit 10', [senseIds.carryOn!])).rows.map((r) => r.id);
		for (let i = 0; i < 5; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'error_review',1,now(),now())`,
				[randomUUID(), id, others[i], card]
			);
		}
		for (let i = 0; i < 5; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now(),now())`,
				[randomUUID(), id, others[5 + i], card]
			);
		}
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		const capped = await confirmDictoglossNew(actor, { attemptId: await attemptIdFor(id), targetId: 'PHV-100-1' });
		expect(capped.pendingCap).toBe(true);
	});

	it('promoción: pendientes promovidos cuentan en RN-01 global (7 núcleo + 6 pendientes → 3 hoy)', async () => {
		const { id } = await makeLearner('rn01c', true);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		const distinctSenses = (await pool.query<{ id: string }>('select id from content.lexical_senses order by id limit 14')).rows.map((r) => r.id);
		const attempt = randomUUID();
		await pool.query(
			`insert into learner.dictogloss_attempts (id, learner_id, text_id, reconstruction, listens, comparison_status, created_at, updated_at)
			 values ($1,$2,'DG01','x',1,'ready',now() - interval '1 day', now() - interval '1 day')`,
			[attempt, id]
		);
		for (let i = 0; i < 7; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'recognized',$4::jsonb,$4::jsonb,'core',1,now(),now())`,
				[randomUUID(), id, distinctSenses[i], card]
			);
		}
		for (let i = 0; i < 6; i += 1) {
			const itemId = randomUUID();
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now() - interval '1 day',now() - interval '1 day')`,
				[itemId, id, distinctSenses[7 + (i % 6)], card]
			);
			await pool.query(
				`insert into learner.dictogloss_attempt_targets (attempt_id, learner_id, target_id, kind, status, in_repertoire, new_status, learner_item_id, confirmed_at)
				 values ($1,$2,$3,'sense','used',false,'confirmed',$4,now() - interval '1 day')`,
				[attempt, id, `PROMO-${i}`, itemId]
			);
			await pool.query(
				`insert into learner.first_encounter_pending (learner_item_id, learner_id, attempt_id, pending_for, created_at)
				 values ($1,$2,$3,$4,now() - interval '1 day')`,
				[itemId, id, attempt, new Date(Date.now() - 86400000).toISOString().slice(0, 10)]
			);
		}
		const now = new Date();
		expect(await promoteDictoglossNewItems(id, now)).toBe(3);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.learner_items where learner_id=$1 and mastery_state='noticed'`, [id])).rows[0]?.n).toBe(3);
		expect(await promoteDictoglossNewItems(id, now)).toBe(0);
	});

	it('promoción H-304 de núcleo marca promoted_at y cuenta en RN-01 global; H-304 no promueve dictogloss', async () => {
		const { id } = await makeLearner('h304', true);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		const senses = (await pool.query<{ id: string }>('select id from content.lexical_senses order by id limit 3')).rows.map((r) => r.id);
		const attempt = randomUUID();
		for (let i = 0; i < 2; i += 1) {
			const itemId = randomUUID();
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'captured',null,null,'capture',1,now() - interval '1 day',now() - interval '1 day')`,
				[itemId, id, senses[i]]
			);
			await pool.query(
				`insert into learner.first_encounter_pending (learner_item_id, learner_id, attempt_id, pending_for, created_at)
				 values ($1,$2,$3,$4,now() - interval '1 day')`,
				[itemId, id, attempt, new Date(Date.now() - 86400000).toISOString().slice(0, 10)]
			);
		}
		// Una fila dictogloss en la misma tabla no debe ser promovida por H-304.
		const dgItem = randomUUID();
		await pool.query(
			`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
			 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now() - interval '1 day',now() - interval '1 day')`,
			[dgItem, id, senses[2], card]
		);
		await pool.query(
			`insert into learner.dictogloss_attempts (id, learner_id, text_id, reconstruction, listens, comparison_status, created_at, updated_at)
			 values ($1,$2,'DG01','x',1,'ready',now() - interval '1 day', now() - interval '1 day')`,
			[attempt, id]
		);
		await pool.query(
			`insert into learner.dictogloss_attempt_targets (attempt_id, learner_id, target_id, kind, status, in_repertoire, new_status, learner_item_id, confirmed_at)
			 values ($1,$2,'H304-DG','sense','used',false,'confirmed',$3,now() - interval '1 day')`,
			[attempt, id, dgItem]
		);
		await pool.query(
			`insert into learner.first_encounter_pending (learner_item_id, learner_id, attempt_id, pending_for, created_at)
			 values ($1,$2,$3,$4,now() - interval '1 day')`,
			[dgItem, id, attempt, new Date(Date.now() - 86400000).toISOString().slice(0, 10)]
		);
		const h304 = await getLearner().promotePendingFirstEncounters(id, { localDay: new Date().toISOString().slice(0, 10), maxCount: 5, now: new Date() });
		expect(h304.promoted).toBe(2);
		const counts = await dictoglossNewCounts(id, new Date());
		expect(counts.globalUsed).toBe(2);
		expect(counts.dictoglossUsed).toBe(0);
		const dg = await pool.query<{ mastery_state: string }>(`select mastery_state from learner.learner_items where id=$1`, [dgItem]);
		expect(dg.rows[0]?.mastery_state).toBe('captured');
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.first_encounter_pending where learner_id=$1`, [id])).rows[0]?.n).toBe(1);
	});

	it('RN-01 con perfil T<15: tope efectivo 6 (6 núcleo → el New de dictogloss no entra)', async () => {
		const { id, actor } = await makeLearner('rn01t', true);
		await pool.query(
			`insert into learner.profiles (learner_id, timezone, session_target_minutes, new_items_per_day, core_pace_per_day)
			 values ($1,'UTC',10,10,3) on conflict (learner_id) do update set session_target_minutes=10`,
			[id]
		);
		const card = JSON.stringify(await newFsrsCard(new Date(), { enableFuzz: false }));
		const others = (await pool.query<{ id: string }>('select id from content.lexical_senses where id <> $1 order by id limit 7', [senseIds.carryOn!])).rows.map((r) => r.id);
		for (let i = 0; i < 6; i += 1) {
			await pool.query(
				`insert into learner.learner_items (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
				 values ($1,$2,$3,'recognized',$4::jsonb,$4::jsonb,'core',1,now(),now())`,
				[randomUUID(), id, others[i], card]
			);
		}
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		const capped = await confirmDictoglossNew(actor, { attemptId: await attemptIdFor(id), targetId: 'PHV-100-1' });
		expect(capped.pendingCap).toBe(true);
	});

	it('fallo de IA: intento failed, sin FSRS/New; reintento con mismo attemptId completa', async () => {
		const { id, actor } = await makeLearner('retry');
		await seedItem(id, senseIds.findOut!, 'recognized');
		process.env.DICTGLOSS_FAKE = 'error';
		const attemptId = randomUUID();
		const failed = await compareDictogloss(actor, { attemptId, textId: 'DG01', reconstruction: 'I will find out what happens next.', listens: 1 });
		expect(failed.error).toBe('compare_failed');
		expect(failed.attempt.comparisonStatus).toBe('failed');
		expect(failed.attempt.targets).toEqual([]);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.attempts where learner_id=$1 and activity_type='dictogloss'`, [id])).rows[0]?.n).toBe(0);
		process.env.DICTGLOSS_FAKE = 'missing';
		const retried = await compareDictogloss(actor, { attemptId, textId: 'DG01', reconstruction: 'I will find out what happens next.', listens: 1 });
		expect(retried.error).toBeUndefined();
		expect(retried.attempt.comparisonStatus).toBe('ready');
		expect(retried.attempt.targets.length).toBe(3);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.dictogloss_attempts where learner_id=$1`, [id])).rows[0]?.n).toBe(1);
	});

	it('H-608: export/erase/reset incluyen dictogloss attempts/targets', async () => {
		const { id, actor } = await makeLearner('h608');
		process.env.DICTGLOSS_FAKE = 'missing';
		await compareDictogloss(actor, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing to report here.', listens: 1 });
		await confirmDictoglossNew(actor, { attemptId: await attemptIdFor(id), targetId: 'PHV-006-1' });
		const exported = await exportLearnerPrivacy(pool, id);
		const anyExport = exported as unknown as { dictoglossAttempts?: unknown[]; dictoglossAttemptTargets?: unknown[] };
		expect((anyExport.dictoglossAttempts ?? []).length).toBe(1);
		expect((anyExport.dictoglossAttemptTargets ?? []).length).toBe(3);
		await eraseLearnerPrivacy(pool, id);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.dictogloss_attempts where learner_id=$1`, [id])).rows[0]?.n).toBe(0);
		const { actor: actor2 } = await makeLearner('h608b');
		const { id: id2 } = { id: actor2.userId };
		await compareDictogloss(actor2, { attemptId: randomUUID(), textId: 'DG01', reconstruction: 'There is nothing here.', listens: 1 });
		await getLearner().deleteLearnerData(id2);
		expect((await pool.query<{ n: number }>(`select count(*)::int n from learner.dictogloss_attempts where learner_id=$1`, [id2])).rows[0]?.n).toBe(0);
	});
});
