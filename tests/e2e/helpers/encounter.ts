import { expect, type Page } from '@playwright/test';
import { loadEncounterCards, readPracticeProgress, type EncounterCard } from './practice';
import { settleUi } from './signin';

/**
 * Helpers de H-207 · FirstEncounter (ficha del primer encuentro en
 * `/app/practice/session`). La ficha se resuelve por `data-card-id` leyendo C-08 en
 * runtime; los textos de la ficha no se copian a los tests ni a los mensajes
 * de fallo.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EncounterTurn {
  cardId: string;
  senseId: string;
  learnerItemId: string;
  attemptId: string;
  progress: { current: number; total: number };
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Espera la fase `first_encounter` con la ficha hidratada (`attemptId` UUID). */
export async function waitForFirstEncounter(page: Page): Promise<EncounterTurn> {
  await expect(page.locator('main .practice[data-phase="first_encounter"]')).toBeVisible();
  const article = page.locator('article.first-encounter');
  await expect(article).toBeVisible();
  const attemptInput = article.locator('input[name="attemptId"]').first();
  await expect(attemptInput, 'ficha hidratada (attemptId UUID)').toHaveValue(UUID);
  const cardId = await article.getAttribute('data-card-id');
  const senseId = await article.getAttribute('data-sense-id');
  if (!cardId || !senseId) throw new Error('La ficha no expone data-card-id/data-sense-id');
  return {
    cardId,
    senseId,
    learnerItemId: await article.locator('input[name="learnerItemId"]').first().inputValue(),
    attemptId: await attemptInput.inputValue(),
    progress: await readPracticeProgress(page),
  };
}

/** Tras Check and continue / report: siguiente ficha, actividad o cierre. */
export async function waitForEncounterAdvance(
  page: Page,
  previousCardId: string,
): Promise<'next' | 'close' | 'activity'> {
  await expect
    .poll(
      async () => {
        const closeTitle = page.locator('#session-close-title');
        if ((await closeTitle.count()) > 0 && (await closeTitle.first().isVisible())) return 'close';
        const fe = page.locator('article.first-encounter');
        if ((await fe.count()) > 0) {
          const id = await fe.first().getAttribute('data-card-id').catch(() => null);
          if (id && id !== previousCardId) return 'next';
          // Misma ficha: puede estar re-renderizándose tras el submit.
          const attempt = await fe
            .first()
            .locator('input[name="attemptId"]')
            .first()
            .inputValue()
            .catch(() => '');
          return id && id !== previousCardId && attempt ? 'next' : 'pending';
        }
        const activity = page.locator('article.activity');
        if ((await activity.count()) > 0) return 'activity';
        return 'pending';
      },
      // La suite larga (H-205 PR2 + sync) puede tardar más en dev; 45 s evita
      // falsos negativos sin ocultar un cuelgue real (mismo criterio que
      // stage1.ts/placement).
      { timeout: 45_000 },
    )
    .not.toBe('pending');
  if (await page.locator('#session-close-title').isVisible().catch(() => false)) return 'close';
  if ((await page.locator('article.first-encounter').count()) > 0) return 'next';
  return 'activity';
}

/**
 * Comprueba la ficha visible contra C-08: forma, definición, usage, contexto,
 * partners, otro registro y metáfora (en la pantalla principal); en R1 sin
 * audio/imagen/IPA/More; sin claves/aceptadas en DOM/inputs antes de responder.
 */
