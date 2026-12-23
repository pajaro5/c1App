import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  acquireR1Lock,
  closeR1Pool,
  pool,
  restorePhaveBaseline,
  truncateSchemas,
} from './helpers';
import { createLearnerFor } from '../../../src/lib/server/modules/learner/infrastructure/composition';
import type { LearnerDb } from '../../../src/lib/server/modules/learner/infrastructure/db';
import * as learnerSchema from '../../../src/lib/server/modules/learner/infrastructure/schema';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import { LearnerRuleError } from '../../../src/lib/server/modules/learner/application/errors';
import { addMonthsToDate, localDateInTimezone } from '../../../src/lib/server/modules/learner/domain/dates';

/**
 * H-102 (dos pistas FSRS) y H-105 (perfil, metas, autoevaluación) verificados
 * desde el servicio público de `learner` contra la base de tests, con los
 * Gherkin de `docs/backlog-mvp.md`. Los tests internos de auth-dev cubren el
 * detalle; aquí se comprueba la historia de punta a punta sin dobles.
 *
 * Usa TEST_DATABASE_URL exclusivamente y trunca las tablas R1 entre tests.
 */

const db: LearnerDb = drizzle(pool, { schema: learnerSchema });
const learner = createLearnerFor(db, { enableFuzz: false });

const userId = randomUUID();
const userEmail = `qa-r1-learner-${userId.slice(0, 8)}@example.test`;
const actor: Actor = {
  userId,
  role: 'learner',
  capabilities: [],
  email: userEmail,
  displayName: 'QA R1 Learner',
};

async function seedLearnerUser(): Promise<void> {
  await pool.query(
    `insert into identity.users (id, email, display_name, status, created_at)
     values ($1, $2, $3, 'active', now())`,
    [userId, userEmail, actor.displayName],
  );
}

/** Inserta un LexicalItem + LexicalSense de prueba (definición sintética, sin banco). */
async function seedSense(): Promise<string> {
  const itemId = randomUUID();
  const senseId = randomUUID();
  const lemma = `qa-lemma-${itemId.slice(0, 8)}`;
  await pool.query(
    `insert into content.lexical_items (id, lemma, kind) values ($1, $2, 'phrasal_verb')`,
    [itemId, lemma],
  );
  await pool.query(
    `insert into content.lexical_senses (id, lexical_item_id, definition) values ($1, $2, $3)`,
    [senseId, itemId, 'QA synthetic definition for learner tests'],
  );
  return senseId;
}

function catchLearnerError(run: () => Promise<unknown>): Promise<LearnerRuleError | null> {
  return run().then(
    () => null,
    (error: unknown) => {
      if (error instanceof LearnerRuleError) return error;
      throw error;
    },
  );
}

beforeAll(async () => {
  await acquireR1Lock();
});

beforeEach(async () => {
  await truncateSchemas(['content', 'learner', 'assessment', 'identity']);
  await seedLearnerUser();
});

afterAll(async () => {
  try {
    await truncateSchemas(['content', 'learner', 'assessment', 'identity']);
  } finally {
    await closeR1Pool();
    // Deja la base de tests como la encontró el job (PHaVE importada).
    await restorePhaveBaseline();
  }
});

