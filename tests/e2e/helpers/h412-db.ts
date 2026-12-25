import 'dotenv/config';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Helpers H-412 (BD `c1`; `DATABASE_URL`) para `h412-voice.e2e.ts`:
 * - fixtures de consentimiento `voice_recording` (`identity.consents`, versión
 *   `voice-recording-v1`; H-412 no tiene UI de consentimiento, H-403 la añade);
 * - fixtures de gasto de voz en `ai.usage_ledger` (80 %/100 % del tope mensual
 *   UTC; suma `capability in ('tts','stt','assess')` del alumno);
 * - lectura de `assessment.speech_assessments` (0022), `assessment.speech_outbox`
 *   (`SpeechAssessed`, sin audio/transcripción), `ai.usage_ledger` y
 *   `ai.tts_cache`; fechas de retención (`audio_delete_after`);
 * - runner del worker `pnpm exec tsx src/worker.ts --speech-assess --once`
 *   (`--speech-retention --once`), con entorno fake o HTTP falso;
 * - limpieza a baseline (assessments/outbox/ledger/voice consent/tts_cache).
 *
 * `audio_data`/`audio_mime` viven inline en `speech_assessments` (0022); el
 * worker/HTTP falso es quien puntúa; `reference_text` se guarda en 0022/0023
 * (auth) para shadowing.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function dbUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Falta DATABASE_URL para h412-db');
  return url;
}

async function withClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: dbUrl() });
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

export interface SpeechAssessmentRow {
  id: string;
  attemptId: string;
  learnerId: string;
  locale: string;
  scripted: boolean;
  context: string;
  status: string;
  accuracy: number | null;
  fluency: number | null;
  completeness: number | null;
  prosody: number | null;
  transcript: string | null;
  words: unknown;
  referenceText: string | null;
  audioPresent: boolean;
  audioKey: string | null;
  audioDeleteAfter: string | null;
  provider: string | null;
  providerVersion: string | null;
  failureCode: string | null;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

const SPEECH_COLUMNS = `id, attempt_id as "attemptId", learner_id as "learnerId", locale, scripted,
  context, status, accuracy, fluency, completeness, prosody, transcript, words,
  reference_text as "referenceText", (audio_data is not null or audio_key is not null) as "audioPresent",
  audio_key as "audioKey", audio_delete_after as "audioDeleteAfter",
  provider, provider_version as "providerVersion", failure_code as "failureCode",
  retry_count as "retryCount", created_at as "createdAt", updated_at as "updatedAt",
  completed_at as "completedAt"`;

export async function fetchSpeechAssessment(id: string): Promise<SpeechAssessmentRow | null> {
  return withClient(async (client) => {
    const { rows } = await client.query<SpeechAssessmentRow>(
      `select ${SPEECH_COLUMNS} from assessment.speech_assessments where id = $1`,
      [id],
    );
    return rows[0] ?? null;
  });
}

export async function fetchSpeechAssessmentsForEmail(email: string): Promise<SpeechAssessmentRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<SpeechAssessmentRow>(
      `select ${SPEECH_COLUMNS} from assessment.speech_assessments
        where learner_id = $1 order by created_at, id`,
      [userId],
    );
    return rows;
  });
}

export interface SpeechOutboxRow {
  id: string;
  eventType: string;
  assessmentId: string;
  learnerId: string;
  payload: Record<string, unknown>;
  processedAt: string | null;
}

export async function fetchSpeechOutbox(assessmentId: string): Promise<SpeechOutboxRow[]> {
  return withClient(async (client) => {
    const { rows } = await client.query<SpeechOutboxRow>(
      `select id, event_type as "eventType", assessment_id as "assessmentId",
              learner_id as "learnerId", payload, processed_at as "processedAt"
         from assessment.speech_outbox where assessment_id = $1 order by created_at, id`,
      [assessmentId],
    );
    return rows;
  });
}

export interface VoiceLedgerRow {
  id: string;
  learnerId: string | null;
  purpose: string;
  provider: string;
  model: string;
  capability: string;
  units: string;
  unit: string;
  costUsd: string;
  priceVersion: string | null;
  cached: boolean;
  outcome: string | null;
  status: string;
  at: string;
}

export async function fetchVoiceLedgerForEmail(email: string): Promise<VoiceLedgerRow[]> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<VoiceLedgerRow>(
      `select id, learner_id as "learnerId", purpose, provider, model, capability, units, unit,
              cost_usd as "costUsd", price_version as "priceVersion", cached, outcome, status, at
         from ai.usage_ledger
        where learner_id = $1 and capability in ('tts','stt','assess')
        order by at, id`,
      [userId],
    );
    return rows;
  });
}

/**
 * Asegura una fila `learner.profiles` (defaults) para el learner e2e: Account
 * solo muestra Goals/Voice y permite guardar `speechLocale` con perfil (H-105/
 * H-233/H-306 cubren el onboarding real; H-412 parte de un perfil existente).
 */
