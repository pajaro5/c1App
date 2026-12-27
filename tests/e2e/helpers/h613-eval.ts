import http from 'node:http';

/**
 * H-613 · HTTP falso local para `challenge-v1` (rerun 1 corrida / panel 3
 * corridas). Nunca llama a DeepSeek/Azure reales; responde el esquema
 * `challenge-v1` con la banda pedida en `responses` (en orden de corrida).
 * El worker `--challenges --once` usa `realWritingWorkerEnv(fake.url)`.
 */

export type FakeChallengeMode = 'valid' | 'provider-error' | 'invalid-json' | 'invalid-schema';

export interface FakeChallengeResponse {
  mode?: FakeChallengeMode;
  /** Banda devuelta por el evaluador (0–5). */
  band?: number;
}

export interface CapturedChallengeRequest {
  promptText: string;
  learnerText: string;
  criterion: string;
  learnerQuote: string;
  firstBand: number | null;
  requestedBand: number | null;
  requestIndex: number;
}

export interface FakeChallengeLlm {
  url: string;
  port: number;
  requests: CapturedChallengeRequest[];
  close(): Promise<void>;
}

function lastBlock(prompt: string, openTag: string, closeTag: string): string {
  const lower = prompt.toLowerCase();
  const close = lower.lastIndexOf(closeTag);
  const open = close >= 0 ? lower.lastIndexOf(openTag, close) : -1;
  if (open < 0 || close < 0 || close <= open) return '';
  return prompt.slice(open + openTag.length, close).trim();
}

function field(block: string, name: string): string {
  const match = block.match(new RegExp(`^\\s*${name}\\s*:\\s*(.*)$`, 'im'));
  return match?.[1]?.trim() ?? '';
}

function intField(value: string): number | null {
  return /^\d+$/.test(value) ? Number(value) : null;
}

function parseRequest(promptText: string, index: number): CapturedChallengeRequest {
  const challenge = lastBlock(promptText, '<challenge>', '</challenge>');
  return {
    promptText,
    learnerText: lastBlock(promptText, '<learner_text>', '</learner_text>'),
    criterion: field(challenge, 'criterion') || 'language',
    learnerQuote: field(challenge, 'learner_quote'),
    firstBand: intField(field(challenge, 'first_band')),
    requestedBand: intField(field(challenge, 'requested_band')),
    requestIndex: index,
  };
}

function literalQuote(learnerText: string, learnerQuote: string): string {
  const quote = learnerQuote.trim();
  if (quote.length >= 3 && quote.length <= 200 && learnerText.includes(quote)) return quote;
  const normalized = learnerText.replace(/\s+/g, ' ').trim();
  const sentence = normalized.split(/(?<=[.!?])\s+/)[0] ?? normalized;
  return sentence.slice(0, 200);
}

export async function startFakeChallengeLlm(options: {
  responses: FakeChallengeResponse[];
}): Promise<FakeChallengeLlm> {
  const requests: CapturedChallengeRequest[] = [];
  let count = 0;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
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
      const index = count;
      const captured = parseRequest(promptText, index);
      requests.push(captured);
      const selected = options.responses[Math.min(count, options.responses.length - 1)] ?? {
        mode: 'valid' as const,
      };
      count += 1;
      const mode = selected.mode ?? 'valid';
      if (mode === 'provider-error') {
        response.writeHead(503, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'service unavailable' } }));
        return;
      }
      let content: string;
      if (mode === 'invalid-json') {
        content = 'this is not a JSON evaluation';
      } else {
        const band = selected.band ?? 3;
        const criterion = captured.criterion || 'language';
        const quote = literalQuote(captured.learnerText, captured.learnerQuote);
        const output =
          mode === 'invalid-schema'
            ? { schema_version: 'challenge-v1', criterion, band: 99, evidence: [], explanation: '' }
            : {
                schema_version: 'challenge-v1',
                criterion,
                band,
                evidence: [{ quote, note: 'The sentence is clear and relevant.' }],
                explanation: 'The whole text supports this band and not the next one up.',
                learner_quote_supports_higher_band: true,
              };
        content = JSON.stringify(output);
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 700, completion_tokens: 220, total_tokens: 920 },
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
