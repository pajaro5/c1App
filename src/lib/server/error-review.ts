/**
 * H-809 / CU-64 · errores de práctica/escritura → repaso (48).
 * App root (no es un módulo): usa el pool de la app y las tablas learner.*;
 * no toca content/*. Nada entra solo: propose → confirmación explícita.
 * FSRS: ítem privado `origin='error_review'`; primer encuentro breve (noticed
 * + pista receptiva), error_choice receptiva, error_fix productiva.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { pool } from './db/client';
import { newFsrsCard, reviewFsrsCard, type StoredFsrsCard } from '$lib/shared/fsrs/scheduling';
import { generateErrorReview } from './ai-error-review';
import {
	ERROR_TYPES,
	buildUoeCandidates,
	validateWritingCandidates,
	dedupeKey,
	normalizeKeyPart,
	shortPattern,
	type ErrorCandidate,
	type ErrorType,
	type UoeFeedbackItem
} from '$lib/shared/error-review';

export interface ErrorReviewRow {
	id: string;
	source: 'uoe_practice' | 'writing';
	sourceRef: Record<string, unknown>;
	type: ErrorType;
	original: string;
	correction: string;
	pattern: string;
	alternatives: string[];
	correctionSource: 'practice_key' | 'ai';
	status: 'proposed' | 'confirmed' | 'discarded' | 'reported' | 'pending_cap';
	dedupeKey: string;
	context: string | null;
	createdAt: string;
	confirmedAt: string | null;
	reportedAt: string | null;
	reviewItemId: string | null;
	aiPromptVersion: string | null;
	aiModel: string | null;
}

type DbRow = {
	id: string;
	source: 'uoe_practice' | 'writing';
	source_ref: Record<string, unknown>;
	type: ErrorType;
	original: string;
	correction: string;
	pattern: string;
	alternatives: string[];
	correction_source: 'practice_key' | 'ai';
	status: ErrorReviewRow['status'];
	dedupe_key: string;
	context: string | null;
	created_at: Date | string;
	confirmed_at: Date | string | null;
	reported_at: Date | string | null;
	review_item_id: string | null;
	ai_prompt_version: string | null;
	ai_model: string | null;
};

function iso(value: Date | string | null): string | null {
	if (value === null) return null;
	return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapRow(row: DbRow): ErrorReviewRow {
	return {
		id: row.id,
		source: row.source,
		sourceRef: row.source_ref ?? {},
		type: row.type,
		original: row.original,
		correction: row.correction,
		pattern: row.pattern,
		alternatives: Array.isArray(row.alternatives) ? row.alternatives : [],
		correctionSource: row.correction_source,
		status: row.status,
		dedupeKey: row.dedupe_key,
		context: row.context,
		createdAt: iso(row.created_at)!,
		confirmedAt: iso(row.confirmed_at),
		reportedAt: iso(row.reported_at),
		reviewItemId: row.review_item_id,
		aiPromptVersion: row.ai_prompt_version,
		aiModel: row.ai_model
	};
}

function cleanText(value: unknown, max: number): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > max) return null;
	return trimmed;
}

/** Máx. 5 errores nuevos/día (sub-tope); comparte RN-01 con el núcleo. */
export const ERROR_NEW_PER_DAY = 5;

export async function listErrorReviews(
	learnerId: string,
	filter: { source?: string; sourceRef?: string; statuses?: string[] } = {}
): Promise<ErrorReviewRow[]> {
	const params: unknown[] = [learnerId];
	let where = 'learner_id = $1';
	if (filter.source) {
		params.push(filter.source);
		where += ` and source = $${params.length}`;
	}
	if (filter.sourceRef) {
		params.push(filter.sourceRef);
		where += ` and source_ref->>'ref' = $${params.length}`;
	}
	if (filter.statuses?.length) {
		params.push(filter.statuses);
		where += ` and status = any($${params.length}::text[])`;
	}
	const result = await pool.query<DbRow>(
		`select * from learner.error_reviews where ${where} order by created_at, id`,
		params
	);
	return result.rows.map(mapRow);
}