export async function ensureLearnerProfile(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query('insert into learner.profiles (learner_id) values ($1) on conflict do nothing', [userId]);
  });
}

/** Concede `voice_recording` activo (versión `voice-recording-v1`, H-403). */
export async function grantVoiceConsent(email: string, version = 'voice-recording-v1'): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const existing = await client.query(
      "select 1 from identity.consents where user_id = $1 and kind = 'voice_recording' and revoked_at is null",
      [userId],
    );
    if ((existing.rowCount ?? 0) > 0) return;
    const now = new Date();
    await client.query(
      `insert into identity.consents (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
       values ($1, $2, 'voice_recording', null, $3, $4, null)`,
      [randomUUID(), userId, version, now],
    );
  });
}

/** Revoca `voice_recording` (fila intacta; `revoked_at=now`). */
export async function revokeVoiceConsent(email: string): Promise<void> {
  await withClient(async (client) => {
    const userId = await userIdFor(client, email);
    await client.query(
      "update identity.consents set revoked_at = now() where user_id = $1 and kind = 'voice_recording' and revoked_at is null",
      [userId],
    );
  });
}

export async function hasActiveVoiceConsent(email: string): Promise<boolean> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ n: number }>(
      "select count(*)::int as n from identity.consents where user_id = $1 and kind = 'voice_recording' and revoked_at is null",
      [userId],
    );
    return (rows[0]?.n ?? 0) > 0;
  });
}

/**
 * Siembra gasto de voz del alumno en el mes UTC actual para forzar el tope
 * (`limitUsd` por defecto 3): p. ej. 2.4 → 80 % `warning`; 3.0 → 100 % `exhausted`.
 * Una fila `assess` de Azure con `cost_usd` = importe; sin texto/audio/PII.
 */
export async function seedVoiceSpend(email: string, costUsd: number): Promise<string> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const id = randomUUID();
    await client.query(
      `insert into ai.usage_ledger
       (id, learner_id, purpose, provider, model, capability, units, unit, cost_usd, price_version,
        cached, outcome, latency_ms, attempts, status, error_code, at)
       values ($1, $2, 'voice_assess', 'azure', 'azure-assess', 'assess', 60, 'seconds', $3,
               'speech-pricing-2026-12-22', false, 'ok', 100, 1, 'ok', null, now())`,
      [id, userId, costUsd.toFixed(6)],
    );
    return id;
  });
}

/** `speech_locale` del perfil (default en-US si no hay fila). */
export async function fetchSpeechLocaleForEmail(email: string): Promise<string> {
  return withClient(async (client) => {
    const userId = await userIdFor(client, email);
    const { rows } = await client.query<{ speech_locale: string }>(
      'select speech_locale from learner.profiles where learner_id = $1 limit 1',
      [userId],
    );
    return rows[0]?.speech_locale ?? 'en-US';
  });
}

/** Borra la auditoría de un actor e2e (reproceso/otras acciones sin PII; baseline 0). */
export async function cleanupAuditForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query('delete from public.audit_log where actor_id = $1', [userId]);
  });
}

/** Fija `audio_delete_after` (retención 90 d / revocación <24 h simulada por fecha). */
export async function setSpeechAudioDeleteAfter(id: string, when: string | null): Promise<void> {
  await withClient(async (client) => {
    await client.query(
      'update assessment.speech_assessments set audio_delete_after = $2 where id = $1',
      [id, when],
    );
  });
}

export async function clearTtsCache(): Promise<void> {
  await withClient(async (client) => {
    await client.query('delete from ai.tts_cache');
  });
}

/**
 * Limpia los artefactos de voz del learner e2e (antes de `cleanupE2eAccounts`):
 * speech_outbox, speech_assessments, ledger de voz, `voice_recording` y, si el
 * baseline de `tts_cache` es 0, la caché TTS. No toca `privacy_notice` ni
 * `llm_transfer` (los limpia `cleanupE2eAccounts`).
 */
export async function cleanupSpeechForEmail(email: string): Promise<void> {
  await withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'select id from identity.users where lower(email) = lower($1)',
      [email],
    );
    const userId = rows[0]?.id;
    if (!userId) return;
    await client.query(
      `delete from assessment.speech_outbox
        where learner_id = $1 or assessment_id in (select id from assessment.speech_assessments where learner_id = $1)`,
      [userId],
    );
    await client.query('delete from assessment.speech_assessments where learner_id = $1', [userId]);
    await client.query(
      "delete from ai.usage_ledger where learner_id = $1 and capability in ('tts','stt','assess')",
      [userId],
    );
    await client.query(
      "delete from identity.consents where user_id = $1 and kind = 'voice_recording'",
      [userId],
    );
  });
}

