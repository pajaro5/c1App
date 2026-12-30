import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  answerEncounterCorrectly,
  expectFirstEncounterCard,
  failTwiceRevealAndCopy,
  reportCurrentEncounter,
  submitEncounter,
  waitForFirstEncounter,
} from './helpers/encounter';
import {
  assertEncountersImported,
  fetchEncounterAudit,
  fetchEncounterCardDb,
  makeReviewItemsNotDue,
  pickMetaphorCards,
  resetEncounterCardStatuses,
  seedCapturedEncounters,
} from './helpers/encounter-db';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { fetchAttemptsDb, fetchReviewLogsDb, fetchLearnerItemsDb } from './helpers/practice-db';
import { loadEncounterCards, readPracticeProgress } from './helpers/practice';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-207 · FirstEncounter real en `/app/practice/session`.
 *
 * Escenario controlado: learner con bloque 1 completo (13 repasos) al que se le
 * dejan los repasos no vencidos y se le siembran 5 `captured` de fichas C-08
 * **con metáfora** (las idiomáticas/abstractas; C-08 no trae `learnability`).
 * Al abrir la sesión, la cola sirve 4 FirstEncounter (RN-01: el 5.º no entra).
 *
 * - Ficha completa en la pantalla principal: forma, definición, usage, contexto,
 *   partners, otro registro y **metáfora**; `unreviewed` → "AI-generated card";
 *   R1 sin audio/imagen/IPA/More; sin claves/aceptadas en DOM/inputs; el reveal
 *   no existe antes de 2 fallos.
 * - Now you: vacío no consume intento; 2 fallos → reveal + copia (copia mala no
 *   consume; copia exacta con puntuación sí); acierto al 1.er intento; frase
 *   propia opcional.
 * - Report: confirmación con foco en Cancel, Escape/Cancel devuelven foco,
 *   "Report card" marca `content.encounter_cards` reported (+ image reported) y
 *   audita `content.encounter_reported` sin PII; la ficha no vuelve a salir y
 *   **entra la siguiente** (el 5.º captured como sustituto).
 * - Al completar 4: cierre sin movedUp/one chunk (no hubo repasos); Finish →
 *   Today "Today's session is complete."; H-108 intacto.
 * - BD: 4 Attempt `first_encounter` (familia production, sin FSRS), 0
 *   ReviewLogs, 4 ítems `noticed` con receptiva y sin productiva, 1 `captured`
 *   reportado; metadata de Now you y frase propia guardadas.
 */

const reportedSenseIds: string[] = [];

