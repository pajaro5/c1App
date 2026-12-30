import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { completeVocabAndPhave, openStage1FromResult } from './helpers/block1';
import {
  boxOf,
  expectNoHorizontalOverflow,
  expectSideBySide,
  setViewport,
} from './helpers/layout';
import {
  fillProfileAndContinue,
  signInFreshLearner,
  signInWithMagicLink,
} from './helpers/placement';
import { completeBlock1ToToday } from './helpers/session';
import { gotoSignIn, settleUi } from './helpers/signin';
import { STAGE1_PLANS, answerStage1 } from './helpers/stage1';

/**
 * #233 · QA de color y escritorio (design system v0.3 §2.1, §4.1, §4.4;
 * mockup `DesktopLearner.dc.html`; card #233, task-83; absorbe #229/#228).
 *
 * 1. **Aprendiz**: sidebar ≥64rem (`#learner-sidebar` 224; `#sidebar-today|read|
 *    practice|write|progress`, `#learner-sidebar-account` abajo; `aria-current`;
 *    **con Write** → `/app/writing/creative`), visible en `/app` solo con
 *    bloque 1 completo (incompleto = focus 1152, sin nav), hoy/Progress/Result/
 *    Profile/Account; Today con
 *    `#today-rail` 320 (main col 640; sticky ≥1280; a 1024 debajo; enlaces
 *    “View your repertoire”/“View your starting point” en el rail, no en la
 *    columna main), Progress (5 `li.skill-row[data-skill]` readonly, una fila por destreza +
 *    `#knowledge-map[data-state=insufficient]`/`#map-no-evidence` + Repertoire) y
 *    Result (`ul.skills > li.skill` 5, plan 640 + tiles 320 + actions) con
 *    sidebar; Account con sidebar (main 1024, contenido ≤960; topbar oculta
 *    ≥64, marca en móvil); Profile (main 896, Back H-108); móvil 320/390 sin
 *    sidebar y con barra inferior (Today·Read·Practice·Write·Progress; Write
 *    activo en `/app/writing/creative`); 768/1024/1280/1920; axe/scroll; teclado
 *    (Enter en `#sidebar-today`).
 * 2. **Admin y Sign in**: `#admin-sidebar` 256 (16rem; fila superior con scroll
 *    propio <64; main 1024 a 1280 y 1088 a 1920), Overview/Reported cards/
 *    Account, `aria-current`, consola H-207 intacta; SignIn con `.shell__band`
 *    azul primario (marca C1 Advanced; 640) + main 416 (390: banda 390×112,
 *    main 390), sin topbar; tutor sin sidebar en Account.
 * 3. **Actividades (bloque 1)**: Profile con sidebar; vocab y stage1 sin
 *    sidebar (focus) con `#activity-panel` (`role="region"`, “Activity
 *    details”: parte, progreso, instrucciones estáticas y tiempo; **sin
 *    controles ni pistas/respuestas**), `aside.shell__rail` 320 a la derecha
 *    de main 640 a ≥64 y encima en móvil; Result intermedio con sidebar,
 *    skills, plan/tiles/actions y Back H-108.
 * 4. **Práctica (H-204)**: sesión de Today → `/app/practice/session` sin sidebar, con
 *    panel de actividad y rail; 390 encima de main.
 *
 * Sin ítems/claves del banco: solo estructura/ids/medidas/aria y copia estática;
 * los datos vienen del flujo real (bloque 1 estándar de los helpers).
 */

async function mainBox(page: Page, width: number, screen: string) {
  await setViewport(page, width);
  await expectNoHorizontalOverflow(page, width, screen);
  return boxOf(page.locator('main#main-content'), `${screen} main @${width}`);
}

/**
 * Espera a que la navegación/hidratación termine antes de medir o pasar axe
 * (evita "Execution context destroyed" si la ruta aún está navegando).
 */
async function ready(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(200);
}

