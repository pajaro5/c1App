/**
 * H-303 · `learner.contexts` + `applyCaptureTriage` (learner real, BD c1_test).
 *
 * Cubre el contrato acordado (task-86 / #207):
 * - ensure `high_value`+sense: ítem existente (cualquier origin/estado) sin
 *   duplicar + contexto `book` con dedupe `(learner_item_id, source)`; o ítem
 *   `captured` `origin:'capture'` + `capture_id` + contexto (R-03: nunca
 *   `noticed`); `sentence` null/vacía → ítem sin contexto; truncado ≤400 en
 *   límite de palabra; idempotente.
 * - retiro (`book_only`/`low_frequency`/`high_value` sin sense): borra el ítem
 *   SOLO si lo creó esta captura (`capture_id`), sigue `captured`, sin intentos
 *   (ni review_logs) y sin otro contexto con `source` distinto (incl. null), y
 *   `itemReferencedByOtherCapture` no es true; si no, conserva ítem y retira
 *   solo el contexto `source=captureId`, devolviendo el ítem/su sense.
 * - high→high: un dueño de `capture_id` por captura; contexto no se mueve ni
 *   duplica; si el sense nuevo ya tiene ítem B → B/su sense; si no → A/su sense
 *   (sin segundo ítem).
 * - pull: `listChangedContextsSince` (cursor/límite/orden; solo del aprendiz).
 * - reset #190: contextos fuera (cascada) y `capture_id` se va con el ítem.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
	acquireTestLock,
	closeAll,
	createLearnerUser,
	createSenseFixture,
	db,
	learner,
	resetLearnerTables
} from './helpers';
import { LearnerRuleError } from '../../../src/lib/server/modules/learner/application/errors';

beforeAll(async () => {
	await acquireTestLock();
});
afterAll(async () => {
	await closeAll();
});
beforeEach(async () => {
	await resetLearnerTables();
});

async function countContexts(learnerId: string): Promise<number> {
	const result = await db.execute<{ total: string }>(
		sql`select count(*)::text as total from learner.contexts where learner_id = ${learnerId}`
	);
	return Number(result.rows[0]?.total ?? 0);
}

async function countItems(learnerId: string): Promise<number> {
	const result = await db.execute<{ total: string }>(
		sql`select count(*)::text as total from learner.learner_items where learner_id = ${learnerId}`
	);
	return Number(result.rows[0]?.total ?? 0);
}

async function itemRow(itemId: string) {
	const result = await db.execute<{
		mastery_state: string;
		origin: string;
		capture_id: string | null;
		sense_id: string | null;
		retired_at: string | null;
	}>(sql`select mastery_state, origin, capture_id, sense_id, retired_at from learner.learner_items where id = ${itemId}`);
	return result.rows[0] ?? null;
}

async function contextRows(learnerId: string) {
	const result = await db.execute<{
		id: string;
		learner_item_id: string;
		kind: string;
		text: string;
		source: string | null;
		server_seq: string;
	}>(sql`select id, learner_item_id, kind, text, source, server_seq
	         from learner.contexts where learner_id = ${learnerId} order by server_seq`);
	return result.rows;
}

async function insertAttempt(learnerId: string, itemId: string): Promise<void> {
	await db.execute(
		sql`insert into learner.attempts
		      (id, learner_id, learner_item_id, activity_type, exam_part, subskill_codes, verb, response, occurred_at, family)
		    values (${randomUUID()}, ${learnerId}, ${itemId}, 'h303_test', 'reading', ARRAY['H303'], 'test',
		            ${'{}'}::jsonb, now(), 'first_encounter')`
	);
}

async function insertOtherContext(
	learnerId: string,
	itemId: string,
	kind: 'authentic' | 'personal' | 'book' = 'authentic',
	source: string | null = 'now_you',
	text = 'Other context'
): Promise<string> {
	const id = randomUUID();
	await db.execute(
		sql`insert into learner.contexts
		      (id, learner_id, learner_item_id, kind, text, source, created_at, server_seq)
		    values (${id}, ${learnerId}, ${itemId}, ${kind}, ${text}, ${source}, now(), 0)`
	);
	return id;
}

describe('H-303 · ensure high_value + sense', () => {
	it('crea ítem captured origin capture + capture_id + contexto book; R-03 nunca noticed; idempotente y dedupe', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const sentence = 'She was reluctant to speak in front of the class.';

		const first = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence
		});
		expect(first).toMatchObject({
			created: true,
			contextAdded: true,
			removedItem: false,
			removedContext: false,
			senseId
		});
		expect(first.learnerItemId).toBeTruthy();
		const item = await itemRow(first.learnerItemId!);
		expect(item).toMatchObject({
			mastery_state: 'captured',
			origin: 'capture',
			capture_id: captureId,
			sense_id: senseId
		});
		const contexts = await contextRows(learnerId);
		expect(contexts).toHaveLength(1);
		expect(contexts[0]).toMatchObject({
			learner_item_id: first.learnerItemId,
			kind: 'book',
			text: sentence,
			source: captureId
		});
		expect(Number(contexts[0]!.server_seq)).toBeGreaterThan(0);

		// Reintento idempotente: no duplica ítem ni contexto.
		const again = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence
		});
		expect(again).toMatchObject({
			learnerItemId: first.learnerItemId,
			senseId,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);

		// Otra captura del mismo sense: reutiliza el ítem y añade su contexto (dedupe por ítem+source).
		const secondCapture = randomUUID();
		const second = await learner.applyCaptureTriage(learnerId, {
			captureId: secondCapture,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'A second sentence.'
		});
		expect(second).toMatchObject({
			learnerItemId: first.learnerItemId,
			senseId,
			created: false,
			contextAdded: true
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(2);
		// `capture_id` sigue siendo el de la captura que CREÓ el ítem.
		expect((await itemRow(first.learnerItemId!))?.capture_id).toBe(captureId);
	});

	it('ítem existente (core captured): no duplica; añade contexto book; conserva origin/capture_id', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, origin: 'core' });
		expect(seeded.created).toBe(true);

		const captureId = randomUUID();
		const result = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Contexto para un ítem que ya existía.'
		});
		expect(result).toMatchObject({
			learnerItemId: seeded.item.id,
			senseId,
			created: false,
			contextAdded: true,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await itemRow(seeded.item.id)).toMatchObject({
			mastery_state: 'captured',
			origin: 'core',
			capture_id: null
		});
		expect((await itemRow(seeded.item.id))?.retired_at).toBeNull();
		const contexts = await contextRows(learnerId);
		expect(contexts).toHaveLength(1);
		expect(contexts[0]).toMatchObject({
			learner_item_id: seeded.item.id,
			kind: 'book',
			source: captureId
		});
	});

	it('sentence null/vacía: crea el ítem captured pero NO contexto (contextAdded false)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const result = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: '   '
		});
		expect(result).toMatchObject({ created: true, contextAdded: false, senseId });
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(0);
	});

	it('trunca el contexto a ≤400 en límite de palabra (sin elipsis); frase corta intacta', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const words = Array.from({ length: 120 }, (_, i) => `word${i}`);
		const longSentence = words.join(' ');
		expect(longSentence.length).toBeGreaterThan(400);
		const slice = longSentence.slice(0, 400);
		const expected = slice.slice(0, slice.lastIndexOf(' ')).trimEnd();
		expect(expected.length).toBeLessThanOrEqual(400);

		const captureId = randomUUID();
		await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'long',
			sentence: longSentence
		});
		const contexts = await contextRows(learnerId);
		expect(contexts).toHaveLength(1);
		expect(contexts[0]!.text).toBe(expected);
		expect(contexts[0]!.text.length).toBeLessThanOrEqual(400);
		// No corta una palabra: el texto es un prefijo exacto por palabras.
		expect(longSentence.startsWith(contexts[0]!.text)).toBe(true);
		expect(longSentence[contexts[0]!.text.length]).toBe(' ');

		// Frase corta: se guarda tal cual (trim).
		const sense2 = await createSenseFixture();
		const shortCapture = randomUUID();
		await learner.applyCaptureTriage(learnerId, {
			captureId: shortCapture,
			senseId: sense2,
			triageFinal: 'high_value',
			selection: 'short',
			sentence: '  A short sentence.  '
		});
		const all = await contextRows(learnerId);
		expect(all.find((row) => row.source === shortCapture)?.text).toBe('A short sentence.');
	});
});

describe('H-303 · retiro (book_only/low_frequency/high_value sin sense)', () => {
	it('sin ítem previo: no crea nada; flags falsos; null/null', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		for (const triageFinal of ['book_only', 'low_frequency'] as const) {
			const result = await learner.applyCaptureTriage(learnerId, {
				captureId: randomUUID(),
				senseId,
				triageFinal,
				selection: 'reluctant',
				sentence: 'No debería entrar al SRS.'
			});
			expect(result).toEqual({
				learnerItemId: null,
				senseId: null,
				created: false,
				contextAdded: false,
				removedItem: false,
				removedContext: false
			});
		}
		// high_value sin sense: tampoco crea.
		const highNoSense = await learner.applyCaptureTriage(learnerId, {
			captureId: randomUUID(),
			senseId: null,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Sin acepción.'
		});
		expect(highNoSense.learnerItemId).toBeNull();
		expect(await countItems(learnerId)).toBe(0);
		expect(await countContexts(learnerId)).toBe(0);
	});

	it('retira con retired_at el ítem creado por esta captura sin borrar fila/contexto ni historial', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Se quedará como glosa.'
		});
		const itemId = ensured.learnerItemId!;
		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Se quedará como glosa.'
		});
		expect(retired).toEqual({
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			removedItem: true,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		expect(await itemRow(itemId)).not.toBeNull();
		expect((await itemRow(itemId))?.retired_at).not.toBeNull();

		// Reintento tras retirar: idempotente, sin objetivo.
		const retry = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Se quedará como glosa.'
		});
		expect(retry).toEqual({
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		});
	});

	it('si el ítem creado tiene intentos: se retira con retired_at y se conservan fila, contexto e intentos', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Con historial.'
		});
		const itemId = ensured.learnerItemId!;
		await insertAttempt(learnerId, itemId);

		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'low_frequency',
			selection: 'reluctant',
			sentence: 'Con historial.',
			learnerItemId: itemId
		});
		expect(retired).toMatchObject({
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			removedItem: true,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		expect(await itemRow(itemId)).toMatchObject({
			mastery_state: 'captured',
			capture_id: captureId
		});
		expect((await itemRow(itemId))?.retired_at).not.toBeNull();

		// Reintento con hint (captures.learner_item_id): mismo ítem, sin contexto que retirar.
		const retry = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'low_frequency',
			selection: 'reluctant',
			sentence: 'Con historial.',
			learnerItemId: itemId
		});
		expect(retry).toMatchObject({
			learnerItemId: null,
			senseId: null,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		});
	});

	it('ítem preexistente (core): lo conserva sin retirar y sin quitar contexto; capture_id sigue null', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const seeded = await learner.seedCapturedItem(learnerId, { senseId, origin: 'core' });
		const captureId = randomUUID();
		await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Contexto añadido a un ítem del núcleo.'
		});
		expect(await countContexts(learnerId)).toBe(1);

		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Contexto añadido a un ítem del núcleo.',
			learnerItemId: seeded.item.id
		});
		expect(retired).toMatchObject({
			learnerItemId: seeded.item.id,
			senseId,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		expect(await itemRow(seeded.item.id)).toMatchObject({
			mastery_state: 'captured',
			origin: 'core',
			capture_id: null
		});
		expect((await itemRow(seeded.item.id))?.retired_at).toBeNull();

		const retry = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Contexto añadido a un ítem del núcleo.',
			learnerItemId: seeded.item.id
		});
		expect(retry).toMatchObject({
			learnerItemId: seeded.item.id,
			senseId,
			removedItem: false,
			removedContext: false
		});
	});

	it('con otro contexto (source distinto/null): retira el ítem propio y conserva todos los contextos', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Contexto de captura.'
		});
		const itemId = ensured.learnerItemId!;
		const otherContextId = await insertOtherContext(learnerId, itemId, 'authentic', 'now_you');

		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Contexto de captura.',
			learnerItemId: itemId
		});
		expect(retired).toMatchObject({
			learnerItemId: null,
			senseId: null,
			removedItem: true,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect((await itemRow(itemId))?.retired_at).not.toBeNull();
		const remaining = await contextRows(learnerId);
		expect(remaining).toHaveLength(2);
		expect(remaining.some((row) => row.id === otherContextId)).toBe(true);
		expect(remaining.some((row) => row.source === captureId)).toBe(true);
		const other = remaining.find((row) => row.id === otherContextId);
		expect(other?.kind).toBe('authentic');
	});

	it('itemReferencedByOtherCapture=true: conserva el ítem y el contexto (no retira)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Otra captura apunta al ítem.'
		});
		const itemId = ensured.learnerItemId!;
		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'reluctant',
			sentence: 'Otra captura apunta al ítem.',
			itemReferencedByOtherCapture: true
		});
		expect(retired).toMatchObject({
			learnerItemId: itemId,
			senseId,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		expect((await itemRow(itemId))?.retired_at).toBeNull();
	});

	it('high_value sin sense tras crear: retiro con retired_at (conserva fila/contexto)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Se queda sin acepción.'
		});
		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Se queda sin acepción.'
		});
		expect(retired).toMatchObject({ removedItem: true, removedContext: false, learnerItemId: null });
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		const row = await db.execute<{ retired_at: string | null }>(
			sql`select retired_at from learner.learner_items where learner_id = ${learnerId}`
		);
		expect(row.rows[0]?.retired_at).not.toBeNull();
	});

	it('des-confirmar (triage_final null) con ítem creado: retiro con retired_at (conserva fila/contexto)', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'reluctant',
			sentence: 'Se des-confirma.'
		});
		expect(ensured.learnerItemId).toBeTruthy();
		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: null,
			selection: 'reluctant',
			sentence: 'Se des-confirma.'
		});
		expect(retired).toMatchObject({
			learnerItemId: null,
			senseId: null,
			removedItem: true,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
		expect((await itemRow(ensured.learnerItemId!))?.retired_at).not.toBeNull();
	});
});

describe('H-303 · high→high (un dueño de capture_id por captura)', () => {
	it('contexto ya en A + sense nuevo con ítem B → devuelve B/su sense; el contexto sigue en A y no se duplica', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseA,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto original en A.'
		});
		const itemA = ensured.learnerItemId!;
		const seededB = await learner.seedCapturedItem(learnerId, { senseId: senseB, origin: 'core' });

		const changed = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseB,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto original en A.'
		});
		expect(changed).toMatchObject({
			learnerItemId: seededB.item.id,
			senseId: senseB,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		});
		// El contexto no se mueve ni se duplica: sigue en A, y B no recibe otro.
		const contexts = await contextRows(learnerId);
		expect(contexts).toHaveLength(1);
		expect(contexts[0]).toMatchObject({ learner_item_id: itemA, source: captureId });
		// B preexistente no es de esta captura.
		expect((await itemRow(seededB.item.id))?.capture_id).toBeNull();
		expect((await itemRow(itemA))?.capture_id).toBe(captureId);
	});

	it('contexto ya en A + sense nuevo sin ítem → devuelve A/su sense; no crea segundo ítem', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseNew = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseA,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto original en A.'
		});
		const itemA = ensured.learnerItemId!;

		const changed = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseNew,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto original en A.'
		});
		expect(changed).toMatchObject({
			learnerItemId: itemA,
			senseId: senseA,
			created: false,
			contextAdded: false,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(1);
		expect(await countContexts(learnerId)).toBe(1);
	});

	it('retiro en el edge high→high (pista apunta a B, contexto en A): conservador, conserva A y su contexto', async () => {
		const { learnerId } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseA,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto en A; la captura apunta a B.'
		});
		const itemA = ensured.learnerItemId!;
		const seededB = await learner.seedCapturedItem(learnerId, { senseId: senseB, origin: 'core' });
		const changed = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: senseB,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Contexto en A; la captura apunta a B.'
		});
		expect(changed).toMatchObject({ learnerItemId: seededB.item.id, senseId: senseB });

		// Retiro: la captura (pista B) apunta a B pero el objetivo real es A (contexto).
		// Content no pudo verificar otras capturas de A → conservador: A se conserva.
		const retired = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId: null,
			triageFinal: 'book_only',
			selection: 'word',
			sentence: 'Contexto en A; la captura apunta a B.',
			learnerItemId: seededB.item.id
		});
		expect(retired).toMatchObject({
			learnerItemId: itemA,
			senseId: senseA,
			removedItem: false,
			removedContext: false
		});
		expect(await countItems(learnerId)).toBe(2);
		expect(await countContexts(learnerId)).toBe(1);
		expect((await itemRow(itemA))?.retired_at).toBeNull();
		const kept = await contextRows(learnerId);
		expect(kept[0]).toMatchObject({ learner_item_id: itemA, source: captureId });
	});
});

describe('H-303 · pull de contextos y reset', () => {
	it('listChangedContextsSince: cursor/límite/orden; solo del aprendiz; sin learnerId; filas book completas', async () => {
		const { learnerId: learnerA } = await createLearnerUser();
		const { learnerId: learnerB } = await createLearnerUser();
		const senseA = await createSenseFixture();
		const senseB = await createSenseFixture();
		const capA1 = randomUUID();
		const capA2 = randomUUID();
		const capB = randomUUID();
		const first = await learner.applyCaptureTriage(learnerA, {
			captureId: capA1,
			senseId: senseA,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Frase privada de A (1).'
		});
		await learner.applyCaptureTriage(learnerA, {
			captureId: capA2,
			senseId: await createSenseFixture(),
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Frase privada de A (2).'
		});
		const b = await learner.applyCaptureTriage(learnerB, {
			captureId: capB,
			senseId: senseB,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Frase privada de B.'
		});

		const page1 = await learner.listChangedContextsSince(learnerA, { cursor: 0, limit: 1 });
		expect(page1.contexts).toHaveLength(1);
		expect(page1.hasMore).toBe(true);
		const row = page1.contexts[0]!;
		expect(row).toMatchObject({
			learnerItemId: first.learnerItemId,
			kind: 'book',
			text: 'Frase privada de A (1).',
			source: capA1
		});
		expect(typeof row.createdAt).toBe('string');
		expect(Number.isSafeInteger(row.serverSeq)).toBe(true);
		expect(row).not.toHaveProperty('learnerId');

		const page2 = await learner.listChangedContextsSince(learnerA, {
			cursor: row.serverSeq,
			limit: 10
		});
		expect(page2.contexts).toHaveLength(1);
		expect(page2.hasMore).toBe(false);
		expect(page2.contexts[0]!.source).toBe(capA2);

		// B solo ve lo suyo; nada de A (ni textos ni sources) en su pull.
		const bPage = await learner.listChangedContextsSince(learnerB, { cursor: 0, limit: 10 });
		expect(bPage.contexts).toHaveLength(1);
		expect(bPage.contexts[0]).toMatchObject({
			learnerItemId: b.learnerItemId,
			text: 'Frase privada de B.',
			source: capB
		});
		expect(JSON.stringify(bPage)).not.toContain('Frase privada de A');
		expect(JSON.stringify(bPage)).not.toContain(capA1);
		expect(JSON.stringify(bPage)).not.toContain(capA2);

		// Fuera de cursor: nada.
		const empty = await learner.listChangedContextsSince(learnerA, {
			cursor: page2.contexts[0]!.serverSeq,
			limit: 10
		});
		expect(empty).toEqual({ contexts: [], hasMore: false });
	});

	it('reset #190 (deleteLearnerData) borra contextos e ítems; capture_id se va con el ítem', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		const captureId = randomUUID();
		const ensured = await learner.applyCaptureTriage(learnerId, {
			captureId,
			senseId,
			triageFinal: 'high_value',
			selection: 'word',
			sentence: 'Se borra con el reset.'
		});
		expect(ensured.learnerItemId).toBeTruthy();
		expect(await countContexts(learnerId)).toBe(1);

		const deletion = await learner.deleteLearnerData(learnerId);
		expect(deletion.learnerItems).toBe(1);
		expect(await countContexts(learnerId)).toBe(0);
		expect(await countItems(learnerId)).toBe(0);
		const missing = await db.execute<{ total: string }>(
			sql`select count(*)::text as total from learner.learner_items where capture_id = ${captureId}`
		);
		expect(Number(missing.rows[0]?.total ?? 0)).toBe(0);
	});
});

describe('H-303 · validación de entrada', () => {
	it('rechaza captureId/sense/triage inválidos', async () => {
		const { learnerId } = await createLearnerUser();
		const senseId = await createSenseFixture();
		await expect(
			learner.applyCaptureTriage(learnerId, {
				captureId: 'not-a-uuid',
				senseId,
				triageFinal: 'high_value'
			})
		).rejects.toMatchObject({ code: 'invalid_capture' });
		await expect(
			learner.applyCaptureTriage(learnerId, {
				captureId: randomUUID(),
				senseId,
				triageFinal: 'maybe' as never
			})
		).rejects.toMatchObject({ code: 'invalid_triage' });
		await expect(
			learner.applyCaptureTriage(learnerId, {
				captureId: randomUUID(),
				senseId: 'not-a-uuid',
				triageFinal: 'high_value'
			})
		).rejects.toMatchObject({ code: 'invalid_target' });
		await expect(
			learner.applyCaptureTriage(learnerId, {
				captureId: randomUUID(),
				senseId,
				triageFinal: 'book_only',
				learnerItemId: 'bad'
			})
		).rejects.toMatchObject({ code: 'invalid_target' });
		await expect(
			learner.applyCaptureTriage('bad-learner', {
				captureId: randomUUID(),
				senseId,
				triageFinal: 'high_value'
			})
		).rejects.toBeInstanceOf(LearnerRuleError);
		expect(await countItems(learnerId)).toBe(0);
		expect(await countContexts(learnerId)).toBe(0);
	});
});