/** Propone candidatos UoE deterministas (máx. 5). Idempotente por ref+dedupe_key. */
export async function proposeUoeErrors(
	learnerId: string,
	input: { attemptId: string; part: number; items: readonly UoeFeedbackItem[] }
): Promise<ErrorReviewRow[]> {
	const candidates = buildUoeCandidates(input.items);
	const created: ErrorReviewRow[] = [];
	for (const candidate of candidates) {
		const key = dedupeKey(candidate);
		const existing = await pool.query<DbRow>(
			`select * from learner.error_reviews
			  where learner_id = $1 and dedupe_key = $2
			    and (status <> 'discarded' or source_ref->>'ref' = $3)
			  order by created_at limit 1`,
			[learnerId, key, input.attemptId]
		);
		if (existing.rows[0]) {
			created.push(mapRow(existing.rows[0]));
			continue;
		}
		const inserted = await pool.query<DbRow>(
			`insert into learner.error_reviews
			  (id, learner_id, source, source_ref, type, original, correction, pattern, alternatives,
			   correction_source, status, dedupe_key, context)
			 values ($1,$2,'uoe_practice',$3::jsonb,$4,$5,$6,$7,$8::jsonb,'practice_key','proposed',$9,$10)
			 returning *`,
			[
				randomUUID(),
				learnerId,
				JSON.stringify({ ref: input.attemptId, attemptId: input.attemptId, part: input.part }),
				candidate.type,
				candidate.original,
				candidate.correction,
				candidate.pattern,
				JSON.stringify(candidate.allowed),
				key,
				candidate.context
			]
		);
		created.push(mapRow(inserted.rows[0]));
	}
	return created;
}

/** Propone candidatos de Writing ya validados (la extracción IA/validación vive fuera). */
export async function proposeWritingErrors(
	learnerId: string,
	input: {
		evaluationId: string;
		candidates: readonly {
			type: ErrorType;
			original: string;
			correction: string;
			pattern: string;
			confidence?: number | null;
		}[];
		aiPromptVersion?: string | null;
		aiModel?: string | null;
	}
): Promise<ErrorReviewRow[]> {
	const out: ErrorReviewRow[] = [];
	for (const candidate of input.candidates.slice(0, 2)) {
		const key = dedupeKey(candidate);
		const existing = await pool.query<DbRow>(
			`select * from learner.error_reviews where learner_id = $1 and dedupe_key = $2 order by created_at limit 1`,
			[learnerId, key]
		);
		if (existing.rows[0]) {
			out.push(mapRow(existing.rows[0]));
			continue;
		}
		const inserted = await pool.query<DbRow>(
			`insert into learner.error_reviews
			  (id, learner_id, source, source_ref, type, original, correction, pattern, alternatives,
			   correction_source, status, dedupe_key, context, ai_prompt_version, ai_model, ai_meta)
			 values ($1,$2,'writing',$3::jsonb,$4,$5,$6,$7,'[]'::jsonb,'ai','proposed',$8,$9,$10,$11,$12::jsonb)
			 returning *`,
			[
				randomUUID(),
				learnerId,
				JSON.stringify({ ref: input.evaluationId, evaluationId: input.evaluationId }),
				candidate.type,
				candidate.original,
				candidate.correction,
				candidate.pattern,
				key,
				candidate.original.slice(0, 200),
				input.aiPromptVersion ?? null,
				input.aiModel ?? null,
				JSON.stringify({ confidence: candidate.confidence ?? null })
			]
		);
		out.push(mapRow(inserted.rows[0]));
	}
	return out;
}