async function expectFirstEncounterLayout(page: Page, screen: string): Promise<void> {
  for (const width of [320, 390, 768, 1280, 1920]) {
    await setViewport(page, width);
    await expectNoHorizontalOverflow(page, width, screen);
    const main = await boxOf(page.locator('main#main-content'), `${screen} main`);
    if (width >= 768) {
      expect(main.width, `${screen} @${width}: columna de lectura ~40rem`).toBeGreaterThanOrEqual(600);
      expect(main.width, `${screen} @${width}: columna de lectura ~40rem`).toBeLessThanOrEqual(680);
    } else {
      expect(main.width, `${screen} @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
    }
    if (width === 390 || width === 1280 || width === 1920) {
      await expectNoAxeViolations(page, `${screen} @${width}`);
    }
  }
  await setViewport(page, 1280);
}

function expectNoVerdictCopy(text: string, element: string): void {
  expect(
    /\b(pass|fail|aprobado|reprobado)\b/i.test(text),
    `${element}: sin pass/fail/aprobado/reprobado en el copy`,
  ).toBe(false);
}

function attemptFor(
  attempts: Awaited<ReturnType<typeof fetchAttemptsDb>>,
  learnerItemId: string,
) {
  const found = attempts.find(
    (row) => row.activityType === 'first_encounter' && row.learnerItemId === learnerItemId,
  );
  if (!found) throw new Error(`Sin Attempt first_encounter para el ítem de la ficha`);
  return found;
}

test.describe('H-207 · FirstEncounter', () => {
  test.beforeAll(async () => {
    await assertEncountersImported();
  });

  test.afterAll(async () => {
    await resetEncounterCardStatuses(reportedSenseIds);
    await cleanupE2eAccounts();
  });

  test('ficha con metáfora, 2 fallos→copia, frase propia, report+audit y RN-01 (4/día) con sustituto; cierre sin movedUp; H-108 intacto', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'first-encounter');
    const cards = loadEncounterCards();
    await completeBlock1ToToday(page, email);

    // Today inicial sin captured: sin línea "New chunks"; H-108 sigue.
    await expect(page.getByText(/^New chunks? · /)).toHaveCount(0);
    expect(await page.locator('article.guided-task').count(), 'tareas guiadas H-108').toBeGreaterThan(
      0,
    );

    // Escenario controlado: repasos no vencidos + 5 captured con metáfora.
    await makeReviewItemsNotDue(email);
    // H-310/RN-100: primeras acepciones de verbos distintos para probar el report
    // de H-207 sin que una acepción quede bloqueada por su anterior (captured/noticed).
    const chosen = await pickMetaphorCards(5, {
      email,
      distinctVerbs: true,
      firstSenseOnly: true
    });
    const seeded = await seedCapturedEncounters(email, chosen);
    const cardViews = seeded.map((card) => {
      const view = cards.get(card.cardId);
      if (!view) throw new Error(`Ficha C-08 desconocida: ${card.cardId}`);
      return view;
    });
    expect(seeded, '5 captured sembrados').toHaveLength(5);

    await page.goto('/app/practice/session');
    await settleUi(page);

    // RN-01: con 5 captured pendientes solo entran 4 (los de menor rank/sense); el 5.º queda fuera.
    const firstTurn = await waitForFirstEncounter(page);
    expect(firstTurn.cardId, 'primer turno = ficha de menor rank/sense').toBe(seeded[0]?.cardId);
    expect(firstTurn.progress, '4 primeros encuentros como máximo (RN-01)').toEqual({
      current: 1,
      total: 4,
    });
    await expect(
      page.getByRole('progressbar', { name: 'Session progress', exact: true }),
    ).toHaveAttribute('aria-valuemax', '4');
    await expect(page.locator('article.first-encounter')).toHaveAttribute(
      'data-sense-id',
      seeded[0]?.senseId ?? '',
    );

    // Ficha real y sin claves/aceptadas en DOM/inputs; sin reveal todavía.
    await expectFirstEncounterCard(page, cardViews[0] as (typeof cardViews)[number], cards);
    expectNoVerdictCopy(
      await page.locator('article.first-encounter .first-encounter__meta').innerText(),
      'meta de FirstEncounter',
    );
    expectNoVerdictCopy(
      await page.locator('article.first-encounter').locator('form#encounter-answer-form').innerText(),
      'form de FirstEncounter',
    );

    // Responsive 320–1920 y axe 390/1280/1920 en la ficha.
    await expectFirstEncounterLayout(page, '/app/practice/session first encounter');

    // --- Turno 1 (A): vacío no consume; 2 fallos → reveal → copia; frase propia ---
    await submitEncounter(page);
    const emptyError = page.locator('#encounter-error');
    await expect(emptyError, 'Check vacío no consume intento').toContainText(
      'Write your answer before you check.',
    );
    await expect(page.locator('#encounter-attempt')).toHaveText('Attempt 1 of 2');
    await expect(page.locator('#encounter-answer')).toBeFocused();
    await expect(page.locator('#encounter-answer')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#encounter-feedback')).toContainText(
      'Write your answer before you check.',
    );
    expectNoVerdictCopy(await page.locator('#encounter-feedback').innerText(), 'feedback vacío');

    const ownSentence = 'I came up with a good idea during the meeting.';
    const firstReveal = await failTwiceRevealAndCopy(page, { personalSentence: ownSentence });
    expect(firstReveal.turn.cardId, 'el turno 1 es la ficha A').toBe(seeded[0]?.cardId);
    expect(firstReveal.answer.length, 'respuesta revelada').toBeGreaterThan(0);
    expectNoVerdictCopy(
      await page.locator('#encounter-feedback').innerText(),
      'feedback de 2 fallos/copia',
    );

    // --- Turno 2 (B): acierto al primer intento, sin frase propia ---
    const secondTurn = await waitForFirstEncounter(page);
    expect(secondTurn.cardId, 'el turno 2 es la ficha B').toBe(seeded[1]?.cardId);
    await expect(
      page.getByRole('progressbar', { name: 'Session progress', exact: true }),
    ).toHaveAttribute('aria-valuemax', '4');
    expect(
      await readPracticeProgress(page),
      'tras 1 FE completado: 2 de 4 (el 5.º sigue fuera por RN-01)',
    ).toEqual({ current: 2, total: 4 });
    await expectFirstEncounterCard(page, cardViews[1] as (typeof cardViews)[number], cards);
    await answerEncounterCorrectly(page, cardViews[1] as (typeof cardViews)[number]);

    // --- Turno 3 (C): report con confirmación/foco/Escape/Cancel ---
    const thirdTurn = await waitForFirstEncounter(page);
    expect(thirdTurn.cardId, 'el turno 3 es la ficha C').toBe(seeded[2]?.cardId);
    await expectFirstEncounterCard(page, cardViews[2] as (typeof cardViews)[number], cards);
    const reportedCard = seeded[2];
    if (!reportedCard) throw new Error('sin ficha C');
    reportedSenseIds.push(reportedCard.senseId);
    await reportCurrentEncounter(page, { testEscapeAndCancel: true });

    // La reportada no vuelve a salir: el siguiente turno es D (4.º de los iniciales), no C ni E.
    const fourthTurn = await waitForFirstEncounter(page);
    expect(fourthTurn.cardId, 'tras reportar C, el siguiente es D (no C)').toBe(seeded[3]?.cardId);
    expect(fourthTurn.cardId, 'el 5.º (E) aún no entra').not.toBe(seeded[4]?.cardId);
    expect(
      await readPracticeProgress(page),
      'el report no consume intento ni altera el total de 4/día',
    ).toEqual({ current: 3, total: 4 });
    await expectFirstEncounterCard(page, cardViews[3] as (typeof cardViews)[number], cards);
    await answerEncounterCorrectly(page, cardViews[3] as (typeof cardViews)[number]);

    // --- Turno 4 (E): el 5.º captured entra como sustituto de la reportada ---
    const fifthTurn = await waitForFirstEncounter(page);
    expect(fifthTurn.cardId, 'el 5.º (E) entra como sustituto tras reportar C').toBe(
      seeded[4]?.cardId,
    );
    expect(
      await readPracticeProgress(page),
      'sigue siendo 4/día: 4 de 4',
    ).toEqual({ current: 4, total: 4 });
    await expectFirstEncounterCard(page, cardViews[4] as (typeof cardViews)[number], cards);
    await answerEncounterCorrectly(page, cardViews[4] as (typeof cardViews)[number]);

    // --- Cierre: sin repasos no hay movedUp ni one chunk; Finish directo ---
    await expect(page.locator('#session-close-title')).toHaveText('Well done');
    await settleUi(page);
    const close = page.locator('div.session-close');
    await expect(close).toBeVisible();
    await expect(close.locator('.session-close__h2')).toHaveText('No chunks moved up today');
    await expect(close.locator('.moved-up__item')).toHaveCount(0);
    await expect(close.locator('input[name="chunkId"]'), 'sin one chunk si no hubo movedUp').toHaveCount(
      0,
    );
    await expectNoAxeViolations(page, '/app/practice/session cierre FirstEncounter @1280');
    await close.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await settleUi(page);
    await expect(page.locator('section.today__session')).toHaveAttribute(
      'data-session-state',
      'done',
    );
    await expect(page.getByText("Today's session is complete.", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/^New chunks? · /),
      'Today done sin turnos pendientes',
    ).toHaveCount(0);
    expect(
      await page.locator('article.guided-task').count(),
      'tareas guiadas H-108 siguen tras el FirstEncounter',
    ).toBeGreaterThan(0);

    // -----------------------------------------------------------------
    // BD: Attempts first_encounter (sin FSRS/ReviewLog), ítems y auditoría.
    // -----------------------------------------------------------------
    const attempts = await fetchAttemptsDb(email);
    const firstEncounterAttempts = attempts.filter(
      (row) => row.activityType === 'first_encounter',
    );
    expect(firstEncounterAttempts, '4 FirstEncounter completados (el reportado no)').toHaveLength(4);
    expect(attempts, 'sin intentos de repaso').toHaveLength(4);
    expect(await fetchReviewLogsDb(email), 'FirstEncounter no crea ReviewLogs').toEqual([]);

    for (const [index, seedCard] of seeded.entries()) {
      if (!seedCard.itemId) throw new Error('sin itemId');
      if (index === 2) {
        // El reportado no tiene Attempt.
        expect(
          attempts.some((row) => row.learnerItemId === seedCard.itemId),
          'la ficha reportada no registra Attempt',
        ).toBe(false);
        continue;
      }
      const row = attemptFor(attempts, seedCard.itemId);
      expect(row).toMatchObject({
        activityType: 'first_encounter',
        family: 'production',
        track: 'productive',
        examPart: 'RUE1',
      });
      const result = row.result ?? {};
      expect(result).toMatchObject({
        firstEncounter: true,
        stateBefore: 'captured',
        stateAfter: 'noticed',
        pendingEvaluation: false,
      });
      const isFailedThenCopied = index === 0;
      expect(result.nowYouAttempts, `nowYouAttempts de la ficha ${index + 1}`).toBe(
        isFailedThenCopied ? 3 : 1,
      );
      expect(result.copied, `copied de la ficha ${index + 1}`).toBe(isFailedThenCopied);
      if (isFailedThenCopied) {
        expect(result.personalSentence, 'frase propia guardada').toBe(ownSentence);
        expect(JSON.stringify(row.response), 'nowYou copiado se guarda en response').toContain(
          firstReveal.answer,
        );
      } else {
        expect(result.personalSentence, 'frase propia opcional vacía').toBeNull();
        const accepted = cardViews[index]?.now_you.accepted_lemmas[0] ?? '';
        expect(JSON.stringify(row.response), 'nowYou del acierto se guarda en response').toContain(
          accepted,
        );
      }
    }

    // Ítems: 4 noticed con receptiva (y sin productiva) + 1 captured reportado.
    const items = await fetchLearnerItemsDb(email);
    const stateOf = (cardId: string): string =>
      items.find((item) => item.cardId === cardId)?.masteryState ?? '(sin ítem)';
    for (const [index, seedCard] of seeded.entries()) {
      const item = items.find((candidate) => candidate.cardId === seedCard.cardId);
      expect(item, `ítem de la ficha ${index + 1}`).toBeDefined();
      if (index === 2) {
        expect(stateOf(seedCard.cardId), 'reportada sigue captured').toBe('captured');
        expect(item?.receptiveFsrs, 'reportada sin tarjeta receptiva').toBeNull();
        expect(item?.productiveFsrs).toBeNull();
      } else {
        expect(stateOf(seedCard.cardId), 'captured → noticed').toBe('noticed');
        expect(item?.receptiveFsrs, 'tarjeta receptiva nueva').not.toBeNull();
        expect(item?.receptiveFsrs?.lastReviewAt, 'receptiva revisada (good)').not.toBeNull();
        expect(item?.productiveFsrs, 'productiva null en noticed').toBeNull();
      }
    }
    expect(
      items.filter((item) => item.masteryState === 'recognized'),
      'los 13 repasos siguen recognized (no se tocaron)',
    ).toHaveLength(13);

    // Ficha reportada + auditoría sin PII (subject_id = senseId; details con ids).
    const reportedDb = await fetchEncounterCardDb(reportedCard.cardId);
    expect(reportedDb.status, 'content.encounter_cards.status reported').toBe('reported');
    expect(reportedDb.imageStatus, 'image_status reported').toBe('reported');
    const audit = await fetchEncounterAudit(email);
    expect(audit, 'una fila content.encounter_reported').toHaveLength(1);
    const row = audit[0];
    expect(row).toMatchObject({
      action: 'content.encounter_reported',
      subjectType: 'content_card',
      subjectId: reportedCard.senseId,
    });
    expect(row?.details).toMatchObject({
      card_id: reportedCard.cardId,
      sense_id: reportedCard.senseId,
      learner_id: row?.actorId,
    });
    expect(Object.keys(row?.details ?? {}).sort(), 'details solo con ids internos').toEqual([
      'card_id',
      'learner_id',
      'sense_id',
    ]);
    const auditJson = JSON.stringify(row);
    expect(auditJson, 'auditoría sin email').not.toContain(email);
    expect(auditJson, 'auditoría sin nombre').not.toMatch(/@example\.test/i);
  });
});
