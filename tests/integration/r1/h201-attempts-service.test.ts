import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as learnerSchema from '../../../src/lib/server/modules/learner/infrastructure/schema';
import { createLearnerFor } from '../../../src/lib/server/modules/learner/infrastructure/composition';
import { mapAttemptToGrade } from '../../../src/lib/shared/fsrs/mapping';
import {
  reviewFsrsCard,
  type StoredFsrsCard,
} from '../../../src/lib/shared/fsrs/scheduling';
import {
  acquireR1Lock,
  closeR1Pool,
  pool,
  releaseR1Lock,
} from './helpers';

/**
 * H-201 · intentos y reprogramación con el servicio real y la BD de tests
 * (`TEST_DATABASE_URL`). Complementa (no duplica) los tests de dominio/vectores
 * de auth-dev: aquí se verifica desde fuera el cableado completo
 * `recordAttempt` → `learner.attempts` + `learner.review_logs` + `learner_items`:
 * - RN-61 con fechas locales fijas (dos éxitos el mismo día local cuentan como
 *   uno; el segundo día crea la tarjeta productiva que vence ese día);
 * - idempotencia real (dos envíos con el mismo id de cliente → 1 Attempt y
 *   1 ReviewLog, sin reprogramar), conflicto de id con otro aprendiz;
 * - RN-04 (reconocimiento solo toca la receptiva) y `hard` no suma el avance;
 * - `pending_evaluation` (solo production/free_production): guarda el intento
 *   sin ReviewLog ni cambios de tarjetas/estado, y aparece en
 *   `listPendingEvaluationItemIds` (H-202 lo excluirá de la cola);
 * - dos ítems idénticos con la misma secuencia de 14 intentos (fuzz off) →
 *   mismo estado y mismas tarjetas (determinismo cliente/servidor), y cada
 *   `fsrs_after` = revisar `fsrs_before` con `map-v1` y la misma fecha;
 * - versiones `map-v1` / `fsrs-params-v1` / `6.0.1` en cada ReviewLog.
 *
 * Sin ítems ni claves: los sentidos son fixtures sintéticos que se limpian.
 */

const db = drizzle(pool, { schema: learnerSchema });
const learner = createLearnerFor(db, { enableFuzz: false });

const createdUsers: string[] = [];
const createdSenses: string[] = [];
const createdLexicalItems: string[] = [];

// Fechas fijas UTC con hora local de America/Bogota (UTC-5) sin cruzar día:
const MON_8 = '2026-12-21T13:00:00.000Z'; // lun 08:00 local
const MON_21 = '2026-12-22T02:00:00.000Z'; // lun 21:00 local (martes UTC)
const TUE_8 = '2026-12-22T13:00:00.000Z'; // mar 08:00 local
const WED_8 = '2026-12-23T13:00:00.000Z';
const THU_8 = '2026-12-24T13:00:00.000Z';
const FRI_8 = '2026-12-25T13:00:00.000Z';
const SAT_8 = '2026-12-26T13:00:00.000Z';
const SUN_8 = '2026-12-27T13:00:00.000Z';

async function createLearnerUser(): Promise<string> {
  const id = randomUUID();
  await db.execute(
    sql`INSERT INTO identity.users (id, email, email_verified, display_name, created_at)
        VALUES (${id}, ${`qa201-${id.slice(0, 8)}@example.test`}, now(), 'QA 201', now())`,
  );
  createdUsers.push(id);
  return id;
}

async function createSense(): Promise<string> {
  const lexicalItemId = randomUUID();
  const senseId = randomUUID();
  await db.execute(
    sql`INSERT INTO content.lexical_items (id, lemma, kind) VALUES (${lexicalItemId}, ${`qa201-${senseId.slice(0, 8)}`}, 'word')`,
  );
  await db.execute(
    sql`INSERT INTO content.lexical_senses (id, lexical_item_id, definition)
        VALUES (${senseId}, ${lexicalItemId}, 'qa201 test definition')`,
  );
  createdLexicalItems.push(lexicalItemId);
  createdSenses.push(senseId);
  return senseId;
}

type Family = 'recognition' | 'cued_recall' | 'production' | 'free_production';

