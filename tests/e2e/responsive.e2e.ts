import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  boxOf,
  expectNoHorizontalOverflow,
  expectSideBySide,
  expectStacked,
  setViewport,
  type Box,
} from './helpers/layout';
import { fillProfileAndContinue, signInFreshLearner } from './helpers/placement';
import { gotoSignIn, settleUi } from './helpers/signin';

/**
 * R1.1 · responsive en PC y móvil (bug de Pablo: las pantallas del aprendiz se
 * quedaban en una columna móvil de ~416 px en escritorio).
 *
 * Comprueba geometría real (cajas de los elementos) y ausencia de scroll
 * horizontal a 320/390/768/1280/1920:
 * - `/app`: 3 bloques en fila a ≥64rem (1280/1920) y apilados en móvil/768;
 * - `/account`: 2 columnas (cuenta + sign out | metas) a ≥64rem, 1 columna en
 *   móvil/768;
 * - `/app/placement/profile`: 2 columnas (perfil | autoevaluación) a ≥64rem,
 *   1 columna en móvil/768;
 * - `/app/placement/vocab`: columna de lectura ~40rem a ≥768 (nunca 416 px);
 * - SignIn sigue estrecho a propósito (≈416 px) también en escritorio;
 * - contenido > 700 px de ancho a 1280/1920 en /app, Account y perfil; a 768
 *   la columna es de ~40rem;
 * - axe WCAG 2.2 AA a 1280 y 1920 en /app, Account, perfil y vocab.
 *
 * No cambia copy, roles ni labels: usa los mismos headings/labels/fieldsets
 * que el resto de e2e. No hay ítems ni claves de bancos en este archivo.
 */

const WIDTHS = [320, 390, 768, 1280, 1920] as const;
const DESKTOP_MIN = 1024; // 64rem

async function mainBox(page: Page, width: number, screen: string): Promise<Box> {
  await setViewport(page, width);
  await expectNoHorizontalOverflow(page, width, screen);
  return boxOf(page.locator('main#main-content'), `${screen} main @${width}`);
}

function expectDesktopColumn(main: Box, screen: string, width: number): void {
  expect(
    main.width,
    `${screen} @${width}: el contenido debe aprovechar el escritorio (> 700 px)`,
  ).toBeGreaterThan(700);
}

function expectTabletColumn(main: Box, screen: string, width: number): void {
  // 768 px (48–63.99rem): columna de ~40rem (640 px) en las pantallas de foco
  // y del aprendiz; sin volver a la columna móvil ni estirarse a pantalla completa.
  expect(
    main.width,
    `${screen} @${width}: columna de ~40rem (640 px)`,
  ).toBeGreaterThanOrEqual(600);
  expect(main.width, `${screen} @${width}: no debe ocupar todo el ancho`).toBeLessThanOrEqual(680);
}

