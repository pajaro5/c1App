/**
 * H-811 / CU-66 · Libreta de recomendaciones (punto 61).
 *
 * Guarda feedback ya generado (sin llamadas IA, prompts, ledger, worker ni
 * outbox) en `learner.notebook_entries` / `notebook_occurrences`; agrupa por
 * `dedupe_key = sha256(skill|group_key)`; borra de verdad + tombstone hash;
 * backfill idempotente de fuentes persistidas. La UI y las acciones viven en
 * `/app/notebook`; este servicio es la única puerta a las tablas.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from './db/client';
import { getContent } from './content';
import { confirmErrorReview, listErrorReviews, type ErrorReviewRow } from './error-review';

export const NOTEBOOK_SKILLS = ['writing', 'listening', 'reading', 'speaking', 'use_of_english'] as const;
export type NotebookSkill = (typeof NOTEBOOK_SKILLS)[number];
export const NOTEBOOK_SOURCE_KINDS = [
	'writing_evaluation',
	'error_review',
	'listening_feedback',
	'reading_meaning',
	'reading_p8',
	'uoe_error',
	'speaking_practice',
	'speaking_evaluation'
] as const;
export type NotebookSourceKind = (typeof NOTEBOOK_SOURCE_KINDS)[number];
export type NotebookYouKind = 'wrote' | 'said' | 'chose';
export type NotebookReviewKind = 'error' | 'meaning';

export const NOTEBOOK_LIMITS = {
	recommendation: 500,
	example: 300,
	youText: 300,
	youTextSpeaking: 200,
	label: 80,
	sourceRef: 120,
	href: 300,
	entries: 500
} as const;

export interface NotebookIngestEntry {
	skill: NotebookSkill;
	sourceKind: NotebookSourceKind;
	sourceRef: string;
	sourceHref: string;
	sourceLabel: string;
	youKind: NotebookYouKind;
	youText?: string | null;
	occurredAt: Date;
	recommendation: string;
	example?: string | null;
	groupKey?: string | null;
	lowConfidence?: boolean;
	reviewKind?: NotebookReviewKind | null;
	reviewRef?: string | null;
}

export interface NotebookOccurrenceView {
	id: string;
	sourceKind: NotebookSourceKind;
	sourceRef: string;
	sourceHref: string;
	sourceLabel: string;
	youKind: NotebookYouKind;
	youText: string | null;
	occurredAt: string;
}

export interface NotebookEntryView {
	id: string;
	skill: NotebookSkill;
	recommendation: string;
	example: string | null;
	aiGenerated: boolean;
	lowConfidence: boolean;
	learnedAt: string | null;
	reportedAt: string | null;
	reviewKind: NotebookReviewKind | null;
	reviewRef: string | null;
	inReview: boolean;
	canAddReview: boolean;
	reviewUnavailableReason: 'generic' | 'error_unavailable' | 'meaning_unavailable' | 'low_confidence' | null;
	createdAt: string;
	updatedAt: string;
	occurrences: NotebookOccurrenceView[];
	count: number;
}

export interface NotebookRecordCounts {
	entriesInserted: number;
	occurrencesAdded: number;
	skipped: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isNotebookId(value: unknown): value is string {
	return typeof value === 'string' && UUID_RE.test(value);
}

export function clipText(value: unknown, max: number): string {
	if (typeof value !== 'string') return '';
	const clean = value.replace(/\s+/g, ' ').trim();
	return clean.length > max ? clean.slice(0, max).trimEnd() : clean;
}

/** Normaliza solo para agrupar/buscar; el texto mostrado conserva su forma. */
export function normalizeRecommendation(value: string): string {
	return value
		.toLowerCase()
		.replace(/[’]/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/[.!?;:,…]+$/u, '')
		.trim();
}

export function notebookDedupeKey(skill: NotebookSkill, groupKey: string): string {
	return createHash('sha256').update(`${skill}|${groupKey}`).digest('hex');
}

export function safeInternalHref(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const href = value.trim();
	if (href.length === 0 || href.length > NOTEBOOK_LIMITS.href) return null;
	if (!href.startsWith('/app/') || href.startsWith('//') || href.includes('..')) return null;
	return href;
}

function parseDate(value: unknown): Date | null {
	if (value instanceof Date && Number.isFinite(value.getTime())) return value;
	if (typeof value === 'string' || typeof value === 'number') {
		const parsed = new Date(value);
		if (Number.isFinite(parsed.getTime())) return parsed;
	}
	return null;
}

