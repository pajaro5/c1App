import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PHAVE_BAND_ADVANCE_RATIO,
  PHAVE_BAND_COUNT,
  QUEUE_MAX_NEW_ITEMS,
  QUEUE_REVIEW_TURN_SECONDS,
  buildDailyQueue,
  computeActiveBand,
  queuePracticeTrack,
  reviewBudgetSeconds,
  type DailyQueueInput,
  type QueueCatalogSense,
  type QueueItemInput,
} from '../../../src/lib/server/modules/planning/domain/queue';

/**
 * H-202 · cola diaria (srs.md §5.1–§5.3, RN-01, RN-64). Pruebas puras desde
 * fuera del módulo con el catálogo PHaVE real leído en runtime
 * (`docs/referencias/phave/phave-list-2014.json`): 150 verbos / 288 acepciones
 * (bandas 1–6). No se copian ítems ni claves.
 *
 * Cubre: tope del núcleo y PHaVE min(ritmo, mitad de los nuevos), RN-01, orden
 * rango/sense, banda activa y avance al 80 % (≥ ceil(0.8 × tamaño)), RN-64
 * (dos acepciones del mismo verbo no el mismo día; H-310/RN-100: la omitida
 * espera a que la anterior esté recognized+), sin nuevos
 * si no caben todos los vencidos y lo que sobra pasa sin penalizar, orden de
 * vencidos (menor retrievability, luego antigüedad, luego id), pista/familia
 * por estado (§3.3), `captured` y `pending_evaluation` excluidos, siembra de
 * hoy (`seededTodayItemIds`) y determinismo.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PHAVE_JSON = path.join(REPO_ROOT, 'docs', 'referencias', 'phave', 'phave-list-2014.json');

interface PhaveVerb {
  rank: number;
  band: number;
  verb: string;
  senses: Array<{ sense: number }>;
}

function buildCatalog(): QueueCatalogSense[] {
  const parsed = JSON.parse(fs.readFileSync(PHAVE_JSON, 'utf8')) as { verbs: PhaveVerb[] };
  const catalog: QueueCatalogSense[] = [];
  for (const verb of parsed.verbs) {
    for (const sense of verb.senses) {
      catalog.push({
        senseId: `sense-${verb.rank}-${sense.sense}`,
        lexicalItemId: `verb-${verb.rank}`,
        verb: verb.verb,
        displayVerb: verb.verb,
        lemma: verb.verb,
        rank: verb.rank,
        sense: sense.sense,
        band: verb.band,
        cardId: `PHV-${String(verb.rank).padStart(3, '0')}-${sense.sense}`,
        encounterStatus: 'unreviewed',
        hasEncounterCard: true,
        learnability: null,
      });
    }
  }
  return catalog;
}

const CATALOG = buildCatalog();
const DAY = '2026-12-23';

function item(overrides: Partial<QueueItemInput> & { id: string }): QueueItemInput {
  return {
    senseId: null,
    masteryState: 'noticed',
    receptiveDue: true,
    productiveDue: false,
    createdAt: '2026-12-20T13:00:00.000Z',
    origin: 'placement',
    retrievability: 0.9,
    ...overrides,
  };
}

function input(overrides: Partial<DailyQueueInput> = {}): DailyQueueInput {
  return {
    localDay: DAY,
    targetMinutes: 18,
    newItemsPerDay: 10,
    corePacePerDay: 4,
    items: [],
    pendingEvaluationItemIds: [],
    catalog: CATALOG,
    startBand: 1,
    seededTodayItemIds: [],
    ...overrides,
  };
}

function recognizedInBand(band: number, count: number): QueueItemInput[] {
  return CATALOG.filter((sense) => sense.band === band)
    .slice(0, count)
    .map((sense, index) =>
      item({
        id: `rec-${band}-${index}`,
        senseId: sense.senseId,
        masteryState: 'recognized',
        receptiveDue: false,
        productiveDue: false,
      }),
    );
}

describe('H-202 · tope del núcleo, orden rango/sense y banda activa', () => {
  it('con 10 nuevos y ritmo 4 entran como máximo 4 PHaVE de la banda activa, en orden de rango y acepción', () => {
    const queue = buildDailyQueue(input({ corePacePerDay: 4, newItemsPerDay: 10 }));
    expect(queue.review, 'sin vencidos no hay repaso').toEqual([]);
    expect(queue.newAllowed).toBe(true);
    expect(queue.activeBand).toBe(1);
    expect(queue.newItems).toHaveLength(4);
    expect(queue.newItems.length).toBeLessThanOrEqual(Math.floor(10 / 2));
    for (const candidate of queue.newItems) {
      expect(candidate.band).toBe(1);
      expect(candidate.newlySeeded).toBe(true);
      expect(candidate.learnerItemId).toBeNull();
      expect(candidate.estimatedSeconds).toBe(60);
    }
    // Orden rank, sense.
    const keys = queue.newItems.map((candidate) => candidate.rank * 100 + candidate.sense);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
    // RN-64 ya aplicado: como mucho una acepción por verbo hoy.
    expect(new Set(queue.newItems.map((candidate) => candidate.lexicalItemId)).size).toBe(
      queue.newItems.length,
    );
    expect(queue.counts).toEqual({ review: 0, new: 4, deferred: 0 });
  });

  it('PHaVE nunca supera la mitad de los nuevos: min(ritmo, mitad); RN-01 limita a 10 nuevos', () => {
    // Ritmo 10 con 10 nuevos → mitad = 5.
    const ten = buildDailyQueue(input({ corePacePerDay: 10, newItemsPerDay: 10 }));
    expect(ten.newItems).toHaveLength(5);
    // Límite de nuevos 6 con ritmo 10 → mitad = 3.
    const six = buildDailyQueue(input({ corePacePerDay: 10, newItemsPerDay: 6 }));
    expect(six.newItems).toHaveLength(3);
    // Límite 20 con ritmo 8 → RN-01 (10) y mitad (5) → 5.
    const twenty = buildDailyQueue(input({ corePacePerDay: 8, newItemsPerDay: 20 }));
    expect(twenty.newItems).toHaveLength(5);
    expect(twenty.newItems.length).toBeLessThanOrEqual(QUEUE_MAX_NEW_ITEMS);
    // Ritmo 1 → 1.
    const one = buildDailyQueue(input({ corePacePerDay: 1, newItemsPerDay: 10 }));
    expect(one.newItems).toHaveLength(1);
  });

  it('avance de banda: 80 % de recognized+ (ceil(0.8 × tamaño)) → banda 2; 31/39 no basta', () => {
    // Banda 1: 39 acepciones → ceil(31,2) = 32.
    expect(CATALOG.filter((sense) => sense.band === 1)).toHaveLength(39);
    const neededBand1 = Math.ceil(39 * PHAVE_BAND_ADVANCE_RATIO);
    expect(neededBand1).toBe(32);

    const below = recognizedInBand(1, 31);
    expect(
      computeActiveBand({ items: below, catalog: CATALOG, startBand: 1 }),
      '31/39 = 79,5 % no llega',
    ).toBe(1);
    const onlyNoticed = [
      ...below,
      item({ id: 'noticed-1', senseId: CATALOG.filter((s) => s.band === 1)[31]?.senseId ?? null }),
    ];
    expect(computeActiveBand({ items: onlyNoticed, catalog: CATALOG, startBand: 1 })).toBe(1);

    const atThreshold = recognizedInBand(1, 32);
    expect(computeActiveBand({ items: atThreshold, catalog: CATALOG, startBand: 1 })).toBe(2);

    // produced_cued/produced_free/transferred también cuentan como "recognized o más".
    const higher = recognizedInBand(1, 31);
    higher.push(
      item({
        id: 'higher-1',
        senseId: CATALOG.filter((s) => s.band === 1)[31]?.senseId ?? null,
        masteryState: 'transferred',
        receptiveDue: false,
        productiveDue: false,
      }),
    );
    expect(computeActiveBand({ items: higher, catalog: CATALOG, startBand: 1 })).toBe(2);

    // La cola usa la banda activa: con la banda 1 al 80 %, los nuevos son de la banda 2.
    const queue = buildDailyQueue(input({ items: atThreshold, corePacePerDay: 4 }));
    expect(queue.activeBand).toBe(2);
    expect(queue.bandStart).toBe(1);
    expect(queue.bandAdjusted).toBe(true);
    expect(queue.newItems).toHaveLength(4);
    expect(queue.newItems.every((candidate) => candidate.band === 2)).toBe(true);
    const keys = queue.newItems.map((candidate) => candidate.rank * 100 + candidate.sense);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
    expect(queue.newItems[0]?.rank).toBe(26); // primera acepción de la banda 2
  });

  it('cadena de bandas: si las bandas 1 y 2 están al 80 % pasa a la 3; tope en 6', () => {
    // Banda 2: 53 → ceil(42,4)=43.
    const items = [...recognizedInBand(1, 32), ...recognizedInBand(2, 43)];
    expect(computeActiveBand({ items, catalog: CATALOG, startBand: 1 })).toBe(3);
    // Banda 2 con una menos se queda en 2.
    const notYet = [...recognizedInBand(1, 32), ...recognizedInBand(2, 42)];
    expect(computeActiveBand({ items: notYet, catalog: CATALOG, startBand: 1 })).toBe(2);
    // Todas las bandas al 80 % → tope 6.
    const all = Array.from({ length: PHAVE_BAND_COUNT }, (_, index) => {
      const band = index + 1;
      const size = CATALOG.filter((sense) => sense.band === band).length;
      return recognizedInBand(band, Math.ceil(size * PHAVE_BAND_ADVANCE_RATIO));
    }).flat();
    expect(computeActiveBand({ items: all, catalog: CATALOG, startBand: 1 })).toBe(
      PHAVE_BAND_COUNT,
    );
    // startBand inicial (H-106) se respeta si la banda 1 no está al 80 %.
    expect(computeActiveBand({ items: [], catalog: CATALOG, startBand: 2 })).toBe(2);
  });

  it('RN-64 + RN-100: de dos acepciones seguidas del mismo verbo entra solo una ese día; la omitida espera a que la anterior esté recognized+', () => {
    // Primer verbo de la banda 1 con 2 acepciones.
    const band1 = CATALOG.filter((sense) => sense.band === 1);
    const verbId = band1[0]?.lexicalItemId;
    const sameVerb = band1.filter((sense) => sense.lexicalItemId === verbId);
    expect(sameVerb.length, 'verbo de la banda 1 con dos acepciones').toBeGreaterThanOrEqual(2);
    expect(sameVerb[0]?.rank).toBe(sameVerb[1]?.rank);

    const day1 = buildDailyQueue(input({ corePacePerDay: 4, newItemsPerDay: 10 }));
    const chosenFromVerb = day1.newItems.filter(
      (candidate) => candidate.lexicalItemId === verbId,
    );
    expect(chosenFromVerb, 'solo una acepción del mismo verbo el mismo día').toHaveLength(1);
    expect(chosenFromVerb[0]?.sense).toBe(sameVerb[0]?.sense);
    expect(day1.newItems).toHaveLength(4);
    expect(new Set(day1.newItems.map((candidate) => candidate.lexicalItemId)).size).toBe(4);

    // Día 2/3: las 4 de ayer se completaron (noticed), pero la acepción omitida
    // del mismo verbo NO entra: RN-100 exige que la anterior esté recognized+
    // (H-310). RN-64 sigue impidiendo dos acepciones nuevas del mismo verbo/día.
    const completed = day1.newItems.map((candidate, index) =>
      item({
        id: `done-${index}`,
        senseId: candidate.senseId,
        masteryState: 'noticed',
        origin: 'core',
        receptiveDue: false,
        productiveDue: false,
      }),
    );
    const day2 = buildDailyQueue(
      input({
        localDay: '2026-12-24',
        items: completed,
        corePacePerDay: 4,
        newItemsPerDay: 10,
        seededTodayItemIds: [],
      }),
    );
    const day3 = buildDailyQueue(
      input({
        localDay: '2026-12-25',
        items: completed,
        corePacePerDay: 4,
        newItemsPerDay: 10,
        seededTodayItemIds: [],
      }),
    );
    const skippedSense = sameVerb[1]?.senseId;
    const previousSense = sameVerb[0]?.senseId;
    expect(previousSense, 'acepción anterior del mismo verbo').toBeTruthy();
    expect(
      day2.newItems.some((candidate) => candidate.senseId === skippedSense),
      'RN-100: la omitida no entra mientras la anterior no esté recognized+',
    ).toBe(false);
    expect(
      day3.newItems.some((candidate) => candidate.senseId === skippedSense),
      'RN-100: sigue sin entrar en días posteriores si la anterior sigue noticed',
    ).toBe(false);
    // La anterior pasa a recognized (p. ej. tras practicarla): la omitida entra
    // en un día posterior; RN-64 ya no la bloquea porque no es el mismo día.
    const recognized = completed.map((entry) =>
      entry.senseId === previousSense
        ? { ...entry, masteryState: 'recognized' as const }
        : entry,
    );
    const day4 = buildDailyQueue(
      input({
        localDay: '2026-12-26',
        items: recognized,
        corePacePerDay: 4,
        newItemsPerDay: 10,
        seededTodayItemIds: [],
      }),
    );
    expect(
      day4.newItems.some((candidate) => candidate.senseId === skippedSense),
      'con la anterior recognized+, la omitida entra en un día posterior',
    ).toBe(true);

    expect(day2.newItems.length).toBeGreaterThan(0);
    expect(day2.firstEncounters, 'los nuevos del día son FirstEncounter').toHaveLength(4);
  });
});

describe('H-202 · presupuesto de repaso, vencidos y exclusión de pending/captured', () => {
  it('sin nuevos si no caben todos los vencidos: 40 vencidos de 15 s con T=18 (presupuesto 486 s) → 32 en cola, 8 diferidos, 0 nuevos', () => {
    expect(reviewBudgetSeconds(18)).toBe(486);
    expect(reviewBudgetSeconds(20)).toBe(540);
    expect(reviewBudgetSeconds(5)).toBe(135);
    // 40 ítems noticed con la receptiva vencida: recognition 15 s.
    expect(QUEUE_REVIEW_TURN_SECONDS.recognition).toBe(15);
    const due = Array.from({ length: 40 }, (_, index) =>
      item({
        id: `due-${String(index).padStart(2, '0')}`,
        senseId: CATALOG[index]?.senseId ?? null,
        masteryState: 'recognized',
        receptiveDue: true,
        productiveDue: false,
        retrievability: 0.9 - index * 0.01,
      }),
    );
    const queue = buildDailyQueue(input({ targetMinutes: 18, items: due }));
    expect(queue.reviewSeconds).toBeLessThanOrEqual(486);
    expect(queue.review).toHaveLength(32); // 32 × 15 = 480 ≤ 486; 33 × 15 = 495 > 486
    expect(queue.reviewSeconds).toBe(480);
    expect(queue.deferredReviewCount).toBe(8);
    expect(queue.newAllowed).toBe(false);
    expect(queue.newItems, 'si no caben los vencidos no entran nuevos').toEqual([]);
    expect(queue.counts).toEqual({ review: 32, new: 0, deferred: 8 });
    // Lo que no cabe queda para mañana sin penalizar: no se modifica nada del ítem.
    // Orden por menor retrievability: R = 0,90 - 0,01·i → primero los índices
    // más altos (39, 38, …); los 8 diferidos son los de menor antigüedad en la
    // cola (los que tienen mayor retrievability: índices 0..7).
    const reviewedIds = new Set(queue.review.map((turn) => turn.learnerItemId));
    expect(reviewedIds.has('due-39'), 'el de menor retrievability entra primero').toBe(true);
    expect(reviewedIds.has('due-00'), 'el de mayor retrievability queda diferido').toBe(false);
    expect(queue.review[0]?.learnerItemId).toBe('due-39');
    expect(due.filter((candidate) => !reviewedIds.has(candidate.id))).toHaveLength(8);
    expect(queue.review.map((turn) => turn.learnerItemId)).not.toContain('due-00');

    // Justo 32 vencidos: caben todos → sí entran nuevos (4).
    const exactlyFits = buildDailyQueue(input({ targetMinutes: 18, items: due.slice(0, 32) }));
    expect(exactlyFits.deferredReviewCount).toBe(0);
    expect(exactlyFits.newAllowed).toBe(true);
    expect(exactlyFits.newItems).toHaveLength(4);
    expect(exactlyFits.counts).toEqual({ review: 32, new: 4, deferred: 0 });
  });

  it('presupuesto por familia: 20 cued_recall (25 s) con T=18 → 19 en cola (475 s), 1 diferido', () => {
    const due = Array.from({ length: 20 }, (_, index) =>
      item({
        id: `cued-${String(index).padStart(2, '0')}`,
        senseId: CATALOG[index]?.senseId ?? null,
        masteryState: 'recognized',
        receptiveDue: false,
        productiveDue: true,
        retrievability: 1 - index * 0.01,
      }),
    );
    const queue = buildDailyQueue(input({ targetMinutes: 18, items: due }));
    expect(queue.review).toHaveLength(19); // 19 × 25 = 475; 20 × 25 = 500 > 486
    expect(queue.reviewSeconds).toBe(475);
    expect(queue.deferredReviewCount).toBe(1);
    expect(queue.newItems).toEqual([]);
  });

  it('ordena vencidos por menor retrievability, luego más antiguo, luego id; y elige pista/familia según estado (§3.3)', () => {
    const items = [
      item({ id: 'low', senseId: CATALOG[0]?.senseId ?? null, retrievability: 0.2 }),
      item({
        id: 'tie-b',
        senseId: CATALOG[1]?.senseId ?? null,
        retrievability: 0.5,
        createdAt: '2026-12-19T13:00:00.000Z',
      }),
      item({
        id: 'tie-a',
        senseId: CATALOG[2]?.senseId ?? null,
        retrievability: 0.5,
        createdAt: '2026-12-18T13:00:00.000Z',
      }),
      item({ id: 'high', senseId: CATALOG[3]?.senseId ?? null, retrievability: 0.95 }),
    ];
    const queue = buildDailyQueue(input({ items }));
    expect(queue.review.map((turn) => turn.learnerItemId)).toEqual(['low', 'tie-a', 'tie-b', 'high']);

    // recognized con ambas vencidas → productiva/cued_recall + alsoReviewReceptive.
    const both = item({
      id: 'both',
      senseId: CATALOG[0]?.senseId ?? null,
      masteryState: 'recognized',
      receptiveDue: true,
      productiveDue: true,
    });
    const bothQueue = buildDailyQueue(input({ items: [both] }));
    expect(bothQueue.review[0]).toMatchObject({
      track: 'productive',
      family: 'cued_recall',
      alsoReviewReceptive: true,
      dueTracks: ['receptive', 'productive'],
    });
    expect(bothQueue.review[0]?.estimatedSeconds).toBe(25);

    // noticed con ambas vencidas → receptiva/recognition, sin alsoReviewReceptive.
    const noticed = item({
      id: 'noticed',
      senseId: CATALOG[1]?.senseId ?? null,
      masteryState: 'noticed',
      receptiveDue: true,
      productiveDue: true,
    });
    const noticedQueue = buildDailyQueue(input({ items: [noticed] }));
    expect(noticedQueue.review[0]).toMatchObject({
      track: 'receptive',
      family: 'recognition',
      alsoReviewReceptive: false,
    });
    expect(queuePracticeTrack('recognized', { receptive: true, productive: false })).toBe('receptive');
    expect(queuePracticeTrack('produced_free', { receptive: false, productive: true })).toBe(
      'productive',
    );
    expect(queuePracticeTrack('captured', { receptive: true, productive: true })).toBeNull();

    // produced_free con productiva vencida → production (40 s, sin easy por umbral aquí).
    const free = item({
      id: 'free',
      senseId: CATALOG[4]?.senseId ?? null,
      masteryState: 'produced_free',
      receptiveDue: false,
      productiveDue: true,
    });
    expect(buildDailyQueue(input({ items: [free] })).review[0]).toMatchObject({
      track: 'productive',
      family: 'production',
      estimatedSeconds: 40,
    });
  });

  it('excluye pending_evaluation y sirve captured como FirstEncounter (H-207); pending no bloquea nuevos si el resto cabe', () => {
    const due = item({
      id: 'pending-item',
      senseId: CATALOG[0]?.senseId ?? null,
      masteryState: 'recognized',
      receptiveDue: false,
      productiveDue: true,
    });
    const captured = item({
      id: 'captured-core',
      senseId: CATALOG[1]?.senseId ?? null,
      masteryState: 'captured',
      origin: 'core',
      receptiveDue: false,
      productiveDue: false,
    });
    const pendingOnly = buildDailyQueue(
      input({ items: [due, captured], pendingEvaluationItemIds: ['pending-item'] }),
    );
    expect(pendingOnly.review, 'el intento pendiente excluye el ítem').toEqual([]);
    expect(pendingOnly.deferredReviewCount).toBe(0);
    expect(pendingOnly.newAllowed, 'no hay vencidos que no quepan').toBe(true);
    // H-207: el captured pendiente ocupa 1 de los 4 huecos como FirstEncounter;
    // los otros 3 huecos se siembran como nuevos.
    expect(pendingOnly.firstEncounters, 'captured-core entra como turno FE').toHaveLength(4);
    expect(
      pendingOnly.firstEncounters.some((candidate) => candidate.senseId === captured.senseId),
      'el captured ya existente se sirve como FirstEncounter',
    ).toBe(true);
    expect(
      pendingOnly.firstEncounters.some((candidate) => candidate.senseId === due.senseId),
      'un ítem con intento pendiente no se sirve como FirstEncounter',
    ).toBe(false);
    expect(pendingOnly.newItems, 'solo los 3 huecos restantes son nuevos').toHaveLength(3);
    expect(
      pendingOnly.newItems.some((candidate) => candidate.senseId === due.senseId),
      'un ítem con intento pendiente no se siembra como nuevo',
    ).toBe(false);
    expect(
      pendingOnly.newItems.some((candidate) => candidate.senseId === captured.senseId),
      'captured ya cubierto no se lista como nuevo (es FirstEncounter)',
    ).toBe(false);
  });

  it('siembra de hoy: los captured core de hoy se listan como nuevos de hoy (newlySeeded false) y consumen el tope', () => {
    // Dos acepciones de verbos distintos (RN-64: una por verbo y día).
    const band1 = CATALOG.filter((sense) => sense.band === 1);
    const firstByVerb = new Map<string, QueueCatalogSense>();
    for (const sense of band1) {
      if (!firstByVerb.has(sense.lexicalItemId)) firstByVerb.set(sense.lexicalItemId, sense);
    }
    const first = [...firstByVerb.values()].slice(0, 2);
    expect(new Set(first.map((sense) => sense.lexicalItemId)).size).toBe(2);
    const seededItems = first.map((sense, index) =>
      item({
        id: `today-${index}`,
        senseId: sense.senseId,
        masteryState: 'captured',
        origin: 'core',
        receptiveDue: false,
        productiveDue: false,
      }),
    );
    const queue = buildDailyQueue(
      input({
        corePacePerDay: 4,
        newItemsPerDay: 10,
        items: seededItems,
        seededTodayItemIds: seededItems.map((candidate) => candidate.id),
      }),
    );
    expect(queue.newItems).toHaveLength(4);
    const already = queue.newItems.filter((candidate) => candidate.newlySeeded === false);
    expect(already).toHaveLength(2);
    expect(already.map((candidate) => candidate.learnerItemId).sort()).toEqual(
      seededItems.map((candidate) => candidate.id).sort(),
    );
    // La siembra de hoy cubre esos sentidos: no se duplican.
    expect(new Set(queue.newItems.map((candidate) => candidate.senseId)).size).toBe(
      queue.newItems.length,
    );
    // RN-64 también con la siembra de hoy: si una de las sembradas es del verbo X,
    // no entra otra acepción de X ese día.
    expect(new Set(queue.newItems.map((candidate) => candidate.lexicalItemId)).size).toBe(
      queue.newItems.length,
    );
  });
});

describe('H-202 · determinismo de la cola', () => {
  it('mismas entradas → misma cola; el orden de items/catalog no cambia el resultado', () => {
    const due = Array.from({ length: 12 }, (_, index) =>
      item({
        id: `d-${String(index).padStart(2, '0')}`,
        senseId: CATALOG[index * 3]?.senseId ?? null,
        masteryState: index % 2 === 0 ? 'recognized' : 'noticed',
        receptiveDue: index % 2 === 1,
        productiveDue: index % 2 === 0,
        retrievability: 0.9 - index * 0.03,
        createdAt: `2026-12-${String(10 + index).padStart(2, '0')}T13:00:00.000Z`,
      }),
    );
    const base = input({ items: due, pendingEvaluationItemIds: ['d-03', 'd-07'] });
    const first = buildDailyQueue(base);
    const second = buildDailyQueue(base);
    expect(second).toEqual(first);
    const shuffled = buildDailyQueue({
      ...base,
      items: [...due].reverse(),
      catalog: [...CATALOG].reverse(),
      pendingEvaluationItemIds: ['d-07', 'd-03'],
    });
    expect(shuffled).toEqual(first);
    expect(first.review.every((turn) => turn.learnerItemId !== 'd-03')).toBe(true);
    expect(first.review.every((turn) => turn.learnerItemId !== 'd-07')).toBe(true);
    expect(first.newItems.length).toBeGreaterThan(0);
  });
});

describe('H-207 · FirstEncounter en la cola (RN-01, reported, cupo diario)', () => {
  /** Primeras `count` acepciones de la banda 1 de verbos distintos (orden rank/sense). */
  function distinctVerbSenses(count: number): QueueCatalogSense[] {
    const band1 = CATALOG.filter((sense) => sense.band === 1);
    const byVerb = new Map<string, QueueCatalogSense>();
    for (const sense of band1) {
      if (!byVerb.has(sense.lexicalItemId)) byVerb.set(sense.lexicalItemId, sense);
    }
    const picked = [...byVerb.values()].slice(0, count);
    expect(picked, `${count} acepciones de verbos distintos`).toHaveLength(count);
    return picked;
  }

  function capturedFrom(senses: QueueCatalogSense[]): QueueItemInput[] {
    return senses.map((sense, index) =>
      item({
        id: `captured-${index}`,
        senseId: sense.senseId,
        masteryState: 'captured',
        origin: 'core',
        receptiveDue: false,
        productiveDue: false,
      }),
    );
  }

  it('RN-01: con 5 captured entran 4 (orden rank/sense); con 4 hechos hoy no entra ninguno; el cupo es min(ritmo, mitad de nuevos)', () => {
    const picked = distinctVerbSenses(5);
    const items = capturedFrom(picked);
    const queue = buildDailyQueue(input({ items }));
    expect(queue.firstEncounterLimit).toBe(4);
    expect(queue.firstEncounters, 'solo 4 primeros encuentros al día').toHaveLength(4);
    expect(queue.firstEncounters.map((candidate) => candidate.senseId)).toEqual(
      picked.slice(0, 4).map((sense) => sense.senseId),
    );
    const orderKeys = queue.firstEncounters.map(
      (candidate) => (candidate.rank ?? 0) * 100 + (candidate.sense ?? 0),
    );
    expect(orderKeys).toEqual([...orderKeys].sort((a, b) => a - b));
    expect(
      queue.firstEncounters.some((candidate) => candidate.senseId === picked[4]?.senseId),
      'el 5.º no entra (RN-01)',
    ).toBe(false);
    expect(queue.newItems, 'los 5 captured ya existen: no se siembra nada').toEqual([]);
    expect(queue.counts).toEqual({ review: 0, new: 0, deferred: 0 });
    for (const candidate of queue.firstEncounters) {
      expect(candidate).toMatchObject({ kind: 'first_encounter', newlySeeded: false });
      expect(candidate.estimatedSeconds).toBe(60);
      expect(candidate.learnerItemId).not.toBeNull();
    }

    // 4 primeros encuentros hechos hoy → no entra un quinto ni se siembra.
    const done = buildDailyQueue(input({ items, firstEncountersDoneToday: 4 }));
    expect(done.firstEncounters).toEqual([]);
    expect(done.newItems).toEqual([]);
    expect(done.counts).toEqual({ review: 0, new: 0, deferred: 0 });

    // 2 hechos hoy → cupo restante 2 (los de menor rank/sense).
    const twoDone = buildDailyQueue(input({ items, firstEncountersDoneToday: 2 }));
    expect(twoDone.firstEncounters.map((candidate) => candidate.senseId)).toEqual(
      picked.slice(0, 2).map((sense) => sense.senseId),
    );

    // Ritmo 2 → cupo 2.
    const pace2 = buildDailyQueue(input({ items, corePacePerDay: 2 }));
    expect(pace2.firstEncounterLimit).toBe(2);
    expect(pace2.firstEncounters).toHaveLength(2);

    // captured de hoy que entran en el cupo se listan en `newItems` (newlySeeded false); el 5.º no.
    const seededIds = items.slice(0, 3).map((candidate) => candidate.id);
    const seededToday = buildDailyQueue(input({ items, seededTodayItemIds: seededIds }));
    expect(seededToday.firstEncounters).toHaveLength(4);
    expect(seededToday.newItems.map((candidate) => candidate.senseId).sort()).toEqual(
      picked.slice(0, 3).map((sense) => sense.senseId).sort(),
    );
    expect(seededToday.newItems.every((candidate) => candidate.newlySeeded === false)).toBe(true);
    expect(
      seededToday.newItems.some((candidate) => candidate.senseId === picked[3]?.senseId),
      'el 4.º servido no estaba sembrado hoy: no es "nuevo de hoy"',
    ).toBe(false);
  });

  it('reported no se sirve ni se siembra (se salta a la siguiente); sin ficha C-08 no es FirstEncounter; status se propaga', () => {
    const picked = distinctVerbSenses(3);
    const validatedSense = picked[0] as QueueCatalogSense;
    const reportedSense = picked[1] as QueueCatalogSense;
    const noCardSense = picked[2] as QueueCatalogSense;
    const catalog = CATALOG.map((sense) => {
      if (sense.senseId === validatedSense.senseId) return { ...sense, encounterStatus: 'validated' as const };
      if (sense.senseId === reportedSense.senseId) return { ...sense, encounterStatus: 'reported' as const };
      if (sense.senseId === noCardSense.senseId) return { ...sense, hasEncounterCard: false };
      return { ...sense };
    });
    const queue = buildDailyQueue(input({ catalog, corePacePerDay: 4 }));
    expect(queue.firstEncounters).toHaveLength(4);
    expect(
      queue.firstEncounters.some((candidate) => candidate.senseId === reportedSense.senseId),
      'reported no se siembra ni se sirve',
    ).toBe(false);
    expect(
      queue.firstEncounters.some((candidate) => candidate.senseId === noCardSense.senseId),
      'sin ficha C-08 no se siembra ni se sirve',
    ).toBe(false);
    expect(
      queue.newItems.some(
        (candidate) =>
          candidate.senseId === reportedSense.senseId ||
          candidate.senseId === noCardSense.senseId,
      ),
      'tampoco se listan en newItems',
    ).toBe(false);
    const validated = queue.firstEncounters.find(
      (candidate) => candidate.senseId === validatedSense.senseId,
    );
    expect(validated, 'el validado sí se sirve (se salta al reportado)').toBeDefined();
    expect(validated?.status).toBe('validated');
    expect(
      queue.firstEncounters
        .filter((candidate) => candidate.senseId !== validatedSense.senseId)
        .every((candidate) => candidate.status === 'unreviewed'),
    ).toBe(true);

    // Un captured existente de una ficha reportada no se sirve nunca.
    const reportedItem = item({
      id: 'reported-item',
      senseId: reportedSense.senseId,
      masteryState: 'captured',
      origin: 'core',
      receptiveDue: false,
      productiveDue: false,
    });
    const full = buildDailyQueue(input({ catalog, items: [reportedItem], firstEncountersDoneToday: 4 }));
    expect(full.firstEncounters, '4 hechos hoy → no entra nada').toEqual([]);
    expect(full.newItems).toEqual([]);
    const withRoom = buildDailyQueue(input({ catalog, items: [reportedItem] }));
    expect(
      withRoom.firstEncounters.some((candidate) => candidate.senseId === reportedSense.senseId),
      'captured reportado excluido de la cola',
    ).toBe(false);
    expect(withRoom.firstEncounters, 'los huecos se llenan con otras acepciones').toHaveLength(4);

    // Determinismo (mismas entradas, catálogo en otro orden → misma cola).
    const again = buildDailyQueue(input({ catalog: [...catalog].reverse(), corePacePerDay: 4 }));
    expect(again).toEqual(queue);
  });

  it('sin nuevos si los vencidos no caben: tampoco FirstEncounter; con hueco, captured + siembra completan el cupo', () => {
    const due = Array.from({ length: 40 }, (_, index) =>
      item({
        id: `due-${String(index).padStart(2, '0')}`,
        senseId: CATALOG[index]?.senseId ?? null,
        masteryState: 'recognized',
        receptiveDue: true,
        productiveDue: false,
        retrievability: 0.9 - index * 0.01,
      }),
    );
    const captured = item({
      id: 'cap-x',
      senseId: CATALOG[100]?.senseId ?? null,
      masteryState: 'captured',
      origin: 'core',
      receptiveDue: false,
      productiveDue: false,
    });
    const deferred = buildDailyQueue(input({ targetMinutes: 18, items: [...due, captured] }));
    expect(deferred.deferredReviewCount).toBe(8);
    expect(deferred.review).toHaveLength(32);
    expect(deferred.firstEncounterLimit).toBe(4);
    expect(deferred.firstEncounters, 'si no caben los vencidos no entra ningún FE').toEqual([]);
    expect(deferred.newItems).toEqual([]);

    // Justo 32 vencidos: caben todos → el captured entra y se siembran 3 (cupo 4).
    const fits = buildDailyQueue(input({ targetMinutes: 18, items: [...due.slice(0, 32), captured] }));
    expect(fits.deferredReviewCount).toBe(0);
    expect(fits.firstEncounters, 'captured + 3 sembrados = cupo 4').toHaveLength(4);
    expect(
      fits.firstEncounters.some((candidate) => candidate.learnerItemId === 'cap-x'),
      'el captured existente se sirve',
    ).toBe(true);
    expect(fits.newItems, 'se siembran los 3 huecos restantes').toHaveLength(3);
    expect(fits.newItems.every((candidate) => candidate.newlySeeded === true)).toBe(true);
  });
});
