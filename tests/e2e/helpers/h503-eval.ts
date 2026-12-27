import http from 'node:http';

/**
 * H-503 · HTTP falso síncrono para `creative-task-v1` y `chunk-use-v1`.
 * El dev server de QA (5175) apunta aquí con `AI_MODE=real` +
 * `LLM_PROVIDER=deepseek` + `DEEPSEEK_BASE_URL=http://127.0.0.1:<puerto>`
 * (`DEEPSEEK_API_KEY` de mentira); nunca se llama a un LLM real.
 * Los tests inician el servidor en `beforeAll`, fijan la cola por test y lo
 * cierran en `afterAll`. Detecta el prompt por sus marcadores:
 * `creative-task-v1` lleva `<chapter_passage>`; `chunk-use-v1` lleva
 * `<learner_text>`.
 */

export const H503_FAKE_PORT = Number(process.env.H503_FAKE_PORT ?? 5198);

export type H503TaskMode = 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';
export type H503ChunkMode = 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';

export interface H503TaskResponse {
  mode?: H503TaskMode;
  /** Texto de consigna a devolver (si no, uno válido sintético de 180–220). */
  taskText?: string;
  reader?: string;
  purpose?: string;
  points?: string[];
  /** 9+ palabras del pasaje (para forzar `task_invalid`). */
  overlapWords?: string;
}

export interface H503ChunkResult {
  chunkId: string;
  rating: 'good' | 'easy' | 'hard' | 'absent';
  feedback: string;
  example?: string | null;
}

export interface H503ChunkResponse {
  mode?: H503ChunkMode;
  results?: H503ChunkResult[];
}

interface CapturedRequest {
  kind: 'task' | 'chunks' | 'unknown';
  promptText: string;
  body: string;
}

export interface H503FakeLlm {
  port: number;
  url: string;
  requests: CapturedRequest[];
  reset(config: { task?: H503TaskResponse[]; chunks?: H503ChunkResponse[] }): void;
  close(): Promise<void>;
}

function taskBody(): string {
  const words: string[] = [];
  const pool = [
    'The',
    'local',
    'council',
    'has',
    'proposed',
    'a',
    'new',
    'plan',
    'for',
    'the',
    'town',
    'centre',
    'and',
    'residents',
    'have',
    'shared',
    'strong',
    'views',
    'about',
    'it',
    'Some',
    'people',
    'believe',
    'the',
    'changes',
    'will',
    'improve',
    'daily',
    'life',
    'while',
    'others',
    'worry',
    'about',
    'cost',
    'and',
    'tradition',
  ];
  for (let index = 0; index < 188; index++) words.push(pool[index % pool.length]!);
  const taskText = `${words.join(' ')} h503taskmark.`;
  return JSON.stringify({
    taskText,
    reader: 'The editor of the local newspaper',
    purpose: 'Present the different views and give your own opinion',
    points: ['Describe the proposed plan', 'Explain two different views', 'Give your own opinion'],
    wordCount: { min: 180, max: 220 },
  });
}

function chunkBody(results: H503ChunkResult[] | undefined): string {
  return JSON.stringify({
    results:
      results ??
      [],
  });
}

/** Servidor fijo en `port`; una cola de respuestas por tipo; `provider-error` = 503. */
export async function startH503FakeLlm(port = H503_FAKE_PORT): Promise<H503FakeLlm> {
  const requests: CapturedRequest[] = [];
  let taskQueue: H503TaskResponse[] = [{ mode: 'valid' }];
  let chunkQueue: H503ChunkResponse[] = [{ mode: 'valid', results: [] }];
  let taskCount = 0;
  let chunkCount = 0;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        body = {};
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const promptText = messages
        .map((message) => {
          if (!message || typeof message !== 'object' || !('content' in message)) return '';
          const content = (message as { content?: unknown }).content;
          return typeof content === 'string' ? content : '';
        })
        .join('\n');
      requests.push({ kind: 'unknown', promptText, body: raw });
      const entry = requests[requests.length - 1]!;
      const isChunks = promptText.includes('<learner_text>');
      const isTask = promptText.includes('<chapter_passage>') || promptText.includes('weekly writing task');
      const kind: CapturedRequest['kind'] = isChunks ? 'chunks' : isTask ? 'task' : 'unknown';
      entry.kind = kind;
      if (kind === 'task') {
        const selected = taskQueue[Math.min(taskCount, taskQueue.length - 1)] ?? { mode: 'valid' as const };
        taskCount += 1;
        if ((selected.mode ?? 'valid') === 'provider-error') {
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'service unavailable' } }));
          return;
        }
        let content: string;
        if (selected.mode === 'invalid-json') content = 'this is not a JSON task';
        else if (selected.mode === 'invalid-schema') content = JSON.stringify({ taskText: 'Too short.' });
        else if (selected.overlapWords) content = taskBody().replace('h503taskmark', selected.overlapWords);
        else content = taskBody();
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 800, completion_tokens: 300, total_tokens: 1100 } }));
        return;
      }
      if (kind === 'chunks') {
        const selected = chunkQueue[Math.min(chunkCount, chunkQueue.length - 1)] ?? { mode: 'valid' as const, results: [] };
        chunkCount += 1;
        if ((selected.mode ?? 'valid') === 'provider-error') {
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'service unavailable' } }));
          return;
        }
        let content: string;
        if (selected.mode === 'invalid-json') content = 'this is not a JSON chunk result';
        else if (selected.mode === 'invalid-schema') content = JSON.stringify({ results: [] });
        else content = chunkBody(selected.results);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 700, completion_tokens: 250, total_tokens: 950 } }));
        return;
      }
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'unexpected prompt' } }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    reset(config) {
      requests.length = 0;
      taskQueue = config.task ?? [{ mode: 'valid' }];
      chunkQueue = config.chunks ?? [{ mode: 'valid', results: [] }];
      taskCount = 0;
      chunkCount = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
