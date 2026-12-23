import { spawnSync } from 'node:child_process';
import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Comprobaciones de BD para los e2e de la evaluación inicial.
 *
 * Usa `DATABASE_URL` (la base de la app en local/CI). Nunca se llama en el humo
 * contra producción (`E2E_BASE_URL`/`PROD_URL`): allí no hay BD accesible.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function isExternalTarget(): boolean {
  return Boolean(process.env.E2E_BASE_URL || process.env.PROD_URL);
}

function databaseUrl(): string | null {
  return process.env.DATABASE_URL ?? null;
}

/**
 * H-106 siembra `LearnerItem` recognized al completar PHaVE, lo que exige la
 * lista PHaVE importada en la BD de la app. Si falta (p. ej. un entorno recién
 * migrado), ejecuta `pnpm content:import phave` (idempotente). En CI el job
 * también lo hace explícitamente tras las migraciones.
 */
export async function ensurePhaveImported(): Promise<void> {
  if (isExternalTarget()) return;
  const url = databaseUrl();
  if (!url) return;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ count: string }>(
      `select count(*)::text as count
         from content.lexical_senses
        where source_list_id = 'phave-list-2014'`,
    );
    if (Number(rows[0]?.count ?? 0) === 288) return;

    const command = process.platform === 'win32' ? 'pnpm content:import phave' : 'pnpm';
    const args = process.platform === 'win32' ? [] : ['content:import', 'phave'];
    const result = spawnSync(command, args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      timeout: 120_000,
      env: { ...process.env, DATABASE_URL: url },
    });
    if (result.status !== 0) {
      throw new Error(
        `No se pudo importar PHaVE para los e2e (falta en la BD de la app).\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
      );
    }
  } finally {
    await client.end();
  }
}

export interface PlacementOutcome {
  learnerItemsRecognized: number;
  learnerItemsWithBothCards: number;
  sessionStatus: string | null;
  result: {
    vocabulary?: {
      unreliable?: boolean;
      range?: { lo?: number; hi?: number };
    };
    phave?: {
      initialBand?: number;
      recognizedCount?: number;
    };
    stage1?: Stage1Result;
  } | null;
}

export interface Stage1SectionResult {
  correctItems?: number;
  totalItems?: number;
  marksEarned?: number;
  marksPossible?: number;
}

export interface Stage1Result {
  answers?: Record<
    string,
    { answer?: string; correct?: boolean; examPart?: string; subskill?: string }
  >;
  correct?: number;
  total?: number;
  route?: 'easy' | 'hard';
  sections?: { reading?: Stage1SectionResult; use_of_english?: Stage1SectionResult };
  completedAt?: string;
}

export interface Stage1Outcome {
  sessionStatus: string | null;
  stage2Route: 'easy' | 'hard' | null;
  completedAt: string | null;
  stage1: Stage1Result | null;
}

/** Estado persistido de H-107 (etapa 1) para el aprendiz con ese correo. */
export async function fetchStage1Outcome(email: string): Promise<Stage1Outcome> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{
      status: string;
      stage2_route: 'easy' | 'hard' | null;
      completed_at: Date | null;
      result: { stage1?: Stage1Result } | null;
    }>(
      `select ps.status, ps.stage2_route, ps.completed_at, ps.result
         from assessment.placement_sessions ps
         join identity.users u on u.id = ps.learner_id
        where lower(u.email) = lower($1) and ps.block = 1`,
      [email],
    );
    const row = rows[0];
    return {
      sessionStatus: row?.status ?? null,
      stage2Route: row?.stage2_route ?? null,
      completedAt: row?.completed_at ? row.completed_at.toISOString() : null,
      stage1: row?.result?.stage1 ?? null,
    };
  } finally {
    await client.end();
  }
}

export interface EstimateRow {
  skill: string;
  mean: number;
  lo: number;
  hi: number;
  sd: number;
  provisional: boolean;
  source: string;
  modelVersion: string;
  conversionVersion: string;
  evidenceCount: number;
  computedAt: string;
}

/** Estimación vigente (última por destreza) de `assessment.estimates`. */
export async function fetchEstimates(email: string): Promise<Record<string, EstimateRow>> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{
      skill: string;
      mean: string;
      lo: string;
      hi: string;
      sd: string;
      provisional: boolean;
      source: string;
      model_version: string;
      conversion_version: string;
      evidence_count: number;
      computed_at: Date;
    }>(
      `select e.skill, e.mean, e.lo, e.hi, e.sd, e.provisional, e.source,
              e.model_version, e.conversion_version, e.evidence_count, e.computed_at
         from assessment.estimates e
         join identity.users u on u.id = e.learner_id
        where lower(u.email) = lower($1)
        order by e.skill, e.computed_at desc, e.id`,
      [email],
    );
    const map: Record<string, EstimateRow> = {};
    for (const row of rows) {
      if (map[row.skill]) continue; // la primera por computed_at desc es la vigente
      map[row.skill] = {
        skill: row.skill,
        mean: Number(row.mean),
        lo: Number(row.lo),
        hi: Number(row.hi),
        sd: Number(row.sd),
        provisional: row.provisional,
        source: row.source,
        modelVersion: row.model_version,
        conversionVersion: row.conversion_version,
        evidenceCount: row.evidence_count,
        computedAt: row.computed_at.toISOString(),
      };
    }
    return map;
  } finally {
    await client.end();
  }
}

export interface ScoreObservationRow {
  skill: string;
  source: string;
  scaleScore: number;
  sd: number;
  raw: number | null;
  rawMax: number | null;
  occurredAt: string;
}

/** Observaciones de `assessment.score_observations` del aprendiz. */
export async function fetchScoreObservations(email: string): Promise<ScoreObservationRow[]> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{
      skill: string;
      source: string;
      scale_score: string;
      sd: string;
      raw: string | null;
      raw_max: string | null;
      occurred_at: Date;
    }>(
      `select o.skill, o.source, o.scale_score, o.sd, o.raw, o.raw_max, o.occurred_at
         from assessment.score_observations o
         join identity.users u on u.id = o.learner_id
        where lower(u.email) = lower($1)
        order by o.skill, o.source, o.occurred_at`,
      [email],
    );
    return rows.map((row) => ({
      skill: row.skill,
      source: row.source,
      scaleScore: Number(row.scale_score),
      sd: Number(row.sd),
      raw: row.raw === null ? null : Number(row.raw),
      rawMax: row.raw_max === null ? null : Number(row.raw_max),
      occurredAt: row.occurred_at.toISOString(),
    }));
  } finally {
    await client.end();
  }
}

export interface PlanSnapshotRow {
  id: string;
  weekStart: string;
  version: number;
  status: string;
  algorithmVersion: string;
  inputs: {
    phaveBand?: number;
    newItemsPerDay?: number;
    writingGenre?: string;
    profile?: { sessionTargetMinutes?: number; sessionsPerWeek?: number };
    [key: string]: unknown;
  };
  allocation: Record<string, number>;
  slots: Array<{
    slotKey?: string;
    weekStart?: string;
    date?: string | null;
    day?: number | null;
    skill?: string;
    kind?: string;
    minutes?: number;
    examPart?: number | null;
    guidedTask?: { title?: string; reflectionPrompt?: string } | null;
  }>;
  writingGenre: string;
  guardsApplied: Array<{ guard: string; applied: boolean; detail: string }>;
  explanations: string[];
  createdAt: string;
}

export interface PlanOutcome {
  snapshots: PlanSnapshotRow[];
  completions: Array<{
    slotKey: string;
    skill: string;
    kind: string;
    reflection: string;
    completedAt: string;
  }>;
}

/** PlanSnapshot(s) y tareas guiadas completadas (H-108) del aprendiz. */
export async function fetchPlanOutcome(email: string): Promise<PlanOutcome> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const user = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = user.rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);

    const snapshots = await client.query<{
      id: string;
      week_start: string;
      version: number;
      status: string;
      algorithm_version: string;
      inputs: PlanSnapshotRow['inputs'];
      allocation: Record<string, number>;
      slots: PlanSnapshotRow['slots'];
      writing_genre: string;
      guards_applied: PlanSnapshotRow['guardsApplied'];
      explanations: string[];
      created_at: Date;
    }>(
      `select id, to_char(week_start, 'YYYY-MM-DD') as week_start, version, status,
              algorithm_version, inputs, allocation, slots, writing_genre,
              guards_applied, explanations, created_at
         from planning.plan_snapshots
        where learner_id = $1
        order by week_start, version, created_at`,
      [userId],
    );
    const completions = await client.query<{
      slot_key: string;
      skill: string;
      kind: string;
      reflection: string;
      completed_at: Date;
    }>(
      `select slot_key, skill, kind, reflection, completed_at
         from planning.slot_completions
        where learner_id = $1
        order by completed_at`,
      [userId],
    );
    return {
      snapshots: snapshots.rows.map((row) => ({
        id: row.id,
        weekStart: row.week_start,
        version: row.version,
        status: row.status,
        algorithmVersion: row.algorithm_version,
        inputs: row.inputs,
        allocation: row.allocation,
        slots: row.slots,
        writingGenre: row.writing_genre,
        guardsApplied: row.guards_applied,
        explanations: row.explanations,
        createdAt: row.created_at.toISOString(),
      })),
      completions: completions.rows.map((row) => ({
        slotKey: row.slot_key,
        skill: row.skill,
        kind: row.kind,
        reflection: row.reflection,
        completedAt: row.completed_at.toISOString(),
      })),
    };
  } finally {
    await client.end();
  }
}

/** Estado persistido de H-106 para el aprendiz con ese correo. */
export async function fetchPlacementOutcome(email: string): Promise<PlacementOutcome> {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL no está definido para comprobar la BD de los e2e');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const user = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = user.rows[0]?.id;
    if (!userId) throw new Error(`No existe el usuario e2e ${email}`);

    const items = await client.query<{ recognized: string; both_cards: string }>(
      `select count(*) filter (where mastery_state = 'recognized' and origin = 'placement')::text as recognized,
              count(*) filter (
                where mastery_state = 'recognized' and origin = 'placement'
                  and receptive_fsrs is not null and productive_fsrs is not null
              )::text as both_cards
         from learner.learner_items
        where learner_id = $1`,
      [userId],
    );
    const session = await client.query<{
      status: string;
      result: PlacementOutcome['result'];
    }>(
      `select status, result
         from assessment.placement_sessions
        where learner_id = $1 and block = 1`,
      [userId],
    );
    return {
      learnerItemsRecognized: Number(items.rows[0]?.recognized ?? 0),
      learnerItemsWithBothCards: Number(items.rows[0]?.both_cards ?? 0),
      sessionStatus: session.rows[0]?.status ?? null,
      result: session.rows[0]?.result ?? null,
    };
  } finally {
    await client.end();
  }
}
