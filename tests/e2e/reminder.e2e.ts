import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import YAML from 'yaml';
import { expectNoAxeViolations } from './helpers/a11y';
import { cleanupE2eAccounts, createInvitedAccount } from './helpers/accounts';
import { boxOf, expectNoHorizontalOverflow, setViewport } from './helpers/layout';
import {
  currentBogotaTime,
  fetchLatestResetAudit,
  fetchNotifications,
  fetchPushSubscriptions,
  fetchReminderPrefs,
  localDayInBogota,
  reopenNotification,
  runReminderScanCli,
  userIdForEmail,
} from './helpers/notifications-db';
import { fillProfileAndContinue, signInFreshLearner, signInWithMagicLink } from './helpers/placement';
import { rewindPracticeSession } from './helpers/practice-db';
import { completeBlock1ToToday } from './helpers/session';
import { settleUi } from './helpers/signin';

/**
 * H-208 · Recordatorio diario N-L1: preferencias en `/account`, push opcional,
 * aviso in-app en Today y reset #190.
 *
 * - **Permiso de notificaciones solo al pulsar "Remind me"** (Gherkin "Push
 *   opcional"): se instrumentan `Notification.requestPermission`,
 *   `serviceWorker.register` y `PushManager.subscribe/unsubscribe` con
 *   `addInitScript` y contadores persistidos en `sessionStorage` (sobreviven a
 *   la navegación 303 de `?/push`). No se usa un push service real.
 * - **Estados**: off → on → off; blocked / ios / unsupported se simulan en el
 *   navegador (permiso `denied`, UA iPhone, sin `PushManager`). `unavailable`
 *   (sin VAPID) no se prueba en e2e porque el entorno de test lleva VAPID.
 * - **In-app**: se dispara el handler real N-L1 con reloj inyectado
 *   (`tsx src/worker.ts --once --now <ISO>`, sin pg-boss); Today muestra
 *   `#today-reminder` con la plantilla N-L1 leída de `content/notifications/`
 *   en runtime y `#reminder-read` marca leído; con la sesión terminada (Today
 *   `done`) no se muestra aunque la fila siga sin leer.
 * - **Reset #190**: borra preferencias, suscripciones y notificaciones, conserva
 *   la cuenta y audita los conteos; la sección de recordatorio desaparece.
 * - **Roles**: tutor/admin no tienen sección; anónimo → `/sign-in`.
 * - axe 390/1280/1920 y sin scroll 320–1920; copy sin `streak/missed/lost`.
 *
 * Sin ítems ni claves: la plantilla N-L1 se lee del repo; los textos no se
 * copian a los mensajes de fallo.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE_PATH = path.join(REPO_ROOT, 'content', 'notifications', 'n-l1-reminder.yaml');

interface ReminderTemplate {
  template: string;
  version: string;
  title: string;
  body: string;
  action: { label: string; href: string };
}

function loadReminderTemplate(): ReminderTemplate {
  const parsed = YAML.parse(fs.readFileSync(TEMPLATE_PATH, 'utf8')) as ReminderTemplate;
  if (!parsed.title || !parsed.body || !parsed.action?.href) {
    throw new Error('Plantilla N-L1 sin title/body/action');
  }
  return parsed;
}

/** Claves p256dh/auth de mentira (base64url, sin secreto real) para el push fake. */
const FAKE_P256DH = Buffer.alloc(65, 4).toString('base64url');
const FAKE_AUTH = Buffer.alloc(16, 7).toString('base64url');
const FAKE_ENDPOINT = 'https://push.test.example/e2e-endpoint';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

interface StubCalls {
  requestPermission: number;
  register: number;
  subscribe: number;
  unsubscribe: number;
}

type StubPermission = 'default' | 'granted' | 'denied';

interface StubPersist {
  calls: StubCalls;
  permission: StubPermission;
  subscribed: boolean;
  registered: boolean;
  lastRegister: string | null;
}

interface PushStubConfig {
  mode: 'normal' | 'blocked' | 'unsupported';
  permission?: StubPermission;
}

/**
 * Instrumenta el navegador para el flujo push: `Notification` fake con
 * `permission`/`requestPermission` que cuentan llamadas; `serviceWorker` fake
 * (`register`/`ready`/`getRegistration`); `PushManager` fake con
 * `getSubscription`/`subscribe` y una suscripción con `endpoint`/`toJSON`/
 * `unsubscribe`. Los contadores y el estado de suscripción viven en
 * `sessionStorage` para sobrevivir a las navegaciones completas (303 de
 * `?/push`, `?/reminder`). No se registra ningún service worker real.
 */
