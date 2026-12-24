import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createNotificationsForPool,
} from '../../../src/lib/server/reminder-job';
import type {
  PushSendInput,
  PushSendResult,
  PushSender,
} from '../../../src/lib/server/ports/notifications';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import { acquireR1Lock, closeR1Pool, pool, releaseR1Lock } from './helpers';

/**
 * H-208 · Recordatorio N-L1 (notificaciones.md §2, §3.1, §5, §6, §7): pruebas
 * externas con el servicio REAL sobre `c1_test` (`createNotificationsForPool`),
 * reloj inyectado y transporte push falso. No se esperan 15 minutos ni se
 * arranca pg-boss/worker.
 *
 * Cubre: hora local/ventana de 15 min (19:00–19:14:59), zona del perfil y
 * America/Bogota por defecto, sesión del día terminada (`closed_at` o
 * `review_finished_at`), silencio 21:30–08:00 que descarta (inclusivo al
 * inicio, exclusivo al final; hueco personalizado que cruza medianoche), dedupe
 * `N-L1:<userId>:<fecha local>`, in-app con payload de la plantilla real y
 * sin palabras de culpa, push ok / 410 (borra suscripción, 1 intento) /
 * reintentable (4 intentos = 1 + 3) / permanente 400 (1 intento), dos
 * suscripciones, sin VAPID o sin suscripción (in-app sí), preferencias,
 * roles (tutor/admin no), marcar leído solo el dueño y `deleteAllForUser`.
 *
 * Sin ítems ni claves: la plantilla N-L1 se lee del repo en runtime.
 */

const TEST_VAPID = {
  publicKey: 'test-vapid-public-key',
  privateKey: 'test-vapid-private-key',
  subject: 'mailto:test@example.test',
};
const FAKE_KEYS = {
  p256dh: Buffer.alloc(65, 4).toString('base64url'),
  auth: Buffer.alloc(16, 7).toString('base64url'),
};

const createdUserIds: string[] = [];

function bogota(localDate: string, time: string): Date {
  // Acepta 'HH:MM' o 'HH:MM:SS' (hora local de Bogotá, UTC-5 sin DST).
  const clock = /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : time;
  const date = new Date(`${localDate}T${clock}-05:00`);
  if (Number.isNaN(date.getTime())) throw new Error(`Hora local inválida: ${localDate} ${time}`);
  return date;
}

interface UserOptions {
  role?: 'learner' | 'tutor' | 'admin';
  /** null = sin perfil (timezone por defecto America/Bogota). */
  timezone?: string | null;
  reminder?: {
    time?: string;
    quietFrom?: string;
    quietTo?: string;
    pushEnabled?: boolean;
    weeklyReviewEmail?: boolean;
  };
  session?: { localDay: string; closed?: boolean; reviewFinished?: boolean };
  subscriptions?: string[];
}

async function createUser(options: UserOptions = {}): Promise<{
  userId: string;
  actor: Actor;
  email: string;
}> {
  const userId = randomUUID();
  const email = `qa208-${userId.slice(0, 8)}@example.test`;
  const role = options.role ?? 'learner';
  await pool.query(
    `insert into identity.users (id, email, email_verified, display_name, created_at)
     values ($1, $2, now(), 'QA 208', now())`,
    [userId, email],
  );
  await pool.query('insert into identity.user_roles (user_id, role) values ($1, $2)', [userId, role]);
  createdUserIds.push(userId);
  if (role === 'learner' && options.timezone !== null) {
    await pool.query('insert into learner.profiles (learner_id, timezone) values ($1, $2)', [
      userId,
      options.timezone ?? 'America/Bogota',
    ]);
  }
  if (options.reminder) {
    await pool.query(
      `insert into notifications.preferences
         (user_id, push_enabled, reminder_local_time, quiet_from, quiet_to, weekly_review_email)
       values ($1, $2, $3::time, $4::time, $5::time, $6)`,
      [
        userId,
        options.reminder.pushEnabled ?? false,
        options.reminder.time ?? '19:00',
        options.reminder.quietFrom ?? '21:30',
        options.reminder.quietTo ?? '08:00',
        options.reminder.weeklyReviewEmail ?? true,
      ],
    );
  }
  if (options.session) {
    await pool.query(
      `insert into planning.practice_sessions
         (id, learner_id, local_day, started_at, review_finished_at, closed_at)
       values ($1, $2, $3::date, $4, $5, $6)`,
      [
        randomUUID(),
        userId,
        options.session.localDay,
        bogota(options.session.localDay, '08:00'),
        options.session.reviewFinished ? bogota(options.session.localDay, '08:30') : null,
        options.session.closed ? bogota(options.session.localDay, '08:45') : null,
      ],
    );
  }
  for (const endpoint of options.subscriptions ?? []) {
    await pool.query(
      `insert into notifications.push_subscriptions (id, user_id, endpoint, keys, created_at)
       values ($1, $2, $3, $4::jsonb, now())`,
      [randomUUID(), userId, endpoint, JSON.stringify(FAKE_KEYS)],
    );
  }
  return {
    userId,
    email,
    actor: { userId, role, capabilities: [], email, displayName: 'QA 208' },
  };
}