/** Extracción Writing a petición: solo completed, sin low_confidence, origen practice/weekly, máx. 2. */
export async function extractWritingErrors(
	learnerId: string,
	input: {
		evaluationId: string;
		text: string;
		origin: string;
		status: string;
		lowConfidence: boolean | null;
		improvements: Array<{ quote?: string; suggestion?: string }>;
	}
): Promise<
	| { status: 'ok'; candidates: ErrorReviewRow[] }
	| { status: 'not_eligible' | 'empty' | 'not_authorized' | 'unavailable' }
> {
	if (!['practice', 'weekly'].includes(input.origin)) return { status: 'not_eligible' };
	if (input.status !== 'completed') return { status: 'not_eligible' };
	if (input.lowConfidence === true) return { status: 'not_eligible' };
	if (!input.improvements.length || !input.text.trim()) return { status: 'empty' };
	const ai = await generateErrorReview(learnerId, { text: input.text, improvements: input.improvements });
	if (ai.status === 'not_authorized') return { status: 'not_authorized' };
	if (ai.status !== 'ok') return { status: 'unavailable' };
	const raw = Array.isArray((ai.output as { candidates?: unknown })?.candidates)
		? ((ai.output as { candidates: unknown[] }).candidates as Array<Record<string, unknown>>)
		: [];
	const validated = validateWritingCandidates(raw, { text: input.text, improvements: input.improvements });
	if (!validated.length) return { status: 'empty' };
	const candidates = await proposeWritingErrors(learnerId, {
		evaluationId: input.evaluationId,
		candidates: validated,
		aiPromptVersion: ai.promptVersion,
		aiModel: ai.model
	});
	return { status: 'ok', candidates };
}

export type ConfirmResult =
	| { ok: true; review: ErrorReviewRow; itemId: string; alreadyInReview: boolean; pendingCap: boolean }
	| { ok: false; error: 'not_found' | 'invalid' | 'not_reusable' };

/**
 * Confirmación (Add to review): dedupe con el repertorio de errores y tope 5/día.
 * Crea el LearnerItem privado `captured` (sin FSRS; el primer encuentro lo activa).
 */
