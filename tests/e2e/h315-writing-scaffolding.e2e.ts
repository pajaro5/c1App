import { expect, test } from '@playwright/test';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { openWritingPlan } from './helpers/h502-flow';
import { openCreative } from './helpers/h503-flow';
import { cleanupH503ForEmail } from './helpers/h503-db';
import { seedPracticeEvaluation } from './helpers/h315-db';
import { ready } from './helpers/h402-flow';
import { settleUi } from './helpers/signin';

/**
 * H-315 · guía y andamiaje para escribir (ajustes-pruebas-r2.md §7; CU-15b/CU-33).
 *
 * - Guía en `/app/writing/plan` y `/app/writing/creative` (solo práctica):
 *   qué es el género, para quién, párrafos y función, ejemplo completo sobre
 *   otro tema; nunca en evaluación inicial ni en H-411.
 * - Inicios de párrafo fijos de contenido (guides.yaml): full (todos),
 *   partial (primero y último) y none; nivel derivado de textos de práctica:
 *   2 seguidos Organisation ≥3 → partial; 2 seguidos ≥4 → none.
 * - La IA no genera los inicios; H-502/H-503 no cambian sus guardados.
 */

async function reloadPlan(page: import('@playwright/test').Page): Promise<void> {
  await page.reload();
  await ready(page);
  await settleUi(page);
  await expect(page.locator('#writing-plan')).toHaveAttribute('data-state', /^(plan|saved)$/);
}

test.describe.configure({ mode: 'serial' });

