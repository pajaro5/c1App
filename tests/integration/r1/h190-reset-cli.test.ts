/**
 * #190 · CLI `pnpm learner:reset <correo>` (task-22, infra-dev).
 *
 * Cubre el contrato del script y su integración real contra la base de tests:
 * - parseo de argumentos, ayuda y flag `ALLOW_LEARNER_RESET` (solo `true`);
 * - confirmación por stdin (`--yes` o `yes`/`y`; cualquier otra cosa/EOF cancela);
 * - códigos de salida 0/1/2/3/4/5 y mensajes sin eco del correo ni PII;
 * - reset real con `--yes`: borra las 8 tablas del aprendiz elegido, conserva
 *   cuenta/rol/invitación/sesión/contenido, no toca a otro aprendiz, audita
 *   `learner.progress_reset` sin PII y es idempotente.
 *
 * No duplica la lógica del orquestador (auth-dev): el script solo la invoca.
 * Usa aprendices de prueba `h190-…@example.test` y limpia lo creado al final.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CANCELLED_MESSAGE,
  EXIT_CODES,
  FLAG_OFF_MESSAGE,
  INTERNAL_ERROR_MESSAGE,
  NOT_FOUND_MESSAGE,
  NOT_LEARNER_MESSAGE,
  adaptOrchestratorOutcome,
  normalizeDeletedByTable,
  parseArgs,
  runLearnerResetCli,
  type CliRuntime,
  type LearnerResetOutcome,
  type ResetByEmail
} from '../../../scripts/learner-reset';
import {
  acquireR1Lock,
  closeR1Pool,
  countRows,
  pool,
  REPO_ROOT,
  runPnpm,
  testDatabaseUrl
} from './helpers';

/* -------------------------------------------------------------------------- */
/* Utilidades de los tests sin BD (IO y runtime falsos)                       */
/* -------------------------------------------------------------------------- */

interface Sink {
  text: string;
  write(chunk: unknown): boolean;
}

function makeSink(): Sink {
  return {
    text: '',
    write(chunk: unknown) {
      this.text += String(chunk);
      return true;
    }
  };
}

function makeIo(
  argv: string[],
  env: NodeJS.ProcessEnv,
  stdin: NodeJS.ReadableStream = Readable.from([])
) {
  const stdout = makeSink();
  const stderr = makeSink();
  return {
    io: {
      argv,
      env,
      stdin,
      stdout,
      stderr
    },
    stdout,
    stderr
  };
}

function runtimeFor(handler: ResetByEmail) {
  const state = { created: 0, closed: 0 };
  const runtime: CliRuntime = {
    async createReset() {
      state.created += 1;
      return handler;
    },
    async close() {
      state.closed += 1;
    }
  };
  return { runtime, state };
}

const SUCCESS_OUTCOME: LearnerResetOutcome = {
  status: 'reset',
  learnerId: '00000000-0000-0000-0000-000000000001',
  deletedByTable: {
    'assessment.estimates': 2,
    'learner.profiles': 1
  },
  total: 3,
  auditAction: 'learner.progress_reset'
};

const EMAIL = 'learner.private@example.test';