type PushHandler = (input: PushSendInput) => PushSendResult | Promise<PushSendResult>;

function makePushSender(handler: PushHandler): { sender: PushSender; calls: PushSendInput[] } {
  const calls: PushSendInput[] = [];
  const sender: PushSender = {
    async send(input) {
      calls.push(input);
      return handler(input);
    },
  };
  return { sender, calls };
}

interface NotificationRow {
  id: string;
  template: string;
  template_version: string;
  dedupe_key: string;
  channels: string[];
  status: string;
  read_at: Date | null;
  payload: { title?: string; body?: string; action?: { label?: string; href?: string } };
  created_at: Date;
  sent_at: Date | null;
}

async function rowsFor(userId: string): Promise<NotificationRow[]> {
  const { rows } = await pool.query<NotificationRow>(
    `select id, template, template_version, dedupe_key, channels, status, read_at, payload, created_at, sent_at
       from notifications.notifications
      where recipient_id = $1
      order by created_at, id`,
    [userId],
  );
  return rows;
}

async function subsFor(userId: string): Promise<Array<{ endpoint: string; last_ok_at: Date | null }>> {
  const { rows } = await pool.query<{ endpoint: string; last_ok_at: Date | null }>(
    'select endpoint, last_ok_at from notifications.push_subscriptions where user_id = $1 order by endpoint',
    [userId],
  );
  return rows;
}

async function prefsFor(userId: string): Promise<Array<Record<string, unknown>>> {
  const { rows } = await pool.query<Record<string, unknown>>(
    `select push_enabled,
            to_char(reminder_local_time, 'HH24:MI') as reminder_local_time,
            to_char(quiet_from, 'HH24:MI') as quiet_from,
            to_char(quiet_to, 'HH24:MI') as quiet_to,
            weekly_review_email
       from notifications.preferences where user_id = $1`,
    [userId],
  );
  return rows;
}

/** Plantilla N-L1 del repo (sin copiar textos a los asserts). */
interface TemplateFile {
  title: string;
  body: string;
  action: { label: string; href: string };
  version: string;
}

let template: TemplateFile;

beforeAll(async () => {
  await acquireR1Lock();
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const YAML = (await import('yaml')).default;
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  template = YAML.parse(
    fs.readFileSync(path.join(repoRoot, 'content', 'notifications', 'n-l1-reminder.yaml'), 'utf8'),
  ) as TemplateFile;
  if (!template.title || !template.body || !template.action?.href) {
    throw new Error('Plantilla N-L1 incompleta');
  }
});

