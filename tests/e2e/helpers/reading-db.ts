import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-301 (R2 · libros/capítulos privados) para los e2e.
 *
 * - `makePassage(n, token)`: texto sintético y determinista de exactamente `n`
 *   palabras (no sale de ningún banco ni libro real; nunca se copia texto de
 *   Pablo a tests/mensajes).
 * - `wordCount(text)`: palabras = tokens separados por espacios (mismo criterio
 *   que el contador de la UI y la validación del servidor: 150–3000).
 * - `fetchBooksDb` / `fetchChaptersDb`: leen `content.books` / `content.chapters`
 *   del learner e2e (BD de la app, `c1`) para verificar qué se guardó (incluido
 *   el pasaje exacto) y que solo existen filas de su `learner_id`.
 * - `cleanupReadingForEmail`: borra libros (capítulos en cascada) del learner;
 *   se usa en `afterAll` además de `cleanupE2eAccounts`.
 *
 * El texto de los pasajes es de prueba; no se imprime en logs/mensajes de error
 * de los tests (solo se compara/verifica en BD).
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el reading e2e');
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

export interface ReadingBookDb {
  id: string;
  learnerId: string;
  title: string;
  author: string | null;
  createdAt: string;
}

export interface ReadingChapterDb {
  id: string;
  bookId: string;
  learnerId: string;
  number: number;
  title: string | null;
  passage: string | null;
  createdAt: string;
}

/** Texto sintético de exactamente `words` palabras (separadas por un espacio). */
export function makePassage(words: number, token = 'readingword'): string {
  if (!Number.isInteger(words) || words < 1) throw new Error('makePassage: words debe ser entero ≥1');
  return Array.from({ length: words }, (_, index) => `${token}${index + 1}`).join(' ');
}

/** Palabras = tokens separados por espacios (mismo criterio UI/servidor). */
export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export async function fetchBooksDb(email: string): Promise<ReadingBookDb[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      learner_id: string;
      title: string;
      author: string | null;
      created_at: Date;
    }>(
      `select b.id, b.learner_id, b.title, b.author, b.created_at
         from content.books b
         join identity.users u on u.id = b.learner_id
        where lower(u.email) = lower($1)
        order by b.created_at, b.id`,
      [email],
    );
    return rows.map((row) => ({
      id: row.id,
      learnerId: row.learner_id,
      title: row.title,
      author: row.author,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

export async function fetchChaptersDb(email: string): Promise<ReadingChapterDb[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      book_id: string;
      learner_id: string;
      number: number;
      title: string | null;
      passage: string | null;
      created_at: Date;
    }>(
      `select c.id, c.book_id, c.learner_id, c.number, c.title, c.passage, c.created_at
         from content.chapters c
         join identity.users u on u.id = c.learner_id
        where lower(u.email) = lower($1)
        order by c.created_at, c.number, c.id`,
      [email],
    );
    return rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      learnerId: row.learner_id,
      number: row.number,
      title: row.title,
      passage: row.passage,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

/** Filas de auditoría del usuario e2e (para comprobar que no llevan el pasaje). */
export async function auditRowsForEmail(
  email: string,
): Promise<Array<{ action: string; details: unknown }>> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ action: string; details: unknown }>(
      `select a.action, a.details
         from public.audit_log a
         join identity.users u on u.id = a.actor_id
        where lower(u.email) = lower($1)
        order by a.at, a.id`,
      [email],
    );
    return rows;
  });
}

/** Borra libros (y capítulos por cascada) de los correos e2e dados. */
export async function cleanupReadingForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    for (const row of rows) {
      await client.query('delete from content.chapters where learner_id = $1', [row.id]);
      await client.query('delete from content.books where learner_id = $1', [row.id]);
    }
  });
}
