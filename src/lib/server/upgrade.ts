/**
 * H-504 · pasada de mejora (`/app/writing/upgrade`; lectura-escritura.md §4.4/§4.4.1;
 * CU-44). Sobre la última producción H-503 enviada y su evaluación H-411:
 * `upgrade-v1` propone ≤6 candidatas; filtro determinista a 3 (plan H-502,
 * `upgrades_from` B2 RN-94, produced_cued, no sugeridos últimos 3; RN-93/95/25;
 * descartes ≥3 por rasgo+género); ejemplo ajeno RN-89 con regeneración; pistas
 * máx 2; verificación por patrón o LLM; v2 en `upgrade_passes` (dos drafts),
 * H-411 v2; comparación v1→v2. Sin reescribir frases del alumno; sin outbox.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { loadAiConfig } from './modules/ai/domain/config';
import { createDeepSeekClient } from './modules/ai/infrastructure/deepseek-client';
import { recordAiUsage } from './ai';
import { estimateLlmCostUsd } from './modules/ai/domain/eval';
import { retryEvaluation } from './evaluations';
import type { Actor } from './auth/identity';

export class UpgradeError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'UpgradeError';
		this.code = code;
		this.status = status;
	}
}
class VerificationPending extends Error {}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STOPWORDS = new Set(
	'a an the and or but if so because although though while whereas when where which who whom whose that this these those it its they them their we our you your i my me he she his her of to in on at for with from by as is are was were be been being am do does did have has had not no can could may might will would shall should must there here than then also just very more most some any all each every other such only own same too about into over after before under again further once'.split(' ')
);

interface CatalogFrame {
	frameId: string;
	frame: string;
	functionId: string;
	upgradesFrom: string[];
	use: string[];
	register: string[];
	wave: number;
	seedOrder: number;
}
interface CatalogStructure {
	code: string;
	name: string;
	group: number;
	register: string[];
	seedOrder: number;
	detect: string | null;
	patternId: string | null;
	checkMode: 'llm' | null;
	pattern: { id: string; name: string; register: string[]; detect: string } | null;
}
interface Catalog {
	frames: CatalogFrame[];
	structures: CatalogStructure[];
	patterns: Array<{ id: string; name: string; register: string[]; detect: string }>;
}
interface Suggestion {
	id: string;
	sentence: string;
	start: number;
	end: number;
	feature: { type: 'frame' | 'structure'; code: string; name: string; frame?: string | null };
	example: string;
	hint: string;
	why: string;
	hints: Array<{ text: string; example?: string | null }>;
	hintCount: number;
	maxHints: 2;
	dismissed: boolean;
	target: boolean;
}
interface UpgradePassRow {
	id: string;
	learner_id: string;
	draft_id: string;
	week_start: string;
	genre: string;
	base_evaluation_id: string;
	status: string;
	suggestions: Suggestion[];
	v2_text: string | null;
	v2_attempt_id: string | null;
	v2_evaluation_id: string | null;
	comparison: Comparison | null;
	submitted_at: Date | null;
}
interface DraftRow {
	id: string;
	week_start: string;
	genre: string;
	text: string | null;
	task: { taskText?: string } | null;
	evaluation_id: string | null;
	submitted_at: Date | null;
	plan: { genre?: string; chunkIds?: string[]; c1?: { code: string; name: string } | null; register?: string[] } | null;
}
interface EvalRow {
	id: string;
	status: string;
	bands: Record<string, number | null> | null;
	low_confidence: boolean;
	/** H-316: para el estado real de la corrección (>2 min → aviso). */
	created_at: Date;
}
interface Metrics {
	words: number;
	sentences: number;
	avgSentenceLength: number;
	longSentencePct: number;
	contentLemmaDiversity: number;
}
interface TargetFeature {
	type: 'frame' | 'structure';
	code: string;
	name: string;
	frame?: string | null;
	v1: boolean;
	v2: boolean;
}
interface Comparison {
	targetFeatures: TargetFeature[];
	metrics: { v1: Metrics; v2: Metrics };
	bands: { v1: Record<string, number | null> | null; v2: Record<string, number | null> | null };
	lowConfidence: { v1: boolean; v2: boolean };
}

export interface UpgradeSuggestionView {
	id: string;
	sentence: string;
	start: number;
	end: number;
	feature: { type: 'frame' | 'structure'; code: string; name: string; frame?: string | null };
	example: string;
	hint: string;
	why: string;
	hints: Array<{ text: string; example?: string | null }>;
	hintCount: number;
	maxHints: 2;
	dismissed: boolean;
	target: boolean;
}
export interface UpgradeView {
	kind: 'upgrade';
	state: 'pending' | 'not_authorized' | 'ready' | 'insufficient' | 'submitted' | 'comparing' | 'error';
	weekStart: string;
	genre: string;
	taskText?: string;
	v1: {
		text: string;
		evaluationId: string;
		status: string;
		createdAt?: string;
		bands?: Record<string, number | null> | null;
		lowConfidence?: boolean;
	};
	suggestions: UpgradeSuggestionView[];
	v2: {
		text: string;
		evaluationId?: string | null;
		status?: string;
		createdAt?: string;
		bands?: Record<string, number | null> | null;
		lowConfidence?: boolean;
	} | null;
	comparison: Comparison | null;
	retryable: boolean;
	todayHref: '/app/today';
	creativeHref: '/app/writing/creative';
}

