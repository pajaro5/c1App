import http from 'node:http';
import type { H503ChunkResponse, H503TaskResponse } from './h503-eval';

/**
 * H-504 · HTTP falso síncrono para `upgrade-v1` (modos `select|example|verify`)
 * y, para el preludio, `creative-task-v1`/`chunk-use-v1` de H-503. El dev server
 * propio de H-504 (5177) apunta aquí con `AI_MODE=real` +
 * `LLM_PROVIDER=deepseek` + `DEEPSEEK_BASE_URL=http://127.0.0.1:5199`
 * (`DEEPSEEK_API_KEY` de mentira); nunca se llama a un LLM real. H-411
 * (v1/v2) usa `startFakeWritingLlm` y el worker, no este servidor.
 */

export const H504_FAKE_PORT = Number(process.env.H504_FAKE_PORT ?? 5199);

export type H504CandidateFeature = 'frame' | 'structure';

export interface H504CandidateInput {
  sentence: string;
  featureType: H504CandidateFeature;
  featureCode: string;
  featureName: string;
  frame?: string | null;
  example: string;
  hint: string;
  why: string;
}

export interface H504SelectResponse {
  mode?: 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';
  candidates?: H504CandidateInput[];
}

export interface H504ExampleResponse {
  mode?: 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';
  example?: string;
  hint?: string;
}

export interface H504VerifyResponse {
  mode?: 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';
  /** `auto`: presente si el texto contiene `autoV2Marker` (v2) y ausente en v1. */
  present?: boolean | 'auto';
  evidence?: string;
  autoV2Marker?: string;
}

export interface H504FakeConfig {
  task?: H503TaskResponse[];
  chunks?: H503ChunkResponse[];
  select?: H504SelectResponse[];
  example?: H504ExampleResponse[];
  verify?: H504VerifyResponse[];
}

interface CapturedRequest {
  kind: 'task' | 'chunks' | 'select' | 'example' | 'verify' | 'unknown';
  promptText: string;
  mode?: string;
}

export interface H504FakeLlm {
  port: number;
  url: string;
  requests: CapturedRequest[];
  reset(config: H504FakeConfig): void;
  close(): Promise<void>;
}

function taskText(): string {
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
  const words: string[] = [];
  for (let index = 0; index < 188; index++) words.push(pool[index % pool.length]!);
  return `${words.join(' ')} h504taskmark.`;
}

function learnerTextOf(promptText: string): string {
  // El prompt menciona `<learner_text>…</learner_text>` en las reglas; el texto
  // real es el último bloque (Inputs -> <learner_text>v1</learner_text>).
  const matches = [...promptText.matchAll(/<learner_text>([\s\S]*?)<\/learner_text>/g)];
  return matches.length > 0 ? (matches[matches.length - 1]?.[1] ?? '') : '';
}

function sentenceWithMarker(text: string, marker: string): string | null {
  const index = text.indexOf(marker);
  if (index < 0) return null;
  const before = text.lastIndexOf('.', index);
  const start = before >= 0 ? before + 1 : 0;
  const dots = ['.', '!', '?']
    .map((punctuation) => text.indexOf(punctuation, index + marker.length))
    .filter((value) => value >= 0);
  const end = dots.length > 0 ? Math.min(...dots) + 1 : text.length;
  return text.slice(start, Math.min(end, start + 200)).trim();
}