function normalizeIngest(raw: NotebookIngestEntry): {
	entry: {
		skill: NotebookSkill;
		dedupeKey: string;
		recommendation: string;
		example: string | null;
		lowConfidence: boolean;
		reviewKind: NotebookReviewKind | null;
		reviewRef: string | null;
	};
	occurrence: {
		sourceKind: NotebookSourceKind;
		sourceRef: string;
		sourceHref: string;
		sourceLabel: string;
		youKind: NotebookYouKind;
		youText: string | null;
		occurredAt: Date;
	};
} | null {
	if (!NOTEBOOK_SKILLS.includes(raw.skill)) return null;
	if (!NOTEBOOK_SOURCE_KINDS.includes(raw.sourceKind)) return null;
	const recommendation = clipText(raw.recommendation, NOTEBOOK_LIMITS.recommendation);
	const sourceRef = clipText(raw.sourceRef, NOTEBOOK_LIMITS.sourceRef);
	const sourceHref = safeInternalHref(raw.sourceHref);
	const sourceLabel = clipText(raw.sourceLabel, NOTEBOOK_LIMITS.label) || 'Feedback';
	if (!recommendation || !sourceRef || !sourceHref) return null;
	const occurredAt = parseDate(raw.occurredAt);
	if (!occurredAt) return null;
	const youKind: NotebookYouKind =
		raw.youKind === 'said' || raw.youKind === 'chose' ? raw.youKind : 'wrote';
	const youText = clipText(
		raw.youText ?? '',
		raw.skill === 'speaking' ? NOTEBOOK_LIMITS.youTextSpeaking : NOTEBOOK_LIMITS.youText
	);
	const example = clipText(raw.example ?? '', NOTEBOOK_LIMITS.example) || null;
	const groupKey = (raw.groupKey ?? '').trim() || normalizeRecommendation(recommendation);
	const reviewKind =
		raw.reviewKind === 'error' || raw.reviewKind === 'meaning' ? raw.reviewKind : null;
	const reviewRef = reviewKind && raw.reviewRef ? clipText(raw.reviewRef, 120) : null;
	return {
		entry: {
			skill: raw.skill,
			dedupeKey: notebookDedupeKey(raw.skill, groupKey),
			recommendation,
			example,
			lowConfidence: raw.lowConfidence === true,
			reviewKind: reviewRef ? reviewKind : null,
			reviewRef: reviewRef || null
		},
		occurrence: {
			sourceKind: raw.sourceKind,
			sourceRef,
			sourceHref,
			sourceLabel,
			youKind,
			youText: youText || null,
			occurredAt
		}
	};
}

/**
 * Ingesta idempotente. Respeta tombstones (no resucita), agrupa por dedupe_key
 * y añade ocurrencias únicas. Un fallo de validación de una entrada no tumba
 * el lote; el llamante decide si es fail-open.
 */
