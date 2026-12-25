/**
 * H-410 · Dobles de test para IA/calibración: content C-04 mínimo, ledger en
 * memoria, repositorio de calibración en memoria y servidor HTTP falso
 * OpenAI-compatible (DeepSeek). Sin red real, sin clave real, sin textos de
 * anclas reales ni ítems/claves del banco.
 */
import http from 'node:http';
import type {
	CaptureChunkPrompt,
	EvaluationAnchor,
	EvaluationCalibrationPack,
	EvaluationContentGateway,
	EvaluationExternalReference,
	EvaluationGenrePack,
	LlmUsageTokens,
	UsageLedgerEntry,
	UsageRecorder
} from '../../../src/lib/server/ports/ai';
import type {
	CalibrationExternalRecord,
	CalibrationRepository,
	CalibrationRunRecord,
	NewCalibrationRun
} from '../../../src/lib/server/ports/assessment-calibration';

export const WRITING = ['content', 'communicative_achievement', 'organisation', 'language'] as const;

export function anchor(
	id: string,
	genre: 'essay' | 'email_letter',
	bands: [number, number, number, number],
	overrides: Partial<EvaluationAnchor> = {}
): EvaluationAnchor {
	return {
		id,
		genre,
		set: 'calibration',
		taskRef: genre === 'essay' ? 'AT-E2' : 'AT-L1',
		text: `Synthetic anchor text for ${id}. It is only for tests and contains no real student data.`,
		bands: {
			content: bands[0],
			communicative_achievement: bands[1],
			organisation: bands[2],
			language: bands[3]
		},
		...overrides
	};
}

export const BASE_EXTERNAL: EvaluationExternalReference = {
	present: true,
	current: false,
	currentPassing: false,
	referenceRubric: 'writing-v1',
	note: 'external check is writing-v1/Claude; writing-v2/DeepSeek pending',
	check: {
		grader: 'claude-opus-5-6',
		graderType: 'ai',
		gradedAt: '2026-12-23',
		rubric: 'writing-v1',
		summary: { total: { exact: 22, within1: 46, n: 52, bias: -0.38 } }
	}
};

export function makePack(options: {
	combo?: { promptVersion?: string; rubricVersion?: string; anchorSetVersion?: string };
	anchors?: EvaluationAnchor[];
	externalReference?: EvaluationExternalReference;
} = {}): EvaluationCalibrationPack {
	const promptVersion = options.combo?.promptVersion ?? 'writing-eval@v1+aaaa1111';
	const rubricVersion = options.combo?.rubricVersion ?? 'writing-v2';
	const anchorSetVersion = options.combo?.anchorSetVersion ?? 'anchors-writing-v1';
	const calibrationAnchors = options.anchors ?? [
		anchor('A1', 'essay', [5, 3, 4, 4]),
		anchor('A2', 'essay', [4, 4, 3, 3]),
		anchor('A3', 'email_letter', [3, 3, 3, 4]),
		anchor('A4', 'email_letter', [2, 2, 2, 2])
	];
	const promptAnchors = [
		anchor('P1', 'essay', [5, 3, 4, 4], { set: 'prompt' }),
		anchor('P2', 'essay', [2, 2, 2, 2], { set: 'prompt' }),
		anchor('P3', 'email_letter', [4, 4, 3, 3], { set: 'prompt' }),
		anchor('P4', 'email_letter', [3, 3, 3, 4], { set: 'prompt' })
	];
	const writing: EvaluationGenrePack = {
		kind: 'writing',
		anchorSetVersion,
		rubricVersion,
		promptVersion,
		prompt: {
			version: 'writing-eval-v1',
			temperature: 0.2,
			runs: 2,
			status: 'draft',
			template: 'Assess the learner text with the rubric.\n{{learner_text}}'
		},
		rubric: { version: rubricVersion, text: 'Synthetic rubric (tests).' },
		outputSchema: { version: 'eval-output-v1', text: '{"schema_version":"eval-output-v1"}' },
		promptAnchors,
		calibrationAnchors,
		tasks: {
			'AT-E2': { id: 'AT-E2', part: 1, genre: 'essay', instructions: 'Write an essay.' },
			'AT-L1': { id: 'AT-L1', part: 2, genre: 'email_letter', instructions: 'Write an email.' }
		}
	};
	return {
		writing,
		speaking: {
			...writing,
			kind: 'speaking',
			anchorSetVersion: 'anchors-speaking-v1',
			rubricVersion: 'speaking-v1',
			promptVersion: 'speaking-eval@v1+bbbb2222',
			promptAnchors: [],
			calibrationAnchors: [],
			tasks: {}
		},
		externalReference: options.externalReference ?? BASE_EXTERNAL,
		outputSchemaVersion: 'eval-output-v1'
	};
}