function norm(value: string): string {
	return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function countWords(text: string): number {
	const t = text.trim();
	return t.length === 0 ? 0 : t.split(/\s+/).length;
}
function genKey(feature: { type: 'frame' | 'structure'; code: string }): string {
	return `${feature.type}:${feature.code}`;
}
function normalizeWord(word: string): string {
	const w = word.toLowerCase().replace(/[^a-z]/g, '');
	if (w.length <= 3) return w;
	if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
	if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
	if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
	if (w.endsWith('es') && w.length > 4) return w.slice(0, -2);
	if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
	return w;
}
function contentWords(text: string): string[] {
	return text
		.split(/\s+/)
		.map((w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ''))
		.filter((w) => w.length > 1 && !STOPWORDS.has(w.toLowerCase()))
		.map(normalizeWord);
}
function metricsOf(text: string): Metrics {
	const words = countWords(text);
	const sentences = text
		.split(/[.!?]+/)
		.map((s) => s.trim())
		.filter(Boolean);
	const lengths = sentences.map((s) => countWords(s));
	const long = lengths.filter((n) => n >= 20).length;
	const lemmas = contentWords(text);
	const unique = new Set(lemmas);
	return {
		words,
		sentences: sentences.length,
		avgSentenceLength: sentences.length ? Math.round((words / sentences.length) * 10) / 10 : 0,
		longSentencePct: sentences.length ? Math.round((long / sentences.length) * 100) : 0,
		contentLemmaDiversity: lemmas.length ? Math.round((unique.size / lemmas.length) * 100) / 100 : 0
	};
}
function regexTest(pattern: string, text: string): boolean {
	try {
		return new RegExp(pattern, 'i').test(text);
	} catch {
		return false;
	}
}
async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query(
		`select 1 from identity.consents where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

async function latestSubmittedDraft(learnerId: string): Promise<DraftRow | null> {
	const rows = await pool.query<DraftRow>(
		`select id, week_start::text as week_start, genre, text, task, evaluation_id, submitted_at, plan
		   from learner.drafts
		  where learner_id=$1 and kind='weekly_writing' and submitted_at is not null
		  order by submitted_at desc, week_start desc limit 1`,
		[learnerId]
	);
	return rows.rows[0] ?? null;
}

async function evaluationById(learnerId: string, id: string): Promise<EvalRow | null> {
	const rows = await pool.query<EvalRow>(
		`select id, status, bands, low_confidence, created_at from assessment.evaluations
		  where learner_id=$1 and id=$2 and kind='writing' limit 1`,
		[learnerId, id]
	);
	return rows.rows[0] ?? null;
}

async function passForDraft(learnerId: string, draftId: string): Promise<UpgradePassRow | null> {
	const rows = await pool.query<UpgradePassRow>(
		`select id, learner_id, draft_id, week_start::text as week_start, genre, base_evaluation_id, status,
		        suggestions, v2_text, v2_attempt_id, v2_evaluation_id, comparison, submitted_at
		   from learner.upgrade_passes where learner_id=$1 and draft_id=$2 limit 1`,
		[learnerId, draftId]
	);
	return rows.rows[0] ?? null;
}

async function ensurePass(actor: Actor, draft: DraftRow): Promise<UpgradePassRow> {
	const existing = await passForDraft(actor.userId, draft.id);
	if (existing) return existing;
	const now = new Date();
	const id = randomUUID();
	await pool.query(
		`insert into learner.upgrade_passes
		 (id, learner_id, draft_id, week_start, genre, base_evaluation_id, status, suggestions,
		  created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,'ready','[]'::jsonb,$7,$7)
		 on conflict (draft_id) do nothing`,
		[id, actor.userId, draft.id, draft.week_start, draft.genre, draft.evaluation_id ?? '', now]
	);
	return (await passForDraft(actor.userId, draft.id))!;
}

async function dismissals(learnerId: string, genre: string): Promise<Map<string, number>> {
	const rows = await pool.query<{ feature_key: string; count: number }>(
		`select feature_key, count from learner.upgrade_dismissals where learner_id=$1 and genre=$2`,
		[learnerId, genre]
	);
	return new Map(rows.rows.map((row) => [row.feature_key, row.count]));
}

interface EligibleFeatures {
	allowedKeys: Set<string>;
	frames: Map<string, { state: string; frame: CatalogFrame; upgradesFrom: string[] }>;
	structures: Map<string, CatalogStructure>;
	register: string[];
	planChunks: Set<string>;
	planC1: string | null;
}

async function learnerFrames(
	learnerId: string
): Promise<{
	frames: Map<string, { state: string; learnerItemId: string }>;
	itemToFrame: Map<string, string>;
}> {
	const rows = await pool.query<{ frame_id: string; mastery_state: string; id: string }>(
		`select fd.frame_id, li.mastery_state, li.id
		   from learner.learner_items li
		   join content.lexical_senses ls on ls.id = li.sense_id
		   join content.frame_details fd on fd.sense_id = ls.id
		  where li.learner_id=$1 and li.mastery_state in ('produced_cued','produced_free')`,
		[learnerId]
	);
	const frames = new Map<string, { state: string; learnerItemId: string }>();
	const itemToFrame = new Map<string, string>();
	for (const row of rows.rows) {
		frames.set(row.frame_id, { state: row.mastery_state, learnerItemId: row.id });
		itemToFrame.set(row.id, row.frame_id);
	}
	return { frames, itemToFrame };
}

async function eligibleFeatures(actor: Actor, draft: DraftRow, catalog: Catalog): Promise<EligibleFeatures> {
	const { frames: learnerMap } = await learnerFrames(actor.userId);
	const genre = draft.genre;
	const plan = draft.plan;
	const planMatches = Boolean(plan && plan.genre === genre);
	const genreRegister = await genreRegisterOf(genre);
	const register = planMatches && plan?.register?.length ? plan.register : genreRegister;
	// plan.chunkIds son learnerItemId (H-502); el catálogo/features usan frameId.
	const planIds = planMatches ? (plan?.chunkIds ?? []) : [];
	const planFrameIds = new Set<string>();
	if (planIds.length > 0) {
		const rows = await pool.query<{ frame_id: string }>(
			`select fd.frame_id
			   from learner.learner_items li
			   join content.lexical_senses ls on ls.id = li.sense_id
			   join content.frame_details fd on fd.sense_id = ls.id
			  where li.learner_id=$1 and li.id = any($2::uuid[])`,
			[actor.userId, planIds]
		);
		for (const row of rows.rows) planFrameIds.add(row.frame_id);
	}
	const dismissed = await dismissals(actor.userId, genre);
	const allowedKeys = new Set<string>();
	const frames = new Map<string, { state: string; frame: CatalogFrame; upgradesFrom: string[] }>();
	for (const frame of catalog.frames) {
		const learner = learnerMap.get(frame.frameId);
		if (!learner) continue; // RN-93: desbloqueado (produced_cued|produced_free)
		const use = [frame.use].flat();
		const effectiveUse = genre === 'report' || genre === 'proposal' ? 'report_proposal' : genre;
		if (!use.includes(effectiveUse)) continue; // RN-95
		if (!frame.register.some((r) => register.includes(r))) continue; // RN-25
		const key = `frame:${frame.frameId}`;
		if ((dismissed.get(key) ?? 0) >= 3) continue; // 2a
		allowedKeys.add(key);
		frames.set(frame.frameId, { state: learner.state, frame, upgradesFrom: frame.upgradesFrom });
	}
	const structures = new Map<string, CatalogStructure>();
	for (const structure of catalog.structures) {
		if (!structure.register.some((r) => register.includes(r))) continue;
		const key = `structure:${structure.code}`;
		if ((dismissed.get(key) ?? 0) >= 3) continue;
		allowedKeys.add(key);
		structures.set(structure.code, structure);
	}
	return {
		allowedKeys,
		frames,
		structures,
		register,
		planChunks: planFrameIds,
		planC1: planMatches ? (plan?.c1?.code ?? null) : null
	};
}

async function genreRegisterOf(genre: string): Promise<string[]> {
	try {
		const genres = await getContent().writingPlan.genres();
		const entry = genres.find((item) => item.genre === genre);
		if (entry?.register?.length) return entry.register;
	} catch {
		// fallback
	}
	return ['formal', 'neutral'];
}

// ---------------------------------------------------------------------------
// LLM helper (`upgrade-v1`: select/example/verify) con fake y HTTP falso
// ---------------------------------------------------------------------------

interface UpgradeContent {
	catalog: () => Promise<Catalog>;
	renderUpgradePrompt: (input: Record<string, unknown>) => Promise<{ prompt: string; promptVersion: string } | null>;
	validateUpgradeOutput: (input: Record<string, unknown>) => { ok: true; output: Record<string, unknown>; mode?: string } | { ok: false; reasons: string[] };
	validateUpgradeExampleOutput: (input: Record<string, unknown>) => { ok: true; output: { example: string; hint: string } } | { ok: false; reasons: string[] };
	validateUpgradeExample: (input: { example: string; sentence: string }) => { ok: true; example: string } | { ok: false; reasons: string[] };
}
function upgradeContent(): UpgradeContent {
	return getContent().upgrade as unknown as UpgradeContent;
}
function fakeExamples(): string[] {
	return [
		'The stubborn donkey carried heavy baskets across the dusty bridge at noon.',
		'A cheerful baker arranged fresh loaves beside the window before sunrise.',
		'Several curious visitors wandered through the narrow gallery and admired the pottery.',
		'The old lighthouse guided fishing boats safely around the rocky coast during the storm.',
		'Two neighbours planted lavender along the fence and shared the harvest with friends.',
		'A patient gardener trimmed the tangled hedge while swallows circled above the orchard.'
	];
}
function fakeHint(sentence: string, index: number): string {
	const examples = fakeExamples();
	return examples[(index + sentence.length) % examples.length];
}

async function callUpgrade(
	actor: Actor,
	mode: 'select' | 'example' | 'verify',
	input: Record<string, unknown>,
	validate: (data: unknown) => { ok: true; value: unknown } | { ok: false; reasons?: string[] },
	purpose: 'upgrade_select' | 'upgrade_example' | 'upgrade_verify'
): Promise<unknown> {
	const clientValidate = (data: unknown) => {
		const result = validate(data);
		return result.ok ? result : { ok: false as const, issues: result.reasons ?? ['invalid'] };
	};
	const content = upgradeContent();
	const rendered = await content.renderUpgradePrompt({ mode, ...input });
	if (!rendered) throw new Error('upgrade_render');
	const config = loadAiConfig();
	const fake = config.mode === 'fake' || config.provider === 'fake';
	if (fake) {
		const value = fakeUpgradeValue(mode, input);
		const checked = validate(value);
		if (!checked.ok) throw new Error('upgrade_fake_invalid');
		return checked.value;
	}
	const client = createDeepSeekClient({ config });
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			const at = new Date();
			// `completeJson` devuelve en `result.data` el valor ya validado por
			// `clientValidate` (p. ej. el array de candidatas en select); NO se
			// revalida el valor desenvuelto (el schema espera el objeto crudo).
			const result = await client.completeJson<unknown>({
				purpose,
				messages: [
					{ role: 'system', content: 'You are an experienced C1 Advanced writing tutor. Reply only with JSON.' },
					{ role: 'user', content: rendered.prompt }
				],
				temperature: 0.2,
				timeoutMs: 15_000,
				validate: clientValidate
			});
			await recordAiUsage({
				learnerId: null,
				purpose,
				provider: result.provider,
				model: result.model,
				promptVersion: rendered.promptVersion,
				rubricVersion: 'writing-v2',
				promptTokens: result.usage.promptTokens,
				completionTokens: result.usage.completionTokens,
				totalTokens: result.usage.totalTokens,
				costUsd: estimateLlmCostUsd({
					provider: result.provider,
					model: result.model,
					promptTokens: result.usage.promptTokens,
					completionTokens: result.usage.completionTokens,
					at
				}),
				latencyMs: 0,
				attempts: result.attempts,
				status: 'ok',
				errorCode: null,
				at
			}).catch(() => undefined);
			return result.data;
		} catch {
			continue;
		}
	}
	throw new Error('upgrade_pending');
	}

function fakeUpgradeValue(mode: 'select' | 'example' | 'verify', input: Record<string, unknown>): unknown {
	if (mode === 'example') {
		const sentence = typeof input.sentence === 'string' ? input.sentence : '';
		const previous = Array.isArray(input.previous) ? input.previous.length : 0;
		return { example: fakeHint(sentence, previous), hint: 'Try using the same pattern in a new sentence of your own.' };
	}
	if (mode === 'verify') return { present: true, evidence: null };
	const text = typeof input.learnerText === 'string' ? input.learnerText : '';
	const allowed = Array.isArray(input.allowedFeatureKeys) ? (input.allowedFeatureKeys as string[]) : [];
	const catalog = fakeCatalog ?? null;
	const sentences = text
		.split(/(?<=[.!?])\s+/)
		.map((s) => s.trim())
		.filter(Boolean);
	const candidates: Array<Record<string, unknown>> = [];
	const maxCandidates = Math.min(6, allowed.length, sentences.length);
	let cursor = 0;
	for (const key of allowed) {
		if (candidates.length >= maxCandidates || sentences.length === 0) break;
		const sentence = sentences[cursor % sentences.length];
		cursor += 1;
		const start = text.indexOf(sentence);
		if (start < 0) continue;
		const rawCode = key.includes(':') ? key.slice(key.indexOf(':') + 1) : key;
		const type: 'frame' | 'structure' =
			key.startsWith('structure:') || rawCode.startsWith('GS.') ? 'structure' : 'frame';
		const code = rawCode;
		const frame = type === 'frame' ? catalog?.frames.find((f) => f.frameId === code) : null;
		const structure = type === 'structure' ? catalog?.structures.find((s) => s.code === code) : null;
		if (!frame && !structure) continue;
		const label = frame?.frame ?? structure?.name ?? code;
		candidates.push({
			sentence,
			start,
			end: start + sentence.length,
			featureType: type,
			featureCode: code,
			featureName: label,
			frame: frame?.frame ?? null,
			example: fakeExamples()[candidates.length % fakeExamples().length],
			hint: 'Notice how the feature shapes the emphasis of the sentence.',
			why: 'This feature can make the writer’s point sharper and more memorable.'
		});
	}
	return { candidates };
}

let fakeCatalog: Catalog | null = null;

// ---------------------------------------------------------------------------
// `?/generate`: select + filtro determinista a 3
// ---------------------------------------------------------------------------

interface SelectCandidate {
	sentence: string;
	start: number;
	end: number;
	featureType: 'frame' | 'structure';
	featureCode: string;
	featureName: string;
	frame?: string | null;
	example: string;
	hint: string;
	why: string;
}

export function featurePresentPattern(
	feature: { type: 'frame' | 'structure'; code: string },
	text: string,
	catalog: Catalog,
	c07Frames: Map<string, string | null>,
	structures: CatalogStructure[]
): boolean | null {
	if (feature.type === 'frame') {
		const detect = c07Frames.get(feature.code) ?? null;
		if (detect) return regexTest(detect, text);
		const frame = catalog.frames.find((f) => f.frameId === feature.code);
		return frame ? norm(text).includes(norm(frame.frame)) : false;
	}
	const structure = structures.find((s) => s.code === feature.code) ?? catalog.structures.find((s) => s.code === feature.code);
	if (!structure) return false;
	if (structure.checkMode === 'llm') return null;
	// En el catálogo, `structure.detect` es el patternId (p. ej. `it_cleft`);
	// el regex real está en `structure.pattern.detect` (o en `catalog.patterns`).
	let detect: string | null = structure.pattern?.detect ?? null;
	if (!detect && structure.detect && structure.detect !== structure.patternId) detect = structure.detect;
	if (!detect && structure.patternId) {
		detect = catalog.patterns.find((pattern) => pattern.id === structure.patternId)?.detect ?? null;
	}
	if (!detect) return null;
	return regexTest(detect, text);
}

async function c07DetectMap(): Promise<Map<string, string | null>> {
	const map = new Map<string, string | null>();
	try {
		const catalog = await getContent().c07.catalog();
		for (const frame of catalog.frames) map.set(frame.frameId, frame.detect);
	} catch {
		// sin C-07: fallback literal
	}
	return map;
}

function priorityOf(
	candidate: SelectCandidate,
	eligible: EligibleFeatures,
	recentFeatures: Set<string>
): number {
	let score = 0;
	const key = genKey({ type: candidate.featureType, code: candidate.featureCode });
	if (eligible.planChunks.has(candidate.featureCode) || (candidate.featureType === 'structure' && candidate.featureCode === eligible.planC1)) score += 8;
	if (candidate.featureType === 'frame') {
		const frame = eligible.frames.get(candidate.featureCode);
		if (frame && frame.upgradesFrom.length > 0) score += 4; // RN-94 (función con formas B2 simples)
		if (frame?.state === 'produced_cued') score += 2;
	}
	if (!recentFeatures.has(key)) score += 1;
	return score;
}

async function generateSuggestions(actor: Actor, draft: DraftRow, pass: UpgradePassRow): Promise<'ready' | 'insufficient'> {
	const content = upgradeContent();
	const catalog = await content.catalog();
	fakeCatalog = catalog;
	const eligible = await eligibleFeatures(actor, draft, catalog);
	const v1 = draft.text ?? '';
	const recentRows = await pool.query<{ suggestions: Suggestion[] }>(
		`select suggestions from learner.upgrade_passes
		  where learner_id=$1 and draft_id <> $2 and suggestions is not null
		  order by created_at desc limit 3`,
		[actor.userId, draft.id]
	);
	const recentFeatures = new Set<string>();
	for (const row of recentRows.rows) {
		for (const suggestion of row.suggestions ?? []) {
			recentFeatures.add(genKey(suggestion.feature));
		}
	}
	// content espera `planFeatures: string[]` (lo formatea él).
	const planFeatures =
		eligible.planChunks.size > 0 || eligible.planC1
			? [
					...[...eligible.planChunks].map((id) => catalog.frames.find((f) => f.frameId === id)?.frame ?? id),
					...(eligible.planC1 ? [eligible.planC1] : [])
				]
			: undefined;
	const allowedKeys = [...eligible.allowedKeys];
	let selected: Suggestion[] = [];
	let hadError = false;
	for (let round = 0; round < 2 && selected.length < 3; round += 1) {
		let candidates: SelectCandidate[];
		try {
			const output = (await callUpgrade(
				actor,
				'select',
				{
					learnerText: v1,
					genre: draft.genre,
					...(planFeatures ? { planFeatures } : {}),
					// content espera frameId/code sin prefijo; el filtro/descartes usan `frame:`/`structure:`.
					allowedFeatureKeys: allowedKeys.map((key) => key.slice(key.indexOf(':') + 1))
				},
				(data) => {
					const v = content.validateUpgradeOutput({ mode: 'select', output: data, learnerText: v1 });
					return v.ok ? { ok: true as const, value: (v.output as { candidates: SelectCandidate[] }).candidates } : { ok: false as const, reasons: v.reasons };
				},
				'upgrade_select'
			)) as SelectCandidate[];
			candidates = output;
		} catch {
			hadError = true;
			candidates = [];
		}
		const valid: SelectCandidate[] = [];
		for (const candidate of candidates) {
			const key = genKey({ type: candidate.featureType, code: candidate.featureCode });
			if (!eligible.allowedKeys.has(key)) continue;
			if (v1.slice(candidate.start, candidate.end) !== candidate.sentence) continue;
			if (valid.some((other) => genKey({ type: other.featureType, code: other.featureCode }) === key)) continue;
			const exampleCheck = content.validateUpgradeExample({ example: candidate.example, sentence: candidate.sentence });
			let example = candidate.example;
			if (!exampleCheck.ok) {
				// Regenerar ese candidato una sola vez (RN-89).
				try {
					const regenerated = await callUpgrade(
						actor,
						'example',
						{ sentence: candidate.sentence, feature: { type: candidate.featureType, code: candidate.featureCode, name: candidate.featureName, frame: candidate.frame ?? undefined } },
						(data) => {
							const v = content.validateUpgradeExampleOutput({ output: data, sentence: candidate.sentence });
							return v.ok ? { ok: true as const, value: v.output } : { ok: false as const, reasons: v.reasons };
						},
						'upgrade_example'
					) as { example: string };
					const recheck = content.validateUpgradeExample({ example: regenerated.example, sentence: candidate.sentence });
					if (!recheck.ok) continue;
					example = regenerated.example;
				} catch {
					continue;
				}
			}
			valid.push({ ...candidate, example });
		}
		valid.sort((a, b) => priorityOf(b, eligible, recentFeatures) - priorityOf(a, eligible, recentFeatures));
		selected = valid.slice(0, 3).map((candidate) => ({
			id: randomUUID(),
			sentence: candidate.sentence,
			start: candidate.start,
			end: candidate.end,
			feature: {
				type: candidate.featureType,
				code: candidate.featureCode,
				name: candidate.featureName,
				...(candidate.frame ? { frame: candidate.frame } : {})
			},
			example: candidate.example,
			hint: candidate.hint,
			why: candidate.why,
			hints: [],
			hintCount: 0,
			maxHints: 2,
			dismissed: false,
			target: true
		}));
		if (selected.length >= 3) break;
	}
	const now = new Date();
	if (selected.length < 3) {
		if (hadError) {
			// Proveedor caído o select inválido en ambas rondas → estado `error`
			// (distinto de `insufficient`: <3 candidatas válidas sin error).
			await pool.query(
				`update learner.upgrade_passes set status='error', suggestions='[]'::jsonb, updated_at=$2 where id=$1`,
				[pass.id, now]
			);
			throw new UpgradeError('error', 503);
		}
		await pool.query(
			`update learner.upgrade_passes set status='insufficient', suggestions='[]'::jsonb, updated_at=$2 where id=$1`,
			[pass.id, now]
		);
		return 'insufficient';
	}
	await pool.query(
		`update learner.upgrade_passes set status='ready', suggestions=$2::jsonb, updated_at=$3 where id=$1`,
		[pass.id, JSON.stringify(selected), now]
	);
	void draft;
	return 'ready';
}

/** `?/generate`: síncrono; idempotente si ya hay sugerencias. */
export async function generateUpgrade(actor: Actor): Promise<void> {
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id) throw new UpgradeError('no_draft', 409);
	if (!(await hasLlmConsent(actor.userId))) throw new UpgradeError('not_authorized', 403);
	const v1Eval = await evaluationById(actor.userId, draft.evaluation_id);
	if (!v1Eval || !['completed', 'partial'].includes(v1Eval.status)) throw new UpgradeError('pending', 409);
	const pass = await ensurePass(actor, draft);
	if (pass.suggestions.length >= 3 && pass.status === 'ready') return;
	const outcome = await generateSuggestions(actor, draft, pass);
	if (outcome === 'insufficient') return;
}

// ---------------------------------------------------------------------------
// `?/hint`, `?/dismiss`, `?/save`
// ---------------------------------------------------------------------------

async function requirePass(actor: Actor): Promise<{ draft: DraftRow; pass: UpgradePassRow }> {
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id) throw new UpgradeError('no_draft', 409);
	const pass = await passForDraft(actor.userId, draft.id);
	if (!pass) throw new UpgradeError('invalid_state', 409);
	return { draft, pass };
}

export async function hintUpgrade(actor: Actor, suggestionId: string): Promise<void> {
	const { pass } = await requirePass(actor);
	const suggestion = pass.suggestions.find((item) => item.id === suggestionId);
	// Ajeno/inexistente → 404 (no se filtra si el id es de otro learner).
	if (!suggestion) throw new UpgradeError('invalid_suggestion', 404);
	if (suggestion.dismissed) throw new UpgradeError('invalid_suggestion', 409);
	if (suggestion.hintCount >= 2) throw new UpgradeError('no_more_hints', 409);
	const content = upgradeContent();
	let newHint: { text: string; example?: string | null } | null = null;
	for (let attempt = 0; attempt < 2 && !newHint; attempt += 1) {
		try {
			const output = (await callUpgrade(
				actor,
				'example',
				{
					sentence: suggestion.sentence,
					feature: { ...suggestion.feature },
					previous: suggestion.hints
				},
				(data) => {
					const v = content.validateUpgradeExampleOutput({ output: data, sentence: suggestion.sentence });
					return v.ok ? { ok: true as const, value: v.output } : { ok: false as const, reasons: v.reasons };
				},
				'upgrade_example'
			)) as { example: string; hint: string };
			const check = content.validateUpgradeExample({ example: output.example, sentence: suggestion.sentence });
			if (check.ok) newHint = { text: output.hint, example: output.example };
		} catch {
			// reintento
		}
	}
	if (!newHint) throw new UpgradeError('hint_invalid', 422);
	const updated = pass.suggestions.map((item) =>
		item.id === suggestionId
			? { ...item, hints: [...item.hints, newHint], hintCount: item.hintCount + 1 }
			: item
	);
	await pool.query(
		`update learner.upgrade_passes set suggestions=$2::jsonb, updated_at=$3 where id=$1`,
		[pass.id, JSON.stringify(updated), new Date()]
	);
}

export async function dismissUpgrade(actor: Actor, suggestionId: string): Promise<void> {
	const { pass } = await requirePass(actor);
	const suggestion = pass.suggestions.find((item) => item.id === suggestionId);
	if (!suggestion) throw new UpgradeError('invalid_suggestion', 404);
	if (suggestion.dismissed) return;
	const updated = pass.suggestions.map((item) =>
		item.id === suggestionId ? { ...item, dismissed: true, target: false } : item
	);
	const now = new Date();
	await pool.query(
		`update learner.upgrade_passes set suggestions=$2::jsonb, updated_at=$3 where id=$1`,
		[pass.id, JSON.stringify(updated), now]
	);
	const key = genKey(suggestion.feature);
	await pool.query(
		`insert into learner.upgrade_dismissals (learner_id, feature_key, genre, count, updated_at)
		 values ($1,$2,$3,1,$4)
		 on conflict (learner_id, feature_key, genre) do update
		    set count = learner.upgrade_dismissals.count + 1, updated_at = excluded.updated_at`,
		[actor.userId, key, pass.genre, now]
	);
	void actor;
}

/** `?/save`: autosave de v2 en `upgrade_passes.v2_text` (200). */
export async function saveUpgradeV2(actor: Actor, text: string): Promise<{ saved: true; wordCount: number }> {
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id) throw new UpgradeError('no_draft', 409);
	const pass = await ensurePass(actor, draft);
	const safe = typeof text === 'string' ? text : '';
	const now = new Date();
	await pool.query(`update learner.upgrade_passes set v2_text=$2, updated_at=$3 where id=$1`, [pass.id, safe, now]);
	return { saved: true, wordCount: countWords(safe) };
}

// ---------------------------------------------------------------------------
// `?/submit-v2`: Attempt writing + H-411 v2 WEEKLY (taskText custom del draft)
// ---------------------------------------------------------------------------

async function evaluationVersions(): Promise<{ rubricVersion: string; promptVersion: string; anchorSetVersion: string }> {
	const pack = await getContent().evaluation.calibrationPack();
	return pack.writing;
}

export async function submitUpgradeV2(actor: Actor, input: { attemptId: string; text: string }): Promise<{ evaluationId: string }> {
	const attemptId = typeof input.attemptId === 'string' ? input.attemptId.trim() : '';
	if (!UUID_RE.test(attemptId)) throw new UpgradeError('invalid_attempt', 400);
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id) throw new UpgradeError('no_draft', 409);
	if (!(await hasLlmConsent(actor.userId))) throw new UpgradeError('not_authorized', 403);
	const v1Eval = await evaluationById(actor.userId, draft.evaluation_id);
	if (!v1Eval || !['completed', 'partial'].includes(v1Eval.status)) throw new UpgradeError('pending', 409);
	const pass = await ensurePass(actor, draft);
	if (pass.submitted_at && pass.v2_evaluation_id) return { evaluationId: pass.v2_evaluation_id };
	const v1 = draft.text ?? '';
	const text = typeof input.text === 'string' ? input.text.trim() : '';
	if (text === v1.trim()) throw new UpgradeError('invalid_v2', 400);
	if (countWords(text) < 180) throw new UpgradeError('too_short', 400);
	const existingAttempt = await pool.query<{ id: string }>(`select id from learner.attempts where id=$1 limit 1`, [attemptId]);
	if (existingAttempt.rows[0]) throw new UpgradeError('invalid_attempt', 409);
	const now = new Date();
	const wordCount = countWords(text);
	const examPart = draft.genre === 'essay' ? 'W1' : 'W2';
	await pool.query(
		`insert into learner.attempts
		 (id, learner_id, activity_type, track, exam_part, subskill_codes, verb, response, result, occurred_at, family)
		 values ($1,$2,'writing','productive',$3,$4::text[],'write',$5::jsonb,null,$6,'free_production')`,
		[attemptId, actor.userId, examPart, ['W1.CONTENT'], JSON.stringify({ text, taskRef: 'WEEKLY', genre: draft.genre, wordCount }), now]
	);
	const versions = await evaluationVersions();
	const config = loadAiConfig();
	const evaluationId = randomUUID();
	await pool.query(
		`insert into assessment.evaluations
		 (id, learner_id, attempt_id, kind, genre, task_ref, status, output, runs, low_confidence,
		  low_confidence_source, sigma, bands, self_assessment, self_assessment_at, rubric_version,
		  prompt_version, anchor_set_version, provider, model, calibrated, created_at, completed_at)
		 values ($1,$2,$3,'writing',$4,'WEEKLY','queued',null,null,false,null,null,null,null,null,
		         $5,$6,$7,$8,$9,false,$10,null)`,
		[evaluationId, actor.userId, attemptId, draft.genre, versions.rubricVersion, versions.promptVersion, versions.anchorSetVersion, config.provider, config.model, now]
	);
	await pool.query(
		`update learner.upgrade_passes
		    set v2_text=$2, v2_attempt_id=$3, v2_evaluation_id=$4, submitted_at=$5, status='submitted',
		        comparison=null, updated_at=$5
		  where id=$1`,
		[pass.id, text, attemptId, evaluationId, now]
	);
	return { evaluationId };
}

// ---------------------------------------------------------------------------
// Comparación v1→v2 (rasgos objetivo por patrón/LLM, métricas, bandas)
// ---------------------------------------------------------------------------

async function verifyFeature(
	actor: Actor,
	feature: { type: 'frame' | 'structure'; code: string; name: string; frame?: string | null },
	text: string,
	catalog: Catalog,
	c07Frames: Map<string, string | null>
): Promise<boolean> {
	const pattern = featurePresentPattern(feature, text, catalog, c07Frames, catalog.structures);
	if (pattern !== null) return pattern;
	const content = upgradeContent();
	const output = (await callUpgrade(
		actor,
		'verify',
		{ learnerText: text, feature },
		(data) => {
			const v = content.validateUpgradeOutput({ mode: 'verify', output: data, learnerText: text });
			return v.ok ? { ok: true as const, value: v.output } : { ok: false as const, reasons: v.reasons };
		},
		'upgrade_verify'
	)) as { present: boolean };
	return output.present === true;
}

async function computeComparison(actor: Actor, draft: DraftRow, pass: UpgradePassRow): Promise<Comparison> {
	const [v1Eval, v2Eval] = await Promise.all([
		evaluationById(actor.userId, pass.base_evaluation_id),
		pass.v2_evaluation_id ? evaluationById(actor.userId, pass.v2_evaluation_id) : Promise.resolve(null)
	]);
	if (!v1Eval || !v2Eval || !['completed', 'partial'].includes(v2Eval.status)) throw new VerificationPending();
	const content = upgradeContent();
	const catalog = await content.catalog();
	fakeCatalog = catalog;
	const c07Frames = await c07DetectMap();
	const v1 = draft.text ?? '';
	const v2 = pass.v2_text ?? '';
	const targets = pass.suggestions.filter((suggestion) => !suggestion.dismissed);
	const targetFeatures: TargetFeature[] = [];
	for (const target of targets) {
		const feature = { ...target.feature };
		let v1Present: boolean;
		let v2Present: boolean;
		try {
			v1Present = await verifyFeature(actor, feature, v1, catalog, c07Frames);
			v2Present = await verifyFeature(actor, feature, v2, catalog, c07Frames);
		} catch {
			throw new VerificationPending();
		}
		targetFeatures.push({
			type: feature.type,
			code: feature.code,
			name: feature.name,
			...(feature.frame ? { frame: feature.frame } : {}),
			v1: v1Present,
			v2: v2Present
		});
	}
	const comparison: Comparison = {
		targetFeatures,
		metrics: { v1: metricsOf(v1), v2: metricsOf(v2) },
		bands: { v1: v1Eval.bands, v2: v2Eval.bands },
		lowConfidence: { v1: v1Eval.low_confidence, v2: v2Eval.low_confidence }
	};
	await pool.query(
		`update learner.upgrade_passes set comparison=$2::jsonb, updated_at=$3 where id=$1`,
		[pass.id, JSON.stringify(comparison), new Date()]
	);
	return comparison;
}

/** `?/retry-evaluation`: reintenta H-411 v1/v2 pendiente o la verificación de la comparación. */
export async function retryUpgradeEvaluation(actor: Actor, evaluationId?: string): Promise<void> {
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id) throw new UpgradeError('no_draft', 409);
	const pass = await passForDraft(actor.userId, draft.id);
	const requested = evaluationId?.trim() ?? '';
	if (requested) {
		try {
			await retryEvaluation(actor, requested);
			return;
		} catch {
			// puede ser la verificación de la comparación (v2 ya evaluada)
		}
	}
	if (pass?.v2_evaluation_id) {
		const v2 = await evaluationById(actor.userId, pass.v2_evaluation_id);
		if (v2 && ['completed', 'partial'].includes(v2.status)) {
			try {
				await computeComparison(actor, draft, pass);
				return;
			} catch {
				throw new UpgradeError('pending', 409);
			}
		}
		if (v2 && ['pending', 'not_authorized'].includes(v2.status)) {
			await retryEvaluation(actor, v2.id);
			return;
		}
	}
	const v1 = await evaluationById(actor.userId, draft.evaluation_id);
	if (v1 && ['pending', 'not_authorized'].includes(v1.status)) {
		await retryEvaluation(actor, draft.evaluation_id);
		return;
	}
	throw new UpgradeError('invalid_state', 409);
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

function selectView(suggestions: Suggestion[]): UpgradeSuggestionView[] {
	return suggestions.map((suggestion) => ({
		id: suggestion.id,
		sentence: suggestion.sentence,
		start: suggestion.start,
		end: suggestion.end,
		feature: suggestion.feature,
		example: suggestion.example,
		hint: suggestion.hint,
		why: suggestion.why,
		hints: suggestion.hints ?? [],
		hintCount: suggestion.hintCount ?? 0,
		maxHints: 2,
		dismissed: suggestion.dismissed === true,
		target: suggestion.target !== false
	}));
}

/** Load `/app/writing/upgrade`; null si no hay producción enviada (la ruta redirige a Creative). */
export async function getUpgradeView(actor: Actor): Promise<UpgradeView | null> {
	const draft = await latestSubmittedDraft(actor.userId);
	if (!draft || !draft.evaluation_id || !draft.text) return null;
	const genre = draft.genre;
	const v1Eval = await evaluationById(actor.userId, draft.evaluation_id);
	const consent = await hasLlmConsent(actor.userId);
	const baseV1 = {
		text: draft.text,
		evaluationId: draft.evaluation_id,
		status: v1Eval?.status ?? 'pending',
		...(v1Eval ? { createdAt: v1Eval.created_at.toISOString() } : {}),
		...(v1Eval && ['completed', 'partial'].includes(v1Eval.status)
			? { bands: v1Eval.bands, lowConfidence: v1Eval.low_confidence }
			: {})
	};
	const noTask = draft.task?.taskText ? { taskText: draft.task.taskText } : {};
	const pass = await passForDraft(actor.userId, draft.id);
	if (!consent) {
		return {
			kind: 'upgrade',
			state: 'not_authorized',
			weekStart: draft.week_start,
			genre,
			...noTask,
			v1: baseV1,
			suggestions: [],
			v2: null,
			comparison: null,
			retryable: false,
			todayHref: '/app/today',
			creativeHref: '/app/writing/creative'
		};
	}
	if (!v1Eval || !['completed', 'partial'].includes(v1Eval.status)) {
		return {
			kind: 'upgrade',
			state: 'pending',
			weekStart: draft.week_start,
			genre,
			...noTask,
			v1: baseV1,
			suggestions: [],
			v2: null,
			comparison: null,
			retryable: v1Eval ? ['pending', 'not_authorized'].includes(v1Eval.status) : false,
			todayHref: '/app/today',
			creativeHref: '/app/writing/creative'
		};
	}
	let suggestions = pass?.suggestions ? selectView(pass.suggestions) : [];
	let v2View: UpgradeView['v2'] = null;
	let v2Eval: EvalRow | null;
	let state: UpgradeView['state'] =
		pass?.status === 'insufficient' ? 'insufficient' : pass?.status === 'error' ? 'error' : 'ready';
	let retryable = pass?.status === 'error';
	let comparison: Comparison | null = pass?.comparison ?? null;
	if (pass?.v2_text != null && pass.v2_text.length > 0) {
		v2Eval = pass.v2_evaluation_id ? await evaluationById(actor.userId, pass.v2_evaluation_id) : null;
		v2View = {
			text: pass.v2_text,
			evaluationId: pass.v2_evaluation_id,
			status: v2Eval?.status ?? (pass.submitted_at ? 'queued' : undefined),
			...(v2Eval
				? { createdAt: v2Eval.created_at.toISOString() }
				: pass.submitted_at
					? { createdAt: pass.submitted_at.toISOString() }
					: {}),
			...(v2Eval && ['completed', 'partial'].includes(v2Eval.status)
				? { bands: v2Eval.bands, lowConfidence: v2Eval.low_confidence }
				: {})
		};
		if (pass.submitted_at) {
			if (v2Eval && ['completed', 'partial'].includes(v2Eval.status)) {
				if (!comparison) {
					try {
						comparison = await computeComparison(actor, draft, pass);
					} catch {
						retryable = true;
					}
				}
				if (comparison) state = 'submitted';
				else state = 'comparing';
			} else {
				state = 'comparing';
				retryable = Boolean(v2Eval && ['pending', 'not_authorized'].includes(v2Eval.status));
			}
		}
	}
	if (state === 'ready' && suggestions.length === 0 && pass?.status !== 'insufficient') {
		// Sin sugerencias aún: la UI ofrece ?/generate.
		suggestions = [];
	}
	if (v2View && !v2View.evaluationId) {
		v2View = {
			...v2View,
			status: pass?.submitted_at ? 'queued' : undefined
		};
	}
	return {
		kind: 'upgrade',
		state,
		weekStart: draft.week_start,
		genre,
		...noTask,
		v1: baseV1,
		suggestions,
		v2: v2View,
		comparison: state === 'submitted' ? comparison : null,
		retryable,
		todayHref: '/app/today',
		creativeHref: '/app/writing/creative'
	};
}