export async function confirmErrorReview(
	learnerId: string,
	id: string,
	edits: { type?: unknown; correction?: unknown; pattern?: unknown } = {}
): Promise<ConfirmResult> {
	const rowResult = await pool.query<DbRow>(
		`select * from learner.error_reviews where id = $1 and learner_id = $2`,
		[id, learnerId]
	);
	const row = rowResult.rows[0];
	if (!row) return { ok: false, error: 'not_found' };
	if (row.status === 'confirmed' || row.status === 'pending_cap') {
		if (!row.review_item_id) return { ok: false, error: 'invalid' };
		return {
			ok: true,
			review: mapRow(row),
			itemId: row.review_item_id,
			alreadyInReview: true,
			pendingCap: row.status === 'pending_cap'
		};
	}
	if (row.status === 'reported' || row.status === 'discarded') return { ok: false, error: 'not_reusable' };
	const type =
		typeof edits.type === 'string' && (ERROR_TYPES as readonly string[]).includes(edits.type)
			? (edits.type as ErrorType)
			: row.type;
	const correction = edits.correction === undefined ? row.correction : cleanText(edits.correction, 500);
	const pattern = edits.pattern === undefined ? row.pattern : cleanText(edits.pattern, 200);
	if (!correction || !pattern) return { ok: false, error: 'invalid' };
	const key = dedupeKey({ type, correction, pattern });

	const duplicate = await pool.query<DbRow>(
		`select * from learner.error_reviews
		  where learner_id = $1 and dedupe_key = $2 and id <> $3
		    and status in ('confirmed','pending_cap')
		  order by confirmed_at limit 1`,
		[learnerId, key, id]
	);
	const actor = await pool.connect();
	try {
		await actor.query('begin');
		if (duplicate.rows[0]) {
			const existing = duplicate.rows[0];
			await actor.query(
				`update learner.error_reviews set status = 'discarded', confirmed_at = now() where id = $1`,
				[id]
			);
			await actor.query('commit');
			return {
				ok: true,
				review: mapRow({ ...row, status: 'discarded' }),
				itemId: existing.review_item_id!,
				alreadyInReview: true,
				pendingCap: existing.status === 'pending_cap'
			};
		}
		const todayCount = await actor.query<{ n: number }>(
			`select count(*)::int n from learner.error_reviews
			  where learner_id = $1 and status in ('confirmed','pending_cap') and id <> $2
			    and confirmed_at >= date_trunc('day', now())`,
			[learnerId, id]
		);
		const pendingCap = (todayCount.rows[0]?.n ?? 0) >= ERROR_NEW_PER_DAY;
		const status = pendingCap ? 'pending_cap' : 'confirmed';
		const itemId = randomUUID();
		await actor.query(
			`insert into learner.learner_items
			  (id, learner_id, sense_id, structure_id, mastery_state, origin, error_review_id)
			 values ($1,$2,null,null,'captured','error_review',$3)`,
			[itemId, learnerId, id]
		);
		const updated = await actor.query<DbRow>(
			`update learner.error_reviews
			    set type = $3, correction = $4, pattern = $5, dedupe_key = $6, status = $7,
			        confirmed_at = now(), review_item_id = $8, context = coalesce(context, $9)
			  where id = $1 and learner_id = $2
			  returning *`,
			[id, learnerId, type, correction, pattern, key, status, itemId, `${row.original} → ${correction}`.slice(0, 200)]
		);
		await actor.query('commit');
		return {
			ok: true,
			review: mapRow(updated.rows[0]),
			itemId,
			alreadyInReview: false,
			pendingCap
		};
	} catch (error) {
		await actor.query('rollback').catch(() => undefined);
		const code = (error as { code?: string }).code;
		if (code === '23505') {
			const existing = await pool.query<DbRow>(
				`select * from learner.error_reviews where learner_id = $1 and dedupe_key = $2 and status in ('confirmed','pending_cap') limit 1`,
				[learnerId, key]
			);
			if (existing.rows[0]) {
				return {
					ok: true,
					review: mapRow(existing.rows[0]),
					itemId: existing.rows[0].review_item_id!,
					alreadyInReview: true,
					pendingCap: existing.rows[0].status === 'pending_cap'
				};
			}
		}
		throw error;
	} finally {
		actor.release();
	}
}

export async function discardErrorReview(learnerId: string, id: string): Promise<boolean> {
	const result = await pool.query<DbRow>(
		`select * from learner.error_reviews where id = $1 and learner_id = $2`,
		[id, learnerId]
	);
	const row = result.rows[0];
	if (!row) return false;
	if (row.status === 'reported') return false;
	await pool.query(`update learner.error_reviews set status = 'discarded' where id = $1`, [id]);
	if (row.review_item_id) {
		await pool.query(`update learner.learner_items set retired_at = now() where id = $1 and retired_at is null`, [
			row.review_item_id
		]);
	}
	return true;
}

export async function editErrorReview(
	learnerId: string,
	id: string,
	edits: { type?: unknown; correction?: unknown; pattern?: unknown }
): Promise<ErrorReviewRow | null> {
	const result = await pool.query<DbRow>(
		`select * from learner.error_reviews where id = $1 and learner_id = $2`,
		[id, learnerId]
	);
	const row = result.rows[0];
	if (!row || row.status === 'reported' || row.status === 'discarded') return null;
	const type =
		typeof edits.type === 'string' && (ERROR_TYPES as readonly string[]).includes(edits.type)
			? (edits.type as ErrorType)
			: row.type;
	const correction = edits.correction === undefined ? row.correction : cleanText(edits.correction, 500);
	const pattern = edits.pattern === undefined ? row.pattern : cleanText(edits.pattern, 200);
	if (!correction || !pattern) return null;
	const updated = await pool.query<DbRow>(
		`update learner.error_reviews set type = $3, correction = $4, pattern = $5, dedupe_key = $6
		  where id = $1 and learner_id = $2 returning *`,
		[id, learnerId, type, correction, pattern, dedupeKey({ type, correction, pattern })]
	);
	return updated.rows[0] ? mapRow(updated.rows[0]) : null;
}

