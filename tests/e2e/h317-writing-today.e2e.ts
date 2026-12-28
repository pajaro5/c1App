import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { grantLlmTransfer, ready } from './helpers/h402-flow';
import {
  cleanupH503ForEmail,
  fetchH503,
  seedCreativeBook,
  seedCreativePlan,
  seedCreativeRepertoire,
} from './helpers/h503-db';
import { buildCreativeText, syntheticPassage } from './helpers/h503-flow';
import { countWritingJobsForEvaluationIds, purgeWritingJobsForEmail } from './helpers/h411-db';
import {
  seedCreativeTaskForCurrentWeek,
  seedSubmittedCreative,
  setLatestWritingEvaluationStatus,
} from './helpers/h317-db';
import { completeBlock1ToToday } from './helpers/session';

/**
 * H-317 · Writing en Today y estado real del feedback (`ajustes-pruebas-r2.md`
 * §9; CU-33/CU-16; card 240).
 *
 * A · Today muestra el siguiente paso de Writing: planificar → escribir →
 *   ver feedback (en curso/lista/fallida) → mejorar. La tarjeta sale de
 *   H-502/H-503/H-504, sin inventar pasos ni prometer tarea sin capítulo.
 * B · La corrección del texto semanal muestra su estado real: en curso
 *   (`data-status=in_progress`, nunca "on its way" sin fin), fallida con
 *   Try again (`pending`) y lista (`feedback`); a los 2 minutos avisa de que
 *   está tardando y de que puede volver luego.
 * C · Los trabajos `writing-evaluation` de los e2e no quedan en la cola de la
 *   base de Pablo: este spec no encola y limpia sus artefactos; los helpers
 *   H-503/H-504 purgan sus jobs en la limpieza.
 *
 * Fixtures sintéticos (sin libro/ítems/claves/PII); sin worker ni LLM real.
 */
