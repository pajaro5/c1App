/**
 * Composición script-safe de notifications para el worker y tests (H-208).
 *
 * Sin `$lib` ni `$env`: se puede importar desde `src/worker.ts` y desde
 * `scripts/reminder-scan.ts` con `tsx`, y desde Vitest con ruta relativa.
 * - `createNotificationsForPool(pool, options?)` → servicio completo con
 *   repositorios reales sobre ese pool (identity/learner/planning/notifications)
 *   y la plantilla N-L1 del YAML de content (`content/notifications`; no
 *   necesita BD de content). `templates`, `pushSender`, `vapid`, `clock` e
 *   `ids` son inyectables (tests).
 * - `createReminderJobFor(pool, options?)` → `{ run(now?) }` para el worker
 *   (pg-boss) y el CLI `reminder:scan --once`.
 *
 * El worker/app no consultan tablas de otro módulo: este archivo es un
 * composition root (como `auth/planning.ts`) y usa los repositorios de cada
 * módulo para directorio de aprendices, zona horaria y estado de sesión.
 */
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { createNotificationTemplateSource } from './modules/content/infrastructure/notification-templates';
import { createDrizzleIdentityRepository } from './modules/identity/infrastructure/repository';
import * as identitySchema from './modules/identity/infrastructure/schema';
import { createDrizzleLearnerRepository } from './modules/learner/infrastructure/repository';
import * as learnerSchema from './modules/learner/infrastructure/schema';
import type { NotificationsService } from './modules/notifications/application/service';
import { createNotificationsFor } from './modules/notifications/infrastructure/composition';
import * as notificationsSchema from './modules/notifications/infrastructure/schema';
import { createWebPushSender } from './modules/notifications/infrastructure/web-push-sender';
import {
	DEFAULT_TIMEZONE,
	type PushSender,
	type ReminderScanSummary,
	type ReminderTemplateGateway
} from './modules/notifications/domain/reminder';
import { createDrizzlePlanningRepository } from './modules/planning/infrastructure/repository';
import * as planningSchema from './modules/planning/infrastructure/schema';
import type { NotificationsClock, NotificationsIdGenerator } from './ports/notifications';
import type { EmailSender } from './modules/notifications/domain/reminder';
import { createSmtpEmailSender } from './modules/notifications/infrastructure/smtp-email-sender';

/** Cola/job de pg-boss y cron del recordatorio N-L1 (cada 15 min). */
export const REMINDER_QUEUE = 'notifications.reminder';
export const REMINDER_CRON = '*/15 * * * *';

export interface ReminderJobOptions {
	clock?: NotificationsClock;
	ids?: NotificationsIdGenerator;
	/** Plantilla N-L1; por defecto se lee `content/notifications` (YAML). */
	templates?: ReminderTemplateGateway;
	/** Doble de envío push para tests; por defecto `web-push` si hay VAPID. */
	pushSender?: PushSender;
	/** H-611: envío de email para N-L11; por defecto SMTP de EMAIL_SERVER_* (null = sin email). */
	emailSender?: EmailSender | null;
	/**
	 * Config VAPID. `undefined` = leer `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/
	 * `VAPID_SUBJECT` del entorno; `null` = push desactivado (in-app sí).
	 */
	vapid?: { publicKey: string; privateKey: string; subject?: string } | null;
}

interface ResolvedVapid {
	publicKey: string;
	privateKey: string;
	subject: string;
}

function resolveVapid(options: ReminderJobOptions): ResolvedVapid | null {
	if (options.vapid !== undefined) {
		if (options.vapid === null) return null;
		if (!options.vapid.publicKey.trim() || !options.vapid.privateKey.trim()) return null;
		return {
			publicKey: options.vapid.publicKey.trim(),
			privateKey: options.vapid.privateKey.trim(),
			subject: (options.vapid.subject ?? process.env.VAPID_SUBJECT ?? 'mailto:admin@c1app.test').trim()
		};
	}
	const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
	const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
	if (!publicKey || !privateKey) return null;
	const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@c1app.test';
	return { publicKey, privateKey, subject };
}

/**
 * Servicio de notifications con dependencias reales sobre `pool`. No abre
 * pools propios; el llamador los cierra.
 */
export function createNotificationsForPool(
	pool: pg.Pool,
	options: ReminderJobOptions = {}
): NotificationsService {
	const notificationsDb = drizzle(pool, { schema: notificationsSchema });
	const identityDb = drizzle(pool, { schema: identitySchema });
	const learnerDb = drizzle(pool, { schema: learnerSchema });
	const planningDb = drizzle(pool, { schema: planningSchema });

	const identityRepository = createDrizzleIdentityRepository(identityDb);
	const learnerRepository = createDrizzleLearnerRepository(learnerDb);
	const planningRepository = createDrizzlePlanningRepository(planningDb);

	const vapid = resolveVapid(options);
	const pushSender = vapid ? (options.pushSender ?? createWebPushSender(vapid)) : null;
	const emailSender = options.emailSender === undefined ? createSmtpEmailSender() : options.emailSender;

	let templates = options.templates;
	if (!templates) {
		const source = createNotificationTemplateSource();
		templates = {
			async get(template) {
				const id = template.trim().toUpperCase();
				const list = await source.listTemplates();
				return list.find((candidate) => candidate.template === id) ?? null;
			}
		};
	}

	return createNotificationsFor(notificationsDb, {
		recipients: {
			async listActiveLearnerIds() {
				const users = await identityRepository.listUsers();
				return users
					.filter((user) => user.role === 'learner' && user.status === 'active')
					.map((user) => user.id);
			},
			async getEmail(learnerId) {
				const users = await identityRepository.listUsers();
				return users.find((user) => user.id === learnerId)?.email ?? null;
			}
		},
		learner: {
			async getTimezone(learnerId) {
				const profile = await learnerRepository.findProfile(learnerId);
				return profile?.timezone || DEFAULT_TIMEZONE;
			}
		},
		planning: {
			async isSessionFinished(learnerId, localDay) {
				const session = await planningRepository.findPracticeSession(learnerId, localDay);
				if (!session) return false;
				return session.closedAt !== null || session.reviewFinishedAt !== null;
			}
		},
		templates,
		pushSender,
		emailSender,
		vapidPublicKey: vapid?.publicKey ?? null,
		clock: options.clock,
		ids: options.ids ?? { next: () => randomUUID() }
	});
}

/** Job del recordatorio: `run(now?)` ejecuta un escaneo N-L1 completo. */
export function createReminderJobFor(
	pool: pg.Pool,
	options: ReminderJobOptions = {}
): { run: (now?: Date) => Promise<ReminderScanSummary> } {
	const service = createNotificationsForPool(pool, options);
	return {
		run: (now?: Date) => service.runReminderScan(now ? { now } : {})
	};
}

export type { ReminderScanSummary };