export async function expectFirstEncounterCard(
  page: Page,
  card: EncounterCard,
  cards: Map<string, EncounterCard> = loadEncounterCards(),
): Promise<void> {
  const article = page.locator('article.first-encounter');
  await expect(article).toHaveAttribute('data-card-id', card.id);
  await expect(article).toHaveAttribute('data-status', 'unreviewed');
  await expect(article.locator('#encounter-ai')).toHaveText('AI-generated card');
  await expect(article.locator('#encounter-form')).toHaveText(card.form.trim());

  // Ficha: definición, usage, contexto, partners y otro registro (sin copiar textos a fallos).
  const definition = article.locator('#encounter-definition');
  await expect(definition).toBeVisible();
  expect(
    normalize(await definition.innerText()).includes(normalize(card.definition)),
    'la definición de C-08 aparece en la ficha',
  ).toBe(true);
  if (typeof card.usage_pct === 'number') {
    const usage = article.locator('#encounter-usage');
    await expect(usage).toBeVisible();
    expect(
      normalize(await usage.innerText()).includes(`${card.usage_pct}% of uses`),
      'usage_pct de PHaVE visible en la ficha',
    ).toBe(true);
  }
  // H-310: en una acepción nueva de un verbo conocido (compare mode) la ficha
  // muestra «New meaning of a verb you know» y no el contexto del libro.
  const compareMode = (await article.locator('#encounter-new-meaning').count()) > 0;
  if (compareMode) {
    await expect(article.locator('#encounter-new-meaning')).toBeVisible();
  } else {
    const context = article.locator('#encounter-context');
    await expect(context).toBeVisible();
    if (card.example_context) {
      expect(
        normalize(await context.innerText()).includes(normalize(card.example_context)),
        'el ejemplo/contexto de C-08 aparece en la ficha',
      ).toBe(true);
    }
  }
  await expect(article.locator('#encounter-partners')).toBeVisible();
  await expect(article.locator('#encounter-other-register')).toBeVisible();
  if (card.example_other_register) {
    expect(
      normalize(await article.locator('#encounter-other-register').innerText()).includes(
        normalize(card.example_other_register),
      ),
      'el ejemplo en otro registro aparece en la ficha',
    ).toBe(true);
  }

  // Idiomática/abstracta: la metáfora de C-08 se ve en la pantalla principal (sin desplegar nada).
  if (card.metaphor && card.metaphor.trim().length > 0) {
    const metaphor = article.locator('#encounter-metaphor');
    await expect(metaphor, 'la metáfora se ve en la pantalla principal').toBeVisible();
    const metaphorText = normalize(await metaphor.innerText());
    expect(metaphorText, 'la metáfora incluye su título').toContain('metaphor');
    expect(metaphorText, 'la metáfora de C-08 aparece en la pantalla principal').toContain(
      normalize(card.metaphor),
    );
    await expect(article.locator('#encounter-more-toggle'), 'sin More si no es directional').toHaveCount(
      0,
    );
  }

  // R1 sin imagen, IPA, More ni otras acepciones. H-210: `#encounter-audio` es
  // un botón real cuando la ficha C-08 tiene audio provisionado (p. ej. `c1`
  // local con audio 288); en CI sin audio no aparece. El botón (y el 404 sin
  // audio) se cubren en `h210-audio.e2e.ts`; aquí solo se exige que, si está,
  // sea visible (no un hueco/placeholder).
  const audioButton = article.locator('#encounter-audio');
  if ((await audioButton.count()) > 0) {
    await expect(audioButton, 'audio H-210 visible si la ficha tiene audio').toBeVisible();
  }
  await expect(article.locator('figure.first-encounter__figure'), 'R1 sin imagen').toHaveCount(0);
  await expect(article.locator('#encounter-ipa'), 'R1 sin IPA').toHaveCount(0);
  await expect(article.locator('#encounter-more'), 'sin panel More').toHaveCount(0);
  await expect(article.locator('#encounter-other-senses'), 'sin otras acepciones').toHaveCount(0);

  // "Sin claves": DOM/inputs visibles y ocultos solo con los campos acordados;
  // nada de acceptedLemmas/correctIndex/expected; sin reveal antes de 2 fallos.
  const names = await article
    .locator('input, textarea, select')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('name')));
  const allowed = new Set([
    'learnerItemId',
    'attemptId',
    'nowYou',
    'nowYouAttempts',
    'copied',
    'latencyMs',
    'personalSentence',
    'cardId',
  ]);
  for (const name of names) {
    expect(name === null || allowed.has(name), `input no acordado en la ficha: ${String(name)}`).toBe(
      true,
    );
  }
  const hiddenNames = await article
    .locator('form#encounter-answer-form input[type="hidden"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('name')));
  expect(hiddenNames).toEqual([
    'learnerItemId',
    'attemptId',
    'nowYou',
    'nowYouAttempts',
    'copied',
    'latencyMs',
  ]);
  await expect(article.locator('#encounter-reveal'), 'sin reveal antes de 2 fallos').toHaveCount(0);
  await expect(article.locator('#encounter-reveal-answer')).toHaveCount(0);
  await expect(article.locator('#encounter-answer'), 'input vacío antes de responder').toHaveValue('');
  const articleText = await article.innerText();
  expect(articleText, 'sin nombres de claves en el DOM').not.toMatch(
    /acceptedLemmas|accepted_lemmas|correctIndex|correct_index/,
  );
  const select = cards.get(card.id);
  expect(select, 'ficha C-08 conocida').toBeDefined();
}

