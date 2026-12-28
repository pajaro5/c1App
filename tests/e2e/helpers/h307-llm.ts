import http from 'node:http';

/**
 * H-307 · HTTP falso de DeepSeek para el e2e de `sentence_feedback`.
 *
 * El segundo dev server de `playwright.config.ts` (5174) arranca con
 * `AI_MODE=real` + `LLM_PROVIDER=deepseek` +
 * `DEEPSEEK_BASE_URL=http://127.0.0.1:5117` + `DEEPSEEK_API_KEY=test`
 * + `SENTENCE_FEEDBACK_TIMEOUT_MS=1200`; el servidor 5173 sigue en fake.
 * Aquí no hay red externa ni clave real: las respuestas son sintéticas y se
 * encolan por test (`queue([...])`). El prompt del alumno nunca se imprime.
 *
 * El validador de content exige que `explanation` empiece por el chunk y que
 * ni `explanation` ni `example` repitan 5+ palabras seguidas de la frase del
 * alumno; el HTTP falso extrae el chunk del prompt (`Chunk: \`...\``) y
 * construye respuestas válidas salvo en los modos de fallo.
 */
export const H307_LLM_PORT = Number(process.env.H307_LLM_PORT ?? '5117');
export const H307_LLM_BASE_URL = `http://127.0.0.1:${H307_LLM_PORT}`;
export const H307_FAKE_KEY = 'test-key-h307-not-real';

export type H307Verdict = 'correct' | 'minor' | 'incorrect';

export type H307FakeResponse =
  | {
      mode?: 'valid';
      verdict?: H307Verdict;
      /** Si se omite, el servidor usa una explicación válida que empieza por el chunk. */
      explanation?: string;
      /** `undefined`/`null` → example null; string → example presente. */
      example?: string | null;
      /** H-309: tip de naturalidad (null/undefined → null). */
      tip?: { fragment: string; note: string } | null;
    }
  | { mode: 'invalid_json' }
  | { mode: 'invalid_output' }
  | { mode: 'rewrite' }
  | { mode: 'http_error'; status?: number }
  | { mode: 'delay'; delayMs: number; then?: H307FakeResponse };

export interface H307FakeRequest {
  method: string;
  url: string;
  authorization: string;
  rawBody: string;
  model: string | null;
  temperature: number | null;
  promptText: string;
  chunk: string;
  learnerSentence: string;
}

export interface FakeH307Llm {
  url: string;
  port: number;
  requests: H307FakeRequest[];
  /** Encola respuestas; si se vacía, responde `correct` sin example. */
  queue(...responses: H307FakeResponse[]): void;
  reset(): void;
  close(): Promise<void>;
}

function extractChunk(prompt: string): string {
  const match = /Chunk:\s*`([^`]+)`/.exec(prompt);
  return (match?.[1] ?? 'this expression').trim();
}

function extractLearnerSentence(prompt: string): string {
  // Las reglas del prompt mencionan las etiquetas como texto; la frase real es
  // el último bloque <learner_sentence>...</learner_sentence>.
  const matches = [...prompt.matchAll(/<learner_sentence>\s*([\s\S]*?)\s*<\/learner_sentence>/g)];
  return (matches.at(-1)?.[1] ?? '').trim();
}

function validOutput(
  chunk: string,
  response: Extract<H307FakeResponse, { mode?: 'valid' }>,
): {
  verdict: H307Verdict;
  explanation: string;
  example: string | null;
  tip: { fragment: string; note: string } | null;
} {
  const verdict = response.verdict ?? 'correct';
  const fallbackByVerdict: Record<H307Verdict, string> = {
    correct: `${chunk} is used correctly in your sentence.`,
    minor: `${chunk} is used correctly here, but check one small detail in the sentence.`,
    incorrect: `${chunk} has the wrong meaning in your sentence.`,
  };
  const explanation = response.explanation ?? fallbackByVerdict[verdict];
  const example = response.example === undefined ? null : response.example;
  const tip = response.tip ?? null;
  return { verdict, explanation, example, tip };
}

function outputFor(response: H307FakeResponse, chunk: string, learnerSentence: string): unknown {
  if (response.mode === 'rewrite') {
    // Repite 6 palabras seguidas de la frase del alumno → el validador lo descarta.
    const words = learnerSentence.trim().split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
    return {
      verdict: 'correct',
      explanation: `${chunk} is fine. ${words} works well here.`,
      example: null,
      tip: null,
    };
  }
  if (response.mode === 'invalid_output') {
    return { verdict: 'unknown', explanation: '', example: null, tip: null };
  }
  if (response.mode === 'delay') {
    return outputFor(response.then ?? { mode: 'valid', verdict: 'correct' }, chunk, learnerSentence);
  }
  if (response.mode === 'invalid_json' || response.mode === 'http_error') {
    throw new Error('H307 fake: este modo no genera contenido JSON');
  }
  return validOutput(chunk, response);
}

function envelope(content: string): string {
  return JSON.stringify({
    id: 'chatcmpl-h307-fake',
    object: 'chat.completion',
    created: 1_700_000_000,
    model: 'deepseek-flash',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 420, completion_tokens: 60, total_tokens: 480 },
  });
}

/** Arranca el HTTP falso en el puerto fijo 5117 (H307_LLM_PORT). */
export async function startFakeH307Llm(): Promise<FakeH307Llm> {
  const requests: H307FakeRequest[] = [];
  const pending: H307FakeResponse[] = [];
  const sockets = new Set<import('node:net').Socket>();

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
      const messages = Array.isArray(parsed.messages)
        ? (parsed.messages as Array<{ role?: unknown; content?: unknown }>)
        : [];
      const promptText = messages
        .filter((message) => message.role === 'user' && typeof message.content === 'string')
        .map((message) => message.content as string)
        .join('\n');
      const chunk = extractChunk(promptText);
      const learnerSentence = extractLearnerSentence(promptText);
      requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: String(req.headers.authorization ?? ''),
        rawBody: raw,
        model: typeof parsed.model === 'string' ? parsed.model : null,
        temperature: typeof parsed.temperature === 'number' ? parsed.temperature : null,
        promptText,
        chunk,
        learnerSentence,
      });

      const next = pending.shift() ?? ({ mode: 'valid', verdict: 'correct' } as H307FakeResponse);
      const respond = (): void => {
        if (res.writableEnded || res.destroyed) return;
        try {
          if (next.mode === 'http_error') {
            res.writeHead(next.status ?? 500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'h307 fake http error' } }));
            return;
          }
          if (next.mode === 'invalid_json') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(envelope('this is not json'));
            return;
          }
          const content = JSON.stringify(outputFor(next, chunk, learnerSentence));
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(envelope(content));
        } catch {
          // el cliente ya cerró (timeout): no hay nada que enviar
        }
      };
      if (next.mode === 'delay') {
        setTimeout(respond, next.delayMs);
        return;
      }
      respond();
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(H307_LLM_PORT, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    url: H307_LLM_BASE_URL,
    port: H307_LLM_PORT,
    requests,
    queue(...responses) {
      pending.push(...responses);
    },
    reset() {
      pending.length = 0;
      requests.length = 0;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