describe('#190 · CLI learner:reset (lógica, sin BD)', () => {
  it('parsea argumentos: un correo, --yes/-y, --help/-h y errores de uso', () => {
    expect(parseArgs([])).toEqual({ kind: 'error', message: 'falta el correo del aprendiz' });
    expect(parseArgs(['--yes'])).toEqual({ kind: 'error', message: 'falta el correo del aprendiz' });
    expect(parseArgs(['a@b.test'])).toEqual({ kind: 'run', email: 'a@b.test', yes: false });
    expect(parseArgs(['a@b.test', '--yes'])).toEqual({ kind: 'run', email: 'a@b.test', yes: true });
    expect(parseArgs(['-y', ' a@b.test '])).toEqual({ kind: 'run', email: 'a@b.test', yes: true });
    expect(parseArgs(['a@b.test', 'b@c.test'])).toEqual({
      kind: 'error',
      message: 'solo se admite un correo'
    });
    expect(parseArgs(['--nope', 'a@b.test'])).toEqual({
      kind: 'error',
      message: 'opción desconocida: --nope'
    });
    expect(parseArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseArgs(['-h'])).toEqual({ kind: 'help' });
  });

  it('--help sale 0 con la ayuda y sin crear el orquestador', async () => {
    const { io, stdout, stderr } = makeIo(['--help'], {});
    const { runtime, state } = runtimeFor(async () => SUCCESS_OUTCOME);
    const code = await runLearnerResetCli(io, runtime);
    expect(code).toBe(EXIT_CODES.OK);
    expect(stdout.text).toContain('Uso: pnpm learner:reset <correo> [--yes|-y]');
    expect(stdout.text).toContain('ALLOW_LEARNER_RESET=true');
    expect(stderr.text).toBe('');
    expect(state.created).toBe(0);
  });

  it('errores de uso: salida 2, ayuda en stderr y no crea el orquestador', async () => {
    for (const argv of [[], ['a@b.test', 'b@c.test'], ['--nope', 'a@b.test'], ['--yes']]) {
      const { io, stdout, stderr } = makeIo(argv, { ALLOW_LEARNER_RESET: 'true' });
      const { runtime, state } = runtimeFor(async () => SUCCESS_OUTCOME);
      const code = await runLearnerResetCli(io, runtime);
      expect(code).toBe(EXIT_CODES.USAGE);
      expect(stdout.text).toBe('');
      expect(stderr.text).toContain('learner:reset:');
      expect(stderr.text).toContain('Uso: pnpm learner:reset');
      expect(state.created).toBe(0);
    }
  });

  it('flag: solo true (trim, sin distinguir mayúsculas) activa el reset; el resto sale 2 sin tocar la BD', async () => {
    let calls = 0;
    const handler: ResetByEmail = async () => {
      calls += 1;
      return SUCCESS_OUTCOME;
    };
    for (const value of [undefined, '', 'false', '0', '1', 'yes', 'no', 'enabled']) {
      const env: NodeJS.ProcessEnv = value === undefined ? {} : { ALLOW_LEARNER_RESET: value };
      const { io, stdout, stderr } = makeIo([EMAIL, '--yes'], env);
      const { runtime, state } = runtimeFor(handler);
      const code = await runLearnerResetCli(io, runtime);
      expect(code, `valor ${JSON.stringify(value)}`).toBe(EXIT_CODES.USAGE);
      expect(stderr.text).toContain(FLAG_OFF_MESSAGE);
      expect(stdout.text).toBe('');
      expect(stderr.text).not.toContain(EMAIL);
      expect(state.created).toBe(0);
      expect(calls).toBe(0);
    }
    for (const value of ['true', 'TRUE', ' true ']) {
      const { io, stdout } = makeIo([EMAIL, '--yes'], { ALLOW_LEARNER_RESET: value });
      const { runtime, state } = runtimeFor(handler);
      const code = await runLearnerResetCli(io, runtime);
      expect(code, `valor ${JSON.stringify(value)}`).toBe(EXIT_CODES.OK);
      expect(stdout.text).toContain('learner:reset: OK');
      expect(state.created).toBe(1);
    }
    expect(calls).toBe(3);
  });

  it('sin --yes pide confirmación por stdin; "no"/EOF cancela (5) y "yes"/"y" continúa', async () => {
    let calls = 0;
    let lastEmail = '';
    const handler: ResetByEmail = async (email) => {
      calls += 1;
      lastEmail = email;
      return SUCCESS_OUTCOME;
    };

    for (const input of ['no\n', '\n', 'yep\n', '']) {
      const { io, stdout, stderr } = makeIo(
        [EMAIL],
        { ALLOW_LEARNER_RESET: 'true' },
        Readable.from(input === '' ? [] : [input])
      );
      const { runtime, state } = runtimeFor(handler);
      const code = await runLearnerResetCli(io, runtime);
      expect(code, `entrada ${JSON.stringify(input)}`).toBe(EXIT_CODES.CANCELLED);
      expect(stdout.text).toBe('');
      expect(stderr.text).toContain(CANCELLED_MESSAGE);
      expect(stderr.text).toContain('Escribe "yes" para continuar');
      expect(stderr.text).not.toContain(EMAIL);
      expect(state.created).toBe(0);
    }
    expect(calls).toBe(0);

    for (const input of ['yes\n', 'y\n', ' YES \n']) {
      const { io, stdout } = makeIo(
        [EMAIL],
        { ALLOW_LEARNER_RESET: 'true' },
        Readable.from([input])
      );
      const { runtime } = runtimeFor(handler);
      const code = await runLearnerResetCli(io, runtime);
      expect(code, `entrada ${JSON.stringify(input)}`).toBe(EXIT_CODES.OK);
      expect(stdout.text).toContain('learner:reset: OK');
      expect(lastEmail).toBe(EMAIL);
    }
    expect(calls).toBe(3);
  });

  it('mapea los estados del orquestador a códigos y mensajes sin imprimir el correo', async () => {
    const cases: Array<{
      outcome: LearnerResetOutcome;
      code: number;
      stderr?: string;
      stdout?: string;
      stderrNot?: string;
    }> = [
      { outcome: { status: 'not_found' }, code: EXIT_CODES.NOT_FOUND, stderr: NOT_FOUND_MESSAGE },
      { outcome: { status: 'not_learner' }, code: EXIT_CODES.NOT_LEARNER, stderr: NOT_LEARNER_MESSAGE },
      { outcome: { status: 'disabled' }, code: EXIT_CODES.USAGE, stderr: FLAG_OFF_MESSAGE },
      { outcome: SUCCESS_OUTCOME, code: EXIT_CODES.OK, stdout: 'learner:reset: OK' }
    ];
    for (const testCase of cases) {
      const { io, stdout, stderr } = makeIo([EMAIL, '--yes'], { ALLOW_LEARNER_RESET: 'true' });
      const { runtime } = runtimeFor(async () => testCase.outcome);
      const code = await runLearnerResetCli(io, runtime);
      expect(code).toBe(testCase.code);
      if (testCase.stderr) expect(stderr.text).toContain(testCase.stderr);
      if (testCase.stdout) expect(stdout.text).toContain(testCase.stdout);
      if (testCase.code !== EXIT_CODES.OK) expect(stdout.text).toBe('');
      expect(stdout.text).not.toContain(EMAIL);
      expect(stderr.text).not.toContain(EMAIL);
    }
  });

  it('el resumen lista filas por tabla, total y auditoría; plurales correctos', async () => {
    const { io, stdout } = makeIo([EMAIL, '--yes'], { ALLOW_LEARNER_RESET: 'true' });
    const { runtime } = runtimeFor(async () => SUCCESS_OUTCOME);
    const code = await runLearnerResetCli(io, runtime);
    expect(code).toBe(EXIT_CODES.OK);
    expect(stdout.text).toBe(
      [
        'learner:reset: OK',
        '  assessment.estimates: 2 filas',
        '  learner.profiles: 1 fila',
        '  total: 3 filas borradas',
        '  auditoría: registrada (learner.progress_reset)',
        ''
      ].join('\n')
    );
  });

  it('errores del orquestador: LearnerResetUnavailableError → 2; otro error → 1; mensaje genérico sin PII', async () => {
    {
      const { io, stderr } = makeIo([EMAIL, '--yes'], { ALLOW_LEARNER_RESET: 'true' });
      const disabled: ResetByEmail = async () => {
        const error = new Error('El reset de progreso está desactivado (ALLOW_LEARNER_RESET).');
        error.name = 'LearnerResetUnavailableError';
        throw error;
      };
      const { runtime } = runtimeFor(disabled);
      const code = await runLearnerResetCli(io, runtime);
      expect(code).toBe(EXIT_CODES.USAGE);
      expect(stderr.text).toContain(FLAG_OFF_MESSAGE);
      expect(stderr.text).not.toContain(EMAIL);
    }
    {
      const { io, stdout, stderr } = makeIo([EMAIL, '--yes'], { ALLOW_LEARNER_RESET: 'true' });
      const broken: ResetByEmail = async () => {
        throw new Error(`fallo de BD para ${EMAIL}`);
      };
      const { runtime } = runtimeFor(broken);
      const code = await runLearnerResetCli(io, runtime);
      expect(code).toBe(EXIT_CODES.ERROR);
      expect(stdout.text).toBe('');
      expect(stderr.text).toContain(INTERNAL_ERROR_MESSAGE);
      expect(stderr.text).not.toContain(EMAIL);
      expect(stderr.text).not.toContain('fallo de BD');
    }
  });

  it('normaliza los recuentos a schema.tabla y adapta el resultado del orquestador', () => {
    expect(
      normalizeDeletedByTable({
        placement_sessions: 2,
        estimates: 1,
        score_observations: 3,
        learner_items: 4,
        profiles: 1,
        plan_snapshots: 1,
        plan_adjustments: 2,
        slot_completions: 3,
        'otro.esquema': 5,
        ignorado: 'x'
      })
    ).toEqual({
      'assessment.placement_sessions': 2,
      'assessment.estimates': 1,
      'assessment.score_observations': 3,
      'learner.learner_items': 4,
      'learner.profiles': 1,
      'planning.plan_snapshots': 1,
      'planning.plan_adjustments': 2,
      'planning.slot_completions': 3,
      'otro.esquema': 5
    });
    expect(normalizeDeletedByTable(null)).toEqual({});
    expect(
      adaptOrchestratorOutcome({
        status: 'reset',
        learnerId: 'id-interno',
        source: 'cli',
        actorId: null,
        deleted: { placement_sessions: 1, profiles: 2 },
        total: 3,
        auditAction: 'learner.progress_reset',
        auditId: null
      })
    ).toEqual({
      status: 'reset',
      learnerId: 'id-interno',
      deletedByTable: { 'assessment.placement_sessions': 1, 'learner.profiles': 2 },
      total: 3,
      auditAction: 'learner.progress_reset'
    });
    expect(adaptOrchestratorOutcome({ status: 'not_found' })).toEqual({ status: 'not_found' });
    expect(adaptOrchestratorOutcome({ status: 'not_learner' })).toEqual({ status: 'not_learner' });
    expect(adaptOrchestratorOutcome({ status: 'disabled' })).toEqual({ status: 'disabled' });
    expect(() => adaptOrchestratorOutcome({ status: 'raro' })).toThrow();
  });
});

