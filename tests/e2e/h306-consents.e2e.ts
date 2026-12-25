import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import {
  acceptPrivacyNoticeIfRequired,
  isPrivacyConsentPath,
} from './helpers/consents';
import {
  deletePrivacyNoticeForEmail,
  fetchConsentAuditForEmail,
  fetchConsentsForEmail,
  insertConsentFixture,
} from './helpers/consents-db';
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
 * H-306 · R2 · Aviso de privacidad obligatorio, consentimientos y `llm_transfer`
 * (`docs/specs/privacidad.md` §3, RN-69, CU-01/CU-24; card #210).
 *
 * Gate (lead/auth): toda cuenta autenticada (learner, admin y tutor) sin
 * `privacy_notice` activo con la versión vigente es redirigida a
 * `/consent/privacy` desde cualquier ruta de app (incluida `/account`); exentas
 * `/sign-in*`, `/auth/*`, `/offline-shell`, `/legal/*`, assets y la propia
 * `/consent/privacy`. Aceptar → `/app` (learner), `/admin` (admin),
 * `/account` (tutor). Una versión distinta de la vigente vuelve a pedir el
 * aviso: la fila activa anterior se revoca (`revoked_at`) y se crea una nueva,
 * sin editarla.
 *
 * `llm_transfer`: `/consent/llm` (solo learner, requiere aviso vigente);
 * aceptar/rechazar; Account → "Privacy & consents" muestra estado/versión/fecha
 * y permite revocar con confirmación inline (`?/revoke-llm` → fila con
 * `revoked_at`, intacta); volver a dar → fila nueva. El guard del servidor
 * (`withLlmTransferConsent`/`getLlmTransferGuard`) se prueba en
 * `tests/integration/r2/h306-consents.test.ts` con espía: sin consentimiento
 * **no se llama al LLM**.
 *
 * 1. Gate + aceptar (A/B/admin/tutor): anónimo `/consent/privacy` → `/sign-in`;
 *    sin aviso `/app`, `/account`, `/app/placement/*` y `/consent/llm` caen a
 *    `/consent/privacy`; título/foco, versión, contenido EN de content, enlace
 *    ES (`/legal/privacy-notice-v2.es`, 200 HTML), sin marcar → error y foco;
 *    POST directo sin `accept=1` → 400 `privacy_accept_required`; aceptar por
 *    teclado → `/app` y fila `privacy_notice` v1; doble POST → idempotente;
 *    A/B; cuenta existente sin aviso; versión antigua `privacy-notice-v1` →
 *    se vuelve a pedir, fila vieja con `revoked_at` intacta + fila nueva v1 +
 *    auditoría `replaces_version`; Sign out desde el aviso; admin → `/admin` y
 *    `/account` sin controles LLM; tutor → `/account` sin controles LLM y
 *    `?/revoke-llm` 403; `/consent/llm` 403 para staff; auditoría sin PII.
 * 2. `llm_transfer` + Account + revocar/regrant (A/B): Account inicial
 *    (`data-state="none"`); rechazar no crea fila; aceptar crea
 *    `llm_transfer` v1; Account activo (versión/fecha) y ruta activa con
 *    "Continue"; revocar: confirmación, ESC/Cancel conservan, confirmar →
 *    `/account?consents=llm_revoked` + aviso, fila antigua con `revoked_at`
 *    intacta; regrant → fila nueva (2 filas, 1 activa; índice único parcial);
 *    A/B; auditoría sin PII; axe 320–1920.
 *
 * Textos: el aviso legal es público; no se copian ítems/claves. Los pasajes de
 * `email`/`displayName` no se imprimen; la auditoría se valida por forma.
 */

interface ActionResultBody {
  type?: string;
  status?: number;
  location?: string;
  data?: unknown;
}

async function postAction(
  page: Page,
  path: string,
  form: Record<string, string>,
): Promise<{ status: number; text: string; json: ActionResultBody | null }> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post(path, {
    form,
    headers: {
      origin,
      accept: 'application/json',
      'x-sveltekit-action': 'true',
    },
  });
  const text = await response.text();
  let json: ActionResultBody | null;
  try {
    json = JSON.parse(text) as ActionResultBody;
  } catch {
    json = null;
  }
  return { status: response.status(), text, json };
}

/** Login real por enlace mágico SIN aceptar el aviso (para probar el gate). */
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

function expectAuditNoPii(rows: Array<{ action: string; details: unknown }>): void {
  for (const row of rows) {
    const details = JSON.stringify(row.details ?? {});
    expect(details, `auditoría de ${row.action} sin correo`).not.toContain('@');
    expect(details, `auditoría de ${row.action} sin texto libre`).not.toMatch(
      /"display_name"|"email"|"name"/,
    );
    const keys = Object.keys(row.details as Record<string, unknown>);
    for (const key of keys) {
      expect(
        ['kind', 'document_version', 'replaces_version'],
        `auditoría ${row.action}: clave inesperada ${key}`,
      ).toContain(key);
    }
  }
}