interface AttemptOptions {
  family: Family;
  correct?: boolean;
  latencyMs?: number;
  secondAttempt?: boolean;
  minorErrorAccepted?: boolean;
  detected?: boolean;
  occurredAt?: string;
  attemptId?: string;
  activityType?: string;
}

function attemptInput(
  learnerId: string,
  learnerItemId: string,
  options: AttemptOptions,
): Parameters<typeof learner.recordAttempt>[1] {
  return {
    attemptId: options.attemptId ?? randomUUID(),
    learnerItemId,
    activityType: options.activityType ?? options.family,
    family: options.family,
    examPart: 'RUE1',
    subskillCodes: ['RUE1.PHRV'],
    verb: 'answered',
    response: { text: 'qa201 response' },
    occurredAt: options.occurredAt ?? MON_8,
    result: {
      correct: options.correct ?? true,
      latencyMs: options.latencyMs ?? 5_000,
      secondAttempt: options.secondAttempt ?? false,
      minorErrorAccepted: options.minorErrorAccepted ?? false,
      ...(options.family === 'free_production' ? { detected: options.detected ?? true } : {}),
    },
  };
}

async function attempt(
  learnerId: string,
  learnerItemId: string,
  options: AttemptOptions,
) {
  return learner.recordAttempt(learnerId, attemptInput(learnerId, learnerItemId, options));
}

async function counts(learnerId: string): Promise<{ attempts: number; reviewLogs: number }> {
  const { rows } = await pool.query<{ attempts: string; review_logs: string }>(
    `select (select count(*) from learner.attempts where learner_id = $1)::text as attempts,
            (select count(*) from learner.review_logs rl
               join learner.attempts a on a.id = rl.attempt_id
              where a.learner_id = $1)::text as review_logs`,
    [learnerId],
  );
  return {
    attempts: Number(rows[0]?.attempts ?? 0),
    reviewLogs: Number(rows[0]?.review_logs ?? 0),
  };
}

function withoutCardId(card: StoredFsrsCard | null): Record<string, unknown> | null {
  if (!card) return null;
  const rest = { ...card } as Record<string, unknown>;
  delete rest.cardId;
  return rest;
}

async function reviewCounts(learnerId: string): Promise<number> {
  return (await counts(learnerId)).reviewLogs;
}

beforeAll(async () => {
  await acquireR1Lock();
});

afterAll(async () => {
  for (const userId of createdUsers) {
    await pool.query('delete from identity.users where id = $1', [userId]);
  }
  for (const senseId of createdSenses) {
    await pool.query('delete from content.lexical_senses where id = $1', [senseId]);
  }
  for (const itemId of createdLexicalItems) {
    await pool.query('delete from content.lexical_items where id = $1', [itemId]);
  }
  await releaseR1Lock();
  await closeR1Pool();
});

