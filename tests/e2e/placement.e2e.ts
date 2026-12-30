import { expect, test } from '@playwright/test';
import { scoreVocabulary } from '../../src/lib/server/modules/assessment/domain/scoring';
import {
  addMonthsToDate,
  localDateInTimezone,
} from '../../src/lib/server/modules/learner/domain/dates';
import { expectNoAxeViolations, expectNoHorizontalScrollAt320 } from './helpers/a11y';
import {
  cleanupE2eAccounts,
  createInvitedAccount,
  type E2eRole,
} from './helpers/accounts';
import { ensurePhaveImported, fetchPlacementOutcome } from './helpers/content-db';
import {
  answerAndWaitForNext,
  currentItemId,
  fillProfileAndContinue,
  signInFreshLearner,
  signInWithMagicLink,
} from './helpers/placement';
import {
  loadPhaveBank,
  loadSelfAssessmentDescriptors,
  loadVocabBank,
} from './helpers/placement-content';
import { settleUi, tabUntilFocused } from './helpers/signin';

/**
 * R1 · H-104 (primera entrada y estado), H-105 (perfil/metas/autoevaluación)
 * y H-106 (vocabulario y PHaVE) de punta a punta contra Mailpit y la app real.
 *
 * Los ítems, palabras, opciones y claves se leen en runtime de
 * `content/placement/*.yaml`; los tests no los copian. Cada test crea su
 * propia invitación única de learner (o tutor) para no agotar el límite de
 * enlaces por correo (RN-57).
 */

interface PlacementSessionBody {
  placement: {
    status: string;
    currentBlock: number;
    completedBlocks: number;
    nextStep: string | null;
    blocks: Array<{
      block: number;
      status: string;
      durationMinutes: number;
      startedAt: string | null;
      completedAt: string | null;
    }>;
    steps: { profile: string; vocabulary: string; phave: string; stage1?: string };
  };
}

async function createAccount(role: E2eRole, label: string): Promise<string> {
  return createInvitedAccount(role, label);
}