test.describe('H-315 · guía y andamiaje para escribir', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts().catch(() => undefined);
  });

  test('A: /app/writing/plan — guía de género + ejemplo de otro tema; inicios full → partial → none', async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', 'h315-plan');
    try {
      await openWritingPlan(page, email, 'essay');
      const guide = page.locator('#writing-plan-guide');
      await expect(guide).toBeVisible();
      await expect(guide).toHaveAttribute('data-scaffolding-level', 'full');
      await expect(guide.locator('summary')).toHaveText('Writing guide');
      await expect(page.locator('#writing-plan-guide-what')).toContainText(
        'A short argument for a reader who expects a clear opinion.'
      );
      await expect(page.locator('#writing-plan-guide-reader')).toHaveText(
        'An educated reader, such as your teacher or a panel'
      );
      await expect(page.locator('#writing-plan-guide-purpose')).toContainText(
        'Discuss two of the three points given'
      );
      // Párrafos y función (genres.yaml) + ejemplo completo sobre otro tema
      // (guides.yaml, texto fijo; no lo genera la IA).
      await expect(guide.locator('#writing-plan-guide-paragraphs [data-paragraph]')).toHaveCount(4);
      await expect(guide.locator('#writing-plan-guide-example [data-example-function]')).toHaveCount(4);
      await expect(page.locator('#writing-plan-guide-task')).toContainText('waste less food');
      const example = await page.locator('#writing-plan-guide-example').innerText();
      expect(example).toContain('Vast quantities of food are thrown away');
      expect(example).toContain('On balance, I believe that regulating shops');
      // full: un inicio por párrafo, fijo de contenido.
      await expect(guide.locator('[data-starter-function]')).toHaveCount(4);
      await expect(page.locator('#writing-plan-starter-1')).toContainText('In recent years');
      await expect(page.locator('#writing-plan-starter-4')).toContainText('On balance');
      await expect(guide.locator('[data-paragraph="point_1"]')).toHaveAttribute(
        'data-starter',
        'true'
      );

      // 2 textos seguidos con Organisation ≥3 → partial: solo introducción y
      // conclusión; los párrafos centrales se quedan sin inicio.
      await seedPracticeEvaluation(email, 3, 120);
      await seedPracticeEvaluation(email, 3, 60);
      await reloadPlan(page);
      await expect(guide).toHaveAttribute('data-scaffolding-level', 'partial');
      await expect(guide.locator('[data-starter-function]')).toHaveCount(2);
      await expect(page.locator('#writing-plan-starter-1')).toHaveAttribute(
        'data-starter-function',
        'introduction'
      );
      await expect(page.locator('#writing-plan-starter-4')).toHaveAttribute(
        'data-starter-function',
        'conclusion'
      );
      await expect(guide.locator('#writing-plan-starter-2')).toHaveCount(0);
      await expect(guide.locator('#writing-plan-starter-3')).toHaveCount(0);
      await expect(page.locator('#writing-plan-guide-level')).toHaveText(
        'Starters for the opening and closing only'
      );

      // 2 textos seguidos con Organisation ≥4 → none: sin inicios; la guía y
      // el ejemplo siguen disponibles.
      await seedPracticeEvaluation(email, 4, 30);
      await seedPracticeEvaluation(email, 4, 20);
      await reloadPlan(page);
      await expect(guide).toHaveAttribute('data-scaffolding-level', 'none');
      await expect(guide.locator('[data-starter-function]')).toHaveCount(0);
      await expect(page.locator('#writing-plan-guide-level')).toHaveText('No starters');
      await expect(guide.locator('#writing-plan-guide-example')).toBeVisible();
      await expect(guide.locator('[data-starter="true"]')).toHaveCount(0);

      // El andamiaje no cambia el guardado H-502 ni añade datos.
      await page.locator('#writing-plan-structure-essay-balanced').check();
      await expect(guide).toHaveAttribute('data-template-id', 'essay-balanced');
      await expect(page.locator('#writing-plan-form')).toBeVisible();

      // Solo práctica: H-411 (/app/writing) no recibe guía ni inicios H-315.
      await page.goto('/app/writing');
      await ready(page);
      await expect(page.locator('#writing-guide')).toHaveCount(0);
      await expect(page.locator('#writing-plan-guide')).toHaveCount(0);
      await expect(page.locator('#creative-guide')).toHaveCount(0);
    } finally {
      await page.close().catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });

  test('B: /app/writing/creative — guía a la derecha/desplegable y los 3 niveles de inicios', async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const email = await createInvitedAccount('learner', 'h315-creative');
    const marker = `h315${Date.now().toString(36).slice(-6)}`;
    try {
      await openCreative(page, email, 'essay', {
        plan: { genre: 'essay', chunks: 2 },
        due: { genre: 'essay', count: 1 },
        history: [],
        marker,
      });
      await expect(page.locator('#creative')).toBeVisible();
      const guide = page.locator('#creative-guide');
      await expect(guide).toBeVisible();
      await expect(guide).toHaveAttribute('data-scaffolding-level', 'full');
      await expect(guide.locator('summary')).toHaveText('Writing guide');
      await expect(page.locator('#creative-guide-what')).toContainText(
        'A short argument for a reader who expects a clear opinion.'
      );
      await expect(page.locator('#creative-guide-reader')).toHaveText(
        'An educated reader, such as your teacher or a panel'
      );
      await expect(guide.locator('#creative-guide-paragraphs [data-paragraph]')).toHaveCount(4);
      await expect(guide.locator('#creative-guide-example [data-example-function]')).toHaveCount(4);
      await expect(guide.locator('[data-starter-function]')).toHaveCount(4);
      await expect(page.locator('#creative-starter-1')).toContainText('In recent years');
      await expect(page.locator('#creative-guide-example')).toContainText('Vast quantities of food');
      // La guía no rellena el borrador: al generar la tarea, el texto sigue vacío
      // (ni el ejemplo ni los inicios se copian solos).
      await page.locator('#creative-generate').click();
      await expect(page.locator('#creative-task')).toBeVisible({ timeout: 30_000 });
      await settleUi(page);
      await expect(page.locator('#creative-guide')).toBeVisible();
      await expect(page.locator('#creative-draft')).toHaveValue('');

      // La guía es un panel desplegable (`<details>`), también en móvil.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(120);
      await expect(guide.locator('summary')).toBeVisible();
      await guide.locator('summary').click();
      await expect(guide).not.toHaveAttribute('open', '');
      await guide.locator('summary').click();
      await expect(guide).toHaveAttribute('open', '');
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.waitForTimeout(120);

      // 2 textos seguidos con Organisation ≥3 → partial; 2 más con ≥4 → none.
      await seedPracticeEvaluation(email, 3, 120);
      await seedPracticeEvaluation(email, 3, 60);
      await page.reload();
      await ready(page);
      await settleUi(page);
      await expect(page.locator('#creative-guide')).toHaveAttribute(
        'data-scaffolding-level',
        'partial'
      );
      await expect(
        page.locator('#creative-guide [data-starter-function]')
      ).toHaveCount(2);
      await expect(page.locator('#creative-guide-level')).toHaveText(
        'Starters for the opening and closing only'
      );
      await seedPracticeEvaluation(email, 4, 30);
      await seedPracticeEvaluation(email, 4, 20);
      await page.reload();
      await ready(page);
      await settleUi(page);
      await expect(page.locator('#creative-guide')).toHaveAttribute(
        'data-scaffolding-level',
        'none'
      );
      await expect(
        page.locator('#creative-guide [data-starter-function]')
      ).toHaveCount(0);
      await expect(page.locator('#creative-guide-example')).toBeVisible();
    } finally {
      await page.close().catch(() => undefined);
      await cleanupH503ForEmail(email).catch(() => undefined);
      await cleanupE2eAccounts().catch(() => undefined);
    }
  });
});
