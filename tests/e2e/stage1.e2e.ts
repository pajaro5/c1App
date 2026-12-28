import { expect, test, type Page } from '@playwright/test';
import { normalizeStage1Answer } from '../../src/lib/server/modules/assessment/domain/stage1';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { completeBlock1Vocab, openStage1FromResult } from './helpers/block1';
import { fetchStage1Outcome } from './helpers/content-db';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInFreshLearner } from './helpers/placement';
import { loadRoutingBank, type RoutingItem } from './helpers/routing-content';
import {
  STAGE1_PLANS,
  answerStage1,
  currentStage1ItemId,
  pauseStage1,
  responseFor,
  resumeStage1,
  waitForStage1Advance,
} from './helpers/stage1';
import { settleUi, tabUntilFocused } from './helpers/signin';

/**
 * H-107 · Etapa 1 de Use of English y Reading (CU-02d, RN-44).
 *
 * - 12 preguntas de enrutamiento (Partes 1–5); 8/12 → etapa 2 difícil;
 *   7/12 → etapa 2 fácil.
 * - Retoma en la pregunta 7 con las respuestas anteriores guardadas.
 * - Respuesta abierta de Part 4 aceptada con mayúsculas y doble espacio;
 *   fuera de lista / parcial incorrectas (sin corrección parcial).
 * - Sin claves ni ítems en el DOM/load; axe y reflow a 320/390/768/1280/1920.
 *
 * El banco se lee en runtime (`helpers/routing-content.ts`); el test no copia
 * enunciados, opciones ni respuestas aceptadas.
 */

interface PlacementSessionBody {
  placement: {
    status: string;
    currentBlock: number;
    completedBlocks: number;
    nextStep: string;
    steps: { profile: string; vocabulary: string; phave: string; stage1?: string };
    blocks: Array<{
      block: number;
      status: string;
      completedAt?: string | null;
      stage2Route?: 'easy' | 'hard' | null;
    }>;
  };
}

async function openStage1(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  await completeBlock1Vocab(page, { minutes: 20 });
  await openStage1FromResult(page);
  await expect(
    page.getByRole('progressbar', { name: 'Stage 1 progress', exact: true }),
  ).toBeVisible();
}

/** Comprueba que el load/DOM de la etapa 1 no expone claves ni explicaciones. */
async function expectNoAnswerKeysInDom(page: Page): Promise<void> {
  const html = await page.content();
  expect(html, 'el load/DOM no debe incluir acceptedAnswers/answer_text/answerIndex').not.toMatch(
    /"acceptedAnswers"|"answer_text"|"answerIndex"|"answerText"/,
  );
  expect(html, 'el load/DOM no debe incluir explanation').not.toMatch(/"explanation"\s*:/);
  // Las aceptadas del ítem abierto actual (si lo es) tampoco aparecen en el DOM.
  const itemId = await currentStage1ItemId(page);
  const bank = loadRoutingBank();
  const item = bank.items.find((candidate) => candidate.id === itemId);
  if (item && !Array.isArray(item.options)) {
    const visible = (await page.locator('body').innerText()).toLowerCase();
    for (const accepted of item.answer_text ?? []) {
      expect(
        visible.includes(accepted.toLowerCase()),
        `la respuesta aceptada del ítem ${itemId} no debe estar visible`,
      ).toBe(false);
    }
  }
}

/** Pulsa la respuesta con teclado: radio con flechas + Tab al botón + Enter. */
async function answerFirstWithKeyboard(
  page: Page,
  item: RoutingItem,
  targetValue: string,
): Promise<void> {
  await tabUntilFocused(page, 'input[name="answer"]', 15);
  // En un grupo de radios nativos, Tab solo enfoca (no marca): Space marca el
  // radio enfocado y las flechas mueven la selección dentro del grupo.
  await page.keyboard.press('Space');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const checked = await page.evaluate(
      () =>
        document.querySelector<HTMLInputElement>(
          'form.stage1__form input[name="answer"]:checked',
        )?.value ?? '',
    );
    if (checked === targetValue) break;
    await page.keyboard.press('ArrowRight');
  }
  await expect(
    page.locator(`form.stage1__form input[name="answer"][value="${targetValue}"]`),
  ).toBeChecked();
  await tabUntilFocused(page, 'button[type="submit"]', 8);
  await page.keyboard.press('Enter');
  await waitForStage1Advance(page, item.id);
}

