import { expect, test } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  completeBlock1Vocab,
  openStage1FromResult,
  type PhaveHeaderCheck,
} from './helpers/block1';
import { fetchPlacementOutcome } from './helpers/content-db';
import {
  LEARNER_TABLES,
  fetchContentFingerprint,
  fetchLearnerItems,
  fetchLearnerState,
  fetchPlacementSession,
  seedPlanAdjustment,
  simulateOldPhaveSession,
  type LearnerState,
} from './helpers/phase2-db';
import {
  answerAndWaitForNext,
  currentItemId,
  fillProfileAndContinue,
  signInFreshLearner,
} from './helpers/placement';
import { loadPhaveBank } from './helpers/placement-content';
import { STAGE1_PLANS, answerStage1 } from './helpers/stage1';
import { settleUi } from './helpers/signin';
import { expectNoAxeViolations } from './helpers/a11y';

/**
 * Phase 2 · #190 (reset de progreso del aprendiz) + #191/#192 (forma completa
 * del verbo PHaVE en el encabezado y sesiones antiguas sin recalcular).
 *
 * Un solo flujo real:
 * 1. Learner A completa bloque 1 (perfil → 80 palabras → 20 phrasal verbs con
 *    encabezado `displayVerb` → etapa 1 → result → Today con una tarea Done).
 *    Learner B avanza solo perfil + 1 palabra (debe quedar intacto).
 * 2. Se simula una sesión H-106 "antigua" (resultado PHaVE persistido con banda
 *    inicial 1 y 0 reconocidas, tarjetas degradadas): recargar `vocab`/`/app`/
 *    API no recalcula ni re-siembra (sigue banda 1 y 0 reconocidas).
 * 3. En `/account`: botón "Reset test progress" → confirmación inline (foco,
 *    Cancel, Escape) → "Yes, reset my progress" → 303 `/account?reset=1`,
 *    Alert de éxito, metas desaparecen, cuenta/sesión siguen. En BD: las 8
 *    tablas del learner A a 0; B intacto; identidad/invitación/sesión/content
 *    intactos; auditoría `learner.progress_reset` con actor=subject=A, counts
 *    exactos y sin PII.
 * 4. `/app` vuelve a "Find your starting point" (Start block 1, 0/3) y se
 *    repite el flujo: perfil → 80+20 (encabezados `displayVerb`) → etapa 1 →
 *    result. Los datos se recrean (13 reconocidas, 5 estimaciones, 7
 *    observaciones, 2 snapshots) con la versión actual del banco.
 *
 * El YAML se lee en runtime; el test no copia ítems, opciones ni claves.
 * La UI de reset solo existe con `ALLOW_LEARNER_RESET=true` (dev/CI local); el
 * caso flag off se cubre en integración/CLI (auth-dev/infra-dev).
 */

const REFLECTION = "I compared two opinions and noted the writer's stance.";

function expectPhaveHeaders(headers: PhaveHeaderCheck[] | undefined): void {
  expect(headers, 'se comprobaron los encabezados PHaVE').toBeDefined();
  expect(headers).toHaveLength(20);
  const bank = loadPhaveBank();
  const expectedDisplayItems = bank.filter((item) => item.display_verb !== undefined);
  expect(expectedDisplayItems.length, 'items con forma a mostrar en el banco').toBeGreaterThan(0);
  for (const header of headers ?? []) {
    expect(
      header.shown,
      `${header.id}: el encabezado muestra la forma completa (display_verb ?? verb)`,
    ).toBe(`Phrasal verb: ${header.expected}`);
    if (header.hasDisplayVerb) {
      // Forma completa de 3 palabras: no se queda en el verbo base de 2.
      expect(header.expected.split(/\s+/), `${header.id}: 3 palabras`).toHaveLength(3);
      expect(header.expected, `${header.id}: no es solo el verbo base`).not.toBe(header.verb);
      expect(header.shown, `${header.id}: no muestra solo 2 palabras`).not.toBe(
        `Phrasal verb: ${header.verb}`,
      );
    } else {
      expect(header.expected, `${header.id}: sin display_verb usa verb`).toBe(header.verb);
    }
  }
  const seenDisplay = headers?.filter((header) => header.hasDisplayVerb) ?? [];
  expect(
    seenDisplay.map((header) => header.id).sort(),
    'se vieron todos los ítems con display_verb',
  ).toEqual(expectedDisplayItems.map((item) => item.id).sort());
}

