/**
 * H-802 / CU-12 · Dictogloss (60) — app root.
 *
 * - C-13 se lee de `content/dictogloss/` o `DICTGLOSS_CONTENT_DIR` (fixtures);
 *   sin C-13 validado no hay tarjeta/índice útil (estado vacío honesto).
 * - Selección por coincidencias con el repertorio (recognized+), sin mínimo 3.
 * - Detección determinista por lema (PHaVE) / regex `detect` (C-07); la IA solo
 *   etiqueta `paraphrased`/`missing` de los no detectados, con `llm_transfer`.
 * - FSRS/Attempt/ReviewLog solo para targets del repertorio (pista productiva,
 *   map-v1): Used→good; Paraphrased→hard (no avanza estado); Missing→again.
 *   `Paraphrased` no cuenta como producción (RN-06). El intento se guarda y,
 *   si falla la IA, no se reprograma nada.
 * - New: confirmación propia `confirmDictoglossNew`/`declineDictoglossNew`
 *   (`origin='dictogloss'`, dos pistas, sin H-48/error_reviews); si el tope
 *   diario (5) está lleno, el target sigue `pending` (la confirmación no crea
 *   ítem; se puede reintentar cuando haya cupo) y la UI lo dice.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { getContent } from './content';
import { getLearner } from './learner';
import { getActor } from './auth/actor';
import type { Actor } from './auth/identity';
import { newFsrsCard, reviewFsrsCard } from '$lib/shared/fsrs/scheduling';
import {
	detectFrame,
	detectPhaveLemma,
	pickRecommended,
	type DictoglossContent,
	type DictoglossContentText,
	type DictoglossPromptTarget,
	type DictoglossTargetKind
} from '$lib/shared/dictogloss';
import { validateDictoglossContent } from './modules/content/infrastructure/dictogloss-content';
import { generateDictoglossReview } from './ai-dictogloss';

export const DICTOGLOSS_NEW_PER_DAY = 5;
export const DICTOGLOSS_PLAYS = 3;

export class DictoglossError extends Error {
	readonly status: number;
	readonly code: string;
	constructor(status: number, code: string) {
		super(code);
		this.name = 'DictoglossError';
		this.status = status;
		this.code = code;
	}
}

interface ResolvedTarget extends DictoglossPromptTarget {
	senseId: string;
	lemma: string | null;
	detect: string | null;
}

interface LearnerItemRow {
	id: string;
	senseId: string | null;
	mastery: string;
	retiredAt: Date | null;
}

interface LoadedContent {
	root: string;
	content: DictoglossContent;
}

let cacheKey: string | null = null;
let cache: LoadedContent | null | undefined;

function resolveContentRoot(): string {
	const raw = process.env.DICTGLOSS_CONTENT_DIR?.trim();
	const configured = raw ? path.resolve(process.cwd(), raw) : path.join(process.cwd(), 'content');
	// Acepta root de content o la propia carpeta dictogloss.
	if (fs.existsSync(path.join(configured, 'dictogloss.yaml'))) return path.dirname(configured);
	return configured;
}

function loadContent(): LoadedContent | null {
	const root = resolveContentRoot();
	if (cache !== undefined && cacheKey === root) return cache;
	const result = validateDictoglossContent({ contentDir: root });
	cacheKey = root;
	cache = result.errors.length === 0 && result.content ? { root, content: result.content } : null;
	return cache;
}

/** Solo QA/dev: invalida la caché en memoria (p. ej. tras cambiar el fixture). */
export function resetDictoglossContentCache(): void {
	cache = undefined;
	cacheKey = null;
}

export function hasValidatedDictogloss(): boolean {
	return (loadContent()?.content.texts ?? []).some((text) => text.status === 'validated');
}

function validatedTexts(): Array<{ root: string; text: DictoglossContentText }> {
	const loaded = loadContent();
	if (!loaded) return [];
	return loaded.content.texts.filter((text) => text.status === 'validated').map((text) => ({ root: loaded.root, text }));
}

