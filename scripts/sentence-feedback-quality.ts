/**
 * H-307/H-309 · Quality gate real (DeepSeek) del prompt `sentence-feedback-v2`.
 *
 * Uso (local, con `.env` y clave real; NUNCA en CI):
 *   pnpm exec tsx scripts/sentence-feedback-quality.ts
 *
 * Lee los 20 casos de H-307 (`sentence-feedback-cases.v1.json`, fixture de
 * test no servido) más los 6 casos sintéticos de faltas fuera del chunk de
 * H-309 (`sentence-feedback-cases.v2.json`) y llama al modelo real con el
 * mismo prompt/validador que production. **Solo imprime agregados**: nunca
 * frases, casos, ítems ni claves. La evidencia de PR es este resumen agregado.
 *
 * Para revisión manual opcional, `SF_QUALITY_REVIEW_OUT=<ruta temporal FUERA
 * del repo>` escribe el detalle; no se versiona ni se pega en mensajes/PR.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	buildSentenceFeedbackRequest,
	tipFragmentMatchesSentence,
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
	/** H-309: casos de falta fuera del chunk donde se espera un tip. */
	expectTip?: boolean;
	/** `standard` = los 20 de H-307; `extra` = faltas fuera del chunk H-309. */
	kind?: 'standard' | 'extra';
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
const FIXTURE_STANDARD = path.join(
	ROOT,
	'tests',
	'integration',
	'content',
	'fixtures',
	'sentence-feedback-cases.v1.json'
);
const FIXTURE_EXTRA = path.join(
	ROOT,
	'tests',
	'integration',
	'content',
	'fixtures',
	'sentence-feedback-cases.v2.json'
);
const MAX_CALLS_PER_CASE = 2;
const TOTAL_BUDGET_MS = 15_000;
const MIN_STANDARD_MATCHES = 18;
const MIN_EXTRA_MATCHES = 4;
const MIN_TIP_EXPECTED_HITS = 4;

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
	const standardFixture = JSON.parse(fs.readFileSync(FIXTURE_STANDARD, 'utf8')) as QualityFixture;
	const extraFixture = JSON.parse(fs.readFileSync(FIXTURE_EXTRA, 'utf8')) as QualityFixture;
	const standardCases: QualityCase[] = standardFixture.cases.map((item) => ({
		...item,
		kind: 'standard'
	}));
	const extraCases: QualityCase[] = extraFixture.cases.map((item) => ({ ...item, kind: 'extra' }));
	const cases: QualityCase[] = [...standardCases, ...extraCases];
	const reviewOut = process.env.SF_QUALITY_REVIEW_OUT?.trim();
	const details: Array<Record<string, unknown>> = [];
	let standardMatches = 0;
	let extraMatches = 0;
	const guardRewrites = 0;
	let guardRejections = 0;
	let invalidAfterRetry = 0;
	let examplesPresent = 0;
	let examplesNull = 0;
	let tipsPresent = 0;
	let tipsNull = 0;
	let tipFragmentInSentence = 0;
	let expectedTipTotal = 0;
	let expectedTipHits = 0;
	let calls = 0;
	let casesWithRetry = 0;

	for (const testCase of cases) {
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
			| {
					ok: true;
					output: {
						verdict: SentenceFeedbackVerdict;
						explanation: string;
						example: string | null;
						tip: { fragment: string; note: string } | null;
					};
			  }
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
				kind: testCase.kind,
				expected,
				verdict: null,
				valid: false,
				attempts,
				reasons: final?.reasons ?? ['no_attempt'],
				tip: null
			});
			continue;
		}
		const verdictMatch = final.output.verdict === expected;
		if (verdictMatch) {
			if (testCase.kind === 'extra') extraMatches += 1;
			else standardMatches += 1;
		}
		if (final.output.example === null) examplesNull += 1;
		else examplesPresent += 1;
		if (final.output.tip) {
			tipsPresent += 1;
			if (tipFragmentMatchesSentence(final.output.tip.fragment, testCase.sentence)) {
				tipFragmentInSentence += 1;
			}
		} else {
			tipsNull += 1;
		}
		if (testCase.expectTip) {
			expectedTipTotal += 1;
			if (final.output.tip) expectedTipHits += 1;
		}
		details.push({
			id: testCase.id,
			kind: testCase.kind,
			expected,
			verdict: final.output.verdict,
			valid: true,
			attempts,
			tip: final.output.tip ? { present: true, fragmentInSentence: true, noteLength: final.output.tip.note.length } : null
		});
	}
	if (reviewOut) {
		fs.writeFileSync(reviewOut, JSON.stringify(details, null, 2), 'utf8');
	}
	const accepted = details.filter((detail) => detail.valid === true);
	// `guardRewrites` = reescrituras en la salida final aceptada; las rechazadas por
	// el guard antes de reintentar se cuentan en `guardRejections5plus`.
	console.log('sentence-feedback-v2 · DeepSeek real quality gate');
	console.log(`model: ${model}`);
	console.log(`promptVersion: ${prompt.promptVersion}`);
	console.log(`cases: ${cases.length} (standard ${standardCases.length} + extra ${extraCases.length})`);
	console.log(`standardVerdictMatches: ${standardMatches}/${standardCases.length}`);
	console.log(`extraVerdictMatches: ${extraMatches}/${extraCases.length}`);
	console.log(`tips present/null: ${tipsPresent}/${tipsNull}`);
	console.log(`tipFragmentInSentence: ${tipFragmentInSentence}/${tipsPresent}`);
	console.log(`expectedTipHits: ${expectedTipHits}/${expectedTipTotal}`);
	console.log(`guardRewrites: ${guardRewrites}`);
	console.log(`guardRejections5plus: ${guardRejections}`);
	console.log(`invalidAfterRetry: ${invalidAfterRetry}`);
	console.log(`examples present/null: ${examplesPresent}/${examplesNull}`);
	console.log(`acceptedForReview: ${accepted.length}/${cases.length}`);
	console.log(`calls: ${calls} · casesWithRetry: ${casesWithRetry}`);
	if (accepted.length < cases.length) process.exitCode = 1;
	if (standardMatches < MIN_STANDARD_MATCHES) process.exitCode = 1;
	if (extraMatches < MIN_EXTRA_MATCHES) process.exitCode = 1;
	if (expectedTipHits < MIN_TIP_EXPECTED_HITS) process.exitCode = 1;
	if (guardRewrites > 0) process.exitCode = 1;
}

await main();
