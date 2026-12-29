/**
 * Servicio de aplicación de notifications (H-208; notificaciones.md §2/§3.1/
 * §5/§6/§7).
 *
 * - **N-L1** (recordatorio diario): `runReminderScan({now})` recorre a los
 *   aprendices activos, calcula su hora local (perfil; por defecto Bogotá) y
 *   solo crea el aviso si el tick cae en la ventana de 15 min de su hora de
 *   recordatorio, no está en horas de silencio (se descarta) y no terminó la
 *   sesión del día. Dedupe `N-L1:<user>:<fecha local>` único: si ya existe,
 *   no se duplica ni se reenvía push. In-app siempre; push solo si el aprendiz
 *   lo activó, hay suscripción y VAPID está configurado.
 * - **Push**: 3 reintentos (4 intentos máx.) para fallos reintentables;
 *   410/404 borra la suscripción sin reintentar; 400/401/403 no reintenta.
 *   Un fallo de push deja la fila en `partial` (el in-app ya está entregado).
 * - **Preferencias** (learner): leer/guardar hora, silencio, push (activar
 *   guarda la suscripción; desactivar borra la del endpoint o todas),
 *   `weekly_review_email`. Sin fila = valores por defecto.
 * - **In-app**: bandeja (`listInApp`), marcar leídas (`markRead`, solo
 *   propias) y aviso de hoy para Today (`getTodayReminder`: N-L1 app no leído
 *   del día local, oculto si la sesión del día está terminada).
 * - **Reset #190**: `deleteAllForUser` borra notificaciones, preferencias y
 *   suscripciones (lo llama `learner-reset` por aplicación; sin SQL cruzado).
 *
 * La autorización usa `authorize()` de identity con dueño = actor para las
 * operaciones del aprendiz (`learner.data.read/write`); el escaneo y el reset
 * son API interna sin actor (como `ensureProvisionalPlan`/`deleteLearnerData`).
 */
import { randomUUID } from 'node:crypto';
import { authorize, type Actor } from '../../identity/application/authorization';
import { AuthorizationError } from '../../identity/application/errors';
import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	NL1_TEMPLATE,
	NL11_ACTION_HREF,
	NL11_ACTION_LABEL,
	NL11_BODY,
	NL11_TEMPLATE,
	NL11_TITLE,
	PUSH_MAX_ATTEMPTS,
	classifyPushStatus,
	isQuietAt,
	isReminderDue,
	isTemplateToneSafe,
	isValidLocalTime,
	localClockParts,
	normalizePushSubscription,
	reminderDedupeKey,
	type EmailSender,
	type NotificationPreferences,
	type NotificationRecord,
	type PushSendResult,
	type PushSender,
	type ReminderScanSummary,
	type WeeklyReviewReadyInput,
	type WeeklyReviewReadySummary
} from '../domain/reminder';
import { NotificationsRuleError } from './errors';
import type {
	NotificationsClock,
	NotificationsIdGenerator,
	NotificationsLearnerGateway,
	NotificationsPlanningGateway,
	NotificationsRecipientGateway,
	NotificationsRepository
} from '../../../ports/notifications';
import type { ReminderTemplateGateway } from '../domain/reminder';

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReminderSettingsView {
	preferences: NotificationPreferences;
	/** Clave pública VAPID (nunca la privada); null si el push no está configurado. */
	vapidPublicKey: string | null;
	timezone: string;
}

export interface ReminderPreferencesPatch {
	reminderLocalTime?: string | null;
	quietFrom?: string | null;
	quietTo?: string | null;
	weeklyReviewEmail?: boolean | null;
}

export interface PushToggleInput {
	enabled: boolean;
	endpoint?: string | null;
	p256dh?: string | null;
	auth?: string | null;
}

export interface InAppNotificationView {
	id: string;
	template: string;
	title: string;
	body: string;
	action: { label: string; href: string };
	createdAt: string;
	readAt: string | null;
}

export interface InAppNotificationsView {
	items: InAppNotificationView[];
	unreadCount: number;
}

export interface TodayReminderNotice {
	id: string;
	title: string;
	body: string;
}

export interface MarkReadInput {
	ids?: string[] | null;
}

