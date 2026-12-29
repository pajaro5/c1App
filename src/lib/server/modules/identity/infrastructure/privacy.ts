/**
 * H-608 · Acceso a datos de privacidad del módulo identity (dueño de
 * `identity.data_requests`, `identity.deletion_intents`, `identity.erasure_log`,
 * `identity.consents`, `identity.users` y `public.audit_log`).
 *
 * Lo usa el orquestador `src/lib/server/privacy.ts` (composición script-safe).
 * Todo el SQL de este módulo vive aquí; el orquestador no consulta tablas de
 * identidad directamente. Los datos personales no se registran en logs: los
 * recuentos y motivos de auditoría no llevan correo, nombre ni contenido.
 */
import type pg from 'pg';
import { sha256Hex } from './hashing';
import { uuidv7 } from './ids';

type Pool = pg.Pool;
type Client = pg.PoolClient;

export interface PrivacyUserInfo {
	id: string;
	email: string;
	displayName: string;
	role: string | null;
	status: string;
	createdAt: Date;
}

export interface DataRequestRecord {
	id: string;
	userId: string;
	kind: 'export' | 'deletion';
	status: string;
	origin: 'user' | 'inactivity';
	requestedAt: Date;
	dueAt: Date | null;
	expiresAt: Date | null;
	payload?: Buffer | null;
	payloadFilename?: string | null;
	payloadMime?: string | null;
	payloadSize?: number | null;
	modulesConfirmed: string[];
	failureCode: string | null;
	completedAt: Date | null;
}

export interface DeletionIntentRecord {
	id: string;
	userId: string;
	expiresAt: Date;
}

export interface ActiveDeletionRow {
	id: string;
	status: 'grace' | 'processing';
	requestedAt: Date;
	dueAt: Date | null;
}

export interface InactiveLearnerRow {
	id: string;
	lastSeenAt: Date;
}

export interface AuditInput {
	actorId?: string | null;
	action: string;
	subjectType?: string | null;
	subjectId?: string | null;
	details?: Record<string, unknown>;
	at: Date;
}

function toRequest(row: Record<string, unknown>): DataRequestRecord {
	return {
		id: String(row.id),
		userId: String(row.user_id),
		kind: row.kind === 'deletion' ? 'deletion' : 'export',
		status: String(row.status),
		origin: row.origin === 'inactivity' ? 'inactivity' : 'user',
		requestedAt: row.requested_at as Date,
		dueAt: (row.due_at as Date | null) ?? null,
		expiresAt: (row.expires_at as Date | null) ?? null,
		payload: (row.payload as Buffer | null) ?? null,
		payloadFilename: (row.payload_filename as string | null) ?? null,
		payloadMime: (row.payload_mime as string | null) ?? null,
		payloadSize: (row.payload_size as number | null) ?? null,
		modulesConfirmed: Array.isArray(row.modules_confirmed)
			? (row.modules_confirmed as string[])
			: [],
		failureCode: (row.failure_code as string | null) ?? null,
		completedAt: (row.completed_at as Date | null) ?? null
	};
}