afterAll(async () => {
  try {
    if (createdUserIds.length > 0) {
      const ids = createdUserIds;
      await pool.query('delete from notifications.notifications where recipient_id = any($1::uuid[])', [ids]);
      await pool.query('delete from notifications.push_subscriptions where user_id = any($1::uuid[])', [ids]);
      await pool.query('delete from notifications.preferences where user_id = any($1::uuid[])', [ids]);
      await pool.query('delete from planning.practice_sessions where learner_id = any($1::uuid[])', [ids]);
      await pool.query('delete from learner.profiles where learner_id = any($1::uuid[])', [ids]);
      await pool.query('delete from identity.user_roles where user_id = any($1::uuid[])', [ids]);
      await pool.query('delete from identity.users where id = any($1::uuid[])', [ids]);
    }
  } finally {
    await releaseR1Lock();
    await closeR1Pool();
  }
});

describe('H-208 · N-L1: ventana local, sesión terminada, silencio y dedupe', () => {
  it('hora local/ventana de 15 min: 18:59:59 no, 19:00:00 sí, 19:14:59 sí, 19:15:00 no; zona del perfil y Bogotá por defecto', async () => {
    const { sender } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const day = '2026-12-24';

    // Antes de la ventana (18:59:59 local Bogotá).
    const before = await createUser({ timezone: 'America/Bogota' });
    // Zona distinta: 19:05 en Madrid = 18:05Z (13:05 en Bogotá).
    const madrid = await createUser({ timezone: 'Europe/Madrid' });
    // Sin perfil: zona por defecto America/Bogota.
    const noProfile = await createUser({ timezone: null });

    await service.runReminderScan({ now: bogota(day, '18:59:59') });
    expect(await rowsFor(before.userId), '18:59:59 aún no toca').toEqual([]);

    // 19:00:00 local: suena para before y vendrá también noProfile (sin perfil → Bogotá).
    const atStart = await createUser({ timezone: 'America/Bogota' });
    await service.runReminderScan({ now: bogota(day, '19:00:00') });
    expect(await rowsFor(before.userId), '19:00:00 entra en la ventana').toHaveLength(1);
    expect(await rowsFor(atStart.userId)).toHaveLength(1);
    expect(await rowsFor(noProfile.userId), 'sin perfil → America/Bogota por defecto').toHaveLength(1);
    expect(await rowsFor(madrid.userId), 'Madrid aún no son las 19:00').toEqual([]);
    const settings = await service.getReminderSettings(noProfile.actor);
    expect(settings.timezone, 'zona por defecto sin perfil').toBe('America/Bogota');

    // 19:05 en Madrid = 18:05Z: suena para Madrid, no para Bogotá (13:05).
    const bogotaAt1305 = await createUser({ timezone: 'America/Bogota' });
    await service.runReminderScan({ now: new Date('2026-12-24T18:05:00.000Z') });
    expect(await rowsFor(madrid.userId), '19:05 Madrid = 18:05Z').toHaveLength(1);
    expect(await rowsFor(bogotaAt1305.userId), '13:05 Bogotá no está en ventana').toEqual([]);

    // Último tick de la ventana (19:14:59) y justo después (19:15:00).
    const atEnd = await createUser({ timezone: 'America/Bogota' });
    const afterEnd = await createUser({ timezone: 'America/Bogota' });
    await service.runReminderScan({ now: bogota(day, '19:14:59') });
    expect(await rowsFor(atEnd.userId), '19:14:59 sigue dentro').toHaveLength(1);
    expect(await rowsFor(afterEnd.userId), '19:14:59 crea la de afterEnd (aún no han dado las 19:15)').toHaveLength(
      1,
    );
    // afterEnd ya tiene fila del tick anterior; para el límite superior usamos
    // un usuario nuevo que no existía en el tick de 19:14:59.
    const afterEnd2 = await createUser({ timezone: 'America/Bogota' });
    await service.runReminderScan({ now: bogota(day, '19:15:00') });
    expect(await rowsFor(afterEnd2.userId), '19:15:00 ya está fuera de la ventana').toEqual([]);
    expect(await rowsFor(afterEnd.userId), 'la fila de las 19:14:59 no se duplica a las 19:15').toHaveLength(1);
  });

  it('no avisa si la sesión del día está terminada (closed_at o review_finished_at); sí si sigue en curso', async () => {
    const { sender, calls } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const day = '2026-12-24';
    const closed = await createUser({ session: { localDay: day, closed: true } });
    const reviewFinished = await createUser({ session: { localDay: day, reviewFinished: true } });
    const inProgress = await createUser({ session: { localDay: day } });

    const summary = await service.runReminderScan({ now: bogota(day, '19:05:00') });
    expect(await rowsFor(closed.userId), 'closed_at → sin recordatorio').toEqual([]);
    expect(await rowsFor(reviewFinished.userId), 'review_finished_at → sin recordatorio').toEqual([]);
    expect(await rowsFor(inProgress.userId), 'sesión en curso → sí').toHaveLength(1);
    expect(summary.skippedFinished, 'summary.skippedFinished').toBeGreaterThanOrEqual(2);
    expect(calls, 'sin push: los usuarios no tienen suscripción').toEqual([]);
  });

  it('silencio 21:30–08:00: descarta el recordatorio (inicio inclusivo, fin exclusivo; hueco personalizado)', async () => {
    const { sender, calls } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const day = '2026-12-24';
    const quietStart = await createUser({ reminder: { time: '21:30' } }); // default quiet 21:30–08:00
    const quietLate = await createUser({ reminder: { time: '22:00' } });
    const quietEarly = await createUser({ reminder: { time: '07:00' } });
    const quietEnd = await createUser({ reminder: { time: '08:00' } });
    const customQuiet = await createUser({
      reminder: { time: '06:00', quietFrom: '23:00', quietTo: '07:00' },
    });
    const normal = await createUser({ reminder: { time: '19:00' } });

    // 21:30 local: inicio del silencio (inclusivo).
    const summary = await service.runReminderScan({ now: bogota(day, '21:30:00') });
    expect(await rowsFor(quietStart.userId), '21:30 dentro del silencio').toEqual([]);
    expect(summary.suppressedQuiet, 'summary.suppressedQuiet').toBeGreaterThanOrEqual(1);

    // 22:00 local.
    await service.runReminderScan({ now: bogota(day, '22:00:00') });
    expect(await rowsFor(quietLate.userId), '22:00 dentro del silencio').toEqual([]);

    // 06:00 local del día siguiente (23/12? no: 25 dic 06:00 local): silencio cruza medianoche.
    await service.runReminderScan({ now: bogota('2026-12-25', '06:00:00') });
    expect(await rowsFor(customQuiet.userId), '06:00 dentro de 23:00–07:00').toEqual([]);

    // 07:00 local: todavía dentro del silencio por defecto (hasta 08:00).
    await service.runReminderScan({ now: bogota('2026-12-25', '07:00:00') });
    expect(await rowsFor(quietEarly.userId), '07:00 dentro de 21:30–08:00').toEqual([]);

    // 08:00 local: fin del silencio (exclusivo) → sí.
    await service.runReminderScan({ now: bogota('2026-12-25', '08:00:00') });
    expect(await rowsFor(quietEnd.userId), '08:00 fuera del silencio').toHaveLength(1);

    // 19:00 local del 24: usuario normal, fuera de silencio → sí; el silencio no crea filas.
    await service.runReminderScan({ now: bogota(day, '19:00:00') });
    expect(await rowsFor(normal.userId), '19:00 con silencio por defecto → sí').toHaveLength(1);
    expect(await rowsFor(quietLate.userId), 'el silencio no reprograma ni guarda fila').toEqual([]);
    expect(calls, 'nadie tiene suscripción: sin push').toEqual([]);
  });

  it('dedupe N-L1:<userId>:<fecha local>: 2.º scan del mismo día no duplica ni reenvía; al día siguiente sí', async () => {
    const { sender, calls } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const user = await createUser({
      timezone: 'America/Bogota',
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/dedupe'],
    });

    await service.runReminderScan({ now: bogota('2026-12-24', '19:05:00') });
    let rows = await rowsFor(user.userId);
    expect(rows, 'primer scan crea 1').toHaveLength(1);
    expect(rows[0]).toMatchObject({
      template: 'N-L1',
      template_version: template.version,
      dedupe_key: `N-L1:${user.userId}:2026-12-24`,
      channels: ['app', 'push'],
      status: 'sent',
    });
    expect(calls, 'push una vez').toHaveLength(1);

    // Mismo día local, otro tick: dedupe → no fila nueva ni push.
    const summary = await service.runReminderScan({ now: bogota('2026-12-24', '19:10:00') });
    rows = await rowsFor(user.userId);
    expect(rows, 'mismo día: sigue 1').toHaveLength(1);
    expect(summary.deduped, 'summary.deduped').toBeGreaterThanOrEqual(1);
    expect(calls, 'dedupe no reenvía push').toHaveLength(1);

    // Día local siguiente: nueva fila y nuevo push.
    await service.runReminderScan({ now: bogota('2026-12-25', '19:05:00') });
    rows = await rowsFor(user.userId);
    expect(rows, 'día siguiente: 2 filas').toHaveLength(2);
    expect(rows.map((row) => row.dedupe_key).sort()).toEqual([
      `N-L1:${user.userId}:2026-12-24`,
      `N-L1:${user.userId}:2026-12-25`,
    ]);
    expect(calls, 'push también al día siguiente').toHaveLength(2);
  });
});

