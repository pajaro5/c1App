/**
 * Esquema `identity` (arquitectura §7, v0.3.5) + `public.audit_log`.
 *
 * Dueño: módulo identity. Ningún otro módulo importa este archivo; las rutas
 * hablan con la capa `application` (o con el composition root `$lib/server/auth`).
 */
import { sql } from 'drizzle-orm';
import {
	check,
	index,
	integer,
	jsonb,
	pgSchema,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

export const identitySchema = pgSchema('identity');

/** Cuenta (persona). `status` no tiene 'invited': la invitación vive en `invitations` (RN-56). */
export const users = identitySchema.table(
	'users',
	{
		id: uuid('id').primaryKey(),
		email: text('email').notNull(),
		emailVerified: timestamp('email_verified', { withTimezone: true }),
		displayName: text('display_name').notNull(),
		status: text('status').notNull().default('active'),
		disabledAt: timestamp('disabled_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('users_email_lower').on(sql`lower(${t.email})`),
		check('users_status_check', sql`${t.status} in ('active','disabled')`),
		check(
			'users_disabled_consistency',
			sql`(${t.status} = 'disabled') = (${t.disabledAt} is not null)`
		)
	]
);

/**
 * Roles por persona (ADR-035). El modelo admite varios; en el MVP el índice
 * único `user_roles_one_role_mvp` impone "una cuenta, un rol".
 */
export const userRoles = identitySchema.table(
	'user_roles',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		role: text('role').notNull(),
		grantedBy: uuid('granted_by').references(() => users.id),
		grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.role] }),
		uniqueIndex('user_roles_one_role_mvp').on(t.userId),
		check('user_roles_role_check', sql`${t.role} in ('learner','tutor','admin')`)
	]
);

/** Capacidades del admin. Regla de aplicación (con test): solo una cuenta con rol 'admin' tiene capacidades. */
export const adminCapabilities = identitySchema.table(
	'admin_capabilities',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		capability: text('capability').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.userId, t.capability] }),
		check('admin_capabilities_capability_check', sql`${t.capability} in ('platform','curator')`)
	]
);

/**
 * Registro cerrado (RN-56): la invitación se acepta al iniciar sesión con ese correo.
 * `invited_by` es nulo solo para `pnpm admin:bootstrap`.
 */
export const invitations = identitySchema.table(
	'invitations',
	{
		id: uuid('id').primaryKey(),
		email: text('email').notNull(),
		role: text('role').notNull(),
		capabilities: text('capabilities')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		invitedBy: uuid('invited_by').references(() => users.id),
		status: text('status').notNull().default('pending'),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		acceptedUserId: uuid('accepted_user_id').references(() => users.id),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('invitations_one_pending_per_email')
			.on(sql`lower(${t.email})`)
			.where(sql`${t.status} = 'pending'`),
		check('invitations_role_check', sql`${t.role} in ('learner','tutor','admin')`),
		check('invitations_status_check', sql`${t.status} in ('pending','accepted','revoked')`),
		check(
			'invitations_accepted_user_check',
			sql`(${t.status} = 'accepted') = (${t.acceptedUserId} is not null)`
		),
		check(
			'invitations_capabilities_check',
			sql`${t.role} = 'admin' or ${t.capabilities} = '{}'::text[]`
		)
	]
);

/** Auth.js: cuentas de proveedores externos (Google). Sin access_token ni refresh_token (ADR-029). */
export const accounts = identitySchema.table(
	'accounts',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		provider: text('provider').notNull(),
		providerAccountId: text('provider_account_id').notNull()
	},
	(t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })]
);

/** Auth.js: sesiones en base de datos (RN-58: revocables). */
export const sessions = identitySchema.table(
	'sessions',
	{
		sessionToken: text('session_token').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		expires: timestamp('expires', { withTimezone: true }).notNull()
	},
	(t) => [index('sessions_user').on(t.userId)]
);

/**
 * Auth.js: enlace mágico y código de 6 dígitos (RN-57). `token` es el hash que
 * calcula Auth.js: sha256(<código><AUTH_SECRET>) en hexadecimal.
 */
export const verificationTokens = identitySchema.table(
	'verification_tokens',
	{
		identifier: text('identifier').notNull(),
		token: text('token').notNull(),
		expires: timestamp('expires', { withTimezone: true }).notNull(),
		failedAttempts: integer('failed_attempts').notNull().default(0)
	},
	(t) => [
		primaryKey({ columns: [t.identifier, t.token] }),
		check(
			'verification_tokens_failed_attempts_check',
			sql`${t.failedAttempts} between 0 and 5`
		)
	]
);