export async function reportErrorReview(
	learnerId: string,
	id: string,
	reason: string | null
): Promise<ErrorReviewRow | null> {
	const clean = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : null;
	const result = await pool.query<DbRow>(
		`update learner.error_reviews
		    set status = 'reported', reported_at = coalesce(reported_at, now()), report_reason = coalesce($3, report_reason)
		  where id = $1 and learner_id = $2 returning *`,
		[id, learnerId, clean]
	);
	const row = result.rows[0];
	if (!row) return null;
	if (row.review_item_id) {
		await pool.query(`update learner.learner_items set retired_at = now() where id = $1 and retired_at is null`, [
			row.review_item_id
		]);
	}
	return mapRow(row);
}

export async function getErrorsSummary(learnerId: string): Promise<{
	due: number;
	pending: number;
	new: number;
	items: ErrorReviewRow[];
}> {
	const rows = await listErrorReviews(learnerId, {
		statuses: ['confirmed', 'pending_cap']
	});
	const newCount = rows.filter((row) => row.status === 'confirmed').length;
	return {
		due: newCount,
		pending: rows.filter((row) => row.status === 'pending_cap').length,
		new: newCount,
		items: rows
	};
}

export interface ErrorTurnView {
	id: string;
	mode: 'first_encounter' | 'error_choice' | 'error_fix';
	type: ErrorType;
	original: string;
	correction: string;
	pattern: string;
	context: string | null;
	options?: string[];
}

async function loadErrorItem(
	learnerId: string,
	id: string
): Promise<{ row: DbRow; item: { id: string; mastery: string; receptive: StoredFsrsCard | null; productive: StoredFsrsCard | null } } | null> {
	const result = await pool.query<DbRow>(
		`select * from learner.error_reviews where id = $1 and learner_id = $2`,
		[id, learnerId]
	);
	const row = result.rows[0];
	if (!row || !row.review_item_id || row.status === 'reported' || row.status === 'discarded' || row.status === 'pending_cap') return null;
	const itemResult = await pool.query<{
		id: string;
		mastery_state: string;
		receptive_fsrs: StoredFsrsCard | null;
		productive_fsrs: StoredFsrsCard | null;
	}>(`select id, mastery_state, receptive_fsrs, productive_fsrs from learner.learner_items where id = $1 and learner_id = $2`, [
		row.review_item_id,
		learnerId
	]);
	const item = itemResult.rows[0];
	if (!item) return null;
	return {
		row,
		item: {
			id: item.id,
			mastery: item.mastery_state,
			receptive: item.receptive_fsrs,
			productive: item.productive_fsrs
		}
	};
}

/** Turno de repaso de error (sin ítems de catálogo ni banco). */
export async function getErrorTurn(learnerId: string, id: string): Promise<ErrorTurnView | null> {
	const loaded = await loadErrorItem(learnerId, id);
	if (!loaded) return null;
	const { row, item } = loaded;
	if (item.mastery === 'captured') {
		return {
			id: row.id,
			mode: 'first_encounter',
			type: row.type,
			original: row.original,
			correction: row.correction,
			pattern: row.pattern,
			context: row.context
		};
	}
	if (!item.productive) {
		return {
			id: row.id,
			mode: 'error_choice',
			type: row.type,
			original: row.original,
			correction: row.correction,
			pattern: row.pattern,
			context: row.context,
			options: [row.original, row.correction]
		};
	}
	return {
		id: row.id,
		mode: 'error_fix',
		type: row.type,
		original: row.original,
		correction: row.correction,
		pattern: row.pattern,
		context: row.context
	};
}