/** Cuenta filas de auditoría/ledger que contengan un marcador de audio/texto (deben ser 0). */
export async function voiceTextLeaksInAuditOrLedger(
  marker: string,
): Promise<{ audit: number; ledger: number; transcript: number | null }> {
  return withClient(async (client) => {
    const { rows } = await client.query<{ audit: number; ledger: number }>(
      `select
         (select count(*)::int from public.audit_log where details::text like '%' || $1 || '%') as audit,
         (select count(*)::int from ai.usage_ledger u where row_to_json(u)::text like '%' || $1 || '%') as ledger`,
      [marker],
    );
    return { ...(rows[0] ?? { audit: 0, ledger: 0 }), transcript: null };
  });
}

/** Limpia TODO lo de H-412 (baseline c1: assessments/outbox/ledger/tts_cache 0). */
export async function clearAllSpeechArtifacts(): Promise<void> {
  await withClient(async (client) => {
    await client.query('delete from assessment.speech_outbox');
    await client.query('delete from assessment.speech_assessments');
    await client.query("delete from ai.usage_ledger where capability in ('tts','stt','assess')");
    await client.query('delete from ai.tts_cache');
    await client.query("delete from identity.consents where kind = 'voice_recording'");
  });
}

export interface SpeechWorkerOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
  summary: Record<string, unknown> | null;
}

function lastJsonObject(output: string): Record<string, unknown> | null {
  const lines = output.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!.trim();
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* sigue */
    }
  }
  return null;
}

async function runSpeechWorker(
  flag: '--speech-assess' | '--speech-retention',
  env: Record<string, string | undefined>,
): Promise<SpeechWorkerOutcome> {
  return await new Promise<SpeechWorkerOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    const child = spawn('pnpm', ['exec', 'tsx', 'src/worker.ts', flag, '--once'], {
      cwd: REPO_ROOT,
      env: merged as NodeJS.ProcessEnv,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`worker ${flag}: timeout`));
    }, 180_000);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        status: code,
        stdout,
        stderr,
        output: `${stdout}\n${stderr}`,
        summary: lastJsonObject(stdout),
      });
    });
  });
}

/** `pnpm worker -- --speech-assess --once` (fake o HTTP falso por env). */
export async function runSpeechAssessOnce(
  env: Record<string, string | undefined> = {},
): Promise<SpeechWorkerOutcome> {
  return runSpeechWorker('--speech-assess', env);
}

/** `pnpm worker -- --speech-retention --once`. */
export async function runSpeechRetentionOnce(
  env: Record<string, string | undefined> = {},
): Promise<SpeechWorkerOutcome> {
  return runSpeechWorker('--speech-retention', env);
}

/** Entorno fake determinista para el worker (`SPEECH_PRIMARY=fake`, sin claves). */
export function fakeSpeechWorkerEnv(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ...process.env,
    DATABASE_URL: dbUrl(),
    AI_MODE: 'fake',
    SPEECH_PRIMARY: 'fake',
    SPEECH_FALLBACK: '',
    AZURE_SPEECH_KEY: '',
    AZURE_SPEECH_REGION: '',
    AZURE_SPEECH_TTS_ENDPOINT: '',
    AZURE_SPEECH_STT_ENDPOINT: '',
    GOOGLE_TTS_ENDPOINT: '',
    GOOGLE_STT_ENDPOINT: '',
    GOOGLE_SPEECH_API_KEY: '',
    SPEECH_RETRY_BASE_MS: '1',
    ...extra,
  };
}

export interface SpeechHttpEnvOptions {
  azureTtsUrl: string;
  azureSttUrl: string;
  googleTtsUrl: string;
  googleSttUrl: string;
  primary?: 'azure' | 'google';
  fallback?: 'google' | '';
}

/** Entorno del worker con HTTP falso local (`SPEECH_PRIMARY=azure`, Google fallback). */
export function httpSpeechWorkerEnv(options: SpeechHttpEnvOptions): Record<string, string | undefined> {
  return {
    ...process.env,
    DATABASE_URL: dbUrl(),
    AI_MODE: 'fake',
    SPEECH_PRIMARY: options.primary ?? 'azure',
    SPEECH_FALLBACK: options.fallback ?? 'google',
    AZURE_SPEECH_KEY: 'test-key-h412-azure-not-real',
    AZURE_SPEECH_REGION: 'eastus',
    AZURE_SPEECH_TTS_ENDPOINT: options.azureTtsUrl,
    AZURE_SPEECH_STT_ENDPOINT: options.azureSttUrl,
    GOOGLE_TTS_ENDPOINT: options.googleTtsUrl,
    GOOGLE_STT_ENDPOINT: options.googleSttUrl,
    GOOGLE_SPEECH_API_KEY: 'test-key-h412-google-not-real',
    SPEECH_RETRY_BASE_MS: '1',
    SPEECH_TIMEOUT_MS: '3000',
    SPEECH_ASSESS_TIMEOUT_MS: '5000',
  };
}
