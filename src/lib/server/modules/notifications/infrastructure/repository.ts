/**
 * Repositorio Drizzle de notifications (H-208): `notifications`,
 * `preferences` y `push_subscriptions` del esquema `notifications`.
 *
 * - El dedupe se garantiza con la unique
 *   `(template, recipient_id, dedupe_key)` + `onConflictDoNothing`: si ya
 *   existe, `insertNotificationIfAbsent` devuelve null y no se reenvía push.
 * - `markRead` solo toca filas del propio destinatario (nunca ajenas).
 * - `deleteAllForUser` es la operación del reset #190 (dentro de una
 *   transacción, contando filas); el orquestador la llama por aplicación.
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type {
	NewNotificationInput,
	NotificationsDeletion,
	NotificationsRepository,
	UpsertPushSubscriptionInput
} from '../../../ports/notifications';
import type {
	NotificationChannel,
	NotificationPreferences,
	NotificationRecord,
	NotificationStatus,
	PushSubscriptionRecord
} from '../domain/reminder';
import type { NotificationsDb } from './db';
import { notifications, preferences, pushSubscriptions } from './schema';

function iso(value: Date | null): string | null {
	return value ? value.toISOString() : null;
}

function hhmm(value: string): string {
	return value.slice(0, 5);
}

function mapNotification(row: typeof notifications.$inferSelect): NotificationRecord {
	return {
		id: row.id,
		recipientId: row.recipientId,
		template: row.template,
		templateVersion: row.templateVersion,
		dedupeKey: row.dedupeKey,
		channels: (row.channels as NotificationChannel[]) ?? [],
		payload: row.payload as NotificationRecord['payload'],
		status: row.status as NotificationStatus,
		readAt: iso(row.readAt),
		createdAt: row.createdAt.toISOString(),
		sentAt: iso(row.sentAt)
	};
}

function mapPreferences(row: typeof preferences.$inferSelect): NotificationPreferences {
	return {
		pushEnabled: row.pushEnabled,
		reminderLocalTime: hhmm(row.reminderLocalTime),
		quietFrom: hhmm(row.quietFrom),
		quietTo: hhmm(row.quietTo),
		weeklyReviewEmail: row.weeklyReviewEmail
	};
}

function mapSubscription(row: typeof pushSubscriptions.$inferSelect): PushSubscriptionRecord {
	return {
		id: row.id,
		userId: row.userId,
		endpoint: row.endpoint,
		keys: row.keys,
		createdAt: row.createdAt.toISOString(),
		lastOkAt: iso(row.lastOkAt)
	};
}

export function createDrizzleNotificationsRepository(db: NotificationsDb): NotificationsRepository {
	return {
		async findPreferences(userId) {
			const rows = await db
				.select()
				.from(preferences)
				.where(eq(preferences.userId, userId))
				.limit(1);
			return rows[0] ? mapPreferences(rows[0]) : null;
		},

		async upsertPreferences(userId, values) {
			const rows = await db
				.insert(preferences)
				.values({
					userId,
					pushEnabled: values.pushEnabled,
					reminderLocalTime: values.reminderLocalTime,
					quietFrom: values.quietFrom,
					quietTo: values.quietTo,
					weeklyReviewEmail: values.weeklyReviewEmail
				})
				.onConflictDoUpdate({
					target: preferences.userId,
					set: {
						pushEnabled: values.pushEnabled,
						reminderLocalTime: values.reminderLocalTime,
						quietFrom: values.quietFrom,
						quietTo: values.quietTo,
						weeklyReviewEmail: values.weeklyReviewEmail
					}
				})
				.returning();
			return mapPreferences(rows[0]);
		},

		async listSubscriptions(userId) {
			const rows = await db
				.select()
				.from(pushSubscriptions)
				.where(eq(pushSubscriptions.userId, userId))
				.orderBy(pushSubscriptions.createdAt, pushSubscriptions.id);
			return rows.map(mapSubscription);
		},

		async upsertSubscription(input: UpsertPushSubscriptionInput) {
			const inserted = await db
				.insert(pushSubscriptions)
				.values({
					id: input.id,
					userId: input.userId,
					endpoint: input.endpoint,
					keys: input.keys,
					createdAt: new Date(input.createdAt)
				})
				.onConflictDoUpdate({
					target: pushSubscriptions.endpoint,
					set: { userId: input.userId, keys: input.keys }
				})
				.returning();
			return mapSubscription(inserted[0]);
		},

		async deleteSubscription(userId, endpoint) {
			const rows = await db
				.delete(pushSubscriptions)
				.where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)))
				.returning({ id: pushSubscriptions.id });
			return rows.length;
		},

		async deleteSubscriptionsForUser(userId) {
			const rows = await db
				.delete(pushSubscriptions)
				.where(eq(pushSubscriptions.userId, userId))
				.returning({ id: pushSubscriptions.id });
			return rows.length;
		},

		async deleteSubscriptionById(id) {
			const rows = await db
				.delete(pushSubscriptions)
				.where(eq(pushSubscriptions.id, id))
				.returning({ id: pushSubscriptions.id });
			return rows.length;
		},

		async touchSubscription(id, at) {
			await db
				.update(pushSubscriptions)
				.set({ lastOkAt: new Date(at) })
				.where(eq(pushSubscriptions.id, id));
		},

		async insertNotificationIfAbsent(input: NewNotificationInput) {
			const rows = await db
				.insert(notifications)
				.values({
					id: input.id,
					recipientId: input.recipientId,
					template: input.template,
					templateVersion: input.templateVersion,
					dedupeKey: input.dedupeKey,
					channels: input.channels,
					payload: input.payload,
					status: input.status,
					createdAt: new Date(input.createdAt),
					sentAt: input.sentAt ? new Date(input.sentAt) : null
				})
				.onConflictDoNothing({
					target: [notifications.template, notifications.recipientId, notifications.dedupeKey]
				})
				.returning();
			return rows[0] ? mapNotification(rows[0]) : null;
		},

		async updateNotificationDelivery(id, patch) {
			const values: Partial<typeof notifications.$inferInsert> = { status: patch.status };
			if (patch.channels !== undefined) values.channels = patch.channels;
			if (patch.sentAt !== undefined) {
				values.sentAt = patch.sentAt ? new Date(patch.sentAt) : null;
			}
			const rows = await db
				.update(notifications)
				.set(values)
				.where(eq(notifications.id, id))
				.returning();
			return rows[0] ? mapNotification(rows[0]) : null;
		},

		async listInApp(recipientId, options = {}) {
			const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20)));
			const rows = await db
				.select()
				.from(notifications)
				.where(
					and(
						eq(notifications.recipientId, recipientId),
						sql`'app' = ANY(${notifications.channels})`
					)
				)
				.orderBy(desc(notifications.createdAt), desc(notifications.id))
				.limit(limit);
			return rows.map(mapNotification);
		},

		async markRead(recipientId, ids, at) {
			const unread = isNull(notifications.readAt);
			const where =
				ids === null
					? and(eq(notifications.recipientId, recipientId), unread)
					: ids.length === 0
						? null
						: and(
								eq(notifications.recipientId, recipientId),
								inArray(notifications.id, ids),
								unread
							);
			if (where === null) return 0;
			const rows = await db
				.update(notifications)
				.set({ readAt: new Date(at) })
				.where(where)
				.returning({ id: notifications.id });
			return rows.length;
		},

		async countUnread(recipientId) {
			const rows = await db
				.select({ count: sql<string>`count(*)::text` })
				.from(notifications)
				.where(and(eq(notifications.recipientId, recipientId), isNull(notifications.readAt)));
			return Number(rows[0]?.count ?? 0);
		},

		async deleteAllForUser(userId): Promise<NotificationsDeletion> {
			return db.transaction(async (tx) => {
				const notificationRows = await tx
					.delete(notifications)
					.where(eq(notifications.recipientId, userId))
					.returning({ id: notifications.id });
				const preferenceRows = await tx
					.delete(preferences)
					.where(eq(preferences.userId, userId))
					.returning({ userId: preferences.userId });
				const subscriptionRows = await tx
					.delete(pushSubscriptions)
					.where(eq(pushSubscriptions.userId, userId))
					.returning({ id: pushSubscriptions.id });
				return {
					notifications: notificationRows.length,
					preferences: preferenceRows.length,
					pushSubscriptions: subscriptionRows.length
				};
			});
		}
	};
}
