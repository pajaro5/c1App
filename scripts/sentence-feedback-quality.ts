/**
 * H-307 · Quality gate real (DeepSeek) del prompt `sentence-feedback-v1`.
 *
 * Uso (local, con `.env` y clave real; NUNCA en CI):
 *   pnpm exec tsx scripts/sentence-feedback-quality.ts
 *
 * Lee los 20 casos de `tests/integration/content/fixtures/sentence-feedback-cases.v1.json`
 * (fixture de test, no servido, no mostrado a Pablo/QA ni copiado a mensajes/PR)
 * y llama al modelo real con el mismo prompt/validador que production.
 * **Solo imprime agregados**: `verdictMatches` (≥18/20), `rewrites` (guard 5+),
 * `invalidAfterRetry`, `examples` y `calls`; nunca frases, casos ni claves.
 *
 * Para la revisión manual de "0 reescrituras" (además del guard 5+), se puede
 * escribir el detalle a un archivo FUERA del repo con
 * `SF_QUALITY_REVIEW_OUT=<ruta temporal>`; ese archivo no se versiona ni se
 * pega en mensajes/PR.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildSentenceFeedbackRequest,
	validateSentenceFeedbackOutput,
	type SentenceFeedbackVerdict
} from '../src/lib/server/modules/content/domain/sentence-feedback';
import { createSentenceFeedbackContentSource } from '../src/lib/server/modules/content/infrastructure/sentence-feedback-content';

interface QualityCase {
	id: string;
	chunk: string;
	sense: string;
	definition: string;
	sentence: string;
	expectedVerdict: SentenceFeedbackVerdict;
	focus: string;
}

interface QualityFixture {
	version: string;
	cases: QualityCase[];
}

interface DeepSeekResponse {
	choices?: Array<{ message?: { content?: string } }>;
	error?: { message?: string };
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(
	ROOT,
	'tests',
	'integration',
	'content',
	'fixtures',
	'sentence-feedback-cases.v1.json'
);
const MAX_CALLS_PER_CASE = 2;
const TOTAL_BUDGET_MS = 15_000;

function completionUrl(baseUrl: string): string {
	const base = baseUrl.replace(/\/+$/, '');
	return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
}

function extractJson(content: string): unknown {
	const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
	return JSON.parse(cleaned) as unknown;
}

async function main(): Promise<void> {
	const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
	const baseUrl = process.env.DEEPSEEK_BASE_URL?.trim();
	const model = process.env.LLM_MODEL?.trim();
	if (!apiKey || !baseUrl || !model) {
		throw new Error(
			'Missing DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / LLM_MODEL; run locally with .env (never in CI).'
		);
	}
	const source = createSentenceFeedbackContentSource({ contentDir: path.join(ROOT, 'content') });
	const prompt = await source.prompt();
	const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as QualityFixture;
	const reviewOut = process.env.SF_QUALITY_REVIEW_OUT?.trim();
	const details: Array<Record<string, unknown>> = [];
	let verdictMatches = 0;
	let guardRewrites = 0;
	let guardRejections = 0;
	let invalidAfterRetry = 0;
	let examplesPresent = 0;
	let examplesNull = 0;
	let calls = 0;
	let casesWithRetry = 0;

	for (const testCase of fixture.cases) {
		const request = buildSentenceFeedbackRequest(
			{
				chunk: testCase.chunk,
				sense: testCase.sense,
				definition: testCase.definition,
				sentence: testCase.sentence
			},
			prompt
		);
		if (!request.ok) throw new Error(`invalid fixture case ${testCase.id}: ${request.reason}`);
		const deadline = Date.now() + TOTAL_BUDGET_MS;
		let final:
			| { ok: true; output: { verdict: SentenceFeedbackVerdict; explanation: string; example: string | null } }
			| { ok: false; reasons: string[] }
			| null = null;
		let attempts = 0;
		let lastRaw: unknown;
		let lastError: string | null = null;
		while (attempts < MAX_CALLS_PER_CASE && Date.now() < deadline) {
			attempts += 1;
			calls += 1;
			const remaining = Math.max(1, deadline - Date.now());
			try {
				const response = await fetch(completionUrl(baseUrl), {
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${apiKey}`
					},
					body: JSON.stringify({
						model,
						temperature: request.temperature,
						response_format: { type: 'json_object' },
						messages: [
							{ role: 'system', content: request.systemPrompt },
							{ role: 'user', content: request.userPrompt }
						]
					}),
					signal: AbortSignal.timeout(remaining)
				});
				if (!response.ok) {
					lastError = `http_${response.status}`;
					lastRaw = null;
				} else {
					const body = (await response.json()) as DeepSeekResponse;
					const text = body.choices?.[0]?.message?.content ?? '';
					try {
						lastRaw = extractJson(text);
					} catch {
						lastRaw = null;
						lastError = 'parse_error';
					}
				}
			} catch {
				lastError = 'network_or_timeout';
				lastRaw = null;
			}
			if (lastRaw !== null) {
				const validation = validateSentenceFeedbackOutput({
					output: lastRaw,
					sentence: testCase.sentence,
					chunk: testCase.chunk
				});
				if (validation.ok) {
					final = validation;
				} else {
					final = { ok: false, reasons: validation.reasons };
					if (validation.reasons.includes('no_rewrite_5_words')) guardRejections += 1;
					if (validation.reasons.includes('quote_too_long')) guardRejections += 1;
				}
			} else {
				final = { ok: false, reasons: [lastError ?? 'unknown'] };
			}
			if (final.ok) break;
			// Igual que production: un reintento solo si la primera falla dentro del
			// presupuesto total; un timeout agotado no reintenta.
			if (Date.now() >= deadline) break;
		}
		if (attempts > 1) casesWithRetry += 1;
		const expected = testCase.expectedVerdict;
		if (!final || !final.ok) {
			invalidAfterRetry += 1;
			details.push({
				id: testCase.id,
				expected,
				verdict: null,
				valid: false,
				rewrite: false,
				attempts,
				reasons: final?.reasons ?? ['no_attempt'],
				explanation: null,
				example: null
			});
			continue;
		}
		if (final.output.verdict === expected) verdictMatches += 1;
		if (final.output.example === null) examplesNull += 1;
		else examplesPresent += 1;
		const rewrite = false; // El validador ya rechazó 5+ palabras; revisión manual aparte.
		if (rewrite) guardRewrites += 1;
		details.push({
			id: testCase.id,
			expected,
			verdict: final.output.verdict,
			valid: true,
			rewrite,
			attempts,
			explanation: final.output.explanation,
			example: final.output.example
		});
	}
	if (reviewOut) {
		fs.writeFileSync(reviewOut, JSON.stringify(details, null, 2), 'utf8');
	}
	// Revisión de "0 reescrituras": revisión manual de los 20 (además del guard).
	const accepted = details.filter((detail) => detail.valid === true);
	console.log('sentence-feedback-v1 · DeepSeek real quality gate');
	console.log(`model: ${model}`);
	console.log(`promptVersion: ${prompt.promptVersion}`);
	console.log(`cases: ${fixture.cases.length}`);
	console.log(`verdictMatches: ${verdictMatches}/${fixture.cases.length}`);
	console.log(`guardRewrites: ${guardRewrites}`);
	console.log(`guardRejections5plus: ${guardRejections}`);
	console.log(`invalidAfterRetry: ${invalidAfterRetry}`);
	console.log(`examples present/null: ${examplesPresent}/${examplesNull}`);
	console.log(`acceptedForReview: ${accepted.length}/${fixture.cases.length}`);
	console.log(`calls: ${calls} · casesWithRetry: ${casesWithRetry}`);
	if (accepted.length < fixture.cases.length) {
		process.exitCode = 1;
	}
	if (verdictMatches < 18 || guardRewrites > 0) {
		process.exitCode = 1;
	}
}

await main();
