import 'dotenv/config';
import pg from 'pg';

/**
 * Helpers H-302 (Reader/capturas) para los e2e.
 *
 * - `fetchCapturesForEmail`: filas de `content.captures` del usuario e2e (con
 *   `sentence` privada y `gloss`/`triage` que completa el servidor al
 *   sincronizar). La `sentence` solo se usa para aserciones de privacidad
 *   (p. ej. que no aparece en `/app/__data.json`, URLs ni auditoría); nunca se
 *   imprime en mensajes de fallo.
 * - `fetchCaptureAuditForEmail`: filas de `public.audit_log` del usuario para
 *   comprobar que no llevan la frase ni la selección.
 * - `cleanupCapturesForEmail`: limpieza de fixtures (los tests normales borran
 *   sus cuentas con `cleanupE2eAccounts`, que ya borra `content.captures`).
 * - `capturesTableExists`: para worktrees/BD anteriores a la migración 0013.
 *
 * El texto del libro/pasaje/frase es privado (ADR-010): no se copia a tests ni
 * mensajes; los pasajes de prueba son sintéticos (`qah302…`).
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el captures e2e');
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

export type CaptureChannel = 'manual' | 'ocr' | 'kindle';
export type CaptureStatus = 'new' | 'triaged' | 'resolved';
export type CaptureTriage = 'high_value' | 'low_frequency' | 'book_only';

export interface CaptureRow {
  id: string;
  learnerId: string;
  chapterId: string;
  selection: string;
  sentence: string | null;
  channel: CaptureChannel;
  lemma: string | null;
  zipf: number | null;
  triageSuggested: CaptureTriage | null;
  triageFinal: CaptureTriage | null;
  triageRulesVersion: string | null;
  /** Código de razón del triage (H-303): core_list, useful_chunk, … */
  triageReason: string | null;
  proposedChunk: string | null;
  chunkAccepted: boolean | null;
  senseId: string | null;
  learnerItemId: string | null;
  gloss: string | null;
  status: CaptureStatus;
  createdAt: string;
  serverSeq: number | null;
  /** Entrega 2 · decisión y significado (0039). */
  reviewChoice: 'review' | 'skip' | null;
  reviewReason: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
  meaningStatus: 'verified' | 'unverified' | 'reported' | null;
  meaningCheckedAt: string | null;
  reportedAt: string | null;
  legacyMapped: boolean;
}

export interface CaptureAuditRow {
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

export async function capturesTableExists(): Promise<boolean> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ t: string | null }>(
      `select to_regclass('content.captures')::text as t`,
    );
    return Boolean(rows[0]?.t);
  });
}

export async function fetchCapturesForEmail(email: string): Promise<CaptureRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      learner_id: string;
      chapter_id: string;
      selection: string;
      sentence: string | null;
      channel: CaptureChannel;
      lemma: string | null;
      zipf: string | number | null;
      triage_suggested: CaptureTriage | null;
      triage_final: CaptureTriage | null;
      triage_rules_version: string | null;
      triage_reason: string | null;
      proposed_chunk: string | null;
      chunk_accepted: boolean | null;
      sense_id: string | null;
      learner_item_id: string | null;
      gloss: string | null;
      status: CaptureStatus;
      created_at: Date;
      server_seq: string | number | null;
      review_choice: 'review' | 'skip' | null;
      review_reason: 'looked_up' | 'book_specific' | 'rare_word' | 'user' | null;
      meaning_status: 'verified' | 'unverified' | 'reported' | null;
      meaning_checked_at: Date | null;
      reported_at: Date | null;
    }>(
      `select id, learner_id, chapter_id, selection, sentence, channel, lemma, zipf,
              triage_suggested, triage_final, triage_rules_version, triage_reason, proposed_chunk,
              chunk_accepted, sense_id, learner_item_id, gloss, status, created_at, server_seq,
              review_choice, review_reason, meaning_status, meaning_checked_at, reported_at
         from content.captures
        where learner_id = $1
        order by created_at, id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      learnerId: row.learner_id,
      chapterId: row.chapter_id,
      selection: row.selection,
      sentence: row.sentence,
      channel: row.channel,
      lemma: row.lemma,
      zipf: row.zipf === null ? null : Number(row.zipf),
      triageSuggested: row.triage_suggested,
      triageFinal: row.triage_final,
      triageRulesVersion: row.triage_rules_version,
      triageReason: row.triage_reason,
      proposedChunk: row.proposed_chunk,
      chunkAccepted: row.chunk_accepted,
      senseId: row.sense_id,
      learnerItemId: row.learner_item_id,
      gloss: row.gloss,
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      serverSeq: row.server_seq === null ? null : Number(row.server_seq),
      reviewChoice: row.review_choice,
      reviewReason: row.review_reason,
      meaningStatus: row.meaning_status,
      meaningCheckedAt: row.meaning_checked_at ? new Date(row.meaning_checked_at).toISOString() : null,
      reportedAt: row.reported_at ? new Date(row.reported_at).toISOString() : null,
      legacyMapped:
        row.review_choice === null &&
        row.triage_final !== null,
    }));
  });
}

export async function fetchCapturesForChapter(
  email: string,
  chapterId: string,
): Promise<CaptureRow[]> {
  const all = await fetchCapturesForEmail(email);
  return all.filter((row) => row.chapterId === chapterId);
}

export async function fetchCaptureAuditForEmail(email: string): Promise<CaptureAuditRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ action: string; details: unknown }>(
      `select action, details
         from public.audit_log
        where actor_id = $1
        order by at, id`,
      [userId],
    );
    return rows;
  });
}

/** Borra las capturas del usuario e2e (fixture; antes de capítulos/libros). */
export async function cleanupCapturesForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const exists = await client.query<{ t: string | null }>(
      `select to_regclass('content.captures')::text as t`,
    );
    if (!exists.rows[0]?.t) return;
    const userId = await userIdFor(client, email);
    await client.query('delete from content.captures where learner_id = $1', [userId]);
  });
}