describe('H-201 · recordAttempt con BD real: idempotencia, RN-61, versiones', () => {
  it('dos éxitos el mismo día local no avanzan; el segundo día pasa a recognized y crea la productiva que vence ese día', async () => {
    const learnerId = await createLearnerUser();
    const senseId = await createSense();
    const seeded = await learner.seedCapturedItem(learnerId, {
      senseId,
      now: new Date(MON_8),
    });
    expect(seeded.item.masteryState).toBe('captured');
    const firstEncounter = await learner.completeFirstEncounter(learnerId, seeded.item.id, {
      now: new Date(MON_8),
    });
    expect(firstEncounter.item.masteryState).toBe('noticed');
    const itemId = seeded.item.id;
    const receptiveBefore = firstEncounter.item.receptiveFsrs;

    // Día 1 (lunes 08:00 local): éxito recognition → noticed, 1 día de avance.
    const a1 = await attempt(learnerId, itemId, {
      family: 'recognition',
      occurredAt: MON_8,
    });
    expect(a1).toMatchObject({
      duplicate: false,
      pendingEvaluation: false,
      grade: 'good',
      track: 'receptive',
      stateBefore: 'noticed',
      stateAfter: 'noticed',
      stateChanged: false,
    });
    expect(a1.item.advanceDays).toEqual(['2026-12-21']);
    expect(a1.item.productiveFsrs, 'aún no hay tarjeta productiva').toBeNull();
    expect(a1.item.receptiveFsrs, 'la receptiva cambia').not.toEqual(receptiveBefore);
    expect(a1.attempt.result).toMatchObject({
      correct: true,
      grade: 'good',
      latencyMs: 5_000,
      pendingEvaluation: false,
      mappingVersion: 'map-v1',
    });
    expect(a1.reviewLog).toMatchObject({
      attemptId: a1.attemptId,
      track: 'receptive',
      grade: 'good',
      stateBefore: 'noticed',
      stateAfter: 'noticed',
      mappingVersion: 'map-v1',
      paramsVersion: 'fsrs-params-v1',
      fsrsLibVersion: '6.0.1',
      reviewedAt: MON_8,
    });

    // Lunes 21:00 local (martes 02:00 UTC): mismo día local → no suma.
    const a2 = await attempt(learnerId, itemId, {
      family: 'recognition',
      occurredAt: MON_21,
    });
    expect(a2.stateAfter).toBe('noticed');
    expect(a2.item.advanceDays).toEqual(['2026-12-21']);
    expect(a2.item.productiveFsrs).toBeNull();

    // Martes 08:00 local: segundo día local distinto → recognized + productiva nueva.
    const a3 = await attempt(learnerId, itemId, {
      family: 'recognition',
      occurredAt: TUE_8,
    });
    expect(a3).toMatchObject({
      grade: 'good',
      track: 'receptive',
      stateBefore: 'noticed',
      stateAfter: 'recognized',
      stateChanged: true,
    });
    expect(a3.item.advanceDays, 'cambio de estado vacía el avance').toEqual([]);
    expect(a3.item.consecutiveAgain).toEqual({ receptive: 0, productive: 0 });
    expect(a3.item.productiveFsrs, 'tarjeta productiva nueva').not.toBeNull();
    expect(a3.item.productiveFsrs).toMatchObject({
      dueAt: TUE_8,
      lastReviewAt: null,
      reps: 0,
      lapses: 0,
      stability: 0,
      difficulty: 0,
    });
    expect(a3.item.productiveFsrs?.cardId).toBe(`${itemId}:productive`);

    // BD: 3 Attempt y 3 ReviewLog (1:1); versiones en todas las filas.
    expect(await counts(learnerId)).toEqual({ attempts: 3, reviewLogs: 3 });
    const versions = await pool.query<{ m: string; p: string; l: string }>(
      `select distinct rl.mapping_version as m, rl.params_version as p, rl.fsrs_lib_version as l
         from learner.review_logs rl
         join learner.attempts a on a.id = rl.attempt_id
        where a.learner_id = $1`,
      [learnerId],
    );
    expect(versions.rows).toEqual([{ m: 'map-v1', p: 'fsrs-params-v1', l: '6.0.1' }]);

    // Idempotencia real: reenviar el intento a3 con el MISMO id no duplica ni reprograma.
    const beforeRepeat = await learner.getLearnerItem(learnerId, itemId);
    const repeat = await learner.recordAttempt(learnerId, {
      ...attemptInput(learnerId, itemId, { family: 'recognition', occurredAt: TUE_8 }),
      attemptId: a3.attemptId,
    });
    expect(repeat.duplicate).toBe(true);
    expect(repeat.grade).toBe('good');
    expect(repeat.stateBefore).toBe('noticed');
    expect(repeat.stateAfter).toBe('recognized');
    expect(repeat.item).toEqual(beforeRepeat);
    expect(await counts(learnerId)).toEqual({ attempts: 3, reviewLogs: 3 });

    // Otro aprendiz con el mismo id de intento → attempt_conflict, sin tocar nada.
    const otherLearner = await createLearnerUser();
    const otherSense = await createSense();
    const otherSeed = await learner.seedRecognizedFromPlacement(otherLearner, [otherSense], {
      now: new Date(TUE_8),
    });
    const otherItemId = otherSeed.createdIds[0] as string;
    await expect(
      learner.recordAttempt(otherLearner, {
        ...attemptInput(otherLearner, otherItemId, { family: 'cued_recall' }),
        attemptId: a3.attemptId,
      }),
    ).rejects.toMatchObject({ name: 'LearnerRuleError', code: 'attempt_conflict' });
    expect(await counts(otherLearner)).toEqual({ attempts: 0, reviewLogs: 0 });

    // getAttempt devuelve el intento con su ReviewLog; listAttempts los ordena.
    const stored = await learner.getAttempt(learnerId, a3.attemptId);
    expect(stored?.attempt.id).toBe(a3.attemptId);
    expect(stored?.reviewLog?.grade).toBe('good');
    const listed = await learner.listAttempts(learnerId);
    expect(listed.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([a1.attemptId, a2.attemptId, a3.attemptId]),
    );
  });

  it('reconocimiento solo toca la receptiva (RN-04) y hard no suma ni reinicia el avance', async () => {
    const learnerId = await createLearnerUser();
    const senseId = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
      now: new Date(MON_8),
    });
    const itemId = seeded.createdIds[0] as string;
    const initial = await learner.getLearnerItem(learnerId, itemId);
    if (!initial) throw new Error('ítem no creado');
    expect(initial.masteryState).toBe('recognized');
    const productiveAtStart = initial.productiveFsrs;
    expect(productiveAtStart).not.toBeNull();

    // Tres días seguidos de recognition correcto: sigue recognized y la productiva no cambia.
    const a1 = await attempt(learnerId, itemId, { family: 'recognition', occurredAt: MON_8 });
    const a2 = await attempt(learnerId, itemId, { family: 'recognition', occurredAt: TUE_8 });
    const a3 = await attempt(learnerId, itemId, { family: 'recognition', occurredAt: WED_8 });
    for (const result of [a1, a2, a3]) {
      expect(result).toMatchObject({
        grade: 'good',
        track: 'receptive',
        stateBefore: 'recognized',
        stateAfter: 'recognized',
        stateChanged: false,
      });
      expect(result.item.masteryState).toBe('recognized');
      expect(result.item.productiveFsrs, 'la productiva no cambia con recognition').toEqual(
        productiveAtStart,
      );
      expect(result.item.advanceDays, 'recognition no suma avance de cued_recall').toEqual([]);
    }
    expect(a1.item.receptiveFsrs).not.toEqual(initial.receptiveFsrs);
    expect(a3.item.receptiveFsrs).not.toEqual(a1.item.receptiveFsrs);

    // Un día de avance en cued_recall; luego hard: no suma ni reinicia.
    const c1 = await attempt(learnerId, itemId, {
      family: 'cued_recall',
      occurredAt: WED_8,
      latencyMs: 5_000,
    });
    expect(c1.stateAfter).toBe('recognized');
    expect(c1.item.advanceDays).toEqual(['2026-12-23']);
    expect(c1.grade).toBe('good');

    const hard = await attempt(learnerId, itemId, {
      family: 'cued_recall',
      occurredAt: THU_8,
      correct: true,
      secondAttempt: true,
    });
    expect(hard.grade).toBe('hard');
    expect(hard.stateAfter).toBe('recognized');
    expect(hard.item.advanceDays, 'hard no suma ni reinicia el avance').toEqual(['2026-12-23']);

    // Lento (> 20 s en cued_recall) → hard; el día siguiente (distinto) sí avanza.
    const slow = await attempt(learnerId, itemId, {
      family: 'cued_recall',
      occurredAt: THU_8,
      latencyMs: 20_001,
    });
    expect(slow.grade).toBe('hard');
    expect(slow.item.advanceDays).toEqual(['2026-12-23']);

    const goodNextDay = await attempt(learnerId, itemId, {
      family: 'cued_recall',
      occurredAt: FRI_8,
      latencyMs: 5_000,
    });
    expect(goodNextDay.grade).toBe('good');
    expect(goodNextDay.stateBefore).toBe('recognized');
    expect(goodNextDay.stateAfter).toBe('produced_cued');
    expect(goodNextDay.item.advanceDays).toEqual([]);
    expect(goodNextDay.item.productiveFsrs).not.toEqual(c1.item.productiveFsrs);
    // La receptiva no cambia al practicar la productiva.
    expect(goodNextDay.item.receptiveFsrs).toEqual(c1.item.receptiveFsrs);
  });
});