/** Rellena la respuesta de Now you y pulsa Check and continue. */
export async function fillEncounterAnswer(page: Page, text: string): Promise<void> {
  const input = page.locator('#encounter-answer');
  await expect(input).toBeVisible();
  await input.fill(text);
}

export async function submitEncounter(page: Page): Promise<void> {
  // En frío el primer submit puede caer antes de que Svelte hidrate: el form
  // haría submit nativo y recargaría la misma ficha. Se espera a que la página
  // esté asentada (networkidle + dos frames) antes de pulsar.
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await settleUi(page);
  await page.locator('#encounter-submit').click();
}

/**
 * H-307: tras enviar una frase propia puede mostrarse el feedback con Continue.
 * Los flujos previos (H-207/H-305/sesión) deben pulsarlo para seguir; si no
 * aparece (p. ej. pendingTomorrow de RN-01) se continúa con el flujo antiguo.
 */
async function continueSentenceFeedbackIfShown(page: Page): Promise<void> {
  const feedback = page.locator('#encounter-sentence-feedback');
  const shown = await feedback
    .waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return;
  const cont = page.locator('#encounter-sentence-feedback-continue');
  await expect(cont, 'H-307: Continue del feedback de frase propia').toBeVisible({
    timeout: 45_000,
  });
  await cont.click();
  await expect(feedback).toHaveCount(0);
}

/** Respuesta correcta en el primer intento (lema base de C-08) + frase propia opcional. */
export async function answerEncounterCorrectly(
  page: Page,
  card: EncounterCard,
  options: { personalSentence?: string } = {},
): Promise<EncounterTurn> {
  const turn = await waitForFirstEncounter(page);
  const accepted = (card.now_you.accepted_lemmas[0] ?? '').trim();
  if (!accepted) throw new Error(`${card.id}: C-08 sin lema aceptado`);
  await fillEncounterAnswer(page, accepted);
  if (options.personalSentence !== undefined) {
    await page.locator('#encounter-own-sentence').fill(options.personalSentence);
  }
  await submitEncounter(page);
  if (options.personalSentence !== undefined) await continueSentenceFeedbackIfShown(page);
  const outcome = await waitForEncounterAdvance(page, turn.cardId);
  if (outcome === 'next') await waitForFirstEncounter(page);
  return turn;
}

export interface RevealedEncounter {
  turn: EncounterTurn;
  answer: string;
}

/**
 * Falla dos intentos, comprueba el reveal, copia la respuesta exactamente y
 * envía (con frase propia opcional). Devuelve la ficha y la respuesta revelada.
 */