/* -------------------------------------------------------------------------- */
/* Integración real: subprocess `pnpm learner:reset` contra TEST_DATABASE_URL  */
/* -------------------------------------------------------------------------- */

const RUN = randomUUID().slice(0, 8);
const PROGRESS_TABLES = [
  'assessment.placement_sessions',
  'assessment.estimates',
  'assessment.score_observations',
  'learner.learner_items',
  'learner.profiles',
  'planning.plan_snapshots',
  'planning.plan_adjustments',
  'planning.slot_completions'
] as const;

const createdUserIds: string[] = [];
let baselineAuditIds: string[] = [];
let senseId = '';
let releaseId = '';

function quoteArg(arg: string): string {
  return /\s/.test(arg) ? `"${arg}"` : arg;
}

/** Ejecuta el comando real de package.json con entorno controlado y stdin opcional. */
function runReset(
  args: string[],
  options: { allow?: string; input?: string; env?: Record<string, string> } = {}
) {
  // `--silent`: evita que pnpm imprima `$ tsx scripts/learner-reset.ts <correo> …`
  // (eco de pnpm con los argumentos). El script no imprime el correo; en un uso
  // real con PII se recomienda `pnpm --silent learner:reset …`.
  const command = ['pnpm', '--silent', 'learner:reset', ...args.map(quoteArg)].join(' ');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
    TEST_DATABASE_URL: testDatabaseUrl,
    ALLOW_LEARNER_RESET: options.allow ?? 'true',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    ...(options.env ?? {})
  };
  const result = spawnSync(command, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 120_000,
    shell: true,
    input: options.input ?? '',
    env
  });
  if (result.error) throw result.error;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  return { status: result.status, stdout, stderr, output: `${stdout}\n${stderr}` };
}