describe('H-208 · contenido in-app, push y reintentos', () => {
  it('in-app con la plantilla N-L1 real (sin streak/missed/lost), listInApp, getTodayReminder y markRead solo del dueño', async () => {
    const { sender } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const user = await createUser({ timezone: 'America/Bogota' });
    const other = await createUser({ timezone: 'America/Bogota' });
    const day = '2026-12-24';
    const at = bogota(day, '19:05:00');

    await service.runReminderScan({ now: at });
    const rows = await rowsFor(user.userId);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.channels, 'sin suscripción: solo app').toEqual(['app']);
    expect(row?.status).toBe('sent');
    expect(row?.payload).toEqual({
      title: template.title,
      body: template.body,
      action: { label: template.action.label, href: template.action.href },
    });
    const copy = `${row?.payload.title} ${row?.payload.body}`;
    expect(/\b(streak|missed|lost)\b/i.test(copy), 'plantilla sin palabras de culpa').toBe(false);

    const inbox = await service.listInApp(user.actor);
    expect(inbox.unreadCount, '1 sin leer').toBe(1);
    expect(inbox.items[0]).toMatchObject({
      id: row?.id,
      template: 'N-L1',
      title: template.title,
      body: template.body,
      action: { label: template.action.label, href: template.action.href },
      readAt: null,
    });

    const today = await service.getTodayReminder(user.actor, { now: at });
    expect(today, 'aviso in-app de hoy').toEqual({
      id: row?.id,
      title: template.title,
      body: template.body,
    });

    // Otro aprendiz no puede marcar leído el aviso del dueño.
    const foreign = await service.markRead(other.actor, { ids: [row?.id ?? ''] });
    expect(foreign.updated, 'markRead ajeno no actualiza').toBe(0);

    // El dueño lo marca leído: desaparece de Today y unreadCount a 0; idempotente.
    const read = await service.markRead(user.actor, { ids: [row?.id ?? ''] });
    expect(read.updated, 'markRead del dueño').toBe(1);
    expect(read.unreadCount, 'sin no leídas').toBe(0);
    expect(await service.getTodayReminder(user.actor, { now: at }), 'leído → sin aviso').toBeNull();
    const again = await service.markRead(user.actor, { ids: [row?.id ?? ''] });
    expect(again.updated, 'volver a marcar no actualiza').toBe(0);
    expect((await rowsFor(user.userId))[0]?.read_at, 'read_at guardado').not.toBeNull();

    // Un scan posterior el mismo día no recrea ni reenvía (dedupe aunque esté leído).
    await service.runReminderScan({ now: bogota(day, '19:20:00') });
    expect(await rowsFor(user.userId), 'sigue 1 fila').toHaveLength(1);
  });

  it('push: ok, 410 borra suscripción (1 intento), 5xx reintenta 4 intentos, 400 no reintenta; dos suscripciones; sin VAPID o sin suscripción → in-app sí', async () => {
    const callsByEndpoint = new Map<string, number>();
    const sender: PushSender = {
      async send(input) {
        const endpoint = input.subscription.endpoint;
        callsByEndpoint.set(endpoint, (callsByEndpoint.get(endpoint) ?? 0) + 1);
        if (endpoint.includes('/ok')) return { ok: true };
        if (endpoint.includes('/gone')) {
          return { ok: false, gone: true, retryable: false, statusCode: 410 };
        }
        if (endpoint.includes('/retry')) {
          return { ok: false, gone: false, retryable: true, statusCode: 500 };
        }
        return { ok: false, gone: false, retryable: false, statusCode: 400 };
      },
    };
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const day = '2026-12-24';
    const at = bogota(day, '19:05:00');

    const ok = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/ok1'],
    });
    const gone = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/gone1'],
    });
    const retry = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/retry1'],
    });
    const permanent = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/perm1'],
    });
    const twoSubs = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/ok2', 'https://push.test/retry2'],
    });
    const noSub = await createUser({ reminder: { pushEnabled: true } });
    const pushOff = await createUser({
      reminder: { pushEnabled: false },
      subscriptions: ['https://push.test/off1'],
    });

    await service.runReminderScan({ now: at });

    // ok: 1 intento, sent, suscripción con last_ok_at.
    expect(callsByEndpoint.get('https://push.test/ok1'), 'ok: 1 llamada').toBe(1);
    expect(callsByEndpoint.get('https://push.test/ok2'), 'ok2 (twoSubs): 1 llamada').toBe(1);
    const okRow = (await rowsFor(ok.userId))[0];
    expect(okRow).toMatchObject({ channels: ['app', 'push'], status: 'sent' });
    expect((await subsFor(ok.userId))[0]?.last_ok_at, 'last_ok_at actualizado').not.toBeNull();

    // 410: 1 intento, suscripción borrada, partial.
    expect(callsByEndpoint.get('https://push.test/gone1'), '410: 1 intento').toBe(1);
    expect((await rowsFor(gone.userId))[0]).toMatchObject({
      channels: ['app', 'push'],
      status: 'partial',
    });
    expect(await subsFor(gone.userId), '410 borra la suscripción').toEqual([]);

    // 5xx reintentable: 4 intentos (1 + 3), partial, suscripción se conserva.
    expect(callsByEndpoint.get('https://push.test/retry1'), '5xx: 4 intentos').toBe(4);
    expect(callsByEndpoint.get('https://push.test/retry2'), '5xx (twoSubs): 4 intentos').toBe(4);
    expect((await rowsFor(retry.userId))[0]).toMatchObject({
      channels: ['app', 'push'],
      status: 'partial',
    });
    expect(await subsFor(retry.userId), '5xx conserva la suscripción').toHaveLength(1);

    // 400 permanente: 1 intento, partial, suscripción se conserva.
    expect(callsByEndpoint.get('https://push.test/perm1'), '400: 1 intento').toBe(1);
    expect((await rowsFor(permanent.userId))[0]).toMatchObject({
      channels: ['app', 'push'],
      status: 'partial',
    });
    expect(await subsFor(permanent.userId), '400 conserva la suscripción').toHaveLength(1);

    // Dos suscripciones: una entrega y otra falla 4 veces → partial, ambas siguen.
    expect((await rowsFor(twoSubs.userId))[0]).toMatchObject({ status: 'partial' });
    expect(await subsFor(twoSubs.userId), 'la que falla no se borra si es reintentable').toHaveLength(2);

    // Sin suscripción: in-app sí, push no intentado.
    expect((await rowsFor(noSub.userId))[0]).toMatchObject({ channels: ['app'], status: 'sent' });
    expect(callsByEndpoint.get('https://push.test/perm1'), 'sin suscripción no hay push').toBe(1);

    // Push desactivado con suscripción: no se envía (in-app sí).
    expect((await rowsFor(pushOff.userId))[0]).toMatchObject({ channels: ['app'], status: 'sent' });
    expect(callsByEndpoint.get('https://push.test/off1'), 'push off: sin envío').toBeUndefined();
    expect(await subsFor(pushOff.userId), 'push off conserva la suscripción').toHaveLength(1);

    // Sin VAPID: aunque haya suscripción y push activado, in-app sí y push no.
    const noVapidSender: PushSender = {
      async send() {
        throw new Error('sin VAPID no se debe llamar al sender');
      },
    };
    const serviceNoVapid = createNotificationsForPool(pool, {
      vapid: null,
      pushSender: noVapidSender,
    });
    const noVapid = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/novapid'],
    });
    await serviceNoVapid.runReminderScan({ now: at });
    expect((await rowsFor(noVapid.userId))[0], 'sin VAPID: in-app y sent').toMatchObject({
      channels: ['app'],
      status: 'sent',
    });
    expect(await subsFor(noVapid.userId), 'sin VAPID no toca la suscripción').toHaveLength(1);
    expect((await serviceNoVapid.getReminderSettings(noVapid.actor)).vapidPublicKey, 'sin VAPID').toBeNull();
  });
});