/**
 * H-306 · Consentimientos (privacidad.md §3; modelo-datos §3.1; RN-69;
 * CU-01/CU-24). Una fila = una concesión con la versión exacta del documento;
 * nunca se edita: revocar pone `revoked_at` y volver a dar crea otra fila.
 *
 * - Índice único parcial `consents_one_active`: como máximo una fila activa
 *   (`revoked_at is null`) por (user, kind, subject); el `coalesce` trata
 *   `subject_id null` como el mismo sujeto.
 * - `user_id` **no tiene FK** a `identity.users` (H-608, privacidad.md §5.3):
 *   los consentimientos son prueba y se conservan sin correo ni nombre cuando
 *   se borra la cuenta; el `user_id` queda como identificador pseudónimo. La
 *   migración `0035_h608_privacy` elimina la FK que existía desde `0012`.
 * - La inmutabilidad de las columnas de la concesión y el paso único
 *   null→fecha de `revoked_at` se refuerzan con un trigger en la migración
 *   `0012_consents` (no editable desde el servicio).
 */
export const consents = identitySchema.table(
	'consents',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id').notNull(),
		kind: text('kind').notNull(),
		subjectId: uuid('subject_id'),
		documentVersion: text('document_version').notNull(),
		grantedAt: timestamp('granted_at', { withTimezone: true }).notNull(),
		revokedAt: timestamp('revoked_at', { withTimezone: true })
	},
	(t) => [
		uniqueIndex('consents_one_active')
			.on(
				t.userId,
				t.kind,
				sql`coalesce(${t.subjectId}, '00000000-0000-0000-0000-000000000000'::uuid)`
			)
			.where(sql`${t.revokedAt} is null`),
		check(
			'consents_kind_check',
			sql`${t.kind} in ('privacy_notice','llm_transfer','voice_recording')`
		),
		check(
			'consents_revoked_check',
			sql`${t.revokedAt} is null or ${t.revokedAt} >= ${t.grantedAt}`
		)
	]
);

/**
 * `public.audit_log` (arquitectura §7): solo inserción, sin datos personales en
 * claro; un correo va como HMAC. Lo escribe identity.
 */
export const auditLog = pgTable(
	'audit_log',
	{
		id: uuid('id').primaryKey(),
		actorId: uuid('actor_id'),
		action: text('action').notNull(),
		subjectType: text('subject_type'),
		subjectId: uuid('subject_id'),
		details: jsonb('details').notNull().default(sql`'{}'::jsonb`),
		at: timestamp('at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('audit_log_actor').on(t.actorId, t.at), index('audit_log_action').on(t.action, t.at)]
);

/**
 * H-608 · Solicitudes de datos (exportación y borrado de cuenta; privacidad.md
 * §4–§5/§10). El ZIP privado (`payload`) y `file_key` se guardan en la misma
 * fila vía el SQL de `identity/infrastructure/privacy.ts`; aquí se declaran las
 * columnas que consulta la capa de identidad (estado de gracia y acceso).
 */
export const dataRequests = identitySchema.table(
	'data_requests',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id').notNull(),
		kind: text('kind').notNull(),
		status: text('status').notNull(),
		origin: text('origin').notNull().default('user'),
		requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
		dueAt: timestamp('due_at', { withTimezone: true }),
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		modulesConfirmed: text('modules_confirmed')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		failureCode: text('failure_code'),
		completedAt: timestamp('completed_at', { withTimezone: true })
	},
	(t) => [
		check('data_requests_kind_check', sql`${t.kind} in ('export','deletion')`),
		check('data_requests_origin_check', sql`${t.origin} in ('user','inactivity')`),
		check(
			'data_requests_status_check',
			sql`${t.status} in ('requested','grace','processing','ready','completed','cancelled','failed')`
		),
		index('data_requests_user_kind_status').on(t.userId, t.kind, t.status),
		index('data_requests_due').on(t.kind, t.status, t.dueAt)
	]
);

/** H-608 · RN-81: marcas de borrado para reaplicarlo tras restaurar una copia. */
export const erasureLog = identitySchema.table('erasure_log', {
	userId: uuid('user_id').primaryKey(),
	erasedAt: timestamp('erased_at', { withTimezone: true }).notNull()
});

/** H-608 · Intenciones de borrado tras re-autenticarse con enlace mágico. */
export const deletionIntents = identitySchema.table(
	'deletion_intents',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		tokenHash: text('token_hash').notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		usedAt: timestamp('used_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('deletion_intents_token_hash_unique').on(t.tokenHash),
		index('deletion_intents_user').on(t.userId),
		index('deletion_intents_expires').on(t.expiresAt)
	]
);

export type UserRow = typeof users.$inferSelect;
export type ConsentRow = typeof consents.$inferSelect;
export type InvitationRow = typeof invitations.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type VerificationTokenRow = typeof verificationTokens.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
export type DataRequestRow = typeof dataRequests.$inferSelect;
export type ErasureLogRow = typeof erasureLog.$inferSelect;
export type DeletionIntentRow = typeof deletionIntents.$inferSelect;