async function expectPrivacyGate(page: Page): Promise<void> {
  await expect(page.locator('#privacy-consent')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#privacy-consent-title')).toHaveText('Privacy notice');
}

/** Espera a que una navegación esté asentada e hidratada antes de pulsar JS. */
async function waitReady(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await page.waitForTimeout(150);
}

/**
 * Captura opcional para revisión visual (stopgap `wide="reading"` a 1280):
 * solo si `H306_SCREENSHOT_DIR` está definido; en CI/local normal no escribe
 * nada. No se commitean las capturas.
 */
async function maybeScreenshot(page: Page, name: string): Promise<void> {
  const dir = process.env.H306_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

/**
 * H-306b (task-72): `/consent/privacy` usa `focus`+`wide="wide"` (shell 72rem):
 * `#privacy-main` 40rem (640) + `#privacy-aside` 18rem (288) + gap 32 dentro de
 * `#privacy-layout` 60rem (960). `/consent/llm` usa `focus`+`wide="reading"`:
 * `main#main-content` 40rem (640). En 768 la privacidad apila en una columna
 * (640) y en 390 ocupa el ancho del viewport (sin overflow horizontal).
 *
 * `h306b-desktop.e2e.ts` mide además layout/aside/TOC/sticky; aquí se conserva
 * la comprobación mínima de ancho de la columna de lectura.
 */
async function widthOf(page: Page, selector: string): Promise<number> {
  const box = await page.locator(selector).boundingBox();
  return box?.width ?? 0;
}

test.describe('H-306 · aviso de privacidad y consentimientos', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('gate obligatorio (learner/admin/tutor): aviso EN + legal ES, sin marcar/error, aceptar guarda versión; A/B, cuenta existente y versión antigua (fila intacta + nueva); sign out; auditoría sin PII', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const emailA = await createInvitedAccount('learner', 'h306-gate-a');
    const emailB = await createInvitedAccount('learner', 'h306-gate-b');
    const emailAdmin = await createInvitedAccount('admin', 'h306-gate-admin');
    const emailTutor = await createInvitedAccount('tutor', 'h306-gate-tutor');
    const emailSignout = await createInvitedAccount('learner', 'h306-gate-out');
    const contexts: BrowserContext[] = [];
    const newPage = async (): Promise<Page> => {
      const context = await browser.newContext();
      contexts.push(context);
      return await context.newPage();
    };
    try {
      const pageA = await newPage();

      // --- Anónimo: /consent/privacy → /sign-in; legal público 200 ---
      await pageA.goto('/consent/privacy');
      await expect(pageA).toHaveURL(/\/sign-in$/);
      const legalEs = await pageA.request.get('/legal/privacy-notice-v2.es');
      expect(legalEs.status(), 'legal ES público').toBe(200);
      expect(legalEs.headers()['content-type'] ?? '', 'legal ES HTML').toContain('text/html');
      const legalEsHtml = await legalEs.text();
      expect(legalEsHtml.length, 'legal ES con contenido').toBeGreaterThan(800);
      expect(legalEsHtml, 'legal ES en español').toMatch(/aviso de privacidad/i);
      expect(legalEsHtml, 'legal ES versión').toContain('privacy-notice-v2');
      const legalEn = await pageA.request.get('/legal/privacy-notice-v2');
      expect(legalEn.status(), 'legal EN público').toBe(200);
      expect(await legalEn.text(), 'legal EN').toMatch(/privacy notice/i);

      // --- A: login → gate; no accede a nada más sin aceptar ---
      await signInWithoutAccepting(pageA, emailA);
      await expectPrivacyGate(pageA);
      expect(isPrivacyConsentPath(pageA), 'A en /consent/privacy').toBe(true);
      await expect(pageA.locator('#privacy-consent-title')).toBeFocused();
      await expect(pageA.locator('#privacy-consent-version')).toContainText('privacy-notice-v2');
      // El borrador va en su propio aviso (#privacy-draft-notice); el contenido
      // EN de content no repite la línea de borrador dentro de las secciones.
      await expect(pageA.locator('#privacy-draft-notice')).toContainText(
        'Draft for review by Pablo',
      );
      await expect(pageA.locator('#privacy-draft-notice')).toContainText('not legal advice');
      const noticeText = await pageA.locator('#privacy-consent-content').innerText();
      expect(noticeText, 'aviso menciona proveedores').toMatch(/DeepSeek/);
      expect(noticeText, 'aviso menciona China').toMatch(/China/);
      const legalLink = pageA.locator('#privacy-legal-link');
      await expect(legalLink).toHaveAttribute('href', '/legal/privacy-notice-v2.es');
      await expect(legalLink).toHaveAttribute('target', '_blank');
      await expect(pageA.locator('#privacy-signout')).toBeVisible();

      for (const path of ['/app', '/account', '/app/placement/profile', '/consent/llm']) {
        await pageA.goto(path);
        await expect(pageA).toHaveURL(/\/consent\/privacy$/, { timeout: 15_000 });
        await expectPrivacyGate(pageA);
      }

      // Reflow/axe del aviso sin marcar.
      for (const width of [320, 390, 768, 1280, 1920]) {
        await setViewport(pageA, width);
        await expectNoHorizontalOverflow(pageA, width, '/consent/privacy (sin marcar)');
      }
      for (const width of [390, 1280, 1920]) {
        await setViewport(pageA, width);
        await expectNoAxeViolations(pageA, `/consent/privacy (sin marcar) @${width}`);
      }
      await setViewport(pageA, 1280);
      const privacyWidth1280 = await widthOf(pageA, '#privacy-main');
      expect(privacyWidth1280, 'privacy main 640px a 1280').toBeGreaterThanOrEqual(630);
      expect(privacyWidth1280).toBeLessThanOrEqual(650);
      const privacyLayout1280 = await widthOf(pageA, '#privacy-layout');
      expect(privacyLayout1280, 'privacy layout 960px (60rem) a 1280').toBeGreaterThanOrEqual(950);
      expect(privacyLayout1280).toBeLessThanOrEqual(970);
      const privacyAside1280 = await widthOf(pageA, '#privacy-aside');
      expect(privacyAside1280, 'privacy aside 288px (18rem) a 1280').toBeGreaterThanOrEqual(280);
      expect(privacyAside1280).toBeLessThanOrEqual(296);
      await setViewport(pageA, 1920);
      const privacyWidth1920 = await widthOf(pageA, '#privacy-main');
      expect(privacyWidth1920, 'privacy main 640px a 1920').toBeGreaterThanOrEqual(630);
      expect(privacyWidth1920).toBeLessThanOrEqual(650);
      const privacyLayout1920 = await widthOf(pageA, '#privacy-layout');
      expect(privacyLayout1920, 'privacy layout 960px (60rem) a 1920').toBeGreaterThanOrEqual(950);
      expect(privacyLayout1920).toBeLessThanOrEqual(970);
      const privacyAside1920 = await widthOf(pageA, '#privacy-aside');
      expect(privacyAside1920, 'privacy aside 288px (18rem) a 1920').toBeGreaterThanOrEqual(280);
      expect(privacyAside1920).toBeLessThanOrEqual(296);
      await setViewport(pageA, 1280);
      await maybeScreenshot(pageA, 'h306-consent-privacy-1280.png');

      // --- Sin marcar: error de cliente, foco al checkbox, no guarda ---
      await pageA.locator('#privacy-accept-submit').click();
      await expect(pageA.locator('#privacy-consent-error')).toHaveText(
        'Please tick the box to accept the privacy notice.',
      );
      await expect(pageA.locator('#privacy-accept')).toBeFocused();
      expect(isPrivacyConsentPath(pageA)).toBe(true);
      expect(await fetchConsentsForEmail(emailA), 'sin marcar no guarda').toHaveLength(0);
      await expectNoAxeViolations(pageA, '/consent/privacy (error) @390');

      // --- Servidor: POST directo sin accept=1 → 400 privacy_accept_required ---
      const missingAccept = await postAction(pageA, '/consent/privacy?/accept', { accept: '0' });
      expect(missingAccept.json?.type, 'sin accept: failure').toBe('failure');
      expect(missingAccept.json?.status, 'sin accept: 400').toBe(400);
      expect(missingAccept.text, 'sin accept: código').toContain('privacy_accept_required');
      expect(await fetchConsentsForEmail(emailA), 'POST sin accept no guarda').toHaveLength(0);

      // --- Teclado: marcar y aceptar con Enter en el botón → /app ---
      await pageA.locator('#privacy-accept').check();
      await expectNoAxeViolations(pageA, '/consent/privacy (marcado) @1280');
      await pageA.locator('#privacy-accept-submit').focus();
      await pageA.keyboard.press('Enter');
      await expect(pageA).toHaveURL(/\/app$/, { timeout: 20_000 });
      await expect(
        pageA.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
      ).toBeVisible({ timeout: 20_000 });
      await settleUi(pageA);

      // Fila y auditoría de A.
      let rowsA = await fetchConsentsForEmail(emailA);
      expect(rowsA, 'A: una fila privacy_notice').toHaveLength(1);
      expect(rowsA[0]).toMatchObject({
        kind: 'privacy_notice',
        subjectId: null,
        documentVersion: 'privacy-notice-v2',
        revokedAt: null,
        userId: rowsA[0]!.userId,
      });
      const grantedA = Date.parse(rowsA[0]!.grantedAt);
      expect(Number.isNaN(grantedA), 'granted_at ISO').toBe(false);
      let auditA = await fetchConsentAuditForEmail(emailA);
      expect(auditA.length, 'auditoría de concesión').toBeGreaterThanOrEqual(1);
      const firstGrant = auditA.find(
        (row) =>
          row.action === 'identity.consent_granted' &&
          (row.details as Record<string, unknown>).kind === 'privacy_notice',
      );
      expect(firstGrant, 'audit identity.consent_granted').toBeTruthy();
      expect(firstGrant?.details).toMatchObject({
        kind: 'privacy_notice',
        document_version: 'privacy-notice-v2',
      });
      expectAuditNoPii(auditA);

      // Doble submit con la versión ya activa: idempotente, sin fila ni auditoría.
      const doubleAccept = await postAction(pageA, '/consent/privacy?/accept', { accept: '1' });
      expect(doubleAccept.json?.type, 'doble accept: redirect').toBe('redirect');
      expect(doubleAccept.json?.status, 'doble accept: 303').toBe(303);
      expect(doubleAccept.json?.location, 'doble accept: /app').toBe('/app');
      rowsA = await fetchConsentsForEmail(emailA);
      expect(rowsA, 'doble accept no crea fila').toHaveLength(1);
      expect((await fetchConsentAuditForEmail(emailA)).length, 'doble accept no audita').toBe(
        auditA.length,
      );

      // Con el aviso vigente: /app, /account y /consent/privacy (redirige).
      await pageA.goto('/app');
      await expect(pageA).toHaveURL(/\/app$/);
      await pageA.goto('/consent/privacy');
      await expect(pageA).toHaveURL(/\/app$/);
      await pageA.goto('/account');
      await expect(pageA).toHaveURL(/\/account$/);
      await expect(pageA.locator('#privacy-consents')).toBeVisible();
      await expect(pageA.locator('#privacy-consent-notice')).toHaveAttribute(
        'data-state',
        'active',
      );

      // --- B: su propio aviso; A no cubre a B y B no toca las filas de A ---
      const pageB = await newPage();
      await signInWithoutAccepting(pageB, emailB);
      await expectPrivacyGate(pageB);
      expect(await fetchConsentsForEmail(emailB), 'B sin fila antes de aceptar').toHaveLength(0);
      expect(await acceptPrivacyNoticeIfRequired(pageB), 'B acepta').toBe(true);
      await expect(pageB).toHaveURL(/\/app$/);
      const rowsB = await fetchConsentsForEmail(emailB);
      expect(rowsB, 'B: una fila').toHaveLength(1);
      expect(rowsB[0]).toMatchObject({ kind: 'privacy_notice', documentVersion: 'privacy-notice-v2' });
      rowsA = await fetchConsentsForEmail(emailA);
      expect(rowsA, 'A sigue con su fila').toHaveLength(1);
      expect(rowsA[0]!.id).not.toBe(rowsB[0]!.id);

      // --- Cuenta existente sin aviso: A pierde su fila (fixture) → se le vuelve a pedir ---
      await deletePrivacyNoticeForEmail(emailA);
      await pageA.goto('/app');
      await expect(pageA).toHaveURL(/\/consent\/privacy$/);
      expect(await acceptPrivacyNoticeIfRequired(pageA), 'A re-acepta').toBe(true);
      await expect(pageA).toHaveURL(/\/app$/);
      rowsA = await fetchConsentsForEmail(emailA);
      expect(rowsA, 'A: fila nueva tras cuenta sin aviso').toHaveLength(1);
      expect(rowsA[0]).toMatchObject({ kind: 'privacy_notice', documentVersion: 'privacy-notice-v2' });

      // --- Versión antigua aceptada (v0) → se vuelve a pedir; fila vieja intacta + nueva ---
      await deletePrivacyNoticeForEmail(emailA);
      const oldGrantedAt = new Date(Date.now() - 36 * 3600_000);
      const oldId = await insertConsentFixture(emailA, {
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
        grantedAt: oldGrantedAt,
      });
      await pageA.goto('/app');
      await expect(pageA).toHaveURL(/\/consent\/privacy$/);
      await expectPrivacyGate(pageA);
      expect(await acceptPrivacyNoticeIfRequired(pageA), 'A acepta v1').toBe(true);
      await expect(pageA).toHaveURL(/\/app$/);
      rowsA = await fetchConsentsForEmail(emailA);
      const oldRow = rowsA.find((row) => row.id === oldId);
      const newRow = rowsA.find((row) => row.id !== oldId);
      expect(rowsA, 'A: fila vieja + nueva').toHaveLength(2);
      expect(oldRow, 'fila vieja conservada').toMatchObject({
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
        grantedAt: oldGrantedAt.toISOString(),
      });
      expect(oldRow?.revokedAt, 'fila vieja revocada').toBeTruthy();
      expect(Date.parse(oldRow!.revokedAt!), 'revoked_at >= granted_at').toBeGreaterThanOrEqual(
        oldGrantedAt.getTime(),
      );
      expect(newRow, 'fila nueva activa').toMatchObject({
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v2',
        revokedAt: null,
      });
      auditA = await fetchConsentAuditForEmail(emailA);
      const grantV1 = auditA.filter(
        (row) =>
          row.action === 'identity.consent_granted' &&
          (row.details as Record<string, unknown>).document_version === 'privacy-notice-v2',
      );
      expect(
        grantV1.some(
          (row) => (row.details as Record<string, unknown>).replaces_version === 'privacy-notice-v1',
        ),
        'auditoría con replaces_version',
      ).toBe(true);
      expectAuditNoPii(auditA);
      // Fila vieja intacta salvo `revoked_at`: no se editó su versión/fecha.
      expect(oldRow?.documentVersion, 'versión antigua intacta').toBe('privacy-notice-v1');

      // --- Sign out desde el aviso (cuenta sin aviso) y sin sesión → sign-in ---
      const pageOut = await newPage();
      await signInWithoutAccepting(pageOut, emailSignout);
      await expectPrivacyGate(pageOut);
      await pageOut.locator('#privacy-signout').click();
      await expect(pageOut).toHaveURL(/\/sign-in$/);
      await pageOut.goto('/consent/privacy');
      await expect(pageOut).toHaveURL(/\/sign-in$/);
      await pageOut.goto('/app');
      await expect(pageOut).toHaveURL(/\/sign-in$/);
      expect(await fetchConsentsForEmail(emailSignout), 'sign out no crea consentimiento').toHaveLength(
        0,
      );

      // --- Admin: el gate también aplica; acepta → /admin; Account sin LLM; /consent/llm 403 ---
      const pageAdmin = await newPage();
      await signInWithoutAccepting(pageAdmin, emailAdmin);
      await expectPrivacyGate(pageAdmin);
      expect(await acceptPrivacyNoticeIfRequired(pageAdmin), 'admin acepta').toBe(true);
      await expect(pageAdmin).toHaveURL(/\/admin$/);
      await pageAdmin.goto('/account');
      await expect(pageAdmin.locator('#privacy-consents')).toBeVisible();
      await expect(pageAdmin.locator('#privacy-consent-notice')).toHaveAttribute(
        'data-state',
        'active',
      );
      await expect(pageAdmin.locator('#privacy-consent-notice-version')).toContainText(
        'privacy-notice-v2',
      );
      await expect(pageAdmin.locator('#privacy-consent-llm')).toHaveCount(0);
      await expect(pageAdmin.locator('#llm-grant-link')).toHaveCount(0);
      await expect(pageAdmin.locator('#llm-revoke-open')).toHaveCount(0);
      await expect(pageAdmin.locator('#account-privacy-legal-link')).toHaveAttribute(
        'href',
        '/legal/privacy-notice-v2.es',
      );
      const adminLlm = await pageAdmin.request.get('/consent/llm');
      expect(adminLlm.status(), 'admin /consent/llm 403').toBe(403);
      const adminRows = await fetchConsentsForEmail(emailAdmin);
      expect(adminRows, 'admin: solo privacy_notice').toHaveLength(1);
      expect(adminRows[0]).toMatchObject({ kind: 'privacy_notice', documentVersion: 'privacy-notice-v2' });
      expectAuditNoPii(await fetchConsentAuditForEmail(emailAdmin));

      // --- Tutor: gate → acepta → /account; sin LLM; ?/revoke-llm 403; /consent/llm 403 ---
      const pageTutor = await newPage();
      await signInWithoutAccepting(pageTutor, emailTutor);
      await expectPrivacyGate(pageTutor);
      expect(await acceptPrivacyNoticeIfRequired(pageTutor), 'tutor acepta').toBe(true);
      await expect(pageTutor).toHaveURL(/\/account$/);
      await expect(pageTutor.locator('#privacy-consents')).toBeVisible();
      await expect(pageTutor.locator('#privacy-consent-notice')).toHaveAttribute(
        'data-state',
        'active',
      );
      await expect(pageTutor.locator('#privacy-consent-llm')).toHaveCount(0);
      await expect(pageTutor.locator('#llm-grant-link')).toHaveCount(0);
      const tutorLlm = await pageTutor.request.get('/consent/llm');
      expect(tutorLlm.status(), 'tutor /consent/llm 403').toBe(403);
      const tutorRevoke = await postAction(pageTutor, '/account?/revoke-llm', {});
      expect(tutorRevoke.json?.type, 'tutor revoke-llm: failure').toBe('failure');
      expect(tutorRevoke.json?.status, 'tutor revoke-llm: 403').toBe(403);
      expect(tutorRevoke.text, 'tutor revoke-llm: forbidden').toContain('forbidden');
      const tutorRows = await fetchConsentsForEmail(emailTutor);
      expect(tutorRows, 'tutor: solo privacy_notice').toHaveLength(1);
      expect(tutorRows[0]).toMatchObject({ kind: 'privacy_notice', documentVersion: 'privacy-notice-v2' });
      expectAuditNoPii(await fetchConsentAuditForEmail(emailTutor));
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
    }
  });

  test('llm_transfer: rechazar no crea fila, aceptar crea llm-transfer-v1, Account estado/versión/fecha, revocar con confirmación (fila intacta) y volver a dar (fila nueva); índice único parcial; A/B; auditoría sin PII; axe/teclado', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const emailA = await createInvitedAccount('learner', 'h306-llm-a');
    const emailB = await createInvitedAccount('learner', 'h306-llm-b');
    const contexts: BrowserContext[] = [];
    const newPage = async (): Promise<Page> => {
      const context = await browser.newContext();
      contexts.push(context);
      return await context.newPage();
    };
    try {
      const pageA = await newPage();
      // El helper acepta el aviso obligatorio automáticamente → /app; luego Account.
      await signInWithMagicLink(pageA, emailA);
      await expect(pageA).toHaveURL(/\/app$/);
      await pageA.goto('/account');
      await settleUi(pageA);
      await waitReady(pageA);

      // --- Account inicial: aviso activo; LLM sin dar ---
      await expect(pageA.locator('#privacy-consents')).toBeVisible();
      await expect(pageA.locator('#privacy-consent-notice')).toHaveAttribute(
        'data-state',
        'active',
      );
      await expect(pageA.locator('#privacy-consent-notice-version')).toContainText(
        'privacy-notice-v2',
      );
      await expect(pageA.locator('#privacy-consent-notice-date')).toHaveText(
        /^Accepted on \d{1,2} [A-Z][a-z]{2} \d{4}$/,
      );
      await expect(pageA.locator('#account-privacy-legal-link')).toHaveAttribute(
        'href',
        '/legal/privacy-notice-v2.es',
      );
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'none');
      const grantLink = pageA.locator('#llm-grant-link');
      await expect(grantLink).toBeVisible();
      await expect(grantLink).toHaveAttribute('href', '/consent/llm');
      await expect(pageA.locator('#llm-revoke-open')).toHaveCount(0);
      await expect(pageA.locator('#account-consents-notice')).toHaveCount(0);
      for (const width of [320, 390, 768, 1280, 1920]) {
        await setViewport(pageA, width);
        await expectNoHorizontalOverflow(pageA, width, 'Account (Privacy & consents, sin LLM)');
      }
      for (const width of [390, 1280]) {
        await setViewport(pageA, width);
        await expectNoAxeViolations(pageA, `Account (sin LLM) @${width}`);
      }
      await setViewport(pageA, 1280);
      await maybeScreenshot(pageA, 'h306-account-consents-1280.png');

      // --- B: sin llm_transfer; independiente de A ---
      const pageB = await newPage();
      await signInWithMagicLink(pageB, emailB);
      await pageB.goto('/account');
      await expect(pageB.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'none');
      expect(
        (await fetchConsentsForEmail(emailB)).filter((row) => row.kind === 'llm_transfer'),
        'B sin llm_transfer',
      ).toHaveLength(0);

      // --- Abrir /consent/llm desde Account: explicación, versión, legal, foco, axe ---
      await pageA.locator('#llm-grant-link').click();
      await expect(pageA).toHaveURL(/\/consent\/llm$/);
      await expect(pageA.locator('#llm-consent')).toBeVisible();
      await expect(pageA.locator('#llm-consent-title')).toHaveText(
        'Can we use AI to check your writing?',
      );
      await expect(pageA.locator('#llm-consent-title')).toBeFocused();
      await expect(pageA.locator('#llm-consent-version')).toContainText('llm-transfer-v1');
      const llmBody = await pageA.locator('#llm-consent-body').innerText();
      expect(llmBody, 'explica DeepSeek').toMatch(/DeepSeek/);
      expect(llmBody, 'explica China').toMatch(/China/);
      expect(llmBody, 'explica sin consentimiento').toMatch(/without|not|no/i);
      await expect(pageA.locator('#llm-legal-link')).toHaveAttribute(
        'href',
        '/legal/privacy-notice-v2.es',
      );
      await expect(pageA.locator('#llm-consent-accept')).toHaveText('I agree');
      await expect(pageA.locator('#llm-consent-decline')).toHaveText('Not now');
      for (const width of [320, 390, 768, 1280, 1920]) {
        await setViewport(pageA, width);
        await expectNoHorizontalOverflow(pageA, width, '/consent/llm');
      }
      for (const width of [390, 1280, 1920]) {
        await setViewport(pageA, width);
        await expectNoAxeViolations(pageA, `/consent/llm @${width}`);
      }
      await setViewport(pageA, 1280);
      const llmWidth1280 = await widthOf(pageA, 'main#main-content');
      expect(llmWidth1280, 'LLM main 640px a 1280 (wide="reading")').toBeGreaterThanOrEqual(630);
      expect(llmWidth1280).toBeLessThanOrEqual(650);
      await setViewport(pageA, 1920);
      const llmWidth1920 = await widthOf(pageA, 'main#main-content');
      expect(llmWidth1920, 'LLM main 640px a 1920 (wide="reading")').toBeGreaterThanOrEqual(630);
      expect(llmWidth1920).toBeLessThanOrEqual(650);
      await setViewport(pageA, 1280);
      await maybeScreenshot(pageA, 'h306-consent-llm-1280.png');

      // --- Rechazar: vuelve a Account sin fila ni auditoría ---
      await pageA.locator('#llm-consent-decline').click();
      await expect(pageA).toHaveURL(/\/account$/);
      expect(
        (await fetchConsentsForEmail(emailA)).filter((row) => row.kind === 'llm_transfer'),
        'rechazar no crea fila',
      ).toHaveLength(0);
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'none');
      let auditA = await fetchConsentAuditForEmail(emailA);
      expect(
        auditA.some(
          (row) =>
            (row.details as Record<string, unknown>).kind === 'llm_transfer' &&
            row.action === 'identity.consent_granted',
        ),
        'rechazar no audita concesión',
      ).toBe(false);

      // --- Aceptar: fila active llm-transfer-v1 y Account activo ---
      await pageA.locator('#llm-grant-link').click();
      await expect(pageA).toHaveURL(/\/consent\/llm$/);
      await pageA.locator('#llm-consent-accept').click();
      await expect(pageA).toHaveURL(/\/account$/);
      await settleUi(pageA);
      let rowsA = await fetchConsentsForEmail(emailA);
      let llmRowsA = rowsA.filter((row) => row.kind === 'llm_transfer');
      expect(llmRowsA, 'A: una fila llm_transfer').toHaveLength(1);
      const firstLlm = llmRowsA[0]!;
      expect(firstLlm).toMatchObject({
        kind: 'llm_transfer',
        subjectId: null,
        documentVersion: 'llm-transfer-v1',
        revokedAt: null,
      });
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'active');
      const llmSection = pageA.locator('#privacy-consent-llm');
      await expect(llmSection).toContainText('On');
      await expect(llmSection).toContainText('llm-transfer-v1');
      await expect(llmSection).toContainText(/[A-Z][a-z]{2} \d{4}|\d{1,2} [A-Z][a-z]{2} \d{4}/);
      await expect(pageA.locator('#llm-revoke-open')).toBeVisible();
      await expect(pageA.locator('#llm-grant-link')).toHaveCount(0);
      await expect(pageA.locator('#account-consents-notice')).toHaveCount(0);
      for (const width of [390, 1280]) {
        await setViewport(pageA, width);
        await expectNoAxeViolations(pageA, `Account (LLM activo) @${width}`);
      }
      await setViewport(pageA, 1280);
      await maybeScreenshot(pageA, 'h306-account-consents-active-1280.png');
      auditA = await fetchConsentAuditForEmail(emailA);
      const firstLlmGrant = auditA.find(
        (row) =>
          row.action === 'identity.consent_granted' &&
          (row.details as Record<string, unknown>).kind === 'llm_transfer',
      );
      expect(firstLlmGrant?.details).toMatchObject({
        kind: 'llm_transfer',
        document_version: 'llm-transfer-v1',
      });
      expectAuditNoPii(auditA);
      expect(
        (await fetchConsentsForEmail(emailB)).filter((row) => row.kind === 'llm_transfer'),
        'B sigue sin llm_transfer',
      ).toHaveLength(0);

      // --- Ruta activa: no vuelve a pedir; "Continue" a returnTo sin fila nueva ---
      await pageA.goto('/consent/llm');
      await expect(pageA.locator('#llm-consent')).toBeVisible();
      await expect(pageA.locator('#llm-consent-continue')).toBeVisible();
      await pageA.locator('#llm-consent-continue').click();
      await expect(pageA).toHaveURL(/\/account$/);
      // `#llm-revoke-open` es un botón con handler JS: esperar hidratación.
      await waitReady(pageA);
      expect(
        (await fetchConsentsForEmail(emailA)).filter((row) => row.kind === 'llm_transfer'),
        'ruta activa no duplica',
      ).toHaveLength(1);

      // --- Revocar: confirmación inline; ESC/Cancel conservan; confirmar revoca ---
      await pageA.locator('#llm-revoke-open').click();
      const confirm = pageA.locator('#llm-revoke-confirm');
      await expect(confirm).toBeVisible();
      await expect(confirm).toHaveAttribute('role', 'group');
      await expect(pageA.locator('#llm-revoke-confirm-title, #llm-revoke-title').first()).toHaveText(
        'Withdraw AI checking consent?',
      );
      const confirmText = (await confirm.innerText()).replace(/\s+/g, ' ');
      expect(confirmText, 'consecuencias: sin IA/banda').toMatch(/won't be checked with AI/i);
      expect(confirmText, 'consecuencias: sin banda').toMatch(/won't get a band/i);
      expect(confirmText, 'DeepSeek no borra lo enviado').toMatch(/already sent to DeepSeek/i);
      for (const width of [320, 390, 1280]) {
        await setViewport(pageA, width);
        await expectNoHorizontalOverflow(pageA, width, 'Account (confirmar revocar LLM)');
      }
      for (const width of [390, 1280]) {
        await setViewport(pageA, width);
        await expectNoAxeViolations(pageA, `Account (confirmar revocar LLM) @${width}`);
      }
      await setViewport(pageA, 1280);
      await maybeScreenshot(pageA, 'h306-account-consents-revoke-confirm-1280.png');
      await pageA.keyboard.press('Escape');
      await expect(confirm).toHaveCount(0);
      await expect(pageA.locator('#llm-revoke-open')).toBeFocused();
      expect(
        (await fetchConsentsForEmail(emailA)).find((row) => row.kind === 'llm_transfer')?.revokedAt,
        'ESC no revoca',
      ).toBeNull();
      // Reabrir y Cancelar.
      await pageA.locator('#llm-revoke-open').click();
      await expect(confirm).toBeVisible();
      await pageA.locator('#llm-revoke-cancel').click();
      await expect(confirm).toHaveCount(0);
      await expect(pageA.locator('#llm-revoke-open')).toBeFocused();
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'active');
      // Confirmar.
      await pageA.locator('#llm-revoke-open').click();
      await expect(confirm).toBeVisible();
      await pageA.locator('#llm-revoke-submit').click();
      await expect(pageA).toHaveURL(/\/account\?consents=llm_revoked$/);
      await expect(pageA.locator('#account-consents-notice')).toContainText(
        'Your consent was withdrawn.',
      );
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'none');
      // El enlace para volver a dar está disponible ya (también con
      // ?consents=llm_revoked): se puede re-conceder sin recargar.
      await expect(pageA.locator('#llm-grant-link')).toBeVisible();
      await expect(pageA.locator('#llm-revoke-open')).toHaveCount(0);
      rowsA = await fetchConsentsForEmail(emailA);
      llmRowsA = rowsA.filter((row) => row.kind === 'llm_transfer');
      const revokedRow = llmRowsA.find((row) => row.id === firstLlm.id)!;
      expect(revokedRow, 'fila revocada').toMatchObject({
        id: firstLlm.id,
        kind: 'llm_transfer',
        documentVersion: 'llm-transfer-v1',
        grantedAt: firstLlm.grantedAt,
      });
      expect(revokedRow.revokedAt, 'revoked_at anotado').toBeTruthy();
      expect(Date.parse(revokedRow.revokedAt!)).toBeGreaterThanOrEqual(
        Date.parse(firstLlm.grantedAt),
      );
      expect(
        llmRowsA.filter((row) => row.revokedAt === null),
        'ninguna activa tras revocar',
      ).toHaveLength(0);
      auditA = await fetchConsentAuditForEmail(emailA);
      const revokedAudit = auditA.find(
        (row) =>
          row.action === 'identity.consent_revoked' &&
          (row.details as Record<string, unknown>).kind === 'llm_transfer',
      );
      expect(revokedAudit?.details).toMatchObject({
        kind: 'llm_transfer',
        document_version: 'llm-transfer-v1',
      });
      expectAuditNoPii(auditA);
      // Sin query, el aviso de revocación no persiste y vuelve el enlace para
      // dar el consentimiento otra vez.
      await pageA.goto('/account');
      await expect(pageA.locator('#account-consents-notice')).toHaveCount(0);
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'none');
      await expect(pageA.locator('#llm-grant-link')).toBeVisible();

      // --- Volver a dar: fila NUEVA (la anterior queda revocada e intacta) ---
      await pageA.locator('#llm-grant-link').click();
      await expect(pageA).toHaveURL(/\/consent\/llm$/);
      await pageA.locator('#llm-consent-accept').click();
      await expect(pageA).toHaveURL(/\/account$/);
      await expect(pageA.locator('#privacy-consent-llm')).toHaveAttribute('data-state', 'active');
      rowsA = await fetchConsentsForEmail(emailA);
      llmRowsA = rowsA.filter((row) => row.kind === 'llm_transfer');
      expect(llmRowsA, '2 filas llm_transfer (revocada + nueva)').toHaveLength(2);
      const oldStill = llmRowsA.find((row) => row.id === firstLlm.id)!;
      const newActive = llmRowsA.find((row) => row.id !== firstLlm.id)!;
      expect(oldStill, 'fila antigua intacta tras regrant').toMatchObject({
        id: firstLlm.id,
        grantedAt: firstLlm.grantedAt,
        documentVersion: 'llm-transfer-v1',
        revokedAt: revokedRow.revokedAt,
      });
      expect(newActive, 'fila nueva activa').toMatchObject({
        kind: 'llm_transfer',
        documentVersion: 'llm-transfer-v1',
        revokedAt: null,
      });
      expect(
        llmRowsA.filter((row) => row.revokedAt === null),
        'exactamente una activa',
      ).toHaveLength(1);
      expect(Date.parse(newActive.grantedAt)).toBeGreaterThanOrEqual(
        Date.parse(revokedRow.revokedAt!),
      );
      // Índice único parcial: otra fila activa del mismo kind/titular falla en BD.
      await expect(
        insertConsentFixture(emailA, { kind: 'llm_transfer', documentVersion: 'llm-transfer-v1' }),
        'índice único parcial consents_one_active',
      ).rejects.toThrow(/duplicate key|unique/i);
      auditA = await fetchConsentAuditForEmail(emailA);
      expect(
        auditA.filter(
          (row) =>
            row.action === 'identity.consent_granted' &&
            (row.details as Record<string, unknown>).kind === 'llm_transfer',
        ),
        '2 concesiones auditadas',
      ).toHaveLength(2);
      expectAuditNoPii(auditA);

      // --- B concede por su cuenta: A y B aislados ---
      await pageB.locator('#llm-grant-link').click();
      await expect(pageB).toHaveURL(/\/consent\/llm$/);
      await pageB.locator('#llm-consent-accept').click();
      await expect(pageB).toHaveURL(/\/account$/);
      const bLlm = (await fetchConsentsForEmail(emailB)).filter(
        (row) => row.kind === 'llm_transfer',
      );
      expect(bLlm, 'B: una fila llm_transfer').toHaveLength(1);
      expect(bLlm[0]).toMatchObject({ kind: 'llm_transfer', revokedAt: null });
      expect(bLlm[0]!.id).not.toBe(newActive.id);
      const aAfterB = (await fetchConsentsForEmail(emailA)).filter(
        (row) => row.kind === 'llm_transfer',
      );
      expect(aAfterB, 'A intacta tras concesión de B').toHaveLength(2);
      expect(aAfterB.find((row) => row.id === newActive.id)?.revokedAt).toBeNull();
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
    }
  });
});
