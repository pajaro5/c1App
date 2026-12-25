import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
  extractMagicLink,
  getMessage,
  knownMessageIds,
  waitForNewMessageTo,
} from './helpers/mailpit';
import { signInWithMagicLink } from './helpers/placement';
import {
  expectNeutralCheckEmail,
  gotoSignIn,
  openMagicLink,
  settleUi,
  submitEmailForLink,
} from './helpers/signin';

/**
 * H-306b · Escritorio de consentimientos y `/legal` (task-72 / #226; diseño en
 * `docs/ux/design-system.md` §4.4.1–§4.4.2 y `docs/mockups/ConsentLegal.dc.html`).
 *
 * El flujo funcional (gate, aceptar, A/B, versiones, llm_transfer, revocar,
 * auditoría) ya está cubierto en `h306-consents.e2e.ts`. Este spec mide el
 * **layout final de escritorio** y la versión legal autónoma, sin duplicar
 * flujos:
 *
 * 1. `/consent/privacy` (gate, sin aceptar): shell `focus`+`wide="wide"` 72rem
 *    a 1280/1920 → `main#main-content` 72rem (1152), `#privacy-layout` 60rem
 *    (960) centrado, `#privacy-main` 40rem (640), `#privacy-aside` 18rem (288),
 *    gap 32, `align-items:start`; aside sticky con TOC escritorio
 *    (`#privacy-toc-desktop`, 9 enlaces de 44 px a `#privacy-section-1..9`) +
 *    enlace legal + panel de decisión (`#privacy-decision`); TOC móvil
 *    (`details#privacy-toc-mobile`, summary "Contents" ≥44) oculto de verdad
 *    (`display:none`) a ≥64rem; `#privacy-signout` en la topbar (uno solo);
 *    anclas con `scroll-margin-block-start`; a 768 apila en una columna
 *    (640) con aside debajo; a 390/320 el TOC móvil aparece, el de escritorio
 *    se oculta de verdad, `summary` ≥44, se abre y navega; axe/scroll
 *    320/390/768/1280/1920; se acepta desde el layout móvil → `/app`.
 * 2. `/consent/llm`: `focus`+`wide="reading"` 40rem (main 640 a 1280/1920),
 *    una columna sin aside/TOC; botones ≥44 en fila a 1280; axe/scroll.
 * 3. `/legal/privacy-notice-v2.es` y `.en` (vigente): HTML autónomo sin scripts,
 *    sin estilos inline (`style=`, `<style>`) y solo `/legal.css`; `main#legal`,
 *    `#legal-toc` (11 ES / 9 EN, `#legal-section-N`), `#legal-back`,
 *    `#legal-footer` con versión (v2), borrador y texto intacto
 *    (proveedores/China; sin copiar el texto); `/legal.css` 200 `text/css`;
 *    60rem = 40 (640) + 16 (256) + 32; TOC sticky a 1280/1920; una columna con
 *    TOC arriba a 390/320/768; anclas; axe/scroll; impresión
 *    (`emulateMedia print`): TOC/back ocultos, fondo blanco, sin sombras ni
 *    overflow; **v1 sigue servible como registro** (`/legal/privacy-notice-v1.es`
 *    y `.en`: 200, TOC/footer v1, misma hoja y sin scripts) pero el aviso activo
 *    enlaza v2; 404 (desconocido/v3/`.md`/traversal); `Cache-Control` público;
 *    CSP `style-src 'self'` si el entorno la envía.
 *
 * Capturas opcionales: `H306_SCREENSHOT_DIR` (fuera del repo; no se commitean).
 * No se copian textos legales ni ítems/claves.
 */