async function installPushStubs(page: Page, config: PushStubConfig): Promise<void> {
  await page.addInitScript(
    (cfg: PushStubConfig & { p256dh: string; auth: string; endpoint: string }) => {
      const KEY = '__notifTest';
      const defaults = (): StubPersist => ({
        calls: { requestPermission: 0, register: 0, subscribe: 0, unsubscribe: 0 },
        permission: cfg.permission ?? 'default',
        subscribed: false,
        registered: false,
        lastRegister: null,
      });
      const load = (): StubPersist => {
        try {
          const raw = sessionStorage.getItem(KEY);
          if (!raw) return defaults();
          const parsed = JSON.parse(raw) as Partial<StubPersist>;
          const base = defaults();
          return {
            calls: { ...base.calls, ...(parsed.calls ?? {}) },
            permission: parsed.permission ?? base.permission,
            subscribed: parsed.subscribed ?? base.subscribed,
            registered: parsed.registered ?? base.registered,
            lastRegister: parsed.lastRegister ?? base.lastRegister,
          };
        } catch {
          return defaults();
        }
      };
      const save = (state: StubPersist): void => {
        try {
          sessionStorage.setItem(KEY, JSON.stringify(state));
        } catch {
          /* sin storage: los contadores no persisten, no rompe la UI */
        }
      };
      save(load());

      const keys = { p256dh: cfg.p256dh, auth: cfg.auth };
      const fakeSubscription = {
        endpoint: cfg.endpoint,
        toJSON: () => ({ endpoint: cfg.endpoint, keys }),
        unsubscribe: async () => {
          const current = load();
          current.calls = { ...current.calls, unsubscribe: (current.calls?.unsubscribe ?? 0) + 1 };
          current.subscribed = false;
          save(current);
          return true;
        },
      };
      const fakeRegistration = {
        pushManager: {
          getSubscription: async () => {
            const current = load();
            return current.subscribed ? fakeSubscription : null;
          },
          subscribe: async () => {
            const current = load();
            current.calls = { ...current.calls, subscribe: (current.calls?.subscribe ?? 0) + 1 };
            current.subscribed = true;
            save(current);
            return fakeSubscription;
          },
        },
      };
      const fakeServiceWorker = {
        register: async (url: string) => {
          const current = load();
          current.calls = { ...current.calls, register: (current.calls?.register ?? 0) + 1 };
          current.registered = true;
          current.lastRegister = url;
          save(current);
          return fakeRegistration;
        },
        ready: Promise.resolve(fakeRegistration),
        getRegistration: async () => {
          const current = load();
          return current.registered ? fakeRegistration : undefined;
        },
      };

      function FakeNotification(): void {
        /* constructor sin uso */
      }
      Object.defineProperty(FakeNotification, 'permission', {
        get: () => {
          const current = load();
          return current.permission ?? cfg.permission ?? 'default';
        },
        configurable: true,
      });
      (FakeNotification as unknown as { requestPermission: () => Promise<string> }).requestPermission =
        () => {
          const current = load();
          current.calls = {
            ...current.calls,
            requestPermission: (current.calls?.requestPermission ?? 0) + 1,
          };
          current.permission = cfg.mode === 'blocked' ? 'denied' : 'granted';
          save(current);
          return Promise.resolve(String(current.permission));
        };
      try {
        Object.defineProperty(window, 'Notification', {
          value: FakeNotification,
          configurable: true,
          writable: true,
        });
      } catch {
        (window as unknown as { Notification: unknown }).Notification = FakeNotification;
      }
      if (cfg.mode === 'unsupported') {
        try {
          Object.defineProperty(window, 'PushManager', { value: undefined, configurable: true });
        } catch {
          (window as unknown as { PushManager: unknown }).PushManager = undefined;
        }
      } else {
        try {
          Object.defineProperty(window, 'PushManager', {
            value: function PushManager(): void {
              /* marcador */
            },
            configurable: true,
            writable: true,
          });
        } catch {
          (window as unknown as { PushManager: unknown }).PushManager = function PushManager(): void {};
        }
      }
      try {
        Object.defineProperty(navigator, 'serviceWorker', {
          value: fakeServiceWorker,
          configurable: true,
        });
      } catch {
        /* si no se puede, el estado será unsupported */
      }
    },
    { ...config, p256dh: FAKE_P256DH, auth: FAKE_AUTH, endpoint: FAKE_ENDPOINT },
  );
}

type StubState = StubPersist;

