/**
 * Puertos del módulo notifications (H-208).
 *
 * La aplicación de notifications solo conoce estos contratos: su propio
 * repositorio, la plantilla N-L1 (content), el directorio/timezone de
 * aprendices (learner), el estado de sesión del día (planning) y el envío push
 * (web-push o un doble en tests). Nada de SQL entre esquemas.
 */
import type {
	EmailSendInput,
	EmailSender,
	NotificationChannel,
	NotificationPayload,
	NotificationPreferences,
	NotificationRecord,
	NotificationStatus,
	PushSendInput,
	PushSendResult,
	PushSender,
	PushSubscriptionKeys,
	PushSubscriptionRecord,
	ReminderScanSummary,
	ReminderTemplate,
	ReminderTemplateGateway,
	WeeklyReviewReadyInput,
	WeeklyReviewReadySummary
} from '../modules/notifications/domain/reminder';

export type {
	EmailSendInput,
	EmailSender,
	NotificationChannel,
	NotificationPayload,
	NotificationPreferences,
	NotificationRecord,
	NotificationStatus,
	PushSendInput,
	PushSendResult,
	PushSender,
	PushSubscriptionKeys,
	PushSubscriptionRecord,
	ReminderScanSummary,
	ReminderTemplate,
	ReminderTemplateGateway,
	WeeklyReviewReadyInput,
	WeeklyReviewReadySummary
};

/** Directorio de aprendices activos (identidad): solo ids internos. */
export interface NotificationsRecipientGateway {
	listActiveLearnerIds(): Promise<string[]>;
	/** H-611 · N-L11: correo del aprendiz para el canal email (opcional). */
	getEmail?(learnerId: string): Promise<string | null>;
}

/** Zona horaria del aprendiz (learner.profiles.timezone; sin perfil → America/Bogota). */
export interface NotificationsLearnerGateway {
	getTimezone(learnerId: string): Promise<string>;
}

/** ¿Terminó el aprendiz la sesión de práctica de ese día local? (planning) */
export interface NotificationsPlanningGateway {
	isSessionFinished(learnerId: string, localDay: string): Promise<boolean>;
}

/** Fila nueva de notificación (la inserta el repositorio con dedupe). */
export interface NewNotificationInput {
	id: string;
	recipientId: string;
	template: string;
	templateVersion: string;
	dedupeKey: string;
	channels: NotificationChannel[];
	payload: NotificationPayload;
	status: NotificationStatus;
	createdAt: string;
	sentAt: string | null;
}

export interface UpsertPushSubscriptionInput {
	id: string;
	userId: string;
	endpoint: string;
	keys: PushSubscriptionKeys;
	createdAt: string;
}

export interface NotificationsDeletion {
	notifications: number;
	preferences: number;
	pushSubscriptions: number;
}

export interface NotificationsRepository {
	findPreferences(userId: string): Promise<NotificationPreferences | null>;
	upsertPreferences(userId: string, preferences: NotificationPreferences): Promise<NotificationPreferences>;
	listSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
	/** Upsert por `endpoint` único (re-suscripción del mismo navegador). */
	upsertSubscription(input: UpsertPushSubscriptionInput): Promise<PushSubscriptionRecord>;
	deleteSubscription(userId: string, endpoint: string): Promise<number>;
	deleteSubscriptionsForUser(userId: string): Promise<number>;
	deleteSubscriptionById(id: string): Promise<number>;
	touchSubscription(id: string, at: string): Promise<void>;
	/**
	 * Inserta si no existe la terna (template, recipient_id, dedupe_key).
	 * Devuelve null si ya existía (dedupe → no se reenvía).
	 */
	insertNotificationIfAbsent(input: NewNotificationInput): Promise<NotificationRecord | null>;
	updateNotificationDelivery(
		id: string,
		patch: { status: NotificationStatus; channels?: NotificationChannel[]; sentAt?: string | null }
	): Promise<NotificationRecord | null>;
	/** Bandeja in-app del aprendiz (canales con 'app'), más reciente primero. */
	listInApp(recipientId: string, options?: { limit?: number }): Promise<NotificationRecord[]>;
	/** Marca leídas las notificaciones propias (`ids` null/omitido → todas las no leídas). */
	markRead(recipientId: string, ids: string[] | null, at: string): Promise<number>;
	countUnread(recipientId: string): Promise<number>;
	/** Reset #190: borra notificaciones, preferencias y suscripciones del usuario. */
	deleteAllForUser(userId: string): Promise<NotificationsDeletion>;
}

export interface NotificationsClock {
	now(): Date;
}

export interface NotificationsIdGenerator {
	next(): string;
}
