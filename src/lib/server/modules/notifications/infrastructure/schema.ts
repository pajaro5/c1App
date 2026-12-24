/**
 * Esquema `notifications` (H-208; notificaciones.md §7; migración 0009).
 *
 * - `notifications`: bandeja + registro de envío. Una fila por aviso; dedupe
 *   único `(template, recipient_id, dedupe_key)` (p. ej.
 *   `N-L1:<user>:<fecha local>`). `payload` solo lleva textos de plantilla.
 * - `preferences`: preferencias del aprendiz (sin fila = valores por defecto
 *   del dominio: 19:00, silencio 21:30–08:00, push off, email semanal on).
 * - `push_subscriptions`: suscripciones Web Push (endpoint único; keys
 *   p256dh/auth). Un usuario puede tener varias (varios navegadores).
 *
 * FKs entre esquemas (H-002: el schema no importa identity) declaradas a mano
 * en `drizzle/0009_notifications.sql`: recipient_id/user_id →
 * `identity.users(id)` ON DELETE CASCADE (el reset #190 las borra por
 * aplicación, no por cascada; la cascada es para borrar cuenta).
 *
 * `status`: queued (insertado, push en curso) → sent | partial; failed y
 * suppressed quedan en el CHECK de la spec pero R1 no los usa (el silencio se
 * descarta sin fila y la app siempre entrega el in-app).
 */
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	index,
	jsonb,
	pgSchema,
	text,
	time,
	timestamp,
	unique,
	uuid
} from 'drizzle-orm/pg-core';

export const notificationsSchema = pgSchema('notifications');

export const notifications = notificationsSchema.table(
	'notifications',
	{
		id: uuid('id').primaryKey(),
		recipientId: uuid('recipient_id').notNull(),
		template: text('template').notNull(),
		templateVersion: text('template_version').notNull(),
		dedupeKey: text('dedupe_key').notNull(),
		channels: text('channels').array().notNull(),
		payload: jsonb('payload').notNull(),
		status: text('status').notNull(),
		readAt: timestamp('read_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		sentAt: timestamp('sent_at', { withTimezone: true })
	},
	(t) => [
		unique('notifications_template_recipient_dedupe').on(t.template, t.recipientId, t.dedupeKey),
		index('notifications_inbox').on(t.recipientId, t.createdAt),
		check(
			'notifications_status_check',
			sql`${t.status} in ('queued','sent','partial','failed','suppressed')`
		),
		check(
			'notifications_channels_check',
			sql`cardinality(${t.channels}) >= 1 and ${t.channels} <@ array['app','email','push']::text[]`
		)
	]
);

export const preferences = notificationsSchema.table('preferences', {
	userId: uuid('user_id').primaryKey(),
	pushEnabled: boolean('push_enabled').notNull().default(false),
	reminderLocalTime: time('reminder_local_time').notNull().default('19:00'),
	quietFrom: time('quiet_from').notNull().default('21:30'),
	quietTo: time('quiet_to').notNull().default('08:00'),
	weeklyReviewEmail: boolean('weekly_review_email').notNull().default(true)
});

export const pushSubscriptions = notificationsSchema.table(
	'push_subscriptions',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id').notNull(),
		endpoint: text('endpoint').notNull(),
		keys: jsonb('keys').$type<{ p256dh: string; auth: string }>().notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		lastOkAt: timestamp('last_ok_at', { withTimezone: true })
	},
	(t) => [
		unique('push_subscriptions_endpoint_unique').on(t.endpoint),
		index('push_subscriptions_user').on(t.userId)
	]
);

export type NotificationRow = typeof notifications.$inferSelect;
export type PreferencesRow = typeof preferences.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
