import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { createInvitedAccount } from './helpers/accounts';
import { acceptPrivacyNoticeIfRequired } from './helpers/consents';
import { grantLlmTransfer, ready } from './helpers/h402-flow';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { purgeWritingJobsForEmail } from './helpers/h411-db';
import {
  cleanupH503ForEmail,
  seedCreativeBook,
  seedCreativeCatalogFrames,
  seedCreativeRepertoire,
} from './helpers/h503-db';
import { syntheticPassage } from './helpers/h503-flow';
import { completeBlock1ToToday } from './helpers/session';

/**
 * H-317/H-503 · Writing en Today (encargo tanda 3, `encargo-tanda3.md` §14).
 *
 * Today muestra **una sola** tarjeta `Weekly writing` con CTA `Write` →
 * `/app/writing/creative`; si el texto de la semana está entregado
 * (`drafts.submitted_at`), queda `Done` y el CTA es `Open writing` → la misma
 * pantalla. No hay tarjeta por pasos, ni `weekly_writing` como tarea guiada con
 * reflexión/Done; el rail «This week» cuenta Writing por su entrega (1/1).
 * Write completa con marcos C-07 nuevos si plan+due no llegan a 3 (New +
 * Example), y esos nuevos no crean SRS (lo cubre H-503).
 *
 * Fixtures sintéticos; sin worker ni LLM real (fake del dev server). El spec no
 * prueba PWA/sync: bloquea el service worker para que su fallback offline no
 * tape la primera navegación a `/app` tras el enlace mágico (carrera de dev).
 */
test.use({ serviceWorkers: 'block' });

test.describe('H-317/H-503 · Weekly writing en Today', () => {
  test.setTimeout(300_000);

  test('tarjeta única: Write → H-503; Done/Open writing al entregar; sin tarea guiada ni reflexión de Writing', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'h317-weekly');
    try {
      await completeBlock1ToToday(page, email);
      await acceptPrivacyNoticeIfRequired(page);
      await grantLlmTransfer(page);
      await seedCreativeBook(email, syntheticPassage('h317ch'));
      const repertoire = await seedCreativeRepertoire(email, 'essay', 0, 1);
      expect(repertoire.dueChunkIds, '1 marco due para escribir').toHaveLength(1);
      await seedCreativeCatalogFrames('essay', 2);

      await page.goto('/app/today');
      await ready(page);
      const card = page.locator('#today-writing');
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute('data-state', 'to_write');
      await expect(page.locator('#today-writing-title')).toHaveText('Weekly writing');
      await expect(page.locator('#today-writing-genre')).toContainText(/Essay/i);
      await expect(page.locator('#today-writing-step')).toHaveCount(0);
      await expect(page.locator('#today-writing-status')).toHaveCount(0);
      await expect(page.locator('#today-writing-link')).toContainText('Write');
      await expect(page.locator('#today-writing-link')).toHaveAttribute(
        'href',
        '/app/writing/creative',
      );
      await expect(page.locator('article.guided-task[data-skill="writing"]')).toHaveCount(0);
      await expect(page.locator('#today-week-plan')).toContainText(/Writing\s+0 of 1 done/);
      await expectNoAxeViolations(page, 'Today Weekly writing (to write)');
      await setViewport(page, 390);
      await expectNoHorizontalOverflow(page, 390, 'Today Weekly writing @390');
      await setViewport(page, 1280);

      await page.locator('#today-writing-link').click();
      await expect(page).toHaveURL(/\/app\/writing\/creative$/);
      await ready(page);
      await page.locator('#creative-generate').click();
      await expect(page.locator('#creative-task')).toBeVisible({ timeout: 45_000 });
      await ready(page);
      await expect(page.locator('#creative-chunks [data-chunk-id]')).toHaveCount(3);
      const newChunks = page.locator('#creative-chunks [data-chunk-id][data-chunk-source="new"]');
      await expect(newChunks).toHaveCount(2);
      await expect(newChunks.first()).toContainText('New');
      await expect(newChunks.first()).toContainText('Example:');

      // Texto de 180–220 palabras (sin usar los marcos): el envío crea
      // `submitted_at`; el feedback de chunks puede quedar en curso.
      const words: string[] = [];
      for (let i = 0; i < 190; i += 1) {
        words.push(
          [
            'The',
            'weekly',
            'writing',
            'task',
            'matters',
            'because',
            'it',
            'helps',
            'me',
            'practise',
            'clear',
            'arguments',
            'and',
            'useful',
            'language',
            'in',
            'context',
            'with',
            'careful',
            'planning'
          ][i % 20]!
        );
      }
      await page.locator('#creative-draft').fill(words.join(' '));
      await expect(page.locator('#creative-submit')).toBeEnabled();
      await page.locator('#creative-submit').click();
      await expect(page.locator('#creative')).toHaveAttribute('data-state', 'evaluating', {
        timeout: 45_000
      });

      await page.goto('/app/today');
      await ready(page);
      await expect(card).toHaveAttribute('data-state', 'done');
      await expect(page.locator('#today-writing-title')).toHaveText('Weekly writing');
      await expect(page.locator('#today-writing-status')).toHaveText('Done');
      await expect(page.locator('#today-writing-link')).toContainText('Open writing');
      await expect(page.locator('#today-writing-link')).toHaveAttribute(
        'href',
        '/app/writing/creative'
      );
      await expect(page.locator('article.guided-task[data-skill="writing"]')).toHaveCount(0);
      await expect(page.locator('#today-week-plan')).toContainText(/Writing\s+1 of 1 done/);
      await expect(page.locator('#today-writing-step')).toHaveCount(0);

      await page.locator('#today-writing-link').click();
      await expect(page).toHaveURL(/\/app\/writing\/creative$/);
      await expect(page.locator('#creative')).toHaveAttribute('data-state', 'evaluating');
    } finally {
      await purgeWritingJobsForEmail(email).catch(() => undefined);
      await cleanupH503ForEmail(email).catch(() => undefined);
    }
  });
});
