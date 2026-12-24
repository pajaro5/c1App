import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers de BD para H-209 (Account → Security · "Sign out everywhere").
 *
 * Solo toca/lee la BD de la app (`DATABASE_URL`, c1):
 * - `setStudentDisplayName`: escribe un texto no confiable en el nombre del
 *   estudiante para el e2e de inyección de script (se pinta como texto);
 * - `sessionCountForEmail`: sesiones vigentes de la cuenta (dos dispositivos);
 * - `securityAuditForEmail`: filas de auditoría de revocación de esa cuenta
 *   (`identity.sessions_revoked` y `identity.session_revoked`) para comprobar
 *   que queda constancia y que `details` no lleva PII.
 *
 * Las cuentas e2e las limpia `cleanupE2eAccounts` (helpers/accounts.ts).
 */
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

export async function setStudentDisplayName(email: string, displayName: string): Promise<void> {
  await withClient(async (client) => {
    await client.query('update identity.users set display_name = $1 where lower(email) = lower($2)', [
      displayName,
      email,
    ]);
  });
}

export async function sessionCountForEmail(email: string): Promise<number> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ n: string }>(
      `select count(*)::text as n
         from identity.sessions s
         join identity.users u on u.id = s.user_id
        where lower(u.email) = lower($1)`,
      [email],
    );
    return Number(rows[0]?.n ?? 0);
  });
}

export interface SecurityAuditRow {
  action: string;
  actorId: string | null;
  subjectId: string | null;
  details: Record<string, unknown>;
}

export async function securityAuditForEmail(email: string): Promise<SecurityAuditRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      action: string;
      actorId: string | null;
      subjectId: string | null;
      details: Record<string, unknown>;
    }>(
      `select a.action,
              a.actor_id as "actorId",
              a.subject_id as "subjectId",
              a.details
         from public.audit_log a
         join identity.users u on u.id = a.actor_id
        where lower(u.email) = lower($1)
          and a.action in ('identity.sessions_revoked', 'identity.session_revoked')
        order by a.at, a.id`,
      [email],
    );
    return rows;
  });
}