export async function recordPrivacyAudit(pool: Pool, input: AuditInput): Promise<void> {
	await pool.query(
		`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
		 values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
		[
			uuidv7(),
			input.actorId ?? null,
			input.action,
			input.subjectType ?? null,
			input.subjectId ?? null,
			JSON.stringify(input.details ?? {}),
			input.at
		]
	);
}

/** Datos de identidad que sí entran en la exportación (nunca sesiones/tokens). */
export async function getPrivacyUser(pool: Pool, userId: string): Promise<PrivacyUserInfo | null> {
	const result = await pool.query(
		`select u.id, u.email, u.display_name, u.status, u.created_at, r.role
		   from identity.users u
		   left join identity.user_roles r on r.user_id = u.id
		  where u.id = $1
		  limit 1`,
		[userId]
	);
	const row = result.rows[0] as Record<string, unknown> | undefined;
	if (!row) return null;
	return {
		id: String(row.id),
		email: String(row.email),
		displayName: String(row.display_name),
		role: (row.role as string | null) ?? null,
		status: String(row.status),
		createdAt: row.created_at as Date
	};
}

export async function listConsentsForExport(pool: Pool, userId: string): Promise<unknown[]> {
	const result = await pool.query(
		`select id, kind, subject_id, document_version, granted_at, revoked_at
		   from identity.consents
		  where user_id = $1
		  order by granted_at asc, id asc`,
		[userId]
	);
	return result.rows as unknown[];
}

export async function getActiveDeletionRequest(
	pool: Pool,
	userId: string
): Promise<ActiveDeletionRow | null> {
	const result = await pool.query(
		`select id, status, requested_at, due_at
		   from identity.data_requests
		  where user_id = $1 and kind = 'deletion' and status in ('grace','processing')
		  order by requested_at desc
		  limit 1`,
		[userId]
	);
	const row = result.rows[0] as Record<string, unknown> | undefined;
	if (!row) return null;
	return {
		id: String(row.id),
		status: row.status === 'processing' ? 'processing' : 'grace',
		requestedAt: row.requested_at as Date,
		dueAt: (row.due_at as Date | null) ?? null
	};
}

/** ¿Ya pidió una exportación en el día local del aprendiz? (máx. 1/día). */
export async function hasExportToday(
	pool: Pool,
	userId: string,
	now: Date,
	timeZone: string
): Promise<boolean> {
	const result = await pool.query(
		`select 1 from identity.data_requests
		  where user_id = $1 and kind = 'export'
		    and status in ('requested','processing','ready','failed')
		    and requested_at >= (date_trunc('day', $2::timestamptz at time zone $3) at time zone $3)
		  limit 1`,
		[userId, now, timeZone]
	);
	return result.rowCount !== null && result.rowCount > 0;
}

export async function createExportRequest(
	pool: Pool,
	input: { id: string; userId: string; at: Date; expiresAt: Date }
): Promise<void> {
	await pool.query(
		`insert into identity.data_requests
		   (id, user_id, kind, status, requested_at, expires_at)
		 values ($1, $2, 'export', 'requested', $3, $4)`,
		[input.id, input.userId, input.at, input.expiresAt]
	);
}

export async function listRequestedExports(pool: Pool, limit = 10): Promise<DataRequestRecord[]> {
	const result = await pool.query(
		`select * from identity.data_requests
		  where kind = 'export' and status = 'requested'
		  order by requested_at asc
		  limit $1`,
		[limit]
	);
	return result.rows.map((row) => toRequest(row as Record<string, unknown>));
}

export async function markExportReady(
	pool: Pool,
	input: {
		id: string;
		payload: Buffer;
		filename: string;
		mime: string;
		size: number;
		at: Date;
	}
): Promise<void> {
	await pool.query(
		`update identity.data_requests
		    set status = 'ready', payload = $2::bytea, payload_filename = $3,
		        payload_mime = $4, payload_size = $5, completed_at = $6, failure_code = null
		  where id = $1 and kind = 'export' and status = 'requested'`,
		[input.id, input.payload, input.filename, input.mime, input.size, input.at]
	);
}

export async function markExportFailed(
	pool: Pool,
	input: { id: string; failureCode: string; at: Date }
): Promise<void> {
	await pool.query(
		`update identity.data_requests
		    set status = 'failed', failure_code = $2, completed_at = $3
		  where id = $1 and kind = 'export' and status = 'requested'`,
		[input.id, input.failureCode, input.at]
	);
}

/**
 * Borra las exportaciones caducadas (24 h) y sus payloads; devuelve las filas
 * eliminadas para auditarlas sin PII. También limpia payloads de peticiones
 * ya caducadas que siguieran en estado ready.
 */
export async function takeExpiredExports(
	pool: Pool,
	now: Date
): Promise<Array<{ id: string; userId: string }>> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const rows = await client.query(
			`select id, user_id from identity.data_requests
			  where kind = 'export'
			    and ((expires_at is not null and expires_at <= $1)
			         or (status in ('ready','failed') and expires_at is null and completed_at <= $1 - interval '24 hours'))
			  for update`,
			[now]
		);
		const expired = (rows.rows as Array<Record<string, unknown>>).map((row) => ({
			id: String(row.id),
			userId: String(row.user_id)
		}));
		if (expired.length > 0) {
			await client.query(
				`delete from identity.data_requests
				  where id = any($1::uuid[])`,
				[expired.map((row) => row.id)]
			);
		}
		await client.query('commit');
		return expired;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

export async function getLatestExportForUser(
	pool: Pool,
	userId: string
): Promise<DataRequestRecord | null> {
	const result = await pool.query(
		`select * from identity.data_requests
		  where user_id = $1 and kind = 'export'
		  order by requested_at desc
		  limit 1`,
		[userId]
	);
	const row = result.rows[0] as Record<string, unknown> | undefined;
	return row ? toRequest(row) : null;
}

export async function getExportForDownload(
	pool: Pool,
	input: { id: string; userId: string }
): Promise<DataRequestRecord | null> {
	const result = await pool.query(
		`select * from identity.data_requests
		  where id = $1 and user_id = $2 and kind = 'export'
		  limit 1`,
		[input.id, input.userId]
	);
	const row = result.rows[0] as Record<string, unknown> | undefined;
	return row ? toRequest(row) : null;
}

export async function deleteExportRequest(pool: Pool, id: string): Promise<void> {
	await pool.query(`delete from identity.data_requests where id = $1 and kind = 'export'`, [id]);
}

/** H-608 · Crea una intención de borrado (re-auth con enlace mágico). */
export async function createDeletionIntent(
	pool: Pool,
	input: { userId: string; tokenHash: string; expiresAt: Date; at: Date }
): Promise<DeletionIntentRecord> {
	const id = uuidv7();
	await pool.query(
		`insert into identity.deletion_intents (id, user_id, token_hash, expires_at, created_at)
		 values ($1, $2, $3, $4, $5)`,
		[id, input.userId, input.tokenHash, input.expiresAt, input.at]
	);
	// Limpia intenciones vencidas/usadas antiguas (no es dato de negocio).
	await pool.query(
		`delete from identity.deletion_intents
		  where expires_at <= $1 or (used_at is not null and used_at <= $1 - interval '1 day')`,
		[input.at]
	);
	return { id, userId: input.userId, expiresAt: input.expiresAt };
}

export async function getValidDeletionIntent(
	pool: Pool,
	input: { userId: string; tokenHash: string; now: Date }
): Promise<DeletionIntentRecord | null> {
	const result = await pool.query(
		`select id, user_id, expires_at from identity.deletion_intents
		  where user_id = $1 and token_hash = $2 and used_at is null and expires_at > $3
		  limit 1`,
		[input.userId, input.tokenHash, input.now]
	);
	const row = result.rows[0] as Record<string, unknown> | undefined;
	if (!row) return null;
	return { id: String(row.id), userId: String(row.user_id), expiresAt: row.expires_at as Date };
}

export function hashDeletionToken(token: string): string {
	return sha256Hex(token);
}

/**
 * Confirma el borrado tras la re-autenticación: valida la intención, desactiva
 * la cuenta, revoca todas las sesiones y crea la solicitud en gracia. Todo en
 * una transacción; la auditoría no lleva PII.
 */
export async function createDeletionRequestTx(
	pool: Pool,
	input: {
		intentId: string;
		userId: string;
		at: Date;
		dueAt: Date;
		graceDays: number;
	}
): Promise<{ id: string; dueAt: Date } | { error: 'intent_invalid' | 'deletion_exists' | 'user_invalid' }> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const intent = await client.query(
			`select id from identity.deletion_intents
			  where id = $1 and user_id = $2 and used_at is null and expires_at > $3
			  for update`,
			[input.intentId, input.userId, input.at]
		);
		if (intent.rowCount === 0) {
			await client.query('rollback');
			return { error: 'intent_invalid' };
		}
		const user = await client.query(
			`select id, status from identity.users where id = $1 for update`,
			[input.userId]
		);
		const userRow = user.rows[0] as { status?: unknown } | undefined;
		if (!userRow || userRow.status !== 'active') {
			await client.query('rollback');
			return { error: 'user_invalid' };
		}
		const existing = await client.query(
			`select 1 from identity.data_requests
			  where user_id = $1 and kind = 'deletion' and status in ('grace','processing')
			  limit 1`,
			[input.userId]
		);
		if (existing.rowCount !== null && existing.rowCount > 0) {
			await client.query('rollback');
			return { error: 'deletion_exists' };
		}
		const requestId = uuidv7();
		await client.query(
			`insert into identity.data_requests
			   (id, user_id, kind, status, requested_at, due_at)
			 values ($1, $2, 'deletion', 'grace', $3, $4)`,
			[requestId, input.userId, input.at, input.dueAt]
		);
		await client.query(
			`update identity.users set status = 'disabled', disabled_at = $2 where id = $1`,
			[input.userId, input.at]
		);
		await client.query(`delete from identity.sessions where user_id = $1`, [input.userId]);
		await client.query(
			`update identity.deletion_intents set used_at = $2 where id = $1`,
			[input.intentId, input.at]
		);
		await client.query(
			`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
			 values ($1, $2, 'privacy.deletion_requested', 'user', $3, $4::jsonb, $5)`,
			[
				uuidv7(),
				input.userId,
				input.userId,
				JSON.stringify({ due_at: input.dueAt.toISOString(), grace_days: input.graceDays }),
				input.at
			]
		);
		await client.query('commit');
		return { id: requestId, dueAt: input.dueAt };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

/** Cancela el borrado durante la gracia: cuenta activa otra vez con sus datos. */
export async function cancelDeletionTx(
	pool: Pool,
	input: { userId: string; at: Date }
): Promise<{ status: 'cancelled' | 'not_grace' }> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const request = await client.query(
			`select id, due_at from identity.data_requests
			  where user_id = $1 and kind = 'deletion' and status = 'grace'
			  order by requested_at desc
			  limit 1
			  for update`,
			[input.userId]
		);
		const row = request.rows[0] as Record<string, unknown> | undefined;
		if (!row || !(row.due_at as Date) || (row.due_at as Date).getTime() <= input.at.getTime()) {
			await client.query('rollback');
			return { status: 'not_grace' };
		}
		await client.query(
			`update identity.data_requests set status = 'cancelled', completed_at = $2 where id = $1`,
			[String(row.id), input.at]
		);
		await client.query(
			`update identity.users set status = 'active', disabled_at = null where id = $1`,
			[input.userId]
		);
		await client.query(
			`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
			 values ($1, $2, 'privacy.deletion_cancelled', 'user', $3, $4::jsonb, $5)`,
			[uuidv7(), input.userId, input.userId, JSON.stringify({}), input.at]
		);
		await client.query('commit');
		return { status: 'cancelled' };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

export async function listDueDeletions(
	pool: Pool,
	now: Date,
	limit = 25
): Promise<Array<{ id: string; userId: string; dueAt: Date; origin: 'user' | 'inactivity' }>> {
	const result = await pool.query(
		`select id, user_id, due_at, origin from identity.data_requests
		  where kind = 'deletion' and status in ('grace','failed','processing') and due_at <= $1
		  order by due_at asc
		  limit $2`,
		[now, limit]
	);
	return (result.rows as Array<Record<string, unknown>>).map((row) => ({
		id: String(row.id),
		userId: String(row.user_id),
		dueAt: row.due_at as Date,
		origin: row.origin === 'inactivity' ? 'inactivity' : 'user'
	}));
}

/**
 * H-608 · Reclama un learner inactivo para borrarlo sin aviso ni gracia:
 * re-verifica dentro de la transacción (activo, learner, sin sign-in posterior
 * al corte, sin otra solicitud) y crea una solicitud de borrado con
 * `origin='inactivity'` y `due_at=now`, desactivando la cuenta y revocando
 * sesiones. El pipeline de borrado vencido la procesa igual que una solicitud
 * normal (y reintenta si un módulo falla).
 */
export async function claimInactiveDeletionRequest(
	pool: Pool,
	input: { userId: string; cutoff: Date; at: Date }
): Promise<{ status: 'claimed'; requestId: string } | { status: 'skipped' }> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const user = await client.query(
			`select u.id, u.status,
			        coalesce(
			          (select max(a.at) from public.audit_log a
			            where a.actor_id = u.id and a.action = 'identity.sign_in'),
			          u.created_at
			        ) as last_seen_at
			   from identity.users u
			   join identity.user_roles r on r.user_id = u.id and r.role = 'learner'
			  where u.id = $1
			  for update of u`,
			[input.userId]
		);
		const row = user.rows[0] as Record<string, unknown> | undefined;
		if (!row || row.status !== 'active') {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		if ((row.last_seen_at as Date).getTime() > input.cutoff.getTime()) {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		const existing = await client.query(
			`select 1 from identity.data_requests
			  where user_id = $1 and kind = 'deletion' and status in ('grace','processing','failed')
			  limit 1`,
			[input.userId]
		);
		if (existing.rowCount !== null && existing.rowCount > 0) {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		const requestId = uuidv7();
		await client.query(
			`insert into identity.data_requests
			   (id, user_id, kind, status, origin, requested_at, due_at)
			 values ($1, $2, 'deletion', 'grace', 'inactivity', $3, $3)`,
			[requestId, input.userId, input.at]
		);
		await client.query(
			`update identity.users set status = 'disabled', disabled_at = $2 where id = $1`,
			[input.userId, input.at]
		);
		await client.query(`delete from identity.sessions where user_id = $1`, [input.userId]);
		await client.query(
			`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
			 values ($1, null, 'privacy.inactive_account_erasure_started', 'user', $2, $3::jsonb, $4)`,
			[uuidv7(), input.userId, JSON.stringify({ reason: 'inactivity', months: 3 }), input.at]
		);
		await client.query('commit');
		return { status: 'claimed', requestId };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

export async function markDeletionProcessing(pool: Pool, id: string): Promise<void> {
	await pool.query(
		`update identity.data_requests set status = 'processing', failure_code = null
		  where id = $1 and kind = 'deletion' and status in ('grace','failed','processing')`,
		[id]
	);
}

export async function markDeletionFailed(
	pool: Pool,
	input: { id: string; modulesConfirmed: string[]; failureCode: string }
): Promise<void> {
	await pool.query(
		`update identity.data_requests
		    set status = 'failed', modules_confirmed = $2::text[], failure_code = $3
		  where id = $1 and kind = 'deletion'`,
		[input.id, input.modulesConfirmed, input.failureCode]
	);
}

async function eraseIdentityRows(
	client: Client,
	input: {
		userId: string;
		email: string;
		at: Date;
		reason: 'deletion' | 'inactivity';
		counts: Record<string, number>;
		modules: string[];
	}
): Promise<void> {
	const lowerEmail = input.email.trim().toLowerCase();
	// Invitaciones (incluida la aceptada, que referencia al usuario) y tokens de
	// verificación del correo: contienen el correo y no se conservan.
	await client.query(
		`delete from identity.invitations
		  where accepted_user_id = $1 or lower(email) = $2`,
		[input.userId, lowerEmail]
	);
	await client.query(`delete from identity.verification_tokens where identifier = $1`, [lowerEmail]);
	await client.query(`delete from identity.accounts where user_id = $1`, [input.userId]);
	await client.query(`delete from identity.sessions where user_id = $1`, [input.userId]);
	await client.query(`delete from identity.admin_capabilities where user_id = $1`, [input.userId]);
	await client.query(`delete from identity.user_roles where user_id = $1`, [input.userId]);
	// Los consentimientos se conservan sin FK (user_id pseudónimo, §5.3).
	await client.query(`delete from identity.data_requests where user_id = $1`, [input.userId]);
	await client.query(`delete from identity.deletion_intents where user_id = $1`, [input.userId]);
	await client.query(`delete from identity.users where id = $1`, [input.userId]);
	await client.query(
		`insert into identity.erasure_log (user_id, erased_at) values ($1, $2)
		 on conflict (user_id) do update set erased_at = excluded.erased_at`,
		[input.userId, input.at]
	);
	await client.query(
		`insert into public.audit_log (id, actor_id, action, subject_type, subject_id, details, at)
		 values ($1, null, $2, 'user', $3, $4::jsonb, $5)`,
		[
			uuidv7(),
			input.reason === 'inactivity'
				? 'privacy.inactive_account_erased'
				: 'privacy.account_deletion_completed',
			input.userId,
			JSON.stringify({
				reason: input.reason,
				modules: input.modules,
				counts: input.counts
			}),
			input.at
		]
	);
}

/**
 * Cierra el borrado de una cuenta (solicitud vencida): borra identidad y
 * escribe `erasure_log` + auditoría en una transacción. Los módulos ya
 * borraron sus datos; si el usuario ya no existe, es idempotente.
 */
export async function completeIdentityErasure(
	pool: Pool,
	input: {
		userId: string;
		at: Date;
		counts: Record<string, number>;
		modules: string[];
		reason?: 'deletion' | 'inactivity';
	}
): Promise<{ erased: boolean }> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const user = await client.query(
			`select id, email from identity.users where id = $1 for update`,
			[input.userId]
		);
		const row = user.rows[0] as Record<string, unknown> | undefined;
		if (!row) {
			await client.query(
				`insert into identity.erasure_log (user_id, erased_at) values ($1, $2)
				 on conflict (user_id) do update set erased_at = excluded.erased_at`,
				[input.userId, input.at]
			);
			await client.query(`delete from identity.data_requests where user_id = $1`, [input.userId]);
			await client.query(`delete from identity.deletion_intents where user_id = $1`, [
				input.userId
			]);
			await client.query('commit');
			return { erased: false };
		}
		await eraseIdentityRows(client, {
			userId: input.userId,
			email: String(row.email),
			at: input.at,
			reason: input.reason ?? 'deletion',
			counts: input.counts,
			modules: input.modules
		});
		await client.query('commit');
		return { erased: true };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

/** Candidatos a borrado por inactividad (learners activos sin entrar desde `cutoff`). */
export async function listInactiveLearners(
	pool: Pool,
	input: { cutoff: Date; limit?: number }
): Promise<InactiveLearnerRow[]> {
	const result = await pool.query(
		`select u.id,
		        coalesce(
		          (select max(a.at) from public.audit_log a
		            where a.actor_id = u.id and a.action = 'identity.sign_in'),
		          u.created_at
		        ) as last_seen_at
		   from identity.users u
		   join identity.user_roles r on r.user_id = u.id and r.role = 'learner'
		  where u.status = 'active'
		    and coalesce(
		          (select max(a.at) from public.audit_log a
		            where a.actor_id = u.id and a.action = 'identity.sign_in'),
		          u.created_at
		        ) <= $1
		    and not exists (
		          select 1 from identity.data_requests d
		           where d.user_id = u.id and d.kind = 'deletion'
		             and d.status in ('grace','processing','failed')
		        )
		  order by last_seen_at asc
		  limit $2`,
		[input.cutoff, input.limit ?? 100]
	);
	return (result.rows as Array<Record<string, unknown>>).map((row) => ({
		id: String(row.id),
		lastSeenAt: row.last_seen_at as Date
	}));
}

/**
 * Borrado por inactividad: re-verifica dentro de la transacción que el learner
 * sigue activo, sin solicitud de borrado y sin sign-in posterior a `cutoff`
 * (evita borrar a alguien que acaba de entrar mientras corría el job).
 */
export async function completeInactiveErasure(
	pool: Pool,
	input: {
		userId: string;
		cutoff: Date;
		at: Date;
		counts: Record<string, number>;
		modules: string[];
	}
): Promise<{ status: 'erased' | 'skipped' }> {
	const client = await pool.connect();
	try {
		await client.query('begin');
		const user = await client.query(
			`select u.id, u.email, u.status,
			        coalesce(
			          (select max(a.at) from public.audit_log a
			            where a.actor_id = u.id and a.action = 'identity.sign_in'),
			          u.created_at
			        ) as last_seen_at
			   from identity.users u
			   join identity.user_roles r on r.user_id = u.id and r.role = 'learner'
			  where u.id = $1
			  for update of u`,
			[input.userId]
		);
		const row = user.rows[0] as Record<string, unknown> | undefined;
		if (!row || row.status !== 'active') {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		const lastSeen = row.last_seen_at as Date;
		if (lastSeen.getTime() > input.cutoff.getTime()) {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		const activeDeletion = await client.query(
			`select 1 from identity.data_requests
			  where user_id = $1 and kind = 'deletion' and status in ('grace','processing','failed')
			  limit 1`,
			[input.userId]
		);
		if (activeDeletion.rowCount !== null && activeDeletion.rowCount > 0) {
			await client.query('rollback');
			return { status: 'skipped' };
		}
		await eraseIdentityRows(client, {
			userId: input.userId,
			email: String(row.email),
			at: input.at,
			reason: 'inactivity',
			counts: input.counts,
			modules: input.modules
		});
		await client.query('commit');
		return { status: 'erased' };
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}

/** Limpia intenciones de borrado vencidas (no se auditan: no son datos de negocio). */
export async function cleanupExpiredDeletionIntents(pool: Pool, now: Date): Promise<number> {
	const result = await pool.query(
		`delete from identity.deletion_intents
		  where expires_at <= $1 or (used_at is not null and used_at <= $1 - interval '1 day')`,
		[now]
	);
	return result.rowCount ?? 0;
}