function normalizeAnswer(value: string): string {
	return normalizeKeyPart(value);
}

/**
 * Nota DEV 48 · próximo error confirmado que toca repasar en la sesión diaria.
 * Un error `captured` va primero (primer encuentro); los demás salen según la
 * pista que vence (productiva si existe; si no, receptiva). Un `error_fix`
 * hecho hoy excluye el error hasta mañana (no se repite el mismo día); el
 * primer encuentro/choice intermedios no lo excluyen. `remaining` cuenta los
 * que quedan; `attemptsToday` son los intentos de error de hoy (UTC) para el
 * progreso de la sesión. No toca ítems de catálogo/H-304/H-207.
 */
export async function getNextErrorTurn(
	learnerId: string,
	now: Date = new Date()
): Promise<{ turn: ErrorTurnView; remaining: number; attemptsToday: number } | null> {
	const rows = await pool.query<
		DbRow & {
			mastery_state: string;
			receptive_fsrs: StoredFsrsCard | null;
			productive_fsrs: StoredFsrsCard | null;
		}
	>(
		`select er.*, li.mastery_state, li.receptive_fsrs, li.productive_fsrs
		   from learner.error_reviews er
		   join learner.learner_items li on li.id = er.review_item_id and li.learner_id = er.learner_id
		  where er.learner_id = $1 and er.status = 'confirmed' and er.review_item_id is not null`,
		[learnerId]
	);
	const attempts = await pool.query<{ learner_item_id: string | null; activity_type: string }>(
		`select learner_item_id, activity_type from learner.attempts
		  where learner_id=$1 and occurred_at::date = ($2::timestamptz at time zone 'UTC')::date
		    and activity_type in ('first_encounter','error_choice','error_fix')`,
		[learnerId, now]
	);
	const fixedToday = new Set(
		attempts.rows
			.filter((row) => row.activity_type === 'error_fix' && row.learner_item_id)
			.map((row) => row.learner_item_id as string)
	);
	const due = rows.rows
		.filter((row) => !fixedToday.has(row.review_item_id as string))
		.map((row) => {
			const dueAt =
				row.mastery_state === 'captured'
					? null
					: row.productive_fsrs
						? new Date(row.productive_fsrs.dueAt).getTime()
						: row.receptive_fsrs
							? new Date(row.receptive_fsrs.dueAt).getTime()
							: null;
			const isDue = row.mastery_state === 'captured' || (dueAt !== null && dueAt <= now.getTime());
			return { row, dueAt, isDue };
		})
		.filter((entry) => entry.isDue)
		.sort((a, b) => {
			// Primer encuentro antes que repaso; luego por vencimiento más antiguo.
			if (a.dueAt === null && b.dueAt !== null) return -1;
			if (a.dueAt !== null && b.dueAt === null) return 1;
			return (a.dueAt ?? 0) - (b.dueAt ?? 0);
		});
	const first = due[0];
	if (!first) return null;
	const turn = await getErrorTurn(learnerId, first.row.id);
	if (!turn) return null;
	return {
		turn,
		remaining: due.length,
		attemptsToday: attempts.rows.length
	};
}

/**
 * H-201/H-809 · Attempt append-only (y ReviewLog si hubo repaso FSRS) de una
 * actividad de error. `first_encounter` no lleva ReviewLog (como H-207);
 * `error_choice` es receptiva y `error_fix` productiva. No crea evaluación ni
 * toca estimaciones; `subskill_codes` usa el tipo de error privado.
 */
