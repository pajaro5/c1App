/**
 * Composition root del módulo notifications para app, worker y tests.
 * Recibe la base ya construida y los gateways inyectables (plantillas,
 * push, reloj, ids); las dependencias reales se cablean en la app
 * (`src/lib/server/notifications.ts`) y en el worker
 * (`src/lib/server/reminder-job.ts`).
 */
import type { NotificationsService } from '../application/service';
import { createNotificationsService } from '../application/service';
import type {
	NotificationsClock,
	NotificationsIdGenerator,
	NotificationsLearnerGateway,
	NotificationsPlanningGateway,
	NotificationsRecipientGateway
} from '../../../ports/notifications';
import type { EmailSender, PushSender, ReminderTemplateGateway } from '../domain/reminder';
import type { NotificationsDb } from './db';
import { createDrizzleNotificationsRepository } from './repository';

export interface CreateNotificationsOptions {
	recipients: NotificationsRecipientGateway;
	learner: NotificationsLearnerGateway;
	planning: NotificationsPlanningGateway;
	templates: ReminderTemplateGateway;
	/** null/omitido = push no configurado (sin VAPID): in-app sí, push no. */
	pushSender?: PushSender | null;
	/** H-611: envío de email para N-L11; null/omitido = sin email. */
	emailSender?: EmailSender | null;
	vapidPublicKey?: string | null;
	clock?: NotificationsClock;
	ids?: NotificationsIdGenerator;
}

export function createNotificationsFor(
	db: NotificationsDb,
	options: CreateNotificationsOptions
): NotificationsService {
	return createNotificationsService({
		repository: createDrizzleNotificationsRepository(db),
		recipients: options.recipients,
		learner: options.learner,
		planning: options.planning,
		templates: options.templates,
		pushSender: options.pushSender ?? null,
		emailSender: options.emailSender ?? null,
		vapidPublicKey: options.vapidPublicKey ?? null,
		clock: options.clock,
		ids: options.ids
	});
}
