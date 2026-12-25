import http from 'node:http';

/**
 * Helpers H-411 para el e2e de evaluación Writing asíncrona:
 * - `startFakeWritingLlm()`: HTTP falso OpenAI/DeepSeek compatible que responde
 *   `EvaluationOutput` (`eval-output-v1`) al evaluador H-410/H-411. Trabaja en
 *   **secuencia por petición** (`responses[]`, la última se repite) para forzar:
 *   - `valid` (bandas configurables por corrida; citas/strength/mejoras
 *     construidas con trozos reales del texto del alumno que va en
 *     `<learner_text>…</learner_text>`),
 *   - `invalid-json` (contenido no JSON), `provider-error` (503),
 *   - `invalid-schema` (criterio faltante / banda fuera de rango),
 *   - `no-evidence` (cita inventada en un criterio → sin banda),
 *   - `invalid-strength` (cita de strength inventada),
 *   - `copy-suggestion` (mejora con 6+ palabras seguidas del texto),
 *   - `extra-improvement` (3 mejoras → schema inválido).
 *   Guarda cada petición (método, URL, cabeceras, body, texto del alumno
 *   extraído) para espiar Bearer/model/temperature/response_format/stream y que
 *   el prompt no lleve PII/claves; nunca usa DeepSeek real.
 *
 * La secuencia exacta de peticiones (2 corridas, 3.ª si dispersión, reintentos
 * de JSON inválido) la fija el contrato de auth; el spec se ajusta al “árbol
 * listo H-411”.
 */

export const WRITING_FAKE_KEY = 'test-key-h411-not-real';
export const WRITING_CRITERIA = [
  'content',
  'communicative_achievement',
  'organisation',
  'language',
] as const;
export type WritingCriterion = (typeof WRITING_CRITERIA)[number];

export type FakeWritingMode =
  | 'valid'
  | 'invalid-json'
  | 'provider-error'
  | 'invalid-schema'
  | 'missing-criterion'
  | 'band-out-of-range'
  | 'no-evidence'
  | 'invalid-strength'
  | 'copy-suggestion'
  | 'extra-improvement';

export interface FakeWritingResponse {
  mode?: FakeWritingMode;
  /** Bandas por criterio (orden WRITING_CRITERIA) para `valid`. */
  bands?: number[];
  /** Criterio afectado por `no-evidence` (por defecto `language`). */
  criterion?: WritingCriterion;
  /** 2.º criterio sin evidencia (opcional). */
  criterion2?: WritingCriterion;
}

export interface CapturedWritingRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  rawBody: string;
  promptText: string;
  learnerText: string;
}

export interface FakeWritingLlm {
  url: string;
  port: number;
  requests: CapturedWritingRequest[];
  close(): Promise<void>;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function extractLearnerText(promptText: string, fallback: string): string {
  // El prompt de `writing-eval-v1` menciona `<learner_text>` también en las
  // instrucciones (sin cierre); un regex no-greedy desde la primera apertura
  // capturaba instrucciones + ensayo y las citas dejaban de existir en el
  // ensayo (partial falso). El bloque real es el último `<learner_text>` antes
  // del último `</learner_text>`.
  const lower = promptText.toLowerCase();
  const close = lower.lastIndexOf('</learner_text>');
  const open = close >= 0 ? lower.lastIndexOf('<learner_text>', close) : -1;
  const raw = open >= 0 && close > open ? promptText.slice(open + '<learner_text>'.length, close) : fallback;
  const text = normalize(raw);
  return text.length > 0 ? text : fallback;
}

function quoteFromText(learnerText: string): string {
  // Trozo literal del texto (≤ 200) que el validador de content puede localizar.
  const words = learnerText.split(' ').filter(Boolean);
  let quote = words.slice(0, Math.min(12, words.length)).join(' ');
  if (quote.length < 3) quote = learnerText.slice(0, Math.min(60, learnerText.length));
  if (quote.length > 200) quote = quote.slice(0, 200).trimEnd();
  return quote;
}

function buildOutput(
  response: FakeWritingResponse,
  learnerText: string,
): Record<string, unknown> | null {
  const mode = response.mode ?? 'valid';
  if (mode === 'invalid-json' || mode === 'provider-error') return null;
  const bands = response.bands ?? [4, 4, 4, 4];
  const quote = quoteFromText(learnerText);
  const affected = response.criterion ?? 'language';
  const affected2 = response.criterion2;
  const criteria = WRITING_CRITERIA.map((criterion, index) => {
    const band = mode === 'band-out-of-range' && index === 0 ? 9 : (bands[index] ?? 4);
    const noEvidence = mode === 'no-evidence' && (criterion === affected || criterion === affected2);
    return {
      criterion,
      band,
      evidence: [
        {
          quote: noEvidence ? 'not in the essay' : quote,
          note: `Evidence for ${criterion}.`,
        },
      ],
      reason: `Band ${band} for ${criterion}.`,
    };
  });
  if (mode === 'missing-criterion') {
    criteria.pop();
  }
  const strength = {
    criterion: 'content',
    quote: mode === 'invalid-strength' ? 'not in the essay' : quote,
    note: 'Clear response to the task.',
  };
  const improvements: Array<Record<string, unknown>> = [
    {
      criterion: mode === 'copy-suggestion' ? 'language' : 'language',
      quote,
      // 8 palabras seguidas del texto (≤300 chars): schema válido, pero la
      // regla ADR-016 (6+ palabras seguidas) descarta la mejora.
      suggestion:
        mode === 'copy-suggestion'
          ? learnerText.split(' ').slice(0, 8).join(' ')
          : 'Try a clearer link between these ideas.',
    },
  ];
  if (mode === 'extra-improvement') {
    improvements.push(
      {
        criterion: 'organisation',
        quote,
        suggestion: 'Open with a short topic sentence.',
      },
      {
        criterion: 'content',
        quote,
        suggestion: 'Add one concrete example.',
      },
    );
  }
  return {
    schema_version: 'eval-output-v1',
    task_fulfilled: true,
    off_topic: false,
    criteria,
    strength,
    improvements,
  };
}

/** HTTP falso OpenAI-compatible para el evaluador Writing (secuencia por petición). */
export async function startFakeWritingLlm(
  options: {
    responses?: FakeWritingResponse[];
    /** Texto de reserva si el prompt no trae `<learner_text>` (no debería). */
    learnerText?: string;
  } = {},
): Promise<FakeWritingLlm> {
  const responses =
    options.responses && options.responses.length > 0
      ? options.responses
      : (Array.from({ length: 8 }, () => ({ mode: 'valid' as const, bands: [4, 4, 4, 4] })) as FakeWritingResponse[]);
  const fallbackText = options.learnerText ?? '';
  const requests: CapturedWritingRequest[] = [];
  let count = 0;
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      raw += chunk;
    });
    request.on('end', () => {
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
      const learnerText = extractLearnerText(promptText, fallbackText);
      requests.push({
        method: request.method ?? '',
        url: request.url ?? '',
        headers: request.headers,
        body,
        rawBody: raw,
        promptText,
        learnerText,
      });
      const selected = responses[Math.min(count, responses.length - 1)] ?? { mode: 'valid' as const };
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
        const output = buildOutput(selected, learnerText);
        content = JSON.stringify(output ?? {});
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 900, completion_tokens: 350, total_tokens: 1250 },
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
