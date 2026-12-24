import 'dotenv/config';
import pg from 'pg';
import {
  newFsrsCard,
  reviewFsrsCard,
  type StoredFsrsCard,
} from '../../../src/lib/shared/fsrs/scheduling';

/**
 * Helpers de BD para H-203/H-204 (práctica y sesión diaria).
 *
 * Usa `DATABASE_URL` (base de la app en local/CI). Solo manipula learners e2e
 * propios (`e2e-…@example.test`): prepara estados/vencimientos de sus
 * `learner_items` para que la sesión muestre las actividades que queremos
 * (Multiple Choice/Drag, Fill in the Blanks, Write it from the definition y un
 * ítem que sube de estado), y lee `learner.attempts`/`learner.review_logs`.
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

async function userIdFor(client: pg.Client, email: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'select id from identity.users where lower(email) = lower($1)',
    [email],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`No existe el usuario e2e ${email}`);
  return id;
}

export interface StoredCard {
  cardId?: string;
  dueAt: string;
  lastReviewAt: string | null;
  [key: string]: unknown;
}

export interface LearnerItemDb {
  itemId: string;
  senseId: string;
  cardId: string;
  rank: number;
  sense: number;
  masteryState: string;
  advanceDays: string[];
  consecutiveAgain: unknown;
  receptiveFsrs: StoredCard | null;
  productiveFsrs: StoredCard | null;
}

export function cardIdFor(rank: number, sense: number): string {
  return `PHV-${String(rank).padStart(3, '0')}-${sense}`;
}

/** Ítems del learner con su `cardId` C-08 (rank/sense → PHV-xxx-y), por rango/sense. */
export async function fetchLearnerItemsDb(email: string): Promise<LearnerItemDb[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      item_id: string;
      sense_id: string;
      source_rank: number;
      source_sense_no: number;
      mastery_state: string;
      advance_days: string[];
      consecutive_again: unknown;
      receptive_fsrs: StoredCard | null;
      productive_fsrs: StoredCard | null;
    }>(
      `select li.id as item_id, li.sense_id, ls.source_rank, ls.source_sense_no,
              li.mastery_state, li.advance_days, li.consecutive_again,
              li.receptive_fsrs, li.productive_fsrs
         from learner.learner_items li
         join content.lexical_senses ls on ls.id = li.sense_id
        where li.learner_id = $1
        order by ls.source_rank, ls.source_sense_no`,
      [userId],
    );
    return rows.map((row) => ({
      itemId: row.item_id,
      senseId: row.sense_id,
      cardId: cardIdFor(row.source_rank, row.source_sense_no),
      rank: row.source_rank,
      sense: row.source_sense_no,
      masteryState: row.mastery_state,
      advanceDays: row.advance_days,
      consecutiveAgain: row.consecutive_again,
      receptiveFsrs: row.receptive_fsrs,
      productiveFsrs: row.productive_fsrs,
    }));
  });
}