function uniqueEmail(tag: string): string {
  return `h190-${tag}-${RUN}-${randomUUID().slice(0, 6)}@example.test`;
}

async function createUser(email: string, role: 'learner' | 'admin' | null = 'learner') {
  const id = randomUUID();
  await pool.query('insert into identity.users (id, email, display_name) values ($1, $2, $3)', [
    id,
    email,
    'H190 Test User'
  ]);
  if (role) {
    await pool.query('insert into identity.user_roles (user_id, role) values ($1, $2)', [id, role]);
  }
  createdUserIds.push(id);
  return id;
}

async function addInvitationAndSession(userId: string, email: string) {
  await pool.query(
    `insert into identity.invitations (id, email, role, status, expires_at, accepted_user_id)
     values ($1, $2, 'learner', 'accepted', now() + interval '7 days', $3)`,
    [randomUUID(), email, userId]
  );
  await pool.query(
    `insert into identity.sessions (session_token, user_id, expires)
     values ($1, $2, now() + interval '1 day')`,
    [`h190-session-${randomUUID()}`, userId]
  );
}

/** Inserta una fila en cada una de las 8 tablas de progreso del aprendiz (8 filas). */
async function seedProgress(learnerId: string) {
  await pool.query('insert into learner.profiles (learner_id) values ($1)', [learnerId]);
  await pool.query(
    `insert into learner.learner_items (id, learner_id, sense_id, mastery_state, origin)
     values ($1, $2, $3, 'captured', 'placement')`,
    [randomUUID(), learnerId, senseId]
  );
  await pool.query(
    `insert into assessment.placement_sessions (id, learner_id, block, status, content_release_id, started_at)
     values ($1, $2, 1, 'in_progress', $3, now())`,
    [randomUUID(), learnerId, releaseId]
  );
  await pool.query(
    `insert into assessment.estimates
       (id, learner_id, skill, mean, lo, hi, provisional, source, model_version, computed_at)
     values ($1, $2, 'reading', 150, 140, 160, true, 'self_assessment', 'estimate-v1', now())`,
    [randomUUID(), learnerId]
  );
  await pool.query(
    `insert into assessment.score_observations
       (id, learner_id, skill, source, scale_score, sd, conversion_version, occurred_at, recorded_at)
     values ($1, $2, 'reading', 'self_assessment', 150, 11, 'conversion-v1', now(), now())`,
    [randomUUID(), learnerId]
  );
  const snapshotId = randomUUID();
  await pool.query(
    `insert into planning.plan_snapshots
       (id, learner_id, week_start, version, status, algorithm_version, inputs, allocation, slots,
        writing_genre, guards_applied, explanations)
     values ($1, $2, '2027-01-04', 1, 'provisional', 'plan-v1', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb,
             'essay', '{}'::jsonb, '{}'::jsonb)`,
    [snapshotId, learnerId]
  );
  await pool.query(
    `insert into planning.plan_adjustments
       (id, learner_id, author_kind, kind, params, reason, valid_from, status)
     values ($1, $2, 'learner', 'pace', '{}'::jsonb, 'motivo de prueba', '2027-01-04', 'active')`,
    [randomUUID(), learnerId]
  );
  await pool.query(
    `insert into planning.slot_completions
       (id, learner_id, plan_snapshot_id, slot_key, skill, kind, reflection)
     values ($1, $2, $3, 'reading-1', 'reading', 'self_reported', 'test reflection')`,
    [randomUUID(), learnerId, snapshotId]
  );
}

