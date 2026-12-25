import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import pg from 'pg';

/**
 * Fixtures de cuentas para los e2e de SignIn.
 *
 * Cada ejecución usa correos únicos `e2e-…@example.test` con una invitación
 * PENDIENTE propia, insertada en `identity.invitations` (lo mismo que crea el
 * admin al invitar). Así los tests no chocan con el límite de 5 enlaces por
 * correo y hora (RN-57) ni con cuentas creadas en ejecuciones anteriores.
 *
 * Esto NO es un atajo de login (RN-60): el login siempre se hace con el
 * enlace o el código de 6 dígitos que llegan a Mailpit.
 *
 * Requiere PostgreSQL migrado (`pnpm db:migrate`) y `DATABASE_URL` en `.env`
 * o en el entorno.
 */

export type E2eRole = 'learner' | 'tutor' | 'admin';

let pool: pg.Pool | null = null;
const createdEmails: string[] = [];

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL no está definido. Copia .env.example a .env (los e2e de SignIn crean invitaciones de test en la BD local).',
    );
  }
  return url;
}

function getPool(): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: databaseUrl() });
  return pool;
}

/** Correo único de test en el dominio reservado `.test`. */
export function uniqueEmail(prefix: string): string {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `e2e-${stamp}-${random}-${prefix}@example.test`;
}

/**
 * Crea una invitación vigente (7 días) para un correo único y devuelve el
 * correo. La cuenta nace en el primer login, como en producción (RN-56).
 * Un admin de test recibe la capacidad `platform` (la consola `/admin` la exige).
 */
export async function createInvitedAccount(role: E2eRole, label: string): Promise<string> {
  const email = uniqueEmail(label);
  const capabilities = role === 'admin' ? ['platform'] : [];
  try {
    await getPool().query(
      `insert into identity.invitations (id, email, role, capabilities, status, expires_at)
       values ($1, $2, $3, $4, 'pending', now() + interval '7 days')`,
      [randomUUID(), email, role, capabilities],
    );
  } catch (error) {
    throw new Error(
      `No se pudo crear la invitación de test para ${email}. ¿Ejecutaste \`pnpm db:migrate\` y está PostgreSQL en marcha? (${String(error)})`,
    );
  }
  createdEmails.push(email);
  return email;
}

/**
 * Simula el vencimiento del enlace/código de un correo (más de 15 minutos,
 * RN-57) poniendo `expires` en el pasado. Solo para el e2e de "Enlace
 * vencido": el token sigue existiendo, pero Auth.js lo rechaza al abrirlo.
 */
export async function expireVerificationTokens(email: string): Promise<void> {
  try {
    await getPool().query(
      `update identity.verification_tokens
          set expires = now() - interval '1 minute'
        where identifier = $1`,
      [email.toLowerCase()],
    );
  } catch (error) {
    throw new Error(
      `No se pudo vencer el token de test de ${email}. ¿Ejecutaste \`pnpm db:migrate\`? (${String(error)})`,
    );
  }
}

/**
 * Borra las cuentas e invitaciones creadas por esta ejecución. Se llama en
 * `afterAll`; si falla, no debe tumbar el resultado de los tests.
 */
export async function cleanupE2eAccounts(): Promise<void> {
  if (!pool) return;
  const emails = [...createdEmails];
  createdEmails.length = 0;
  const client = pool;
  pool = null;
  try {
    if (emails.length > 0) {
      // H-301: libros/capítulos privados del learner (content.books.learner_id
      // referencia identity.users sin cascada; los capítulos caen con el libro).
      // Se comprueba que las tablas existen para que este helper siga valiendo
      // en worktrees/BD anteriores a la migración 0011.
      try {
        const tables = await client.query<{
          books: string | null;
          chapters: string | null;
          captures: string | null;
        }>(
          `select to_regclass('content.books')::text as books,
                  to_regclass('content.chapters')::text as chapters,
                  to_regclass('content.captures')::text as captures`,
        );
        // H-302: capturas del Reader (content.captures.chapter_id referencia
        // content.chapters y learner_id es del aprendiz). Se borran antes de
        // capítulos/libros; `to_regclass` mantiene el helper válido antes de 0013.
        if (tables.rows[0]?.captures) {
          await client.query(
            `delete from content.captures
              where learner_id in (select id from identity.users where lower(email) = any($1::text[]))`,
            [emails],
          );
        }
        if (tables.rows[0]?.chapters) {
          await client.query(
            `delete from content.chapters
              where learner_id in (select id from identity.users where lower(email) = any($1::text[]))`,
            [emails],
          );
        }
        if (tables.rows[0]?.books) {
          await client.query(
            `delete from content.books
              where learner_id in (select id from identity.users where lower(email) = any($1::text[]))`,
            [emails],
          );
        }
      } catch (error) {
        console.warn(`Aviso: no se pudieron limpiar libros/capítulos e2e: ${String(error)}`);
      }
      // H-306: consentimientos del usuario (identity.consents.user_id referencia
      // identity.users sin cascada; se conservan en el borrado de cuenta real,
      // pero las cuentas e2e se borran del todo). Se comprueba que la tabla
      // existe para que el helper siga valiendo antes de la migración 0012.
      try {
        const consentsTable = await client.query<{ consents: string | null }>(
          `select to_regclass('identity.consents')::text as consents`,
        );
        if (consentsTable.rows[0]?.consents) {
          await client.query(
            `delete from identity.consents
              where user_id in (select id from identity.users where lower(email) = any($1::text[]))`,
            [emails],
          );
        }
      } catch (error) {
        console.warn(`Aviso: no se pudieron limpiar consentimientos e2e: ${String(error)}`);
      }
      // Primero invitaciones (accepted_user_id referencia users) y después
      // usuarios (sesiones, roles y capacidades caen por on delete cascade).
      await client.query('delete from identity.invitations where lower(email) = any($1::text[])', [
        emails,
      ]);
      await client.query('delete from identity.users where lower(email) = any($1::text[])', [
        emails,
      ]);
    }
  } catch (error) {
    console.warn(`Aviso: no se pudieron limpiar las cuentas e2e: ${String(error)}`);
  } finally {
    await client.end();
  }
}
