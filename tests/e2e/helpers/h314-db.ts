import 'dotenv/config';
import pg from 'pg';

/**
 * H-314 · consultas del e2e de palabras guardadas desde Listening review.
 * `sentence`/`selection` son texto del alumno (transcripción privada): solo se
 * usan para aserciones; no se imprimen en mensajes de fallo.
 */

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para h314-db');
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

async function userIdFor(client: pg.Client, email: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'select id from identity.users where lower(email) = lower($1)',
    [email],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

export interface ListeningCaptureRow {
  id: string;
  chapterId: string | null;
  origin: string;
  selection: string;
  sentence: string | null;
  channel: string;
  gloss: string | null;
  triageSuggested: string | null;
  triageFinal: string | null;
  triageRulesVersion: string | null;
  triageReason: string | null;
  senseId: string | null;
  learnerItemId: string | null;
  status: string;
}

export async function fetchListeningCaptures(email: string): Promise<ListeningCaptureRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      chapter_id: string | null;
      origin: string;
      selection: string;
      sentence: string | null;
      channel: string;
      gloss: string | null;
      triage_suggested: string | null;
      triage_final: string | null;
      triage_rules_version: string | null;
      triage_reason: string | null;
      sense_id: string | null;
      learner_item_id: string | null;
      status: string;
    }>(
      `select id, chapter_id, origin, selection, sentence, channel, gloss, triage_suggested,
              triage_final, triage_rules_version, triage_reason, sense_id, learner_item_id, status
         from content.captures
        where learner_id = $1 and origin = 'listening'
        order by created_at, id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      chapterId: row.chapter_id,
      origin: row.origin,
      selection: row.selection,
      sentence: row.sentence,
      channel: row.channel,
      gloss: row.gloss,
      triageSuggested: row.triage_suggested,
      triageFinal: row.triage_final,
      triageRulesVersion: row.triage_rules_version,
      triageReason: row.triage_reason,
      senseId: row.sense_id,
      learnerItemId: row.learner_item_id,
      status: row.status,
    }));
  });
}

export interface ListeningCaptureItem {
  itemId: string;
  masteryState: string;
  origin: string;
  contextKind: string;
  contextText: string;
  contextSource: string;
}

/** Ítem `captured` + contexto `book` con la frase del turno para una captura listening. */
export async function fetchCaptureItem(
  email: string,
  captureId: string,
): Promise<ListeningCaptureItem | null> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      item_id: string;
      mastery_state: string;
      origin: string;
      kind: string;
      text: string;
      source: string;
    }>(
      `select li.id as item_id, li.mastery_state, li.origin, c.kind, c.text, c.source
         from content.captures cap
         join learner.learner_items li on li.id = cap.learner_item_id
         join learner.contexts c on c.learner_item_id = li.id and c.source = cap.id::text
        where cap.id = $1 and cap.learner_id = $2
        limit 1`,
      [captureId, userId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      itemId: row.item_id,
      masteryState: row.mastery_state,
      origin: row.origin,
      contextKind: row.kind,
      contextText: row.text,
      contextSource: row.source,
    };
  });
}