async function progressCounts(learnerId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of PROGRESS_TABLES) {
    counts[table] = await countRows(`select count(*) from ${table} where learner_id = $1`, [learnerId]);
  }
  return counts;
}

const ZERO_COUNTS = Object.fromEntries(PROGRESS_TABLES.map((table) => [table, 0]));
const ONE_EACH = Object.fromEntries(PROGRESS_TABLES.map((table) => [table, 1]));

describe('#190 · CLI learner:reset (integración real contra c1_test)', () => {
  beforeAll(async () => {
    await acquireR1Lock();
    // La tabla de acepciones y una release son FK de learner_items/placement_sessions.
    if ((await countRows('select count(*) from content.lexical_senses')) === 0) {
      const imported = runPnpm(['content:import', 'phave']);
      if (imported.status !== 0) throw new Error(`No se pudo importar PHaVE:\n${imported.output}`);
    }
    const sense = await pool.query<{ id: string }>('select id from content.lexical_senses limit 1');
    if (!sense.rows[0]) throw new Error('No hay content.lexical_senses para los fixtures de #190.');
    senseId = sense.rows[0].id;
    let release = await pool.query<{ id: string }>(
      'select id from content.content_releases order by imported_at desc limit 1'
    );
    if (!release.rows[0]) {
      // Otro archivo de tests pudo truncar `content.*` y reimportar solo las
      // acepciones sin registrar la release; `content:import phave` es
      // idempotente y registra la release que necesitan los fixtures.
      const imported = runPnpm(['content:import', 'phave']);
      if (imported.status !== 0) {
        throw new Error(`No se pudo registrar la release de contenido:\n${imported.output}`);
      }
      release = await pool.query<{ id: string }>(
        'select id from content.content_releases order by imported_at desc limit 1'
      );
    }
    if (!release.rows[0]) throw new Error('No hay content.content_releases para los fixtures de #190.');
    releaseId = release.rows[0].id;
    const audit = await pool.query<{ id: string }>(
      "select id from public.audit_log where action = 'learner.progress_reset'"
    );
    baselineAuditIds = audit.rows.map((row) => row.id);
  });

  afterAll(async () => {
    try {
      // Solo limpiamos la auditoría de NUESTROS aprendices de prueba: otro
      // archivo de tests puede estar auditando sus propios resets en la misma BD.
      if (createdUserIds.length > 0) {
        const audit = await pool.query<{ id: string }>(
          `select id from public.audit_log
            where action = 'learner.progress_reset'
              and subject_id = any($1::uuid[])
              and not (id = any($2::uuid[]))`,
          [createdUserIds, baselineAuditIds]
        );
        const createdAuditIds = audit.rows.map((row) => row.id);
        if (createdAuditIds.length > 0) {
          await pool.query('delete from public.audit_log where id = any($1::uuid[])', [createdAuditIds]);
        }
      }
      if (createdUserIds.length > 0) {
        await pool.query('delete from identity.invitations where accepted_user_id = any($1::uuid[])', [
          createdUserIds
        ]);
        await pool.query('delete from identity.users where id = any($1::uuid[])', [createdUserIds]);
      }
    } finally {
      await closeR1Pool();
    }
  });

  it('flag apagado: sale 2, no toca la BD ni imprime el correo', async () => {
    const email = uniqueEmail('off');
    const userId = await createUser(email);
    await seedProgress(userId);

    for (const allow of ['false', '', '0', '1', 'yes']) {
      const result = runReset([email, '--yes'], { allow });
      expect(result.status, `ALLOW_LEARNER_RESET=${JSON.stringify(allow)}`).toBe(EXIT_CODES.USAGE);
      expect(result.stderr).toContain(FLAG_OFF_MESSAGE);
      expect(result.stdout).toBe('');
      expect(result.output).not.toContain(email);
      expect(await progressCounts(userId)).toEqual(ONE_EACH);
    }
  }, 60_000);

  it('correo inexistente → 3; cuenta no aprendiz (admin o sin rol) → 4; sin tocar nada', async () => {
    const missingEmail = uniqueEmail('missing');
    const missing = runReset([missingEmail, '--yes']);
    expect(missing.status).toBe(EXIT_CODES.NOT_FOUND);
    expect(missing.stderr).toContain(NOT_FOUND_MESSAGE);
    expect(missing.stdout).toBe('');
    expect(missing.output).not.toContain(missingEmail);

    for (const role of ['admin', null] as const) {
      const email = uniqueEmail(role ?? 'norole');
      const userId = await createUser(email, role);
      const result = runReset([email, '--yes']);
      expect(result.status, `rol ${role ?? 'ninguno'}`).toBe(EXIT_CODES.NOT_LEARNER);
      expect(result.stderr).toContain(NOT_LEARNER_MESSAGE);
      expect(result.stdout).toBe('');
      expect(result.output).not.toContain(email);
      expect(await countRows('select count(*) from identity.users where id = $1', [userId])).toBe(1);
    }
  }, 60_000);

  it('sin --yes: "no"/EOF cancela (5) sin borrar; "yes" por stdin confirma y borra', async () => {
    const email = uniqueEmail('prompt');
    const userId = await createUser(email);
    await seedProgress(userId);

    const cancelled = runReset([email], { input: 'no\n' });
    expect(cancelled.status).toBe(EXIT_CODES.CANCELLED);
    expect(cancelled.stderr).toContain(CANCELLED_MESSAGE);
    expect(cancelled.stderr).toContain('Escribe "yes" para continuar');
    expect(cancelled.stdout).toBe('');
    expect(cancelled.output).not.toContain(email);
    expect(await progressCounts(userId)).toEqual(ONE_EACH);

    const eof = runReset([email], { input: '' });
    expect(eof.status).toBe(EXIT_CODES.CANCELLED);
    expect(await progressCounts(userId)).toEqual(ONE_EACH);

    const confirmed = runReset([email], { input: 'yes\n' });
    expect(confirmed.status).toBe(EXIT_CODES.OK);
    expect(confirmed.stdout).toContain('learner:reset: OK');
    expect(await progressCounts(userId)).toEqual(ZERO_COUNTS);
  }, 60_000);

  it('--yes: borra las 8 tablas del aprendiz, conserva cuenta/rol/invitación/sesión/contenido, no toca a otro aprendiz y audita sin PII', async () => {
    const emailA = uniqueEmail('target');
    const emailB = uniqueEmail('other');
    const userA = await createUser(emailA);
    await addInvitationAndSession(userA, emailA);
    await seedProgress(userA);
    const userB = await createUser(emailB);
    await seedProgress(userB);

    const sensesBefore = await countRows('select count(*) from content.lexical_senses');
    const releasesBefore = await countRows('select count(*) from content.content_releases');

    const result = runReset([emailA, '--yes']);
    expect(result.status, result.output).toBe(EXIT_CODES.OK);
    expect(result.stdout).toContain('learner:reset: OK');
    for (const table of PROGRESS_TABLES) {
      expect(result.stdout).toContain(`  ${table}: 1 fila`);
    }
    expect(result.stdout).toContain('  total: 8 filas borradas');
    expect(result.stdout).toContain('  auditoría: registrada (learner.progress_reset)');
    expect(result.output).not.toContain(emailA);
    expect(result.output).not.toContain('H190 Test User');

    // Progreso de A borrado; el de B intacto.
    expect(await progressCounts(userA)).toEqual(ZERO_COUNTS);
    expect(await progressCounts(userB)).toEqual(ONE_EACH);

    // Cuenta, rol, invitación y sesión de A siguen.
    expect(await countRows('select count(*) from identity.users where id = $1', [userA])).toBe(1);
    expect(
      await countRows("select count(*) from identity.user_roles where user_id = $1 and role = 'learner'", [userA])
    ).toBe(1);
    expect(
      await countRows('select count(*) from identity.invitations where accepted_user_id = $1', [userA])
    ).toBe(1);
    expect(await countRows('select count(*) from identity.sessions where user_id = $1', [userA])).toBe(1);

    // Contenido intacto.
    expect(await countRows('select count(*) from content.lexical_senses')).toBe(sensesBefore);
    expect(await countRows('select count(*) from content.content_releases')).toBe(releasesBefore);

    // Auditoría: learner.progress_reset, CLI sin actor, subject = learnerId, counts/total, sin PII.
    // Filtramos por nuestro aprendiz y actor nulo (CLI): así el test no se
    // contamina si otro archivo audita resets de sus propios usuarios a la vez.
    const audit = await pool.query<{
      actor_id: string | null;
      subject_id: string | null;
      details: Record<string, unknown>;
    }>(
      `select actor_id, subject_id, details
         from public.audit_log
        where action = 'learner.progress_reset'
          and subject_id = $1
          and actor_id is null
          and not (id = any($2::uuid[]))
        order by at desc`,
      [userA, baselineAuditIds]
    );
    expect(audit.rows.length).toBe(1);
    const row = audit.rows[0];
    expect(row.actor_id).toBeNull();
    expect(row.subject_id).toBe(userA);
    expect(row.details.source).toBe('cli');
    expect(row.details.total).toBe(8);
    expect(row.details.counts).toEqual({
      placement_sessions: 1,
      estimates: 1,
      score_observations: 1,
      learner_items: 1,
      profiles: 1,
      plan_snapshots: 1,
      plan_adjustments: 1,
      slot_completions: 1
    });
    const auditText = JSON.stringify(row.details);
    expect(auditText).not.toContain(emailA);
    expect(auditText).not.toContain(emailB);
    expect(auditText).not.toContain('H190 Test User');

    // Idempotente: repetir borra 0 filas y audita con ceros; B sigue intacto.
    const again = runReset([emailA, '--yes']);
    expect(again.status).toBe(EXIT_CODES.OK);
    expect(again.stdout).toContain('  total: 0 filas borradas');
    expect(again.stdout).toContain('  auditoría: registrada (learner.progress_reset)');
    expect(await progressCounts(userA)).toEqual(ZERO_COUNTS);
    expect(await progressCounts(userB)).toEqual(ONE_EACH);
    const auditAfter = await pool.query<{ details: Record<string, unknown> }>(
      `select details from public.audit_log
        where action = 'learner.progress_reset'
          and subject_id = $1
          and actor_id is null
          and not (id = any($2::uuid[]))
        order by at desc`,
      [userA, baselineAuditIds]
    );
    expect(auditAfter.rows.length).toBe(2);
    expect(auditAfter.rows[0].details.total).toBe(0);
  }, 90_000);

  it('errores de uso del comando real: sin args / dos correos / opción desconocida → 2; --help → 0', async () => {
    const noArgs = runReset([]);
    expect(noArgs.status).toBe(EXIT_CODES.USAGE);
    expect(noArgs.stderr).toContain('falta el correo del aprendiz');

    const two = runReset(['a@example.test', 'b@example.test', '--yes']);
    expect(two.status).toBe(EXIT_CODES.USAGE);
    expect(two.stderr).toContain('solo se admite un correo');

    const unknown = runReset(['--nope', 'a@example.test', '--yes']);
    expect(unknown.status).toBe(EXIT_CODES.USAGE);
    expect(unknown.stderr).toContain('opción desconocida: --nope');

    const help = runReset(['--help']);
    expect(help.status).toBe(EXIT_CODES.OK);
    expect(help.stdout).toContain('Uso: pnpm learner:reset <correo> [--yes|-y]');
    expect(help.stdout).toContain('ALLOW_LEARNER_RESET=true');
  }, 60_000);

  it('error de BD: sale 1 con mensaje genérico, sin eco del correo', async () => {
    const email = uniqueEmail('dberr');
    const result = runReset([email, '--yes'], {
      env: { DATABASE_URL: 'postgres://c1:c1@127.0.0.1:1/nope?connect_timeout=1' }
    });
    expect(result.status).toBe(EXIT_CODES.ERROR);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(INTERNAL_ERROR_MESSAGE);
    expect(result.output).not.toContain(email);
  }, 60_000);
});