export async function startH504FakeLlm(port = H504_FAKE_PORT): Promise<H504FakeLlm> {
  const requests: CapturedRequest[] = [];
  let taskQueue: H503TaskResponse[] = [{ mode: 'valid' }];
  let chunkQueue: H503ChunkResponse[] = [{ mode: 'valid', results: [] }];
  let selectQueue: H504SelectResponse[] = [{ mode: 'provider-error' }];
  let exampleQueue: H504ExampleResponse[] = [{ mode: 'valid' }];
  let verifyQueue: H504VerifyResponse[] = [{ mode: 'valid', present: 'auto', autoV2Marker: 'It is the plan that' }];
  const counters = { task: 0, chunks: 0, select: 0, example: 0, verify: 0 };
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
      const modeMatch = /Mode:\s*`?(select|example|verify)`?/i.exec(promptText);
      const mode = modeMatch?.[1]?.toLowerCase();
      let kind: CapturedRequest['kind'] = 'unknown';
      if (mode === 'select') kind = 'select';
      else if (mode === 'example') kind = 'example';
      else if (mode === 'verify') kind = 'verify';
      else if (promptText.includes('<chapter_passage>') || promptText.includes('weekly writing task')) kind = 'task';
      else if (promptText.includes('<learner_text>')) kind = 'chunks';
      requests.push({ kind, promptText, ...(mode ? { mode } : {}) });
      const send = (content: string) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [{ message: { content } }],
            usage: { prompt_tokens: 700, completion_tokens: 260, total_tokens: 960 },
          }),
        );
      };
      const fail = () => {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'service unavailable' } }));
      };
      if (kind === 'task') {
        const selected = taskQueue[Math.min(counters.task, taskQueue.length - 1)] ?? { mode: 'valid' as const };
        counters.task += 1;
        if (selected.mode === 'provider-error') return fail();
        if (selected.mode === 'invalid-json') return send('not json');
        if (selected.mode === 'invalid-schema') return send(JSON.stringify({ taskText: 'Too short.' }));
        return send(
          JSON.stringify({
            taskText: taskText(),
            reader: 'The editor of the local newspaper',
            purpose: 'Present the different views and give your own opinion',
            points: ['Describe the proposed plan', 'Explain two different views', 'Give your own opinion'],
            wordCount: { min: 180, max: 220 },
          }),
        );
      }
      if (kind === 'chunks') {
        const selected = chunkQueue[Math.min(counters.chunks, chunkQueue.length - 1)] ?? {
          mode: 'valid' as const,
          results: [],
        };
        counters.chunks += 1;
        if (selected.mode === 'provider-error') return fail();
        return send(JSON.stringify({ results: selected.results ?? [] }));
      }
      if (kind === 'select') {
        const selected = selectQueue[Math.min(counters.select, selectQueue.length - 1)] ?? {
          mode: 'provider-error' as const,
        };
        counters.select += 1;
        if (selected.mode === 'provider-error') return fail();
        if (selected.mode === 'invalid-json') return send('not json');
        if (selected.mode === 'invalid-schema') return send(JSON.stringify({ candidates: 'nope' }));
        const text = learnerTextOf(promptText);
        const candidates = (selected.candidates ?? []).map((candidate) => {
          const start = text.indexOf(candidate.sentence);
          return {
            sentence: candidate.sentence,
            start: start >= 0 ? start : 0,
            end: start >= 0 ? start + candidate.sentence.length : candidate.sentence.length,
            featureType: candidate.featureType,
            featureCode: candidate.featureCode,
            featureName: candidate.featureName,
            frame: candidate.frame ?? null,
            example: candidate.example,
            hint: candidate.hint,
            why: candidate.why,
          };
        });
        return send(JSON.stringify({ candidates }));
      }
      if (kind === 'example') {
        const selected = exampleQueue[Math.min(counters.example, exampleQueue.length - 1)] ?? {
          mode: 'valid' as const,
        };
        counters.example += 1;
        if (selected.mode === 'provider-error') return fail();
        if (selected.mode === 'invalid-json') return send('not json');
        if (selected.mode === 'invalid-schema') return send(JSON.stringify({ example: '' }));
        return send(
          JSON.stringify({
            example:
              selected.example ??
              'The orchestra rehearsed in the concert hall before the tour began.',
            hint: selected.hint ?? 'Use the frame in a sentence about a different situation.',
          }),
        );
      }
      if (kind === 'verify') {
        const selected = verifyQueue[Math.min(counters.verify, verifyQueue.length - 1)] ?? {
          mode: 'valid' as const,
          present: 'auto' as const,
          autoV2Marker: 'It is the plan that',
        };
        counters.verify += 1;
        if (selected.mode === 'provider-error') return fail();
        if (selected.mode === 'invalid-json') return send('not json');
        const text = learnerTextOf(promptText);
        const marker = selected.autoV2Marker ?? 'It is the plan that';
        const autoPresent = text.includes(marker);
        const present = selected.present === 'auto' || selected.present === undefined ? autoPresent : selected.present;
        const evidence = present
          ? (selected.evidence ?? sentenceWithMarker(text, marker) ?? undefined)
          : undefined;
        return send(JSON.stringify(present ? { present: true, ...(evidence ? { evidence } : {}) } : { present: false }));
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
      selectQueue = config.select ?? [{ mode: 'provider-error' }];
      exampleQueue = config.example ?? [{ mode: 'valid' }];
      verifyQueue = config.verify ?? [{ mode: 'valid', present: 'auto', autoV2Marker: 'It is the plan that' }];
      counters.task = 0;
      counters.chunks = 0;
      counters.select = 0;
      counters.example = 0;
      counters.verify = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