test.describe('H-107 · etapa 1 de Use of English y Reading', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('8/12 → etapa 2 difícil; retoma en la pregunta 7; Part 4 normalizada aceptada y parcial incorrecta; teclado, axe y reflow', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'stage1-hard');
    await signInFreshLearner(page, email);
    await openStage1(page);
    await settleUi(page);

    const bank = loadRoutingBank();
    const progress = page.getByRole('progressbar', { name: 'Stage 1 progress', exact: true });
    await expect(progress).toHaveAttribute('aria-valuemin', '0');
    await expect(progress).toHaveAttribute('aria-valuemax', '12');
    await expect(progress).toHaveAttribute('aria-valuenow', '1');
    await expect(page.getByText('Question 1 of 12', { exact: true }).first()).toBeVisible();
    await expectNoAnswerKeysInDom(page);

    // API: antes de empezar/terminar la etapa 1 el siguiente paso es stage1.
    const apiBefore = await page.request.get('/api/v1/placement/session');
    expect(apiBefore.status()).toBe(200);
    const before = (await apiBefore.json()) as PlacementSessionBody;
    expect(before.placement.nextStep).toBe('stage1');
    expect(before.placement.steps.stage1).toBe('pending');
    expect(before.placement.completedBlocks).toBe(0);
    expect(before.placement.blocks[0]?.stage2Route ?? null).toBeNull();

    // Responsive y axe de la etapa 1 (main 640 / contenido 608 a ≥768).
    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/app/placement/stage1');
      const main = await boxOf(page.locator('main#main-content'), 'stage1 main');
      if (width >= 768) {
        expect(main.width, `stage1 @${width}: columna de lectura ~40rem`).toBeGreaterThanOrEqual(600);
        expect(main.width, `stage1 @${width}: columna de lectura ~40rem`).toBeLessThanOrEqual(680);
      } else {
        expect(main.width, `stage1 @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app/placement/stage1 @${width}`);
      }
    }
    await setViewport(page, 1280);

    // Primera pregunta con teclado (radios con flechas → Tab → Enter).
    const firstItem = bank.items[0];
    if (!firstItem) throw new Error('El banco de enrutamiento no tiene ítems');
    const firstPlan = STAGE1_PLANS.hard[firstItem.id];
    if (!firstPlan) throw new Error(`Sin plan para ${firstItem.id}`);
    const firstTarget = responseFor(firstItem, firstPlan);
    expect(await currentStage1ItemId(page)).toBe(firstItem.id);
    await answerFirstWithKeyboard(page, firstItem, firstTarget);
    await settleUi(page);

    // 6 respuestas en total (1 con teclado + 5 con el helper). Tras las dos
    // primeras (R1-02, R1-03) queda un ítem abierto (R1-04): comprobamos que
    // sus respuestas aceptadas tampoco están en el DOM.
    const answeredFirstTwo = await answerStage1(page, STAGE1_PLANS.hard, { stopAfter: 2 });
    expect(answeredFirstTwo).toHaveLength(2);
    expect(await currentStage1ItemId(page)).toBe(bank.items[3]?.id);
    await expectNoAnswerKeysInDom(page);
    const answeredFirstThree = await answerStage1(page, STAGE1_PLANS.hard, { stopAfter: 3 });
    expect(answeredFirstThree).toHaveLength(3);
    expect(await currentStage1ItemId(page)).toBe(bank.items[6]?.id);

    // Estado persistido tras 6 respuestas: 4 correctas (R1-01..04) y 2 incorrectas.
    // Mientras está en curso solo se guardan las respuestas (correct/total/route
    // se calculan al completar la etapa 1); el acierto va por respuesta.
    const midway = await fetchStage1Outcome(email);
    expect(midway.sessionStatus).toBe('in_progress');
    expect(midway.stage2Route).toBeNull();
    const midwayAnswers = Object.values(midway.stage1?.answers ?? {});
    expect(midwayAnswers).toHaveLength(6);
    expect(midwayAnswers.filter((entry) => entry.correct === true)).toHaveLength(4);
    expect(midway.stage1?.correct, 'aún sin total al completar').toBeUndefined();

    await pauseStage1(page);
    // /app: bloque 1 en curso y CTA para continuar la etapa 1.
    const continueLink = page.getByRole('link', { name: 'Continue block 1', exact: true });
    await expect(continueLink).toHaveAttribute('href', '/app/placement/stage1');
    await expect(page.getByText(/stage 1 \(coming next\)/)).toHaveCount(0);

    // Retoma: vuelve a la pregunta 7 con las 6 respuestas anteriores guardadas.
    await resumeStage1(page);
    await expect(
      page.getByRole('progressbar', { name: 'Stage 1 progress', exact: true }),
    ).toHaveAttribute('aria-valuenow', '7');
    await expect(page.getByText('Question 7 of 12', { exact: true }).first()).toBeVisible();
    expect(await currentStage1ItemId(page), 'retoma en la pregunta 7').toBe(bank.items[6]?.id);
    const resumed = await fetchStage1Outcome(email);
    const resumedAnswers = Object.values(resumed.stage1?.answers ?? {});
    expect(resumedAnswers).toHaveLength(6);
    expect(resumedAnswers.filter((entry) => entry.correct === true)).toHaveLength(4);
    expect(Object.keys(resumed.stage1?.answers ?? {}).every((key) => key.startsWith('R1-'))).toBe(
      true,
    );

    // Recargar a mitad (simula cerrar/abrir la app) mantiene la pregunta 7 y
    // las 6 respuestas anteriores.
    await page.reload();
    await settleUi(page);
    await expect(
      page.getByRole('progressbar', { name: 'Stage 1 progress', exact: true }),
    ).toHaveAttribute('aria-valuenow', '7');
    expect(await currentStage1ItemId(page), 'tras recargar sigue en la pregunta 7').toBe(
      bank.items[6]?.id,
    );
    expect(await page.getByText('Question 7 of 12', { exact: true }).first().isVisible()).toBe(
      true,
    );

    // Responde las 6 restantes (incluye R1-08 normalizada y R1-09 parcial) → resultado.
    const answeredRest = await answerStage1(page, STAGE1_PLANS.hard);
    expect(answeredRest).toHaveLength(6);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();

    // Persistencia H-107: 8/12 → hard; secciones por marcas (C-03); respuestas guardadas.
    const outcome = await fetchStage1Outcome(email);
    expect(outcome.sessionStatus).toBe('completed');
    expect(outcome.stage2Route).toBe('hard');
    expect(outcome.completedAt).not.toBeNull();
    const stage1 = outcome.stage1;
    expect(stage1, 'result.stage1 persistido').not.toBeNull();
    expect(stage1?.route).toBe('hard');
    expect(stage1?.correct).toBe(8);
    expect(stage1?.total).toBe(12);
    expect(Object.keys(stage1?.answers ?? {})).toHaveLength(12);
    expect(stage1?.sections?.reading).toMatchObject({
      correctItems: 6,
      totalItems: 6,
      marksEarned: 9,
      marksPossible: 9,
    });
    expect(stage1?.sections?.use_of_english).toMatchObject({
      correctItems: 2,
      totalItems: 6,
      marksEarned: 3,
      marksPossible: 8,
    });

    // Part 4: la normalizada cuenta como correcta y la parcial como incorrecta.
    const part4A = bank.items.find((item) => item.id === 'R1-08');
    if (!part4A) throw new Error('Falta R1-08 en el banco');
    const storedA = stage1?.answers?.['R1-08'];
    expect(storedA?.correct, 'R1-08 con mayúsculas/doble espacio aceptada').toBe(true);
    expect(normalizeStage1Answer(storedA?.answer ?? '')).toBe(
      normalizeStage1Answer(responseFor(part4A, STAGE1_PLANS.hard['R1-08']!)),
    );
    const storedB = stage1?.answers?.['R1-09'];
    expect(storedB?.correct, 'R1-09 parcial incorrecta (sin corrección parcial)').toBe(false);
    // Si la parcial contara, habría 9/12 y ruta hard seguiría, pero las marcas
    // de UoE serían 5/8 en vez de 3/8: lo anterior ya lo comprueba.
    expect(stage1?.sections?.use_of_english?.marksEarned).toBe(3);

    // API tras completar: nextStep result, etapa 1 done, ruta y bloque 1 completado.
    const apiAfter = await page.request.get('/api/v1/placement/session');
    expect(apiAfter.status()).toBe(200);
    const after = (await apiAfter.json()) as PlacementSessionBody;
    expect(after.placement.nextStep).toBe('result');
    expect(after.placement.steps.stage1).toBe('done');
    expect(after.placement.blocks[0]?.stage2Route).toBe('hard');
    expect(after.placement.blocks[0]?.completedAt).toBeTruthy();
    expect(after.placement.completedBlocks).toBe(1);
    expect(after.placement.blocks[0]?.status).toBe('completed');
    expect(after.placement.status).toBe('in_progress');
    expect(after.placement.currentBlock).toBe(2);
  });

  test('7/12 → etapa 2 fácil; fuera de lista y parcial incorrectas (sin corrección parcial)', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'stage1-easy');
    await signInFreshLearner(page, email);
    await openStage1(page);
    await settleUi(page);

    const bank = loadRoutingBank();
    const answered = await answerStage1(page, STAGE1_PLANS.easy);
    expect(answered).toHaveLength(12);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();

    const outcome = await fetchStage1Outcome(email);
    expect(outcome.sessionStatus).toBe('completed');
    expect(outcome.stage2Route).toBe('easy');
    const stage1 = outcome.stage1;
    expect(stage1?.route).toBe('easy');
    expect(stage1?.correct).toBe(7);
    expect(stage1?.total).toBe(12);
    expect(stage1?.sections?.reading).toMatchObject({
      correctItems: 6,
      totalItems: 6,
      marksEarned: 9,
      marksPossible: 9,
    });
    expect(stage1?.sections?.use_of_english).toMatchObject({
      correctItems: 1,
      totalItems: 6,
      marksEarned: 1,
      marksPossible: 8,
    });

    // R1-08: variante fuera de la lista de aceptadas → incorrecta.
    const part4A = bank.items.find((item) => item.id === 'R1-08');
    if (!part4A) throw new Error('Falta R1-08 en el banco');
    const storedOut = stage1?.answers?.['R1-08'];
    expect(storedOut?.correct, 'R1-08 fuera de lista incorrecta').toBe(false);
    expect(normalizeStage1Answer(storedOut?.answer ?? '')).toBe(
      normalizeStage1Answer(responseFor(part4A, STAGE1_PLANS.easy['R1-08']!)),
    );
    // R1-09: respuesta parcial → incorrecta.
    expect(stage1?.answers?.['R1-09']?.correct, 'R1-09 parcial incorrecta').toBe(false);

    // API: ruta fácil.
    const apiAfter = await page.request.get('/api/v1/placement/session');
    expect(apiAfter.status()).toBe(200);
    const after = (await apiAfter.json()) as PlacementSessionBody;
    expect(after.placement.blocks[0]?.stage2Route).toBe('easy');
    expect(after.placement.nextStep).toBe('result');
    expect(after.placement.steps.stage1).toBe('done');
    expect(after.placement.completedBlocks).toBe(1);
  });
});
