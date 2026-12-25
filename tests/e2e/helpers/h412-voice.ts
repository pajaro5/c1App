import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { APIRequestContext, APIResponse, Page } from '@playwright/test';

/**
 * Helpers H-412 para `h412-voice.e2e.ts`:
 * - `startFakeSpeechHttp()`: HTTP falso local de Azure Speech (TTS/STT/assess)
 *   y Google (TTS/STT). Azure STT/assess: `POST /azure/stt?language=…` con
 *   cabecera `Pronunciation-Assessment` (base64 JSON con `ReferenceText` y
 *   `EnableProsodyAssessment`); respuesta `NBest[0].PronunciationAssessment`
 *   (`AccuracyScore`/`FluencyScore`/`CompletenessScore`/`ProsodyScore`).
 *   Google `assess` nunca se llama (el adaptador lanza `AssessmentUnavailable`).
 *   Modos mutables (`azureAssess: ok|fail|no-assessment`, `googleStt: ok|fail`,
 *   `azureTts`, `googleTts`) para forzar 503 persistentes, DLQ y unavailable.
 *   Espía método/URL/cabeceras/body/assessment para verificar Bearer/claves
 *   dummy/`ReferenceText`/prosodia en-GB y que nunca se envía audio al LLM.
 * - `audioFixture()`: WAV mínimo con marcador único en los bytes (para
 *   comprobar que audio/transcript no se filtran a HTML/`__data.json`/admin/URL).
 * - Llamadas a las APIs `/api/v1/voice/*` con la sesión de la página (cookies;
 *   `Origin` para CSRF): status, tts, assessments (multipart), GET y retry.
 *
 * El servidor de la app (Playwright webServer) corre con `AI_MODE=fake` +
 * `SPEECH_PRIMARY=fake`: los assessments se crean `pending` y el worker con
 * `httpSpeechWorkerEnv()` (env override) es quien llama al HTTP falso. TTS
 * fallback/cortacircuitos/adaptadores quedan en la integración de auth; aquí se
 * cubren API TTS fake/caché/tope y assess HTTP falso (Azure/Google).
 */

export const SPEECH_FAKE_AZURE_KEY = 'test-key-h412-azure-not-real';
export const SPEECH_FAKE_GOOGLE_KEY = 'test-key-h412-google-not-real';

export type FakeSpeechMode = 'ok' | 'fail' | 'no-assessment';

export interface FakeSpeechState {
  azureAssess: FakeSpeechMode;
  azureTts: 'ok' | 'fail';
  googleStt: 'ok' | 'fail';
  googleTts: 'ok' | 'fail';
}

export interface CapturedSpeechRequest {
  kind: 'azure-tts' | 'azure-stt' | 'azure-assess' | 'google-tts' | 'google-stt';
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  json: Record<string, unknown> | null;
  /** Cabecera `Pronunciation-Assessment` decodificada (solo azure-assess). */
  assessment: Record<string, unknown> | null;
}

export interface FakeSpeechHttp {
  url: string;
  port: number;
  state: FakeSpeechState;
  requests: CapturedSpeechRequest[];
  urls: {
    azureTts: string;
    azureStt: string;
    googleTts: string;
    googleStt: string;
  };
  close(): Promise<void>;
}