async function catalogs(): Promise<{
	senses: Map<string, { senseId: string; label: string; definition: string; example: string | null }>;
	frames: Map<string, { senseId: string; label: string; definition: string; example: string | null; detect: string | null }>;
}> {
	const [phave, c07] = await Promise.all([getContent().phave.list(), getContent().c07.catalog()]);
	const senses = new Map<string, { senseId: string; label: string; definition: string; example: string | null }>();
	for (const sense of phave) {
		const entry = { senseId: sense.senseId, label: sense.verb || sense.lemma, definition: sense.definition, example: sense.example ?? null };
		// C-13 usa códigos PHV-<rank 3 dígitos>-<sense>; el catálogo se resuelve
		// por rank/sense (y también por UUID para fixtures/otros formatos).
		senses.set(sense.senseId, entry);
		senses.set(`PHV-${String(sense.rank).padStart(3, '0')}-${sense.sense}`, entry);
	}
	return {
		senses,
		frames: new Map(
			c07.frames.map((frame) => [
				frame.frameId,
				{
					senseId: frame.senseId,
					label: frame.frame,
					definition: frame.functionLabel,
					example: frame.example ?? null,
					detect: frame.detect ?? null
				}
			])
		)
	};
}

function resolveTargets(
	text: DictoglossContentText,
	cats: Awaited<ReturnType<typeof catalogs>>
): { targets: ResolvedTarget[]; unresolved: string[] } {
	const targets: ResolvedTarget[] = [];
	const unresolved: string[] = [];
	for (const target of text.targets) {
		if (target.kind === 'sense') {
			const hit = cats.senses.get(target.id);
			if (!hit) {
				unresolved.push(`${target.kind}:${target.id}`);
				continue;
			}
			targets.push({
				targetId: target.id,
				kind: 'sense',
				label: hit.label,
				definition: hit.definition,
				example: hit.example,
				// El targetId de C-13 es el código PHV-*; el LearnerItem usa el UUID.
				senseId: hit.senseId,
				lemma: hit.label,
				detect: null
			});
		} else {
			const hit = cats.frames.get(target.id);
			if (!hit) {
				unresolved.push(`${target.kind}:${target.id}`);
				continue;
			}
			targets.push({
				targetId: target.id,
				kind: 'frame',
				label: hit.label,
				definition: hit.definition,
				example: hit.example,
				senseId: hit.senseId,
				lemma: null,
				detect: hit.detect
			});
		}
	}
	return { targets, unresolved };
}

function isRecognized(mastery: string): boolean {
	return ['recognized', 'produced_cued', 'produced_free', 'transferred'].includes(mastery);
}

async function learnerItems(learnerId: string): Promise<LearnerItemRow[]> {
	const rows = await pool.query<{ id: string; sense_id: string | null; mastery_state: string; retired_at: Date | null }>(
		`select id, sense_id, mastery_state, retired_at from learner.learner_items where learner_id=$1`,
		[learnerId]
	);
	return rows.rows.map((row) => ({ id: row.id, senseId: row.sense_id, mastery: row.mastery_state, retiredAt: row.retired_at }));
}

function itemForSense(items: readonly LearnerItemRow[], senseId: string): LearnerItemRow | null {
	return items.find((item) => item.senseId === senseId && item.retiredAt === null) ?? null;
}

async function hasLlmConsent(learnerId: string): Promise<boolean> {
	const rows = await pool.query<{ active: number }>(
		`select 1 as active from identity.consents
		  where user_id=$1 and kind='llm_transfer' and revoked_at is null limit 1`,
		[learnerId]
	);
	return rows.rows.length > 0;
}

function audioDataUrl(root: string, text: DictoglossContentText): string | null {
	if (!/^audio\/[A-Za-z0-9][A-Za-z0-9._-]*\.(mp3|wav|m4a|ogg)$/.test(text.audio)) return null;
	const filePath = path.join(root, 'dictogloss', text.audio);
	const ext = path.extname(filePath).toLowerCase();
	const mime = ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : ext === '.ogg' ? 'audio/ogg' : 'audio/mpeg';
	try {
		const bytes = fs.readFileSync(filePath);
		if (bytes.length === 0) return null;
		return `data:${mime};base64,${bytes.toString('base64')}`;
	} catch {
		return null;
	}
}