async function recordErrorAttempt(input: {
	learnerId: string;
	row: DbRow;
	itemId: string;
	mode: 'first_encounter' | 'error_choice' | 'error_fix';
	track: 'receptive' | 'productive' | null;
	grade: 'again' | 'good' | null;
	stateBefore: string;
	stateAfter: string;
	fsrsBefore: StoredFsrsCard | null;
	fsrsAfter: StoredFsrsCard | null;
	response: unknown;
	correct: boolean | null;
	now: Date;
}): Promise<void> {
	const attemptId = randomUUID();
	const examPart = input.row.source === 'writing' ? 'W1' : 'RUE2';
	await pool.query(
		`insert into learner.attempts
		   (id, learner_id, learner_item_id, task_id, activity_type, track, exam_part, subskill_codes,
		    verb, response, result, occurred_at, received_at, exam_item_id, family, clock_skew)
		 values ($1,$2,$3,null,$4,$5,$6,$7::text[],$8,$9::jsonb,$10::jsonb,$11,$11,null,$12,false)`,
		[
			attemptId,
			input.learnerId,
			input.itemId,
			input.mode,
			input.track,
			examPart,
			[input.row.type],
			input.mode === 'error_choice' ? 'choose' : 'answer',
			JSON.stringify(input.response),
			JSON.stringify({ correct: input.correct }),
			input.now,
			input.mode === 'first_encounter'
				? 'first_encounter'
				: input.mode === 'error_choice'
					? 'recognition'
					: 'production'
		]
	);
	if (input.mode === 'first_encounter' || input.grade === null) return;
	await pool.query(
		`insert into learner.review_logs
		   (id, attempt_id, learner_item_id, track, grade, state_before, state_after,
		    fsrs_before, fsrs_after, mapping_version, params_version, fsrs_lib_version, reviewed_at)
		 values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,'map-v1','fsrs-params-v1','6.0.1',$10)`,
		[
			randomUUID(),
			attemptId,
			input.itemId,
			input.track,
			input.grade,
			input.stateBefore,
			input.stateAfter,
			input.fsrsBefore ? JSON.stringify(input.fsrsBefore) : null,
			JSON.stringify(input.fsrsAfter),
			input.now
		]
	);
}

function matches(value: string, row: DbRow): boolean {
	const candidate = normalizeAnswer(value);
	return [row.correction, ...(row.alternatives ?? [])].some((item) => normalizeAnswer(item) === candidate);
}

/**
 * Completa el primer encuentro o responde una actividad de error.
 * - first encounter: noticed + pista receptiva (newFsrsCard); no productiva.
 * - error_choice (receptiva): choice = original|correction; actualiza receptiva;
 *   si acierta y no hay productiva, pasa a recognized + productiva nueva.
 * - error_fix (productiva): escribe la corrección; actualiza productiva.
 * No escribe ScoreObservation/estimates; ítem privado.
 */
