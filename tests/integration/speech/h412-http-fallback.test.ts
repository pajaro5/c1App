/**
 * H-412 · gateway de voz con HTTP falso (c1_test): TTS fallback Azure→Google
 * (503×3 → Google, ledger outcome fallback), cortacircuitos 5 fallos/5 min →
 * 10 min sin tocar Azure, TTS `tts_unavailable` + ledger error, y
 * transcribe/fallback Azure→Google. No usa claves reales ni red externa.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeAll, pool } from '../learner/helpers';
import {
	closeSpeech,
	resetSpeechGateway,
	synthesizeTts,
	transcribeSpeech
} from '../../../src/lib/server/speech';

const ENV_KEYS = [
	'AI_MODE',
	'SPEECH_PRIMARY',
	'SPEECH_FALLBACK',
	'AZURE_SPEECH_KEY',
	'AZURE_SPEECH_REGION',
	'AZURE_SPEECH_TTS_ENDPOINT',
	'AZURE_SPEECH_STT_ENDPOINT',
	'GOOGLE_TTS_ENDPOINT',
	'GOOGLE_STT_ENDPOINT',
	'GOOGLE_SPEECH_API_KEY',
	'SPEECH_RETRY_BASE_MS',
	'SPEECH_TIMEOUT_MS',
	'SPEECH_ASSESS_TIMEOUT_MS',
	'SPEECH_CIRCUIT_FAILS',
	'SPEECH_CIRCUIT_WINDOW_MS',
	'SPEECH_CIRCUIT_OPEN_MS'
] as const;
const savedEnv: Record<string, string | undefined> = {};

type Mode = 'ok' | 'fail';
const state = {
	ttsAzure: 'fail' as Mode,
	ttsGoogle: 'ok' as Mode,
	sttAzure: 'fail' as Mode,
	sttGoogle: 'ok' as Mode,
	counts: { ttsAzure: 0, ttsGoogle: 0, sttAzure: 0, sttGoogle: 0 }
};

function createFake(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void): http.Server {
	return http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => handler(req, res, Buffer.concat(chunks)));
	});
}

const azureTts = createFake((_req, res) => {
	state.counts.ttsAzure += 1;
	if (state.ttsAzure === 'fail') {
		res.writeHead(503).end('unavailable');
		return;
	}
	res.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end(Buffer.from('AZURE-AUDIO'));
});
const googleTts = createFake((_req, res, body) => {
	state.counts.ttsGoogle += 1;
	if (state.ttsGoogle === 'fail') {
		res.writeHead(503).end('unavailable');
		return;
	}
	const parsed = JSON.parse(body.toString('utf8')) as { input?: { text?: string } };
	res.writeHead(200, { 'Content-Type': 'application/json' }).end(
		JSON.stringify({
			audioContent: Buffer.from(`GOOGLE-AUDIO:${parsed.input?.text ?? ''}`).toString('base64')
		})
	);
});
const azureStt = createFake((_req, res) => {
	state.counts.sttAzure += 1;
	if (state.sttAzure === 'fail') {
		res.writeHead(503).end('unavailable');
		return;
	}
	res.writeHead(200, { 'Content-Type': 'application/json' }).end(
		JSON.stringify({
			RecognitionStatus: 'Success',
			DisplayText: 'Azure transcript.',
			NBest: [
				{
					Display: 'Azure transcript.',
					Words: [
						{ Word: 'Azure', Offset: 0, Duration: 5000000 },
						{ Word: 'transcript.', Offset: 5000000, Duration: 5000000 }
					]
				}
			]
		})
	);
});
const googleStt = createFake((_req, res) => {
	state.counts.sttGoogle += 1;
	if (state.sttGoogle === 'fail') {
		res.writeHead(503).end('unavailable');
		return;
	}
	res.writeHead(200, { 'Content-Type': 'application/json' }).end(
		JSON.stringify({
			results: [
				{
					alternatives: [
						{
							transcript: 'Google transcript.',
							confidence: 0.9,
							words: [
								{ word: 'Google', startTime: '0s', endTime: '0.4s' },
								{ word: 'transcript.', startTime: '0.4s', endTime: '0.9s' }
							]
						}
					]
				}
			]
		})
	);
});

function url(server: http.Server): string {
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function setEnv(): void {
	process.env.AI_MODE = 'fake';
	process.env.SPEECH_PRIMARY = 'azure';
	process.env.SPEECH_FALLBACK = 'google';
	process.env.AZURE_SPEECH_KEY = 'dummy-key';
	process.env.AZURE_SPEECH_REGION = 'eastus';
	process.env.AZURE_SPEECH_TTS_ENDPOINT = `${url(azureTts)}/tts`;
	process.env.AZURE_SPEECH_STT_ENDPOINT = `${url(azureStt)}/stt`;
	process.env.GOOGLE_TTS_ENDPOINT = `${url(googleTts)}/tts`;
	process.env.GOOGLE_STT_ENDPOINT = `${url(googleStt)}/stt`;
	delete process.env.GOOGLE_SPEECH_API_KEY;
	process.env.SPEECH_RETRY_BASE_MS = '0';
	process.env.SPEECH_TIMEOUT_MS = '1000';
	process.env.SPEECH_ASSESS_TIMEOUT_MS = '1000';
	process.env.SPEECH_CIRCUIT_FAILS = '5';
	process.env.SPEECH_CIRCUIT_WINDOW_MS = '300000';
	process.env.SPEECH_CIRCUIT_OPEN_MS = '600000';
}

async function cleanup(): Promise<void> {
	await pool.query(
		`delete from ai.tts_cache; delete from ai.usage_ledger where capability in ('tts','stt','assess')`
	);
}

beforeAll(async () => {
	for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
	await Promise.all(
		[azureTts, googleTts, azureStt, googleStt].map(
			(server) => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
		)
	);
	await cleanup();
});
afterAll(async () => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) delete process.env[key];
		else process.env[key] = savedEnv[key];
	}
	await Promise.all(
		[azureTts, googleTts, azureStt, googleStt].map(
			(server) => new Promise<void>((resolve) => server.close(() => resolve()))
		)
	);
	await cleanup().catch(() => undefined);
	await closeSpeech().catch(() => undefined);
	await closeAll().catch(() => undefined);
});
beforeEach(async () => {
	state.ttsAzure = 'fail';
	state.ttsGoogle = 'ok';
	state.sttAzure = 'fail';
	state.sttGoogle = 'ok';
	state.counts = { ttsAzure: 0, ttsGoogle: 0, sttAzure: 0, sttGoogle: 0 };
	setEnv();
	resetSpeechGateway();
	await cleanup();
});
afterEach(() => {
	resetSpeechGateway();
});

describe('H-412 · TTS/transcribe con HTTP falso', () => {
	it('TTS: Azure 503×3 → Google; ficha con audio Google y ledger outcome=fallback (provider google)', async () => {
		const result = await synthesizeTts({ learnerId: null, text: 'A phrase for fallback.' });
		expect(result).toMatchObject({ available: true, cached: false, provider: 'google' });
		const audio = Buffer.from((result.audioUrl ?? '').split(',')[1] ?? '', 'base64');
		expect(audio.toString('utf8')).toContain('GOOGLE-AUDIO:A phrase for fallback.');
		// 1 intento + 2 reintentos en Azure; después 1 en Google.
		expect(state.counts.ttsAzure).toBe(3);
		expect(state.counts.ttsGoogle).toBe(1);
		const ledger = await pool.query<{
			provider: string;
			capability: string;
			outcome: string;
			unit: string;
			units: string;
			cached: boolean;
			cost_usd: string;
			price_version: string;
		}>(
			`select provider, capability, outcome, unit, units, cached, cost_usd, price_version
			   from ai.usage_ledger where capability='tts'`
		);
		expect(ledger.rows).toHaveLength(1);
		expect(ledger.rows[0]).toMatchObject({
			provider: 'google',
			capability: 'tts',
			outcome: 'fallback',
			unit: 'chars',
			cached: false,
			price_version: 'speech-pricing-2026-12-22'
		});
		expect(Number(ledger.rows[0]!.units)).toBeGreaterThan(0);
		expect(Number(ledger.rows[0]!.cost_usd)).toBeGreaterThan(0);
	});

	it('cortacircuitos: 5 fallos de Azure en 5 min abren 10 min → TTS va directo a Google sin más peticiones a Azure', async () => {
		// 5 peticiones que fallan en ambos provedores → 5 fallos de Azure.
		state.ttsGoogle = 'fail';
		for (let index = 0; index < 5; index += 1) {
			const result = await synthesizeTts({ learnerId: null, text: `Failing phrase ${index}.` });
			expect(result).toMatchObject({ available: false, reason: 'tts_unavailable' });
		}
		expect(state.counts.ttsAzure).toBe(15); // 3 intentos × 5
		expect(state.counts.ttsGoogle).toBe(15); // Google también reintenta 2 veces (503 transitorio)
		const azureBefore = state.counts.ttsAzure;
		state.ttsGoogle = 'ok';
		const afterOpen = await synthesizeTts({ learnerId: null, text: 'After circuit opens.' });
		expect(afterOpen).toMatchObject({ available: true, provider: 'google' });
		expect(state.counts.ttsAzure).toBe(azureBefore);
		expect(state.counts.ttsGoogle).toBe(16);
		const fallbackLedger = await pool.query<{ outcome: string; provider: string }>(
			`select outcome, provider from ai.usage_ledger where outcome='fallback' and capability='tts'`
		);
		expect(fallbackLedger.rows).toHaveLength(1);
		expect(fallbackLedger.rows[0]).toMatchObject({ provider: 'google' });
	});

	it('TTS sin fallback disponible: Azure y Google 503 → available:false/tts_unavailable + ledger error (sin audio)', async () => {
		state.ttsGoogle = 'fail';
		const result = await synthesizeTts({ learnerId: null, text: 'No audio at all.' });
		expect(result).toEqual({ available: false, reason: 'tts_unavailable' });
		expect(state.counts.ttsAzure).toBe(3);
		expect(state.counts.ttsGoogle).toBe(3);
		const ledger = await pool.query<{ outcome: string; status: string; error_code: string; cost_usd: string }>(
			`select outcome, status, error_code, cost_usd from ai.usage_ledger where capability='tts'`
		);
		expect(ledger.rows).toHaveLength(1);
		expect(ledger.rows[0]).toMatchObject({ outcome: 'error', status: 'error' });
		expect(ledger.rows[0]!.error_code).toBeTruthy();
		expect(Number(ledger.rows[0]!.cost_usd)).toBe(0);
	});

	it('transcribe: Azure STT 503×3 → Google; texto/palabras normalizados y ledger stt outcome=fallback', async () => {
		const result = await transcribeSpeech({
			learnerId: null,
			audio: Buffer.from('fake-audio'),
			mimeType: 'audio/wav'
		});
		expect(result).toMatchObject({ provider: 'google', text: 'Google transcript.' });
		expect(result.words.map((word) => word.w)).toEqual(['Google', 'transcript.']);
		expect(result.words[0]).toMatchObject({ startMs: 0, endMs: 400 });
		expect(state.counts.sttAzure).toBe(3);
		expect(state.counts.sttGoogle).toBe(1);
		const ledger = await pool.query<{ provider: string; capability: string; outcome: string; unit: string }>(
			`select provider, capability, outcome, unit from ai.usage_ledger where capability='stt'`
		);
		expect(ledger.rows).toHaveLength(1);
		expect(ledger.rows[0]).toMatchObject({
			provider: 'google',
			capability: 'stt',
			outcome: 'fallback',
			unit: 'seconds'
		});
	});

	it('transcribe con Azure OK: no llama a Google y normaliza Offset/Duration (ticks 100 ns) a ms', async () => {
		state.sttAzure = 'ok';
		const result = await transcribeSpeech({
			learnerId: null,
			audio: Buffer.from('fake-audio'),
			mimeType: 'audio/wav'
		});
		expect(result).toMatchObject({ provider: 'azure', text: 'Azure transcript.' });
		expect(result.words[0]).toMatchObject({ w: 'Azure', startMs: 0, endMs: 500 });
		expect(result.words[1]).toMatchObject({ w: 'transcript.', startMs: 500, endMs: 1000 });
		expect(state.counts.sttAzure).toBe(1);
		expect(state.counts.sttGoogle).toBe(0);
		const ledger = await pool.query<{ outcome: string; provider: string; capability: string }>(
			`select outcome, provider, capability from ai.usage_ledger where capability='stt'`
		);
		expect(ledger.rows[0]).toMatchObject({ outcome: 'ok', provider: 'azure', capability: 'stt' });
	});
});
