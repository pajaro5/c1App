import { expect, test } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  countReportedEncounterCards,
  resetReportedEncounterCards,
  seedReportedCard,
  setEncounterReported,
  type ReportedCardSeed,
} from './helpers/admin-reported-db';
import { expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import { signInWithMagicLink } from './helpers/placement';
import { loadEncounterCards } from './helpers/practice';
import { settleUi } from './helpers/signin';

/**
 * H-207 bis · `/admin` · lista de fichas reportadas.
 *
 * - Solo admin: anónimo → `/sign-in`; learner/tutor → 403; admin → 200.
 * - Vacío: `section.admin__reported` + `#reported-title` "Reported cards" +
 *   `p.admin__reported-empty[data-empty="true"]` "No reported cards." y sin
 *   `ul.admin__reported-list`; la consola admin existente (h1, signed in as,
 *   sign out, enlace a /account) sigue.
 * - Con una ficha `reported` en `content.encounter_cards`: un
 *   `li.admin__reported-item[data-card-id][data-sense-id]` con form, meta
 *   "PHV-xxx-y · Band N", definición y estado "Reported". **Nunca** el
 *   `now_you` (frase/answer), `acceptedLemmas`, respuestas, ejemplo, metáfora
 *   ni partners: ni en el DOM/HTML hidratado ni en los textos visibles.
 * - Responsive 320–1920 sin scroll horizontal y axe 390/1280/1920 (vacío y con
 *   ficha).
 *
 * Los datos de la ficha se leen de C-08 en runtime (`loadEncounterCards`);
 * nunca se copian a los asserts ni a los mensajes. El spec deja el catálogo
 * sin reportadas al empezar y restaura su ficha al terminar (la auditoría
 * append-only de reportes no se toca).
 */

let seeded: ReportedCardSeed | null = null;

test.beforeAll(async () => {
  await resetReportedEncounterCards();
});

test.afterAll(async () => {
  if (seeded) await setEncounterReported(seeded.senseId, false);
  seeded = null;
  await resetReportedEncounterCards();
  await cleanupE2eAccounts();
});

test.describe('H-207 bis · /admin · fichas reportadas', () => {
  test('vacío: sección "Reported cards", mensaje de vacío sin lista, consola admin intacta; 320–1920 y axe', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    expect(await countReportedEncounterCards(), 'sin fichas reportadas antes del vacío').toBe(0);
    const email = await createInvitedAccount('admin', 'admin-reported-empty');
    await signInWithMagicLink(page, email);
    await expect(page).toHaveURL(/\/admin$/);
    await settleUi(page);

    await expect(page.getByRole('heading', { level: 1, name: 'Admin', exact: true })).toBeVisible();
    const section = page.locator('section.admin__reported');
    await expect(section).toBeVisible();
    await expect(section).toHaveAttribute('aria-labelledby', 'reported-title');
    const title = page.locator('#reported-title');
    await expect(title).toHaveText('Reported cards');
    await expect(
      section.getByText(
        'Cards learners have reported. They stay out of first encounters until a curator fixes them.',
        { exact: true },
      ),
    ).toBeVisible();
    const empty = page.locator('p.admin__reported-empty');
    await expect(empty).toBeVisible();
    await expect(empty).toHaveAttribute('data-empty', 'true');
    await expect(empty).toHaveText('No reported cards.');
    await expect(page.locator('ul.admin__reported-list')).toHaveCount(0);
    await expect(page.locator('li.admin__reported-item')).toHaveCount(0);

    // Consola admin existente intacta (H-005/R0): h1, "Signed in as", sign out y enlace a /account.
    await expect(page.locator('p.admin__signed-in')).toContainText(email);
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to your account', exact: true })).toHaveAttribute(
      'href',
      '/account',
    );

    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/admin vacío');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/admin vacío @${width}`);
      }
    }
    await setViewport(page, 1280);
  });

  test('ficha reportada visible sin now_you/respuestas/acceptedLemmas ni datos de la ficha; solo la reportada; 320–1920 y axe', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await resetReportedEncounterCards();
    seeded = await seedReportedCard();
    const cards = loadEncounterCards();
    const card = cards.get(seeded.cardId);
    if (!card) throw new Error(`La ficha ${seeded.cardId} no está en C-08`);
    expect(await countReportedEncounterCards(), 'solo la ficha sembrada está reportada').toBe(1);

    const email = await createInvitedAccount('admin', 'admin-reported-list');
    await signInWithMagicLink(page, email);
    await expect(page).toHaveURL(/\/admin$/);
    await settleUi(page);

    const list = page.locator('ul.admin__reported-list');
    await expect(list).toBeVisible();
    await expect(page.locator('p.admin__reported-empty')).toHaveCount(0);
    const items = page.locator('li.admin__reported-item');
    await expect(items).toHaveCount(1);
    const item = items.first();
    await expect(item).toHaveAttribute('data-card-id', seeded.cardId);
    await expect(item).toHaveAttribute('data-sense-id', seeded.senseId);

    // Resumen seguro: form, meta con cardId · Band N, definición y estado.
    await expect(item.locator('.admin__reported-form')).toHaveText(card.form);
    await expect(item.locator('.admin__reported-meta')).toHaveText(
      `${seeded.cardId} · Band ${card.band}`,
    );
    await expect(item.locator('.admin__reported-definition')).toHaveText(card.definition);
    await expect(item.locator('.admin__reported-status')).toHaveText('Reported');

    // Texto visible de la ficha: sin la frase "Now you" ni respuestas/ejemplo/metáfora/partners.
    const itemText = (await item.innerText()).replace(/\s+/g, ' ');
    const forbiddenVisible: Array<[string, string | undefined | null]> = [
      ['now_you.sentence', card.now_you.sentence],
      ['example_context', card.example_context],
      ['example_other_register', card.example_other_register],
      ['metaphor', card.metaphor],
      ['partners', card.partners ? JSON.stringify(card.partners) : null],
    ];
    const itemRaw = (await item.textContent()) ?? '';
    for (const [label, value] of forbiddenVisible) {
      if (!value) continue;
      const needle = String(value).replace(/\s+/g, ' ').trim();
      if (!needle) continue;
      expect(itemRaw, `la ficha no expone ${label}`).not.toContain(needle);
    }
    // Las respuestas aceptadas nunca se pintan como lista JSON ni como "A / B / C".
    expect(itemRaw, 'sin lista de respuestas aceptadas').not.toContain(
      JSON.stringify(card.now_you.accepted_lemmas),
    );
    expect(itemText, 'sin texto de respuestas aceptadas').not.toContain(
      `accepted_lemmas`,
    );

    // DOM/HTML hidratado: sin claves de respuestas/now_you/acceptedLemmas ni la frase Now you.
    const html = await page.content();
    expect(html, 'HTML sin claves now_you/acceptedLemmas/respuestas').not.toMatch(
      /"(?:nowYou|now_you|acceptedLemmas|accepted_lemmas|answers?|responses?)"\s*:/,
    );
    expect(html, 'HTML sin frase now_you').not.toContain(card.now_you.sentence);
    const jsonData = await page.evaluate(() =>
      Array.from(document.querySelectorAll('script'))
        .map((script) => script.textContent ?? '')
        .join('\n'),
    );
    expect(jsonData, 'datos de hidratación sin now_you/acceptedLemmas').not.toMatch(
      /nowYou|now_you|acceptedLemmas|accepted_lemmas/,
    );

    // La consola admin existente sigue y solo se lista la reportada (no las 287 unreviewed).
    await expect(page.getByRole('heading', { level: 1, name: 'Admin', exact: true })).toBeVisible();
    await expect(page.locator('p.admin__signed-in')).toContainText(email);
    await expect(page.locator('p.admin__reported-empty')).toHaveCount(0);

    for (const width of [320, 390, 768, 1280, 1920]) {
      await setViewport(page, width);
      await expectNoHorizontalOverflow(page, width, '/admin con reportada');
      if (width === 390 || width === 1280 || width === 1920) {
        await expectNoAxeViolations(page, `/admin con reportada @${width}`);
      }
    }
    await setViewport(page, 1280);

    // Restaurar la ficha para no dejar el catálogo con reportadas.
    await setEncounterReported(seeded.senseId, false);
    seeded = null;
    expect(await countReportedEncounterCards(), 'catálogo restaurado').toBe(0);
  });

  test('solo admin: anónimo → /sign-in; learner y tutor → 403 sin la lista; admin → 200', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const origin = (
      test.info().project.use.baseURL ??
      process.env.E2E_BASE_URL ??
      'http://localhost:5173'
    ).replace(/\/+$/, '');

    // Anónimo: /admin redirige a /sign-in.
    const anonContext = await browser.newContext({ baseURL: origin });
    const anon = await anonContext.newPage();
    await anon.goto('/admin');
    await expect(anon).toHaveURL(/\/sign-in/);
    await expect(anon.getByRole('heading', { level: 1, name: 'Sign in', exact: true })).toBeVisible();
    await expect(anon.locator('#reported-title')).toHaveCount(0);
    await anonContext.close();

    // Learner y tutor: 403 (guard admin.console.access), sin sección de reportadas.
    for (const role of ['learner', 'tutor'] as const) {
      const email = await createInvitedAccount(role, `admin-reported-${role}`);
      const context = await browser.newContext({ baseURL: origin });
      const p = await context.newPage();
      await signInWithMagicLink(p, email);
      const response = await p.goto('/admin');
      expect(response?.status(), `${role}: /admin 403`).toBe(403);
      await expect(p.locator('#reported-title'), `${role}: sin lista`).toHaveCount(0);
      await expect(p.locator('section.admin__reported'), `${role}: sin sección`).toHaveCount(0);
      await context.close();
    }

    // Admin: 200 con la sección.
    const adminEmail = await createInvitedAccount('admin', 'admin-reported-ok');
    const adminContext = await browser.newContext({ baseURL: origin });
    const adminPage = await adminContext.newPage();
    await signInWithMagicLink(adminPage, adminEmail);
    await expect(adminPage).toHaveURL(/\/admin$/);
    await expect(adminPage.locator('#reported-title')).toHaveText('Reported cards');
    await adminContext.close();
  });
});