async function readStubState(page: Page): Promise<StubState> {
  return page.evaluate(() => {
    const empty: StubPersist = {
      calls: { requestPermission: 0, register: 0, subscribe: 0, unsubscribe: 0 },
      permission: 'default',
      subscribed: false,
      registered: false,
      lastRegister: null,
    };
    try {
      const raw = sessionStorage.getItem('__notifTest');
      if (!raw) return empty;
      const parsed = JSON.parse(raw) as Partial<StubPersist>;
      return {
        calls: { ...empty.calls, ...(parsed.calls ?? {}) },
        permission: parsed.permission ?? empty.permission,
        subscribed: parsed.subscribed ?? empty.subscribed,
        registered: parsed.registered ?? empty.registered,
        lastRegister: parsed.lastRegister ?? empty.lastRegister,
      };
    } catch {
      return empty;
    }
  });
}

function expectNoForbiddenCopy(text: string, label: string): void {
  expect(/\b(streak|missed|lost|pass|fail|aprobado|reprobado)\b/i.test(text), `${label}: copy prohibido`).toBe(
    false,
  );
}

/**
 * Reflow 320–1920 y axe 390/1280/1920. #233: Today es dashboard con sidebar y
 * rail a ≥64rem → `main` 1056 a 1280/1920 (el recordatorio in-app sigue en la
 * columna de lectura de 40rem dentro de `.today__main`); a 768 la columna es
 * ~640; Account mantiene `main` ≤1024.
 */
async function expectReminderLayout(page: Page, screen: string, readingWidth: boolean): Promise<void> {
  for (const width of [320, 390, 768, 1280, 1920]) {
    await setViewport(page, width);
    await expectNoHorizontalOverflow(page, width, screen);
    const main = await boxOf(page.locator('main#main-content'), `${screen} main`);
    if (readingWidth && width >= 1280) {
      // H-318: main 1056 a 1280 y tope de 1100 a 1920 (sidebar + rail).
      const expectedMain = width >= 1920 ? 1100 : 1056;
      expect(
        main.width,
        `${screen} @${width}: dashboard ${expectedMain} (sidebar + rail)`,
      ).toBeGreaterThanOrEqual(expectedMain - 14);
      expect(
        main.width,
        `${screen} @${width}: dashboard ${expectedMain} (sidebar + rail)`,
      ).toBeLessThanOrEqual(expectedMain + 14);
      await expect(page.locator('#learner-sidebar')).toBeVisible();
      await expect(page.locator('#today-rail')).toBeVisible();
    } else if (width >= 768 && readingWidth) {
      expect(main.width, `${screen} @${width}: columna de lectura`).toBeGreaterThanOrEqual(600);
      expect(main.width, `${screen} @${width}: columna de lectura`).toBeLessThanOrEqual(680);
      await expect(page.locator('#learner-sidebar')).toHaveCount(0);
    } else {
      expect(main.width, `${screen} @${width}: cabe en viewport`).toBeLessThanOrEqual(
        width >= 768 ? 1100 : width,
      );
    }
    if (width === 390 || width === 1280 || width === 1920) {
      await expectNoAxeViolations(page, `${screen} @${width}`);
    }
  }
  await setViewport(page, 1280);
}

