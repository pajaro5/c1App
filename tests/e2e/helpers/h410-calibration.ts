import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import yaml from 'yaml';

/**
 * Helpers H-410 para el e2e de `pnpm calibrate` y la puerta `/admin`:
 * - `startFakeDeepSeek()`: servidor HTTP local que responde como DeepSeek
 *   (POST `/chat/completions`) con un `EvaluationOutput` (`eval-output-v1`)
 *   válido. `pass` devuelve las bandas de calibración C-04 de cada ancla
 *   (leídas en runtime de `content/anchors/writing`), `fail` las baja 2;
 *   `503-once`/`bad-json-once`/`always-503`/`bad-json` simulan fallos para
 *   reintentos. Guarda las peticiones (método, cabeceras, body) para asertar
 *   `Authorization: Bearer`, `model`, `messages`, `temperature:0.2`,
 *   `response_format`, `stream` y que no viaja PII/claves.
 * - `runCalibrate()`: ejecuta `pnpm calibrate` de forma asíncrona (el servidor
 *   falso vive en este proceso y necesita el event loop libre).
 * - `makeExternalDir()`: carpeta temporal con `report.json` (§6.4, sin textos):
 *   `predicted`/`reference` por muestra; `passing` = iguales.
 *
 * No copia textos de anclas a los tests: el fake los lee en runtime de C-04.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CRITERIA = [
  'content',
  'communicative_achievement',
  'organisation',
  'language',
] as const;
type Criterion = (typeof CRITERIA)[number];

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

interface Anchor {
  id: string;
  text: string;
  bands: Record<Criterion, number>;
}

/** Lee en runtime las 24 anclas Writing de calibración (C-04). */
export function loadWritingCalibrationAnchors(): Anchor[] {
  const result: Anchor[] = [];
  for (const genre of ['essay', 'email_letter'] as const) {
    const dir = path.join(REPO_ROOT, 'content', 'anchors', 'writing', genre);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.yaml') || file.startsWith('_')) continue;
      const raw = yaml.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
        id?: unknown;
        set?: unknown;
        text?: unknown;
        bands?: Record<string, unknown>;
      };
      if (raw.set !== 'calibration' || typeof raw.id !== 'string' || typeof raw.text !== 'string') {
        continue;
      }
      const bands = {} as Record<Criterion, number>;
      let valid = true;
      for (const criterion of CRITERIA) {
        const value = raw.bands?.[criterion];
        if (typeof value !== 'number' || !Number.isFinite(value)) valid = false;
        bands[criterion] = typeof value === 'number' ? value : 4;
      }
      if (valid) result.push({ id: raw.id, text: raw.text, bands });
    }
  }
  return result;
}

/** Lee en runtime las 4 anclas set:prompt de un genero Writing. */
export function loadWritingPromptAnchors(genre: 'essay' | 'email_letter'): Array<{ id: string; text: string }> {
  const result: Array<{ id: string; text: string }> = [];
  const dir = path.join(REPO_ROOT, 'content', 'anchors', 'writing', genre);
  if (!fs.existsSync(dir)) return result;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.yaml') || file.startsWith('_')) continue;
    const raw = yaml.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
      id?: unknown;
      set?: unknown;
      text?: unknown;
    };
    if (raw.set !== 'prompt' || typeof raw.id !== 'string' || typeof raw.text !== 'string') continue;
    result.push({ id: raw.id, text: raw.text });
  }
  return result;
}

/** Lee en runtime la consigna de una tarea Writing de C-04. */
export function loadWritingTaskInstruction(taskRef: string): string | null {
  const file = path.join(REPO_ROOT, 'content', 'anchors', 'writing', 'tasks.yaml');
  if (!fs.existsSync(file)) return null;
  const raw = yaml.parse(fs.readFileSync(file, 'utf8')) as {
    tasks?: Array<{ id?: unknown; instructions?: unknown }>;
  };
  const task = raw.tasks?.find((item) => item.id === taskRef);
  return typeof task?.instructions === 'string' ? task.instructions : null;
}

function clampBand(value: number): number {
  return Math.max(0, Math.min(5, Math.round(value)));
}

function buildEvaluationOutput(
  text: string,
  bands: Record<Criterion, number>,
): Record<string, unknown> {
  const quote = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  const safeQuote = quote.length >= 3 ? quote : 'calibration sample';
  return {
    schema_version: 'eval-output-v1',
    task_fulfilled: true,
    off_topic: false,
    criteria: CRITERIA.map((criterion) => ({
      criterion,
      band: clampBand(bands[criterion]),
      evidence: [{ quote: safeQuote, note: `Evidence for ${criterion}.` }],
      reason: `Band ${clampBand(bands[criterion])} for ${criterion}.`,
    })),
    strength: {
      criterion: 'content',
      quote: safeQuote,
      note: 'Clear response to the task.',
    },
    improvements: [
      {
        criterion: 'language',
        quote: safeQuote,
        suggestion: 'Link these ideas with a clear connector.',
      },
    ],
  };
}