export interface DictoglossIndexItemView {
	textId: string;
	title: string;
	targetCount: number;
	matchCount: number;
	newCount: number;
	recommended: boolean;
}

export interface DictoglossIndexView {
	empty: boolean;
	items: DictoglossIndexItemView[];
	recommendedId: string | null;
}

/** Índice: solo metadatos/conteos; nunca targets, definiciones ni IDs de target. */
export async function getDictoglossIndex(actor: Actor): Promise<DictoglossIndexView> {
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	await promoteDictoglossNewItems(actor.userId);
	const texts = validatedTexts();
	if (texts.length === 0) return { empty: true, items: [], recommendedId: null };
	const cats = await catalogs();
	const items = await learnerItems(actor.userId);
	const recognized = new Set(items.filter((item) => item.retiredAt === null && isRecognized(item.mastery)).map((item) => item.senseId));
	const rows: Array<DictoglossIndexItemView & { matchCount: number }> = [];
	for (const { text } of texts) {
		const { targets, unresolved } = resolveTargets(text, cats);
		if (unresolved.length > 0 || targets.length === 0) continue;
		const matchCount = targets.filter((target) => recognized.has(target.senseId)).length;
		rows.push({
			textId: text.id,
			title: text.title ?? 'Dictogloss',
			targetCount: targets.length,
			matchCount,
			newCount: targets.length - matchCount,
			recommended: false
		});
	}
	if (rows.length === 0) return { empty: true, items: [], recommendedId: null };
	const best = pickRecommended(rows);
	for (const row of rows) row.recommended = best !== null && row.textId === best.textId;
	return { empty: false, items: rows, recommendedId: best?.textId ?? null };
}

export interface DictoglossPracticeView {
	textId: string;
	title: string;
	audioDataUrl: string | null;
	targetCount: number;
	consentLlm: boolean;
}

/** Vista previa a `?/compare`: sin targets, definiciones, ejemplos ni IDs de target. */
export async function getDictoglossPractice(actor: Actor, textId: string): Promise<DictoglossPracticeView> {
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	await promoteDictoglossNewItems(actor.userId);
	const found = validatedTexts().find((entry) => entry.text.id === textId);
	if (!found) throw new DictoglossError(404, 'not_found');
	const cats = await catalogs();
	const { targets, unresolved } = resolveTargets(found.text, cats);
	if (unresolved.length > 0 || targets.length === 0 || targets.length > 8) throw new DictoglossError(404, 'not_found');
	return {
		textId: found.text.id,
		title: found.text.title ?? 'Dictogloss',
		audioDataUrl: audioDataUrl(found.root, found.text),
		targetCount: targets.length,
		consentLlm: await hasLlmConsent(actor.userId)
	};
}

export interface DictoglossTargetView {
	targetId: string;
	kind: DictoglossTargetKind;
	label: string;
	status: 'used' | 'paraphrased' | 'missing' | 'unconfirmed';
	inRepertoire: boolean;
	newStatus: 'none' | 'pending' | 'confirmed' | 'declined';
	learnerItemId: string | null;
	confirmedAt: string | null;
}

export interface DictoglossAttemptView {
	attemptId: string;
	textId: string;
	comparisonStatus: 'unchecked' | 'pending' | 'ready' | 'failed';
	targets: DictoglossTargetView[];
	consentLlm: boolean;
}