/** Capturas opcionales con `H233_SCREENSHOT_DIR` (p. ej. `work/qa-arch/h233-shots`). */
async function maybeShot(page: Page, name: string): Promise<void> {
  const dir = process.env.H233_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

async function expectWidth(
  page: Page,
  selector: string,
  expected: number,
  label: string,
  tolerance = 14,
): Promise<void> {
  const box = await boxOf(page.locator(selector).first(), label);
  expect(box.width, `${label}: ancho ${Math.round(box.width)} ≈ ${expected}`).toBeGreaterThanOrEqual(
    expected - tolerance,
  );
  expect(box.width, `${label}: ancho ${Math.round(box.width)} ≈ ${expected}`).toBeLessThanOrEqual(
    expected + tolerance,
  );
}

async function expectPanel(page: Page, label: string): Promise<void> {
  const panel = page.locator('#activity-panel');
  await expect(panel, `${label}: panel de actividad`).toBeVisible({ timeout: 20_000 });
  await expect(panel).toHaveAttribute('role', 'region');
  await expect(panel).toHaveAttribute('aria-label', 'Activity details');
  await expect(page.locator('#activity-panel-title')).not.toHaveText('');
  await expect(page.locator('#activity-panel-exam')).not.toHaveText('');
  await expect(page.locator('#activity-panel-progress')).toContainText(/Question \d+ of \d+/);
  await expect(page.locator('#activity-panel-instructions')).not.toHaveText('');
  // El panel es informativo: sin botones/inputs/enlaces (no revela respuestas
  // ni permite responder desde él) y sin texto de solución/clave.
  expect(
    await panel.locator('button, input, select, textarea, a[href]').count(),
    `${label}: panel sin controles`,
  ).toBe(0);
  const panelText = await panel.innerText();
  expect(panelText, `${label}: sin pistas/respuestas`).not.toMatch(
    /correct answer|answer key|respuesta correcta|clave|hint:|pista:/i,
  );
}

async function expectNoSidebar(page: Page, label: string): Promise<void> {
  await expect(page.locator('#learner-sidebar'), `${label}: sin sidebar aprendiz`).toHaveCount(0);
  await expect(page.locator('nav.shell__bottom'), `${label}: sin barra inferior nueva`).toHaveCount(0);
}

test.describe('#233 · color y escritorio (sidebar, rail, panel y anchos)', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('A: sidebar y activos en /app (incompleto vs completo), Today (rail 320), Progress, Result, Account y Profile; móvil con barra inferior y Write; axe/scroll/teclado', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const email = await createInvitedAccount('learner', 'h233-sidebar-a');

    // --- /app con bloque 1 incompleto: focus sin sidebar, main 1152 ---
    const ctxIncomplete = await browser.newContext();
    const pageA = await ctxIncomplete.newPage();
    await signInFreshLearner(pageA, email);
    await expect(pageA).toHaveURL(/\/app$/);
    await expectNoSidebar(pageA, '/app incompleto');
    await expect(pageA.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true })).toBeVisible();
    let main = await mainBox(pageA, 1280, '/app incompleto');
    expect(main.width, '/app incompleto @1280: focus 1152').toBeGreaterThanOrEqual(1138);
    expect(main.width).toBeLessThanOrEqual(1166);
    await expect(pageA.locator('#sidebar-today')).toHaveCount(0);
    await expect(pageA.locator('#learner-sidebar-account')).toHaveCount(0);
    await expectNoAxeViolations(pageA, '/app incompleto @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(pageA, width, `/app incompleto @${width}`);
    }
    await setViewport(pageA, 390);
    await expectNoSidebar(pageA, '/app incompleto @390');
    await expectNoAxeViolations(pageA, '/app incompleto @390');

    // Profile (bloque 1 en curso): sidebar + main 896 + Back H-108 + Today activo.
    await setViewport(pageA, 1280);
    await pageA.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(pageA).toHaveURL(/\/app\/placement\/profile$/);
    await expect(pageA.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true })).toBeVisible();
    await ready(pageA);
    await expect(pageA.locator('#learner-sidebar')).toBeVisible();
    await expectWidth(pageA, '#learner-sidebar', 224, 'Profile sidebar');
    await expect(pageA.locator('#sidebar-today')).toHaveAttribute('aria-current', 'page');
    await expect(pageA.locator('#sidebar-read')).not.toHaveAttribute('aria-current', 'page');
    await expect(pageA.locator('header.shell__topbar a[href="/app"]')).toContainText('Back');
    main = await mainBox(pageA, 1280, '/app/placement/profile');
    expect(main.width, 'Profile @1280: main 896 (56rem)').toBeGreaterThanOrEqual(882);
    expect(main.width).toBeLessThanOrEqual(910);
    await maybeShot(pageA, 'h233-profile-1280');
    await expectNoAxeViolations(pageA, 'Profile @1280');
    await expectNoHorizontalOverflow(pageA, 390, 'Profile @390');
    await setViewport(pageA, 390);
    await expect(pageA.locator('#learner-sidebar')).toBeHidden();
    await expectNoAxeViolations(pageA, 'Profile @390');
    await ctxIncomplete.close();

    // --- Bloque 1 completo: /app/read con sidebar (main 1056, Read activo) ---
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await completeBlock1ToToday(page, email);
    await page.goto('/app/read');
    await ready(page);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expectWidth(page, '#learner-sidebar', 224, '/app sidebar');
    await expectWidth(page, 'main#main-content', 1056, '/app main');
    await expect(page.locator('header.shell__topbar')).toBeHidden();
    // Destinos y orden: Today, Read, Practice, Write, Progress; Account abajo.
    const nav = page.locator('#learner-sidebar nav');
    await expect(nav).toHaveAttribute('aria-label', 'Study navigation');
    const links = page.locator(
      '#learner-sidebar a#sidebar-today, #learner-sidebar a#sidebar-read, #learner-sidebar a#sidebar-practice, #learner-sidebar a#sidebar-write, #learner-sidebar a#sidebar-progress',
    );
    await expect(links).toHaveCount(5);
    expect(await links.allInnerTexts()).toEqual(['Today', 'Read', 'Practice', 'Write', 'Progress']);
    const todayBox = await boxOf(page.locator('#sidebar-today'), 'sidebar Today');
    const readBox = await boxOf(page.locator('#sidebar-read'), 'sidebar Read');
    const practiceBox = await boxOf(page.locator('#sidebar-practice'), 'sidebar Practice');
    const writeBox = await boxOf(page.locator('#sidebar-write'), 'sidebar Write');
    const progressBox = await boxOf(page.locator('#sidebar-progress'), 'sidebar Progress');
    const accountBox = await boxOf(page.locator('#learner-sidebar-account'), 'sidebar Account');
    expect(todayBox.y).toBeLessThan(readBox.y);
    expect(readBox.y).toBeLessThan(practiceBox.y);
    expect(practiceBox.y).toBeLessThan(writeBox.y);
    expect(writeBox.y).toBeLessThan(progressBox.y);
    expect(accountBox.y, 'Account abajo (debajo de Progress)').toBeGreaterThan(progressBox.y);
    await expect(page.locator('#sidebar-write')).toHaveAttribute('href', '/app/writing/creative');
    await expect(page.locator('#sidebar-write')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).toHaveAttribute('href', '/app/today');
    await expect(page.locator('#sidebar-read')).toHaveAttribute('href', '/app/read');
    await expect(page.locator('#sidebar-practice')).toHaveAttribute('href', '/app/practice');
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('href', '/app/progress');
    await expect(page.locator('#learner-sidebar-account')).toHaveAttribute('href', '/account');
    await expect(page.locator('#sidebar-read')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#learner-sidebar-brand')).toHaveAttribute('href', '/app');
    await maybeShot(page, 'h233-app-1280');
    await expectNoAxeViolations(page, '/app completo @1280');
    for (const width of [768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `/app completo @${width}`);
    }
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await expect(page.locator('header.shell__topbar')).toBeVisible();
    await expect(page.locator('nav.shell__bottom')).toBeVisible();
    const bottomLinks = page.locator(
      'nav.shell__bottom a#bottom-today, nav.shell__bottom a#bottom-read, nav.shell__bottom a#bottom-practice, nav.shell__bottom a#bottom-write, nav.shell__bottom a#bottom-progress',
    );
    await expect(bottomLinks).toHaveCount(5);
    expect(await bottomLinks.allInnerTexts()).toEqual(['Today', 'Read', 'Practice', 'Write', 'Progress']);
    await expect(page.locator('#bottom-read')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#bottom-write')).toHaveAttribute('href', '/app/writing/creative');
    for (const id of ['bottom-today', 'bottom-read', 'bottom-practice', 'bottom-write', 'bottom-progress']) {
      const target = await boxOf(page.locator(`#${id}`), `bottom ${id}`);
      expect(target.height, `${id}: objetivo ≥44`).toBeGreaterThanOrEqual(44);
    }
    await maybeShot(page, 'h233-app-390');
    await expectNoHorizontalOverflow(page, 390, '/app completo @390');
    await expectNoAxeViolations(page, '/app completo @390');
    await expectNoHorizontalOverflow(page, 320, '/app completo @320');

    // Barra inferior: Write lleva a la producción creativa semanal y queda activo.
    await page.locator('#bottom-write').click();
    await expect(page).toHaveURL(/\/app\/writing\/creative$/);
    await ready(page);
    await expect(page.locator('#bottom-write')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav.shell__bottom')).toBeVisible();
    await expectNoHorizontalOverflow(page, 390, 'Write @390');
    await expectNoAxeViolations(page, 'Write @390');
    await setViewport(page, 1280);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-write')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('nav.shell__bottom')).toHaveCount(0);

    // --- Teclado: Enter en Today del sidebar → /app/today; Today activo ---
    await setViewport(page, 1280);
    await page.locator('#sidebar-today').focus();
    await expect(page.locator('#sidebar-today')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/app\/today$/);
    await ready(page);
    await expect(page.locator('#sidebar-today')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-progress')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-read')).not.toHaveAttribute('aria-current', 'page');

    // --- Today: rail 320 sticky, main col 640, enlaces en el rail (no en main) ---
    await expect(page.locator('#today-rail')).toBeVisible();
    await expect(page.locator('#today-rail')).toHaveAttribute(
      'aria-label',
      'This week and quick links',
    );
    await expect(page.locator('#today-week-title')).toHaveText('This week');
    await expect(page.locator('#today-rail-reminder-title')).toBeVisible();
    await expect(page.locator('#today-links')).toBeVisible();
    await expect(
      page.locator('#today-rail #today-links a[href="/app/progress"]'),
    ).toHaveText('View your repertoire');
    await expect(
      page.locator('#today-rail #today-links a[href="/app/placement/result"]'),
    ).toHaveText('View your starting point');
    await expect(
      page.locator('.today__main a[href="/app/progress"], .today__main a[href="/app/placement/result"]'),
      'los enlaces viven en el rail, no en la columna main',
    ).toHaveCount(0);
    await expect(page.locator('#today-rail a[href="/account"]')).toContainText('Manage in Account');
    await expect(page.locator('#today-rail')).toHaveCSS('position', 'sticky');
    await maybeShot(page, 'h233-today-1280');
    main = await mainBox(page, 1280, 'Today');
    expect(main.width, 'Today @1280: main 1056').toBeGreaterThanOrEqual(1042);
    expect(main.width).toBeLessThanOrEqual(1070);
    await expectWidth(page, '.today__main', 640, 'Today columna main');
    const todayRail1280 = await boxOf(page.locator('#today-rail'), 'Today rail @1280');
    expect(todayRail1280.width, 'Today rail 320').toBeGreaterThanOrEqual(306);
    expect(todayRail1280.width).toBeLessThanOrEqual(334);
    const todayMain1280 = await boxOf(page.locator('.today__main'), 'Today main col @1280');
    expectSideBySide(todayMain1280, todayRail1280, 'Today main 40 + rail 20 @1280', {
      rowTolerance: 12,
      minGap: 16,
    });
    await expectNoAxeViolations(page, 'Today @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Today @${width}`);
    }
    // 1024: rail debajo (main 800, columna 640); sin sidebar (<64? 1024 = 64rem sí la tiene).
    await setViewport(page, 1024);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    main = await boxOf(page.locator('main#main-content'), 'Today main @1024');
    expect(main.width, 'Today @1024: main 800').toBeGreaterThanOrEqual(786);
    expect(main.width).toBeLessThanOrEqual(820);
    const todayMain1024 = await boxOf(page.locator('.today__main'), 'Today main col @1024');
    const todayRail1024 = await boxOf(page.locator('#today-rail'), 'Today rail @1024');
    expect(todayRail1024.y, 'Today @1024: rail debajo de main').toBeGreaterThan(
      todayMain1024.y + todayMain1024.height,
    );
    await setViewport(page, 768);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    main = await boxOf(page.locator('main#main-content'), 'Today main @768');
    expect(main.width, 'Today @768: columna ~640').toBeGreaterThanOrEqual(600);
    expect(main.width, 'Today @768: columna ~640').toBeLessThanOrEqual(680);
    const todayRail768 = await boxOf(page.locator('#today-rail'), 'Today rail @768');
    expect(todayRail768.y).toBeGreaterThan(
      (await boxOf(page.locator('.today__main'), 'Today main col @768')).y + 80,
    );
    await expectNoAxeViolations(page, 'Today @1024');
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await expect(page.locator('#today-rail')).toBeVisible();
    await expect(page.locator('#sidebar-today')).toHaveCount(0);
    await maybeShot(page, 'h233-today-390');
    await expectNoAxeViolations(page, 'Today @390');
    await setViewport(page, 1920);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expectWidth(page, '#learner-sidebar', 224, 'Today sidebar @1920');
    await expectWidth(page, '#today-rail', 320, 'Today rail @1920');
    await maybeShot(page, 'h233-today-1920');
    await setViewport(page, 1280);

    // --- Progress: sidebar + 5 filas (una por destreza) + mapa/repertorio en 2 columnas ---
    await page.locator('#sidebar-progress').click();
    await expect(page).toHaveURL(/\/app\/progress$/);
    await ready(page);
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expectWidth(page, 'main#main-content', 1056, 'Progress main');
    const cards = page.locator('#progress-estimates li.skill-row');
    await expect(cards).toHaveCount(5);
    const cardBoxes = [
      await boxOf(page.locator('#progress-estimates li.skill-row[data-skill="reading"]'), 'row reading'),
      await boxOf(page.locator('#progress-estimates li.skill-row[data-skill="use_of_english"]'), 'row uoe'),
      await boxOf(page.locator('#progress-estimates li.skill-row[data-skill="writing"]'), 'row writing'),
      await boxOf(page.locator('#progress-estimates li.skill-row[data-skill="listening"]'), 'row listening'),
      await boxOf(page.locator('#progress-estimates li.skill-row[data-skill="speaking"]'), 'row speaking'),
    ];
    // Tanda 3 · una fila por destreza, apiladas (no 5 tarjetas en fila).
    for (let index = 1; index < cardBoxes.length; index += 1) {
      expect(
        cardBoxes[index]!.y,
        `Progress filas ${index - 1}→${index} apiladas`,
      ).toBeGreaterThan(cardBoxes[index - 1]!.y + cardBoxes[index - 1]!.height - 2);
      expect(Math.abs(cardBoxes[index]!.x - cardBoxes[0]!.x), 'filas alineadas').toBeLessThanOrEqual(2);
    }
    await expect(page.locator('#progress-grade')).toBeVisible();
    await expect(page.locator('#progress-not-official')).toHaveCount(1);
    await expect(page.locator('#progress-skills-title')).toHaveText('Your five skills');
    const mapBox = await boxOf(page.locator('#knowledge-map'), 'Progress Knowledge map');
    const repertoireBox = await boxOf(page.locator('.progress__repertoire'), 'Progress Repertoire');
    expectSideBySide(mapBox, repertoireBox, 'Progress mapa + repertorio @1280', {
      rowTolerance: 40,
      minGap: 16,
    });
    await expect(page.locator('#progress-estimates')).toHaveAttribute('data-readonly', 'true');
    await expect(page.locator('#knowledge-map')).toHaveAttribute('data-state', 'insufficient');
    await expect(page.locator('#map-no-evidence')).toHaveText(
      'No evidence yet. Your map will fill in as you practise.',
    );
    await maybeShot(page, 'h233-progress-1280');
    await expectNoAxeViolations(page, 'Progress @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Progress @${width}`);
    }
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await maybeShot(page, 'h233-progress-390');
    await expectNoAxeViolations(page, 'Progress @390');
    await setViewport(page, 1280);

    // --- Result H-108: sidebar + Progress activo (Result cuelga de Progress) + skills + plan/tiles/actions ---
    await page.goto('/app/placement/result');
    await ready(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true })).toBeVisible();
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-read')).not.toHaveAttribute('aria-current', 'page');
    await expectWidth(page, 'main#main-content', 1056, 'Result main');
    await expect(page.locator('ul.skills > li.skill')).toHaveCount(5);
    await expect(page.locator('header.shell__topbar a[href="/app"]')).toContainText('Back');
    const planBox = await boxOf(page.locator('.plan-card'), 'Result plan-card');
    const tilesBox = await boxOf(page.locator('.result__tiles'), 'Result tiles');
    const actionsBox = await boxOf(page.locator('.result__actions'), 'Result actions');
    expect(planBox.width, 'Result plan-card 640').toBeGreaterThanOrEqual(630);
    expect(planBox.width, 'Result plan-card 640').toBeLessThanOrEqual(650);
    expect(tilesBox.width, 'Result tiles 320').toBeGreaterThanOrEqual(306);
    expect(tilesBox.width, 'Result tiles 320').toBeLessThanOrEqual(334);
    expect(actionsBox.x, 'Result actions a la derecha').toBeGreaterThan(planBox.x + 300);
    expectSideBySide(planBox, tilesBox, 'Result plan + tiles', { rowTolerance: 80, minGap: 16 });
    const skillsBox = await boxOf(page.locator('.result__skills'), 'Result skills');
    expect(skillsBox.y, 'Result skills encima del plan').toBeLessThan(planBox.y);
    await maybeShot(page, 'h233-result-1280');
    await expectNoAxeViolations(page, 'Result @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Result @${width}`);
    }
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await expectNoAxeViolations(page, 'Result @390');
    await setViewport(page, 1280);

    // --- Account: sidebar, Account activo, main 1024, contenido ≤960 ---
    await page.locator('#learner-sidebar-account').click();
    await expect(page).toHaveURL(/\/account$/);
    await ready(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Account', exact: true })).toBeVisible();
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#learner-sidebar-account')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expectWidth(page, 'main#main-content', 1024, 'Account main');
    await expect(page.locator('.account')).toBeVisible();
    expect((await boxOf(page.locator('.account'), 'Account contenido')).width, 'Account contenido ≤960').toBeLessThanOrEqual(970);
    await expect(page.locator('header.shell__topbar')).toBeHidden();
    await maybeShot(page, 'h233-account-1280');
    await expectNoAxeViolations(page, 'Account @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Account @${width}`);
    }
    await setViewport(page, 390);
    await expect(page.locator('#learner-sidebar')).toBeHidden();
    await expect(page.locator('header.shell__topbar')).toBeVisible();
    await maybeShot(page, 'h233-account-390');
    await expectNoAxeViolations(page, 'Account @390');
    await ctx.close();
  });

  test('B: admin con sidebar 16rem (overview/reported/account, main 1024/1088), Account de admin y tutor sin sidebar; Sign in con banda primaria y main 416', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const adminEmail = await createInvitedAccount('admin', 'h233-admin');
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signInWithMagicLink(page, adminEmail);
    await expect(page).toHaveURL(/\/admin$/);
    await ready(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Admin', exact: true })).toBeVisible();
    await expect(page.locator('p.admin__signed-in')).toBeVisible();
    await expect(page.locator('#reported-title')).toBeVisible();
    await expect(page.locator('#admin-sidebar')).toBeVisible();
    await expectWidth(page, '#admin-sidebar', 256, 'Admin sidebar');
    await expect(page.locator('header.shell__topbar')).toBeHidden();
    await expect(page.locator('#admin-sidebar-brand')).toHaveAttribute('href', '/admin');
    const adminNav = page.locator('#admin-sidebar nav');
    await expect(adminNav).toHaveAttribute('aria-label', 'Study navigation');
    await expect(page.locator('#admin-sidebar-overview')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#admin-sidebar-overview')).toHaveText('Overview');
    await expect(page.locator('#admin-sidebar-reported')).toHaveText('Reported cards');
    await expect(page.locator('#admin-sidebar-reported')).toHaveAttribute('href', '/admin#reported-title');
    await expect(page.locator('#admin-sidebar-account')).toHaveAttribute('href', '/account');
    await expect(page.locator('#admin-sidebar-account')).toHaveText('Account');
    await expect(page.locator('#admin-sidebar-content')).toHaveCount(0);
    const adminLinks = page.locator(
      '#admin-sidebar a#admin-sidebar-overview, #admin-sidebar a#admin-sidebar-reported, #admin-sidebar a#admin-sidebar-account',
    );
    await expect(adminLinks).toHaveCount(3);
    let main = await mainBox(page, 1280, 'Admin');
    expect(main.width, 'Admin @1280: main 1024').toBeGreaterThanOrEqual(1010);
    expect(main.width).toBeLessThanOrEqual(1040);
    const overviewBox = await boxOf(page.locator('#admin-sidebar-overview'), 'Admin overview');
    const reportedBox = await boxOf(page.locator('#admin-sidebar-reported'), 'Admin reported');
    const adminAccountBox = await boxOf(page.locator('#admin-sidebar-account'), 'Admin account');
    expect(adminAccountBox.y, 'Admin Account abajo').toBeGreaterThan(reportedBox.y);
    expect(reportedBox.y).toBeGreaterThan(overviewBox.y);
    await maybeShot(page, 'h233-admin-1280');
    await expectNoAxeViolations(page, 'Admin @1280');
    await setViewport(page, 1920);
    main = await boxOf(page.locator('main#main-content'), 'Admin main @1920');
    expect(main.width, 'Admin @1920: main 1088').toBeGreaterThanOrEqual(1074);
    expect(main.width).toBeLessThanOrEqual(1104);
    await setViewport(page, 390);
    await expect(page.locator('#admin-sidebar')).toBeVisible();
    await expect(page.locator('#admin-sidebar-overview')).toBeVisible();
    await expect(page.locator('#admin-sidebar-reported')).toBeVisible();
    await expect(page.locator('#admin-sidebar-account')).toBeVisible();
    await expect(page.locator('#admin-sidebar-overview')).toHaveAttribute('aria-current', 'page');
    await maybeShot(page, 'h233-admin-390');
    await expectNoHorizontalOverflow(page, 390, 'Admin @390');
    await expectNoAxeViolations(page, 'Admin @390');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Admin @${width}`);
    }
    // Account del admin: sin sidebar (no es aprendiz ni está en /admin).
    await setViewport(page, 1280);
    await page.locator('#admin-sidebar-account').click();
    await expect(page).toHaveURL(/\/account$/);
    await ready(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Account', exact: true })).toBeVisible();
    await expect(page.locator('#admin-sidebar')).toHaveCount(0);
    await expect(page.locator('#learner-sidebar')).toHaveCount(0);
    await expectNoAxeViolations(page, 'Account admin @1280');
    await ctx.close();

    // Tutor: Account sin sidebar de aprendiz (la barra lateral es de admin/aprendiz).
    const tutorEmail = await createInvitedAccount('tutor', 'h233-tutor');
    const tutorCtx = await browser.newContext();
    const tutorPage = await tutorCtx.newPage();
    await signInWithMagicLink(tutorPage, tutorEmail);
    await expect(tutorPage).toHaveURL(/\/account$/);
    await expect(tutorPage.getByRole('heading', { level: 1, name: 'Account', exact: true })).toBeVisible();
    await ready(tutorPage);
    await expectNoSidebar(tutorPage, 'Account tutor');
    await expect(tutorPage.locator('#admin-sidebar')).toHaveCount(0);
    await expectNoAxeViolations(tutorPage, 'Account tutor @1280');
    await tutorCtx.close();

    // Sign in: banda primaria con marca (640) + tarjeta main 416; 390: banda 390×112.
    const anon = await browser.newContext();
    const signInPage = await anon.newPage();
    await gotoSignIn(signInPage);
    await expect(signInPage.getByRole('heading', { level: 1, name: 'Sign in', exact: true })).toBeVisible();
    const band = signInPage.locator('aside.shell__band');
    await expect(band).toBeVisible();
    await expect(band).toContainText('C1 Advanced');
    await expect(band).toHaveCSS('background-color', 'rgb(0, 96, 196)');
    // La topbar existe en el DOM del shell pero no se muestra en Sign in (la
    // marca va en la banda); en móvil tampoco.
    await expect(signInPage.locator('header.shell__topbar')).toBeHidden();
    await expect(signInPage.getByLabel('Email', { exact: true })).toBeVisible();
    let bandBox = await boxOf(band, 'SignIn banda @1280');
    expect(bandBox.width, 'SignIn banda 640 @1280').toBeGreaterThanOrEqual(626);
    expect(bandBox.width, 'SignIn banda 640 @1280').toBeLessThanOrEqual(654);
    main = await mainBox(signInPage, 1280, 'SignIn');
    expect(main.width, 'SignIn main 416 @1280').toBeGreaterThanOrEqual(402);
    expect(main.width, 'SignIn main 416 @1280').toBeLessThanOrEqual(430);
    await maybeShot(signInPage, 'h233-signin-1280');
    await expectNoAxeViolations(signInPage, 'SignIn @1280');
    for (const width of [320, 390, 768, 1280, 1920]) {
      await expectNoHorizontalOverflow(signInPage, width, `SignIn @${width}`);
    }
    await setViewport(signInPage, 1920);
    main = await boxOf(signInPage.locator('main#main-content'), 'SignIn main @1920');
    expect(main.width, 'SignIn main 416 @1920').toBeGreaterThanOrEqual(402);
    expect(main.width, 'SignIn main 416 @1920').toBeLessThanOrEqual(430);
    await setViewport(signInPage, 390);
    bandBox = await boxOf(band, 'SignIn banda @390');
    expect(bandBox.width, 'SignIn banda 390 @390').toBeGreaterThanOrEqual(376);
    expect(bandBox.width, 'SignIn banda 390 @390').toBeLessThanOrEqual(390);
    expect(Math.abs(bandBox.height - 112), 'SignIn banda 390×112').toBeLessThanOrEqual(10);
    main = await boxOf(signInPage.locator('main#main-content'), 'SignIn main @390');
    expect(main.width, 'SignIn main @390').toBeLessThanOrEqual(390);
    await expect(signInPage.locator('header.shell__topbar')).toBeHidden();
    await maybeShot(signInPage, 'h233-signin-390');
    await expectNoAxeViolations(signInPage, 'SignIn @390');
    await anon.close();
  });

  test('C: bloque 1 (perfil con sidebar → vocab y stage1 con panel de actividad y rail; Result con sidebar y Back H-108)', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const email = await createInvitedAccount('learner', 'h233-block1');
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await signInFreshLearner(page, email);
    await expect(page).toHaveURL(/\/app$/);
    await expectNoSidebar(page, '/app bloque 1 en curso');
    await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/placement\/profile$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your profile and goals', exact: true })).toBeVisible();
    await ready(page);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-today')).toHaveAttribute('aria-current', 'page');
    let main = await mainBox(page, 1280, 'Profile');
    expect(main.width, 'Profile @1280: main 896').toBeGreaterThanOrEqual(882);
    expect(main.width, 'Profile @1280: main 896').toBeLessThanOrEqual(910);

    // --- Vocab: focus sin sidebar, panel de actividad + rail 320 a la derecha ---
    await fillProfileAndContinue(page, { minutes: 20 });
    await expect(page.getByRole('heading', { level: 1, name: 'Do you know this word?', exact: true })).toBeVisible();
    await ready(page);
    await expectNoSidebar(page, 'Vocab');
    await expectPanel(page, 'Vocab');
    await expectWidth(page, 'main#main-content', 640, 'Vocab main');
    const railVocab = await boxOf(page.locator('aside.shell__rail'), 'Vocab rail');
    expect(railVocab.width, 'Vocab rail 320').toBeGreaterThanOrEqual(306);
    expect(railVocab.width, 'Vocab rail 320').toBeLessThanOrEqual(334);
    expectSideBySide(
      await boxOf(page.locator('main#main-content'), 'Vocab main'),
      railVocab,
      'Vocab main 640 + rail 320',
      { rowTolerance: 20, minGap: 16 },
    );
    await maybeShot(page, 'h233-vocab-1280');
    await expectNoAxeViolations(page, 'Vocab @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Vocab @${width}`);
    }
    await setViewport(page, 390);
    const vocabMain390 = await boxOf(page.locator('main#main-content'), 'Vocab main @390');
    const vocabRail390 = await boxOf(page.locator('aside.shell__rail'), 'Vocab rail @390');
    expect(vocabRail390.y, 'Vocab @390: rail encima de main').toBeLessThan(vocabMain390.y);
    await expect(page.locator('#activity-panel')).toBeVisible();
    await maybeShot(page, 'h233-vocab-390');
    await expectNoAxeViolations(page, 'Vocab @390');
    await setViewport(page, 1280);

    // --- Resultado de H-106: sigue en /app/placement/vocab ("Your starting
    // point"), focus sin sidebar ni rail/panel (el rail solo en words/phrases) ---
    await completeVocabAndPhave(page);
    await expect(page).toHaveURL(/\/app\/placement\/vocab$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true })).toBeVisible();
    await ready(page);
    await expectNoSidebar(page, 'Resultado H-106');
    await expect(page.locator('aside.shell__rail')).toHaveCount(0);
    await expect(page.locator('#activity-panel')).toHaveCount(0);
    main = await mainBox(page, 1280, 'Resultado H-106');
    expect(main.width, 'Resultado H-106 @1280: focus 640').toBeGreaterThanOrEqual(600);
    expect(main.width, 'Resultado H-106 @1280: focus 640').toBeLessThanOrEqual(680);
    await maybeShot(page, 'h233-starting-point-1280');
    await expectNoAxeViolations(page, 'Resultado H-106 @1280');
    await expectNoHorizontalOverflow(page, 390, 'Resultado H-106 @390');
    await setViewport(page, 1280);

    // --- Stage 1: sin sidebar; panel con item/progreso/tiempo; rail 320 ---
    await openStage1FromResult(page);
    await ready(page);
    await expect(page).toHaveURL(/\/app\/placement\/stage1$/);
    await expectNoSidebar(page, 'Stage 1');
    await expectPanel(page, 'Stage 1');
    await expect(page.locator('#activity-panel-progress')).toContainText(/Question 1 of 12/);
    // Stage 1 no muestra tiempo por ítem: `#activity-panel-time` solo si hay
    // tiempo (práctica); el panel no debe inventarlo.
    await expect(page.locator('#activity-panel-time')).toHaveCount(0);
    await expectWidth(page, 'main#main-content', 640, 'Stage 1 main');
    const railStage = await boxOf(page.locator('aside.shell__rail'), 'Stage 1 rail');
    expect(railStage.width, 'Stage 1 rail 320').toBeGreaterThanOrEqual(306);
    expect(railStage.width, 'Stage 1 rail 320').toBeLessThanOrEqual(334);
    expectSideBySide(
      await boxOf(page.locator('main#main-content'), 'Stage 1 main'),
      railStage,
      'Stage 1 main 640 + rail 320',
      { rowTolerance: 20, minGap: 16 },
    );
    await maybeShot(page, 'h233-stage1-1280');
    await expectNoAxeViolations(page, 'Stage 1 @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Stage 1 @${width}`);
    }
    await setViewport(page, 390);
    expect(
      (await boxOf(page.locator('aside.shell__rail'), 'Stage 1 rail @390')).y,
      'Stage 1 @390: rail encima de main',
    ).toBeLessThan((await boxOf(page.locator('main#main-content'), 'Stage 1 main @390')).y);
    await expectNoAxeViolations(page, 'Stage 1 @390');
    await setViewport(page, 1280);

    // --- Resultado H-108 (/app/placement/result): sidebar + Progress activo,
    // skills, plan 640 + tiles 320 + actions, Back H-108; luego a Today ---
    await answerStage1(page, STAGE1_PLANS.hard);
    await expect(page).toHaveURL(/\/app\/placement\/result$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your starting point', exact: true })).toBeVisible();
    await ready(page);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-progress')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidebar-today')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('ul.skills > li.skill')).toHaveCount(5);
    await expect(page.locator('header.shell__topbar a[href="/app"]')).toContainText('Back');
    main = await mainBox(page, 1280, 'Result H-108');
    expect(main.width, 'Result H-108 @1280: main 1056').toBeGreaterThanOrEqual(1042);
    expect(main.width, 'Result H-108 @1280: main 1056').toBeLessThanOrEqual(1070);
    const planBox = await boxOf(page.locator('.plan-card'), 'Result plan');
    const tilesBox = await boxOf(page.locator('.result__tiles'), 'Result tiles');
    expect(planBox.width, 'Result plan 640').toBeGreaterThanOrEqual(630);
    expect(tilesBox.width, 'Result tiles 320').toBeGreaterThanOrEqual(306);
    await maybeShot(page, 'h233-result-h108-1280');
    await expectNoAxeViolations(page, 'Result H-108 @1280');
    await expectNoHorizontalOverflow(page, 390, 'Result H-108 @390');
    await setViewport(page, 1280);
    await page.getByRole('link', { name: 'Start my plan', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await ready(page);
    await expect(page.locator('#learner-sidebar')).toBeVisible();
    await expect(page.locator('#sidebar-today')).toHaveAttribute('aria-current', 'page');
    await ctx.close();
  });

  test('D: práctica H-204: sesión de Today → /app/practice/session sin sidebar, panel de actividad y rail (1280 derecha; 390 encima); axe/scroll', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const email = await createInvitedAccount('learner', 'h233-practice');
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await completeBlock1ToToday(page, email);
    await ready(page);
    await page.getByRole('link', { name: /today's session/i }).click();
    await expect(page).toHaveURL(/\/app\/practice\/session$/);
    await ready(page);
    // En práctica activa el h1 es la instrucción de la actividad (no "Practice",
    // que solo aparece en cierre/carga); el panel/rail se asertan abajo.
    await expect(page.locator('#practice-instruction')).toBeVisible();
    await expectNoSidebar(page, 'Practice');
    await expectPanel(page, 'Practice');
    await expectWidth(page, 'main#main-content', 640, 'Practice main');
    const rail = await boxOf(page.locator('aside.shell__rail'), 'Practice rail');
    expect(rail.width, 'Practice rail 320').toBeGreaterThanOrEqual(306);
    expect(rail.width, 'Practice rail 320').toBeLessThanOrEqual(334);
    expectSideBySide(
      await boxOf(page.locator('main#main-content'), 'Practice main'),
      rail,
      'Practice main 640 + rail 320',
      { rowTolerance: 20, minGap: 16 },
    );
    await maybeShot(page, 'h233-practice-1280');
    await expectNoAxeViolations(page, 'Practice @1280');
    for (const width of [320, 390, 768, 1024, 1280, 1920]) {
      await expectNoHorizontalOverflow(page, width, `Practice @${width}`);
    }
    await setViewport(page, 390);
    expect(
      (await boxOf(page.locator('aside.shell__rail'), 'Practice rail @390')).y,
      'Practice @390: rail encima de main',
    ).toBeLessThan((await boxOf(page.locator('main#main-content'), 'Practice main @390')).y);
    await expect(page.locator('#activity-panel')).toBeVisible();
    await maybeShot(page, 'h233-practice-390');
    await expectNoAxeViolations(page, 'Practice @390');
    await ctx.close();
  });
});