test.describe('R1.1 · responsive en PC y móvil', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('/app, Account, perfil, vocab y SignIn: filas/columnas, anchos y axe a 320/390/768/1280/1920', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const email = await createInvitedAccount('learner', 'responsive');
    await signInFreshLearner(page, email);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    // ---------------------------------------------------------------
    // /app · hub de la evaluación: 3 bloques en fila a ≥64rem
    // ---------------------------------------------------------------
    const blocks = page.locator('ol.blocks > li');
    await expect(blocks).toHaveCount(3);
    for (const width of WIDTHS) {
      const main = await mainBox(page, width, '/app');
      const cardBoxes = [
        await boxOf(blocks.nth(0), '/app bloque 1'),
        await boxOf(blocks.nth(1), '/app bloque 2'),
        await boxOf(blocks.nth(2), '/app bloque 3'),
      ];
      if (width >= DESKTOP_MIN) {
        expectDesktopColumn(main, '/app', width);
        expectSideBySide(cardBoxes[0]!, cardBoxes[1]!, '/app: bloque 1 → 2 en fila', {
          rowTolerance: 12,
          minGap: 16,
        });
        expectSideBySide(cardBoxes[1]!, cardBoxes[2]!, '/app: bloque 2 → 3 en fila', {
          rowTolerance: 12,
          minGap: 16,
        });
      } else {
        if (width === 768) expectTabletColumn(main, '/app', width);
        expectStacked(cardBoxes[0]!, cardBoxes[1]!, '/app: bloques apilados', {
          columnTolerance: 8,
          minGap: 20,
        });
        expectStacked(cardBoxes[1]!, cardBoxes[2]!, '/app: bloques apilados', {
          columnTolerance: 8,
          minGap: 20,
        });
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app @${width}`);
      }
    }

    // ---------------------------------------------------------------
    // /app/placement/profile · 2 columnas (perfil | autoevaluación)
    // ---------------------------------------------------------------
    await setViewport(page, 1280);
    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true }),
    ).toBeVisible();
    await settleUi(page);

    const examGroup = page.getByRole('group', { name: 'Your exam date', exact: true });
    const selfAssessmentGroup = page.getByRole('group', {
      name: 'Your self-assessment',
      exact: true,
    });
    for (const width of WIDTHS) {
      const main = await mainBox(page, width, '/app/placement/profile');
      const examBox = await boxOf(examGroup, 'perfil: grupo de fecha de examen');
      const selfAssessmentBox = await boxOf(
        selfAssessmentGroup,
        'perfil: grupo de autoevaluación',
      );
      if (width >= DESKTOP_MIN) {
        expectDesktopColumn(main, '/app/placement/profile', width);
        expect(
          selfAssessmentBox.x,
          `perfil @${width}: la autoevaluación debe estar en la columna derecha`,
        ).toBeGreaterThan(examBox.x + 100);
        expect(
          Math.abs(selfAssessmentBox.y - examBox.y),
          `perfil @${width}: ambas columnas empiezan a la misma altura (y ${examBox.y} vs ${selfAssessmentBox.y})`,
        ).toBeLessThanOrEqual(20);
      } else {
        if (width === 768) expectTabletColumn(main, '/app/placement/profile', width);
        expectStacked(examBox, selfAssessmentBox, `perfil @${width}: columnas apiladas`, {
          columnTolerance: 8,
          minGap: 100,
        });
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app/placement/profile @${width}`);
      }
    }

    // ---------------------------------------------------------------
    // /app/placement/vocab · columna de lectura ~40rem (nunca 416 px)
    // ---------------------------------------------------------------
    await setViewport(page, 1280);
    await fillProfileAndContinue(page, { minutes: 20 });
    await page.evaluate(() => document.fonts.ready);

    const wordHeading = page.getByRole('heading', {
      level: 1,
      name: 'Do you know this word?',
      exact: true,
    });
    // La columna de lectura es `.vocab` (el h1 solo mide el ancho de su texto).
    const readingColumn = page.locator('main .vocab').first();
    for (const width of WIDTHS) {
      const main = await mainBox(page, width, '/app/placement/vocab');
      await expect(wordHeading).toBeVisible();
      const columnBox = await boxOf(readingColumn, 'vocab: columna de lectura');
      if (width >= 768) {
        // ~40rem: la columna de lectura no puede volver a 416 px ni estirarse.
        expect(main.width, `vocab @${width}: main de lectura ~40rem`).toBeGreaterThanOrEqual(600);
        expect(main.width, `vocab @${width}: main de lectura ~40rem`).toBeLessThanOrEqual(680);
        expect(columnBox.width, `vocab @${width}: columna de lectura > 500 px`).toBeGreaterThanOrEqual(520);
        expect(columnBox.width, `vocab @${width}: columna de lectura ~40rem`).toBeLessThanOrEqual(680);
      } else {
        expect(columnBox.width, `vocab @${width}: cabe en móvil`).toBeLessThanOrEqual(width);
      }
      if (width === 768) expectTabletColumn(main, '/app/placement/vocab', width);
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/app/placement/vocab (words) @${width}`);
      }
    }

    // ---------------------------------------------------------------
    // /account · 2 columnas (cuenta + sign out | metas)
    // ---------------------------------------------------------------
    await page.goto('/account');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Account', exact: true }),
    ).toBeVisible();
    await page.waitForLoadState('networkidle');
    await settleUi(page);

    const details = page.locator('main dl').first();
    const goals = page.locator('main section[aria-labelledby="goals-title"]');
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
    for (const width of WIDTHS) {
      const main = await mainBox(page, width, '/account');
      const detailsBox = await boxOf(details, 'account: datos de cuenta');
      const goalsBox = await boxOf(goals, 'account: metas y preferencias');
      const signOutBox = await boxOf(signOut, 'account: Sign out');
      if (width >= DESKTOP_MIN) {
        expectDesktopColumn(main, '/account', width);
        // Cuenta + sign out a la izquierda; metas a la derecha, misma fila.
        expect(
          goalsBox.x,
          `account @${width}: metas en la columna derecha`,
        ).toBeGreaterThan(detailsBox.x + detailsBox.width + 8);
        expect(
          Math.abs(goalsBox.y - detailsBox.y),
          `account @${width}: ambas columnas empiezan a la misma altura (y ${detailsBox.y} vs ${goalsBox.y})`,
        ).toBeLessThanOrEqual(20);
        expect(
          Math.abs(signOutBox.x - detailsBox.x),
          `account @${width}: Sign out sigue en la columna izquierda`,
        ).toBeLessThanOrEqual(4);
        expect(
          signOutBox.y,
          `account @${width}: Sign out debajo de los datos de cuenta`,
        ).toBeGreaterThan(detailsBox.y + detailsBox.height);
      } else {
        if (width === 768) expectTabletColumn(main, '/account', width);
        // Móvil/tablet: orden de DOM apilado (detalles → metas → sign out).
        expectStacked(detailsBox, goalsBox, `account @${width}: detalles → metas`, {
          columnTolerance: 8,
          minGap: 20,
        });
        expect(
          goalsBox.y,
          `account @${width}: las metas van debajo de los datos de cuenta`,
        ).toBeGreaterThan(detailsBox.y + detailsBox.height);
        expect(
          Math.abs(signOutBox.x - detailsBox.x),
          `account @${width}: Sign out alineado con la columna`,
        ).toBeLessThanOrEqual(8);
        expect(
          signOutBox.y,
          `account @${width}: Sign out debajo de las metas`,
        ).toBeGreaterThan(goalsBox.y + goalsBox.height);
      }
      if (width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/account @${width}`);
      }
    }

    // ---------------------------------------------------------------
    // SignIn · sigue estrecho a propósito también en escritorio (~416 px).
    // En un contexto anónimo (la sesión del learner no debe afectar a /sign-in).
    // ---------------------------------------------------------------
    const anonymous = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const signInPage = await anonymous.newPage();
    await gotoSignIn(signInPage);
    for (const width of [320, 1280, 1920] as const) {
      const main = await mainBox(signInPage, width, '/sign-in');
      if (width >= 1280) {
        expect(
          main.width,
          `SignIn @${width}: columna estrecha a propósito (~416 px)`,
        ).toBeGreaterThanOrEqual(400);
        expect(main.width, `SignIn @${width}: no debe ensancharse`).toBeLessThanOrEqual(440);
      } else {
        expect(main.width, 'SignIn @320: cabe en móvil').toBeLessThanOrEqual(320);
      }
    }
    await anonymous.close();
  });
});