async function attemptView(actor: Actor, attemptId: string): Promise<DictoglossAttemptView | null> {
	const attempt = await pool.query<{ id: string; text_id: string; comparison_status: 'unchecked' | 'pending' | 'ready' | 'failed' }>(
		`select id, text_id, comparison_status from learner.dictogloss_attempts where id=$1 and learner_id=$2`,
		[attemptId, actor.userId]
	);
	const row = attempt.rows[0];
	if (!row) return null;
	const found = validatedTexts().find((entry) => entry.text.id === row.text_id);
	const cats = await catalogs();
	const targets = found ? resolveTargets(found.text, cats).targets : [];
	const labels = new Map(targets.map((target) => [target.targetId, target]));
	const targetRows = await pool.query<{
		target_id: string; kind: string; status: string; in_repertoire: boolean; new_status: string;
		learner_item_id: string | null; confirmed_at: Date | null;
	}>(
		`select target_id, kind, status, in_repertoire, new_status, learner_item_id, confirmed_at
		   from learner.dictogloss_attempt_targets where attempt_id=$1 order by target_id`,
		[attemptId]
	);
	return {
		attemptId: row.id,
		textId: row.text_id,
		comparisonStatus: row.comparison_status,
		consentLlm: await hasLlmConsent(actor.userId),
		targets: targetRows.rows.map((target) => ({
			targetId: target.target_id,
			kind: target.kind === 'frame' ? 'frame' : 'sense',
			label: labels.get(target.target_id)?.label ?? target.target_id,
			status: target.status as DictoglossTargetView['status'],
			inRepertoire: target.in_repertoire,
			newStatus: target.new_status as DictoglossTargetView['newStatus'],
			learnerItemId: target.learner_item_id,
			confirmedAt: target.confirmed_at ? target.confirmed_at.toISOString() : null
		}))
	};
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface CompareDictoglossInput {
	attemptId: string;
	textId: string;
	reconstruction: string;
	notes?: string | null;
	listens: number;
	now?: Date;
}

/**
 * Compara la reconstrucción: detección determinista → IA de paráfrasis (solo
 * con `llm_transfer`) → FSRS solo repertorio → persiste intento/targets.
 * Devuelve `failed` (con intento guardado) si la IA falla; no reprograma nada.
 */
export async function compareDictogloss(
	actor: Actor,
	input: CompareDictoglossInput
): Promise<{ attempt: DictoglossAttemptView; error?: 'compare_failed' }> {
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	if (!UUID_RE.test(input.attemptId)) throw new DictoglossError(400, 'invalid_attempt');
	const reconstruction = input.reconstruction.trim();
	if (reconstruction.length === 0 || reconstruction.length > 5000) throw new DictoglossError(400, 'invalid_reconstruction');
	const notes = input.notes?.trim() ? input.notes.trim() : null;
	if (notes && notes.length > 2000) throw new DictoglossError(400, 'invalid_notes');
	const listens = Math.min(3, Math.max(1, Math.round(input.listens)));
	const found = validatedTexts().find((entry) => entry.text.id === input.textId);
	if (!found) throw new DictoglossError(404, 'not_found');
	const now = input.now ?? new Date();
	const existing = await pool.query<{ learner_id: string; comparison_status: string }>(
		`select learner_id, comparison_status from learner.dictogloss_attempts where id=$1`,
		[input.attemptId]
	);
	if (existing.rows[0]) {
		if (existing.rows[0].learner_id !== actor.userId) throw new DictoglossError(404, 'not_found');
		if (existing.rows[0].comparison_status === 'ready') {
			const view = await attemptView(actor, input.attemptId);
			if (view) return { attempt: view };
		}
	}
	const cats = await catalogs();
	const { targets, unresolved } = resolveTargets(found.text, cats);
	if (unresolved.length > 0 || targets.length === 0 || targets.length > 8) throw new DictoglossError(404, 'not_found');
	const items = await learnerItems(actor.userId);
	const itemBySense = new Map<string, LearnerItemRow>();
	for (const item of items) {
		if (item.senseId && item.retiredAt === null) itemBySense.set(item.senseId, item);
	}
	const detected = new Map<string, boolean>();
	for (const target of targets) {
		detected.set(target.targetId, target.kind === 'sense' ? detectPhaveLemma(reconstruction, target.lemma ?? target.label) : detectFrame(reconstruction, target.detect));
	}
	const undetected = targets.filter((target) => !detected.get(target.targetId));
	let comparisonStatus: DictoglossAttemptView['comparisonStatus'];
	const statusById = new Map<string, { status: 'used' | 'paraphrased' | 'missing' | 'unconfirmed'; evidence?: string | null }>();
	for (const target of targets) {
		if (detected.get(target.targetId)) statusById.set(target.targetId, { status: 'used' });
	}
	if (undetected.length > 0) {
		const ai = await generateDictoglossReview(actor.userId, {
			original: found.text.text,
			reconstruction,
			targets: undetected.map((target) => ({
				targetId: target.targetId, kind: target.kind, label: target.label,
				definition: target.definition, example: target.example ?? null
			}))
		});
		if (ai.status === 'not_authorized') {
			for (const target of undetected) statusById.set(target.targetId, { status: 'unconfirmed' });
			comparisonStatus = 'unchecked';
		} else if (ai.status !== 'ok') {
			await pool.query(
				`insert into learner.dictogloss_attempts (id, learner_id, text_id, reconstruction, notes, listens, comparison, comparison_status, created_at, updated_at)
				 values ($1,$2,$3,$4,$5,$6,'{}'::jsonb,'failed',now(),now())
				 on conflict (id) do update set reconstruction=excluded.reconstruction, notes=excluded.notes, listens=excluded.listens,
				   comparison='{}'::jsonb, comparison_status='failed', updated_at=now()
				 where learner.dictogloss_attempts.learner_id=$2`,
				[input.attemptId, actor.userId, input.textId, reconstruction, notes, listens]
			);
			await pool.query('delete from learner.dictogloss_attempt_targets where attempt_id=$1', [input.attemptId]);
			const view = await attemptView(actor, input.attemptId);
			if (view) return { attempt: view, error: 'compare_failed' };
			throw new DictoglossError(500, 'compare_failed');
		} else {
			for (const target of undetected) statusById.set(target.targetId, { status: 'unconfirmed' });
			for (const entry of ai.output.targets) statusById.set(entry.targetId, { status: entry.status, evidence: entry.evidence ?? null });
			comparisonStatus = 'ready';
		}
	} else {
		comparisonStatus = 'ready';
	}

	// FSRS/Attempt/ReviewLog: solo targets del repertorio; si la IA falló no
	// se llegó aquí. Sin IA (unchecked) solo se reprograman los `used`
	// deterministas; nunca se inventan paraphrased/missing.
	for (const target of targets) {
		const item = itemBySense.get(target.senseId);
		const status = statusById.get(target.targetId)?.status;
		if (!item || !isRecognized(item.mastery) || !status) continue;
		if (comparisonStatus === 'unchecked' && status !== 'used') continue;
		try {
			// Used → producción good; Missing → producción again; Paraphrased
			// NO es producción (RN-06): se registra como reconocimiento receptivo
			// hard (no avanza estado ni toca la pista productiva).
			const paraphrased = status === 'paraphrased';
			// production solo desde produced_cued+; desde recognized, cued_recall.
			const productiveFamily = item.mastery === 'recognized' ? 'cued_recall' : 'production';
			await getLearner().recordAttempt(actor.userId, {
				attemptId: randomUUID(),
				learnerItemId: item.id,
				activityType: 'dictogloss',
				family: paraphrased ? 'recognition' : productiveFamily,
				examPart: 'L2',
				subskillCodes: ['L2.SPECIFIC'],
				verb: paraphrased ? 'paraphrase' : 'reconstruct',
				response: { targetId: target.targetId, status },
				occurredAt: now,
				result:
					status === 'used'
						? { correct: true }
						: paraphrased
							? { correct: true, minorErrorAccepted: true }
							: { correct: false }
			});
		} catch {
			throw new DictoglossError(500, 'fsrs_failed');
		}
	}

	const summary = {
		mode: comparisonStatus === 'ready' ? 'ai' : 'partial',
		targets: targets.map((target) => ({ targetId: target.targetId, status: statusById.get(target.targetId)?.status ?? 'unconfirmed' }))
	};
	await pool.query(
		`insert into learner.dictogloss_attempts (id, learner_id, text_id, reconstruction, notes, listens, comparison, comparison_status, created_at, updated_at)
		 values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,now(),now())
		 on conflict (id) do update set reconstruction=excluded.reconstruction, notes=excluded.notes, listens=excluded.listens,
		   comparison=excluded.comparison, comparison_status=excluded.comparison_status, updated_at=now()
		 where learner.dictogloss_attempts.learner_id=$2`,
		[input.attemptId, actor.userId, input.textId, reconstruction, notes, listens, JSON.stringify(summary), comparisonStatus]
	);
	await pool.query('delete from learner.dictogloss_attempt_targets where attempt_id=$1', [input.attemptId]);
	for (const target of targets) {
		const entry = statusById.get(target.targetId);
		const status = entry?.status ?? 'unconfirmed';
		const item = itemBySense.get(target.senseId);
		const inRepertoire = Boolean(item && isRecognized(item.mastery));
		const known = status === 'used' || status === 'paraphrased' || status === 'missing';
		const newStatus = !inRepertoire && known ? 'pending' : 'none';
		await pool.query(
			`insert into learner.dictogloss_attempt_targets
			   (attempt_id, learner_id, target_id, kind, status, in_repertoire, new_status, learner_item_id, evidence)
			 values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			[
				input.attemptId, actor.userId, target.targetId, target.kind, status, inRepertoire,
				newStatus, inRepertoire && item ? item.id : null, entry?.evidence ?? null
			]
		);
	}
	const view = await attemptView(actor, input.attemptId);
	if (!view) throw new DictoglossError(500, 'attempt_unavailable');
	return view.comparisonStatus === 'failed' ? { attempt: view, error: 'compare_failed' } : { attempt: view };
}

/** RN-01 global (compartido con núcleo/H-809): nuevos introducidos hoy (UTC).
 * Cuenta LearnerItem creados hoy (todas las vías, incl. pending cap) y los
 * New de dictogloss promovidos hoy que se crearon antes. Tope configurable en
 * el perfil, con máximo 10; default 10. */
export async function dictoglossNewCounts(learnerId: string, now: Date = new Date()): Promise<{
	globalCap: number;
	globalUsed: number;
	dictoglossUsed: number;
	dictoglossCap: number;
}> {
	const profile = await pool.query<{ new_items_per_day: number | null; session_target_minutes: number | null }>(
		`select new_items_per_day, session_target_minutes from learner.profiles where learner_id=$1`,
		[learnerId]
	);
	// Tope efectivo RN-01 del perfil/plan (H-201 effectiveMaxNew): newItemsPerDay
	// (default 10) acotado por T: 10 si T>=15, 6 si T<15.
	const configured = profile.rows[0]?.new_items_per_day ?? 10;
	const targetMinutes = profile.rows[0]?.session_target_minutes ?? 18;
	const globalCap = Math.max(0, Math.min(configured, targetMinutes >= 15 ? 10 : 6));
	const day = now.toISOString().slice(0, 10);
	const counts = await pool.query<{ global_used: number; dict_used: number }>(
		`select
		   count(*) filter (where li.created_at::date = $2::date
		     or li.promoted_at::date = $2::date)::int as global_used,
		   count(*) filter (where li.origin='dictogloss' and (li.created_at::date = $2::date
		     or li.promoted_at::date = $2::date))::int as dict_used
		 from learner.learner_items li where li.learner_id=$1`,
		[learnerId, day]
	);
	return {
		globalCap,
		globalUsed: counts.rows[0]?.global_used ?? 0,
		dictoglossUsed: counts.rows[0]?.dict_used ?? 0,
		dictoglossCap: DICTOGLOSS_NEW_PER_DAY
	};
}

export interface DictoglossNewResult {
	attempt: DictoglossAttemptView;
	pendingCap: boolean;
}

/** `?/confirm-new`: confirmación propia; idempotente; reutiliza ítem; tope diario. */
export async function confirmDictoglossNew(
	actor: Actor,
	input: { attemptId: string; targetId: string; now?: Date }
): Promise<DictoglossNewResult> {
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	if (!UUID_RE.test(input.attemptId)) throw new DictoglossError(400, 'invalid_attempt');
	const attempt = await pool.query<{ id: string; comparison_status: string }>(
		`select id, comparison_status from learner.dictogloss_attempts where id=$1 and learner_id=$2`,
		[input.attemptId, actor.userId]
	);
	if (!attempt.rows[0] || attempt.rows[0].comparison_status === 'failed') throw new DictoglossError(404, 'not_found');
	const target = await pool.query<{ target_id: string; kind: string; status: string; new_status: string; learner_item_id: string | null }>(
		`select target_id, kind, status, new_status, learner_item_id from learner.dictogloss_attempt_targets
		  where attempt_id=$1 and target_id=$2`,
		[input.attemptId, input.targetId]
	);
	const row = target.rows[0];
	if (!row) throw new DictoglossError(404, 'not_found');
	if (row.new_status === 'confirmed') {
		const view = await attemptView(actor, input.attemptId);
		if (!view) throw new DictoglossError(404, 'not_found');
		return { attempt: view, pendingCap: false };
	}
	if (row.new_status === 'declined') throw new DictoglossError(409, 'already_declined');
	if (row.new_status !== 'pending' || row.status === 'unconfirmed') throw new DictoglossError(409, 'not_new');
	const attemptText = await attemptTextId(input.attemptId);
	const found = validatedTexts().find((entry) => entry.text.id === attemptText);
	if (!found) throw new DictoglossError(404, 'not_found');
	const cats = await catalogs();
	const resolved = resolveTargets(found.text, cats).targets.find((entry) => entry.targetId === input.targetId);
	if (!resolved) throw new DictoglossError(404, 'not_found');
	const items = await learnerItems(actor.userId);
	let item = itemForSense(items, resolved.senseId);
	let pendingCap = false;
	if (!item) {
		const now = input.now ?? new Date();
		// RN-01 global compartido (núcleo/H-809/dictogloss) + máximo 5 de dictogloss.
		const counts = await dictoglossNewCounts(actor.userId, now);
		pendingCap = counts.globalUsed >= counts.globalCap || counts.dictoglossUsed >= counts.dictoglossCap;
		const id = randomUUID();
		const card = JSON.stringify(await newFsrsCard(now, { enableFuzz: false }));
		// New confirmado: se crea captured con dos pistas (sin ReviewLog/Attempt
		// antes del repaso). Si el tope de nuevos de dictogloss (5/día, misma
		// política H-809) está lleno, se guarda en first_encounter_pending con
		// pending_for = mañana UTC; promoteDictoglossNewItems lo promueve a
		// noticed cuando toca (no se pierde la confirmación). Sin tope se
		// promueve en la siguiente carga de Practice/índice.
		await pool.query(
			`insert into learner.learner_items
			   (id, learner_id, sense_id, mastery_state, receptive_fsrs, productive_fsrs, origin, version, created_at, updated_at)
			 values ($1,$2,$3,'captured',$4::jsonb,$4::jsonb,'dictogloss',1,now(),now())`,
			[id, actor.userId, resolved.senseId, card]
		);
		if (pendingCap) {
			const pendingFor = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
			await pool.query(
				`insert into learner.first_encounter_pending (learner_item_id, learner_id, attempt_id, pending_for, created_at)
				 values ($1,$2,$3,$4,now()) on conflict (learner_item_id) do nothing`,
				[id, actor.userId, input.attemptId, pendingFor]
			);
		}
		item = { id, senseId: resolved.senseId, mastery: 'captured', retiredAt: null };
	}
	await pool.query(
		`update learner.dictogloss_attempt_targets
		    set new_status='confirmed', learner_item_id=$3, confirmed_at=now()
		  where attempt_id=$1 and target_id=$2`,
		[input.attemptId, input.targetId, item.id]
	);
	const view = await attemptView(actor, input.attemptId);
	if (!view) throw new DictoglossError(500, 'attempt_unavailable');
	return { attempt: view, pendingCap };
}

async function attemptTextId(attemptId: string): Promise<string | null> {
	const rows = await pool.query<{ text_id: string }>(`select text_id from learner.dictogloss_attempts where id=$1`, [attemptId]);
	return rows.rows[0]?.text_id ?? null;
}

/** `?/decline-new`: Not now; no crea ítem; idempotente. */
export async function declineDictoglossNew(
	actor: Actor,
	input: { attemptId: string; targetId: string }
): Promise<DictoglossAttemptView> {
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	if (!UUID_RE.test(input.attemptId)) throw new DictoglossError(400, 'invalid_attempt');
	const attempt = await pool.query<{ id: string }>(
		`select id from learner.dictogloss_attempts where id=$1 and learner_id=$2`,
		[input.attemptId, actor.userId]
	);
	if (!attempt.rows[0]) throw new DictoglossError(404, 'not_found');
	const target = await pool.query<{ new_status: string }>(
		`select new_status from learner.dictogloss_attempt_targets where attempt_id=$1 and target_id=$2`,
		[input.attemptId, input.targetId]
	);
	const row = target.rows[0];
	if (!row) throw new DictoglossError(404, 'not_found');
	if (row.new_status === 'confirmed') throw new DictoglossError(409, 'already_confirmed');
	if (row.new_status === 'pending') {
		await pool.query(
			`update learner.dictogloss_attempt_targets set new_status='declined' where attempt_id=$1 and target_id=$2`,
			[input.attemptId, input.targetId]
		);
	}
	const view = await attemptView(actor, input.attemptId);
	if (!view) throw new DictoglossError(404, 'not_found');
	return view;
}

/** Helper para la ruta: actor desde RequestEvent (no expone datos del banco). */
export async function requireDictoglossActor(event: Parameters<typeof getActor>[0]): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw new DictoglossError(401, 'unauthorized');
	if (actor.role !== 'learner') throw new DictoglossError(403, 'forbidden');
	return actor;
}

/**
 * H-802 · RN-01/pending cap: promueve a `noticed` los New confirmados que
 * están `captured` cuando ya no están pendientes del tope diario. Los que
 * tienen fila en `first_encounter_pending` esperan a `pending_for` (mañana
 * UTC); los demás se promueven en la siguiente carga de Practice/índice. Se
 * conservan las dos pistas FSRS; no hay Attempt/ReviewLog antes del repaso.
 */
export async function promoteDictoglossNewItems(learnerId: string, now: Date = new Date()): Promise<number> {
	const today = now.toISOString().slice(0, 10);
	const rows = await pool.query<{ id: string; pending_for: string | null }>(
		`select li.id, fep.pending_for::text as pending_for
		   from learner.learner_items li
		   join learner.dictogloss_attempt_targets t on t.learner_item_id = li.id
		   join learner.dictogloss_attempts a on a.id = t.attempt_id
		   left join learner.first_encounter_pending fep on fep.learner_item_id = li.id
		  where a.learner_id = $1 and li.origin = 'dictogloss' and li.mastery_state = 'captured'
		    and t.new_status = 'confirmed' and t.confirmed_at is not null
		  order by fep.pending_for nulls first, li.created_at, li.id`,
		[learnerId]
	);
	// RN-01: como máximo 5 promociones de dictogloss al día (misma política
	// H-809/5/día; este cupo es solo de los New de H-802). Los sobrantes
	// conservan su fila en first_encounter_pending (pending_for) y se
	// promueven en días siguientes; no choca con H-201 porque la promoción
	// H-207/H-304 filtra origin='capture'/core y estas filas son de ítems
	// origin='dictogloss'.
	const counts = await dictoglossNewCounts(learnerId, now);
	const dailyBudget = Math.max(0, Math.min(
		counts.dictoglossCap - counts.dictoglossUsed,
		counts.globalCap - counts.globalUsed
	));
	let promoted = 0;
	for (const row of rows.rows) {
		if (promoted >= dailyBudget) break;
		if (row.pending_for !== null && row.pending_for > today) continue;
		// Misma forma que H-304: captured→noticed con tarjeta receptiva revisada
		// good (sin Attempt/ReviewLog; la productiva no se toca). La promoción del
		// primer encuentro H-304 sigue siendo para origin capture/core; aquí solo
		// se promueven ítems origin='dictogloss'.
		const receptive = JSON.stringify(
			await reviewFsrsCard(await newFsrsCard(now, { enableFuzz: false }), 'good', now, { enableFuzz: false })
		);
		await pool.query(
			`update learner.learner_items set mastery_state='noticed', receptive_fsrs=$3::jsonb, promoted_at=now(), updated_at=now()
			  where id=$1 and learner_id=$2 and mastery_state='captured'`,
			[row.id, learnerId, receptive]
		);
		await pool.query(`delete from learner.first_encounter_pending where learner_item_id=$1`, [row.id]);
		promoted += 1;
	}
	return promoted;
}