describe('H-102 · LearnerItem con dos pistas FSRS', () => {
  it('captured sin tarjetas → noticed con receptiva → recognized con productiva independiente', async () => {
    const senseId = await seedSense();
    const t1 = new Date('2026-12-23T15:00:00.000Z');

    // Siembra del núcleo: captured y sin tarjetas FSRS.
    const seeded = await learner.seedCapturedItem(userId, {
      senseId,
      origin: 'core',
      now: t1,
    });
    expect(seeded.created).toBe(true);
    expect(seeded.item.masteryState).toBe('captured');
    expect(seeded.item.receptiveFsrs).toBeNull();
    expect(seeded.item.productiveFsrs).toBeNull();
    expect(seeded.item.origin).toBe('core');

    // Primer encuentro: noticed con tarjeta receptiva; la productiva aún no nace.
    const noticed = await learner.completeFirstEncounter(userId, seeded.item.id, {
      now: new Date('2026-12-23T15:05:00.000Z'),
    });
    expect(noticed.transitioned).toBe(true);
    expect(noticed.item.masteryState).toBe('noticed');
    expect(noticed.item.receptiveFsrs).not.toBeNull();
    expect(noticed.item.productiveFsrs).toBeNull();
    expect(noticed.item.receptiveFsrs?.cardId).toContain(':receptive');

    // Día local 1: un éxito de reconocimiento no basta (RN-61: dos días distintos).
    const day1 = await learner.recordRecognitionSuccess(userId, seeded.item.id, {
      now: new Date('2026-12-23T16:00:00.000Z'),
      localDay: '2026-12-23',
    });
    expect(day1.masteryState).toBe('noticed');
    expect(day1.productiveFsrs).toBeNull();

    // Día local 2: noticed → recognized y nace la tarjeta productiva, nueva y
    // con vencimiento el mismo día; la receptiva sigue existiendo y es independiente.
    const day2At = new Date('2026-12-24T16:00:00.000Z');
    const day2 = await learner.recordRecognitionSuccess(userId, seeded.item.id, {
      now: day2At,
      localDay: '2026-12-24',
    });
    expect(day2.masteryState).toBe('recognized');
    expect(day2.receptiveFsrs).not.toBeNull();
    expect(day2.productiveFsrs).not.toBeNull();
    expect(day2.productiveFsrs?.cardId).toContain(':productive');
    expect(day2.productiveFsrs?.reps, 'tarjeta productiva nueva').toBe(0);
    expect(day2.productiveFsrs?.dueAt).toBe(day2At.toISOString());
    expect(day2.productiveFsrs?.cardId).not.toBe(day2.receptiveFsrs?.cardId);

    // La productiva no cambia con más reconocimiento (solo la pista productiva
    // hace subir desde recognized, RN-04); la receptiva sí se reprograma.
    const productiveBefore = day2.productiveFsrs;
    const receptiveBefore = day2.receptiveFsrs;
    const day3 = await learner.recordRecognitionSuccess(userId, seeded.item.id, {
      now: new Date('2026-12-28T16:00:00.000Z'),
      localDay: '2026-12-28',
    });
    expect(day3.masteryState, 'el reconocimiento no sube de recognized').toBe('recognized');
    expect(day3.productiveFsrs).toEqual(productiveBefore);
    expect(day3.receptiveFsrs).not.toEqual(receptiveBefore);

    // Persistido en BD: una sola fila para learner+sentido.
    const items = await learner.listLearnerItems(userId);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe(seeded.item.id);
    expect(items[0]?.masteryState).toBe('recognized');
  }, 60_000);

  it('la siembra por evaluación inicial crea recognized con origin placement, dos tarjetas e idempotencia', async () => {
    const senseA = await seedSense();
    const senseB = await seedSense();
    const now = new Date('2026-12-23T16:30:00.000Z');

    const first = await learner.seedRecognizedFromPlacement(userId, [senseA, senseB], { now });
    expect(first.createdIds).toHaveLength(2);
    expect(first.skippedSenseIds).toEqual([]);

    const items = await learner.listLearnerItems(userId);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.masteryState).toBe('recognized');
      expect(item.origin).toBe('placement');
      expect(item.receptiveFsrs?.cardId).toContain(':receptive');
      expect(item.productiveFsrs?.cardId).toContain(':productive');
      expect(item.productiveFsrs?.reps).toBe(0);
      expect(item.productiveFsrs?.dueAt).toBe(now.toISOString());
    }

    // Repetir la siembra no duplica nada.
    const second = await learner.seedRecognizedFromPlacement(userId, [senseA], { now });
    expect(second.createdIds).toEqual([]);
    expect(second.skippedSenseIds).toEqual([senseA]);
    expect(await learner.listLearnerItems(userId)).toHaveLength(2);
  }, 60_000);
});