function expectedCounts(state: LearnerState): Record<string, number> {
  return Object.fromEntries(
    LEARNER_TABLES.map((table) => [table, state.counts[table] ?? 0] as const),
  );
}

test.describe('Phase 2 · reset de progreso y PHaVE con forma completa', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('#190 + #191/#192: reset en /account, repetición del flujo, otro learner intacto, auditoría sin PII y sesión antigua sin recalcular', async ({
    page,
    browser,
  }) => {
    test.setTimeout(480_000);

    // -----------------------------------------------------------------
    // Learner A: bloque 1 completo con la versión actual del banco.
    // -----------------------------------------------------------------
    const emailA = await createInvitedAccount('learner', 'phase2-reset');
    await signInFreshLearner(page, emailA);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const origin = new URL(page.url()).origin;
    await expectNoAxeViolations(page, '/app tras login');

    // Learner B: perfil + una palabra; debe quedar intacto tras el reset de A.
    const emailB = await createInvitedAccount('learner', 'phase2-other');
    const bContext = await browser.newContext({ baseURL: origin });
    const bPage = await bContext.newPage();
    await signInFreshLearner(bPage, emailB);
    await bPage.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(bPage).toHaveURL(/\/app\/placement\/profile$/);
    await fillProfileAndContinue(bPage, { minutes: 20 });
    const firstWordB = await currentItemId(bPage);
    await answerAndWaitForNext(bPage, 'yes', firstWordB);
    await settleUi(bPage);
    const stateB = await fetchLearnerState(emailB);
    expect(stateB.counts['learner.profiles'], 'B: perfil').toBe(1);
    expect(stateB.counts['assessment.placement_sessions'], 'B: sesión con 1 palabra').toBe(1);
    // Las palabras de H-106 se guardan en result.wordAnswers; learner_items solo
    // se siembran al reconocer phrasal verbs (B aún no ha llegado a PHaVE).
    expect(stateB.counts['learner.learner_items'], 'B: sin ítems sembrados aún').toBe(0);
    const bSession = await fetchPlacementSession(emailB);
    const bWordAnswers = (
      bSession?.result as { wordAnswers?: Record<string, unknown> } | null
    )?.wordAnswers;
    expect(
      Object.keys(bWordAnswers ?? {}),
      'B: su respuesta de vocabulario persiste en result.wordAnswers',
    ).toHaveLength(1);

    // A: perfil → 80 palabras → 20 phrasal verbs (encabezado displayVerb) → H-106.
    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    const firstBlock = await completeBlock1Vocab(page, { minutes: 20, checkPhaveHeader: true });
    expectPhaveHeaders(firstBlock.phaveHeaders);
    await expect(
      page.getByText("We'll start your phrasal verbs at band 2.", { exact: true }),
    ).toBeVisible();
    const firstPhaveOutcome = await fetchPlacementOutcome(emailA);
    expect(firstPhaveOutcome.learnerItemsRecognized, 'A: 13 reconocidas (H-106)').toBe(13);
    const sessionBefore = await fetchPlacementSession(emailA);
    expect(sessionBefore?.status).toBe('in_progress');
    expect(sessionBefore?.contentReleaseId).toBeTruthy();

    // Etapa 1 → result → Today (una tarea guiada de Listening Done) → /app Done.
    await openStage1FromResult(page);
    await answerStage1(page, STAGE1_PLANS.hard);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Start my plan', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    const listeningTask = page.locator('article.guided-task').filter({ hasText: 'Listening' }).first();
    await expect(listeningTask).toBeVisible();
    await listeningTask.getByLabel('Your reflection', { exact: true }).fill(REFLECTION);
    await listeningTask.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today\?saved=1$/);
    await expect(page.getByText('Done. Your reflection is saved.', { exact: true })).toBeVisible();

    await page.goto('/app');
    // H-401: hub con bloque 1 Done y bloque 2 In progress/Start Block 2; ya no
    // muestra el antiguo “Block 1 is complete…”; el resultado H-108 sigue en su ruta/Today.
    await expect(
      page.getByText('Block 1 is complete. Your starting point and plan are ready.', {
        exact: true,
      }),
    ).toHaveCount(0);
    const block2Cta = page.locator('#placement-block2-cta');
    await expect(block2Cta).toBeVisible();
    await expect(block2Cta).toHaveText('Start Block 2');
    await expect(block2Cta).toHaveAttribute('href', '/app/placement/stage2');
    await expect(block2Cta).toHaveAttribute('data-block', 'block2');
    await expect(page.getByText('In progress', { exact: true })).toBeVisible();

    // Ajuste de plan activo (fixture): el reset también debe vaciar plan_adjustments.
    await seedPlanAdjustment(emailA);
    const stateA = await fetchLearnerState(emailA);
    expect(expectedCounts(stateA), 'A: las 8 tablas tienen datos antes del reset').toEqual({
      'learner.learner_items': 13,
      'learner.profiles': 1,
      'assessment.placement_sessions': 1,
      'assessment.estimates': 5,
      'assessment.score_observations': 7,
      'planning.plan_snapshots': 2,
      'planning.plan_adjustments': 1,
      'planning.slot_completions': 1,
    });
    expect(stateA.resetAudits, 'A: aún sin reset auditado').toHaveLength(0);
    const contentBefore = await fetchContentFingerprint();
    const contentFingerprintBefore = JSON.stringify(contentBefore);

    // -----------------------------------------------------------------
    // Sesión "1.0.0": resultado PHaVE persistido con banda 1 y 0 reconocidas.
    // Al recargar no debe recalcularse ni re-sembrarse.
    // -----------------------------------------------------------------
    await simulateOldPhaveSession(emailA);
    await page.goto('/app/placement/vocab');
    await settleUi(page);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("We'll start your phrasal verbs at band 1.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Band 1', { exact: true })).toBeVisible();
    const oldSession = await fetchPlacementSession(emailA);
    const oldPhave = (
      oldSession?.result as { phave?: { initialBand?: number; recognizedCount?: number; recognizedItemIds?: string[] } }
    )?.phave;
    expect(oldPhave?.initialBand, 'banda persistida (no recalculada a 2)').toBe(1);
    expect(oldPhave?.recognizedCount, 'reconocidas persistidas (no re-sembradas)').toBe(0);
    expect(oldPhave?.recognizedItemIds).toEqual([]);
    const oldItems = await fetchLearnerItems(emailA);
    expect(oldItems, 'tarjetas degradadas se conservan como estaban').toHaveLength(13);
    expect(oldItems.every((item) => item.masteryState === 'noticed')).toBe(true);
    expect(oldItems.every((item) => item.productiveFsrs === null)).toBe(true);
    expect(oldItems.every((item) => item.receptiveFsrs !== null)).toBe(true);
    // /app y la API leen el estado persistido: bloque 1 hecho; el hub H-401 ofrece
    // Start Block 2 (el API H-107/H-108 conserva nextStep 'result').
    await page.goto('/app');
    await expect(page.locator('#placement-block2-cta')).toHaveText('Start Block 2');
    await expect(page.locator('#placement-block2-cta')).toHaveAttribute('href', '/app/placement/stage2');
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveCount(0);
    const sessionApiOld = await page.request.get('/api/v1/placement/session');
    expect(sessionApiOld.status()).toBe(200);
    const sessionBodyOld = (await sessionApiOld.json()) as {
      placement: { steps: { phave: string; stage1: string }; nextStep: string; completedBlocks: number };
    };
    expect(sessionBodyOld.placement.steps.phave).toBe('done');
    expect(sessionBodyOld.placement.steps.stage1).toBe('done');
    expect(sessionBodyOld.placement.nextStep).toBe('result');
    expect(sessionBodyOld.placement.completedBlocks).toBe(1);
    const stateAfterOldReads = await fetchLearnerState(emailA);
    expect(expectedCounts(stateAfterOldReads), 'leer no borra ni recrea filas').toEqual(
      expectedCounts(stateA),
    );
    expect(
      (
        (await fetchPlacementSession(emailA))?.result as {
          phave?: { initialBand?: number; recognizedCount?: number };
        }
      )?.phave,
      'leer no recalcula el resultado persistido',
    ).toMatchObject({ initialBand: 1, recognizedCount: 0 });

    // -----------------------------------------------------------------
    // /account · Reset test progress: confirmación inline (foco, Cancel,
    // Escape) y reset real.
    // -----------------------------------------------------------------
    await page.goto('/account');
    await settleUi(page);
    await expectNoAxeViolations(page, '/account con reset disponible');
    await expect(page.getByRole('heading', { level: 1, name: 'Account', exact: true })).toBeVisible();
    await expect(page.locator('section.account__goals')).toHaveCount(1);
    await expect(page.locator('#reset-title')).toHaveText('Reset test progress');
    const resetButton = page.getByRole('button', { name: 'Reset test progress', exact: true });
    await expect(resetButton).toBeVisible();
    await expect(page.locator('#reset-confirm')).toBeHidden();

    // Abrir: foco en confirmar; Cancel cierra y devuelve el foco; no borra.
    await resetButton.click();
    await expect(page.locator('#reset-confirm')).toBeVisible();
    const confirmButton = page.getByRole('button', {
      name: 'Yes, reset my progress',
      exact: true,
    });
    await expect(confirmButton).toBeFocused();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('#reset-confirm')).toBeHidden();
    await expect(resetButton).toBeFocused();
    expect((await fetchLearnerState(emailA)).resetAudits, 'Cancel no resetea').toHaveLength(0);

    // Escape también cierra y devuelve el foco.
    await resetButton.click();
    await expect(confirmButton).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#reset-confirm')).toBeHidden();
    await expect(resetButton).toBeFocused();
    expect(expectedCounts(await fetchLearnerState(emailA)), 'Escape no borra').toEqual(
      expectedCounts(stateA),
    );

    // Confirmar: 303 /account?reset=1, Alert de éxito, metas fuera, cuenta sigue.
    await resetButton.click();
    await expect(confirmButton).toBeFocused();
    await confirmButton.click();
    await expect(page).toHaveURL(/\/account\?reset=1$/);
    await settleUi(page);
    await expect(
      page.getByText('Your test progress has been reset. Your account is unchanged.', {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.locator('section.account__goals'),
      'tras el reset el perfil/metas desaparecen',
    ).toHaveCount(0);
    await expect(page.locator('#reset-title')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Reset test progress', exact: true }),
      'el reset sigue disponible para repetir',
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect(page.getByText(emailA, { exact: true }).first()).toBeVisible();
    const savedCta = page.getByRole('link', { name: 'Go to Find your starting point', exact: true });
    await expect(savedCta).toHaveAttribute('href', '/app');

    // BD tras el reset: 8 tablas de A a 0; identidad/sesión/cuenta intactas;
    // B intacto; content intacto; auditoría exacta y sin PII.
    const stateAReset = await fetchLearnerState(emailA);
    expect(expectedCounts(stateAReset), 'A: todas las tablas del aprendiz a 0').toEqual(
      Object.fromEntries(LEARNER_TABLES.map((table) => [table, 0] as const)),
    );
    expect(stateAReset.identity, 'cuenta, rol, invitación, sesión y tokens intactos').toEqual(
      stateA.identity,
    );
    expect(stateAReset.displayName, 'A conserva su cuenta').toBe(stateA.displayName);
    expect(stateAReset.resetAudits, 'una fila de auditoría learner.progress_reset').toHaveLength(1);
    const audit = stateAReset.resetAudits[0];
    expect(audit?.action).toBe('learner.progress_reset');
    expect(audit?.actorId, 'actor = learner que resetea su cuenta').toBe(stateA.userId);
    expect(audit?.subjectType).toBe('user');
    expect(audit?.subjectId, 'subject = learner').toBe(stateA.userId);
    const expectedAuditCounts = {
      placement_sessions: stateA.counts['assessment.placement_sessions'] ?? 0,
      estimates: stateA.counts['assessment.estimates'] ?? 0,
      score_observations: stateA.counts['assessment.score_observations'] ?? 0,
      learner_items: stateA.counts['learner.learner_items'] ?? 0,
      profiles: stateA.counts['learner.profiles'] ?? 0,
      plan_snapshots: stateA.counts['planning.plan_snapshots'] ?? 0,
      plan_adjustments: stateA.counts['planning.plan_adjustments'] ?? 0,
      slot_completions: stateA.counts['planning.slot_completions'] ?? 0,
    };
    expect(audit?.details).toMatchObject({ source: 'account', counts: expectedAuditCounts });
    const auditTotal = Object.values(expectedAuditCounts).reduce((sum, value) => sum + value, 0);
    expect((audit?.details as { total?: number }).total, 'total de filas borradas').toBe(auditTotal);
    const serializedAudit = JSON.stringify(audit);
    expect(serializedAudit, 'auditoría sin email').not.toContain(emailA.toLowerCase());
    expect(serializedAudit, 'auditoría sin parte local del correo').not.toContain(
      emailA.split('@')[0] ?? '',
    );
    if (stateA.displayName && stateA.displayName.length > 2) {
      expect(serializedAudit, 'auditoría sin nombre visible').not.toContain(stateA.displayName);
    }

    // B intacto (filas y sesión iniciada).
    const stateBAfter = await fetchLearnerState(emailB);
    expect(expectedCounts(stateBAfter), 'B: sus filas no cambian').toEqual(expectedCounts(stateB));
    expect(stateBAfter.identity, 'B: identidad intacta').toEqual(stateB.identity);
    expect(stateBAfter.resetAudits, 'B: sin auditoría de reset').toHaveLength(0);
    await bPage.goto('/app');
    await expect(
      bPage.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
    await expect(bPage.getByRole('link', { name: 'Continue block 1', exact: true })).toHaveAttribute(
      'href',
      '/app/placement/vocab',
    );

    // El contenido no se toca.
    expect(
      JSON.stringify(await fetchContentFingerprint()),
      'content.* intacto tras el reset',
    ).toBe(contentFingerprintBefore);

    // -----------------------------------------------------------------
    // /app vuelve a "Find your starting point" y se repite el flujo completo.
    // -----------------------------------------------------------------
    await savedCta.click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start block 1', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue block 1', exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('progressbar', { name: 'Assessment progress', exact: true }),
    ).toHaveAttribute('aria-valuenow', '0');
    await expect(page.getByText('Block 1 is complete. Your starting point and plan are ready.')).toHaveCount(
      0,
    );
    await expect(page.getByText('There is no pass or fail', { exact: false }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    const repeat = await completeBlock1Vocab(page, { minutes: 20, checkPhaveHeader: true });
    expectPhaveHeaders(repeat.phaveHeaders);
    await expect(
      page.getByText("We'll start your phrasal verbs at band 2.", { exact: true }),
    ).toBeVisible();
    const repeatOutcome = await fetchPlacementOutcome(emailA);
    expect(repeatOutcome.learnerItemsRecognized, 'A: 13 reconocidas recreadas').toBe(13);
    const sessionRepeat = await fetchPlacementSession(emailA);
    expect(sessionRepeat?.status).toBe('in_progress');
    expect(sessionRepeat?.id, 'sesión nueva tras el reset').not.toBe(sessionBefore?.id);
    expect(sessionRepeat?.contentReleaseId, 'misma release de contenido').toBe(
      sessionBefore?.contentReleaseId,
    );
    const stateAfterFirstHalf = await fetchLearnerState(emailA);
    expect(stateAfterFirstHalf.counts['assessment.estimates']).toBe(0);
    expect(stateAfterFirstHalf.counts['planning.plan_snapshots']).toBe(0);
    expect(stateAfterFirstHalf.resetAudits, 'la repetición no audita otro reset').toHaveLength(1);

    // Etapa 1 → result: los datos se recrean con el banco actual (v1.1.0).
    await openStage1FromResult(page);
    await answerStage1(page, STAGE1_PLANS.hard);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true }),
    ).toBeVisible();
    await expect(page.locator('ul.skills .skill__tag')).toHaveCount(5);
    const stateAfterRepeat = await fetchLearnerState(emailA);
    expect(expectedCounts(stateAfterRepeat), 'A: datos recreados tras el reset').toEqual({
      'learner.learner_items': 13,
      'learner.profiles': 1,
      'assessment.placement_sessions': 1,
      'assessment.estimates': 5,
      'assessment.score_observations': 7,
      'planning.plan_snapshots': 2,
      'planning.plan_adjustments': 0,
      'planning.slot_completions': 0,
    });
    const finalSession = await fetchPlacementSession(emailA);
    expect(finalSession?.status).toBe('completed');
    expect(finalSession?.stage2Route).toBe('hard');
    const finalPhave = (
      finalSession?.result as { phave?: { initialBand?: number; recognizedCount?: number } }
    )?.phave;
    expect(finalPhave?.initialBand, 'banda PHaVE recalculada/recreada = 2').toBe(2);
    expect(finalPhave?.recognizedCount, 'reconocidas recreadas = 13').toBe(13);
    expect(stateAfterRepeat.resetAudits, 'solo el reset original auditado').toHaveLength(1);
    expect(
      JSON.stringify(await fetchContentFingerprint()),
      'content.* sigue intacto tras repetir el flujo',
    ).toBe(contentFingerprintBefore);

    await bContext.close();
  });
});
