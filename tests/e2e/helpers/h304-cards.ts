import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * Helpers H-304 para el e2e de la ficha de captura:
 * - `startFakeCaptureLlm()`: HTTP falso OpenAI/DeepSeek compatible que responde
 *   una ficha `capture-card-v1` (§5.1) al worker `capture-card`. Guarda las
 *   peticiones para espiar que el LLM recibe **solo** `{chunk, definition,
 *   category}` (nunca frase del libro, título, learner ni ids). Modos:
 *   `valid`; `invalid-definition-always` / `invalid-now-you-always` /
 *   `invalid-schema-always` (2 intentos → fallo → mínima); `invalid-definition-
 *   once`/`invalid-now-you-once` (1 reintento → éxito); `always-503`.
 * - `runCaptureCardWorker()`: ejecuta el worker H-208 para el job
 *   `capture-card` (`pnpm worker -- --capture-cards --once`) con el entorno
 *   dado (p. ej. `AI_MODE=real` + `DEEPSEEK_BASE_URL` del HTTP falso, o
 *   `AI_MODE=fake` + `LLM_FAKE_PROFILE=fail`).
 *
 * No copia ítems/claves del banco; el chunk/definición/categoría salen de la
 * acepción runtime de la captura de prueba y de la petición del worker.
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const CAPTURE_CARD_FAKE_KEY = 'test-key-h304-not-real';

export interface CapturedCaptureRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  rawBody: string;
  /** JSON de entrada que el worker envió al LLM (user), si se pudo parsear. */
  input: CaptureLlmInput | null;
  /** Todos los mensajes concatenados (system + user). */
  promptText: string;
  /** Respuesta que devolvió este servidor (card o inválida). */
  responseContent: string;
}

export type FakeCaptureLlmMode =
  | 'valid'
  | 'invalid-definition-always'
  | 'invalid-now-you-always'
  | 'invalid-schema-always'
  | 'invalid-definition-once'
  | 'invalid-now-you-once'
  | 'always-503';

export interface FakeCaptureLlm {
  url: string;
  port: number;
  requests: CapturedCaptureRequest[];
  close(): Promise<void>;
}

interface CaptureLlmInput {
  chunk: string;
  definition: string;
  category: string;
}

function extractInput(messages: unknown): CaptureLlmInput | null {
  if (!Array.isArray(messages)) return null;
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const content = (message as { content?: unknown }).content;
    if (typeof content !== 'string') continue;
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(content.slice(start, end + 1)) as Record<string, unknown>;
      if (typeof parsed.chunk === 'string') {
        return {
          chunk: parsed.chunk,
          definition: typeof parsed.definition === 'string' ? parsed.definition : '',
          category: typeof parsed.category === 'string' ? parsed.category : '',
        };
      }
    } catch {
      // no es el JSON de entrada; seguir con el siguiente mensaje
    }
  }
  return null;
}

function validCard(input: CaptureLlmInput, variant: 'valid' | 'definition' | 'now-you' | 'schema'): Record<string, unknown> {
  // `form` debe coincidir con el chunk/lema; definición corta (≤15); `now_you`
  // con un solo hueco `____` y el lema aceptado; sin título del libro.
  const card: Record<string, unknown> = {
    form: input.chunk,
    definition: 'unwilling and hesitant to do something',
    example_other_register: `The committee was ${input.chunk} to approve the plan.`,
    partners: ['a person', 'a decision', 'a question'],
    family: ['reluctance', 'reluctantly'],
    metaphor: null,
    now_you: {
      sentence: `She was ____ to admit the mistake.`,
      gap: 'full',
      accepted_lemmas: [input.chunk],
    },
  };
  if (variant === 'definition') {
    card.definition =
      'This deliberately overlong definition contains far too many unnecessary words for the C1 card validator to accept';
  } else if (variant === 'now-you') {
    card.now_you = {
      sentence: 'She was not willing to admit the mistake.',
      gap: 'full',
      accepted_lemmas: [input.chunk],
    };
  } else if (variant === 'schema') {
    // Campo extra prohibido (`example_context`/frase) → el schema estricto lo rechaza.
    card.example_context = 'Private book sentence that must never be accepted in the shared card.';
  }
  return card;
}

/** HTTP falso OpenAI-compatible que devuelve fichas de captura (§5.1). */
export async function startFakeCaptureLlm(
  options: { mode?: FakeCaptureLlmMode } = {},
): Promise<FakeCaptureLlm> {
  const mode = options.mode ?? 'valid';
  const requests: CapturedCaptureRequest[] = [];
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
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages
        .map((message) => {
          if (!message || typeof message !== 'object' || !('content' in message)) return '';
          const content = (message as { content?: unknown }).content;
          return typeof content === 'string' ? content : '';
        })
        .join('\n');
      const input = extractInput(messages) ?? {
        chunk: 'reluctant',
        definition: 'unwilling and hesitant to do something',
        category: 'adjective',
      };
      if (mode === 'always-503') {
        const responseContent = JSON.stringify({ error: { message: 'service unavailable' } });
        requests.push({
          method: request.method ?? '',
          url: request.url ?? '',
          headers: request.headers,
          body,
          rawBody: raw,
          input,
          promptText,
          responseContent,
        });
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(responseContent);
        return;
      }
      let variant: 'valid' | 'definition' | 'now-you' | 'schema' = 'valid';
      if (mode === 'invalid-definition-always' || (mode === 'invalid-definition-once' && count === 1)) {
        variant = 'definition';
      } else if (mode === 'invalid-now-you-always' || (mode === 'invalid-now-you-once' && count === 1)) {
        variant = 'now-you';
      } else if (mode === 'invalid-schema-always') {
        variant = 'schema';
      }
      const card = validCard(input, variant);
      const content = JSON.stringify(card);
      requests.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
        rawBody: raw,
        input,
        promptText,
        responseContent: content,
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 420, completion_tokens: 180, total_tokens: 600 },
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

export interface CaptureWorkerOutcome {
  status: number | null;
  stdout: string;
  stderr: string;
  output: string;
}

/** Ejecuta el worker `capture-card` una vez (asíncrono: el HTTP falso vive aquí). */
export async function runCaptureCardWorker(
  env: Record<string, string | undefined> = {},
  extraArgs: string[] = ['--capture-cards', '--once'],
): Promise<CaptureWorkerOutcome> {
  return await new Promise<CaptureWorkerOutcome>((resolve, reject) => {
    const merged: Record<string, string | undefined> = { ...process.env, ...env };
    const child = spawn('pnpm', ['worker', '--', ...extraArgs], {
      cwd: REPO_ROOT,
      env: merged as NodeJS.ProcessEnv,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('pnpm worker capture-card: timeout'));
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