export async function failTwiceRevealAndCopy(
  page: Page,
  options: { personalSentence?: string } = {},
): Promise<RevealedEncounter> {
  const turn = await waitForFirstEncounter(page);
  const article = page.locator('article.first-encounter');
  const answerInput = article.locator('#encounter-answer');
  const feedback = article.locator('#encounter-feedback');

  // Vacío no consume intento (se prueba en el e2e principal; aquí ya hay intentos).
  // 1.er fallo.
  await fillEncounterAnswer(page, 'not the missing words');
  await submitEncounter(page);
  await expect(feedback.locator('.alert__title')).toHaveText('Not quite');
  await expect(feedback).toContainText('Try again. You have one more attempt.');
  await expect(article.locator('#encounter-attempt')).toHaveText('Attempt 2 of 2');
  await expect(answerInput, 'no se borra lo tecleado tras el 1.er fallo').toHaveValue(
    'not the missing words',
  );

  // 2.º fallo → reveal + copia obligatoria.
  await fillEncounterAnswer(page, 'still not the missing words');
  await submitEncounter(page);
  const reveal = article.locator('#encounter-reveal');
  await expect(reveal, 'tras 2 fallos se muestra la respuesta').toBeVisible();
  await expect(reveal).toContainText('Type it once to finish.');
  const answer = (await article.locator('#encounter-reveal-answer').innerText()).trim();
  expect(answer.length, 'respuesta revelada no vacía').toBeGreaterThan(0);
  await expect(article.locator('#encounter-attempt'), 'sin contador en estado copia').toHaveCount(0);
  await expect(article.locator('#encounter-answer-hint')).toHaveText(
    'Copy the answer exactly, then check.',
  );

  // Copia incorrecta: no consume intento, sigue el reveal.
  await fillEncounterAnswer(page, 'not the revealed answer');
  await submitEncounter(page);
  await expect(article.locator('#encounter-error')).toContainText(
    'Type the answer exactly as shown.',
  );
  await expect(reveal).toBeVisible();
  await expect(answerInput).toBeFocused();

  // Copia exacta (con puntuación final permitida) + frase propia opcional.
  await fillEncounterAnswer(page, `${answer}.`);
  if (options.personalSentence !== undefined) {
    await page.locator('#encounter-own-sentence').fill(options.personalSentence);
  }
  await submitEncounter(page);
  if (options.personalSentence !== undefined) await continueSentenceFeedbackIfShown(page);
  const outcome = await waitForEncounterAdvance(page, turn.cardId);
  if (outcome === 'next') await waitForFirstEncounter(page);
  return { turn, answer };
}

/** Abre el report, comprueba confirmación/foco/Escape/Cancel y envía el reporte. */
export async function reportCurrentEncounter(
  page: Page,
  options: { testEscapeAndCancel?: boolean } = {},
): Promise<EncounterTurn> {
  const turn = await waitForFirstEncounter(page);
  const reportButton = page.locator('#encounter-report');
  await reportButton.click();
  const confirm = page.locator('#encounter-report-confirm');
  await expect(confirm, 'confirmación de report').toBeVisible();
  await expect(confirm).toHaveAttribute('role', 'group');
  await expect(page.locator('#encounter-report-title')).toHaveText('Report this card?');
  await expect(confirm).toContainText(
    "If something is wrong with this card, report it. It won't be shown in your practice again.",
  );
  await expect(page.locator('#encounter-report-cancel'), 'foco inicial en Cancel').toBeFocused();

  if (options.testEscapeAndCancel) {
    // Escape cierra y devuelve el foco a "Report a problem".
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(reportButton).toBeFocused();
    // Cancel cierra y devuelve el foco.
    await reportButton.click();
    await expect(confirm).toBeVisible();
    await page.locator('#encounter-report-cancel').click();
    await expect(confirm).toHaveCount(0);
    await expect(reportButton).toBeFocused();
    // Reabrir y reportar.
    await reportButton.click();
    await expect(confirm).toBeVisible();
  }

  await page.locator('#encounter-report-submit').click();
  const outcome = await waitForEncounterAdvance(page, turn.cardId);
  if (outcome === 'next') await waitForFirstEncounter(page);
  return turn;
}
