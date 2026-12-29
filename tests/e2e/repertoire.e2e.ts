import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInFreshLearner, signInWithMagicLink } from './helpers/placement';
import {
  deleteLearnerItems,
  fetchRepertoireCounts,
  seedRepertoire,
  type RepertoireCounts,
} from './helpers/repertoire-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-206 · Repertorio (`/app/progress`, CU-19, pantalla `Progress`, sección
 * Repertoire). Gherkin:
 * - 3 ítems en `noticed` + 2 en `recognized` → filas Noticed 3 y Recognized 2;
 * - estado vacío (también para un aprendiz sin perfil/plan);
 * - enlace desde Today ("View your repertoire", H-204/H-108 intactos);
 * - autorización: anónimo → `/sign-in`; tutor/admin → 403;
 * - sin scroll horizontal 320–1920, axe WCAG 2.2 AA, sin "pass"/"fail" en el
 *   copy, y sin ítems (solo conteos: no se muestran lemas ni fichas).
 *
 * Los 3+2 ítems se siembran en la BD de la app para el learner e2e propio
 * (`helpers/repertoire-db.ts`, sentidos PHaVE reales); los lemas se leen en
 * runtime y nunca se imprimen en los asserts.
 */

const STATE_LABELS: Array<[keyof RepertoireCounts, string]> = [
  ['captured', 'Captured'],
  ['noticed', 'Noticed'],
  ['recognized', 'Recognized'],
  ['produced_cued', 'Produced with a cue'],
  ['produced_free', 'Produced freely'],
  ['transferred', 'Transferred'],
];

function expectNoVerdictText(text: string, screen: string): void {
  expect(
    /\b(pass|fail|aprobado|reprobado)\b/i.test(text),
    `${screen}: sin pass/fail/aprobado/reprobado en el copy`,
  ).toBe(false);
}

/**
 * Reflow 320–1920 y axe 390/1280/1920. #233: Progress es dashboard con menú
 * lateral a ≥64rem (main ~1056 = 80rem − sidebar 14rem − padding), una columna
 * de ~40rem a 768 y ancho de móvil a 320/390.
 */