export async function recordNotebookEntries(
	learnerId: string,
	entries: readonly NotebookIngestEntry[]
): Promise<NotebookRecordCounts> {
	const counts: NotebookRecordCounts = { entriesInserted: 0, occurrencesAdded: 0, skipped: 0 };
	if (!isNotebookId(learnerId) || entries.length === 0) return counts;
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		for (const raw of entries) {
			const normalized = normalizeIngest(raw);
			if (!normalized) {
				counts.skipped += 1;
				continue;
			}
			const { entry, occurrence } = normalized;
			const tomb = await client.query(
				'select 1 from learner.notebook_tombstones where learner_id=$1 and dedupe_hash=$2 limit 1',
				[learnerId, entry.dedupeKey]
			);
			if (tomb.rows.length > 0) {
				counts.skipped += 1;
				continue;
			}
			const existing = await client.query<{ id: string }>(
				'select id from learner.notebook_entries where learner_id=$1 and dedupe_key=$2 limit 1',
				[learnerId, entry.dedupeKey]
			);
			let entryId: string;
			if (existing.rows[0]) {
				entryId = existing.rows[0].id;
				await client.query(
					`update learner.notebook_entries
					    set low_confidence = low_confidence or $3,
					        example = coalesce(example, $4),
					        review_kind = coalesce(review_kind, $5),
					        review_ref = coalesce(review_ref, $6),
					        updated_at = now()
					  where id=$1 and learner_id=$2`,
					[entryId, learnerId, entry.lowConfidence, entry.example, entry.reviewKind, entry.reviewRef]
				);
			} else {
				entryId = randomUUID();
				await client.query(
					`insert into learner.notebook_entries
					 (id, learner_id, skill, dedupe_key, recommendation, example, low_confidence, review_kind, review_ref)
					 values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
					[
						entryId,
						learnerId,
						entry.skill,
						entry.dedupeKey,
						entry.recommendation,
						entry.example,
						entry.lowConfidence,
						entry.reviewKind,
						entry.reviewRef
					]
				);
				counts.entriesInserted += 1;
			}
			const inserted = await client.query(
				`insert into learner.notebook_occurrences
				 (id, entry_id, learner_id, source_kind, source_ref, source_href, source_label, you_kind, you_text, occurred_at)
				 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
				 on conflict (entry_id, source_kind, source_ref) do nothing
				 returning id`,
				[
					randomUUID(),
					entryId,
					learnerId,
					occurrence.sourceKind,
					occurrence.sourceRef,
					occurrence.sourceHref,
					occurrence.sourceLabel,
					occurrence.youKind,
					occurrence.youText,
					occurrence.occurredAt
				]
			);
			if (inserted.rows.length > 0) counts.occurrencesAdded += 1;
			else counts.skipped += 1;
		}
		await client.query('COMMIT');
	} catch (caught) {
		await client.query('ROLLBACK').catch(() => undefined);
		throw caught;
	} finally {
		client.release();
	}
	return counts;
}

interface EntryRow {
	id: string;
	learner_id: string;
	dedupe_key: string;
	skill: NotebookSkill;
	recommendation: string;
	example: string | null;
	ai_generated: boolean;
	low_confidence: boolean;
	learned_at: Date | null;
	reported_at: Date | null;
	review_kind: NotebookReviewKind | null;
	review_ref: string | null;
	created_at: Date;
	updated_at: Date;
}
interface OccurrenceRow {
	id: string;
	entry_id: string;
	source_kind: NotebookSourceKind;
	source_ref: string;
	source_href: string;
	source_label: string;
	you_kind: NotebookYouKind;
	you_text: string | null;
	occurred_at: Date;
}

function iso(value: Date | null): string | null {
	return value ? value.toISOString() : null;
}

async function captureReviewMap(
	learnerId: string,
	entries: readonly EntryRow[]
): Promise<Map<string, { reviewChoice: string | null; meaningStatus: string; gloss: string | null }>> {
	const ids = entries
		.filter((entry) => entry.review_kind === 'meaning' && entry.review_ref)
		.map((entry) => entry.review_ref as string);
	const map = new Map<string, { reviewChoice: string | null; meaningStatus: string; gloss: string | null }>();
	if (ids.length === 0) return map;
	const rows = await pool.query<{
		id: string;
		review_choice: string | null;
		meaning_status: string;
		gloss: string | null;
	}>(
		`select id, review_choice, meaning_status, gloss from content.captures
		  where learner_id=$1 and id = any($2::uuid[])`,
		[learnerId, ids]
	);
	for (const row of rows.rows) {
		map.set(row.id, {
			reviewChoice: row.review_choice,
			meaningStatus: row.meaning_status,
			gloss: row.gloss
		});
	}
	return map;
}

function reviewFlags(
	entry: EntryRow,
	capture: { reviewChoice: string | null; meaningStatus: string; gloss: string | null } | undefined,
	errorReview?: ErrorReviewRow
): Pick<NotebookEntryView, 'inReview' | 'canAddReview' | 'reviewUnavailableReason'> {
	if (entry.review_kind === 'meaning') {
		if (!capture || capture.meaningStatus !== 'verified' || !capture.gloss) {
			return { inReview: false, canAddReview: false, reviewUnavailableReason: 'meaning_unavailable' };
		}
		if (capture.reviewChoice === 'review') {
			return { inReview: true, canAddReview: false, reviewUnavailableReason: null };
		}
		if (entry.low_confidence || capture.reviewChoice === 'skip') {
			return { inReview: false, canAddReview: false, reviewUnavailableReason: 'meaning_unavailable' };
		}
		return { inReview: false, canAddReview: true, reviewUnavailableReason: null };
	}
	if (entry.review_kind === 'error') {
		// H-809/48 (post-merge): el estado real vive en `learner.error_reviews`.
		// Confirmado/pending_cap → In review; propuesto → Add to review; el resto
		// (descartado/reportado/ausente) no se puede añadir.
		if (!errorReview) {
			return { inReview: false, canAddReview: false, reviewUnavailableReason: 'error_unavailable' };
		}
		if (errorReview.status === 'confirmed' || errorReview.status === 'pending_cap') {
			return { inReview: true, canAddReview: false, reviewUnavailableReason: null };
		}
		if (errorReview.status === 'proposed' && !entry.low_confidence) {
			return { inReview: false, canAddReview: true, reviewUnavailableReason: null };
		}
		return { inReview: false, canAddReview: false, reviewUnavailableReason: 'error_unavailable' };
	}
	return { inReview: false, canAddReview: false, reviewUnavailableReason: 'generic' };
}

/** Lista activa (más recientes primero, hasta 500); sin N+1. */
export async function listNotebookEntries(learnerId: string): Promise<NotebookEntryView[]> {
	if (!isNotebookId(learnerId)) return [];
	const entries = await pool.query<EntryRow>(
		`select id, skill, recommendation, example, ai_generated, low_confidence,
		        learned_at, reported_at, review_kind, review_ref, created_at, updated_at
		   from learner.notebook_entries
		  where learner_id=$1
		  order by updated_at desc, created_at desc
		  limit $2`,
		[learnerId, NOTEBOOK_LIMITS.entries]
	);
	if (entries.rows.length === 0) return [];
	const ids = entries.rows.map((entry) => entry.id);
	const occurrences = await pool.query<OccurrenceRow>(
		`select id, entry_id, source_kind, source_ref, source_href, source_label,
		        you_kind, you_text, occurred_at
		   from learner.notebook_occurrences
		  where learner_id=$1 and entry_id = any($2::uuid[])
		  order by occurred_at desc, created_at desc`,
		[learnerId, ids]
	);
	const byEntry = new Map<string, OccurrenceRow[]>();
	for (const row of occurrences.rows) {
		const list = byEntry.get(row.entry_id) ?? [];
		list.push(row);
		byEntry.set(row.entry_id, list);
	}
	const captureMap = await captureReviewMap(learnerId, entries.rows);
	let errorMap = new Map<string, ErrorReviewRow>();
	if (entries.rows.some((entry) => entry.review_kind === 'error')) {
		try {
			const errorRows = await listErrorReviews(learnerId);
			errorMap = new Map(errorRows.map((row) => [row.id, row]));
		} catch {
			// fail-open: si 48 no está disponible, las entradas de error quedan
			// como no disponibles (no rompen la Libreta).
			errorMap = new Map();
		}
	}
	return entries.rows.map((entry) => {
		const flags = reviewFlags(
			entry,
			entry.review_ref ? captureMap.get(entry.review_ref) : undefined,
			entry.review_ref ? errorMap.get(entry.review_ref) : undefined
		);
		const occ = (byEntry.get(entry.id) ?? []).map((row) => ({
			id: row.id,
			sourceKind: row.source_kind,
			sourceRef: row.source_ref,
			sourceHref: row.source_href,
			sourceLabel: row.source_label,
			youKind: row.you_kind,
			youText: row.you_text,
			occurredAt: row.occurred_at.toISOString()
		}));
		return {
			id: entry.id,
			skill: entry.skill,
			recommendation: entry.recommendation,
			example: entry.example,
			aiGenerated: entry.ai_generated,
			lowConfidence: entry.low_confidence,
			learnedAt: iso(entry.learned_at),
			reportedAt: iso(entry.reported_at),
			reviewKind: entry.review_kind,
			reviewRef: entry.review_ref,
			...flags,
			createdAt: entry.created_at.toISOString(),
			updatedAt: entry.updated_at.toISOString(),
			occurrences: occ,
			count: occ.length
		};
	});
}

export async function setNotebookLearned(
	learnerId: string,
	entryId: string,
	learned: boolean
): Promise<boolean> {
	if (!isNotebookId(learnerId) || !isNotebookId(entryId)) return false;
	const result = await pool.query(
		`update learner.notebook_entries
		    set learned_at = ${learned ? 'now()' : 'null'}, updated_at = now()
		  where id=$1 and learner_id=$2
		  returning id`,
		[entryId, learnerId]
	);
	return (result.rowCount ?? 0) > 0;
}

export async function setNotebookReported(learnerId: string, entryId: string): Promise<boolean> {
	if (!isNotebookId(learnerId) || !isNotebookId(entryId)) return false;
	const result = await pool.query(
		`update learner.notebook_entries
		    set reported_at = coalesce(reported_at, now()), updated_at = now()
		  where id=$1 and learner_id=$2
		  returning id`,
		[entryId, learnerId]
	);
	return (result.rowCount ?? 0) > 0;
}

/**
 * Add to review: meaning vía H-51/55 (captura verified con glosa; Review/Don't
 * review); nunca crea ítem desde aquí para errores (H-809/48 ausente).
 */
export async function addNotebookEntryToReview(
	learnerId: string,
	entryId: string
): Promise<
	| { status: 'in_review' }
	| { status: 'unavailable'; reason: 'not_found' | 'error_unavailable' | 'meaning_unavailable' | 'generic' }
	| { status: 'already' }
> {
	if (!isNotebookId(learnerId) || !isNotebookId(entryId)) return { status: 'unavailable', reason: 'not_found' };
	const row = await pool.query<EntryRow>(
		`select id, learner_id, dedupe_key, skill, recommendation, example, ai_generated, low_confidence,
		        learned_at, reported_at, review_kind, review_ref, created_at, updated_at
		   from learner.notebook_entries where id=$1 and learner_id=$2 limit 1`,
		[entryId, learnerId]
	);
	const entry = row.rows[0];
	if (!entry) return { status: 'unavailable', reason: 'not_found' };
	if (entry.review_kind === 'error') {
		if (!entry.review_ref || entry.low_confidence || !isNotebookId(entry.review_ref)) {
			return { status: 'unavailable', reason: 'error_unavailable' };
		}
		try {
			// H-809/48: confirma el candidato existente (crea el LearnerItem
			// privado y su ítem de repaso con el tope/dedupe de 48); la Libreta
			// no escribe en 48 ni crea ítems por su cuenta.
			const confirmed = await confirmErrorReview(learnerId, entry.review_ref);
			if (!confirmed.ok) return { status: 'unavailable', reason: 'error_unavailable' };
			return { status: 'in_review' };
		} catch {
			return { status: 'unavailable', reason: 'error_unavailable' };
		}
	}
	if (entry.review_kind !== 'meaning' || !entry.review_ref) {
		return { status: 'unavailable', reason: 'generic' };
	}
	const cap = await pool.query<{ review_choice: string | null; meaning_status: string; gloss: string | null }>(
		'select review_choice, meaning_status, gloss from content.captures where id=$1 and learner_id=$2 limit 1',
		[entry.review_ref, learnerId]
	);
	const capture = cap.rows[0];
	if (!capture || capture.meaning_status !== 'verified' || !capture.gloss) {
		return { status: 'unavailable', reason: 'meaning_unavailable' };
	}
	if (capture.review_choice === 'review') return { status: 'in_review' };
	if (entry.low_confidence || capture.review_choice === 'skip') {
		return { status: 'unavailable', reason: 'meaning_unavailable' };
	}
	const content = getContent() as unknown as {
		captures?: {
			setCaptureReviewChoice?: (
				learnerId: string,
				captureId: string,
				choice: 'review' | 'skip'
			) => Promise<{ ok: boolean }>;
		};
	};
	const outcome = await content.captures?.setCaptureReviewChoice?.(learnerId, entry.review_ref, 'review');
	if (!outcome?.ok) return { status: 'unavailable', reason: 'meaning_unavailable' };
	return { status: 'in_review' };
}

export async function deleteNotebookEntry(
	learnerId: string,
	entryId: string
): Promise<{ status: 'deleted'; wasInReview: boolean } | { status: 'not_found' }> {
	if (!isNotebookId(learnerId) || !isNotebookId(entryId)) return { status: 'not_found' };
	const entryRows = await pool.query<EntryRow>(
		`select id, learner_id, dedupe_key, skill, recommendation, example, ai_generated, low_confidence,
		        learned_at, reported_at, review_kind, review_ref, created_at, updated_at
		   from learner.notebook_entries where id=$1 and learner_id=$2 limit 1`,
		[entryId, learnerId]
	);
	const entry = entryRows.rows[0];
	if (!entry) return { status: 'not_found' };
	const captureMap = await captureReviewMap(learnerId, [entry]);
	let errorRow: ErrorReviewRow | undefined;
	if (entry.review_kind === 'error' && entry.review_ref) {
		try {
			const errorRows = await listErrorReviews(learnerId);
			errorRow = errorRows.find((row) => row.id === entry.review_ref);
		} catch {
			errorRow = undefined;
		}
	}
	const flags = reviewFlags(entry, entry.review_ref ? captureMap.get(entry.review_ref) : undefined, errorRow);
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		// Tombstone hash = dedupe_key: impide que backfill/forward resuciten.
		await client.query(
			`insert into learner.notebook_tombstones (learner_id, dedupe_hash)
			 values ($1,$2) on conflict (learner_id, dedupe_hash) do update set deleted_at = now()`,
			[learnerId, entry.dedupe_key ?? '']
		);
		await client.query('delete from learner.notebook_entries where id=$1 and learner_id=$2', [
			entryId,
			learnerId
		]);
		await client.query('COMMIT');
	} catch (caught) {
		await client.query('ROLLBACK').catch(() => undefined);
		throw caught;
	} finally {
		client.release();
	}
	return { status: 'deleted', wasInReview: flags.inReview };
}

// ---------------------------------------------------------------------------
// Adaptadores de fuentes / backfill
// ---------------------------------------------------------------------------

interface EvaluationRow {
	id: string;
	origin?: 'placement' | 'weekly' | 'practice';
	learner_id: string;
	kind: string;
	task_ref: string | null;
	status: string;
	output: Record<string, unknown> | null;
	low_confidence: boolean | null;
	completed_at: Date | null;
	created_at: Date;
}

/** Writing H-411/H-503/H-411-inicial: un improvement = una ocurrencia. */
export function writingNotebookEntries(row: EvaluationRow): NotebookIngestEntry[] {
	const improvements = Array.isArray(row.output?.improvements)
		? (row.output?.improvements as Array<Record<string, unknown>>)
		: [];
	// H-316: origen real por evidencia (placement_sessions bloque 3); nunca se
	// asume que PW-1 sea placement. Labels/hrefs según libreta.md §2.
	const origin = row.origin ?? (row.task_ref === 'WEEKLY' ? 'weekly' : 'practice');
	const label =
		origin === 'placement'
			? 'Starting point'
			: origin === 'weekly'
				? 'Weekly writing'
				: 'Practice writing';
	const href =
		origin === 'placement'
			? '/app/placement/result'
			: origin === 'weekly'
				? '/app/writing/creative'
				: `/app/result/${row.id}`;
	const occurredAt = row.completed_at ?? row.created_at;
	return improvements
		.map((improvement, index): NotebookIngestEntry | null => {
			const suggestion = clipText(improvement.suggestion, NOTEBOOK_LIMITS.recommendation);
			const quote = clipText(improvement.quote, NOTEBOOK_LIMITS.youText);
			const criterion = clipText(improvement.criterion, 40) || 'general';
			if (!suggestion) return null;
			return {
				skill: 'writing',
				sourceKind: 'writing_evaluation',
				sourceRef: `${row.id}:${index}`,
				sourceHref: href,
				sourceLabel: label,
				youKind: 'wrote',
				youText: quote || null,
				occurredAt,
				recommendation: suggestion,
				// §2: el dedupe de Writing incluye el criterio; dos criterios con
				// la misma sugerencia no se agrupan; mismo criterio+sugerencia sí.
				groupKey: `writing:${criterion}:${normalizeRecommendation(suggestion)}`,
				lowConfidence: row.low_confidence === true,
				reviewKind: null,
				reviewRef: null
			};
		})
		.filter((entry): entry is NotebookIngestEntry => entry !== null);
}

interface CaptureRow {
	id: string;
	learner_id: string;
	gloss: string | null;
	sense_id: string | null;
	lemma: string | null;
	selection: string | null;
	meaning_status: string;
	meaning_checked_at: Date | null;
	review_choice: string | null;
	created_at: Date;
}

export function readingNotebookEntries(row: CaptureRow): NotebookIngestEntry[] {
	if (row.meaning_status !== 'verified') return [];
	const gloss = clipText(row.gloss, 300);
	if (!gloss) return [];
	const groupKey = `meaning:${row.sense_id ?? normalizeRecommendation(gloss)}`;
	return [
		{
			skill: 'reading',
			sourceKind: 'reading_meaning',
			sourceRef: row.id,
			sourceHref: '/app/read',
			sourceLabel: 'Reading',
			youKind: 'chose',
			youText: clipText(row.lemma || row.selection, NOTEBOOK_LIMITS.youText) || null,
			occurredAt: row.meaning_checked_at ?? row.created_at,
			recommendation: `Meaning: ${gloss}`,
			groupKey,
			lowConfidence: false,
			reviewKind: 'meaning',
			reviewRef: row.id
		}
	];
}

async function fetchWritingRows(): Promise<EvaluationRow[]> {
	const rows = await pool.query<EvaluationRow>(
		`select e.id, e.learner_id, e.kind, e.task_ref, e.status, e.output, e.low_confidence,
		        e.completed_at, e.created_at,
		        case when e.task_ref='WEEKLY' then 'weekly'
		             when exists (
		               select 1 from assessment.placement_sessions ps
		                where ps.learner_id=e.learner_id and ps.block=3
		                  and ps.result->'writing'->>'evaluationId' = e.id::text
		             ) then 'placement'
		             else 'practice' end as origin
		   from assessment.evaluations e
		  where e.kind='writing'
		    and e.status in ('completed','partial')
		    and e.superseded_by is null
		  order by e.completed_at nulls last, e.created_at`
	);
	return rows.rows;
}

async function fetchReadingRows(learnerId?: string): Promise<CaptureRow[]> {
	const params: string[] = [];
	let where = "where meaning_status='verified' and gloss is not null and gloss <> ''";
	if (learnerId) {
		params.push(learnerId);
		where += ' and learner_id=$1';
	}
	const rows = await pool.query<CaptureRow>(
		`select id, learner_id, gloss, sense_id, lemma, selection, meaning_status,
		        meaning_checked_at, review_choice, created_at
		   from content.captures ${where}
		  order by created_at`,
		params
	);
	return rows.rows;
}

async function groupByLearner(
	rows: Array<{ learner_id: string }>
): Promise<Map<string, typeof rows>> {
	const map = new Map<string, typeof rows>();
	for (const row of rows) {
		const list = map.get(row.learner_id) ?? [];
		list.push(row);
		map.set(row.learner_id, list);
	}
	return map;
}

/** Hook Writing (fail-open desde el worker): una evaluación completada. */
export async function recordNotebookWritingEvaluation(evaluationId: string): Promise<NotebookRecordCounts> {
	const result = await pool.query<EvaluationRow>(
		`select e.id, e.learner_id, e.kind, e.task_ref, e.status, e.output, e.low_confidence,
		        e.completed_at, e.created_at,
		        case when e.task_ref='WEEKLY' then 'weekly'
		             when exists (
		               select 1 from assessment.placement_sessions ps
		                where ps.learner_id=e.learner_id and ps.block=3
		                  and ps.result->'writing'->>'evaluationId' = e.id::text
		             ) then 'placement'
		             else 'practice' end as origin
		   from assessment.evaluations e
		  where e.id=$1 and e.kind='writing' and e.superseded_by is null limit 1`,
		[evaluationId]
	);
	const row = result.rows[0];
	if (!row || !['completed', 'partial'].includes(row.status)) return { entriesInserted: 0, occurrencesAdded: 0, skipped: 0 };
	return recordNotebookEntries(row.learner_id, writingNotebookEntries(row));
}

/** Hook Reading (fail-open): capturas verificadas del aprendiz. */
export async function recordNotebookReadingVerified(learnerId: string): Promise<NotebookRecordCounts> {
	if (!isNotebookId(learnerId)) return { entriesInserted: 0, occurrencesAdded: 0, skipped: 0 };
	const rows = await fetchReadingRows(learnerId);
	const entries = rows.flatMap((row) => readingNotebookEntries(row));
	return recordNotebookEntries(learnerId, entries);
}


// ---------------------------------------------------------------------------
// H-809/48 · errores (UoE/Writing) → Libreta
// ---------------------------------------------------------------------------

const ERROR_PROJECTION_STATUSES: ReadonlyArray<ErrorReviewRow['status']> = [
	'proposed',
	'confirmed',
	'pending_cap'
];

/**
 * Proyecta un candidato/error de 48 a una entrada de la Libreta. `group_key` usa
 * el `dedupeKey` de 48 (`error_review:<dedupe_key>`) para no duplicar; el
 * `original` breve (nunca ítem/clave) es `You wrote`; la recomendación es
 * corrección + patrón; `review_kind='error'` + `review_ref` = id de 48.
 */
function errorSourceHref(row: ErrorReviewRow): string {
	// §2: UoE → /app/practice/uoe/{part} (part viene en source_ref de 48);
	// Writing → /app/practice/errors. Fallback interno si falta/part inválido.
	if (row.source === 'uoe_practice') {
		const part = row.sourceRef?.part;
		const value = typeof part === 'number' ? part : typeof part === 'string' ? Number(part) : NaN;
		if (value === 2 || value === 3 || value === 4) return `/app/practice/uoe/${value}`;
	}
	return '/app/practice/errors';
}

export function errorNotebookEntries(row: ErrorReviewRow): NotebookIngestEntry[] {
	if (!ERROR_PROJECTION_STATUSES.includes(row.status)) return [];
	const skill: NotebookSkill = row.source === 'uoe_practice' ? 'use_of_english' : 'writing';
	const sourceKind: NotebookSourceKind = row.source === 'uoe_practice' ? 'uoe_error' : 'error_review';
	const correction = clipText(row.correction, NOTEBOOK_LIMITS.recommendation);
	const pattern = clipText(row.pattern, NOTEBOOK_LIMITS.example);
	if (!correction) return [];
	const recommendation = clipText(
		pattern ? `Correction: ${correction}. Pattern: ${pattern}` : `Correction: ${correction}`,
		NOTEBOOK_LIMITS.recommendation
	);
	const sourceLabel = row.source === 'uoe_practice' ? 'UoE practice' : 'Writing feedback';
	const occurredAt = parseDate(row.confirmedAt ?? row.createdAt) ?? new Date(0);
	return [
		{
			skill,
			sourceKind,
			sourceRef: row.id,
			sourceHref: errorSourceHref(row),
			sourceLabel,
			youKind: 'wrote',
			youText: clipText(row.original, NOTEBOOK_LIMITS.youText) || null,
			occurredAt,
			recommendation,
			groupKey: `error_review:${row.dedupeKey}`,
			lowConfidence: false,
			reviewKind: 'error',
			reviewRef: row.id
		}
	];
}

/** Proyección fail-open de errores del aprendiz (propuestos + confirmados). */
export async function recordNotebookErrors(learnerId: string): Promise<NotebookRecordCounts> {
	if (!isNotebookId(learnerId)) return { entriesInserted: 0, occurrencesAdded: 0, skipped: 0 };
	const rows = await listErrorReviews(learnerId, { statuses: [...ERROR_PROJECTION_STATUSES] });
	const entries = rows.flatMap((row) => errorNotebookEntries(row));
	return recordNotebookEntries(learnerId, entries);
}

export interface NotebookBackfillSummary {
	writing: NotebookRecordCounts & { evaluations: number };
	reading: NotebookRecordCounts & { captures: number };
	speaking: NotebookRecordCounts & { attempts: number; available: boolean };
	errorReviews: NotebookRecordCounts & { reviews: number };
	/** Fallos de proyección (no conteos de errores). */
	errors: number;
}

/**
 * Backfill idempotente, sin LLM/red/ledger; solo conteos. Listening H-321/H-801,
 * P8 H-808 y errores H-809/48 no tienen feedback persistido en main: no se
 * inventan; se documentan/adaptan al integrar sus ramas.
 */
export async function backfillNotebook(): Promise<NotebookBackfillSummary> {
	const summary: NotebookBackfillSummary = {
		writing: { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, evaluations: 0 },
		reading: { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, captures: 0 },
		speaking: { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, attempts: 0, available: false },
		errorReviews: { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, reviews: 0 },
		errors: 0
	};
	const writing = await fetchWritingRows();
	const writingGroups = await groupByLearner(writing);
	for (const [learnerId, rows] of writingGroups) {
		summary.writing.evaluations += rows.length;
		try {
			const entries = (rows as EvaluationRow[]).flatMap((row) => writingNotebookEntries(row));
			const counts = await recordNotebookEntries(learnerId, entries);
			summary.writing.entriesInserted += counts.entriesInserted;
			summary.writing.occurrencesAdded += counts.occurrencesAdded;
			summary.writing.skipped += counts.skipped;
		} catch {
			summary.errors += 1;
		}
	}
	const reading = await fetchReadingRows();
	const readingGroups = await groupByLearner(reading);
	for (const [learnerId, rows] of readingGroups) {
		summary.reading.captures += rows.length;
		try {
			const entries = (rows as CaptureRow[]).flatMap((row) => readingNotebookEntries(row));
			const counts = await recordNotebookEntries(learnerId, entries);
			summary.reading.entriesInserted += counts.entriesInserted;
			summary.reading.occurrencesAdded += counts.occurrencesAdded;
			summary.reading.skipped += counts.skipped;
		} catch {
			summary.errors += 1;
		}
	}
	summary.speaking = { ...(await backfillSpeakingSafe()) };
	// H-809/48: errores de UoE/Writing ya persistidos. Backfill = solo
	// proyección; nunca confirma ni añade al repaso.
	try {
		const learners = await pool.query<{ learner_id: string }>(
			'select distinct learner_id from learner.error_reviews'
		);
		for (const { learner_id } of learners.rows) {
			try {
				const rows = await listErrorReviews(learner_id, {
					statuses: [...ERROR_PROJECTION_STATUSES]
				});
				summary.errorReviews.reviews += rows.length;
				const counts = await recordNotebookErrors(learner_id);
				summary.errorReviews.entriesInserted += counts.entriesInserted;
				summary.errorReviews.occurrencesAdded += counts.occurrencesAdded;
				summary.errorReviews.skipped += counts.skipped;
			} catch {
				summary.errors += 1;
			}
		}
	} catch {
		// 48 ausente: no-op contractual; no se inventan errores.
	}
	return summary;
}

export interface SpeakingAttemptRow {
	id: string;
	learner_id?: string;
	feedback: Record<string, unknown> | null;
	created_at?: Date;
	transcript?: string | null;
}

/**
 * H-807/44: filas de `learner.speaking_practice_attempts` con feedback. Se lee
 * por SQL directo (excepción de agregador aceptada: solo lectura); si la tabla
 * no existe, no-op contractual.
 */
async function fetchSpeakingRows(learnerId?: string): Promise<{
	available: boolean;
	rows: SpeakingAttemptRow[];
}> {
	try {
		const table = await pool.query<{ exists: boolean }>(
			"select to_regclass('learner.speaking_practice_attempts') is not null as exists"
		);
		if (!table.rows[0]?.exists) return { available: false, rows: [] };
		const cols = await pool.query<{ column_name: string }>(
			`select column_name from information_schema.columns
			  where table_schema='learner' and table_name='speaking_practice_attempts'`
		);
		const names = new Set(cols.rows.map((row) => row.column_name));
		if (!names.has('feedback') || !names.has('learner_id')) return { available: true, rows: [] };
		const createdAt = names.has('created_at') ? 'created_at' : null;
		const transcript = names.has('transcript') ? 'transcript' : null;
		const colsSql = `id, learner_id, feedback${createdAt ? ', created_at' : ''}${transcript ? ', transcript' : ''}`;
		const params: string[] = [];
		let where = 'where feedback is not null';
		if (learnerId) {
			params.push(learnerId);
			where += ' and learner_id=$1';
		}
		const rows = await pool.query<SpeakingAttemptRow>(
			`select ${colsSql} from learner.speaking_practice_attempts ${where} order by created_at`,
			params
		);
		return { available: true, rows: rows.rows };
	} catch {
		return { available: false, rows: [] };
	}
}

/**
 * Reglas H-807/44 para la Libreta: una entrada por `nextSteps` (recomendación de
 * contenido); `strengths` NO se guarda; `You said` = transcript ≤200 (nunca
 * transcripción completa); sin audio; `review_kind=null` (no Add to review).
 */
export function speakingNotebookEntries(attempt: SpeakingAttemptRow): NotebookIngestEntry[] {
	const feedback = attempt.feedback;
	if (!feedback || typeof feedback !== 'object') return [];
	const nextSteps = Array.isArray(feedback.nextSteps) ? (feedback.nextSteps as unknown[]) : [];
	const youSaid = clipText(attempt.transcript ?? '', NOTEBOOK_LIMITS.youTextSpeaking);
	const occurredAt = parseDate(attempt.created_at) ?? new Date(0);
	return nextSteps
		.map((step, index): NotebookIngestEntry | null => {
			const recommendation = clipText(step, NOTEBOOK_LIMITS.recommendation);
			if (!recommendation) return null;
			return {
				skill: 'speaking',
				sourceKind: 'speaking_practice',
				sourceRef: `${attempt.id}:${index}`,
				sourceHref: '/app/speaking/speak-01',
				sourceLabel: 'Speaking practice',
				youKind: 'said',
				youText: youSaid || null,
				occurredAt,
				recommendation,
				reviewKind: null,
				reviewRef: null
			};
		})
		.filter((entry): entry is NotebookIngestEntry => entry !== null);
}

/** Proyección fail-open de Speaking al abrir la Libreta (no solo backfill). */
export async function recordNotebookSpeaking(learnerId: string): Promise<
	NotebookRecordCounts & { attempts: number; available: boolean }
> {
	const empty = { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, attempts: 0, available: false };
	if (!isNotebookId(learnerId)) return empty;
	const { available, rows } = await fetchSpeakingRows(learnerId);
	if (rows.length === 0) return { ...empty, available };
	const entries = rows.flatMap((attempt) => speakingNotebookEntries(attempt));
	const counts = await recordNotebookEntries(learnerId, entries);
	return { ...counts, attempts: rows.length, available };
}

async function backfillSpeakingSafe(): Promise<
	NotebookRecordCounts & { attempts: number; available: boolean }
> {
	const empty = { entriesInserted: 0, occurrencesAdded: 0, skipped: 0, attempts: 0, available: false };
	const { available, rows } = await fetchSpeakingRows();
	if (rows.length === 0) return { ...empty, available };
	const counts: NotebookRecordCounts = { entriesInserted: 0, occurrencesAdded: 0, skipped: 0 };
	const byLearner = new Map<string, SpeakingAttemptRow[]>();
	for (const attempt of rows) {
		const key = attempt.learner_id ?? '';
		if (!isNotebookId(key)) continue;
		const list = byLearner.get(key) ?? [];
		list.push(attempt);
		byLearner.set(key, list);
	}
	for (const [learnerId, attempts] of byLearner) {
		const entries = attempts.flatMap((attempt) => speakingNotebookEntries(attempt));
		if (entries.length === 0) continue;
		const result = await recordNotebookEntries(learnerId, entries);
		counts.entriesInserted += result.entriesInserted;
		counts.occurrencesAdded += result.occurrencesAdded;
		counts.skipped += result.skipped;
	}
	return { ...counts, attempts: rows.length, available };
}

// ---------------------------------------------------------------------------
// H-608 · exportación y borrado
// ---------------------------------------------------------------------------

export async function exportNotebookPrivacy(
	client: PoolClient | { query: typeof pool.query },
	learnerId: string
): Promise<{ notebookEntries: unknown[]; notebookOccurrences: unknown[] }> {
	const entries = await client.query(
		`select id, learner_id, skill, recommendation, example, ai_generated, low_confidence,
		        learned_at, reported_at, review_kind, review_ref, created_at, updated_at
		   from learner.notebook_entries where learner_id=$1 order by created_at`,
		[learnerId]
	);
	const occurrences = await client.query(
		`select id, entry_id, learner_id, source_kind, source_ref, source_href, source_label,
		        you_kind, you_text, occurred_at, created_at
		   from learner.notebook_occurrences where learner_id=$1 order by occurred_at`,
		[learnerId]
	);
	return { notebookEntries: entries.rows, notebookOccurrences: occurrences.rows };
}

export async function eraseNotebookPrivacy(
	client: PoolClient | { query: typeof pool.query },
	learnerId: string
): Promise<{ notebook_entries: number; notebook_occurrences: number; notebook_tombstones: number }> {
	const occ = await client.query('delete from learner.notebook_occurrences where learner_id=$1', [learnerId]);
	const entries = await client.query('delete from learner.notebook_entries where learner_id=$1', [learnerId]);
	const tombstones = await client.query('delete from learner.notebook_tombstones where learner_id=$1', [learnerId]);
	return {
		notebook_entries: entries.rowCount ?? 0,
		notebook_occurrences: occ.rowCount ?? 0,
		notebook_tombstones: tombstones.rowCount ?? 0
	};
}


/** Cierre ordenado del pool (CLI de backfill/tests de integración). */
export async function closeNotebookPool(): Promise<void> {
	await pool.end();
}
