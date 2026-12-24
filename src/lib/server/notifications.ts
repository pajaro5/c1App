/**
 * Composition root de notifications para la app (H-208).
 *
 * `getNotifications()`: instancia única sobre el pool de la app, con la
 * plantilla N-L1 de `content/notifications` y VAPID del entorno (si falta
 * VAPID, push desactivado y el in-app sigue funcionando). Las rutas y
 * `learner-reset` importan desde aquí; el worker usa `reminder-job.ts`.
 */
import { pool } from './db/client';
import { createNotificationsForPool } from './reminder-job';
import type { NotificationsService } from './modules/notifications/application/service';

let service: NotificationsService | null = null;

export function getNotifications(): NotificationsService {
	if (!service) service = createNotificationsForPool(pool, {});
	return service;
}

/** Reinicia la instancia cacheada (tests que inyectan otra base no la usan). */
export function resetNotifications(): void {
	service = null;
}

export { createNotificationsFor } from './modules/notifications/infrastructure/composition';
export type { CreateNotificationsOptions } from './modules/notifications/infrastructure/composition';
export {
	createNotificationsForPool,
	createReminderJobFor,
	REMINDER_CRON,
	REMINDER_QUEUE,
	type ReminderJobOptions
} from './reminder-job';
export { NotificationsRuleError } from './modules/notifications/application/errors';
export type { NotificationsRuleErrorCode } from './modules/notifications/application/errors';
export type {
	InAppNotificationView,
	InAppNotificationsView,
	MarkReadInput,
	NotificationsService,
	PushToggleInput,
	ReminderPreferencesPatch,
	ReminderSettingsView,
	TodayReminderNotice
} from './modules/notifications/application/service';
export type {
	NotificationChannel,
	NotificationPreferences,
	NotificationRecord,
	NotificationStatus,
	PushSendResult,
	PushSender,
	PushSubscriptionRecord,
	ReminderScanSummary
} from './modules/notifications/domain/reminder';
