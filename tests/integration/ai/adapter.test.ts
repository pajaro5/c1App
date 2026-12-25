/**
 * H-410 · Adaptador LLM, minimización, consentimiento, ledger y ChunkProposer.
 * Todo con HTTP falso local y dobles; sin DEEPSEEK_API_KEY real ni red externa.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { AiConfigError, loadAiConfig } from '../../../src/lib/server/modules/ai/domain/config';
import { redactPii } from '../../../src/lib/server/modules/ai/domain/text';
import {
	buildEvaluationOutput,
	computeBudgetState,
	estimateLlmCostUsd,
	parseEvaluationOutput,
	WRITING_CRITERIA
} from '../../../src/lib/server/modules/ai/domain/eval';
import { createDeepSeekClient } from '../../../src/lib/server/modules/ai/infrastructure/deepseek-client';
import {
	createFakeWritingEvaluator,
	createWritingEvaluator
} from '../../../src/lib/server/modules/ai/application/evaluator';
import { createRealChunkProposer } from '../../../src/lib/server/ai-chunk-proposer';
import {
	anchor,
	deepseekEnv,
	makeContentGateway,
	makeOutput,
	memoryUsage,
	startFakeDeepSeek,
	type FakeDeepSeekServer
} from './fixtures';

const servers: FakeDeepSeekServer[] = [];
async function server(
	respond: Parameters<typeof startFakeDeepSeek>[0]
): Promise<FakeDeepSeekServer> {
	const started = await startFakeDeepSeek(respond);
	servers.push(started);
	return started;
}
afterEach(async () => {
	while (servers.length > 0) await servers.pop()!.close();
});

describe('H-410 · configuración AI_MODE/LLM_* (llm.md §6)', () => {
	it('fake por defecto: sin clave, modelo fake; ignora LLM_PROVIDER', () => {
		const config = loadAiConfig({});
		expect(config).toMatchObject({
			mode: 'fake',
			provider: 'fake',
			model: 'fake',
			apiKey: null,
			baseUrl: null,
			budgetUsd: 1,
			rubricTimeoutMs: 60_000,
			shortTimeoutMs: 15_000,
			fakeProfile: 'pass'
		});
	});
	it('real con variables: deepseek, base normalizada, modelo, presupuesto', () => {
		const config = loadAiConfig(
			deepseekEnv('https://api.deepseek.com/', {
				AI_LLM_BUDGET_USD_PER_LEARNER: '2.5',
				LLM_FAKE_PROFILE: 'fail'
			})
		);
		expect(config).toMatchObject({
			mode: 'real',
			provider: 'deepseek',
			model: 'deepseek-flash',
			apiKey: 'test-key-not-real',
			baseUrl: 'https://api.deepseek.com',
			budgetUsd: 2.5,
			fakeProfile: 'fail'
		});
	});
	it('AI_MODE=real sin variables → error con la lista de faltantes; no arranca', () => {
		expect(() => loadAiConfig({ AI_MODE: 'real' })).toThrow(AiConfigError);
		try {
			loadAiConfig({ AI_MODE: 'real' });
		} catch (caught) {
			expect(caught).toBeInstanceOf(AiConfigError);
			expect((caught as AiConfigError).missing).toEqual([
				'LLM_PROVIDER',
				'DEEPSEEK_API_KEY',
				'DEEPSEEK_BASE_URL',
				'LLM_MODEL'
			]);
		}
		for (const key of ['LLM_PROVIDER', 'DEEPSEEK_API_KEY', 'DEEPSEEK_BASE_URL', 'LLM_MODEL']) {
			const env = deepseekEnv('http://127.0.0.1:1');
			delete env[key];
			expect(() => loadAiConfig(env), key).toThrow(AiConfigError);
		}
	});
	it('valores inválidos → error; nunca incluye la clave en el mensaje', () => {
		expect(() => loadAiConfig({ AI_MODE: 'other' })).toThrow(AiConfigError);
		expect(() => loadAiConfig({ AI_MODE: 'fake', LLM_FAKE_PROFILE: 'weird' })).toThrow(AiConfigError);
		const env = deepseekEnv('http://127.0.0.1:1', { DEEPSEEK_API_KEY: 'sk-super-secret-value' });
		delete env.LLM_MODEL;
		try {
			loadAiConfig(env);
		} catch (caught) {
			expect(String((caught as Error).message)).not.toContain('sk-super-secret-value');
		}
	});
});

describe('H-410 · minimización (llm.md §3)', () => {
	it('reemplaza correos y teléfonos por [redacted] sin tocar el resto', () => {
		const text =
			'Contact me at student.name+tag@example.co.uk or +34 600 123 456, or (555) 123-4567. In 2026 I wrote 3 essays (score 4.5).';
		const redacted = redactPii(text);
		expect(redacted).not.toContain('student.name');
		expect(redacted).not.toContain('600 123 456');
		expect(redacted).not.toContain('(555) 123-4567');
		expect(redacted.match(/\[redacted\]/g)?.length).toBe(3);
		expect(redacted).toContain('In 2026 I wrote 3 essays (score 4.5).');
	});
	it('texto sin PII queda igual', () => {
		expect(redactPii('A normal sentence about the environment.')).toBe(
			'A normal sentence about the environment.'
		);
	});
});

describe('H-410 · cliente DeepSeek OpenAI-compatible (HTTP falso)', () => {
	it('envía model/messages/temperature/response_format/stream y Bearer; devuelve JSON + usage', async () => {
		const fake = await server(() => ({
			body: {
				choices: [{ message: { content: JSON.stringify(makeOutput({ content: 4, communicative_achievement: 3, organisation: 4, language: 3 })) } }],
				usage: { prompt_tokens: 321, completion_tokens: 123, total_tokens: 444 }
			}
		}));
		const config = loadAiConfig(deepseekEnv(`${fake.url}/v1`));
		const client = createDeepSeekClient({ config });
		const result = await client.completeJson({
			purpose: 'writing_eval',
			messages: [{ role: 'user', content: 'PROMPT' }],
			temperature: 0.2,
			timeoutMs: 5000,
			validate: (data) => {
				const parsed = parseEvaluationOutput(data, WRITING_CRITERIA);
				return parsed.ok ? { ok: true as const, value: parsed } : { ok: false, issues: parsed.issues };
			}
		});
		expect(result.attempts).toBe(1);
		expect(result.data.ok).toBe(true);
		expect(result.usage).toEqual({ promptTokens: 321, completionTokens: 123, totalTokens: 444 });
		expect(result.provider).toBe('deepseek');
		expect(fake.requests).toHaveLength(1);
		const request = fake.requests[0]!;
		expect(request.headers.authorization).toBe('Bearer test-key-not-real');
		expect(request.body).toMatchObject({
			model: 'deepseek-flash',
			temperature: 0.2,
			response_format: { type: 'json_object' },
			stream: false
		});
		expect(request.body.messages).toEqual([{ role: 'user', content: 'PROMPT' }]);
	});
	it('503 dos veces y luego 200: 2 reintentos transitorios (3 intentos)', async () => {
		const fake = await server(({ index }) =>
			index < 2
				? { status: 503, body: { error: 'busy' } }
				: {
						body: {
							choices: [{ message: { content: JSON.stringify(makeOutput({ content: 3, communicative_achievement: 3, organisation: 3, language: 3 })) } }],
							usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
						}
					}
		);
		const config = loadAiConfig(deepseekEnv(fake.url));
		const client = createDeepSeekClient({ config });
		const result = await client.completeJson({
			purpose: 'writing_eval',
			messages: [{ role: 'user', content: 'P' }],
			temperature: 0.2,
			timeoutMs: 5000,
			validate: (data) => ({ ok: true as const, value: data })
		});
		expect(result.attempts).toBe(3);
		expect(fake.requests).toHaveLength(3);
	});
	it('503 persistente: error http reintentable, 3 intentos; 400 no reintenta', async () => {
		const busy = await server(() => ({ status: 503, body: { error: 'down' } }));
		const config = loadAiConfig(deepseekEnv(busy.url));
		const client = createDeepSeekClient({ config });
		await expect(
			client.completeJson({
				purpose: 'writing_eval',
				messages: [{ role: 'user', content: 'P' }],
				temperature: 0.2,
				timeoutMs: 5000,
				validate: (data) => ({ ok: true as const, value: data })
			})
		).rejects.toMatchObject({ code: 'http', status: 503, attempts: 3 });
		expect(busy.requests).toHaveLength(3);

		const bad = await server(() => ({ status: 400, body: { error: 'bad' } }));
		const badClient = createDeepSeekClient({ config: loadAiConfig(deepseekEnv(bad.url)) });
		await expect(
			badClient.completeJson({
				purpose: 'writing_eval',
				messages: [{ role: 'user', content: 'P' }],
				temperature: 0.2,
				timeoutMs: 5000,
				validate: (data) => ({ ok: true as const, value: data })
			})
		).rejects.toMatchObject({ code: 'http', status: 400, attempts: 1 });
		expect(bad.requests).toHaveLength(1);
	});
	it('JSON inválido o schema inválido: 1 reintento y luego error (2 intentos)', async () => {
		const invalidJson = await server(() => ({
			body: { choices: [{ message: { content: 'not json at all' } }], usage: {} }
		}));
		const client = createDeepSeekClient({ config: loadAiConfig(deepseekEnv(invalidJson.url)) });
		await expect(
			client.completeJson({
				purpose: 'writing_eval',
				messages: [{ role: 'user', content: 'P' }],
				temperature: 0.2,
				timeoutMs: 5000,
				validate: (data) => ({ ok: true as const, value: data })
			})
		).rejects.toMatchObject({ code: 'invalid_json', attempts: 2 });
		expect(invalidJson.requests).toHaveLength(2);

		const badSchema = await server(() => ({
			body: { choices: [{ message: { content: JSON.stringify({ schema_version: 'nope' }) } }], usage: {} }
		}));
		const schemaClient = createDeepSeekClient({ config: loadAiConfig(deepseekEnv(badSchema.url)) });
		await expect(
			schemaClient.completeJson({
				purpose: 'writing_eval',
				messages: [{ role: 'user', content: 'P' }],
				temperature: 0.2,
				timeoutMs: 5000,
				validate: (data) => {
					const parsed = parseEvaluationOutput(data, WRITING_CRITERIA);
					return parsed.ok ? { ok: true as const, value: parsed } : { ok: false, issues: parsed.issues };
				}
			})
		).rejects.toMatchObject({ code: 'invalid_output', attempts: 2 });
		expect(badSchema.requests).toHaveLength(2);
	});
	it('timeout: corta a los N ms, reintenta 2 veces y falla con timeout', async () => {
		const slow = await server(() => ({ delayMs: 300, body: {} }));
		const config = loadAiConfig(deepseekEnv(slow.url, { LLM_TIMEOUT_RUBRIC_MS: '25' }));
		const client = createDeepSeekClient({ config });
		await expect(
			client.completeJson({
				purpose: 'writing_eval',
				messages: [{ role: 'user', content: 'P' }],
				temperature: 0.2,
				timeoutMs: config.rubricTimeoutMs,
				validate: (data) => ({ ok: true as const, value: data })
			})
		).rejects.toMatchObject({ code: 'timeout', attempts: 3 });
		expect(slow.requests).toHaveLength(3);
	});
	it('reintento de JSON inválido puede recuperar en el segundo intento', async () => {
		const fake = await server(({ index }) =>
			index === 0
				? { body: { choices: [{ message: { content: '{"oops":' } }], usage: {} } }
				: {
						body: {
							choices: [{ message: { content: JSON.stringify(makeOutput({ content: 3, communicative_achievement: 3, organisation: 3, language: 3 })) } }],
							usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
						}
					}
		);
		const client = createDeepSeekClient({ config: loadAiConfig(deepseekEnv(fake.url)) });
		const result = await client.completeJson({
			purpose: 'writing_eval',
			messages: [{ role: 'user', content: 'P' }],
			temperature: 0.2,
			timeoutMs: 5000,
			validate: (data) => {
				const parsed = parseEvaluationOutput(data, WRITING_CRITERIA);
				return parsed.ok ? { ok: true as const, value: parsed } : { ok: false, issues: parsed.issues };
			}
		});
		expect(result.attempts).toBe(2);
	});
});

describe('H-410 · evaluador Writing: redacción, guard, ledger y versiones', () => {
	it('real: el prompt lleva [redacted] (sin email/teléfono), no nombre/id/libro; ledger con tokens/coste/versiones', async () => {
		const fake = await server(() => ({
			body: {
				choices: [{ message: { content: JSON.stringify(makeOutput({ content: 4, communicative_achievement: 4, organisation: 3, language: 4 })) } }],
				usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 }
			}
		}));
		const config = loadAiConfig(deepseekEnv(fake.url));
		const content = makeContentGateway();
		const usage = memoryUsage();
		const evaluator = createWritingEvaluator({
			config,
			content,
			client: createDeepSeekClient({ config }),
			usage,
			consent: { hasConsent: async () => true },
			clock: { now: () => new Date('2026-03-02T15:00:00.000Z') }
		});
		const result = await evaluator.evaluateWriting({
			text: 'My name is Laura and my email is laura.mendez@example.com; call +34 600 123 456. My essay is here.',
			genre: 'essay',
			taskRef: 'AT-E2',
			learnerId: '11111111-1111-4111-8111-111111111111'
		});
		expect(result.status).toBe('ok');
		if (result.status !== 'ok') return;
		expect(result.bands).toEqual({
			content: 4,
			communicative_achievement: 4,
			organisation: 3,
			language: 4
		});
		expect(result.promptVersion).toBe('writing-eval@v1+aaaa1111');
		expect(result.rubricVersion).toBe('writing-v2');
		expect(result.anchorSetVersion).toBe('anchors-writing-v1');
		// El prompt enviado al LLM: redactado, sin datos personales ni id/libro.
		const sent = fake.requests[0]!.body.messages as Array<{ content: string }>;
		const prompt = sent.map((message) => message.content).join('\n');
		expect(prompt).toContain('[redacted]');
		expect(prompt).not.toContain('laura.mendez@example.com');
		expect(prompt).not.toContain('600 123 456');
		// El id de cuenta y el título del libro no forman parte del prompt.
		expect(prompt).not.toContain('11111111-1111-4111-8111-111111111111');
		expect(prompt).not.toContain('Pride and Prejudice');
		// No viaja el email en el body (la clave solo en Authorization).
		expect(JSON.stringify(fake.requests[0]!.body)).not.toContain('laura.mendez@example.com');
		// Ledger: learner, propósito, tokens, coste, versiones, ok.
		expect(usage.entries).toHaveLength(1);
		const entry = usage.entries[0]!;
		expect(entry).toMatchObject({
			learnerId: '11111111-1111-4111-8111-111111111111',
			purpose: 'writing_eval',
			provider: 'deepseek',
			model: 'deepseek-flash',
			promptVersion: 'writing-eval@v1+aaaa1111',
			rubricVersion: 'writing-v2',
			promptTokens: 1000,
			completionTokens: 500,
			totalTokens: 1500,
			status: 'ok',
			errorCode: null
		});
		// 15:00 UTC del lunes 2026-03-02 = fuera de hora pico: 1000*0.15/M + 500*0.60/M.
		expect(entry.costUsd).toBeCloseTo(0.00045, 6);
	});
	it('sin consentimiento llm_transfer: 0 llamadas al LLM, not_authorized, sin banda; con consentimiento sí; revocado no', async () => {
		const fake = await server(() => ({
			body: {
				choices: [{ message: { content: JSON.stringify(makeOutput({ content: 3, communicative_achievement: 3, organisation: 3, language: 3 })) } }],
				usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
			}
		}));
		const config = loadAiConfig(deepseekEnv(fake.url));
		const usage = memoryUsage();
		let allowed = false;
		const evaluator = createWritingEvaluator({
			config,
			content: makeContentGateway(),
			client: createDeepSeekClient({ config }),
			usage,
			consent: { hasConsent: async () => allowed }
		});
		const learnerId = '22222222-2222-4222-8222-222222222222';
		const denied = await evaluator.evaluateWriting({ text: 'text', genre: 'essay', taskRef: 'AT-E2', learnerId });
		expect(denied).toEqual({ status: 'not_authorized' });
		expect(fake.requests).toHaveLength(0);
		expect(usage.entries).toHaveLength(0);

		// Fail-closed: sin gateway de consentimiento y con learner → no autorizado.
		const noGuard = createWritingEvaluator({
			config,
			content: makeContentGateway(),
			client: createDeepSeekClient({ config })
		});
		expect(await noGuard.evaluateWriting({ text: 'text', genre: 'essay', taskRef: 'AT-E2', learnerId })).toEqual({
			status: 'not_authorized'
		});

		allowed = true;
		const ok = await evaluator.evaluateWriting({ text: 'text', genre: 'essay', taskRef: 'AT-E2', learnerId });
		expect(ok.status).toBe('ok');
		expect(fake.requests).toHaveLength(1);

		// Consentimiento revocado: vuelve a no llamar y a no tener banda.
		allowed = false;
		const revoked = await evaluator.evaluateWriting({ text: 'text', genre: 'essay', taskRef: 'AT-E2', learnerId });
		expect(revoked).toEqual({ status: 'not_authorized' });
		expect(fake.requests).toHaveLength(1);
	});
	it('proveedor caído tras reintentos: error y fila de ledger de error (sin texto); no lanza', async () => {
		const fake = await server(() => ({ status: 503, body: {} }));
		const config = loadAiConfig(deepseekEnv(fake.url));
		const usage = memoryUsage();
		const evaluator = createWritingEvaluator({
			config,
			content: makeContentGateway(),
			client: createDeepSeekClient({ config }),
			usage,
			consent: { hasConsent: async () => true }
		});
		const result = await evaluator.evaluateWriting({
			text: 'private text should not be logged',
			genre: 'essay',
			taskRef: 'AT-E2',
			learnerId: '33333333-3333-4333-8333-333333333333'
		});
		expect(result).toEqual({ status: 'error', code: 'http' });
		expect(fake.requests).toHaveLength(3);
		expect(usage.entries).toHaveLength(1);
		expect(usage.entries[0]).toMatchObject({ status: 'error', errorCode: 'http', costUsd: 0, promptTokens: 0 });
		expect(JSON.stringify(usage.entries[0])).not.toContain('private text');
	});
	it('fake determinista: pass = bandas esperadas; fail = −2; sin red y ledger coste 0', async () => {
		const base = { content: makeContentGateway(), usage: memoryUsage() };
		const passConfig = loadAiConfig({ AI_MODE: 'fake' });
		const passEval = createFakeWritingEvaluator({ config: passConfig, ...base });
		const anchorBands = anchor('X', 'essay', [5, 3, 4, 4]);
		const pass = await passEval.evaluateWriting({
			text: 'text',
			genre: 'essay',
			taskRef: 'AT-E2',
			purpose: 'calibration',
			calibration: { expectedBands: anchorBands.bands }
		});
		expect(pass.status).toBe('ok');
		if (pass.status === 'ok') {
			expect(pass.bands).toEqual({
				content: 5,
				communicative_achievement: 3,
				organisation: 4,
				language: 4
			});
			expect(pass.provider).toBe('fake');
			expect(pass.promptVersion).toBe('writing-eval@v1+aaaa1111');
		}
		const failConfig = loadAiConfig({ AI_MODE: 'fake', LLM_FAKE_PROFILE: 'fail' });
		const fail = await createFakeWritingEvaluator({ config: failConfig, ...base }).evaluateWriting({
			text: 'text',
			genre: 'essay',
			taskRef: 'AT-E2',
			calibration: { expectedBands: anchorBands.bands }
		});
		expect(fail.status).toBe('ok');
		if (fail.status === 'ok') {
			expect(fail.bands).toEqual({
				content: 3,
				communicative_achievement: 1,
				organisation: 2,
				language: 2
			});
		}
		expect(base.usage.entries.every((entry) => entry.costUsd === 0 && entry.provider === 'fake')).toBe(true);
	});
});

describe('H-410 · ChunkProposer real (H-303, capture-chunk-v1, 2 s, sin reintentos)', () => {
	const prompt = {
		version: 'capture-chunk-v1',
		promptVersion: 'capture-chunk-v1',
		template: 'PROPOSE A CHUNK.\n## Input (JSON)'
	};
	it('llama al LLM con selection/sentence redactados, devuelve el chunk y registra uso', async () => {
		const fake = await server(() => ({
			body: {
				choices: [{ message: { content: '{"proposed_chunk":"turn down"}' } }],
				usage: { prompt_tokens: 60, completion_tokens: 8, total_tokens: 68 }
			}
		}));
		const config = loadAiConfig(deepseekEnv(fake.url));
		const usage = memoryUsage();
		const proposer = createRealChunkProposer({
			config,
			fetchImpl: globalThis.fetch,
			loadPrompt: async () => prompt,
			recordUsage: (entry) => usage.record(entry).then(() => undefined),
			now: () => new Date('2026-03-02T15:00:00.000Z')
		});
		const chunk = await proposer.propose({
			selection: 'turn down',
			sentence: 'She decided to turn down the offer; contact hr@example.com.'
		});
		expect(chunk).toBe('turn down');
		expect(fake.requests).toHaveLength(1);
		const messages = fake.requests[0]!.body.messages as Array<{ role: string; content: string }>;
		// system = plantilla capture-chunk-v1; user = JSON de entrada.
		expect(messages[0]?.role).toBe('system');
		expect(messages[0]?.content).toContain('PROPOSE A CHUNK');
		expect(messages[1]?.role).toBe('user');
		const userInput = JSON.parse(messages[1]!.content) as { selection: string; sentence: string };
		expect(userInput.selection).toBe('turn down');
		expect(userInput.sentence).toContain('[redacted]');
		expect(messages[1]!.content).not.toContain('hr@example.com');
		expect(JSON.stringify(messages)).not.toContain('book title');
		expect(JSON.stringify(fake.requests[0]!.body)).not.toContain('learner');
		expect(usage.entries).toHaveLength(1);
		expect(usage.entries[0]).toMatchObject({
			purpose: 'chunk',
			provider: 'deepseek',
			model: 'deepseek-flash',
			status: 'ok',
			learnerId: null
		});
	});
	it('salida inválida o 503 → null y sin reintentos (1 llamada); timeout de 2 s efectivo', async () => {
		const invalid = await server(() => ({ body: { choices: [{ message: { content: '{"x":1}' } }], usage: {} } }));
		const config = loadAiConfig(deepseekEnv(invalid.url));
		const bad = createRealChunkProposer({
			config,
			loadPrompt: async () => prompt,
			recordUsage: async () => undefined
		});
		expect(await bad.propose({ selection: 'turn down', sentence: 'x' })).toBeNull();
		expect(invalid.requests).toHaveLength(1);

		const down = await server(() => ({ status: 503, body: {} }));
		const downProposer = createRealChunkProposer({
			config: loadAiConfig(deepseekEnv(down.url)),
			loadPrompt: async () => prompt,
			recordUsage: async () => undefined
		});
		expect(await downProposer.propose({ selection: 'turn down', sentence: 'x' })).toBeNull();
		expect(down.requests).toHaveLength(1);

		// Timeout: el cliente usa min(2 s, shortTimeout); con 25 ms corta y no reintenta.
		const slow = await server(() => ({ delayMs: 250, body: {} }));
		const slowConfig = loadAiConfig(deepseekEnv(slow.url, { LLM_TIMEOUT_SHORT_MS: '25' }));
		const slowProposer = createRealChunkProposer({
			config: slowConfig,
			loadPrompt: async () => prompt,
			recordUsage: async () => undefined
		});
		expect(await slowProposer.propose({ selection: 'turn down', sentence: 'x' })).toBeNull();
		expect(slow.requests).toHaveLength(1);
	});
	it('en AI_MODE=fake no llama a la red (devuelve null; content usa su fake)', async () => {
		const proposer = createRealChunkProposer({
			config: loadAiConfig({ AI_MODE: 'fake' }),
			loadPrompt: async () => prompt,
			recordUsage: async () => undefined
		});
		expect(await proposer.propose({ selection: 'turn down', sentence: 'x' })).toBeNull();
	});
});

describe('H-410 · coste y presupuesto (llm.md §2)', () => {
	it('precios fuera de hora pico vs hora pico y fake 0', () => {
		const offPeak = new Date('2026-03-07T12:00:00.000Z'); // sábado
		const peak = new Date('2026-03-02T02:00:00.000Z'); // lunes 02:00 UTC
		expect(
			estimateLlmCostUsd({ provider: 'deepseek', model: 'deepseek-flash', promptTokens: 1_000_000, completionTokens: 1_000_000, at: offPeak })
		).toBeCloseTo(0.75, 6);
		expect(
			estimateLlmCostUsd({ provider: 'deepseek', model: 'deepseek-flash', promptTokens: 1_000_000, completionTokens: 1_000_000, at: peak })
		).toBeCloseTo(1.5, 6);
		expect(
			estimateLlmCostUsd({ provider: 'fake', model: 'fake', promptTokens: 1_000_000, completionTokens: 1_000_000, at: peak })
		).toBe(0);
	});
	it('presupuesto: aviso 80 %, excedido al 100 %, nunca bloquea la evaluación', () => {
		const at = new Date('2026-03-02T15:00:00.000Z');
		const at80 = computeBudgetState({ spentUsd: 0.8, budgetUsd: 1, at });
		expect(at80).toMatchObject({ month: '2026-03', warning80: true, exceeded: false, evaluationBlocked: false });
		expect(at80.pct).toBeCloseTo(0.8, 6);
		const over = computeBudgetState({ spentUsd: 1.5, budgetUsd: 1, at });
		expect(over).toMatchObject({ warning80: true, exceeded: true, evaluationBlocked: false });
	});
	it('buildEvaluationOutput/parseEvaluationOutput: criterios exactos y sin repetir; valida schema', () => {
		const output = buildEvaluationOutput({ content: 4, communicative_achievement: 3, organisation: 3, language: 4 });
		const parsed = parseEvaluationOutput(output, WRITING_CRITERIA);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect(parsed.bands).toEqual({ content: 4, communicative_achievement: 3, organisation: 3, language: 4 });
		const duplicated = {
			...output,
			criteria: [...output.criteria.slice(0, 3), { ...output.criteria[0]! }]
		};
		expect(parseEvaluationOutput(duplicated, WRITING_CRITERIA).ok).toBe(false);
		const missing = { ...output, criteria: output.criteria.slice(0, 3) };
		expect(parseEvaluationOutput(missing, WRITING_CRITERIA).ok).toBe(false);
		expect(parseEvaluationOutput({ ...output, schema_version: 'other' }, WRITING_CRITERIA).ok).toBe(false);
	});
});