/** Learner con perfil (sin plan): Start block 1 → perfil → vocab; luego `/account`. */
async function createProfileLearner(page: Page, email: string): Promise<void> {
  await signInFreshLearner(page, email);
  await page.getByRole('link', { name: 'Start block 1', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/placement\/profile$/);
  await fillProfileAndContinue(page, { minutes: 20 });
  await expect(page).toHaveURL(/\/app\/placement\/vocab$/);
}

async function waitPushReady(page: Page, state: string): Promise<void> {
  // El atributo `data-push-state` ya viene en el HTML SSR; en frío (o tras un
  // reload) hay que esperar a que la página hidrate antes de pulsar "Turn off
  // reminders": si el click llega antes, el botón no tiene handler y la URL no
  // cambia (suite larga/dev server lento; visto en H-301).
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await settleUi(page);
  await expect(page.locator('#account-reminder')).toHaveAttribute('data-push-state', state);
  await page.waitForTimeout(150);
}

test.describe('H-208 · Recordatorio diario', () => {
  test.afterAll(async () => {
    await cleanupE2eAccounts();
  });

  test('preferencias en /account: guardado, validación, permiso solo al pulsar "Remind me", push on/off, axe 320–1920 y reset intacto', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const email = await createInvitedAccount('learner', 'reminder-prefs');
    await installPushStubs(page, { mode: 'normal', permission: 'default' });
    await createProfileLearner(page, email);
    await page.goto('/account');
    await settleUi(page);

    const section = page.locator('#account-reminder');
    await expect(section).toBeVisible();
    await waitPushReady(page, 'off');
    await expect(page.getByRole('heading', { level: 2, name: 'Reminder', exact: true })).toBeVisible();
    await expect(page.locator('#reminder-time')).toHaveValue('19:00');
    await expect(page.locator('#quiet-from')).toHaveValue('21:30');
    await expect(page.locator('#quiet-to')).toHaveValue('08:00');
    await expect(page.locator('#reminder-push-status')).toHaveText('Reminders are off.');
    await expect(page.getByRole('button', { name: 'Remind me', exact: true })).toBeVisible();
    await expect(page.locator('#reminder-saved')).toHaveCount(0);

    // Orden DOM: sign out → reminder → reset (los ids de metas/sign out/reset siguen).
    const boxes = await page.evaluate(() => {
      const signOut = document.querySelector('.account__signout');
      const reminder = document.querySelector('#account-reminder');
      const reset = document.querySelector('#reset-trigger');
      const y = (el: Element | null): number => (el ? el.getBoundingClientRect().top + window.scrollY : -1);
      return { signOut: y(signOut), reminder: y(reminder), reset: y(reset), hasReset: Boolean(reset) };
    });
    expect(boxes.signOut, 'sign out presente').toBeGreaterThanOrEqual(0);
    expect(boxes.reminder, 'recordatorio después de sign out').toBeGreaterThan(boxes.signOut);
    expect(boxes.reset, 'reset después del recordatorio').toBeGreaterThan(boxes.reminder);
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
    await expect(page.locator('#reset-trigger')).toBeVisible();

    // Nada de permiso/suscripción al cargar ni al guardar hora/silencio. El SW
    // sí se registra 1 vez al cargar: registro global de H-205 (root layout),
    // que "Remind me" reutiliza sin volver a llamar a register.
    let stub = await readStubState(page);
    expect(stub.calls.requestPermission, 'permiso no pedido al cargar').toBe(0);
    expect(stub.calls.register, 'SW registrado 1 vez al cargar (global H-205)').toBe(1);
    expect(stub.lastRegister, 'registro global de /sw.js').toBe('/sw.js');
    expect(stub.calls.subscribe, 'sin suscripción al cargar').toBe(0);

    // Guardar hora y silencio.
    await page.locator('#reminder-time').fill('20:15');
    await page.locator('#quiet-from').fill('22:00');
    await page.locator('#quiet-to').fill('07:30');
    await page.locator('#reminder-save').click();
    await expect(page).toHaveURL(/\/account\?reminder=1$/);
    await settleUi(page);
    const saved = page.locator('#reminder-saved');
    await expect(saved).toBeVisible();
    await expect(saved).toContainText('Reminder settings saved.');
    expect(await fetchReminderPrefs(email)).toEqual({
      pushEnabled: false,
      reminderLocalTime: '20:15',
      quietFrom: '22:00',
      quietTo: '07:30',
      weeklyReviewEmail: true,
    });
    stub = await readStubState(page);
    expect(stub.calls.requestPermission, 'permiso no pedido al guardar la hora').toBe(0);
    expect(stub.calls.register, 'el registro del SW no se repite al guardar (global, 1)').toBe(1);
    expect(stub.calls.subscribe, 'sin suscripción al guardar la hora').toBe(0);

    // Volver sin query: persiste; el Alert de guardado es solo con ?reminder=1.
    await page.goto('/account');
    await settleUi(page);
    await waitPushReady(page, 'off');
    await expect(page.locator('#reminder-time')).toHaveValue('20:15');
    await expect(page.locator('#quiet-from')).toHaveValue('22:00');
    await expect(page.locator('#quiet-to')).toHaveValue('07:30');
    await expect(page.locator('#reminder-saved')).toHaveCount(0);

    // Validación servidor: horas de silencio iguales → error y valores conservados.
    await page.locator('#quiet-from').fill('21:30');
    await page.locator('#quiet-to').fill('21:30');
    await page.locator('#reminder-save').click();
    const error = page.locator('#reminder-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText('Quiet hours need different start and end times.');
    await expect(page.locator('#quiet-from')).toHaveValue('21:30');
    await expect(page.locator('#quiet-to')).toHaveValue('21:30');
    await expect(page.locator('#reminder-time')).toHaveValue('20:15');
    stub = await readStubState(page);
    expect(stub.calls.requestPermission, 'el error de guardado no pide permiso').toBe(0);
    await page.goto('/account');
    await settleUi(page);
    await waitPushReady(page, 'off');

    // "Remind me": permiso + registro del SW + suscripción + POST ?/push.
    await page.getByRole('button', { name: 'Remind me', exact: true }).click();
    await expect(page).toHaveURL(/\/account\?push=on$/);
    await settleUi(page);
    await waitPushReady(page, 'on');
    await expect(page.locator('#reminder-push-status')).toHaveText('Reminders are on.');
    await expect(page.getByRole('button', { name: 'Turn off reminders', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remind me', exact: true })).toHaveCount(0);
    stub = await readStubState(page);
    expect(stub.calls.requestPermission, 'permiso pedido 1 vez al pulsar Remind me').toBe(1);
    expect(stub.calls.register, 'SW registrado 1 vez al pulsar Remind me').toBe(1);
    expect(stub.lastRegister).toBe('/sw.js');
    expect(stub.calls.subscribe, 'suscripción creada 1 vez').toBe(1);
    expect(stub.calls.unsubscribe).toBe(0);
    const prefsOn = await fetchReminderPrefs(email);
    expect(prefsOn, 'preferencias push_enabled=true').toMatchObject({ pushEnabled: true });
    const subsOn = await fetchPushSubscriptions(email);
    expect(subsOn, 'suscripción guardada en BD').toHaveLength(1);
    expect(subsOn[0]).toMatchObject({ endpoint: FAKE_ENDPOINT });
    expect(subsOn[0]?.keys, 'keys p256dh/auth guardadas').toMatchObject({
      p256dh: FAKE_P256DH,
      auth: FAKE_AUTH,
    });

    // Recargar con push on: no vuelve a pedir permiso ni a suscribir.
    await page.reload();
    await settleUi(page);
    await waitPushReady(page, 'on');
    stub = await readStubState(page);
    expect(stub.calls.requestPermission, 'recargar no pide permiso').toBe(1);
    expect(stub.calls.register, 'recargar no registra el SW').toBe(1);
    expect(stub.calls.subscribe, 'recargar no suscribe').toBe(1);

    // Turn off reminders: unsubscribe + ?/push enabled=0 → estado off y BD limpia.
    await page.getByRole('button', { name: 'Turn off reminders', exact: true }).click();
    await expect(page).toHaveURL(/\/account\?push=off$/);
    await settleUi(page);
    await waitPushReady(page, 'off');
    await expect(page.locator('#reminder-push-status')).toHaveText('Reminders are off.');
    await expect(page.getByRole('button', { name: 'Remind me', exact: true })).toBeVisible();
    stub = await readStubState(page);
    expect(stub.calls.unsubscribe, 'unsubscribe 1 vez al apagar').toBe(1);
    expect((await fetchReminderPrefs(email))?.pushEnabled, 'push_enabled=false').toBe(false);
    expect(await fetchPushSubscriptions(email), 'suscripción borrada').toEqual([]);

    // Responsive/axe de /account con recordatorio.
    await expectReminderLayout(page, '/account con recordatorio', false);
    expectNoForbiddenCopy(
      await page.locator('#account-reminder').innerText(),
      'sección de recordatorio',
    );
  });

  test('estados de push (blocked, iOS, unsupported) sin pedir permiso; tutor/admin sin sección; anónimo → sign-in', async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    // `page` aún no ha navegado (about:blank): la base sale de la config del proyecto.
    const origin = (
      test.info().project.use.baseURL ??
      process.env.E2E_BASE_URL ??
      'http://localhost:5173'
    ).replace(/\/+$/, '');

    // blocked: permiso denegado → sin "Remind me", ayuda, no se pide permiso; el formulario guarda.
    {
      const email = await createInvitedAccount('learner', 'reminder-blocked');
      const context = await browser.newContext({ baseURL: origin });
      const p = await context.newPage();
      await installPushStubs(p, { mode: 'blocked', permission: 'denied' });
      await createProfileLearner(p, email);
      await p.goto('/account');
      await settleUi(p);
      await waitPushReady(p, 'blocked');
      await expect(p.locator('#reminder-enable')).toHaveCount(0);
      await expect(p.locator('#reminder-blocked')).toBeVisible();
      expect(await readStubState(p)).toMatchObject({
        calls: { requestPermission: 0, register: 1, subscribe: 0, unsubscribe: 0 },
      });
      await p.locator('#reminder-time').fill('07:15');
      await p.locator('#reminder-save').click();
      await expect(p).toHaveURL(/\/account\?reminder=1$/);
      await settleUi(p);
      await expect(p.locator('#reminder-saved')).toContainText('Reminder settings saved.');
      expect((await fetchReminderPrefs(email))?.reminderLocalTime, 'guarda con push bloqueado').toBe(
        '07:15',
      );
      expect((await readStubState(p)).calls.requestPermission, 'guardar no pide permiso').toBe(0);
      await context.close();
    }

    // iOS sin instalar: explicación de instalar en Home Screen; sin "Remind me" ni permiso.
    {
      const email = await createInvitedAccount('learner', 'reminder-ios');
      const context = await browser.newContext({ baseURL: origin, userAgent: IPHONE_UA });
      const p = await context.newPage();
      await installPushStubs(p, { mode: 'normal', permission: 'default' });
      await createProfileLearner(p, email);
      await p.goto('/account');
      await settleUi(p);
      await waitPushReady(p, 'ios');
      await expect(p.locator('#reminder-enable')).toHaveCount(0);
      const iosHelp = p.locator('#reminder-ios-help');
      await expect(iosHelp).toBeVisible();
      await expect(iosHelp).toContainText('Home Screen');
      expect(await readStubState(p)).toMatchObject({
        calls: { requestPermission: 0, register: 1, subscribe: 0, unsubscribe: 0 },
      });
      await context.close();
    }

    // unsupported: sin PushManager → mensaje, sin "Remind me" ni permiso.
    {
      const email = await createInvitedAccount('learner', 'reminder-unsupported');
      const context = await browser.newContext({ baseURL: origin });
      const p = await context.newPage();
      await installPushStubs(p, { mode: 'unsupported', permission: 'default' });
      await createProfileLearner(p, email);
      await p.goto('/account');
      await settleUi(p);
      await waitPushReady(p, 'unsupported');
      await expect(p.locator('#reminder-enable')).toHaveCount(0);
      const help = p.locator('#reminder-unsupported');
      await expect(help).toBeVisible();
      await expect(help).toContainText('in-app reminder');
      expect(await readStubState(p)).toMatchObject({
        calls: { requestPermission: 0, register: 1, subscribe: 0, unsubscribe: 0 },
      });
      await context.close();
    }

    // Tutor y admin: sin sección de recordatorio; conservan su cuenta.
    for (const role of ['tutor', 'admin'] as const) {
      const email = await createInvitedAccount(role, `reminder-${role}`);
      const context = await browser.newContext({ baseURL: origin });
      const p = await context.newPage();
      await signInWithMagicLink(p, email);
      await expect(p).toHaveURL(role === 'tutor' ? /\/account$/ : /\/admin$/);
      await p.goto('/account');
      await settleUi(p);
      await expect(p.locator('#account-reminder'), `${role}: sin recordatorio`).toHaveCount(0);
      await expect(p.locator('#reset-trigger'), `${role}: sin reset`).toHaveCount(0);
      await expect(p.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
      await context.close();
    }

    // Anónimo → /sign-in (sin sección).
    const anonContext = await browser.newContext({ baseURL: origin });
    const anonPage = await anonContext.newPage();
    await anonPage.goto('/account');
    await expect(anonPage).toHaveURL(/\/sign-in/);
    await expect(
      anonPage.getByRole('heading', { level: 1, name: 'Sign in', exact: true }),
    ).toBeVisible();
    await anonContext.close();
  });

  test('Today in-app: N-L1 real con reloj inyectado, plantilla sin culpa, marcar leído; Today done lo suprime; reset borra preferencias/suscripciones/notificaciones y audita', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const template = loadReminderTemplate();
    const email = await createInvitedAccount('learner', 'reminder-today');
    await installPushStubs(page, { mode: 'normal', permission: 'default' });
    await completeBlock1ToToday(page, email);
    await expect(page.locator('#today-reminder')).toHaveCount(0);
    const guidedCount = await page.locator('article.guided-task').count();
    expect(guidedCount, 'tareas guiadas H-108 en Today').toBeGreaterThan(0);

    // Fijar recordatorio a la hora local actual y silencio fuera de esa hora;
    // ejecutar el scan N-L1 real con ese reloj (sin pg-boss). Reintenta si se
    // cruza la medianoche entre el scan y la carga de Today.
    let createdNoticeId: string | null = null;
    let scanSummary: ReturnType<typeof runReminderScanCli> | null = null;
    for (let attempt = 0; attempt < 2 && !createdNoticeId; attempt += 1) {
      const now = new Date();
      const hhmm = currentBogotaTime(now);
      const hour = Number(hhmm.slice(0, 2));
      const pad = (value: number): string => String(value % 24).padStart(2, '0');
      const quietFrom = `${pad(hour + 6)}:00`;
      const quietUntil = `${pad(hour + 7)}:00`;
      await page.goto('/account');
      await settleUi(page);
      await waitPushReady(page, 'off');
      await page.locator('#reminder-time').fill(hhmm);
      await page.locator('#quiet-from').fill(quietFrom);
      await page.locator('#quiet-to').fill(quietUntil);
      await page.locator('#reminder-save').click();
      await expect(page).toHaveURL(/\/account\?reminder=1$/);
      await settleUi(page);
      const dayBefore = localDayInBogota(new Date());
      scanSummary = runReminderScanCli(now.toISOString());
      await page.goto('/app/today');
      await settleUi(page);
      if ((await page.locator('#today-reminder').count()) > 0) {
        createdNoticeId = await page.locator('#today-reminder').getAttribute('data-notice-id');
        break;
      }
      if (localDayInBogota(new Date()) !== dayBefore) continue; // cruzó medianoche: reintentar
      throw new Error(`El scan no creó/mostró el recordatorio: ${JSON.stringify(scanSummary)}`);
    }
    if (!createdNoticeId) throw new Error('No se pudo crear el recordatorio de hoy');
    // El scan es global sobre la BD de la app; pueden existir otros learners
    // (cuentas locales) con su recordatorio a las 19:00. Lo que importa es que
    // el handler real creó al menos el de este learner (y su fila es la suya).
    expect(scanSummary, 'resumen del scan N-L1').not.toBeNull();
    expect(scanSummary?.created, 'el scan creó el recordatorio').toBeGreaterThanOrEqual(1);

    // BD: fila N-L1 in-app de hoy, sin leer, con la plantilla y dedupe local.
    const userId = await userIdForEmail(email);
    const notices = await fetchNotifications(email);
    const notice = notices.find((row) => row.id === createdNoticeId);
    expect(notice, 'fila N-L1 del usuario').toBeDefined();
    expect(notice).toMatchObject({
      template: 'N-L1',
      templateVersion: template.version,
      channels: ['app'],
      status: 'sent',
      readAt: null,
      dedupeKey: `N-L1:${userId}:${localDayInBogota(new Date())}`,
    });
    expect(notice?.payload?.title, 'payload con título de plantilla').toBe(template.title);
    expect(notice?.payload?.body, 'payload con cuerpo de plantilla').toBe(template.body);

    // Today: aviso visible entre la sesión y las tareas guiadas; textos de la plantilla.
    const reminder = page.locator('section#today-reminder');
    await expect(reminder).toBeVisible();
    await expect(reminder).toHaveAttribute('data-notice-id', createdNoticeId);
    const reminderText = (await reminder.innerText()).replace(/\s+/g, ' ');
    expect(reminderText, 'título de la plantilla N-L1 visible').toContain(template.title);
    expect(reminderText, 'cuerpo de la plantilla N-L1 visible').toContain(template.body);
    expectNoForbiddenCopy(reminderText, 'aviso in-app N-L1');
    const order = await page.evaluate(() => {
      const session = document.querySelector('section.today__session');
      const noticeEl = document.querySelector('section#today-reminder');
      const tasks = document.querySelector('div.today__tasks');
      if (!session || !noticeEl || !tasks) return null;
      const follows = (a: Element, b: Element): boolean =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { sessionBeforeNotice: follows(session, noticeEl), noticeBeforeTasks: follows(noticeEl, tasks) };
    });
    expect(order, 'orden: sesión → aviso → tareas guiadas').toEqual({
      sessionBeforeNotice: true,
      noticeBeforeTasks: true,
    });
    await expect(page.locator('article.guided-task')).toHaveCount(guidedCount);
    await expect(
      page.getByRole('link', { name: 'View your repertoire', exact: true }),
    ).toHaveAttribute('href', '/app/progress');
    await expect(
      page.getByRole('link', { name: 'View your starting point', exact: true }),
    ).toHaveAttribute('href', '/app/placement/result');

    // Responsive/axe de Today con aviso.
    await expectReminderLayout(page, '/app/today con recordatorio', true);

    // Marcar como leído: desaparece, read_at en BD, sin alerta de éxito; recarga sigue sin aviso.
    await page.getByRole('button', { name: 'Mark as read', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await settleUi(page);
    await expect(page.locator('#today-reminder')).toHaveCount(0);
    const afterRead = await fetchNotifications(email);
    expect(afterRead.find((row) => row.id === createdNoticeId)?.readAt, 'read_at guardado').not.toBeNull();
    await page.reload();
    await settleUi(page);
    await expect(page.locator('#today-reminder')).toHaveCount(0);
    await expect(page.locator('article.guided-task')).toHaveCount(guidedCount);

    // Reabrir la notificación (unread) y terminar la sesión del día: Today done
    // suprime el aviso aunque la fila siga sin leer.
    await reopenNotification(email, createdNoticeId);
    const startSession = page.getByRole('link', { name: "Start today's session", exact: true });
    await expect(startSession).toHaveAttribute('href', '/app/practice/session');
    await startSession.click();
    await expect(page).toHaveURL(/\/app\/practice\/session$/);
    await settleUi(page);
    await rewindPracticeSession(email, 21 * 60);
    await page.reload();
    await settleUi(page);
    await expect(page.locator('#practice-finish')).toHaveText("Finish today's session");
    await page.locator('#practice-finish').click();
    await expect(page.locator('#session-close-title')).toHaveText('Well done');
    await settleUi(page);
    // Sin repasos respondidos no hay movedUp/one chunk: Finish directo.
    await page.locator('div.session-close').getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/today$/);
    await settleUi(page);
    await expect(page.locator('section.today__session')).toHaveAttribute('data-session-state', 'done');
    await expect(page.locator('#today-reminder'), 'Today done no muestra el aviso').toHaveCount(0);
    const stillUnread = await fetchNotifications(email);
    expect(
      stillUnread.find((row) => row.id === createdNoticeId)?.readAt,
      'la supresión en done no marca leído por sí sola',
    ).toBeNull();

    // Reset #190 con preferencias, suscripción y notificación presentes.
    await page.goto('/account');
    await settleUi(page);
    await waitPushReady(page, 'off');
    await page.getByRole('button', { name: 'Remind me', exact: true }).click();
    await expect(page).toHaveURL(/\/account\?push=on$/);
    await settleUi(page);
    await waitPushReady(page, 'on');
    const subsBefore = await fetchPushSubscriptions(email);
    expect(subsBefore, 'suscripción antes del reset').toHaveLength(1);
    expect((await fetchReminderPrefs(email))?.pushEnabled, 'push activado antes del reset').toBe(true);
    const noticesBefore = await fetchNotifications(email);
    expect(noticesBefore.length, 'notificaciones antes del reset').toBeGreaterThanOrEqual(1);
    const resetCountsBefore = {
      notifications: noticesBefore.length,
      notification_preferences: 1,
      push_subscriptions: subsBefore.length,
    };

    await page.locator('#reset-trigger').click();
    await expect(page.locator('#reset-confirm')).toBeVisible();
    await page.locator('#reset-submit').click();
    await expect(page).toHaveURL(/\/account\?reset=1$/);
    await settleUi(page);
    await expect(
      page.getByText('Your test progress has been reset. Your account is unchanged.', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('#account-reminder'), 'sin perfil no hay recordatorio').toHaveCount(0);
    await expect(page.locator('#reset-trigger'), 'reset sigue disponible').toBeVisible();
    await expect(page.locator('#reminder-saved')).toHaveCount(0);

    // BD tras el reset: preferencias, suscripciones y notificaciones borradas;
    // cuenta y sesión intactas; auditoría con los conteos (solo >0) sin PII.
    expect(await fetchReminderPrefs(email), 'preferencias borradas').toBeNull();
    expect(await fetchPushSubscriptions(email), 'suscripciones borradas').toEqual([]);
    expect(await fetchNotifications(email), 'notificaciones borradas').toEqual([]);
    const audit = await fetchLatestResetAudit(email);
    expect(audit, 'auditoría learner.progress_reset').not.toBeNull();
    expect(audit).toMatchObject({ action: 'learner.progress_reset', actorId: userId, subjectId: userId });
    const details = (audit?.details ?? {}) as { source?: string; counts?: Record<string, number>; total?: number };
    expect(details.source, 'reset desde /account').toBe('account');
    const counts = details.counts ?? {};
    for (const [key, value] of Object.entries(resetCountsBefore)) {
      expect(counts[key], `counts.${key}`).toBe(value);
    }
    for (const baseKey of [
      'placement_sessions',
      'estimates',
      'score_observations',
      'learner_items',
      'profiles',
      'plan_snapshots',
      'plan_adjustments',
      'slot_completions',
    ]) {
      expect(typeof counts[baseKey], `clave base ${baseKey}`).toBe('number');
    }
    const countedTotal = Object.values(counts).reduce((sum, value) => sum + Number(value), 0);
    expect(details.total, 'total = suma de counts').toBe(countedTotal);
    // 8 claves base + practice_sessions (hubo sesión) + 3 de notifications
    // (attempts/review_logs no se listan porque fueron 0).
    expect(counts.attempts, 'sin intentos → sin clave attempts').toBeUndefined();
    expect(counts.review_logs, 'sin ReviewLogs → sin clave review_logs').toBeUndefined();
    expect(counts.practice_sessions, 'sesión de práctica cerrada').toBe(1);
    expect(Object.keys(counts).length, '8 base + practice_sessions + 3 notifications').toBe(12);
    const auditJson = JSON.stringify(audit);
    expect(auditJson, 'auditoría sin email').not.toContain(email);
    expect(auditJson, 'auditoría sin PII').not.toMatch(/@example\.test/i);

    // Cuenta/sesión siguen: /account recarga y muestra el correo; /app vuelve al inicio.
    await page.reload();
    await settleUi(page);
    await expect(page.locator('body')).toContainText(email);
    await expect(page.locator('#account-reminder')).toHaveCount(0);
    await expectNoAxeViolations(page, '/account tras reset @1280');
    await page.goto('/app');
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find your starting point', exact: true }),
    ).toBeVisible();
  });
});