export function makeContentGateway(
	pack: EvaluationCalibrationPack = makePack(),
	options: { chunks?: CaptureChunkPrompt } = {}
): EvaluationContentGateway & {
	rendered: Array<{ prompt: string; learnerText: string }>;
	loadCalls: number;
} {
	const state = {
		rendered: [] as Array<{ prompt: string; learnerText: string }>,
		loadCalls: 0
	};
	return {
		get rendered() {
			return state.rendered;
		},
		get loadCalls() {
			return state.loadCalls;
		},
		async calibrationPack() {
			state.loadCalls += 1;
			return pack;
		},
		async externalReference() {
			return pack.externalReference ?? BASE_EXTERNAL;
		},
		async renderPrompt(input) {
			const prompt = `PROMPT ${pack.writing.promptVersion} ${pack.writing.rubricVersion}\nGENRE ${input.genre}\nTASK ${input.taskRef}\n<learner_text>\n${input.learnerText}\n</learner_text>`;
			state.rendered.push({ prompt, learnerText: input.learnerText });
			return {
				prompt,
				promptVersion: pack.writing.promptVersion,
				rubricVersion: pack.writing.rubricVersion,
				anchorSetVersion: pack.writing.anchorSetVersion,
				outputSchemaVersion: 'eval-output-v1',
				kind: input.kind,
				genre: input.genre ?? 'essay',
				taskRef: input.taskRef
			};
		},
		async captureChunkPrompt() {
			return (
				options.chunks ?? {
					version: 'capture-chunk-v1',
					promptVersion: 'capture-chunk-v1',
					template: 'PROPOSE A CHUNK FROM THE INPUT.\n## Input (JSON)'
				}
			);
		}
	};
}

export function memoryUsage(): UsageRecorder & { entries: UsageLedgerEntry[] } {
	const entries: UsageLedgerEntry[] = [];
	return {
		entries,
		async record(entry) {
			entries.push(entry);
		}
	};
}

export function makeOutput(bands: Record<string, number>, quote = 'sample text') {
	const criteria = WRITING.map((criterion) => ({
		criterion,
		band: bands[criterion] ?? 3,
		evidence: [{ quote, note: 'evidence' }],
		reason: `band ${bands[criterion] ?? 3}`
	}));
	return {
		schema_version: 'eval-output-v1',
		task_fulfilled: true,
		off_topic: false,
		criteria,
		strength: { criterion: 'content', quote, note: 'strength' },
		improvements: [{ criterion: 'content', quote, suggestion: 'a pattern' }]
	};
}

export function makeUsage(promptTokens = 100, completionTokens = 50): LlmUsageTokens {
	return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens };
}

