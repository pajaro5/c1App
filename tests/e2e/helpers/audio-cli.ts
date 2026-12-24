import 'dotenv/config';
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Helpers H-210 (audio C-08) para CLI real `content:audio`, TTS falso local y
 * estado `audio_key`:
 * - `startFakeTts()`: servidor HTTP local que responde 200 con bytes MP3
 *   sintéticos (`ID3…`); el CLI usa `AZURE_SPEECH_ENDPOINT` para apuntar a él
 *   (`AI_MODE=real` + claves fake) sin Azure real ni claves de Pablo.
 * - `runContentAudioCli()`: ejecuta `pnpm content:audio` con el entorno dado.
 * - `audioKeyForCard` / `setAudioKeyForCard` / `setCardReported`: leen/escriben
 *   `content.encounter_cards` por `cardId` (PHV-xxx-y) en la BD indicada.
 * - `.data/content-audio` del worktree es el storage local que lee la app.
 */

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const AUDIO_STORAGE_DIR = path.join(REPO_ROOT, '.data', 'content-audio');
export const AUDIO_MANIFEST = path.join(AUDIO_STORAGE_DIR, 'manifest.json');

export function audioFilePath(cardId: string): string {
  return path.join(AUDIO_STORAGE_DIR, 'phave', `${cardId}.mp3`);
}

export interface FakeTts {
  endpoint: string;
  /** Cuerpos SSML recibidos (uno por petición de síntesis). */
  calls: string[];
  close(): Promise<void>;
}

export async function startFakeTts(): Promise<FakeTts> {
  const calls: string[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    request.on('end', () => {
      calls.push(body);
      // Bytes que parecen MP3 (cabecera ID3): el e2e no decodifica audio, pero
      // el CLI valida que la respuesta no está vacía y la sirve como audio/mpeg.
      const audio = Buffer.from(`ID3-fake-mp3:${String(calls.length).padStart(4, '0')}`, 'utf8');
      response.writeHead(200, {
        'content-type': 'audio/mpeg',
        'content-length': String(audio.byteLength),
      });
      response.end(audio);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('El TTS falso no tiene puerto');
  return {
    endpoint: `http://127.0.0.1:${address.port}/tts`,
    calls,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export interface CliOutcome {
  status: number | null;
  output: string;
}

/**
 * Ejecuta `pnpm content:audio` **de forma asíncrona**: el TTS falso vive en este
 * mismo proceso y necesita el event loop libre para responder al CLI (con
 * `spawnSync` el servidor falso no podría atender la petición y el CLI daría
 * "Azure TTS no respondió").
 */
export async function runContentAudioCli(
  args: string[],
  env: Record<string, string> = {},
): Promise<CliOutcome> {
  return await new Promise<CliOutcome>((resolve, reject) => {
    const child = spawn('pnpm', ['content:audio', ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('content:audio: timeout'));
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
      resolve({ status: code, output: `${stdout}\n${stderr}` });
    });
  });
}

function dbUrl(explicit?: string): string {
  const url = explicit ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no está definido para el audio e2e');
  return url;
}

function parseCardId(cardId: string): { rank: number; sense: number } {
  const match = /^PHV-(\d+)-(\d+)$/.exec(cardId);
  if (!match) throw new Error(`cardId con forma inesperada: ${cardId}`);
  return { rank: Number(match[1]), sense: Number(match[2]) };
}

async function withClient<T>(url: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function audioKeyForCard(cardId: string, url?: string): Promise<string | null> {
  const { rank, sense } = parseCardId(cardId);
  return withClient(dbUrl(url), async (client) => {
    const { rows } = await client.query<{ audio_key: string | null }>(
      `select ec.audio_key
         from content.encounter_cards ec
         join content.lexical_senses ls on ls.id = ec.sense_id
        where ls.source_rank = $1 and ls.source_sense_no = $2`,
      [rank, sense],
    );
    return rows[0]?.audio_key ?? null;
  });
}

export async function setAudioKeyForCard(
  cardId: string,
  key: string | null,
  url?: string,
): Promise<void> {
  const { rank, sense } = parseCardId(cardId);
  await withClient(dbUrl(url), async (client) => {
    await client.query(
      `update content.encounter_cards ec
          set audio_key = $3
         from content.lexical_senses ls
        where ls.id = ec.sense_id and ls.source_rank = $1 and ls.source_sense_no = $2`,
      [rank, sense, key],
    );
  });
}

export async function setCardReported(
  cardId: string,
  reported: boolean,
  url?: string,
): Promise<void> {
  const { rank, sense } = parseCardId(cardId);
  await withClient(dbUrl(url), async (client) => {
    await client.query(
      `update content.encounter_cards ec
          set status = $3, image_status = $4
         from content.lexical_senses ls
        where ls.id = ec.sense_id and ls.source_rank = $1 and ls.source_sense_no = $2`,
      [rank, sense, reported ? 'reported' : 'unreviewed', reported ? 'reported' : 'pending'],
    );
  });
}