export interface NotificationsServiceDeps {
	repository: NotificationsRepository;
	recipients: NotificationsRecipientGateway;
	learner: NotificationsLearnerGateway;
	planning: NotificationsPlanningGateway;
	templates: ReminderTemplateGateway;
	/** null = push no configurado (sin VAPID): el in-app sigue funcionando. */
	pushSender?: PushSender | null;
	/** H-611: sin sender SMTP, N-L11 no manda email (in-app/push siguen). */
	emailSender?: EmailSender | null;
	vapidPublicKey?: string | null;
	clock?: NotificationsClock;
	ids?: NotificationsIdGenerator;
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;

function ensureAllowed(actor: Actor, action: 'learner.data.read' | 'learner.data.write'): void {
	const decision = authorize(actor, action, { ownerId: actor.userId });
	if (!decision.allowed) throw new AuthorizationError(decision);
}

function toInAppView(record: NotificationRecord): InAppNotificationView {
	return {
		id: record.id,
		template: record.template,
		title: record.payload.title,
		body: record.payload.body,
		action: {
			label: record.payload.action.label,
			href: record.payload.action.href
		},
		createdAt: record.createdAt,
		readAt: record.readAt
	};
}

function classifyThrown(caught: unknown): PushSendResult {
	const statusCode =
		typeof (caught as { statusCode?: unknown })?.statusCode === 'number'
			? (caught as { statusCode: number }).statusCode
			: null;
	const classified = classifyPushStatus(statusCode);
	return {
		ok: false,
		gone: classified.gone,
		retryable: classified.retryable,
		statusCode
	};
}

export function createNotificationsService(deps: NotificationsServiceDeps) {
	const { repository, recipients, learner, planning, templates } = deps;
	const pushSender = deps.pushSender ?? null;
	const emailSender = deps.emailSender ?? null;
	const vapidPublicKey = deps.vapidPublicKey ?? null;
	const clock: NotificationsClock = deps.clock ?? { now: () => new Date() };
	const ids: NotificationsIdGenerator = deps.ids ?? { next: () => randomUUID() };

	async function effectivePreferences(userId: string): Promise<NotificationPreferences> {
		return (await repository.findPreferences(userId)) ?? { ...DEFAULT_NOTIFICATION_PREFERENCES };
	}

	async function deliverPush(
		subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
		message: { title: string; body: string; url: string }
	): Promise<{ ok: boolean; gone: boolean; attempts: number }> {
		if (!pushSender) return { ok: false, gone: false, attempts: 0 };
		let attempts = 0;
		while (attempts < PUSH_MAX_ATTEMPTS) {
			attempts += 1;
			let result: PushSendResult;
			try {
				result = await pushSender.send({ subscription, message });
			} catch (caught) {
				result = classifyThrown(caught);
			}
			if (result.ok) return { ok: true, gone: false, attempts };
			if (result.gone || !result.retryable) {
				return { ok: false, gone: result.gone, attempts };
			}
			// Reintentable: hasta PUSH_MAX_ATTEMPTS (1 + 3 reintentos) en el mismo escaneo.
		}
		return { ok: false, gone: false, attempts };
	}

	return {
		/** Preferencias efectivas + VAPID público + zona horaria (para `/account`). */
		async getReminderSettings(actor: Actor): Promise<ReminderSettingsView> {
			ensureAllowed(actor, 'learner.data.read');
			const [preferences, timezone] = await Promise.all([
				effectivePreferences(actor.userId),
				learner.getTimezone(actor.userId)
			]);
			return { preferences, vapidPublicKey, timezone };
		},

		/** Guarda hora del recordatorio, horas de silencio y (opcional) email semanal. */
		async updateReminder(
			actor: Actor,
			patch: ReminderPreferencesPatch
		): Promise<NotificationPreferences> {
			ensureAllowed(actor, 'learner.data.write');
			const current = await effectivePreferences(actor.userId);
			const next: NotificationPreferences = { ...current };
			if (patch.reminderLocalTime !== undefined && patch.reminderLocalTime !== null) {
				if (!isValidLocalTime(patch.reminderLocalTime)) {
					throw new NotificationsRuleError('invalid_time');
				}
				next.reminderLocalTime = patch.reminderLocalTime;
			}
			let quietTouched = false;
			if (patch.quietFrom !== undefined && patch.quietFrom !== null) {
				if (!isValidLocalTime(patch.quietFrom)) throw new NotificationsRuleError('invalid_quiet');
				next.quietFrom = patch.quietFrom;
				quietTouched = true;
			}
			if (patch.quietTo !== undefined && patch.quietTo !== null) {
				if (!isValidLocalTime(patch.quietTo)) throw new NotificationsRuleError('invalid_quiet');
				next.quietTo = patch.quietTo;
				quietTouched = true;
			}
			if (quietTouched && next.quietFrom === next.quietTo) {
				throw new NotificationsRuleError('invalid_quiet');
			}
			if (typeof patch.weeklyReviewEmail === 'boolean') {
				next.weeklyReviewEmail = patch.weeklyReviewEmail;
			}
			return repository.upsertPreferences(actor.userId, next);
		},

		/**
		 * Activa/desactiva push. Al activar exige una suscripción válida
		 * (endpoint/keys) y la guarda; al desactivar borra la suscripción de ese
		 * endpoint o, si no se indica, todas las del usuario.
		 */
		async updatePush(actor: Actor, input: PushToggleInput): Promise<NotificationPreferences> {
			ensureAllowed(actor, 'learner.data.write');
			const current = await effectivePreferences(actor.userId);
			const endpoint = typeof input.endpoint === 'string' ? input.endpoint.trim() : '';
			if (input.enabled) {
				const normalized = normalizePushSubscription({
					endpoint: input.endpoint,
					p256dh: input.p256dh,
					auth: input.auth
				});
				if (!normalized) throw new NotificationsRuleError('invalid_subscription');
				await repository.upsertSubscription({
					id: ids.next(),
					userId: actor.userId,
					endpoint: normalized.endpoint,
					keys: normalized.keys,
					createdAt: clock.now().toISOString()
				});
				return repository.upsertPreferences(actor.userId, { ...current, pushEnabled: true });
			}
			if (endpoint.length > 0) {
				await repository.deleteSubscription(actor.userId, endpoint);
			} else {
				await repository.deleteSubscriptionsForUser(actor.userId);
			}
			return repository.upsertPreferences(actor.userId, { ...current, pushEnabled: false });
		},

		/** Bandeja in-app propia + no leídas (para Today/Account/API). */
		async listInApp(
			actor: Actor,
			options: { limit?: number } = {}
		): Promise<InAppNotificationsView> {
			ensureAllowed(actor, 'learner.data.read');
			const [rows, unreadCount] = await Promise.all([
				repository.listInApp(actor.userId, { limit: options.limit }),
				repository.countUnread(actor.userId)
			]);
			return { items: rows.map(toInAppView), unreadCount };
		},

		/** Marca leídas las notificaciones propias (`ids` null/omitido → todas). */
		async markRead(
			actor: Actor,
			input: MarkReadInput = {}
		): Promise<{ updated: number; unreadCount: number }> {
			ensureAllowed(actor, 'learner.data.write');
			let ids: string[] | null = null;
			if (input.ids !== undefined && input.ids !== null) {
				if (
					!Array.isArray(input.ids) ||
					input.ids.length > 200 ||
					input.ids.some((id) => typeof id !== 'string' || id.trim().length === 0)
				) {
					throw new NotificationsRuleError('invalid_ids');
				}
				ids = [...new Set(input.ids.map((id) => id.trim()))];
			}
			const updated = await repository.markRead(actor.userId, ids, clock.now().toISOString());
			const unreadCount = await repository.countUnread(actor.userId);
			return { updated, unreadCount };
		},

		/**
		 * Aviso N-L1 in-app de hoy para Today: el no leído más reciente del día
		 * local; null si no hay, si el perfil no existe/no es learner o si la
		 * sesión del día ya está terminada (closed_at o review_finished_at).
		 * No marca leído (lo hace `markRead`).
		 */
		async getTodayReminder(
			actor: Actor,
			options: { now?: Date } = {}
		): Promise<TodayReminderNotice | null> {
			if (actor.role !== 'learner') return null;
			ensureAllowed(actor, 'learner.data.read');
			const at = options.now ?? clock.now();
			let timezone: string;
			try {
				timezone = await learner.getTimezone(actor.userId);
			} catch {
				return null;
			}
			const { localDay } = localClockParts(at, timezone);
			if (await planning.isSessionFinished(actor.userId, localDay)) return null;
			const rows = await repository.listInApp(actor.userId, { limit: 30 });
			for (const row of rows) {
				if (row.template !== NL1_TEMPLATE) continue;
				if (row.readAt !== null) continue;
				if (!row.channels.includes('app')) continue;
				if (localClockParts(new Date(row.createdAt), timezone).localDay !== localDay) continue;
				return { id: row.id, title: row.payload.title, body: row.payload.body };
			}
			return null;
		},

		/**
		 * H-611 · N-L11 "Your weekly review is ready" (lunes 08:00 local).
		 * In-app siempre; push si está activado + VAPID + suscripción y no es
		 * hora de silencio; email si `weekly_review_email` y hay SMTP. Dedupe
		 * `N-L11:<user>:<week_start>`: la revisión y el aviso no se duplican.
		 * El correo no lleva contenido de aprendizaje, solo el aviso y el enlace
		 * (RN-85). No usa el archivo `weekly-review.yaml` (es el mensaje, no un aviso).
		 */
		async notifyWeeklyReviewReady(input: WeeklyReviewReadyInput): Promise<WeeklyReviewReadySummary> {
			const at = input.now ?? clock.now();
			const learnerId = input.learnerId;
			if (typeof learnerId !== 'string' || !UUID_PATTERN.test(learnerId)) {
				throw new NotificationsRuleError('invalid_user');
			}
			const summary: WeeklyReviewReadySummary = {
				created: false,
				deduped: false,
				channels: ['app'],
				pushSent: 0,
				pushFailed: 0,
				emailSent: false,
				emailFailed: false,
				pushSuppressedQuiet: false
			};
			const preferences = await effectivePreferences(learnerId);
			const timezone = await learner.getTimezone(learnerId);
			const { localMinute } = localClockParts(at, timezone);
			const subscriptions = preferences.pushEnabled
				? await repository.listSubscriptions(learnerId)
				: [];
			const quiet = isQuietAt(localMinute, preferences.quietFrom, preferences.quietTo);
			const pushWanted = preferences.pushEnabled && pushSender !== null && subscriptions.length > 0;
			const pushOn = pushWanted && !quiet;
			if (pushWanted && quiet) summary.pushSuppressedQuiet = true;
			const email = preferences.weeklyReviewEmail
				? ((await recipients.getEmail?.(learnerId)) ?? null)
				: null;
			const emailOn = Boolean(email && emailSender);
			const channels = [
				'app' as const,
				...(pushOn ? (['push'] as const) : []),
				...(emailOn ? (['email'] as const) : [])
			];
			const payload: NotificationRecord['payload'] = {
				title: NL11_TITLE,
				body: NL11_BODY,
				action: { label: NL11_ACTION_LABEL, href: NL11_ACTION_HREF }
			};
			const dedupeKey = `${NL11_TEMPLATE}:${learnerId}:${input.weekStart}`;
			const record = await repository.insertNotificationIfAbsent({
				id: ids.next(),
				recipientId: learnerId,
				template: NL11_TEMPLATE,
				templateVersion: '1.0.0',
				dedupeKey,
				channels,
				payload,
				status: pushOn || emailOn ? 'queued' : 'sent',
				createdAt: at.toISOString(),
				sentAt: pushOn || emailOn ? null : at.toISOString()
			});
			if (!record) {
				summary.deduped = true;
				return summary;
			}
			summary.created = true;
			summary.channels = channels;
			if (pushOn && pushSender) {
				const message = {
					title: payload.title,
					body: payload.body,
					url: payload.action.href
				};
				let delivered = 0;
				let failed = 0;
				for (const subscription of subscriptions) {
					const outcome = await deliverPush(
						{ endpoint: subscription.endpoint, keys: subscription.keys },
						message
					);
					if (outcome.ok) {
						delivered += 1;
						await repository.touchSubscription(subscription.id, at.toISOString());
					} else {
						failed += 1;
						if (outcome.gone) {
							await repository.deleteSubscriptionById(subscription.id);
						}
					}
				}
				summary.pushSent = delivered;
				summary.pushFailed = failed;
			}
			if (emailOn && email && emailSender) {
				const baseUrl = (process.env.AUTH_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
				const url = `${baseUrl}${NL11_ACTION_HREF}`;
				const text = `${NL11_TITLE}. ${NL11_BODY} Open the app: ${url}`;
				const html = `<p>${NL11_TITLE}.</p><p>${NL11_BODY}</p><p><a href="${url}">${NL11_ACTION_LABEL}</a></p>`;
				const sent = await emailSender
					.send({ to: email, subject: NL11_TITLE, text, html })
					.catch(() => ({ ok: false }));
				summary.emailSent = sent.ok;
				summary.emailFailed = !sent.ok;
			}
			const pushOk = !pushOn || (summary.pushSent > 0 && summary.pushFailed === 0);
			const emailOk = !emailOn || summary.emailSent;
			await repository.updateNotificationDelivery(record.id, {
				status: pushOk && emailOk ? 'sent' : 'partial',
				channels,
				sentAt: at.toISOString()
			});
			return summary;
		},

		/**
		 * Escaneo N-L1 (lo llama el worker cada 15 min; también tests/CLI con
		 * `now` inyectado). Idempotente por dedupe; no lanza por fallos de push
		 * (quedan en `partial` y en el summary).
		 */
		async runReminderScan(input: { now?: Date } = {}): Promise<ReminderScanSummary> {
			const at = input.now ?? clock.now();
			const template = await templates.get(NL1_TEMPLATE);
			if (!template) throw new NotificationsRuleError('template_not_found');
			if (!isTemplateToneSafe(template)) throw new NotificationsRuleError('template_unsafe');
			const payload: NotificationRecord['payload'] = {
				title: template.title,
				body: template.body,
				action: { label: template.action.label, href: template.action.href }
			};
			const summary: ReminderScanSummary = {
				now: at.toISOString(),
				scanned: 0,
				due: 0,
				created: 0,
				skippedFinished: 0,
				suppressedQuiet: 0,
				deduped: 0,
				pushSent: 0,
				pushFailed: 0,
				subscriptionsRemoved: 0
			};
			const learnerIds = await recipients.listActiveLearnerIds();
			for (const learnerId of learnerIds) {
				summary.scanned += 1;
				const timezone = await learner.getTimezone(learnerId);
				const { localDay, localMinute } = localClockParts(at, timezone);
				const preferences = await effectivePreferences(learnerId);
				if (!isReminderDue(localMinute, preferences.reminderLocalTime)) continue;
				summary.due += 1;
				// Silencio: el recordatorio de hoy se descarta (no se guarda ni se reprograma).
				if (isQuietAt(localMinute, preferences.quietFrom, preferences.quietTo)) {
					summary.suppressedQuiet += 1;
					continue;
				}
				// No avisa si ya terminó la sesión del día (closed_at o review_finished_at).
				if (await planning.isSessionFinished(learnerId, localDay)) {
					summary.skippedFinished += 1;
					continue;
				}
				const subscriptions = preferences.pushEnabled
					? await repository.listSubscriptions(learnerId)
					: [];
				const pushOn = preferences.pushEnabled && pushSender !== null && subscriptions.length > 0;
				const channels: ('app' | 'push')[] = pushOn ? ['app', 'push'] : ['app'];
				const dedupeKey = reminderDedupeKey(learnerId, localDay, template.template);
				const record = await repository.insertNotificationIfAbsent({
					id: ids.next(),
					recipientId: learnerId,
					template: template.template,
					templateVersion: template.version,
					dedupeKey,
					channels,
					payload,
					status: pushOn ? 'queued' : 'sent',
					createdAt: at.toISOString(),
					sentAt: pushOn ? null : at.toISOString()
				});
				if (!record) {
					summary.deduped += 1;
					continue;
				}
				summary.created += 1;
				if (!pushOn || !pushSender) continue;
				const message = {
					title: payload.title,
					body: payload.body,
					url: payload.action.href
				};
				let delivered = 0;
				let failed = 0;
				for (const subscription of subscriptions) {
					const outcome = await deliverPush(
						{ endpoint: subscription.endpoint, keys: subscription.keys },
						message
					);
					if (outcome.ok) {
						delivered += 1;
						await repository.touchSubscription(subscription.id, at.toISOString());
					} else {
						failed += 1;
						if (outcome.gone) {
							const removed = await repository.deleteSubscriptionById(subscription.id);
							summary.subscriptionsRemoved += removed;
						}
					}
				}
				const pushOk = delivered > 0 && failed === 0;
				if (pushOk) summary.pushSent += 1;
				else summary.pushFailed += 1;
				await repository.updateNotificationDelivery(record.id, {
					status: pushOk ? 'sent' : 'partial',
					channels,
					sentAt: at.toISOString()
				});
			}
			return summary;
		},

		/**
		 * Reset #190: borra notificaciones, preferencias y suscripciones del
		 * usuario (por aplicación, sin SQL cruzado; lo llama `learner-reset`).
		 */
		async deleteAllForUser(userId: string) {
			if (typeof userId !== 'string' || !UUID_PATTERN.test(userId)) {
				throw new NotificationsRuleError('invalid_user');
			}
			return repository.deleteAllForUser(userId);
		}
	};
}