export async function answerErrorReview(
	learnerId: string,
	id: string,
	input: { mode?: string; choice?: string; answer?: string; now?: Date }
): Promise<{ ok: true; correct: boolean | null; next: string | null; turn: ErrorTurnView | null } | { ok: false; error: string }> {
	const loaded = await loadErrorItem(learnerId, id);
	if (!loaded) return { ok: false, error: 'not_found' };
	const { row, item } = loaded;
	const now = input.now ?? new Date();
	if (input.mode === 'first' || (input.mode === undefined && item.mastery === 'captured')) {
		const receptive = item.receptive ?? (await newFsrsCard(now, { enableFuzz: false }));
		await pool.query(
			`update learner.learner_items set mastery_state = 'noticed', receptive_fsrs = $3::jsonb, updated_at = now()
			  where id = $1 and learner_id = $2`,
			[item.id, learnerId, JSON.stringify(receptive)]
		);
		await recordErrorAttempt({
			learnerId,
			row,
			itemId: item.id,
			mode: 'first_encounter',
			track: null,
			grade: null,
			stateBefore: item.mastery,
			stateAfter: 'noticed',
			fsrsBefore: item.receptive,
			fsrsAfter: receptive,
			response: {},
			correct: null,
			now
		});
		return { ok: true, correct: null, next: 'error_choice', turn: await getErrorTurn(learnerId, id) };
	}
	if (input.mode === 'choice' || (input.mode === undefined && !item.productive)) {
		const correct = input.choice === 'correction';
		const current = item.receptive ?? (await newFsrsCard(now, { enableFuzz: false }));
		const nextReceptive = await reviewFsrsCard(current, correct ? 'good' : 'again', now, { enableFuzz: false });
		if (correct && !item.productive) {
			const productive = await newFsrsCard(now, { enableFuzz: false });
			await pool.query(
				`update learner.learner_items set mastery_state = 'recognized', receptive_fsrs = $3::jsonb, productive_fsrs = $4::jsonb, updated_at = now()
				  where id = $1 and learner_id = $2`,
				[item.id, learnerId, JSON.stringify(nextReceptive), JSON.stringify(productive)]
			);
			await recordErrorAttempt({
				learnerId,
				row,
				itemId: item.id,
				mode: 'error_choice',
				track: 'receptive',
				grade: 'good',
				stateBefore: item.mastery,
				stateAfter: 'recognized',
				fsrsBefore: item.receptive,
				fsrsAfter: nextReceptive,
				response: { choice: input.choice ?? null },
				correct: true,
				now
			});
			return { ok: true, correct: true, next: 'error_fix', turn: await getErrorTurn(learnerId, id) };
		}
		await pool.query(
			`update learner.learner_items set receptive_fsrs = $3::jsonb, updated_at = now() where id = $1 and learner_id = $2`,
			[item.id, learnerId, JSON.stringify(nextReceptive)]
		);
		await recordErrorAttempt({
			learnerId,
			row,
			itemId: item.id,
			mode: 'error_choice',
			track: 'receptive',
			grade: correct ? 'good' : 'again',
			stateBefore: item.mastery,
			stateAfter: item.mastery,
			fsrsBefore: item.receptive,
			fsrsAfter: nextReceptive,
			response: { choice: input.choice ?? null },
			correct,
			now
		});
		return { ok: true, correct, next: 'error_choice', turn: await getErrorTurn(learnerId, id) };
	}
	// error_fix: productiva
	const correct = matches(input.answer ?? '', row);
	const current = item.productive ?? (await newFsrsCard(now, { enableFuzz: false }));
	const nextProductive = await reviewFsrsCard(current, correct ? 'good' : 'again', now, { enableFuzz: false });
	const mastery = correct && ['recognized', 'noticed', 'captured'].includes(item.mastery) ? 'produced_cued' : item.mastery;
	await pool.query(
		`update learner.learner_items set mastery_state = $3, productive_fsrs = $4::jsonb, updated_at = now() where id = $1 and learner_id = $2`,
		[item.id, learnerId, mastery, JSON.stringify(nextProductive)]
	);
	await recordErrorAttempt({
		learnerId,
		row,
		itemId: item.id,
		mode: 'error_fix',
		track: 'productive',
		grade: correct ? 'good' : 'again',
		stateBefore: item.mastery,
		stateAfter: mastery,
		fsrsBefore: item.productive,
		fsrsAfter: nextProductive,
		response: { answer: input.answer ?? '' },
		correct,
		now
	});
	return { ok: true, correct, next: correct ? null : 'error_fix', turn: correct ? null : await getErrorTurn(learnerId, id) };
}

/** H-608 · exportación de error_reviews (sin texto en logs). */
export async function exportErrorReviews(learnerId: string): Promise<ErrorReviewRow[]> {
	return listErrorReviews(learnerId);
}

/** H-608 · borrado de error_reviews del aprendiz (ítems caen por cascade del error). */
export async function eraseErrorReviews(learnerId: string): Promise<number> {
	const result = await pool.query(`delete from learner.error_reviews where learner_id = $1`, [learnerId]);
	return result.rowCount ?? 0;
}

export type { ErrorCandidate, ErrorType };
export { shortPattern };