test.describe('R1 · evaluación inicial (H-104, H-105, H-106)', () => {
  test.beforeAll(async () => {
    // H-106 siembra LearnerItem recognized al terminar PHaVE; necesita la lista
    // PHaVE importada en la BD de la app (en CI se importa tras migrar).
    await ensurePhaveImported();
  });

  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('H-104 · GET /api/v1/placement/session: learner nuevo 200, anónimo 401, tutor 403', async ({
    page,
    browser,
    request,
  }) => {
    const email = await createAccount('learner', 'api');
    await signInFreshLearner(page, email);

    const response = await page.request.get('/api/v1/placement/session');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control'] ?? '').toContain('no-store');
    const body = (await response.json()) as PlacementSessionBody;
    expect(body.placement.status).toBe('not_started');
    expect(body.placement.currentBlock).toBe(1);
    expect(body.placement.completedBlocks).toBe(0);
    expect(body.placement.nextStep).toBe('profile');
    expect(body.placement.steps).toEqual({
      profile: 'pending',
      vocabulary: 'pending',
      phave: 'pending',
      stage1: 'pending',
    });
    expect(
      body.placement.blocks.map((block) => ({
        block: block.block,
        status: block.status,
        durationMinutes: block.durationMinutes,
      })),
    ).toEqual([
      { block: 1, status: 'not_started', durationMinutes: 20 },
      { block: 2, status: 'not_started', durationMinutes: 20 },
      { block: 3, status: 'not_started', durationMinutes: 25 },
    ]);
    // El estado no filtra ítems, opciones ni claves de la evaluación.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toMatch(/"(options|answer|correctIndex|words|pseudowords)"/i);

    // Sin sesión: 401 (problem+json desde el hook).
    const anonymous = await request.get('/api/v1/placement/session');
    expect(anonymous.status()).toBe(401);
    expect(anonymous.headers()['content-type'] ?? '').toContain('json');

    // Un tutor no es aprendiz: 403 forbidden_role en la API y 403 en /app.
    const tutorEmail = await createAccount('tutor', 'api-tutor');
    const origin = new URL(page.url()).origin;
    const tutorContext = await browser.newContext({ baseURL: origin });
    const tutorPage = await tutorContext.newPage();
    await signInWithMagicLink(tutorPage, tutorEmail);
    await expect(tutorPage).toHaveURL(/\/account$/);

    const forbiddenApi = await tutorPage.request.get('/api/v1/placement/session');
    expect(forbiddenApi.status()).toBe(403);
    expect(await forbiddenApi.text()).toContain('forbidden_role');

    const forbiddenPage = await tutorPage.goto('/app');
    expect(forbiddenPage?.status()).toBe(403);
    await tutorContext.close();
  });

  test('H-104/H-105 · bienvenida accesible y perfil solo con teclado: minutos, autoevaluación y guardado', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const email = await createAccount('learner', 'perfil');
    await signInFreshLearner(page, email);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // H-104 · primera entrada: título, 3 bloques con duración, "There is no pass or fail".
    await expect(
      page.getByText('There is no pass or fail', { exact: false }).first(),
    ).toBeVisible();
    for (const title of [
      'Block 1 · about 20 min',
      'Block 2 · about 20 min',
      'Block 3 · about 25 min',
    ]) {
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    const progress = page.getByRole('progressbar', { name: 'Assessment progress', exact: true });
    await expect(progress).toHaveAttribute('aria-valuenow', '0');
    await expect(progress).toHaveAttribute('aria-valuemax', '3');
    await expect(page.getByText('0 of 3', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start block 1', exact: true })).toHaveAttribute(
      'href',
      '/app/placement/profile',
    );

    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/app');
    await expectNoHorizontalScrollAt320(page, '/app');

    // Solo teclado: skip link → main → "Start block 1" → Enter.
    await page.keyboard.press('Tab');
    await expect(page.locator(':focus')).toHaveText('Skip to main content');
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();
    await tabUntilFocused(page, 'text:Start block 1');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true }),
    ).toBeVisible();
    await settleUi(page);
    await page.evaluate(() => document.fonts.ready);

    await expectNoAxeViolations(page, '/app/placement/profile');
    await expectNoHorizontalScrollAt320(page, '/app/placement/profile');

    // H-105 · la pantalla no muestra nivel, banda ni "pass"/"fail".
    const profileText = await page.locator('main#main-content').innerText();
    expect(profileText, 'el perfil no debe mostrar nivel/banda/pass/fail').not.toMatch(
      /\b(pass|fail|band|level|B2|C1)\b/i,
    );

    const minutes = page.locator('#minutes');
    const alert = page.getByRole('alert');
    const continueButton = page.getByRole('button', { name: 'Continue', exact: true });

    // Minutos fuera de rango: 3 y 90 → "Choose between 5 and 60 minutes a day".
    await tabUntilFocused(page, '#minutes');
    await page.keyboard.type('3');
    await tabUntilFocused(page, 'text:Continue', 40);
    await page.keyboard.press('Enter');
    await expect(alert).toContainText('Choose between 5 and 60 minutes a day');
    await expect(minutes).toHaveAttribute('aria-invalid', 'true');
    await expect(minutes).toBeFocused();

    await page.keyboard.press('Control+A');
    await page.keyboard.type('90');
    await tabUntilFocused(page, 'text:Continue', 40);
    // H-320: el botón de envío queda bloqueado 1 s tras el clic/Enter anterior
    // (el fallo de cliente no lanza fetch); esperar a que se libere.
    await expect(continueButton).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(alert).toContainText('Choose between 5 and 60 minutes a day');
    await expect(minutes).toBeFocused();

    // Minutos válidos (20) + un interés; sin responder los 10 descriptores →
    // error de autoevaluación y foco en el primer grupo sin responder.
    await page.keyboard.press('Control+A');
    await page.keyboard.type('20');
    await tabUntilFocused(page, 'input[name="interests"]', 3);
    await page.keyboard.press('Space');
    await expect(page.locator('input[name="interests"]').first()).toBeChecked();
    await tabUntilFocused(page, 'text:Continue', 40);
    await expect(continueButton).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(alert).toContainText('Answer all 10 statements before you continue.');
    // El foco va al primer grupo sin responder (SA-01): se comprueba el nombre
    // del radio enfocado, porque cada grupo tiene 4 radios con el mismo `name`.
    await expect
      .poll(async () => page.evaluate(() => document.activeElement?.getAttribute('name')))
      .toBe('SA-01');

    // 10 descriptores con teclado: flecha derecha ×2 = "Quite well" (valor 3).
    const descriptors = loadSelfAssessmentDescriptors();
    expect(descriptors).toHaveLength(10);
    for (let index = 0; index < descriptors.length; index += 1) {
      const descriptor = descriptors[index];
      if (!descriptor) throw new Error('descriptor ausente');
      if (index === 0) {
        await expect
          .poll(async () => page.evaluate(() => document.activeElement?.getAttribute('name')))
          .toBe(descriptor.id);
      } else {
        await tabUntilFocused(page, `input[name="${descriptor.id}"]`, 6);
      }
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(
        page.locator(`input[name="${descriptor.id}"][value="3"]`),
        `descriptor ${descriptor.id}: Quite well seleccionado`,
      ).toBeChecked();
    }
    await tabUntilFocused(page, 'text:Continue', 4);
    await expect(continueButton).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/app\/placement\/vocab$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true }),
    ).toBeVisible();
    await settleUi(page);

    // H-106 · vocabulario: axe, 320 px y primera respuesta con teclado.
    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/app/placement/vocab (words)');
    await expectNoHorizontalScrollAt320(page, '/app/placement/vocab (words)');

    const vocabBank = loadVocabBank();
    const pseudowords = new Set(vocabBank.pseudowords.map((word) => word.toLowerCase()));
    const firstId = await currentItemId(page);
    const firstAnswer = pseudowords.has(firstId.toLowerCase()) ? 'yes' : 'no';
    await tabUntilFocused(page, firstAnswer === 'yes' ? 'text:Yes' : 'text:No', 15);
    await page.keyboard.press('Enter');
    await expect(page.locator('input[name="itemId"]')).not.toHaveValue(firstId);
    await settleUi(page);
    const nextId = await currentItemId(page);

    // H-104 · Pause → /app → "Continue block 1" → vuelve al ítem pendiente.
    await page.getByRole('link', { name: 'Pause', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
    const continueLink = page.getByRole('link', { name: 'Continue block 1', exact: true });
    await expect(continueLink).toBeVisible();
    await settleUi(page);
    await continueLink.click();
    await expect(page).toHaveURL(/\/app\/placement\/vocab$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true }),
    ).toBeVisible();
    expect(await currentItemId(page), 'retoma el ítem pendiente').toBe(nextId);
  });

  test('H-105/CU-03 · cambiar metas en Account: minutos y fecha se guardan y el perfil queda prefijado', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const email = await createAccount('learner', 'account-goals');
    await signInFreshLearner(page, email);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // "Con la evaluación iniciada": perfil H-105 guardado (el bloque 1 sigue en curso).
    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await fillProfileAndContinue(page, { minutes: 20 });

    // Account → Goals and preferences (CU-03).
    await page.goto('/account');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Goals and preferences', exact: true }),
    ).toBeVisible();
    await page.waitForLoadState('networkidle');
    await settleUi(page);
    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/account (goals)');
    await expectNoHorizontalScrollAt320(page, '/account (goals)');

    const futureDate = addMonthsToDate(localDateInTimezone(new Date(), 'America/Bogota'), 2);
    await page.getByLabel('Minutes a day', { exact: true }).fill('35');
    await page.getByRole('radio', { name: 'I know my exam date', exact: true }).check();
    await page.getByLabel('Exam date', { exact: true }).fill(futureDate);
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();

    await expect(page).toHaveURL(/\/account\?saved=1$/);
    await expect(page.getByRole('status').first()).toContainText('Your goals are saved.');

    // Recargar Account: los valores quedaron persistidos.
    await page.goto('/account');
    await expect(page.getByLabel('Minutes a day', { exact: true })).toHaveValue('35');
    await expect(page.getByRole('radio', { name: 'I know my exam date', exact: true })).toBeChecked();
    await expect(page.getByLabel('Exam date', { exact: true })).toHaveValue(futureDate);
    // Sign out sigue disponible en Account.
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();

    // El perfil de la evaluación queda prefijado con las metas nuevas y el
    // perfil sigue completo: `/app` ofrece continuar el bloque 1 (vocab).
    await page.goto('/app/placement/profile');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel('Minutes a day', { exact: true })).toHaveValue('35');
    await expect(page.getByRole('radio', { name: 'I know my exam date', exact: true })).toBeChecked();
    await expect(page.getByLabel('Exam date', { exact: true })).toHaveValue(futureDate);

    await page.goto('/app');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue block 1', exact: true })).toBeVisible();
  });

  test('H-106 · vocabulario y PHaVE: rango corregido, poca fiabilidad y banda inicial 2', { tag: '@critical' }, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createAccount('learner', 'vocab');
    await signInFreshLearner(page, email);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await fillProfileAndContinue(page, { minutes: 20 });

    // ---------- Fase de palabras (80) ----------
    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/app/placement/vocab (words)');
    await expectNoHorizontalScrollAt320(page, '/app/placement/vocab (words)');

    const vocabBank = loadVocabBank();
    const pseudowords = new Set(vocabBank.pseudowords.map((word) => word.toLowerCase()));
    // Plan: "Yes" a las 5 primeras palabras reales de cada banda (h = 0,5) y a
    // exactamente 6 pseudopalabras (f = 0,30 → poco fiable, rango ±30 %).
    const realYes = new Set(
      vocabBank.bands.flatMap((band) =>
        band.words.slice(0, Math.ceil(band.words.length / 2)).map((word) => word.toLowerCase()),
      ),
    );
    let pseudowordsMarkedYes = 0;

    for (let index = 0; index < 80; index += 1) {
      await expect(
        page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true }),
      ).toBeVisible();
      const itemId = await currentItemId(page);
      let answer: 'yes' | 'no';
      if (pseudowords.has(itemId.toLowerCase())) {
        answer = pseudowordsMarkedYes < 6 ? 'yes' : 'no';
        if (answer === 'yes') pseudowordsMarkedYes += 1;
      } else {
        answer = realYes.has(itemId.toLowerCase()) ? 'yes' : 'no';
      }

      if (index < 79) {
        await answerAndWaitForNext(page, answer, itemId);
      } else {
        await page.locator(`button[name="answer"][value="${answer}"]`).click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'What does the phrasal verb mean here?',
            exact: true,
          }),
        ).toBeVisible();
      }
    }
    expect(pseudowordsMarkedYes, 'se marcaron 6 pseudopalabras como conocidas').toBe(6);

    // ---------- Fase de phrasal verbs (20) ----------
    await settleUi(page);
    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/app/placement/vocab (phrases)');
    await expectNoHorizontalScrollAt320(page, '/app/placement/vocab (phrases)');

    const phaveItems = new Map(loadPhaveBank().map((item) => [item.id, item]));
    // Plan: 9/10 correctas en banda 1 y 4/10 en banda 2 → banda inicial 2.
    const correctTarget: Record<number, number> = { 1: 9, 2: 4 };
    const correctSoFar: Record<number, number> = { 1: 0, 2: 0 };
    for (let index = 0; index < 20; index += 1) {
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: 'What does the phrasal verb mean here?',
          exact: true,
        }),
      ).toBeVisible();
      const itemId = await currentItemId(page);
      const item = phaveItems.get(itemId);
      if (!item) throw new Error(`Ítem PHaVE desconocido en el DOM: ${itemId}`);
      const target = correctTarget[item.band] ?? 0;
      const soFar = correctSoFar[item.band] ?? 0;
      const pickCorrect = soFar < target;
      const answerIndex = pickCorrect ? item.answer : (item.answer + 1) % item.options.length;
      if (pickCorrect) correctSoFar[item.band] = soFar + 1;

      if (index < 19) {
        await answerAndWaitForNext(page, String(answerIndex), itemId);
      } else {
        await page.locator(`button[name="answer"][value="${answerIndex}"]`).click();
        await expect(
          page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
        ).toBeVisible();
      }
    }
    expect(correctSoFar[1]).toBe(9);
    expect(correctSoFar[2]).toBe(4);

    // ---------- Resultado en la misma pantalla ----------
    await settleUi(page);
    await page.evaluate(() => document.fonts.ready);
    await expectNoAxeViolations(page, '/app/placement/vocab (result)');
    await expectNoHorizontalScrollAt320(page, '/app/placement/vocab (result)');

    // Rango esperado calculado con el scoring real y el banco leído en runtime.
    const expected = scoreVocabulary(
      { bands: vocabBank.bands, pseudowords: vocabBank.pseudowords },
      [...realYes, ...vocabBank.pseudowords.slice(0, 6)],
    );
    expect(expected.unreliable, 'f = 0,30 > 0,25').toBe(true);
    expect(expected.range.lo).toBeLessThan(expected.range.hi);
    const formatter = new Intl.NumberFormat('en-GB');
    const expectedRange = `Between ${formatter.format(expected.range.lo)} and ${formatter.format(expected.range.hi)} words`;
    await expect(page.getByText(expectedRange, { exact: true })).toBeVisible();
    await expect(page.getByText('Low reliability', { exact: true })).toBeVisible();
    await expect(page.getByText('Band 2', { exact: true })).toBeVisible();
    await expect(
      page.getByText("We'll start your phrasal verbs at band 2.", { exact: true }),
    ).toBeVisible();
    // RN-45: se presenta como punto de partida, no como aprobado/reprobado.
    await expect(page.getByText('There is no pass or fail', { exact: false }).first()).toBeVisible();

    // Persistencia H-106: 13 acepciones reconocidas (9 + 4) sembradas como
    // LearnerItem recognized con las dos tarjetas; resultado en placement_sessions.
    const outcome = await fetchPlacementOutcome(email);
    expect(outcome.learnerItemsRecognized, 'reconocidas con origin placement').toBe(13);
    expect(outcome.learnerItemsWithBothCards, 'receptiva y productiva no nulas').toBe(13);
    expect(outcome.sessionStatus).toBe('in_progress');
    expect(outcome.result?.phave?.initialBand).toBe(2);
    expect(outcome.result?.phave?.recognizedCount).toBe(13);
    expect(outcome.result?.vocabulary?.unreliable).toBe(true);
    expect(outcome.result?.vocabulary?.range).toEqual(expected.range);

    // Encargo tanda 2 · hallazgo 33: el CTA principal tras vocabulario/PHaVE es
    // "Continue Block 1" hacia la etapa 1 (Use of English y Reading); ya no
    // "Go to your account" (Account sigue en el topbar).
    const continueCta = page.getByRole('link', { name: 'Continue Block 1', exact: true });
    const backCta = page.getByRole('link', { name: 'Back to your starting point', exact: true });
    await expect(continueCta).toHaveAttribute('href', '/app/placement/stage1');
    await expect(page.getByRole('link', { name: 'Go to your account', exact: true })).toHaveCount(0);
    await expect(backCta).toHaveAttribute('href', '/app');

    // H-104/H-107 tras H-106: hub con el bloque 1 en curso y CTA para seguir
    // con la etapa 1 (ya no se anuncia "stage 1 (coming next)" ni hay CTA de
    // cuenta como botón principal; el enlace Account del topbar sigue).
    await backCta.click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByText('Next: Use of English and Reading stage 1 (coming next).', { exact: true }),
    ).toHaveCount(0);
    const continueBlock = page.getByRole('link', { name: 'Continue block 1', exact: true });
    await expect(continueBlock).toBeVisible();
    await expect(continueBlock).toHaveAttribute('href', '/app/placement/stage1');
    await expect(page.getByRole('link', { name: 'Go to your account', exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('progressbar', { name: 'Assessment progress', exact: true }),
    ).toHaveAttribute('aria-valuenow', '0');
    await expect(page.getByRole('link', { name: 'Account', exact: true })).toBeVisible();

    // La cuenta sigue accesible desde el enlace Account del topbar.
    await page.getByRole('link', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
  });
});
