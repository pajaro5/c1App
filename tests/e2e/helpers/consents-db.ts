import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-306 (R2 · aviso de privacidad y consentimientos) para los e2e.
 *
 * - `fetchConsentsForEmail`: filas de `identity.consents` del usuario e2e (todas,
 *   activas y revocadas) en orden de concesión; nunca se editan desde la app.
 * - `fetchConsentAuditForEmail`: filas de `public.audit_log` del usuario
 *   relacionadas con consentimientos (`action` con "consent") para comprobar
 *   que no llevan PII.
 * - `deleteConsentsForEmail` / `deletePrivacyNoticeForEmail`: fixtures para
 *   simular "cuenta existente sin aviso" o "versión antigua aceptada" (se borra
 *   la fila activa y se inserta una de versión anterior con `insertConsentFixture`).
 * - `insertConsentFixture`: inserta una fila directa en `identity.consents`
 *   (solo para fixtures de versión antigua; el flujo real grant/revoke va por
 *   el servicio/acciones).
 *
 * El texto legal/aviso no se copia aquí: los e2e comprueban versión, enlace ES
 * (200 con contenido) y estados, no el contenido literal.
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el consents e2e');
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

export type ConsentKind = 'privacy_notice' | 'llm_transfer' | 'voice_recording';

export interface ConsentRow {
  id: string;
  userId: string;
  kind: ConsentKind;
  subjectId: string | null;
  documentVersion: string;
  grantedAt: string;
  revokedAt: string | null;
}

export interface ConsentAuditRow {
  action: string;
  details: unknown;
}

async function userIdFor(client: pg.Client, email: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'select id from identity.users where lower(email) = lower($1)',
    [email],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

export async function fetchConsentsForEmail(email: string): Promise<ConsentRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      user_id: string;
      kind: ConsentKind;
      subject_id: string | null;
      document_version: string;
      granted_at: Date;
      revoked_at: Date | null;
    }>(
      `select id, user_id, kind, subject_id, document_version, granted_at, revoked_at
         from identity.consents
        where user_id = $1
        order by granted_at, id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      kind: row.kind,
      subjectId: row.subject_id,
      documentVersion: row.document_version,
      grantedAt: new Date(row.granted_at).toISOString(),
      revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    }));
  });
}

export async function fetchConsentAuditForEmail(email: string): Promise<ConsentAuditRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ action: string; details: unknown }>(
      `select action, details
         from public.audit_log
        where actor_id = $1 and action ilike '%consent%'
        order by at, id`,
      [userId],
    );
    return rows;
  });
}

/** Borra todas las filas de consentimiento del usuario e2e (fixture). */
export async function deleteConsentsForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query('delete from identity.consents where user_id = $1', [userId]);
  });
}

/** Borra solo el aviso de privacidad (simula cuenta existente sin aviso). */
export async function deletePrivacyNoticeForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(`delete from identity.consents where user_id = $1 and kind = 'privacy_notice'`, [
      userId,
    ]);
  });
}

/**
 * Inserta una fila de consentimiento directa (fixture de versión antigua o
 * "cuenta existente"): el flujo real lo hace el servicio; aquí solo se prepara
 * el estado de partida (p. ej. aviso aceptado con `privacy-notice-v0`).
 */
export async function insertConsentFixture(
  email: string,
  fixture: {
    kind: ConsentKind;
    documentVersion: string;
    grantedAt?: Date;
    revokedAt?: Date | null;
    id?: string;
  },
): Promise<string> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const id = fixture.id ?? crypto.randomUUID();
    const grantedAt = fixture.grantedAt ?? new Date();
    await client.query(
      `insert into identity.consents
         (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
       values ($1, $2, $3, null, $4, $5, $6)`,
      [id, userId, fixture.kind, fixture.documentVersion, grantedAt, fixture.revokedAt ?? null],
    );
    return id;
  });
}

export async function countActiveConsents(email: string, kind: ConsentKind): Promise<number> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ count: string }>(
      `select count(*) from identity.consents
        where user_id = $1 and kind = $2 and revoked_at is null`,
      [userId, kind],
    );
    return Number(rows[0]?.count ?? 0);
  });
}