async function expectProgressLayout(page: Page, screen: string): Promise<void> {
  for (const width of [320, 390, 768, 1280, 1920]) {
    await setViewport(page, width);
    await expectNoHorizontalOverflow(page, width, screen);
    const main = await boxOf(page.locator('main#main-content'), `${screen} main`);
    if (width >= 1024) {
      expect(main.width, `${screen} @${width}: dashboard con sidebar (~1056)`).toBeGreaterThanOrEqual(1000);
      expect(main.width, `${screen} @${width}: dashboard con sidebar (~1056)`).toBeLessThanOrEqual(1120);
    } else if (width === 768) {
      expect(main.width, `${screen} @${width}: columna de lectura ~40rem`).toBeGreaterThanOrEqual(600);
      expect(main.width, `${screen} @${width}: columna de lectura ~40rem`).toBeLessThanOrEqual(680);
    } else {
      expect(main.width, `${screen} @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
    }
    if (width === 390 || width === 1280 || width === 1920) {
      await expectNoAxeViolations(page, `${screen} @${width}`);
    }
  }
  await setViewport(page, 1280);
}

/** La pantalla solo muestra conteos: ningún lema sembrado debe aparecer. */
async function expectNoItemsShown(page: Page, lemmas: string[], screen: string): Promise<void> {
  const text = (await page.locator('main#main-content').innerText()).toLowerCase();
  for (const [index, lemma] of lemmas.entries()) {
    expect(
      text.includes(lemma.toLowerCase()),
      `${screen}: no debe mostrar el lema del ítem ${index + 1} (solo conteos)`,
    ).toBe(false);
  }
  expect(text, `${screen}: sin ids de ficha en el DOM`).not.toMatch(/phv-\d{3}-\d/);
}

test.describe('H-206 · Repertorio', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('Gherkin 3 Noticed + 2 Recognized, enlace desde Today, estado vacío, responsive y axe', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'repertoire');
    await completeBlock1ToToday(page, email);

    // Enlace desde Today (H-204/H-108 intactos).
    await expect(
      page.getByRole('link', { name: 'View your repertoire', exact: true }),
    ).toHaveAttribute('href', '/app/progress');
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toBeVisible();
    expect(
      await page.locator('article.guided-task').count(),
      'las tareas guiadas H-108 siguen en Today',
    ).toBeGreaterThan(0);

    // Gherkin: 3 ítems noticed + 2 recognized sembrados para este learner.
    const seeded = await seedRepertoire(email, { noticed: 3, recognized: 2 });
    expect(await fetchRepertoireCounts(email), 'BD: 3 noticed + 2 recognized').toEqual({
      captured: 0,
      noticed: 3,
      recognized: 2,
      produced_cued: 0,
      produced_free: 0,
      transferred: 0,
    });

    await page.getByRole('link', { name: 'View your repertoire', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/progress$/);
    await settleUi(page);

    await expect(page.getByRole('heading', { level: 1, name: 'Progress', exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Repertoire', exact: true }),
    ).toBeVisible();
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'Progress');

    // Tanda 3 · Progress: 5 filas (una por destreza, solo lectura) + Knowledge map
    // (R4: "No evidence yet…", sin datos falsos) + Repertoire (6 filas).
    await expect(page.locator('#progress-skills-title')).toHaveText('Your five skills');
    await expect(page.locator('main#main-content')).toContainText(
      'Estimates, not official scores.',
    );
    const estimates = page.locator('#progress-estimates');
    await expect(estimates).toHaveAttribute('data-readonly', 'true');
    const skillCards = estimates.locator('li.skill-row');
    await expect(skillCards, '5 filas de destreza').toHaveCount(5);
    for (const skill of ['reading', 'use_of_english', 'writing', 'listening', 'speaking']) {
      const card = estimates.locator(`li.skill-row[data-skill="${skill}"]`);
      await expect(card, `fila ${skill}`).toHaveCount(1);
      await expect(card.locator('.skill-row__name')).not.toHaveText('');
      // Con bloque 1 completo hay estimación por destreza; nunca se
      // edita desde Progress (solo lectura, sin inputs).
      await expect(card.locator('.skill-row__estimate-value')).toHaveCount(1);
      await expect(card.locator('.skill-row__goal-value')).toHaveText('193');
      expect(await card.locator('input, select, textarea, button').count(), `${skill}: solo lectura`).toBe(0);
    }
    await expect(page.locator('#knowledge-map')).toHaveAttribute('data-state', 'insufficient');
    await expect(page.locator('#map-title')).toHaveText('My knowledge map');
    await expect(page.locator('#map-no-evidence')).toHaveText(
      'No evidence yet. Your map will fill in as you practise.',
    );
    // El mapa no pinta datos inventados: sin nodos, sin porcentajes, sin barras.
    expect(await page.locator('#knowledge-map svg, #knowledge-map canvas, #knowledge-map [data-node]').count(), 'Knowledge map sin datos falsos').toBe(0);
    // Sidebar del aprendiz en Progress a ≥64rem (Today, Read, Practice, Write,
    // Progress; Account abajo) y aria-current en Progress.
    await setViewport(page, 1280);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-write')).toBeVisible();
    await expect(page.locator('#sidebar-write')).toHaveAttribute('href', '/app/writing/creative');
    await expect(page.locator('#sidebar-write')).not.toHaveAttribute('aria-current', 'page');
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await setViewport(page, 1280);

    // Gherkin: 3 ítems noticed + 2 recognized; seis estados con su conteo.
    await expect(page.locator('li.progress__row[data-state="noticed"] .progress__row-label')).toHaveText(
      'Noticed',
    );
    await expect(page.locator('li.progress__row[data-state="noticed"] .progress__row-count')).toHaveText(
      '3',
    );
    await expect(
      page.locator('li.progress__row[data-state="recognized"] .progress__row-label'),
    ).toHaveText('Recognized');
    await expect(
      page.locator('li.progress__row[data-state="recognized"] .progress__row-count'),
    ).toHaveText('2');
    const rows = page.locator('ul.progress__list > li.progress__row');
    await expect(rows, 'una fila por estado').toHaveCount(6);
    for (const [state, label] of STATE_LABELS) {
      const expected = state === 'noticed' ? 3 : state === 'recognized' ? 2 : 0;
      const row = page.locator(`li.progress__row[data-state="${state}"]`);
      await expect(row, `fila ${state}`).toHaveAttribute('data-count', String(expected));
      await expect(row.locator('.progress__row-label'), `texto ${state}`).toHaveText(label);
      await expect(row.locator('.progress__row-count'), `cuenta ${state}`).toHaveText(String(expected));
    }
    await expectNoItemsShown(page, seeded.lemmas, 'Progress');

    // Responsive 320–1920, columna de lectura y axe.
    await expectProgressLayout(page, '/app/progress');

    // Estado vacío: sin ítems → mensaje, sin filas.
    await deleteLearnerItems(email);
    await page.reload();
    await settleUi(page);
    // #233: el mapa sigue sin evidencia; el vacío del repertorio se acota a su
    // sección (`.progress__empty[data-empty]`).
    await expect(page.locator('#map-no-evidence')).toBeVisible();
    const empty = page.locator('.progress__repertoire .progress__empty[data-empty="true"]');
    await expect(empty).toBeVisible();
    await expect(
      empty.getByText('Nothing in your repertoire yet', { exact: true }),
    ).toBeVisible();
    await expect(
      empty.getByText('Items you practise will appear here by stage.', { exact: true }),
    ).toBeVisible();
    await expect(rows, 'sin filas en estado vacío').toHaveCount(0);
    expect(await fetchRepertoireCounts(email), 'BD: sin ítems').toEqual({
      captured: 0,
      noticed: 0,
      recognized: 0,
      produced_cued: 0,
      produced_free: 0,
      transferred: 0,
    });
    expectNoVerdictText(await page.locator('main#main-content').innerText(), 'Progress vacío');
    await expectNoAxeViolations(page, '/app/progress vacío @1280');
  });

  test('autorización: anónimo → sign-in; tutor y admin → 403; aprendiz sin perfil/plan ve el estado vacío', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    // `page` aún no ha navegado (about:blank): la base sale de la config del proyecto.
    const origin = (
      test.info().project.use.baseURL ??
      process.env.E2E_BASE_URL ??
      'http://localhost:5173'
    ).replace(/\/+$/, '');

    // Anónimo → /sign-in.
    const anonContext = await browser.newContext({ baseURL: origin });
    const anonPage = await anonContext.newPage();
    await anonPage.goto('/app/progress');
    await expect(anonPage).toHaveURL(/\/sign-in/);
    await expect(
      anonPage.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
    ).toBeVisible();
    await expect(anonPage.getByText('Repertoire', { exact: true })).toHaveCount(0);
    await anonContext.close();

    // Aprendiz nuevo sin perfil ni plan: /app/progress existe y está vacío (no exige plan).
    const freshEmail = await createInvitedAccount('learner', 'repertoire-empty');
    const freshContext = await browser.newContext({ baseURL: origin });
    const freshPage = await freshContext.newPage();
    await signInFreshLearner(freshPage, freshEmail);
    await freshPage.goto('/app/progress');
    await settleUi(freshPage);
    await expect(
      freshPage.getByRole('heading', { level: 1, name: 'Progress', exact: true }),
    ).toBeVisible();
    // Tanda 3: sin perfil/plan → 5 filas "Not enough evidence yet", Knowledge
    // map en insufficient y repertorio vacío; el sidebar del aprendiz sigue
    // presente en Progress (≥64rem).
    await expect(freshPage.locator('#progress-estimates li.skill-row')).toHaveCount(5);
    await expect(freshPage.locator('#progress-estimates .skill-row__empty')).toHaveCount(5);
    await expect(freshPage.locator('#knowledge-map')).toHaveAttribute('data-state', 'insufficient');
    await expect(freshPage.locator('#map-no-evidence')).toHaveText(
      'No evidence yet. Your map will fill in as you practise.',
    );
    await expect(freshPage.locator('#learner-sidebar')).toBeVisible();
    await expect(
      freshPage.locator('.progress__repertoire .progress__empty[data-empty="true"]'),
    ).toBeVisible();
    await expect(freshPage.locator('ul.progress__list > li.progress__row')).toHaveCount(0);
    expect(await fetchRepertoireCounts(freshEmail), 'aprendiz nuevo: 0 ítems').toEqual({
      captured: 0,
      noticed: 0,
      recognized: 0,
      produced_cued: 0,
      produced_free: 0,
      transferred: 0,
    });
    await freshContext.close();

    // Tutor y admin no son aprendices: 403 en /app/progress (como en /app).
    for (const role of ['tutor', 'admin'] as const) {
      const roleEmail = await createInvitedAccount(role, `repertoire-${role}`);
      const roleContext = await browser.newContext({ baseURL: origin });
      const rolePage = await roleContext.newPage();
      await signInWithMagicLink(rolePage, roleEmail);
      await expect(rolePage).toHaveURL(role === 'tutor' ? /\/account$/ : /\/admin$/);
      const forbidden = await rolePage.goto('/app/progress');
      expect(forbidden?.status(), `${role}: 403 en /app/progress`).toBe(403);
      await expect(rolePage.getByText('Repertoire', { exact: true })).toHaveCount(0);
      await expect(rolePage.locator('li.progress__row[data-state="noticed"]')).toHaveCount(0);
      await roleContext.close();
    }
  });
});