/** Día local (America/Bogota) de una fecha, en formato YYYY-MM-DD. */
export function localDayInBogota(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface SeededPracticeStates {
  /** Ítem `recognized` con avance de ayer: un acierto de cued_recall hoy lo sube a produced_cued. */
  stateUp: LearnerItemDb;
  /** Dos ítems `noticed` con la receptiva vencida (Multiple Choice / Drag the Words). */
  noticed: LearnerItemDb[];
  /** Ítem `produced_free` con la productiva vencida (Write it from the definition). */
  producedFree: LearnerItemDb;
  /** Resto de ítems `recognized` con la productiva vencida (Fill in the Blanks). */
  filling: LearnerItemDb[];
}

function dueIso(hoursFromNow: number): string {
  return new Date(Date.now() + hoursFromNow * 3600_000).toISOString();
}

/**
 * Tarjeta revisada con `good` en `reviewedAt` y vencida en `dueAt` (fuzz off,
 * como en los tests): `cardRetrievability` usa `lastReviewAt`/`stability`, así
 * que la antigüedad del repaso ordena la cola de hoy.
 */
async function reviewedCard(
  cardId: string,
  reviewedAt: Date,
  dueAt: string,
): Promise<StoredFsrsCard> {
  const fresh = await newFsrsCard(reviewedAt, { enableFuzz: false, cardId });
  const reviewed = await reviewFsrsCard(fresh, 'good', reviewedAt, { enableFuzz: false });
  return { ...reviewed, dueAt };
}

/**
 * Prepara los estados/vencimientos de los 13 ítems reconocidos de H-106 para
 * que la sesión de hoy incluya las 4 actividades, un ítem que suba de estado
 * hoy (RN-61/RN-62) y el intercalado de los dos `noticed`. Solo toca los ítems
 * de este learner:
 * - items[0] `recognized`, advance_days = {ayer}, productiva revisada hace 2
 *   días y vencida: un acierto de cued_recall hoy lo sube a produced_cued;
 * - items[1], items[2] `noticed` (sin productiva), receptiva revisada hace 20
 *   días (retrievability más baja → primeros turnos, Drag y MC intercalados);
 * - items[3] `produced_free`, productiva revisada hace 2 días y vencida (Write);
 * - resto `recognized`, productiva revisada hace 2 días y vencida (Fill).
 * La receptiva de los ítems con productiva queda vencida más tarde para que la
 * actividad sea de la pista productiva. `createdAt` de los noticed es más
 * antiguo para desempatar si la retrievability coincidiera.
 */
export async function seedPracticeStates(email: string): Promise<SeededPracticeStates> {
  // H-205 PR3: el bundle offline (o la cola) puede haber sembrado `captured`
  // antes; se ignoran para preparar los 13 repasos de H-106 (no tienen tarjetas
  // FSRS y pasarlos a `recognized` violaría learner_items_receptive_required).
  const items = (await fetchLearnerItemsDb(email)).filter(
    (item) => item.masteryState !== 'captured',
  );
  if (items.length < 6) {
    throw new Error(`Se esperaban al menos 6 ítems reconocidos de H-106; hay ${items.length}`);
  }
  const [stateUp, noticedA, noticedB, producedFree, ...rest] = items;
  if (!stateUp || !noticedA || !noticedB || !producedFree) {
    throw new Error('No hay suficientes ítems para preparar los estados de práctica');
  }
  const now = Date.now();
  const yesterday = localDayInBogota(new Date(now - 24 * 3600_000));
  const oldReview = new Date(now - 20 * 24 * 3600_000);
  const recentReview = new Date(now - 2 * 24 * 3600_000);
  const noticedCreatedAt = new Date(now - 25 * 24 * 3600_000);

  const noticedCards = await Promise.all(
    [noticedA, noticedB].map((item, index) =>
      reviewedCard(`${item.itemId}:receptive`, oldReview, dueIso(-2.5 + index * 0.3)),
    ),
  );
  const stateUpCard = await reviewedCard(
    `${stateUp.itemId}:productive`,
    recentReview,
    dueIso(-3),
  );
  const producedFreeCard = await reviewedCard(
    `${producedFree.itemId}:productive`,
    recentReview,
    dueIso(-2),
  );
  const restCards = await Promise.all(
    rest.map((item) =>
      reviewedCard(`${item.itemId}:productive`, recentReview, dueIso(-1)),
    ),
  );

  await withClient(async (client) => {
    const userId = await userIdFor(client, email);

    // 1) recognized con avance de ayer y productiva vencida (sube a produced_cued hoy).
    await client.query(
      `update learner.learner_items
          set mastery_state = 'recognized',
              advance_days = array[$2::date],
              consecutive_again = '{"receptive":0,"productive":0}'::jsonb,
              receptive_fsrs = jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($3::text)),
              productive_fsrs = $4::jsonb
        where id = $1 and learner_id = $5`,
      [stateUp.itemId, yesterday, dueIso(48), JSON.stringify(stateUpCard), userId],
    );

    // 2) noticed (receptiva antigua y vencida, sin productiva): Drag / Multiple Choice.
    for (const [index, item] of [noticedA, noticedB].entries()) {
      await client.query(
        `update learner.learner_items
            set mastery_state = 'noticed',
                advance_days = '{}'::date[],
                consecutive_again = '{"receptive":0,"productive":0}'::jsonb,
                productive_fsrs = null,
                receptive_fsrs = $2::jsonb,
                created_at = $3::timestamptz
          where id = $1 and learner_id = $4`,
        [
          item.itemId,
          JSON.stringify(noticedCards[index]),
          noticedCreatedAt.toISOString(),
          userId,
        ],
      );
    }

    // 3) produced_free con productiva vencida: Write it from the definition.
    await client.query(
      `update learner.learner_items
          set mastery_state = 'produced_free',
              advance_days = '{}'::date[],
              consecutive_again = '{"receptive":0,"productive":0}'::jsonb,
              receptive_fsrs = jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($2::text)),
              productive_fsrs = $3::jsonb
        where id = $1 and learner_id = $4`,
      [producedFree.itemId, dueIso(48), JSON.stringify(producedFreeCard), userId],
    );

    // 4) resto: recognized con productiva vencida (Fill in the Blanks).
    for (const [index, item] of rest.entries()) {
      await client.query(
        `update learner.learner_items
            set mastery_state = 'recognized',
                advance_days = '{}'::date[],
                consecutive_again = '{"receptive":0,"productive":0}'::jsonb,
                receptive_fsrs = jsonb_set(receptive_fsrs, '{dueAt}', to_jsonb($2::text)),
                productive_fsrs = $3::jsonb
          where id = $1 and learner_id = $4`,
        [item.itemId, dueIso(48), JSON.stringify(restCards[index]), userId],
      );
    }
  });

  return {
    stateUp,
    noticed: [noticedA, noticedB],
    producedFree,
    filling: rest,
  };
}

export interface AttemptRowDb {
  id: string;
  learnerItemId: string | null;
  activityType: string;
  family: string | null;
  track: string | null;
  examPart: string;
  response: unknown;
  result: Record<string, unknown> | null;
  occurredAt: string;
  serverSeq: string;
}

export interface ReviewLogRowDb {
  attemptId: string;
  learnerItemId: string;
  track: string;
  grade: string;
  stateBefore: string;
  stateAfter: string;
  fsrsBefore: unknown;
  fsrsAfter: unknown;
  mappingVersion: string;
  paramsVersion: string;
  fsrsLibVersion: string;
  reviewedAt: string;
}

export async function fetchAttemptsDb(email: string): Promise<AttemptRowDb[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      id: string;
      learner_item_id: string | null;
      activity_type: string;
      family: string | null;
      track: string | null;
      exam_part: string;
      response: unknown;
      result: Record<string, unknown> | null;
      occurred_at: Date;
      server_seq: string;
    }>(
      `select id, learner_item_id, activity_type, family, track, exam_part, response, result,
              occurred_at, server_seq::text as server_seq
         from learner.attempts
        where learner_id = $1
        order by occurred_at, server_seq`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      learnerItemId: row.learner_item_id,
      activityType: row.activity_type,
      family: row.family,
      track: row.track,
      examPart: row.exam_part,
      response: row.response,
      result: row.result,
      occurredAt: row.occurred_at.toISOString(),
      serverSeq: row.server_seq,
    }));
  });
}