describe('H-105 · perfil, metas y autoevaluación', () => {
  function allAnswers(value: number): Record<string, number> {
    const instrument = learner.getSelfAssessmentInstrument();
    return Object.fromEntries(instrument.descriptors.map((descriptor) => [descriptor.id, value]));
  }

  it('sin fecha de examen: horizonte de 12 meses y planHorizonEnd a 12 meses', async () => {
    const profile = await learner.saveProfile(actor, {
      examDate: null,
      sessionTargetMinutes: 20,
      interests: [],
      selfAssessmentAnswers: allAnswers(3),
    });
    expect(profile.exists).toBe(true);
    expect(profile.examDate).toBeNull();
    expect(profile.horizonMonths, 'horizonte configurado por defecto (RN-48)').toBe(12);
    expect(profile.sessionTargetMinutes).toBe(20);
    expect(profile.planHorizonEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const today = localDateInTimezone(new Date(), profile.timezone);
    expect(profile.planHorizonEnd, 'sin fecha: hoy + 12 meses').toBe(addMonthsToDate(today, 12));
  }, 60_000);

  it('los 10 descriptores dan un prior con peso bajo por destreza (sin nivel/banda/pass/fail en datos)', async () => {
    const profile = await learner.saveProfile(actor, {
      examDate: null,
      sessionTargetMinutes: 20,
      interests: ['work'],
      // "Quite well" (3) en B2 y C1 de cada destreza → prior C1 (182), σ 15, peso bajo.
      selfAssessmentAnswers: allAnswers(3),
    });
    expect(profile.selfAssessment).not.toBeNull();
    const priors = profile.selfAssessment?.priors;
    expect(priors).toBeDefined();
    expect(Object.keys(priors ?? {}).sort()).toEqual([
      'listening',
      'reading',
      'speaking',
      'use_of_english',
      'writing',
    ]);
    for (const [skill, prior] of Object.entries(priors ?? {})) {
      expect(prior, `prior de ${skill}`).toEqual({
        prior: 'c1',
        score: 182,
        sigma: 15,
        weight: 'low',
      });
    }
    // Solo se guardan las respuestas (1..4) y los priors; no hay nivel ni banda.
    const serialized = JSON.stringify(profile.selfAssessment);
    expect(serialized).not.toMatch(/\b(pass|fail|band|cefr|level)\b/i);

    // Con respuestas bajas (1: Not yet) el prior es B2 (162), también con peso bajo.
    const lowProfile = await learner.saveProfile(actor, {
      examDate: null,
      sessionTargetMinutes: 20,
      interests: [],
      selfAssessmentAnswers: allAnswers(1),
    });
    for (const prior of Object.values(lowProfile.selfAssessment?.priors ?? {})) {
      expect(prior).toMatchObject({ prior: 'b2', score: 162, sigma: 15, weight: 'low' });
    }
  }, 60_000);

  it('minutos diarios fuera de rango (3 o 90) fallan con minutes_out_of_range', async () => {
    const answers = allAnswers(3);
    for (const minutes of [3, 90]) {
      const error = await catchLearnerError(() =>
        learner.saveProfile(actor, {
          examDate: null,
          sessionTargetMinutes: minutes,
          interests: [],
          selfAssessmentAnswers: answers,
        }),
      );
      expect(error?.code, `minutos ${minutes}`).toBe('minutes_out_of_range');
    }
    // Nada se guardó con los intentos inválidos.
    const after = await learner.getProfile(actor);
    expect(after.exists).toBe(false);
  }, 60_000);

  it('una autoevaluación incompleta falla con missing_assessment y no guarda el perfil', async () => {
    const answers = allAnswers(3);
    const [firstKey] = Object.keys(answers);
    if (!firstKey) throw new Error('instrumento sin descriptores');
    delete answers[firstKey];

    const error = await catchLearnerError(() =>
      learner.saveProfile(actor, {
        examDate: null,
        sessionTargetMinutes: 20,
        interests: [],
        selfAssessmentAnswers: answers,
      }),
    );
    expect(error?.code).toBe('missing_assessment');
    expect((await learner.getProfile(actor)).exists).toBe(false);
  }, 60_000);

  it('cambiar metas después conserva la autoevaluación y actualiza fecha, minutos e intereses', async () => {
    const answers = allAnswers(3);
    const first = await learner.saveProfile(actor, {
      examDate: null,
      sessionTargetMinutes: 18,
      interests: [],
      selfAssessmentAnswers: answers,
    });
    const priorsBefore = first.selfAssessment?.priors;

    const futureDate = addMonthsToDate(localDateInTimezone(new Date(), 'America/Bogota'), 2);
    const updated = await learner.saveProfile(actor, {
      examDate: futureDate,
      sessionTargetMinutes: 35,
      interests: ['work', 'science'],
      // `?/goals` de Account no reenvía la autoevaluación.
    });

    expect(updated.examDate).toBe(futureDate);
    expect(updated.sessionTargetMinutes).toBe(35);
    expect(updated.interests).toEqual(['work', 'science']);
    expect(updated.selfAssessment?.priors).toEqual(priorsBefore);
    expect(updated.planHorizonEnd, 'con fecha de examen, el horizonte acaba en esa fecha').toBe(
      futureDate,
    );
    expect(updated.horizonMonths).toBe(12);

    // Una fecha pasada se rechaza en el servidor.
    const past = await catchLearnerError(() =>
      learner.saveProfile(actor, {
        examDate: '2020-01-01',
        sessionTargetMinutes: 20,
        interests: [],
      }),
    );
    expect(past?.code).toBe('exam_date_in_past');
  }, 60_000);
});