describe('H-201 · pending_evaluation y repeticiones (RN-63)', () => {
  it('pending_evaluation guarda el intento sin ReviewLog ni FSRS/estado; solo production/free_production', async () => {
    const learnerId = await createLearnerUser();
    const senseId = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
      now: new Date(MON_8),
    });
    const itemId = seeded.createdIds[0] as string;

    // recognized → produced_cued con dos días de cued_recall.
    await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
    const promoted = await attempt(learnerId, itemId, {
      family: 'cued_recall',
      occurredAt: TUE_8,
    });
    expect(promoted.stateAfter).toBe('produced_cued');

    const before = await learner.getLearnerItem(learnerId, itemId);
    if (!before) throw new Error('ítem perdido');
    const beforeCounts = await counts(learnerId);

    const pending = await learner.recordAttempt(learnerId, {
      attemptId: randomUUID(),
      learnerItemId: itemId,
      activityType: 'write_definition',
      family: 'production',
      examPart: 'RUE4',
      subskillCodes: ['RUE4.REG'],
      response: { text: 'una producción abierta sin corregir' },
      occurredAt: WED_8,
      pendingEvaluation: true,
    });
    expect(pending).toMatchObject({
      duplicate: false,
      pendingEvaluation: true,
      grade: null,
      track: 'productive',
      stateBefore: 'produced_cued',
      stateAfter: 'produced_cued',
      stateChanged: false,
      reviewLog: null,
    });
    expect(pending.attempt.result, 'result canónico del intento pendiente').toEqual({
      pendingEvaluation: true,
    });
    expect(pending.item, 'el ítem no cambia').toEqual(before);
    expect(await counts(learnerId)).toEqual({
      attempts: beforeCounts.attempts + 1,
      reviewLogs: beforeCounts.reviewLogs,
    });
    expect(await learner.listPendingEvaluationItemIds(learnerId)).toEqual([itemId]);
    expect(await reviewCounts(learnerId)).toBe(beforeCounts.reviewLogs);

    // Reenviar el pendiente con el mismo id → duplicate, sin duplicar Attempt.
    const pendingAgain = await learner.recordAttempt(learnerId, {
      attemptId: pending.attemptId,
      learnerItemId: itemId,
      activityType: 'write_definition',
      family: 'production',
      examPart: 'RUE4',
      subskillCodes: ['RUE4.REG'],
      response: { text: 'otra vez' },
      occurredAt: WED_8,
      pendingEvaluation: true,
    });
    expect(pendingAgain.duplicate).toBe(true);
    expect(await counts(learnerId)).toEqual({
      attempts: beforeCounts.attempts + 1,
      reviewLogs: beforeCounts.reviewLogs,
    });

    // Determinista (recognition) no admite pending: invalid_attempt.
    await expect(
      learner.recordAttempt(learnerId, {
        attemptId: randomUUID(),
        learnerItemId: itemId,
        activityType: 'multiple_choice',
        family: 'recognition',
        examPart: 'RUE1',
        subskillCodes: ['RUE1.PHRV'],
        response: { selected: 0 },
        occurredAt: WED_8,
        pendingEvaluation: true,
      }),
    ).rejects.toMatchObject({ name: 'LearnerRuleError', code: 'invalid_attempt' });
    expect((await counts(learnerId)).attempts).toBe(beforeCounts.attempts + 1);
    expect(pending.item.masteryState).toBe('produced_cued');
  });

  it('RN-63: transferred puede volver a produced_free con dos fallos productivos; la evidencia y la racha se conservan', async () => {
    const learnerId = await createLearnerUser();
    const senseId = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
      now: new Date(MON_8),
    });
    const itemId = seeded.createdIds[0] as string;

    // recognized → produced_cued (cued_recall en dos días).
    await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
    await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: TUE_8 });
    // produced_cued → produced_free (production en dos días; lento para que sea good).
    await attempt(learnerId, itemId, {
      family: 'production',
      occurredAt: WED_8,
      latencyMs: 12_000,
    });
    const toFree = await attempt(learnerId, itemId, {
      family: 'production',
      occurredAt: THU_8,
      latencyMs: 12_000,
    });
    expect(toFree.stateAfter).toBe('produced_free');

    // free_production con detección → transferred (good, sin umbrales).
    const transferred = await attempt(learnerId, itemId, {
      family: 'free_production',
      occurredAt: FRI_8,
      detected: true,
    });
    expect(transferred).toMatchObject({
      grade: 'good',
      track: 'productive',
      stateBefore: 'produced_free',
      stateAfter: 'transferred',
      stateChanged: true,
    });
    expect(transferred.item.advanceDays).toEqual([]);
    expect(transferred.attempt.result).toMatchObject({
      correct: true,
      detected: true,
      grade: 'good',
    });

    // Un fallo productivo no baja: transferred sigue, racha 1.
    const firstAgain = await attempt(learnerId, itemId, {
      family: 'production',
      occurredAt: SAT_8,
      correct: false,
    });
    expect(firstAgain.grade).toBe('again');
    expect(firstAgain.stateAfter).toBe('transferred');
    expect(firstAgain.item.consecutiveAgain.productive).toBe(1);
    expect(firstAgain.item.advanceDays).toEqual([]);

    // Segundo fallo productivo seguido → produced_free, racha a 0.
    const secondAgain = await attempt(learnerId, itemId, {
      family: 'production',
      occurredAt: SUN_8,
      correct: false,
    });
    expect(secondAgain.grade).toBe('again');
    expect(secondAgain.stateBefore).toBe('transferred');
    expect(secondAgain.stateAfter).toBe('produced_free');
    expect(secondAgain.stateChanged).toBe(true);
    expect(secondAgain.item.consecutiveAgain.productive).toBe(0);
    expect(secondAgain.item.advanceDays).toEqual([]);

    // La evidencia de transferencia (ReviewLog) sigue en el historial.
    const logs = await learner.listReviewLogs(learnerId, { itemId });
    const transferLog = logs.find(
      (log) => log.stateBefore === 'produced_free' && log.stateAfter === 'transferred',
    );
    expect(transferLog, 'ReviewLog de la detección de transferencia').toBeDefined();
    expect(transferLog?.grade).toBe('good');
  });
});