function parseAssessmentHeader(value: string | string[] | undefined): Record<string, unknown> | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** HTTP falso local Azure/Google para el worker de assess (y TTS/STT por si acaso). */
export async function startFakeSpeechHttp(): Promise<FakeSpeechHttp> {
  const state: FakeSpeechState = {
    azureAssess: 'ok',
    azureTts: 'ok',
    googleStt: 'ok',
    googleTts: 'ok',
  };
  const requests: CapturedSpeechRequest[] = [];
  let count = 0;
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      raw += chunk;
    });
    request.on('end', () => {
      const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      const headers = request.headers;
      let json: Record<string, unknown> | null = null;
      if (raw.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            json = parsed as Record<string, unknown>;
          }
        } catch {
          /* body SSML/audio */
        }
      }
      const isAssess = pathname.startsWith('/azure/stt') && headers['pronunciation-assessment'] !== undefined;
      const kind: CapturedSpeechRequest['kind'] = pathname.startsWith('/azure/tts')
        ? 'azure-tts'
        : pathname.startsWith('/azure/stt')
          ? isAssess
            ? 'azure-assess'
            : 'azure-stt'
          : pathname.startsWith('/google/tts')
            ? 'google-tts'
            : 'google-stt';
      requests.push({
        kind,
        method: request.method ?? '',
        url: request.url ?? '',
        headers,
        rawBody: raw,
        json,
        assessment: isAssess ? parseAssessmentHeader(headers['pronunciation-assessment']) : null,
      });
      count += 1;
      const sendJson = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      const fail = () => sendJson(503, { error: { message: 'service unavailable (fake)' } });
      if (kind === 'azure-tts') {
        if (state.azureTts === 'fail') return fail();
        response.writeHead(200, { 'content-type': 'audio/mpeg' });
        response.end(Buffer.concat([Buffer.from('ID3'), Buffer.from(`azure-tts-${count}`)]));
        return;
      }
      if (kind === 'azure-stt' || kind === 'azure-assess') {
        if (kind === 'azure-assess') {
          if (state.azureAssess === 'fail') return fail();
          if (state.azureAssess === 'no-assessment') {
            return sendJson(200, {
              RecognitionStatus: 'Success',
              DisplayText: 'Azure transcript without assessment.',
              NBest: [
                {
                  Display: 'Azure transcript without assessment.',
                  Confidence: 0.9,
                  Words: [{ Word: 'Azure', Offset: 0, Duration: 5_000_000, Confidence: 0.9 }],
                },
              ],
            });
          }
        }
        const wordList = [
          { Word: 'Azure', Offset: 0, Duration: 5_000_000, Confidence: 0.9 },
          { Word: 'speech', Offset: 5_000_000, Duration: 4_000_000, Confidence: 0.9 },
        ];
        const best: Record<string, unknown> = {
          Display: 'Azure transcript for assessment.',
          Confidence: 0.9,
          Words: wordList,
        };
        if (kind === 'azure-assess') {
          best.PronunciationAssessment = {
            AccuracyScore: 81.5,
            FluencyScore: 79.25,
            CompletenessScore: 88,
            ProsodyScore: 73.5,
            PronScore: 80.5,
          };
        }
        return sendJson(200, {
          RecognitionStatus: 'Success',
          DisplayText: 'Azure transcript for assessment.',
          NBest: [best],
        });
      }
      if (kind === 'google-tts') {
        if (state.googleTts === 'fail') return fail();
        return sendJson(200, {
          audioContent: Buffer.concat([Buffer.from('ID3'), Buffer.from('google-tts')]).toString('base64'),
        });
      }
      if (state.googleStt === 'fail') return fail();
      return sendJson(200, {
        results: [
          {
            alternatives: [
              {
                transcript: 'Google transcript for assessment.',
                confidence: 0.9,
                words: [
                  { word: 'Google', startTime: '0s', endTime: '0.5s' },
                  { word: 'speech', startTime: '0.5s', endTime: '0.9s' },
                ],
              },
            ],
          },
        ],
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}`;
  return {
    url: base,
    port,
    state,
    requests,
    urls: {
      azureTts: `${base}/azure/tts`,
      azureStt: `${base}/azure/stt`,
      googleTts: `${base}/google/tts`,
      googleStt: `${base}/google/stt`,
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/** WAV mínimo (PCM 16-bit mono 8 kHz, 0,2 s de silencio) con marcador en los bytes. */
export function audioFixture(marker: string): { buffer: Buffer; mimeType: string; name: string } {
  const sampleRate = 8000;
  const channels = 1;
  const bits = 16;
  const samples = Math.floor(sampleRate * 0.2);
  const dataSize = samples * channels * (bits / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * (bits / 8), 28);
  header.writeUInt16LE(channels * (bits / 8), 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  const markerBytes = Buffer.from(`h412audio:${marker}:`, 'utf8');
  const data = Buffer.alloc(dataSize);
  markerBytes.copy(data, 0, 0, Math.min(markerBytes.length, dataSize));
  return { buffer: Buffer.concat([header, data]), mimeType: 'audio/wav', name: 'clip.wav' };
}

export function newAttemptId(): string {
  return randomUUID();
}

function originOf(page: Page): string {
  return new URL(page.url()).origin;
}

export interface ApiResult<T = Record<string, unknown>> {
  status: number;
  body: T;
  text: string;
}

async function readResult<T>(response: APIResponse): Promise<ApiResult<T>> {
  const text = await response.text();
  let body = {} as T;
  try {
    body = JSON.parse(text) as T;
  } catch {
    /* no JSON */
  }
  return { status: response.status(), body, text };
}

export async function voiceStatus(page: Page): Promise<ApiResult<Record<string, unknown>>> {
  const response = await page.request.get('/api/v1/voice/status', {
    headers: { accept: 'application/json' },
  });
  return readResult(response);
}

export async function voiceTts(
  page: Page,
  body: { text: string; format?: string },
): Promise<ApiResult<Record<string, unknown>>> {
  const response = await page.request.post('/api/v1/voice/tts', {
    data: body,
    headers: { origin: originOf(page), accept: 'application/json' },
  });
  return readResult(response);
}

export interface SpeechSubmitInput {
  audio: { buffer: Buffer; mimeType: string; name: string };
  attemptId: string;
  context?: string;
  scripted?: boolean;
  /** `null`/`undefined` → no se envía el campo (scripted=false). */
  referenceText?: string | null;
  /** Permite omitir campos para probar validaciones. */
  omit?: {
    audio?: boolean;
    attemptId?: boolean;
    context?: boolean;
    scripted?: boolean;
    referenceText?: boolean;
  };
}

export async function submitSpeech(
  page: Page,
  input: SpeechSubmitInput,
): Promise<ApiResult<Record<string, unknown>>> {
  const multipart: Record<string, string | { name: string; mimeType: string; buffer: Buffer }> = {};
  if (!input.omit?.audio) {
    multipart.audio = {
      name: input.audio.name,
      mimeType: input.audio.mimeType,
      buffer: input.audio.buffer,
    };
  } else {
    // multipart sin audio: envía otro campo para que el body siga siendo multipart
    multipart.padding = 'no-audio';
  }
  if (!input.omit?.attemptId) multipart.attemptId = input.attemptId;
  if (!input.omit?.context && input.context !== undefined) multipart.context = input.context;
  if (!input.omit?.scripted && input.scripted !== undefined) multipart.scripted = String(input.scripted);
  if (
    !input.omit?.referenceText &&
    input.referenceText !== undefined &&
    input.referenceText !== null &&
    input.referenceText.length > 0
  ) {
    multipart.referenceText = input.referenceText;
  }
  const response = await page.request.post('/api/v1/voice/assessments', {
    multipart,
    headers: { origin: originOf(page), accept: 'application/json' },
  });
  return readResult(response);
}

export async function getSpeech(
  page: Page,
  assessmentId: string,
): Promise<ApiResult<Record<string, unknown>>> {
  const response = await page.request.get(`/api/v1/voice/assessments/${assessmentId}`, {
    headers: { accept: 'application/json' },
  });
  return readResult(response);
}

export async function retrySpeech(
  page: Page,
  assessmentId: string,
): Promise<ApiResult<Record<string, unknown>>> {
  const response = await page.request.post(`/api/v1/voice/assessments/${assessmentId}/retry`, {
    headers: { origin: originOf(page), accept: 'application/json' },
  });
  return readResult(response);
}

/** Extrae `assessmentId` de la respuesta 202 `{assessmentId,status}`. */
export function assessmentIdOf(result: ApiResult<Record<string, unknown>>): string {
  const id = result.body.assessmentId ?? result.body.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error(`Respuesta sin assessmentId: ${result.text.slice(0, 200)}`);
  }
  return id;
}

export type { APIRequestContext };