/** Fila(s) de la sesión de práctica del learner (esquema de `planning.practice_sessions`). */
export async function fetchPracticeSessionsDb(
  email: string,
): Promise<Array<Record<string, unknown>>> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<Record<string, unknown>>(
      'select * from planning.practice_sessions where learner_id = $1 order by started_at desc',
      [userId],
    );
    return rows;
  });
}

/**
 * Retrocede `started_at` de la sesión de práctica más reciente para simular el
 * paso del tiempo (RN-03) sin esperar minutos reales. Solo en la BD de tests:
 * el servidor calcula `elapsedSeconds = now - started_at`, `capSeconds =
 * 1,2 × T`, y a partir de T ofrece terminar.
 */
export async function rewindPracticeSession(email: string, secondsAgo: number): Promise<void> {
  const today = localDayInBogota(new Date());
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const result = await client.query(
      `update planning.practice_sessions
          set started_at = now() - make_interval(secs => $3)
        where learner_id = $1 and local_day = $2`,
      [userId, today, secondsAgo],
    );
    if (result.rowCount === 0) {
      throw new Error(`No hay sesión de práctica de hoy (${today}) para ${email}`);
    }
  });
}

export async function fetchReviewLogsDb(email: string): Promise<ReviewLogRowDb[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{
      attempt_id: string;
      learner_item_id: string;
      track: string;
      grade: string;
      state_before: string;
      state_after: string;
      fsrs_before: unknown;
      fsrs_after: unknown;
      mapping_version: string;
      params_version: string;
      fsrs_lib_version: string;
      reviewed_at: Date;
    }>(
      `select rl.attempt_id, rl.learner_item_id, rl.track, rl.grade,
              rl.state_before, rl.state_after, rl.fsrs_before, rl.fsrs_after,
              rl.mapping_version, rl.params_version, rl.fsrs_lib_version, rl.reviewed_at
         from learner.review_logs rl
         join learner.attempts a on a.id = rl.attempt_id
        where a.learner_id = $1
        order by rl.reviewed_at, a.server_seq`,
      [userId],
    );
    return rows.map((row) => ({
      attemptId: row.attempt_id,
      learnerItemId: row.learner_item_id,
      track: row.track,
      grade: row.grade,
      stateBefore: row.state_before,
      stateAfter: row.state_after,
      fsrsBefore: row.fsrs_before,
      fsrsAfter: row.fsrs_after,
      mappingVersion: row.mapping_version,
      paramsVersion: row.params_version,
      fsrsLibVersion: row.fsrs_lib_version,
      reviewedAt: row.reviewed_at.toISOString(),
    }));
  });
}
