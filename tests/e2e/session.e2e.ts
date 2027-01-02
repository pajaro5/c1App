import { expect, test, type Page } from '@playwright/test';
import { mapAttemptToGrade, type MappingFamily } from '../../src/lib/shared/fsrs/mapping';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchPlanOutcome } from './helpers/content-db';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
  answerCurrentActivity,
  currentPracticeActivityId,
  loadEncounterCards,
  nextAfterFeedback,
  readPracticeProgress,
} from './helpers/practice';
import { failTwiceRevealAndCopy, waitForFirstEncounter } from './helpers/encounter';
import {
  fetchAttemptsDb,
  fetchLearnerItemsDb,
  fetchPracticeSessionsDb,
  fetchReviewLogsDb,
  rewindPracticeSession,
  seedPracticeStates,
} from './helpers/practice-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-203/H-204/H-207 · práctica diaria (Today → repaso → FirstEncounter →
 * cierre) con el flujo real.
 *
 * 1. Learner con bloque 1 completo llega a Today: plan provisional + aviso de
 *    bloques 2/3, tarjeta de sesión (sin "New chunks" mientras no haya
 *    captured) y tareas guiadas H-108 intactas.
 * 2. Se preparan los 13 ítems reconocidos de H-106 (BD) para que la sesión
 *    incluya las 4 actividades —Fill in the Blanks (reconocida→productiva),
 *    Multiple Choice y Drag the Words (noticed) y Write it from the definition
 *    (produced_free)— y un ítem que sube de estado hoy (recognized con avance de
 *    ayer → produced_cued). Al abrir `/app/practice/session` la cola siembra 4 captured
 *    de PHaVE (banda 2, RN-01) que se sirven como FirstEncounter tras los 13
 *    repasos (`total = 13 + 4 = 17`).
 * 3. En `/app/practice/session`: se resuelve cada turno por `cardId` leyendo C-08/C-20
 *    en runtime, se responde con los controles reales (≥44×44, teclado/axe), se
 *    comprueba que no hay claves antes de enviar, Pause → Today ("New chunks ·
 *    4") → Continue y recarga retoman el mismo turno. Las 4 actividades
 *    aparecen según el estado y los dos ítems noticed seguidos se intercalan
 *    (uno Drag y otro MC). El 1.er FirstEncounter se responde con 2 fallos →
 *    reveal → copia + frase propia (H-207); sus intentos no crean ReviewLog.
 * 4. RN-03: con el 2.º FirstEncounter en pantalla se retrocede `started_at` en
 *    `planning.practice_sessions` a T+1 min (< 1,2×T): el servidor ofrece
 *    terminar (`#practice-cap`), "Finish today's session" pasa al cierre (los
 *    FirstEncounter pendientes quedan captured para mañana).
 * 5. Cierre: "You moved up 1 chunk" (Recognized → Produced with a cue; el
 *    captured→noticed NO cuenta como movedUp), "one chunk for tomorrow"
 *    obligatorio si hay opciones (solo ítems de repaso), Finish → Today con
 *    "Today's session is complete."; las tareas guiadas H-108 siguen
 *    funcionando (Done + reflexión).
 *
 * Sin ítems ni claves copiados: C-08 y el plan se leen en runtime; la BD solo
 * se usa para preparar estados/vencimientos y verificar intentos/ReviewLogs.
 */

const REFLECTION = "I listened to a podcast and noted the speaker's main point.";

const EXPECTED_META: Record<
  string,
  { family: string; track: string; examPart: string }
> = {
  drag_words: { family: 'recognition', track: 'receptive', examPart: 'RUE1' },
  multiple_choice: { family: 'recognition', track: 'receptive', examPart: 'RUE1' },
  fill_blanks: { family: 'cued_recall', track: 'productive', examPart: 'RUE2' },
  write_definition: { family: 'production', track: 'productive', examPart: 'RUE4' },
};

function expectNoVerdictText(text: string, screen: string): void {
  expect(
    /\b(pass|fail|aprobado|reprobado)\b/i.test(text),
    `${screen}: sin pass/fail/aprobado/reprobado en el copy de la pantalla`,
  ).toBe(false);
}

async function expectPracticeLayout(page: Page, screen: string): Promise<void> {
  for (const width of [320, 390, 768, 1280, 1920]) {
    await setViewport(page, width);
    await expectNoHorizontalOverflow(page, width, screen);
    const main = await boxOf(page.locator('main#main-content'), `${screen} main`);
    if (width >= 768) {
      expect(main.width, `${screen} @${width}: columna de práctica ~40rem`).toBeGreaterThanOrEqual(
        600,
      );
      expect(main.width, `${screen} @${width}: columna de práctica ~40rem`).toBeLessThanOrEqual(680);
    } else {
      expect(main.width, `${screen} @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
    }
    if (width === 390 || width === 1280 || width === 1920) {
      await expectNoAxeViolations(page, `${screen} @${width}`);
    }
  }
  await setViewport(page, 1280);
}

/**
 * Todos los objetivos táctiles visibles de la actividad miden ≥ 44×44 px.
 * En Multiple Choice el objetivo es la etiqueta `.option` (incluye el radio
 * visual de 16 px dentro); el radio en sí no se mide. En Drag los objetivos son
 * los botones de hueco/banco; en Fill/Write el input de texto y "Check".
 */
async function expectTouchTargets(page: Page): Promise<void> {
  const controls = page.locator(
    'article.activity button:visible, article.activity label.option:visible, article.activity input[name="response"]:not([type="radio"]):visible',
  );
  const count = await controls.count();
  expect(count, 'la actividad tiene controles visibles').toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const box = await controls.nth(index).boundingBox();
    if (!box) continue;
    expect(box.height, `control ${index}: alto ≥ 44 px`).toBeGreaterThanOrEqual(44);
    expect(box.width, `control ${index}: ancho ≥ 44 px`).toBeGreaterThanOrEqual(44);
  }
}

test.describe('H-203/H-204 · práctica y sesión diaria', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('Today con sesión provisional → práctica (4 actividades, pausa/retoma) → RN-03 a T+1 → cierre con 1 chunk y one chunk for tomorrow; H-108 intacto', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(480_000);
    const email = await createInvitedAccount('learner', 'session');
    await completeBlock1ToToday(page, email);

    // -----------------------------------------------------------------
    // Today: plan provisional + aviso bloques 2/3 + sesión + tareas H-108.
    // -----------------------------------------------------------------
    const plan = await fetchPlanOutcome(email);
    const week0 = plan.snapshots[0];
    if (!week0) throw new Error('Sin snapshot de plan para la semana actual');
    // Tanda 3: Writing no es tarea guiada en Today (tarjeta única H-503).
    const expectedGuided = week0.slots.filter(
      (slot) =>
        (slot.kind === 'self_reported' || slot.kind === 'weekly_writing') &&
        slot.skill !== 'writing',
    ).length;
    expect(expectedGuided, 'tareas guiadas H-108 de la semana').toBeGreaterThan(0);
    const guided = page.locator('article.guided-task');
    await expect(guided).toHaveCount(expectedGuided);
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'Today');

    await expect(page.getByText('Provisional plan', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Blocks 2 and 3 are still to come. Until then, today's session is based on your provisional plan.",
        { exact: true },
      ),
    ).toBeVisible();
    const sessionCard = page.locator('section.today__session');
    await expect(sessionCard).toHaveAttribute('data-session-state', 'ready');
    await expect(
      sessionCard.getByRole('heading', { level: 2, name: "Today's session", exact: true }),
    ).toBeVisible();
    const sessionText = (await sessionCard.innerText()).replace(/\s+/g, ' ');
    expect(sessionText).toMatch(/Review · \d+ items?/);
    expect(sessionText).not.toMatch(/New chunks? · /);
    expect(sessionText).toContain("Today's block · Guided tasks");
    expect(sessionText).toContain('Close · what moved up and one chunk for tomorrow');
    const startSession = page.getByRole('link', { name: "Start today's session", exact: true });
    await expect(startSession).toHaveAttribute('href', '/app/practice/session');
    await expectNoAxeViolations(page, '/app/today con sesión');
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveAttribute('href', '/app/placement/result');

    // -----------------------------------------------------------------
    // Preparar estados/vencimientos de los 13 ítems de H-106 (BD, learner propio).
    // -----------------------------------------------------------------
    const seeded = await seedPracticeStates(email);
    const cards = loadEncounterCards();
    const kindByCard = new Map<string, string[]>();
    kindByCard.set(seeded.stateUp.cardId, ['fill_blanks']);
    for (const item of seeded.noticed) kindByCard.set(item.cardId, ['drag_words', 'multiple_choice']);
    kindByCard.set(seeded.producedFree.cardId, ['write_definition']);
    for (const item of seeded.filling) kindByCard.set(item.cardId, ['fill_blanks']);

    await startSession.click();
    await expect(page).toHaveURL(/\/app\/practice\/session$/);
    await expect(page.locator('main .practice[data-phase="activity"]')).toBeVisible();
    await settleUi(page);

    const progress = await readPracticeProgress(page);
    expect(progress.current, 'primer turno').toBe(1);
    expect(progress.total, '13 repasos + 4 FirstEncounter sembrados al abrir').toBe(17);
    await expect(
      page.getByRole('progressbar', { name: 'Session progress', exact: true }),
    ).toHaveAttribute('aria-valuemax', '17');

    // Responsive/axe y objetivos táctiles de la primera actividad (Fill in the Blanks).
    await expectPracticeLayout(page, '/app/practice/session (activity)');
    await expectTouchTargets(page);

    // -----------------------------------------------------------------
    // Responder turnos: 4 actividades, pausa/retoma y un ítem que sube.
    // -----------------------------------------------------------------
    const checkedKinds = new Set<string>();
    const answeredKinds = new Set<string>();
    const answered: Array<{
      kind: string;
      cardId: string;
      learnerItemId: string;
      activityId: string;
      attemptId: string;
      response: string;
    }> = [];
    let stateUpAnswered = false;
    let paused = false;
    let closeReached = false;
    let answeredTurns = 0;

    for (let turn = 0; turn < 13; turn += 1) {
      const article = page.locator('article.activity');
      const kind = String(await article.getAttribute('data-activity'));
      if (!checkedKinds.has(kind)) {
        checkedKinds.add(kind);
        await expectTouchTargets(page);
      }
      const answer = await answerCurrentActivity(page, cards);
      expect(answer.kind, 'data-activity coincide con el tipo respondido').toBe(kind);
      const expectedKinds = kindByCard.get(answer.cardId);
      expect(expectedKinds, `cardId ${answer.cardId} en el estado preparado`).toBeDefined();
      expect(expectedKinds, `estado→actividad de ${answer.cardId}`).toContain(answer.kind);
      answeredKinds.add(answer.kind);
      answered.push({
        kind: answer.kind,
        cardId: answer.cardId,
        learnerItemId: answer.learnerItemId,
        activityId: answer.activityId,
        attemptId: answer.attemptId,
        response: answer.response,
      });
      answeredTurns += 1;
      if (answer.learnerItemId === seeded.stateUp.itemId) stateUpAnswered = true;

      const outcome = await nextAfterFeedback(page, answer.activityId);
      if (outcome === 'close') {
        closeReached = true;
        break;
      }

      // Pausa/retoma tras el primer turno: mismo turno antes y después, y tras recargar.
      if (!paused) {
        paused = true;
        const beforePause = await currentPracticeActivityId(page);
        expect(beforePause, 'hay turno pendiente').toBeTruthy();
        await page.getByRole('link', { name: 'Pause', exact: true }).click();
        await expect(page).toHaveURL(/\/app\/today$/);
        await expect(page.locator('section.today__session')).toHaveAttribute(
          'data-session-state',
          'in_progress',
        );
        await expect(guided, 'tareas H-108 siguen en Today').toHaveCount(expectedGuided);
        // Tras abrir practice, la cola sembró 4 captured: Today in_progress lo refleja.
        const pauseText = (await page.locator('section.today__session').innerText()).replace(
          /\s+/g,
          ' ',
        );
        // Tras 1 repaso respondido, Today in_progress cuenta los 12 repasos que
        // quedan y los 4 FirstEncounter pendientes.
        expect(pauseText).toMatch(/Review · 12 items/);
        expect(pauseText, 'Today in_progress muestra los 4 FirstEncounter sembrados').toContain(
          'New chunks · 4',
        );
        expect(pauseText.indexOf('Review ·')).toBeLessThan(pauseText.indexOf('New chunks · 4'));
        expect(pauseText.indexOf('New chunks · 4')).toBeLessThan(
          pauseText.indexOf("Today's block · Guided tasks"),
        );
        const continueSession = page.getByRole('link', {
          name: "Continue today's session",
          exact: true,
        });
        await expect(continueSession).toBeVisible();
        await expect(continueSession).toHaveAttribute('href', '/app/practice/session');
        await expect(page.getByRole('link', { name: "Start today's session", exact: true })).toHaveCount(
          0,
        );
        await continueSession.click();
        await expect(page).toHaveURL(/\/app\/practice\/session$/);
        await settleUi(page);
        expect(await currentPracticeActivityId(page), 'Continue retoma el mismo turno').toBe(
          beforePause,
        );
        await page.reload();
        await settleUi(page);
        expect(await currentPracticeActivityId(page), 'recargar retoma el mismo turno').toBe(
          beforePause,
        );
      }

      // Todos los repasos van antes de los FirstEncounter: se responden los 13.
    }

    const answeredOrder = answered.map((entry) => entry.kind).join(' > ');
    expect(
      closeReached,
      `la sesión no termina antes de tiempo (orden=${answeredOrder}, kinds=${[...answeredKinds].join(',')}, stateUp=${stateUpAnswered})`,
    ).toBe(false);
    // Estado→actividad: Fill (recognized), Drag y MC (los dos noticed; H-204 pasa
    // el `previous` de la sesión para no repetir Drag) y Write (produced_free).
    expect(
      [...answeredKinds].sort(),
      `las 4 actividades aparecen según el estado (orden=${answeredOrder})`,
    ).toEqual(['drag_words', 'fill_blanks', 'multiple_choice', 'write_definition']);
    // Intercalado H-203: dos ítems noticed seguidos no repiten actividad: uno es
    // Drag y el otro Multiple Choice (hay alternativa válida).
    const noticedKinds = answered
      .filter((entry) => seeded.noticed.some((item) => item.cardId === entry.cardId))
      .map((entry) => entry.kind);
    expect(noticedKinds, 'los dos noticed usan actividades distintas (Drag y MC)').toHaveLength(2);
    expect(new Set(noticedKinds).size, 'sin repetir la misma actividad con alternativa').toBe(2);
    expect(stateUpAnswered, 'el ítem recognized con avance de ayer se responde hoy').toBe(true);
    expect(answeredTurns, 'se responden los 13 repasos antes de los FirstEncounter').toBe(13);
    test.info().annotations.push({
      type: 'orden-actividades',
      description: `${answeredOrder} | kinds=${[...answeredKinds].sort().join(',')} | turnos=${answeredTurns}`,
    });

    // Tras los 13 repasos llega la fase FirstEncounter (H-207) con los 4 captured
    // sembrados al abrir la sesión; el 1.º se responde con 2 fallos → copia.
    await expect(page.locator('main .practice[data-phase="first_encounter"]')).toBeVisible();
    const firstEncounter = await waitForFirstEncounter(page);
    expect(
      await readPracticeProgress(page),
      'tras 13 repasos: 14 de 17 (4 FirstEncounter pendientes)',
    ).toEqual({ current: 14, total: 17 });
    await expect(page.locator('article.first-encounter #encounter-ai')).toHaveText(
      'AI-generated card',
    );
    await expect(page.locator('#encounter-form')).toBeVisible();
    await expect(page.locator('article.first-encounter input[name="attemptId"]').first()).toHaveValue(
      /^[0-9a-f-]{36}$/,
    );
    const sessionOwnSentence = 'I came up with a good idea during the meeting.';
    const encounterReveal = await failTwiceRevealAndCopy(page, {
      personalSentence: sessionOwnSentence,
    });
    expect(encounterReveal.turn.cardId, 'la ficha respondida es la del turno').toBe(
      firstEncounter.cardId,
    );
    const secondEncounter = await waitForFirstEncounter(page);
    expect(secondEncounter.cardId, 'el siguiente turno es otra ficha').not.toBe(
      firstEncounter.cardId,
    );
    expect(
      await readPracticeProgress(page),
      'tras 1 FirstEncounter: 15 de 17 (quedan 3 captured)',
    ).toEqual({ current: 15, total: 17 });
    test.info().annotations.push({
      type: 'first-encounter',
      description: `FE1=${firstEncounter.cardId} (2 fallos+copia) → FE2=${secondEncounter.cardId}`,
    });

    // -----------------------------------------------------------------
    // BD: Attempts/ReviewLogs reales de los turnos respondidos.
    // -----------------------------------------------------------------
    const attempts = await fetchAttemptsDb(email);
    const logs = await fetchReviewLogsDb(email);
    const firstEncounterAttempts = attempts.filter(
      (row) => row.activityType === 'first_encounter',
    );
    expect(attempts, '13 repasos + 1 FirstEncounter').toHaveLength(answeredTurns + 1);
    expect(firstEncounterAttempts, '1 FirstEncounter completado').toHaveLength(1);
    expect(logs, 'solo los repasos crean ReviewLog').toHaveLength(answeredTurns);
    expect(new Set(attempts.map((row) => row.id)).size, 'sin intentos duplicados').toBe(
      attempts.length,
    );
    for (const answer of answered) {
      const row = attempts.find((candidate) => candidate.id === answer.attemptId);
      expect(row, `Attempt de ${answer.kind}`).toBeDefined();
      const meta = EXPECTED_META[answer.kind];
      expect(meta, `metadatos de ${answer.kind}`).toBeDefined();
      expect(row).toMatchObject({
        activityType: answer.kind,
        family: meta?.family,
        track: meta?.track,
        examPart: meta?.examPart,
        learnerItemId: answer.learnerItemId,
      });
      const result = row?.result ?? {};
      expect(result).toMatchObject({
        correct: true,
        pendingEvaluation: false,
        mappingVersion: 'map-v1',
      });
      // La nota del servidor es la de map-v1 con la latencia que envió la UI.
      const expectedGrade = mapAttemptToGrade(meta?.family as MappingFamily, {
        correct: true,
        latencyMs: typeof result.latencyMs === 'number' ? result.latencyMs : undefined,
        hintsUsed: typeof result.hintsUsed === 'number' ? result.hintsUsed : 0,
        secondAttempt: result.secondAttempt === true,
        minorErrorAccepted: result.minorErrorAccepted === true,
      });
      expect(result.grade, `nota map-v1 de ${answer.kind}`).toBe(expectedGrade);
    }
    // FirstEncounter: 1 Attempt, familia production, sin FSRS/ReviewLog; Now you
    // (2 fallos → copia) y frase propia quedan en result/response.
    const feAttempt = firstEncounterAttempts[0];
    expect(feAttempt).toMatchObject({
      activityType: 'first_encounter',
      family: 'production',
      track: 'productive',
      examPart: 'RUE1',
      learnerItemId: firstEncounter.learnerItemId,
    });
    expect(feAttempt?.result).toMatchObject({
      firstEncounter: true,
      stateBefore: 'captured',
      stateAfter: 'noticed',
      pendingEvaluation: false,
      nowYouAttempts: 3,
      copied: true,
      personalSentence: sessionOwnSentence,
    });
    expect(
      JSON.stringify(feAttempt?.response),
      'nowYou copiado queda en response',
    ).toContain(encounterReveal.answer);
    expect(
      logs.some((log) => log.attemptId === feAttempt?.id),
      'FirstEncounter no crea ReviewLog',
    ).toBe(false);
    for (const log of logs) {
      expect(log.mappingVersion).toBe('map-v1');
      expect(log.paramsVersion).toBe('fsrs-params-v1');
      expect(log.fsrsLibVersion).toBe('6.0.1');
      expect(log.fsrsBefore, 'fsrs_before presente').not.toBeNull();
      expect(log.fsrsAfter, 'fsrs_after presente').not.toBeNull();
    }
    const movedUpLogs = logs.filter((log) => log.stateBefore !== log.stateAfter);
    expect(movedUpLogs, 'solo el ítem preparado sube de estado hoy').toHaveLength(1);
    expect(movedUpLogs[0]).toMatchObject({
      learnerItemId: seeded.stateUp.itemId,
      stateBefore: 'recognized',
      stateAfter: 'produced_cued',
      track: 'productive',
    });
    const itemsAfter = await fetchLearnerItemsDb(email);
    const stateOf = (itemId: string): string =>
      itemsAfter.find((item) => item.itemId === itemId)?.masteryState ?? '';
    expect(stateOf(seeded.stateUp.itemId)).toBe('produced_cued');
    for (const item of seeded.noticed) expect(stateOf(item.itemId)).toBe('noticed');
    expect(stateOf(seeded.producedFree.itemId)).toBe('produced_free');
    for (const item of seeded.filling) expect(stateOf(item.itemId)).toBe('recognized');
    // El 1.er FirstEncounter pasó captured→noticed con receptiva nueva y sin
    // productiva; los otros 3 captured siguen pendientes para mañana.
    const feItem = itemsAfter.find((item) => item.cardId === firstEncounter.cardId);
    expect(feItem?.masteryState, 'FirstEncounter completado → noticed').toBe('noticed');
    expect(feItem?.receptiveFsrs, 'receptiva nueva tras el primer encuentro').not.toBeNull();
    expect(feItem?.productiveFsrs, 'sin productiva en noticed').toBeNull();
    expect(
      itemsAfter.filter((item) => item.masteryState === 'captured'),
      'quedan 3 captured pendientes',
    ).toHaveLength(3);
    const attemptsBeforeClose = attempts.length;
    const logsBeforeClose = logs.length;

    // -----------------------------------------------------------------
    // RN-03: con el 2.º FirstEncounter en pantalla se retrocede `started_at` a
    // T+1 min (T=20, tope 1,2×T=24): el servidor ofrece terminar; los
    // FirstEncounter pendientes quedan captured para mañana.
    // -----------------------------------------------------------------
    await expect(page.locator('article.first-encounter')).toHaveAttribute(
      'data-card-id',
      secondEncounter.cardId,
    );
    await rewindPracticeSession(email, 21 * 60);
    await page.reload();
    await settleUi(page);
    await expect(
      page.locator('article.first-encounter'),
      'recargar retoma el mismo FirstEncounter',
    ).toHaveAttribute('data-card-id', secondEncounter.cardId);
    const cap = page.locator('.practice__cap');
    await expect(cap, 'aviso de tope RN-03 a partir de T').toBeVisible();
    await expect(cap.getByText("You've reached your target time", { exact: true })).toBeVisible();
    await expect(
      cap.getByText('You can finish now. Anything left will wait for tomorrow — no penalty.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator('#practice-finish')).toHaveText("Finish today's session");
    await page.locator('#practice-finish').click();

    // -----------------------------------------------------------------
    // Cierre: ítems que subieron + one chunk for tomorrow.
    // -----------------------------------------------------------------
    await expect(page.locator('#session-close-title')).toHaveText('Well done');
    await expect(page).toHaveURL(/\/app\/practice\/session$/);
    await settleUi(page);
    const close = page.locator('div.session-close');
    await expect(close).toBeVisible();
    await expect(close.locator('.session-close__h2')).toHaveText('You moved up 1 chunk');
    await expect(close.locator('ul.moved-up > li.moved-up__item')).toHaveCount(1);
    const movedUpChange = (
      await close.locator('.moved-up__change').first().innerText()
    ).replace(/\s+/g, ' ');
    expect(movedUpChange).toMatch(/Recognized\s*→\s*Produced with a cue/);
    expect(
      (await close.locator('.moved-up__label').first().innerText()).trim().length,
      'etiqueta del chunk que subió',
    ).toBeGreaterThan(0);
    await expect(
      close.getByText('Chunks move up only when you produce them, not when you recognise them.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(close.getByText('One chunk for tomorrow', { exact: true })).toBeVisible();
    const chunkRadios = close.locator('input[name="chunkId"]');
    const chunkCount = await chunkRadios.count();
    expect(chunkCount, 'opciones de one chunk for tomorrow').toBeGreaterThan(0);
    const chosenChunk = await chunkRadios.first().getAttribute('value');
    expect(chosenChunk, 'chunkId = learnerItemId').toBeTruthy();

    // Responsive/axe del cierre.
    await expectPracticeLayout(page, '/app/practice/session (cierre)');

    // Sin elegir chunk → error role=alert y no sale del cierre.
    const finishButton = close.getByRole('button', { name: 'Finish', exact: true });
    await finishButton.click();
    await expect(close.getByRole('alert')).toContainText(
      'Choose one chunk for tomorrow before you finish.',
    );
    await expect(page.locator('#session-close-title')).toBeVisible();
    await expect(page).toHaveURL(/\/app\/practice\/session$/);

    // Elegir el primer chunk y terminar → Today con sesión completada.
    await chunkRadios.first().check();
    await finishButton.click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await settleUi(page);
    await expect(page.locator('section.today__session')).toHaveAttribute(
      'data-session-state',
      'done',
    );
    await expect(
      page.getByText('Today\'s session is complete.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: "Start today's session", exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole('link', { name: "Continue today's session", exact: true }),
    ).toHaveCount(0);
    await expect(guided, 'tareas H-108 siguen tras cerrar la sesión').toHaveCount(expectedGuided);
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'Today tras cerrar');
    await expectNoAxeViolations(page, '/app/today con sesión completada');

    // BD: sesión guardada con el chunk elegido; sin intentos/estados nuevos al cerrar.
    const sessions = await fetchPracticeSessionsDb(email);
    expect(sessions, 'una sesión de práctica').toHaveLength(1);
    expect(
      sessions[0]?.one_chunk_item_id,
      'el chunk elegido queda guardado en la sesión',
    ).toBe(chosenChunk);
    expect(sessions[0]?.closed_at, 'sesión cerrada').not.toBeNull();
    expect(await fetchAttemptsDb(email), 'cerrar no crea intentos').toHaveLength(attemptsBeforeClose);
    expect(await fetchReviewLogsDb(email), 'cerrar no crea ReviewLogs').toHaveLength(logsBeforeClose);
    const itemsAfterClose = await fetchLearnerItemsDb(email);
    expect(
      itemsAfterClose.filter((item) => item.masteryState === 'produced_cued').map((item) => item.itemId),
      'lo pendiente no penaliza estados',
    ).toEqual([seeded.stateUp.itemId]);

    // Compatibilidad H-108: una tarea guiada sigue funcionando (Done + reflexión).
    const listeningTask = page.locator('article.guided-task').filter({ hasText: 'Listening' }).first();
    await expect(listeningTask).toBeVisible();
    const reflectionInput = listeningTask.getByLabel('Your reflection', { exact: true });
    const doneTask = listeningTask.getByRole('button', { name: 'Done', exact: true });
    // Nota 46: Done sin reflexión muestra un único error, asociado al campo y
    // anunciado con role=alert; no navega ni guarda; sin Alert duplicado.
    await doneTask.click();
    const reflectionAlert = listeningTask.getByRole('alert');
    await expect(reflectionAlert).toHaveCount(1);
    await expect(reflectionAlert).toHaveText('Write one line for your reflection before you mark it done.');
    await expect(listeningTask.locator('.alert')).toHaveCount(0);
    const reflectionId = await reflectionInput.getAttribute('id');
    expect(reflectionId).toBeTruthy();
    await expect(reflectionInput).toHaveAttribute('aria-invalid', 'true');
    await expect(reflectionInput).toHaveAttribute(
      'aria-describedby',
      new RegExp(`${reflectionId}-error`),
    );
    await expect(listeningTask.locator(`#${reflectionId}-error`)).toHaveAttribute('role', 'alert');
    await expect(reflectionInput).toBeFocused();
    await expect(page).toHaveURL(/\/app\/today$/);
    await expect(page.getByText('Done. Your reflection is saved.', { exact: true })).toHaveCount(0);
    await reflectionInput.fill(REFLECTION);
    await doneTask.click();
    await expect(page).toHaveURL(/\/app\/today\?saved=1$/);
    await expect(
      page.getByText('Done. Your reflection is saved.', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('section.today__session')).toHaveAttribute(
      'data-session-state',
      'done',
    );
  });
});