/** Repositorio de calibración en memoria (misma semántica que Drizzle). */
export function memoryCalibrationRepository(
	initial: CalibrationRunRecord[] = []
): CalibrationRepository & { rows: CalibrationRunRecord[] } {
	const rows: CalibrationRunRecord[] = [...initial];
	const clone = (row: CalibrationRunRecord): CalibrationRunRecord => ({
		...row,
		metrics: { total: { ...row.metrics.total }, criteria: row.metrics.criteria.map((c) => ({ ...c })) },
		externalReference: { ...row.externalReference },
		autoTrigger: row.autoTrigger ? { ...row.autoTrigger } : null
	});
	return {
		get rows() {
			return rows;
		},
		async insert(input: NewCalibrationRun) {
			const row: CalibrationRunRecord = {
				...input,
				metrics: { total: { ...input.metrics.total }, criteria: input.metrics.criteria.map((c) => ({ ...c })) },
				externalReference: { ...input.externalReference } as CalibrationExternalRecord,
				decision: 'pending',
				decidedAt: null,
				decidedBy: null,
				decisionReason: null
			};
			rows.push(row);
			return clone(row);
		},
		async latest() {
			if (rows.length === 0) return null;
			const sorted = [...rows].sort(
				(a, b) => b.runAt.getTime() - a.runAt.getTime() || b.id.localeCompare(a.id)
			);
			return clone(sorted[0]!);
		},
		async findById(id) {
			const row = rows.find((entry) => entry.id === id);
			return row ? clone(row) : null;
		},
		async decide(id, decision, input) {
			const index = rows.findIndex((row) => row.id === id && row.decision === 'pending');
			if (index < 0) return null;
			const updated: CalibrationRunRecord = {
				...rows[index]!,
				decision,
				decidedAt: input.decidedAt,
				decidedBy: input.decidedBy,
				decisionReason: input.reason
			};
			rows[index] = updated;
			return clone(updated);
		}
	};
}

export interface FakeDeepSeekServer {
	url: string;
	requests: Array<{ headers: http.IncomingHttpHeaders; body: Record<string, unknown> }>;
	close(): Promise<void>;
}

/**
 * Servidor HTTP falso OpenAI-compatible. `respond` recibe el body de la
 * petición y decide la respuesta HTTP (status + JSON body) o `delayMs`.
 */
export async function startFakeDeepSeek(
	respond: (input: {
		body: Record<string, unknown>;
		headers: http.IncomingHttpHeaders;
		index: number;
	}) =>
		| { status?: number; body?: unknown; rawBody?: string; delayMs?: number }
		| Promise<{ status?: number; body?: unknown; rawBody?: string; delayMs?: number }>
): Promise<FakeDeepSeekServer> {
	const requests: FakeDeepSeekServer['requests'] = [];
	// El callback de createServer es síncrono; la tarea async se lanza con void.
	// eslint-disable-next-line @typescript-eslint/no-misused-promises
	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		if (req.method !== 'POST' || !url.pathname.endsWith('/chat/completions')) {
			res.writeHead(404, { 'Content-Type': 'application/json' });
			res.end('{"error":"not_found"}');
			return;
		}
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		let body: Record<string, unknown>;
		try {
			body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
		} catch {
			body = {};
		}
		const index = requests.length;
		requests.push({ headers: req.headers, body });
		const result = await respond({ body, headers: req.headers, index });
		if (result.delayMs) await new Promise((resolve) => setTimeout(resolve, result.delayMs));
		if (res.destroyed) return;
		res.writeHead(result.status ?? 200, { 'Content-Type': 'application/json' });
		res.end(
			result.rawBody !== undefined
				? result.rawBody
				: JSON.stringify(
						result.body ?? {
							choices: [{ message: { content: JSON.stringify(makeOutput({ content: 3, communicative_achievement: 3, organisation: 3, language: 3 })) } }],
							usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 }
						}
					)
		);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('fake server sin puerto');
	return {
		url: `http://127.0.0.1:${address.port}`,
		requests,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections?.();
				server.close(() => resolve());
			})
	};
}

export function deepseekEnv(baseUrl: string, extra: Record<string, string> = {}): Record<string, string> {
	return {
		AI_MODE: 'real',
		LLM_PROVIDER: 'deepseek',
		DEEPSEEK_API_KEY: 'test-key-not-real',
		DEEPSEEK_BASE_URL: baseUrl,
		LLM_MODEL: 'deepseek-flash',
		LLM_RETRY_BASE_MS: '1',
		...extra
	};
}
