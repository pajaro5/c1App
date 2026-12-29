import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { fetchLearnerItemsDb } from './helpers/practice-db';
import { forceReviewFinished, seedFirstEncounterToday } from './helpers/h311-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';
import { setH312ItemState } from './helpers/h312-db';

/**
 * H-312 · e2e de la historia (`ajustes-pruebas-r2.md` §5, CU-10):
 * al cerrar sesión, «Words you practised today» muestra cada ítem practicado
 * como etiqueta del mismo tamaño, con su nivel en color y en texto, y leyenda
 * en texto (el color no es la única señal).
 *
 * Datos PHaVE reales del learner e2e (nunca se imprimen lemas); dos ítems con
 * distinto nivel; la ficha nueva de hoy (`first_encounter`) también cuenta como
 * practicada. Sin LLM; no toca audio/calibración/jobs.
 */
// 5174: 2.º dev server de playwright.config (el 5173 local puede ser de otro worktree).
test.use({ baseURL: 'http://localhost:5174' });
test.describe.configure({ mode: 'serial', retries: 1, timeout: 300_000 });

async function openClose(page: Page, email: string): Promise<void> {
  await page.goto('/app/practice/session');
  await settleUi(page);
  await forceReviewFinished(email);
  await page.reload();
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await expect(page.locator('.session-close')).toBeVisible();
}

test.afterAll(async () => {
  await cleanupE2eAccounts().catch(() => undefined);
});

test.describe('H-312 · palabras practicadas al cerrar', () => {
  test('A: etiquetas del mismo tamaño con nivel en color y texto, leyenda y axe', async ({
    page,
  }) => {
    const email = await createInvitedAccount('learner', 'h312-words');
    await completeBlock1ToToday(page, email);
    const items = (await fetchLearnerItemsDb(email)).filter(
      (item) => item.masteryState === 'recognized' && item.cardId
    );
    expect(items.length, 'ítems PHaVE de bloque 1').toBeGreaterThanOrEqual(2);
    const [first, second] = items;
    if (!first || !second) throw new Error('sin dos ítems PHaVE');
    // Dos niveles distintos: Recognized y Produced with a cue.
    await seedFirstEncounterToday(email, first.itemId, 'seed');
    await seedFirstEncounterToday(email, second.itemId, 'seed');
    await setH312ItemState(email, second.itemId, 'produced_cued');

    await openClose(page, email);
    const section = page.locator('#practised-words');
    await expect(section).toBeVisible();
    await expect(page.locator('#practised-title')).toHaveText('Words you practised today');
    await expect(page.locator('#practised-caption')).toBeVisible();

    const tags = page.locator('[data-practised-item]');
    await expect(tags).toHaveCount(2);
    const levels = (await page.locator('[data-practised-level]').allInnerTexts())
      .map((text) => text.trim())
      .sort();
    expect(levels).toEqual(['Produced with a cue', 'Recognized']);
    for (const tag of await tags.all()) {
      expect((await tag.locator('.practised__word').innerText()).trim().length).toBeGreaterThan(0);
    }

    // Leyenda en texto: los dos niveles con su muestra de color.
    const legend = page.locator('#practised-legend');
    await expect(legend).toBeVisible();
    await expect(legend).toContainText('Recognized');
    await expect(legend).toContainText('Produced with a cue');
    await expect(legend.locator('.practised__swatch')).toHaveCount(2);

    // Todas del mismo tamaño (no nube de palabras): mismo font-size y altura,
    // y colores distintos por nivel (tokens; el texto ya lo dice).
    const visual = await page.locator('.practised__tag').evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return {
          fontSize: style.fontSize,
          height: Math.round(node.getBoundingClientRect().height),
          background: style.backgroundColor,
          color: style.color,
          border: style.borderTopColor
        };
      })
    );
    expect(visual).toHaveLength(2);
    expect(new Set(visual.map((entry) => entry.fontSize)).size).toBe(1);
    expect(new Set(visual.map((entry) => entry.height)).size).toBe(1);
    expect(new Set(visual.map((entry) => entry.background)).size).toBe(2);
    expect(new Set(visual.map((entry) => entry.color)).size).toBe(2);

    await expectNoAxeViolations(page, 'H-312 cierre palabras practicadas @1280');
  });
});