describe('H-208 · preferencias, roles y borrado de datos', () => {
  it('getReminderSettings/updateReminder/updatePush: defaults, guardado, validación y roles', async () => {
    const { sender } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const user = await createUser({ timezone: 'Europe/Madrid' });
    const tutor = await createUser({ role: 'tutor' });
    const admin = await createUser({ role: 'admin' });
    const other = await createUser();

    // Defaults sin fila: 19:00, 21:30–08:00, push off, weekly email true.
    const settings = await service.getReminderSettings(user.actor);
    expect(settings.preferences).toEqual({
      pushEnabled: false,
      reminderLocalTime: '19:00',
      quietFrom: '21:30',
      quietTo: '08:00',
      weeklyReviewEmail: true,
    });
    expect(settings.timezone).toBe('Europe/Madrid');
    expect(settings.vapidPublicKey, 'solo la clave pública').toBe(TEST_VAPID.publicKey);

    // Guardar hora/silencio; validación.
    const updated = await service.updateReminder(user.actor, {
      reminderLocalTime: '20:15',
      quietFrom: '22:00',
      quietTo: '07:30',
    });
    expect(updated).toMatchObject({
      pushEnabled: false,
      reminderLocalTime: '20:15',
      quietFrom: '22:00',
      quietTo: '07:30',
      weeklyReviewEmail: true,
    });
    await expect(
      service.updateReminder(user.actor, { reminderLocalTime: '25:99' }),
      'hora inválida',
    ).rejects.toMatchObject({ code: 'invalid_time' });
    await expect(
      service.updateReminder(user.actor, { quietFrom: '21:30', quietTo: '21:30' }),
      'silencio con inicio = fin',
    ).rejects.toMatchObject({ code: 'invalid_quiet' });
    expect((await prefsFor(user.userId))[0], 'no se guardó la inválida').toMatchObject({
      reminder_local_time: '20:15',
      quiet_from: '22:00',
      quiet_to: '07:30',
    });

    // Push: activar exige suscripción válida; guarda suscripción y push_enabled.
    await expect(
      service.updatePush(user.actor, { enabled: true, endpoint: 'https://push.test/x' }),
      'sin p256dh/auth → invalid_subscription',
    ).rejects.toMatchObject({ code: 'invalid_subscription' });
    const enabledPrefs = await service.updatePush(user.actor, {
      enabled: true,
      endpoint: 'https://push.test/e2e',
      p256dh: FAKE_KEYS.p256dh,
      auth: FAKE_KEYS.auth,
    });
    expect(enabledPrefs.pushEnabled).toBe(true);
    expect(await subsFor(user.userId)).toEqual([
      { endpoint: 'https://push.test/e2e', last_ok_at: null },
    ]);
    // Desactivar por endpoint borra esa suscripción.
    await service.updatePush(user.actor, { enabled: true, endpoint: 'https://push.test/otra', p256dh: FAKE_KEYS.p256dh, auth: FAKE_KEYS.auth });
    expect(await subsFor(user.userId)).toHaveLength(2);
    const disabled = await service.updatePush(user.actor, {
      enabled: false,
      endpoint: 'https://push.test/e2e',
    });
    expect(disabled.pushEnabled).toBe(false);
    expect(await subsFor(user.userId), 'solo se borra el endpoint indicado').toEqual([
      { endpoint: 'https://push.test/otra', last_ok_at: null },
    ]);

    // Tutor/admin no pueden leer ni cambiar preferencias del aprendiz.
    for (const actor of [tutor.actor, admin.actor]) {
      await expect(service.getReminderSettings(actor), `${actor.role}: forbidden read`).rejects.toMatchObject({
        name: 'AuthorizationError',
      });
      await expect(
        service.updateReminder(actor, { reminderLocalTime: '19:00' }),
        `${actor.role}: forbidden write`,
      ).rejects.toMatchObject({ name: 'AuthorizationError' });
      await expect(
        service.updatePush(actor, { enabled: false }),
        `${actor.role}: forbidden push`,
      ).rejects.toMatchObject({ name: 'AuthorizationError' });
    }
    // Derechos del dueño: solo sus propias preferencias (el otro aprendiz no las ve).
    expect((await prefsFor(user.userId))[0], 'preferencias del dueño intactas').toMatchObject({
      reminder_local_time: '20:15',
    });
    expect(await prefsFor(other.userId), 'el otro aprendiz no tiene fila').toEqual([]);
  });

  it('deleteAllForUser (reset #190): borra notificaciones, preferencias y suscripciones del usuario y no toca a otro', async () => {
    const { sender } = makePushSender(() => ({ ok: true }));
    const service = createNotificationsForPool(pool, { vapid: TEST_VAPID, pushSender: sender });
    const day = '2026-12-24';
    const at = bogota(day, '19:05:00');
    const user = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/r1', 'https://push.test/r2'],
    });
    const other = await createUser({
      reminder: { pushEnabled: true },
      subscriptions: ['https://push.test/other'],
    });
    // 2 notificaciones del usuario: dos días distintos (dedupe por día local).
    await service.runReminderScan({ now: at });
    await service.runReminderScan({ now: bogota('2026-12-25', '19:05:00') });
    expect(await rowsFor(user.userId), '2 notificaciones antes del borrado').toHaveLength(2);
    // El otro learner también tiene las 2 notificaciones (mismos dos días).
    expect(await rowsFor(other.userId), 'el otro learner también tiene sus avisos').toHaveLength(2);

    const deleted = await service.deleteAllForUser(user.userId);
    expect(deleted, 'conteos de borrado').toEqual({
      notifications: 2,
      preferences: 1,
      pushSubscriptions: 2,
    });
    expect(await rowsFor(user.userId), 'notificaciones borradas').toEqual([]);
    expect(await subsFor(user.userId), 'suscripciones borradas').toEqual([]);
    expect(await prefsFor(user.userId), 'preferencias borradas').toEqual([]);
    // El otro aprendiz y su cuenta siguen intactos.
    expect(await rowsFor(other.userId), 'otro learner intacto').toHaveLength(2);
    expect(await subsFor(other.userId), 'suscripciones del otro intactas').toHaveLength(1);
    expect(await prefsFor(other.userId), 'preferencias del otro intactas').toHaveLength(1);
    const { rows: accounts } = await pool.query<{ id: string }>(
      'select id from identity.users where id = $1',
      [user.userId],
    );
    expect(accounts, 'la cuenta no se borra').toHaveLength(1);

    // Un segundo borrado es idempotente (todo a 0).
    expect(await service.deleteAllForUser(user.userId)).toEqual({
      notifications: 0,
      preferences: 0,
      pushSubscriptions: 0,
    });
  });
});