const FONT_READING = 640; // 40rem
const ASIDE = 288; // 18rem
const LAYOUT = 960; // 60rem
const GAP = 32;
const SHELL_WIDE = 1152; // 72rem
const LEGAL_MEASURE = 640; // 40rem
const LEGAL_TOC = 256; // 16rem
const LEGAL_MAX = 928; // 58rem

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  const locator = page.locator(selector).first();
  await expect(locator, `${selector} visible`).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${selector}: sin boundingBox`);
  return box;
}

async function widthOf(page: Page, selector: string): Promise<number> {
  return (await boxOf(page, selector)).width;
}

function expectSize(actual: number, expected: number, label: string, tolerance = 3): void {
  expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
    tolerance,
  );
}

async function computed(page: Page, selector: string, property: string): Promise<string> {
  return await page
    .locator(selector)
    .first()
    .evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop), property);
}

async function isDisplayNone(page: Page, selector: string): Promise<boolean> {
  return await page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).display === 'none');
}

/**
 * `display:none` real del TOC contrario: no basta con que no sea visible
 * (podría estar fuera de pantalla o con `visibility:hidden`).
 */
async function expectTocDisplay(page: Page, expected: 'mobile' | 'desktop'): Promise<void> {
  const mobileNone = await isDisplayNone(page, '#privacy-toc-mobile');
  const desktopNone = await isDisplayNone(page, '#privacy-toc-desktop');
  if (expected === 'desktop') {
    expect(mobileNone, 'TOC móvil oculto de verdad (display:none) a ≥64rem').toBe(true);
    expect(desktopNone, 'TOC escritorio visible a ≥64rem').toBe(false);
  } else {
    expect(mobileNone, 'TOC móvil visible a <64rem').toBe(false);
    expect(desktopNone, 'TOC escritorio oculto de verdad (display:none) a <64rem').toBe(true);
  }
}

async function maybeScreenshot(page: Page, name: string): Promise<void> {
  const dir = process.env.H306_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

async function tocLinkHeights(page: Page, scope: string): Promise<number[]> {
  const links = page.locator(`${scope} a[href^="#"]`);
  const count = await links.count();
  const heights: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const box = await links.nth(i).boundingBox();
    heights.push(box?.height ?? 0);
  }
  return heights;
}

function expectTouchTargets(heights: number[], label: string): void {
  expect(heights.length, `${label}: enlaces del TOC`).toBeGreaterThan(0);
  for (const height of heights) {
    expect(height, `${label}: enlace del TOC ≥44 px (${height.toFixed(1)})`).toBeGreaterThanOrEqual(
      43,
    );
  }
}

/** Login real por enlace mágico SIN aceptar el aviso (para medir el gate). */
async function signInWithoutAccepting(page: Page, email: string): Promise<void> {
  const known = await knownMessageIds(email);
  await gotoSignIn(page);
  await submitEmailForLink(page, email);
  await expectNeutralCheckEmail(page, email);
  const summary = await waitForNewMessageTo(email, known);
  const link = extractMagicLink(await getMessage(summary.ID), new URL(page.url()).origin);
  await openMagicLink(page, link);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
}

test.describe('H-306b · consent/legal en escritorio', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('/consent/privacy: 72rem shell, main 640 + aside sticky 288 (gap 32), TOC móvil/escritorio con display:none real, Sign out en topbar, anclas con scroll-margin, apilado 768 y TOC móvil 390/320; axe/scroll y aceptar en móvil', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const email = await createInvitedAccount('learner', 'h306b-privacy');
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    try {
      await signInWithoutAccepting(page, email);
      await expect(page.locator('#privacy-consent')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('#privacy-consent-title')).toHaveText('Privacy notice');
      await expect(page.locator('#privacy-consent-title')).toBeFocused();

      // --- Estructura y DOM: main y aside hermanos; una sola copia de cada id ---
      await expect(page.locator('#privacy-consent')).toHaveCount(1);
      await expect(page.locator('#privacy-layout')).toHaveCount(1);
      await expect(page.locator('#privacy-main')).toHaveCount(1);
      await expect(page.locator('#privacy-aside')).toHaveCount(1);
      await expect(page.locator('#privacy-toc-mobile')).toHaveCount(1);
      await expect(page.locator('#privacy-toc-desktop')).toHaveCount(1);
      await expect(page.locator('#privacy-signout')).toHaveCount(1);
      await expect(page.locator('#privacy-legal-link')).toHaveCount(1);
      await expect(page.locator('#privacy-accept')).toHaveCount(1);
      await expect(page.locator('#privacy-accept-submit')).toHaveCount(1);
      await expect(page.locator('#privacy-decision')).toHaveCount(1);
      await expect(page.locator('#privacy-section-1')).toHaveCount(1);
      await expect(page.locator('#privacy-section-9')).toHaveCount(1);
      // TOC móvil dentro de #privacy-main; TOC escritorio, legal y decisión en #privacy-aside.
      expect(
        await page.locator('#privacy-toc-mobile').evaluate((el) => !!el.closest('#privacy-main')),
        'TOC móvil dentro de #privacy-main',
      ).toBe(true);
      expect(
        await page
          .locator('#privacy-toc-desktop')
          .evaluate((el) => !!el.closest('#privacy-aside')),
        'TOC escritorio dentro de #privacy-aside',
      ).toBe(true);
      expect(
        await page.locator('#privacy-legal-link').evaluate((el) => !!el.closest('#privacy-aside')),
        'enlace legal solo en #privacy-aside',
      ).toBe(true);
      expect(
        await page.locator('#privacy-decision').evaluate((el) => !!el.closest('#privacy-aside')),
        'panel de decisión en #privacy-aside',
      ).toBe(true);
      expect(
        await page
          .locator('#privacy-consent-content')
          .evaluate((el) => !!el.closest('#privacy-main')),
        'contenido en #privacy-main',
      ).toBe(true);
      // Sign out en la topbar (`header.shell__topbar` / `.shell__topbar-end`), un
      // solo botón (sin versión móvil duplicada), fuera de main/aside.
      await expect(page.locator('header.shell__topbar')).toHaveCount(1);
      const signoutBox = await boxOf(page, '#privacy-signout');
      expect(signoutBox.y, 'Sign out en la topbar (parte superior)').toBeLessThan(120);
      expect(
        await page
          .locator('#privacy-signout')
          .evaluate(
            (el) =>
              !!el.closest('header.shell__topbar') && !!el.closest('.shell__topbar-end'),
          ),
        'Sign out dentro de header.shell__topbar / .shell__topbar-end',
      ).toBe(true);
      expect(
        await page
          .locator('#privacy-signout')
          .evaluate((el) => !el.closest('#privacy-main') && !el.closest('#privacy-aside')),
        'Sign out fuera de main/aside',
      ).toBe(true);
      expect(
        await page
          .locator('#privacy-signout')
          .evaluate((el) => {
            const form = el.closest('form');
            return form?.getAttribute('action') ?? '';
          }),
        'Sign out envía ?/signout',
      ).toContain('signout');

      // --- 1280: medidas reales y sticky ---
      await setViewport(page, 1280);
      await expectTocDisplay(page, 'desktop');
      const shell1280 = await widthOf(page, 'main#main-content');
      expectSize(shell1280, SHELL_WIDE, 'main#main-content 72rem a 1280', 4);
      const layout1280 = await boxOf(page, '#privacy-layout');
      expectSize(layout1280.width, LAYOUT, '#privacy-layout 60rem a 1280');
      const main1280 = await boxOf(page, '#privacy-main');
      expectSize(main1280.width, FONT_READING, '#privacy-main 40rem a 1280');
      const aside1280 = await boxOf(page, '#privacy-aside');
      expectSize(aside1280.width, ASIDE, '#privacy-aside 18rem a 1280');
      expectSize(
        aside1280.x - (main1280.x + main1280.width),
        GAP,
        'gap main→aside a 1280',
        2,
      );
      expect(
        Math.abs(main1280.y - aside1280.y),
        'main y aside alineados arriba (align-items:start)',
      ).toBeLessThanOrEqual(2);
      // Interior 60rem centrado dentro del shell de 72rem (sin 12rem muertos a la derecha).
      const shellBox1280 = await boxOf(page, 'main#main-content');
      expectSize(
        layout1280.x + layout1280.width / 2,
        shellBox1280.x + shellBox1280.width / 2,
        '#privacy-layout centrado en el shell a 1280',
        3,
      );
      expect((await computed(page, '#privacy-aside', 'position')).trim(), 'aside sticky').toMatch(
        /sticky/,
      );
      await expect(page.locator('#privacy-toc-desktop')).toBeVisible();
      // El propio `#privacy-toc-desktop` es el `<nav aria-label="On this page">`.
      await expect(page.locator('nav#privacy-toc-desktop')).toHaveAttribute(
        'aria-label',
        'On this page',
      );
      await expect(page.locator('#privacy-toc-desktop a')).toHaveCount(9);
      for (let n = 1; n <= 9; n += 1) {
        await expect(
          page.locator(`#privacy-toc-desktop a[href="#privacy-section-${n}"]`),
          `TOC escritorio enlaza a #privacy-section-${n}`,
        ).toHaveCount(1);
        await expect(page.locator(`#privacy-section-${n}`)).toHaveCount(1);
      }
      expectTouchTargets(
        await tocLinkHeights(page, '#privacy-toc-desktop'),
        'TOC escritorio a 1280',
      );
      // El enlace legal y la decisión están en el aside, visibles a 1280.
      await expect(page.locator('#privacy-aside #privacy-legal-link')).toBeVisible();
      await expect(page.locator('#privacy-aside #privacy-legal-link')).toHaveAttribute(
        'href',
        '/legal/privacy-notice-v2.es',
      );
      await expect(page.locator('#privacy-aside #privacy-accept')).toBeVisible();
      await expect(page.locator('#privacy-aside #privacy-accept-submit')).toBeVisible();

      // --- Ancla del TOC de escritorio: hash, scroll y scroll-margin ---
      const scrollMargin = await computed(page, '#privacy-section-5', 'scroll-margin-block-start');
      expect(parseFloat(scrollMargin), 'scroll-margin-block-start en secciones').toBeGreaterThan(0);
      await page.locator('#privacy-toc-desktop a[href="#privacy-section-5"]').click();
      await expect(page).toHaveURL(/#privacy-section-5$/);
      await page.waitForTimeout(100);
      const section5 = await boxOf(page, '#privacy-section-5');
      expect(section5.y, 'sección destino visible (no tapada por la topbar)').toBeGreaterThan(0);
      expect(section5.y, 'sección destino cerca del borde superior').toBeLessThan(320);
      await expect(page.locator('#privacy-section-5 h2')).toBeVisible();
      const scrolled = await page.evaluate(() => window.scrollY);
      expect(scrolled, 'el ancla desplaza la página').toBeGreaterThan(0);
      // Teclado: foco en un enlace del TOC + Enter navega.
      await page.locator('#privacy-toc-desktop a[href="#privacy-section-9"]').focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#privacy-section-9$/);
      // La última sección no puede quedar a 32 px del borde superior (no hay
      // contenido suficiente debajo): basta el hash + sección visible; el
      // scroll-margin se comprueba con la sección 5.
      const section9 = await boxOf(page, '#privacy-section-9');
      expect(section9.y, 'sección 9 visible tras Enter').toBeGreaterThanOrEqual(0);
      await expect(page.locator('#privacy-section-9 h2')).toBeVisible();

      // --- 1280: axe, overflow y captura ---
      await expectNoAxeViolations(page, '/consent/privacy (escritorio) @1280');
      await expectNoHorizontalOverflow(page, 1280, '/consent/privacy @1280');
      await page.evaluate(() => window.scrollTo(0, 0));
      await maybeScreenshot(page, 'h306b-consent-privacy-1280.png');

      // --- 1920: mismas medidas, centrado y axe ---
      await setViewport(page, 1920);
      await expectTocDisplay(page, 'desktop');
      const shell1920 = await boxOf(page, 'main#main-content');
      expectSize(shell1920.width, SHELL_WIDE, 'main#main-content 72rem a 1920', 4);
      const layout1920 = await boxOf(page, '#privacy-layout');
      expectSize(layout1920.width, LAYOUT, '#privacy-layout 60rem a 1920');
      const main1920 = await boxOf(page, '#privacy-main');
      expectSize(main1920.width, FONT_READING, '#privacy-main 40rem a 1920');
      const aside1920 = await boxOf(page, '#privacy-aside');
      expectSize(aside1920.width, ASIDE, '#privacy-aside 18rem a 1920');
      expectSize(
        aside1920.x - (main1920.x + main1920.width),
        GAP,
        'gap main→aside a 1920',
        2,
      );
      expectSize(
        layout1920.x + layout1920.width / 2,
        shell1920.x + shell1920.width / 2,
        '#privacy-layout centrado en el shell a 1920',
        3,
      );
      await expectNoAxeViolations(page, '/consent/privacy (escritorio) @1920');
      await expectNoHorizontalOverflow(page, 1920, '/consent/privacy @1920');
      await page.evaluate(() => window.scrollTo(0, 0));
      await maybeScreenshot(page, 'h306b-consent-privacy-1920.png');

      // --- 768: una columna con aside debajo; TOC móvil visible, escritorio display:none ---
      // AppShell `focus` añade padding lateral de 16 px por lado: a 768 el shell
      // mide 640 y la columna interior 608; a 390 el shell es 390 y la columna 358.
      await setViewport(page, 768);
      await expectTocDisplay(page, 'mobile');
      const shell768 = await widthOf(page, 'main#main-content');
      expectSize(shell768, FONT_READING, 'main#main-content 40rem a 768', 4);
      const layout768 = await widthOf(page, '#privacy-layout');
      expectSize(layout768, 608, '#privacy-layout 608 (640 − padding 16×2) a 768');
      const main768 = await boxOf(page, '#privacy-main');
      expectSize(main768.width, 608, '#privacy-main 608 a 768');
      const aside768 = await boxOf(page, '#privacy-aside');
      expectSize(aside768.width, 608, '#privacy-aside 608 a 768');
      expect(
        aside768.y,
        'aside debajo de main a 768 (apilado)',
      ).toBeGreaterThanOrEqual(main768.y + main768.height - 2);
      expect((await computed(page, '#privacy-aside', 'position')).trim(), 'aside no sticky a 768').not.toMatch(
        /sticky/,
      );
      await expect(page.locator('#privacy-toc-mobile')).toBeVisible();
      await expectNoHorizontalOverflow(page, 768, '/consent/privacy @768');
      await expectNoAxeViolations(page, '/consent/privacy (tablet) @768');

      // --- 390: TOC móvil (details) visible, escritorio oculto de verdad, summary ≥44, abrir y navegar ---
      await setViewport(page, 390);
      await expectTocDisplay(page, 'mobile');
      const shell390 = await widthOf(page, 'main#main-content');
      expect(shell390, 'main#main-content ocupa 390 a 390').toBeLessThanOrEqual(391);
      const layout390 = await widthOf(page, '#privacy-layout');
      expectSize(layout390, 358, '#privacy-layout 358 (390 − padding 16×2) a 390');
      const aside390 = await boxOf(page, '#privacy-aside');
      const main390 = await boxOf(page, '#privacy-main');
      expectSize(main390.width, 358, '#privacy-main 358 a 390');
      expectSize(aside390.width, 358, '#privacy-aside 358 a 390');
      expect(aside390.y, 'aside después del contenido en móvil').toBeGreaterThanOrEqual(
        main390.y + main390.height - 2,
      );
      const mobileToc = page.locator('#privacy-toc-mobile');
      await expect(mobileToc).toBeVisible();
      await expect(mobileToc).not.toHaveAttribute('open', '');
      const summaryBox = await boxOf(page, '#privacy-toc-mobile > summary');
      expect(summaryBox.height, 'summary del TOC móvil ≥44 px').toBeGreaterThanOrEqual(43);
      await expect(page.locator('#privacy-toc-mobile > summary')).toContainText('Contents');
      await page.locator('#privacy-toc-mobile > summary').click();
      await expect(mobileToc).toHaveAttribute('open', '');
      await expect(page.locator('#privacy-toc-mobile a')).toHaveCount(9);
      for (let n = 1; n <= 9; n += 1) {
        await expect(
          page.locator(`#privacy-toc-mobile a[href="#privacy-section-${n}"]`),
          `TOC móvil enlaza a #privacy-section-${n}`,
        ).toHaveCount(1);
      }
      expectTouchTargets(await tocLinkHeights(page, '#privacy-toc-mobile'), 'TOC móvil a 390');
      await page.locator('#privacy-toc-mobile a[href="#privacy-section-7"]').click();
      await expect(page).toHaveURL(/#privacy-section-7$/);
      const section7 = await boxOf(page, '#privacy-section-7');
      expect(section7.y, 'sección 7 visible desde el TOC móvil').toBeGreaterThan(0);
      expect(section7.y).toBeLessThan(320);
      await expectNoHorizontalOverflow(page, 390, '/consent/privacy @390');
      await expectNoAxeViolations(page, '/consent/privacy (móvil) @390');
      await page.evaluate(() => window.scrollTo(0, 0));
      await maybeScreenshot(page, 'h306b-consent-privacy-390.png');

      // --- 320: sin scroll horizontal; axe ---
      await expectNoHorizontalOverflow(page, 320, '/consent/privacy @320');
      await expectNoAxeViolations(page, '/consent/privacy (móvil) @320');

      // --- Aceptar desde el layout móvil (decisión en el aside al final) → /app ---
      await expect(page.locator('#privacy-accept')).not.toBeChecked();
      await page.locator('#privacy-accept').check();
      await page.locator('#privacy-accept-submit').click();
      await expect(page).toHaveURL(/\/app$/, { timeout: 25_000 });
      await expect(
        page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
      ).toBeVisible({ timeout: 20_000 });
      await settleUi(page);
      await expect(page.locator('#privacy-consent')).toHaveCount(0);
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('/consent/llm: focus + wide="reading" (main 640 a 1280/1920), una columna sin aside/TOC, botones ≥44, axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const email = await createInvitedAccount('learner', 'h306b-llm');
    const contexts: BrowserContext[] = [];
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    try {
      await signInWithMagicLink(page, email);
      await expect(page).toHaveURL(/\/app$/);
      await page.goto('/consent/llm');
      await settleUi(page);
      await expect(page.locator('#llm-consent')).toBeVisible();
      await expect(page.locator('#llm-consent-title')).toHaveText(
        'Can we use AI to check your writing?',
      );

      // Sin aside ni TOC: una sola columna de lectura.
      await expect(page.locator('#privacy-aside')).toHaveCount(0);
      await expect(page.locator('#privacy-toc-desktop')).toHaveCount(0);
      await expect(page.locator('#privacy-toc-mobile')).toHaveCount(0);
      expect(
        await page.locator('#llm-consent').evaluate((el) => !!el.closest('aside')),
        'LLM sin aside',
      ).toBe(false);
      for (const n of [1, 2, 3, 4, 5]) {
        await expect(page.locator(`#privacy-section-${n}`)).toHaveCount(0);
      }

      for (const width of [1280, 1920] as const) {
        await setViewport(page, width);
        const llmMain = await boxOf(page, 'main#main-content');
        expectSize(llmMain.width, FONT_READING, `LLM main 640 a ${width}`);
        // 40rem centrado en el viewport (descontando el scrollbar).
        const viewportCenter = await page.evaluate(() => window.innerWidth / 2);
        expectSize(
          llmMain.x + llmMain.width / 2,
          viewportCenter,
          `LLM main centrado a ${width}`,
          8,
        );
        await expectNoAxeViolations(page, `/consent/llm @${width}`);
        await expectNoHorizontalOverflow(page, width, `/consent/llm @${width}`);
        await page.evaluate(() => window.scrollTo(0, 0));
        await maybeScreenshot(page, `h306b-consent-llm-${width}.png`);
      }

      // Botones de decisión: ≥44 px y en la misma fila a 1280.
      await setViewport(page, 1280);
      const accept = await boxOf(page, '#llm-consent-accept');
      const decline = await boxOf(page, '#llm-consent-decline');
      expect(accept.height, 'I agree ≥44').toBeGreaterThanOrEqual(43);
      expect(decline.height, 'Not now ≥44').toBeGreaterThanOrEqual(43);
      expect(Math.abs(accept.y - decline.y), 'decisiones en la misma fila a 1280').toBeLessThanOrEqual(
        6,
      );

      // 768 (40rem) y 390/320 (una columna, sin overflow); axe en móvil/tablet.
      await setViewport(page, 768);
      expectSize(await widthOf(page, 'main#main-content'), FONT_READING, 'LLM main 640 a 768', 4);
      await expectNoHorizontalOverflow(page, 768, '/consent/llm @768');
      await setViewport(page, 390);
      expect((await widthOf(page, 'main#main-content')), 'LLM main 390 a 390').toBeLessThanOrEqual(391);
      await expectNoHorizontalOverflow(page, 390, '/consent/llm @390');
      await expectNoAxeViolations(page, '/consent/llm (móvil) @390');
      await expectNoHorizontalOverflow(page, 320, '/consent/llm @320');
      await expectNoAxeViolations(page, '/consent/llm (móvil) @320');
      await maybeScreenshot(page, 'h306b-consent-llm-390.png');
    } finally {
      for (const ctx of contexts) await ctx.close().catch(() => undefined);
    }
  });

  test('/legal: HTML autónomo + /legal.css (200 text/css), TOC de h2, 58rem = 40+16+32 con TOC sticky a 1280/1920, una columna con TOC arriba en móvil, print, 404, axe/scroll y sin scripts/inline', async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000);

    // --- /legal.css: recurso propio, CSS, con reglas de impresión ---
    const css = await request.get('/legal.css');
    expect(css.status(), '/legal.css 200').toBe(200);
    expect(css.headers()['content-type'] ?? '', '/legal.css text/css').toContain('text/css');
    const cssText = await css.text();
    expect(cssText.length, '/legal.css con contenido').toBeGreaterThan(800);
    expect(cssText, '/legal.css con @media print').toMatch(/@media\s+print/);
    expect(cssText, '/legal.css sin recursos externos').not.toMatch(/@import\s+url\(\s*['"]?https?:/i);

    // ES tiene 11 secciones (TOC de 11) y EN 9: no se hardcodea el número.
    // Activo: v2 (vigente, la que enlaza el aviso).
    const documents = [
      {
        path: '/legal/privacy-notice-v2.es',
        lang: 'es',
        tocLabel: 'Contenido',
        draft: /borrador para revisi/i,
        shot: 'h231-legal-v2-es',
        sections: 11,
        footerVersion: 'privacy-notice-v2.es',
      },
      {
        path: '/legal/privacy-notice-v2',
        lang: 'en',
        tocLabel: 'Contents',
        draft: /draft for review/i,
        shot: 'h231-legal-v2-en',
        sections: 9,
        footerVersion: 'privacy-notice-v2',
      },
    ] as const;

    for (const doc of documents) {
      const response = await page.goto(doc.path);
      expect(response?.status(), `${doc.path} 200`).toBe(200);
      const contentType = response?.headers()['content-type'] ?? '';
      expect(contentType, `${doc.path} text/html`).toContain('text/html');
      const cacheControl = response?.headers()['cache-control'] ?? '';
      expect(cacheControl, `${doc.path} Cache-Control público`).toMatch(/public/);
      // CSP: si el entorno la envía, solo `style-src 'self'` (sin inline).
      const csp = response?.headers()['content-security-policy'];
      if (csp) {
        expect(csp, `${doc.path} CSP style-src 'self'`).toContain("style-src 'self'");
        expect(csp, `${doc.path} CSP sin unsafe-inline en style-src`).not.toMatch(
          /style-src[^;]*unsafe-inline/,
        );
      }

      const html = await page.content();
      expect(html, 'sin <script>').not.toMatch(/<script\b/i);
      expect(html, 'sin <style>').not.toMatch(/<style\b/i);
      expect(html, 'sin style="..." inline').not.toMatch(/\sstyle\s*=/i);
      expect(html, 'sin manejadores on*=').not.toMatch(/\son[a-z]+\s*=/i);
      const stylesheets = await page.locator('link[rel="stylesheet"]').count();
      expect(stylesheets, 'solo /legal.css como hoja externa').toBe(1);
      await expect(page.locator('link[rel="stylesheet"]')).toHaveAttribute('href', '/legal.css');
      await expect(page.locator('html')).toHaveAttribute('lang', doc.lang);
      await expect(page.locator('main#legal')).toHaveCount(1);
      await expect(page.locator('main#legal')).toHaveClass(/legal/);

      // Cabecera: vuelta a la app, título y borrador; pie con versión.
      const back = page.locator('#legal-back');
      await expect(back).toHaveAttribute('href', '/');
      await expect(back).toContainText('C1 Advanced');
      await expect(page.locator('main#legal h1')).toHaveCount(1);
      await expect(page.locator('main#legal')).toContainText(doc.draft);
      await expect(page.locator('#legal-footer')).toContainText(doc.footerVersion);
      // Texto legal intacto (sin copiarlo): sigue mencionando proveedores/país.
      const legalText = await page.locator('main#legal').innerText();
      expect(legalText).toMatch(/DeepSeek/);
      expect(legalText).toMatch(/China/);
      expect(legalText).toMatch(doc.draft);

      // TOC derivada de los h2: un enlace/id único por sección (11 ES / 9 EN),
      // 44 px, aria-label y texto numerado ("N. heading").
      const toc = page.locator('#legal-toc');
      await expect(toc).toHaveCount(1);
      await expect(toc).toHaveAttribute('aria-label', doc.tocLabel);
      await expect(toc.locator('a')).toHaveCount(doc.sections);
      await expect(page.locator('#legal-body section[id^="legal-section-"]')).toHaveCount(
        doc.sections,
      );
      for (let n = 1; n <= doc.sections; n += 1) {
        await expect(toc.locator(`a[href="#legal-section-${n}"]`), `TOC → legal-section-${n}`).toHaveCount(
          1,
        );
        await expect(toc.locator(`a[href="#legal-section-${n}"]`)).toContainText(`${n}. `);
        await expect(page.locator(`#legal-section-${n}`), `sección legal-section-${n}`).toHaveCount(
          1,
        );
        await expect(page.locator(`#legal-section-${n} > h2`)).toHaveCount(1);
      }
      expectTouchTargets(await tocLinkHeights(page, '#legal-toc'), `TOC legal ${doc.lang}`);
      await expect(page.locator('#legal-section-1 > h2')).toBeVisible();

      // --- 1280: 58rem exactos = 40 + 16 + 32; TOC a la derecha y sticky ---
      await setViewport(page, 1280);
      await expect(page.locator('header#legal-header')).toHaveCount(1);
      await expect(page.locator('div#legal-body')).toHaveCount(1);
      const wrap1280 = await boxOf(page, '#legal-wrap');
      expectSize(wrap1280.width, LEGAL_MAX, 'legal wrap 58rem a 1280');
      const body1280 = await boxOf(page, '#legal-body');
      expectSize(body1280.width, LEGAL_MEASURE, 'legal body 40rem a 1280');
      const toc1280 = await boxOf(page, '#legal-toc');
      expectSize(toc1280.width, LEGAL_TOC, 'legal TOC 16rem a 1280');
      expectSize(toc1280.x - (body1280.x + body1280.width), GAP, 'gap body→TOC a 1280', 2);
      expect(toc1280.x, 'TOC a la derecha del cuerpo a 1280').toBeGreaterThan(body1280.x);
      expect((await computed(page, '#legal-toc', 'position')).trim(), 'TOC sticky').toMatch(/sticky/);
      const viewportCenter1280 = await page.evaluate(() => window.innerWidth / 2);
      expectSize(
        wrap1280.x + wrap1280.width / 2,
        viewportCenter1280,
        'legal wrap centrado a 1280',
        8,
      );
      await expectNoAxeViolations(page, `${doc.path} @1280`);
      await expectNoHorizontalOverflow(page, 1280, `${doc.path} @1280`);
      await maybeScreenshot(page, `${doc.shot}-1280.png`);

      // Ancla del TOC: hash, sección visible y foco/teclado.
      await toc.locator('a[href="#legal-section-5"]').click();
      await expect(page).toHaveURL(/#legal-section-5$/);
      await page.waitForTimeout(100);
      const s5 = await boxOf(page, '#legal-section-5');
      expect(s5.y, 'sección 5 visible tras ancla').toBeGreaterThan(0);
      expect(s5.y).toBeLessThan(320);
      await page.locator('#legal-toc a[href="#legal-section-9"]').focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#legal-section-9$/);
      const s9 = await boxOf(page, '#legal-section-9');
      expect(s9.y, 'sección 9 visible tras Enter').toBeGreaterThan(0);

      // --- 1920: mismas medidas y centrado ---
      await setViewport(page, 1920);
      const wrap1920 = await boxOf(page, '#legal-wrap');
      expectSize(wrap1920.width, LEGAL_MAX, 'legal wrap 58rem a 1920');
      const body1920 = await boxOf(page, '#legal-body');
      expectSize(body1920.width, LEGAL_MEASURE, 'legal body 40rem a 1920');
      const toc1920 = await boxOf(page, '#legal-toc');
      expectSize(toc1920.width, LEGAL_TOC, 'legal TOC 16rem a 1920');
      expectSize(toc1920.x - (body1920.x + body1920.width), GAP, 'gap body→TOC a 1920', 2);
      const viewportCenter1920 = await page.evaluate(() => window.innerWidth / 2);
      expectSize(
        wrap1920.x + wrap1920.width / 2,
        viewportCenter1920,
        'legal wrap centrado a 1920',
        8,
      );
      await expectNoAxeViolations(page, `${doc.path} @1920`);
      await expectNoHorizontalOverflow(page, 1920, `${doc.path} @1920`);
      await maybeScreenshot(page, `${doc.shot}-1920.png`);

      // --- 768: una columna con TOC arriba (DOM header → nav → body) ---
      await setViewport(page, 768);
      const wrap768 = await boxOf(page, '#legal-wrap');
      expect(wrap768.width, 'wrap ≤768 a 768').toBeLessThanOrEqual(769);
      const toc768 = await boxOf(page, '#legal-toc');
      const body768 = await boxOf(page, '#legal-body');
      expect(toc768.y + toc768.height, 'TOC encima del cuerpo a 768').toBeLessThanOrEqual(
        body768.y + 2,
      );
      const back768 = await boxOf(page, '#legal-back');
      expect(back768.y, 'cabecera antes del TOC a 768').toBeLessThan(toc768.y);
      await expectNoHorizontalOverflow(page, 768, `${doc.path} @768`);

      // --- 390/320: TOC arriba en una columna, enlaces 44 px, sin overflow; axe ---
      await setViewport(page, 390);
      const toc390 = await boxOf(page, '#legal-toc');
      const body390 = await boxOf(page, '#legal-body');
      const back390 = await boxOf(page, '#legal-back');
      expect(toc390.y, 'TOC debajo de la cabecera a 390').toBeGreaterThanOrEqual(back390.y);
      expect(toc390.y + toc390.height, 'TOC encima del cuerpo a 390').toBeLessThanOrEqual(
        body390.y + 2,
      );
      expect(body390.width, 'cuerpo a 390 ≤ ancho viewport').toBeLessThanOrEqual(390);
      expectTouchTargets(await tocLinkHeights(page, '#legal-toc'), `TOC legal a 390 (${doc.lang})`);
      await expectNoHorizontalOverflow(page, 390, `${doc.path} @390`);
      await expectNoAxeViolations(page, `${doc.path} @390`);
      if (doc.lang === 'es') {
        await page.evaluate(() => window.scrollTo(0, 0));
        await maybeScreenshot(page, `${doc.shot}-390.png`);
      }
      await expectNoHorizontalOverflow(page, 320, `${doc.path} @320`);
      await expectNoAxeViolations(page, `${doc.path} @320`);

      // --- Impresión: TOC y vuelta ocultos, fondo blanco, sin sombras ni overflow ---
      await setViewport(page, 1280);
      await page.emulateMedia({ media: 'print' });
      await page.evaluate(() => window.scrollTo(0, 0));
      expect(await isDisplayNone(page, '#legal-toc'), 'TOC oculto al imprimir').toBe(true);
      expect(await isDisplayNone(page, '#legal-back'), 'enlace de vuelta oculto al imprimir').toBe(
        true,
      );
      const printStyles = await page.evaluate(() => {
        const body = getComputedStyle(document.body);
        const wrap = document.querySelector('#legal-wrap');
        const main = document.querySelector('main#legal');
        const wrapStyle = wrap ? getComputedStyle(wrap) : null;
        const mainStyle = main ? getComputedStyle(main) : null;
        return {
          bodyBg: body.backgroundColor,
          bodyShadow: body.boxShadow,
          wrapShadow: wrapStyle?.boxShadow ?? '',
          mainShadow: mainStyle?.boxShadow ?? '',
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(printStyles.bodyBg, 'fondo blanco al imprimir').toBe('rgb(255, 255, 255)');
      expect(printStyles.bodyShadow, 'sin sombra en body al imprimir').toBe('none');
      expect(printStyles.wrapShadow, 'sin sombra en el contenedor al imprimir').toBe('none');
      expect(printStyles.mainShadow, 'sin sombra en main al imprimir').toBe('none');
      expect(printStyles.overflow, 'sin overflow horizontal al imprimir').toBeLessThanOrEqual(1);
      await expect(page.locator('#legal-footer')).toBeVisible();
      if (doc.lang === 'es') {
        await maybeScreenshot(page, 'h231-legal-v2-es-print-1280.png');
      }
      await page.emulateMedia({ media: 'screen' });
      await setViewport(page, 1280);
      await expect(page.locator('#legal-toc')).toBeVisible();
      await expect(page.locator('#legal-back')).toBeVisible();
    }

    // --- v1 sigue servible como REGISTRO histórico (no es la versión activa):
    // 200, HTML autónomo, TOC y footer v1; el aviso activo enlaza v2 (test 1) ---
    const recordDocuments = [
      {
        path: '/legal/privacy-notice-v1.es',
        lang: 'es',
        tocLabel: 'Contenido',
        draft: /borrador para revisi/i,
        sections: 11,
        footerVersion: 'privacy-notice-v1.es',
      },
      {
        path: '/legal/privacy-notice-v1',
        lang: 'en',
        tocLabel: 'Contents',
        draft: /draft for review/i,
        sections: 9,
        footerVersion: 'privacy-notice-v1',
      },
    ] as const;
    for (const doc of recordDocuments) {
      const response = await page.goto(doc.path);
      expect(response?.status(), `${doc.path} 200 (registro v1)`).toBe(200);
      expect(response?.headers()['content-type'] ?? '', `${doc.path} text/html`).toContain(
        'text/html',
      );
      const html = await page.content();
      expect(html, 'registro v1 sin <script>').not.toMatch(/<script\b/i);
      expect(html, 'registro v1 sin style=').not.toMatch(/\sstyle\s*=/i);
      expect(html, 'registro v1 sin <style>').not.toMatch(/<style\b/i);
      await expect(page.locator('link[rel="stylesheet"]')).toHaveAttribute('href', '/legal.css');
      await expect(page.locator('html')).toHaveAttribute('lang', doc.lang);
      await expect(page.locator('main#legal')).toHaveCount(1);
      await expect(page.locator('#legal-back')).toHaveAttribute('href', '/');
      await expect(page.locator('#legal-back')).toContainText('C1 Advanced');
      await expect(page.locator('#legal-footer')).toContainText(doc.footerVersion);
      await expect(page.locator('main#legal')).toContainText(doc.draft);
      await expect(page.locator('#legal-toc')).toHaveAttribute('aria-label', doc.tocLabel);
      await expect(page.locator('#legal-toc a')).toHaveCount(doc.sections);
      await expect(page.locator('#legal-body section[id^="legal-section-"]')).toHaveCount(
        doc.sections,
      );
      await expect(page.locator('#legal-toc a[href="#legal-section-1"]')).toHaveCount(1);
      await expect(page.locator('#legal-section-1 > h2')).toBeVisible();
      const legalText = await page.locator('main#legal').innerText();
      expect(legalText, 'registro v1 conserva el texto legal').toMatch(/DeepSeek/);
      await setViewport(page, 1280);
      expectSize(
        await widthOf(page, '#legal-wrap'),
        LEGAL_MAX,
        `registro v1 wrap 58rem (${doc.lang})`,
      );
      await expectNoHorizontalOverflow(page, 390, `${doc.path} (registro v1) @390`);
    }
    await setViewport(page, 1280);

    // --- 404: ids desconocidos, versiones no publicadas y traversal ---
    for (const badPath of [
      '/legal/no-existe',
      '/legal/privacy-notice-v3',
      '/legal/privacy-notice-v2.es.md',
      '/legal/..%2F..%2Fidentity',
    ]) {
      const response = await page.goto(badPath);
      expect(response?.status(), `${badPath} → 404`).toBe(404);
      await expect(page.locator('#legal-toc'), `${badPath} sin TOC legal`).toHaveCount(0);
      await expect(page.locator('main#legal'), `${badPath} sin main#legal`).toHaveCount(0);
    }
  });
});
