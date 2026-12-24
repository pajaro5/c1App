import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { localDayInBogota } from './practice-db';

/**
 * Helpers de BD / CLI para H-208 (recordatorio N-L1). Solo toca learners e2e
 * propios (`e2e-…@example.test`) y sus filas en `notifications.*`:
 * - lee preferencias, suscripciones push y notificaciones in-app;
 * - reabre una notificación (`read_at = null`) para probar la supresión en
 *   Today `done` sin duplicar la clave de dedupe;
 * - ejecuta el scan N-L1 real con reloj inyectado (`tsx src/worker.ts --once
 *   --now <ISO>`, sin pg-boss ni worker residente);
 * - lee la auditoría del reset #190 de ese learner.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  return url;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function userIdForEmail(email: string): Promise<string> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error(`No existe el usuario e2e ${email}`);
    return id;
  });
}

export interface ReminderPrefsDb {
  pushEnabled: boolean;
  reminderLocalTime: string;
  quietFrom: string;
  quietTo: string;
  weeklyReviewEmail: boolean;
}

export async function fetchReminderPrefs(email: string): Promise<ReminderPrefsDb | null> {
  return withClient(async (client) => {
    const userId = await userIdForEmail(email);
    const { rows } = await client.query<{
      push_enabled: boolean;
      reminder_local_time: string;
      quiet_from: string;
      quiet_to: string;
      weekly_review_email: boolean;
    }>(
      `select push_enabled,
              to_char(reminder_local_time, 'HH24:MI') as reminder_local_time,
              to_char(quiet_from, 'HH24:MI') as quiet_from,
              to_char(quiet_to, 'HH24:MI') as quiet_to,
              weekly_review_email
         from notifications.preferences
        where user_id = $1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      pushEnabled: row.push_enabled,
      reminderLocalTime: row.reminder_local_time,
      quietFrom: row.quiet_from,
      quietTo: row.quiet_to,
      weeklyReviewEmail: row.weekly_review_email,
    };
  });
}

export interface PushSubscriptionDb {
  id: string;
  endpoint: string;
  keys: Record<string, unknown>;
}

export async function fetchPushSubscriptions(email: string): Promise<PushSubscriptionDb[]> {
  return withClient(async (client) => {
    const userId = await userIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      endpoint: string;
      keys: Record<string, unknown>;
    }>(
      'select id, endpoint, keys from notifications.push_subscriptions where user_id = $1 order by created_at',
      [userId],
    );
    return rows.map((row) => ({ id: row.id, endpoint: row.endpoint, keys: row.keys }));
  });
}

export interface NotificationDb {
  id: string;
  template: string;
  templateVersion: string;
  dedupeKey: string;
  channels: string[];
  status: string;
  readAt: string | null;
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export async function fetchNotifications(email: string): Promise<NotificationDb[]> {
  return withClient(async (client) => {
    const userId = await userIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      template: string;
      template_version: string;
      dedupe_key: string;
      channels: string[];
      status: string;
      read_at: Date | null;
      payload: Record<string, unknown> | null;
      created_at: Date;
    }>(
      `select id, template, template_version, dedupe_key, channels, status, read_at, payload, created_at
         from notifications.notifications
        where recipient_id = $1
        order by created_at, id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      template: row.template,
      templateVersion: row.template_version,
      dedupeKey: row.dedupe_key,
      channels: row.channels,
      status: row.status,
      readAt: row.read_at ? row.read_at.toISOString() : null,
      payload: row.payload,
      createdAt: row.created_at.toISOString(),
    }));
  });
}

/** Reabre la notificación (read_at=null) para probar la supresión en Today done. */
export async function reopenNotification(email: string, notificationId: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdForEmail(email);
    const result = await client.query(
      'update notifications.notifications set read_at = null where id = $1 and recipient_id = $2',
      [notificationId, userId],
    );
    if (result.rowCount === 0) throw new Error(`No se pudo reabrir la notificación ${notificationId}`);
  });
}

export interface ReminderScanCliSummary {
  scanned: number;
  due: number;
  created: number;
  skippedFinished: number;
  suppressedQuiet: number;
  deduped: number;
  pushSent: number;
  pushFailed: number;
  subscriptionsRemoved: number;
}

/**
 * Ejecuta el scan N-L1 real con reloj inyectado (sin pg-boss/worker residente).
 * Usa la BD de la app (`DATABASE_URL` de `.env`) y sale con el resumen JSON.
 */
export function runReminderScanCli(nowIso: string): ReminderScanCliSummary {
  const stdout = execFileSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    ['exec', 'tsx', 'src/worker.ts', '--once', '--now', nowIso],
    {
      cwd: REPO_ROOT,
      env: { ...process.env },
      encoding: 'utf8',
      timeout: 60_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
    },
  );
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'));
  const last = lines[lines.length - 1];
  if (!last) throw new Error(`El scan N-L1 no devolvió resumen JSON: ${stdout.slice(0, 200)}`);
  return JSON.parse(last) as ReminderScanCliSummary;
}

/** Hora local actual en America/Bogota como HH:MM (la zona del perfil por defecto). */
export function currentBogotaTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Bogota',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('hour')}:${get('minute')}`;
}

export { localDayInBogota };

export interface ResetAuditRow {
  id: string;
  action: string;
  actorId: string | null;
  subjectId: string | null;
  details: Record<string, unknown> | null;
}

export async function fetchLatestResetAudit(email: string): Promise<ResetAuditRow | null> {
  return withClient(async (client) => {
    const userId = await userIdForEmail(email);
    const { rows } = await client.query<{
      id: string;
      action: string;
      actor_id: string | null;
      subject_id: string | null;
      details: Record<string, unknown> | null;
    }>(
      `select id, action, actor_id, subject_id, details
         from public.audit_log
        where action = 'learner.progress_reset' and subject_id = $1
        order by at desc
        limit 1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      action: row.action,
      actorId: row.actor_id,
      subjectId: row.subject_id,
      details: row.details,
    };
  });
}