test.describe('H-317 · Writing en Today y estado real del feedback', () => {
  test.setTimeout(300_000);

  test('A/B/C: pasos de Today, estados de la corrección, >2 min, fallida con Try again y mejora; sin cola residual', async ({
    page,
  }) => {
    const email = await createInvitedAccount('learner', 'h317-a');
    try {
      await completeBlock1ToToday(page, email);
      await acceptPrivacyNoticeIfRequired(page);
      await grantLlmTransfer(page);

      // Semana con capítulo sintético y 3 marcos due; sin plan todavía.
      await seedCreativeBook(email, syntheticPassage('h317ch'));
      const repertoire = await seedCreativeRepertoire(email, 'essay', 0, 3);
      expect(repertoire.dueChunkIds.length, '3 marcos due para escribir').toBeGreaterThanOrEqual(3);

      await page.goto('/app/today');
      await ready(page);
      const card = page.locator('#today-writing');
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('data-step', 'plan');
      await expect(card).toHaveAttribute('data-status', 'none');
      await expect(card).toHaveAttribute('data-slow', 'false');
      await expect(page.locator('#today-writing-step')).toHaveText('Plan your writing');
      await expect(page.locator('#today-writing-link')).toHaveAttribute('href', '/app/writing/plan');
      await expect(page.locator('#today-writing-link')).toContainText('Plan writing');
      await expectNoAxeViolations(page, 'H-317 Today plan');
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'H-317 Today plan @390');
      await setViewport(page, 1280);

      // Guardar plan y consigna sintética → siguiente paso: escribir.
      const planIds = repertoire.dueChunkIds.slice(0, 2);
      await seedCreativePlan(email, { genre: 'essay', chunkIds: planIds });
      await seedCreativeTaskForCurrentWeek(email, [
        ...new Set([...planIds, ...repertoire.dueChunkIds]),
      ]);
      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-step', 'write');
      await expect(page.locator('#today-writing-step')).toHaveText("Write this week's text");
      await expect(page.locator('#today-writing-link')).toHaveAttribute('href', '/app/writing/creative');
      await expect(page.locator('#today-writing-link')).toContainText('Go to writing');
      await expectNoAxeViolations(page, 'H-317 Today write');

      // Envío directo (sin worker): evaluación en cola.
      const text = buildCreativeText(Object.values(repertoire.lemmas), []);
      const seeded = await seedSubmittedCreative(email, { text, status: 'queued' });
      const evaluationId = seeded.evaluationId;

      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-step', 'feedback');
      await expect(card).toHaveAttribute('data-status', 'in_progress');
      await expect(card).toHaveAttribute('data-slow', 'false');
      await expect(page.locator('#today-writing-step')).toHaveText('Check your feedback');
      await expect(page.locator('#today-writing-status')).toHaveText('Feedback in progress.');
      await expect(page.locator('#today-writing-link')).toHaveAttribute('href', '/app/writing/creative');
      await expect(page.locator('#today-writing-link')).toContainText('See feedback');

      await page.goto('/app/writing/creative');
      await ready(page);
      await expect(page.locator('#creative')).toHaveAttribute('data-state', 'evaluating');
      const pending = page.locator('#creative-pending');
      await expect(pending).toBeVisible();
      await expect(pending).toHaveAttribute('data-status', 'in_progress');
      await expect(pending).toHaveAttribute('data-slow', 'false');
      await expect(pending).toContainText('Your feedback is in progress.');
      await expect(page.locator('#creative-retry-evaluation')).toHaveCount(0);
      await expect(page.locator('#creative-taking-long')).toHaveCount(0);
      await expect(page.locator('#creative')).not.toContainText('on its way');
      await expectNoAxeViolations(page, 'H-317 Creative in progress');

      // >2 minutos en curso: aviso de espera, sin "on its way" sin fin.
      const old = new Date(Date.now() - 3 * 60 * 1000);
      await setLatestWritingEvaluationStatus(email, { evaluationId, status: 'queued', createdAt: old });
      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-step', 'feedback');
      await expect(card).toHaveAttribute('data-status', 'in_progress');
      await expect(card).toHaveAttribute('data-slow', 'true');
      await expect(page.locator('#today-writing-status')).toContainText('taking longer');
      await expect(page.locator('#today-writing-status')).toContainText('come back later');
      await page.goto('/app/writing/creative');
      await ready(page);
      await expect(pending).toHaveAttribute('data-status', 'in_progress');
      await expect(pending).toHaveAttribute('data-slow', 'true');
      await expect(pending).toContainText('Your feedback is in progress.');
      await expect(page.locator('#creative-taking-long')).toBeVisible();
      await expect(page.locator('#creative-taking-long')).toContainText('taking longer than usual');
      await expect(page.locator('#creative-taking-long')).toContainText('come back later');

      // Fallo de corrección: visible, con Try again; Today lo refleja.
      await setLatestWritingEvaluationStatus(email, { evaluationId, status: 'pending', createdAt: old });
      await page.goto('/app/writing/creative');
      await ready(page);
      await expect(page.locator('#creative')).toHaveAttribute('data-state', 'evaluating');
      await expect(pending).toHaveAttribute('data-status', 'failed');
      await expect(pending).toHaveAttribute('data-slow', 'false');
      await expect(pending).toContainText("We couldn't finish checking your writing. Your writing is safe; try again.");
      await expect(page.locator('#creative-taking-long')).toHaveCount(0);
      await expect(page.locator('#creative-retry-evaluation')).toBeVisible();
      await expect(page.locator('#creative-retry-evaluation')).toHaveText('Try again');
      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-step', 'feedback');
      await expect(card).toHaveAttribute('data-status', 'failed');
      await expect(page.locator('#today-writing-status')).toHaveText('Feedback failed. Try again.');
      await expect(page.locator('#today-writing-link')).toHaveAttribute('href', '/app/writing/creative');
      await expectNoAxeViolations(page, 'H-317 Today failed');

      // Corrección lista: feedback visible y Today propone mejorar (H-504).
      await setLatestWritingEvaluationStatus(email, { evaluationId, status: 'completed' });
      await page.goto('/app/writing/creative');
      await ready(page);
      await expect(page.locator('#creative')).toHaveAttribute('data-state', 'feedback');
      await expect(page.locator('#creative-pending')).toHaveCount(0);
      await expect(page.locator('#creative-bands [data-criterion]')).toHaveCount(4);

      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-step', 'improve');
      await expect(card).toHaveAttribute('data-status', 'none');
      await expect(page.locator('#today-writing-step')).toHaveText('Improve your writing');
      await expect(page.locator('#today-writing-link')).toHaveAttribute('href', '/app/writing/upgrade');
      await expect(page.locator('#today-writing-link')).toContainText('Improve writing');
      await expectNoAxeViolations(page, 'H-317 Today improve');
      await page.locator('#today-writing-link').click();
      await expect(page).toHaveURL(/\/app\/writing\/upgrade$/);
      await ready(page);
      await expect(page.locator('#upgrade')).toBeVisible();
      await expect(page.locator('#upgrade')).toHaveAttribute('data-state', 'ready');

      // Este spec no encola jobs; aun así la limpieza de H-503 purga los suyos.
      expect(await countWritingJobsForEvaluationIds([evaluationId])).toBe(0);
      const snapshot = await fetchH503(email);
      expect(snapshot.evaluations[0]?.id).toBe(evaluationId);
    } finally {
      await purgeWritingJobsForEmail(email).catch(() => undefined);
      await cleanupH503ForEmail(email).catch(() => undefined);
    }
  });
});