describe('H-201 · misma secuencia en dos ítems idénticos y cableado FSRS', () => {
  it('14 intentos idénticos con fuzz off → mismo estado y mismas tarjetas; fsrs_after = revisar fsrs_before con map-v1', async () => {
    const learnerId = await createLearnerUser();
    const senseA = await createSense();
    const senseB = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseB], {
      now: new Date(MON_8),
    });
    expect(seeded.createdIds).toHaveLength(2);
    const [itemA, itemB] = seeded.createdIds as [string, string];

    // Secuencia de 14 intentos (familias válidas en cada estado) con fechas fijas.
    const sequence: AttemptOptions[] = [
      { family: 'cued_recall', occurredAt: MON_8, latencyMs: 5_000 }, // recognized, avance 1
      { family: 'cued_recall', occurredAt: TUE_8, latencyMs: 5_000 }, // → produced_cued
      { family: 'recognition', occurredAt: TUE_8, latencyMs: 5_000 }, // solo receptiva
      { family: 'production', occurredAt: TUE_8, latencyMs: 3_000 }, // easy rápido
      { family: 'production', occurredAt: WED_8, latencyMs: 12_000 }, // → produced_free
      { family: 'recognition', occurredAt: WED_8, latencyMs: 5_000, secondAttempt: true }, // hard
      { family: 'production', occurredAt: THU_8, latencyMs: 12_000, correct: false }, // again
      { family: 'free_production', occurredAt: THU_8, detected: true }, // → transferred
      { family: 'production', occurredAt: FRI_8, latencyMs: 12_000 }, // good
      { family: 'production', occurredAt: FRI_8, correct: false }, // again 1
      { family: 'production', occurredAt: SAT_8, correct: false }, // again 2 → produced_free
      { family: 'production', occurredAt: SAT_8, latencyMs: 12_000 }, // good (no avanza)
      { family: 'production', occurredAt: SUN_8, correct: false }, // again 1
      { family: 'production', occurredAt: SUN_8, correct: false }, // again 2 → produced_cued
    ];

    const resultsA = [];
    const resultsB = [];
    for (const step of sequence) {
      resultsA.push(await attempt(learnerId, itemA, step));
      resultsB.push(await attempt(learnerId, itemB, step));
    }

    // Mismo estado, avance, rachas, tarjetas (sin cardId) y notas en cada paso.
    for (const [index, a] of resultsA.entries()) {
      const b = resultsB[index];
      expect(b, `paso ${index + 1}: resultado`).toBeDefined();
      expect(a.grade).toBe(b?.grade);
      expect(a.stateBefore).toBe(b?.stateBefore);
      expect(a.stateAfter).toBe(b?.stateAfter);
      expect(a.track).toBe(b?.track);
      expect(a.item.masteryState).toBe(b?.item.masteryState);
      expect(a.item.advanceDays).toEqual(b?.item.advanceDays);
      expect(a.item.consecutiveAgain).toEqual(b?.item.consecutiveAgain);
      expect(withoutCardId(a.item.receptiveFsrs)).toEqual(withoutCardId(b?.item.receptiveFsrs ?? null));
      expect(withoutCardId(a.item.productiveFsrs)).toEqual(
        withoutCardId(b?.item.productiveFsrs ?? null),
      );
      // La nota del servidor coincide con map-v1 (salvo free_production, que es good).
      if (stepFamily(sequence[index]) !== 'free_production') {
        const expectedGrade = mapAttemptToGrade(
          stepFamily(sequence[index]) as 'recognition' | 'cued_recall' | 'production',
          {
            correct: sequence[index]?.correct ?? true,
            latencyMs: sequence[index]?.latencyMs,
            secondAttempt: sequence[index]?.secondAttempt,
            minorErrorAccepted: sequence[index]?.minorErrorAccepted,
          },
        );
        expect(a.grade, `paso ${index + 1}: map-v1`).toBe(expectedGrade);
      }
    }
    // Comprobaciones concretas de la secuencia.
    expect(resultsA[3]?.grade).toBe('easy'); // producción rápida (< 8 s)
    expect(resultsA[5]?.grade).toBe('hard'); // 2.º intento
    expect(resultsA[6]?.grade).toBe('again');
    expect(resultsA[7]?.stateAfter).toBe('transferred');
    expect(resultsA[10]?.stateAfter).toBe('produced_free'); // RN-63
    expect(resultsA[13]?.stateAfter).toBe('produced_cued'); // RN-62
    const finalA = await learner.getLearnerItem(learnerId, itemA);
    const finalB = await learner.getLearnerItem(learnerId, itemB);
    expect(finalA?.masteryState).toBe('produced_cued');
    expect(withoutCardId(finalA?.receptiveFsrs ?? null)).toEqual(
      withoutCardId(finalB?.receptiveFsrs ?? null),
    );
    expect(withoutCardId(finalA?.productiveFsrs ?? null)).toEqual(
      withoutCardId(finalB?.productiveFsrs ?? null),
    );

    // Cableado FSRS: cada fsrs_after = revisar fsrs_before con la nota y reviewedAt.
    const logs = await learner.listReviewLogs(learnerId);
    expect(logs).toHaveLength(sequence.length * 2);
    for (const log of logs) {
      expect(log.fsrsBefore, `${log.attemptId}: fsrs_before no nulo`).not.toBeNull();
      const recomputed = await reviewFsrsCard(
        log.fsrsBefore as StoredFsrsCard,
        log.grade,
        new Date(log.reviewedAt),
        { enableFuzz: false },
      );
      expect(log.fsrsAfter, `${log.attemptId}: fsrs_after reproducible`).toEqual(recomputed);
      expect(log.mappingVersion).toBe('map-v1');
      expect(log.paramsVersion).toBe('fsrs-params-v1');
      expect(log.fsrsLibVersion).toBe('6.0.1');
    }
  });

  it('§3.3 alsoReviewReceptive: con ambas pistas vencidas la receptiva se revisa con la misma nota con tope good', async () => {
    // Dos ítems idénticos: A con alsoReviewReceptive, B sin él.
    const learnerId = await createLearnerUser();
    const senseA = await createSense();
    const senseB = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseA, senseB], {
      now: new Date(MON_8),
    });
    const [itemA, itemB] = seeded.createdIds as [string, string];
    const DEC29 = '2026-12-29T13:00:00.000Z'; // 2.º cued_recall (TUE_8) + 7 días: ambas vencen

    for (const itemId of [itemA, itemB]) {
      await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: MON_8 });
      await attempt(learnerId, itemId, { family: 'cued_recall', occurredAt: TUE_8 });
    }
    const beforeA = await learner.getLearnerItem(learnerId, itemA);
    const beforeB = await learner.getLearnerItem(learnerId, itemB);
    if (!beforeA?.receptiveFsrs || !beforeA.productiveFsrs || !beforeB?.receptiveFsrs || !beforeB.productiveFsrs) {
      throw new Error('faltan tarjetas antes del intento');
    }
    // Producción rápida (< 8 s) → easy; con alsoReviewReceptive la receptiva se revisa con good.
    const easyInput = attemptInput(learnerId, itemA, {
      family: 'production',
      occurredAt: DEC29,
      latencyMs: 3_000,
    });
    const outcomeA = await learner.recordAttempt(learnerId, {
      ...easyInput,
      alsoReviewReceptive: true,
    });
    const outcomeB = await attempt(learnerId, itemB, {
      family: 'production',
      occurredAt: DEC29,
      latencyMs: 3_000,
    });

    expect(outcomeA.grade, 'producción rápida → easy').toBe('easy');
    expect(outcomeB.grade).toBe('easy');
    expect(outcomeA.attempt.result).toMatchObject({ grade: 'easy', secondAttempt: false });
    expect(outcomeA.reviewLog).toMatchObject({
      track: 'productive',
      grade: 'easy',
      stateBefore: 'produced_cued',
      stateAfter: 'produced_cued',
    });
    const expectedProductive = await reviewFsrsCard(
      beforeA.productiveFsrs,
      'easy',
      new Date(DEC29),
      { enableFuzz: false },
    );
    expect(outcomeA.item.productiveFsrs, 'la productiva se revisa con easy').toEqual(expectedProductive);
    const expectedReceptiveCapped = await reviewFsrsCard(
      beforeA.receptiveFsrs,
      'good',
      new Date(DEC29),
      { enableFuzz: false },
    );
    expect(
      outcomeA.item.receptiveFsrs,
      'la receptiva se revisa con la misma nota con tope good',
    ).toEqual(expectedReceptiveCapped);
    expect(outcomeA.item.receptiveFsrs).not.toEqual(beforeA.receptiveFsrs);
    expect(outcomeA.item.receptiveFsrs, 'no se aplica easy a la receptiva').not.toEqual(
      await reviewFsrsCard(beforeA.receptiveFsrs, 'easy', new Date(DEC29), { enableFuzz: false }),
    );

    // Sin el flag (B), la receptiva no cambia y la productiva sí.
    expect(outcomeB.item.receptiveFsrs, 'sin flag la receptiva queda igual').toEqual(
      beforeB.receptiveFsrs,
    );
    expect(outcomeB.item.productiveFsrs).toEqual(
      await reviewFsrsCard(beforeB.productiveFsrs, 'easy', new Date(DEC29), { enableFuzz: false }),
    );

    // El ReviewLog es 1:1 con el intento (solo la pista productiva).
    expect(await counts(learnerId)).toEqual({ attempts: 6, reviewLogs: 6 });
  });

  it('un intento con estado incompatible falla con invalid_state_transition sin escribir nada', async () => {
    const learnerId = await createLearnerUser();
    const senseId = await createSense();
    const seeded = await learner.seedRecognizedFromPlacement(learnerId, [senseId], {
      now: new Date(MON_8),
    });
    const itemId = seeded.createdIds[0] as string;
    // recognized no admite production (solo recognition | cued_recall).
    await expect(
      attempt(learnerId, itemId, { family: 'production', occurredAt: MON_8 }),
    ).rejects.toMatchObject({ name: 'LearnerRuleError', code: 'invalid_state_transition' });
    expect(await counts(learnerId)).toEqual({ attempts: 0, reviewLogs: 0 });

    // captured no se practica (H-207).
    const capturedSense = await createSense();
    const captured = await learner.seedCapturedItem(learnerId, {
      senseId: capturedSense,
      now: new Date(MON_8),
    });
    await expect(
      attempt(learnerId, captured.item.id, { family: 'recognition', occurredAt: MON_8 }),
    ).rejects.toMatchObject({ name: 'LearnerRuleError', code: 'item_not_practicable' });
    expect(await counts(learnerId)).toEqual({ attempts: 0, reviewLogs: 0 });
  });
});

function stepFamily(step: AttemptOptions | undefined): Family {
  if (!step) throw new Error('paso indefinido');
  return step.family;
}
