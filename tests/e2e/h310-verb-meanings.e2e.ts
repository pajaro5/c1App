import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  cleanupH310ForEmail,
  pickH310Target,
  seedH310State,
  setH310CorePace,
  unlockH310Previous,
} from './helpers/h310-db';
import { onboard, openFirstEncounter } from './helpers/h307-flow';

/**
 * H-310 · e2e de la historia (`ajustes-pruebas-r2.md` §3, RN-100, RN-64):
 * - Significado nuevo: una acepción nueva de un verbo ya conocido muestra
 *   `form · meaning N of M`, la definición corta y «New meaning of a verb you
 *   know» con la definición anterior en una línea.
 * - No adelantar: con la acepción anterior solo en `noticed`, la nueva no se
 *   sirve; al reconocer la anterior, entra como FirstEncounter.
 *
 * Datos PHaVE reales elegidos al vuelo; nunca se imprimen lemas, definiciones
 * ni ids. Solo se tocan cuentas e2e propias (se limpian al terminar). Sin LLM:
 * el FirstEncounter no pide frase propia. No toca audio/calibración/jobs.
 */
test.use({ baseURL: 'http://localhost:5174' });
// El onboarding e2e puede fallar en el primer arranque del 2.º dev server (5174);
// el test es determinista en cuanto la app responde, así que se reintenta una vez.
// 180 s: el arranque del 2.º dev server / onboarding a veces tarda o falla una vez;
// el test es determinista cuando la app responde.
test.describe.configure({ mode: 'serial', retries: 1, timeout: 180_000 });

const createdEmails: string[] = [];

async function account(label: string): Promise<string> {
  const email = await createInvitedAccount('learner', label);
  createdEmails.push(email);
  return email;
}

async function expectMeaning(
  page: Page,
  formText: string,
  currentSense: number,
  senseCount: number,
): Promise<void> {
  await expect(page.locator('#encounter-meaning')).toHaveText(
    `${formText} · meaning ${currentSense} of ${senseCount}`,
  );
}

test.afterAll(async () => {
  for (const email of createdEmails) {
    await cleanupH310ForEmail(email).catch(() => undefined);
  }
  await cleanupE2eAccounts();
});

test.describe('H-310 · varios significados del mismo verbo', () => {
  test('A: acepción nueva de un verbo conocido → meaning N of M, definición y «New meaning of a verb you know»', async ({
    page,
  }) => {
    const email = await account('h310-a');
    await onboard(page, email);
    await setH310CorePace(email);
    const target = await pickH310Target(email);
    await seedH310State(email, target, { previousState: 'recognized' });

    await openFirstEncounter(page);
    const article = page.locator('article.first-encounter');
    await expect(article).toHaveAttribute('data-sense-id', target.current.senseId);
    const formText = (await page.locator('#encounter-form').innerText()).trim();
    await expectMeaning(page, formText, target.current.sense, target.senseCount);
    await expect(page.locator('#encounter-definition')).toBeVisible();
    await expect(page.locator('#encounter-new-meaning-title')).toHaveText(
      'New meaning of a verb you know',
    );
    await expect(page.locator('#encounter-previous-meaning')).toContainText(
      target.previous.definition,
    );
    // La ficha actual no repite la definición anterior como si fuera la suya.
    await expect(page.locator('#encounter-meaning')).not.toContainText(
      target.previous.definition,
    );

    await expectNoAxeViolations(page, 'H-310 FirstEncounter significado nuevo @1280');
  });

  test('B: RN-100 no sirve la acepción nueva mientras la anterior no esté recognized; al reconocerla entra', async ({
    page,
  }) => {
    const email = await account('h310-b');
    await onboard(page, email);
    await setH310CorePace(email);
    const target = await pickH310Target(email);
    await seedH310State(email, target, {
      previousState: 'noticed',
      lowerVerbsRecognized: true,
    });

    // Antes de reconocer la anterior: la actual no entra; se sirve otra ficha.
    const first = await openFirstEncounter(page);
    expect(first.handle.senseId, 'la acepción bloqueada no se sirve').not.toBe(
      target.current.senseId,
    );
    await expect(page.locator('#encounter-new-meaning')).toHaveCount(0);

    // La anterior pasa a recognized: la actual es el FirstEncounter.
    await unlockH310Previous(email, target);
    await page.goto('/app/practice/session');
    const article = page.locator('article.first-encounter');
    await expect(article).toHaveAttribute('data-sense-id', target.current.senseId, {
      timeout: 30_000,
    });
    const formText = (await page.locator('#encounter-form').innerText()).trim();
    await expectMeaning(page, formText, target.current.sense, target.senseCount);
    await expect(page.locator('#encounter-new-meaning-title')).toHaveText(
      'New meaning of a verb you know',
    );
    await expect(page.locator('#encounter-previous-meaning')).toContainText(
      target.previous.definition,
    );
  });
});