export type FakeDeepSeekMode =
  | 'pass'
  | 'fail'
  | 'always-503'
  | '503-once'
  | 'bad-json'
  | 'bad-json-once';

export interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  rawBody: string;
}

export interface FakeDeepSeek {
  url: string;
  port: number;
  requests: CapturedRequest[];
  close(): Promise<void>;
}

/** Servidor HTTP local OpenAI-compatible (DeepSeek) para `calibrate`/evaluador. */
export async function startFakeDeepSeek(
  options: { mode?: FakeDeepSeekMode } = {},
): Promise<FakeDeepSeek> {
  const mode = options.mode ?? 'pass';
  const anchors = loadWritingCalibrationAnchors();
  const requests: CapturedRequest[] = [];
  let count = 0;
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      raw += chunk;
    });
    request.on('end', () => {
      count += 1;
      const body = (() => {
        try {
          const parsed = JSON.parse(raw || '{}') as unknown;
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        } catch {
          return {};
        }
      })();
      requests.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
        rawBody: raw,
      });
      if (mode === 'always-503' || (mode === '503-once' && count === 1)) {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'service unavailable' } }));
        return;
      }
      if (mode === 'bad-json' || (mode === 'bad-json-once' && count === 1)) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [{ message: { content: 'this is not json' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages
        .map((message) => {
          if (!message || typeof message !== 'object' || !('content' in message)) return '';
          const content = (message as { content?: unknown }).content;
          return typeof content === 'string' ? content : '';
        })
        .join('\n');
      const normalizedPrompt = normalize(promptText);
      let matched: Anchor | null = null;
      for (const anchor of anchors) {
        const probe = normalize(anchor.text).slice(0, 100);
        if (probe && normalizedPrompt.includes(probe)) {
          matched = anchor;
          break;
        }
      }
      const bands = { ...(matched?.bands ?? { content: 4, communicative_achievement: 4, organisation: 4, language: 4 }) };
      if (mode === 'fail') {
        for (const criterion of CRITERIA) bands[criterion] = clampBand(bands[criterion] - 2);
      }
      const sourceText = matched?.text ?? promptText;
      const content = JSON.stringify(buildEvaluationOutput(sourceText, bands));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 600, completion_tokens: 220, total_tokens: 820 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export interface CalibrateOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
}

/** Ejecuta `pnpm calibrate` (asíncrono: el HTTP falso corre en este proceso). */
export async function runCalibrate(
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<CalibrateOutcome> {
  return await new Promise<CalibrateOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    const child = spawn('pnpm', ['calibrate', ...args], {
      cwd: REPO_ROOT,
      env: merged as NodeJS.ProcessEnv,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('pnpm calibrate: timeout'));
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
      resolve({ status: code, stdout, stderr, output: `${stdout}\n${stderr}` });
    });
  });
}

/** Último objeto JSON (pretty-printed) de la salida del CLI, o null. */
export function lastJsonObject(output: string): Record<string, unknown> | null {
  const lines = output.split(/\r?\n/);
  // Del primero al último `{`: el resumen del CLI es el objeto EXTERNO; los
  // objetos internos (criterios) también empiezan en una línea `{`.
  for (let start = 0; start < lines.length; start += 1) {
    if (lines[start]!.trim() !== '{') continue;
    for (let end = lines.length - 1; end > start; end -= 1) {
      if (lines[end]!.trim() !== '}') continue;
      const candidate = lines.slice(start, end + 1).join('\n');
      try {
        const parsed = JSON.parse(candidate) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        /* prueba con otro cierre */
      }
    }
  }
  return null;
}

export interface ExternalReportOptions {
  /** Modelo de la corrida vigente: `fake` (AI_MODE=fake) o `deepseek-flash`. */
  model: string;
  rubricVersion?: string;
  /** predicted === reference → pasa §6.4; si false, las referencias difieren −2. */
  passing?: boolean;
  count?: number;
}

/** Crea una carpeta temporal con `report.json` (§6.4) sin textos de anclas. */
export function makeExternalDir(options: ExternalReportOptions): string {
  const count = options.count ?? 10;
  const predicted = [4, 3, 4, 4];
  const reference = options.passing === false ? [2, 2, 2, 2] : [4, 3, 4, 4];
  const report = {
    rubricVersion: options.rubricVersion ?? 'writing-v2',
    model: options.model,
    samples: Array.from({ length: count }, (_value, index) => ({
      ref: `h410-ext-${index + 1}`,
      predicted,
      reference,
    })),
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h410-external-'));
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report), 'utf8');
  return dir;
}

/** Carpeta temporal con un manifest.json sintetico (H-410 bis; nunca textos Cambridge). */
export function makeExternalManifestDir(manifest: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h410bis-manifest-'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return dir;
}

export function removeExternalDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}
