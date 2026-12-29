/**
 * Dominio puro de notificaciones (H-208; notificaciones.md §1, §3.1, §5, §6).
 *
 * - N-L1 (recordatorio diario): ventana de 15 min desde la hora local del
 *   aprendiz, silencio 21:30–08:00 (se descarta), dedupe por día local.
 * - Sin rachas ni culpa (RN-84): las plantillas no pueden contener
 *   "streak", "missed" ni "lost".
 * - Tiempo: fechas/horas locales con `Intl` (copia local; el dominio no
 *   importa otro dominio, H-002).
 *
 * Nada aquí toca BD ni red.
 */

/** H-611 · N-L11 "Your weekly review is ready" (lunes 08:00 local). */
export const NL11_TEMPLATE = 'N-L11';
export const NL11_TITLE = 'Your weekly review is ready';
export const NL11_BODY = 'See what changed this week and why.';
export const NL11_ACTION_LABEL = 'Open review';
/** Ruta de la pantalla WeeklyReview (H-612); una sola constante para el aviso. */
export const NL11_ACTION_HREF = '/app/weekly-review';

export interface WeeklyReviewReadyInput {
	learnerId: string;
	/** Lunes local de la semana revisada; forma la clave de dedupe. */
	weekStart: string;
	now?: Date;
}

export interface WeeklyReviewReadySummary {
	created: boolean;
	deduped: boolean;
	channels: NotificationChannel[];
	pushSent: number;
	pushFailed: number;
	emailSent: boolean;
	emailFailed: boolean;
	pushSuppressedQuiet: boolean;
}

export interface EmailSendInput {
	to: string;
	subject: string;
	text: string;
	html: string;
}

/** Envío de correo de aviso (N-L11); inyectable; sin él, no se manda email. */
export interface EmailSender {
	send(input: EmailSendInput): Promise<{ ok: boolean }>;
}

export const NL1_TEMPLATE = 'N-L1';
export const REMINDER_WINDOW_MINUTES = 15;
/** 3 reintentos tras el primer fallo → 4 intentos máximos para errores reintentables. */
export const PUSH_MAX_RETRIES = 3;
export const PUSH_MAX_ATTEMPTS = 1 + PUSH_MAX_RETRIES;
export const DEFAULT_TIMEZONE = 'America/Bogota';
/** Palabras prohibidas en cualquier texto de aviso (RN-84; sin rachas ni culpa). */
export const FORBIDDEN_TONE_WORDS = ['streak', 'missed', 'lost'] as const;
const FORBIDDEN_TONE_RE = /\b(?:streak|missed|lost)\b/i;

export type NotificationChannel = 'app' | 'push' | 'email';
export type NotificationStatus = 'queued' | 'sent' | 'partial' | 'failed' | 'suppressed';

export interface NotificationPreferences {
	pushEnabled: boolean;
	/** HH:MM 24h local del aprendiz. */
	reminderLocalTime: string;
	/** HH:MM 24h local; ventana de silencio [quietFrom, quietTo), puede cruzar medianoche. */
	quietFrom: string;
	quietTo: string;
	weeklyReviewEmail: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
	pushEnabled: false,
	reminderLocalTime: '19:00',
	quietFrom: '21:30',
	quietTo: '08:00',
	weeklyReviewEmail: true
};

export interface NotificationPayload {
	title: string;
	body: string;
	action: { label: string; href: string };
}

export interface PushSubscriptionKeys {
	p256dh: string;
	auth: string;
}

export interface PushSubscriptionRecord {
	id: string;
	userId: string;
	endpoint: string;
	keys: PushSubscriptionKeys;
	createdAt: string;
	lastOkAt: string | null;
}

export interface NotificationRecord {
	id: string;
	recipientId: string;
	template: string;
	templateVersion: string;
	dedupeKey: string;
	channels: NotificationChannel[];
	payload: NotificationPayload;
	status: NotificationStatus;
	readAt: string | null;
	createdAt: string;
	sentAt: string | null;
}

/** Resultado de un envío push (el adapter `web-push` lo produce). */
export type PushSendResult =
	| { ok: true }
	| { ok: false; gone: boolean; retryable: boolean; statusCode: number | null };

export interface PushSendInput {
	subscription: { endpoint: string; keys: PushSubscriptionKeys };
	message: { title: string; body: string; url: string };
}

export interface PushSender {
	send(input: PushSendInput): Promise<PushSendResult>;
}

/** Plantilla de aviso ya renderizada (la sirve content: `notifications.get`). */
export interface ReminderTemplate {
	template: string;
	version: string;
	status: 'draft' | 'validated';
	source: 'ai' | 'author';
	channels: NotificationChannel[];
	variables: Record<string, string>;
	title: string;
	body: string;
	action: { label: string; href: string };
}

export interface ReminderTemplateGateway {
	get(template: string): Promise<ReminderTemplate | null>;
}

export interface ReminderScanSummary {
	now: string;
	scanned: number;
	due: number;
	created: number;
	skippedFinished: number;
	suppressedQuiet: number;
	deduped: number;
	pushSent: number;
	pushFailed: number;
	subscriptionsRemoved: number;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidLocalTime(value: unknown): value is string {
	return typeof value === 'string' && TIME_RE.test(value);
}

/** Minutos desde medianoche de una hora HH:MM (0–1439), o null si no es válida. */
export function timeToMinutes(value: string): number | null {
	const match = TIME_RE.exec(value);
	if (!match) return null;
	return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Ventana de 15 min: el recordatorio de las R:00 le toca al tick con
 * `R ≤ minutoLocal < R + 15` (p. ej. 19:00 → 19:00:00–19:14:59; 19:15 ya no).
 */
export function isReminderDue(localMinute: number, reminderLocalTime: string): boolean {
	const reminder = timeToMinutes(reminderLocalTime);
	if (reminder === null) return false;
	return localMinute >= reminder && localMinute < reminder + REMINDER_WINDOW_MINUTES;
}

/**
 * Silencio [quietFrom, quietTo) en minutos locales; si `quietFrom === quietTo`
 * se considera que no hay horas de silencio. Cruza medianoche (21:30–08:00).
 */
export function isQuietAt(localMinute: number, quietFrom: string, quietTo: string): boolean {
	const from = timeToMinutes(quietFrom);
	const to = timeToMinutes(quietTo);
	if (from === null || to === null || from === to) return false;
	if (from < to) return localMinute >= from && localMinute < to;
	return localMinute >= from || localMinute < to;
}

export interface LocalClockParts {
	localDay: string;
	/** Minutos desde medianoche en la hora local (0–1439). */
	localMinute: number;
}

/** Día local `YYYY-MM-DD` y minuto local de `at` en la zona horaria dada. */
export function localClockParts(at: Date, timeZone: string = DEFAULT_TIMEZONE): LocalClockParts {
	let resolved = timeZone;
	try {
		new Intl.DateTimeFormat('en-CA', { timeZone: resolved }).format(at);
	} catch {
		resolved = 'UTC';
	}
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: resolved,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	}).formatToParts(at);
	const value = (type: Intl.DateTimeFormatPartTypes): number =>
		Number(parts.find((part) => part.type === type)?.value ?? 0);
	const localDay = `${String(value('year')).padStart(4, '0')}-${String(value('month')).padStart(2, '0')}-${String(value('day')).padStart(2, '0')}`;
	return { localDay, localMinute: value('hour') * 60 + value('minute') };
}

/** Clave de dedupe de N-L1: `N-L1:<userId>:<fecha local YYYY-MM-DD>`. */
export function reminderDedupeKey(userId: string, localDay: string, template: string = NL1_TEMPLATE): string {
	return `${template}:${userId}:${localDay}`;
}

/** RN-84: ningún texto de aviso puede contener "streak", "missed" ni "lost". */
export function isToneSafeText(text: string): boolean {
	return !FORBIDDEN_TONE_RE.test(text);
}

export function isTemplateToneSafe(template: {
	title: string;
	body: string;
	action?: { label?: string; href?: string };
}): boolean {
	const texts = [
		template.title,
		template.body,
		template.action?.label ?? '',
		template.action?.href ?? ''
	];
	return texts.every((text) => isToneSafeText(text));
}

/** Hora de silencio válida: HH:MM y distinta de la otra punta (si no, no hay silencio). */
export function validateQuietHours(quietFrom: unknown, quietTo: unknown): boolean {
	return isValidLocalTime(quietFrom) && isValidLocalTime(quietTo) && quietFrom !== quietTo;
}

export interface PushSubscriptionInput {
	endpoint?: unknown;
	p256dh?: unknown;
	auth?: unknown;
}

/**
 * Valida y normaliza una suscripción Web Push: endpoint http(s) sin espacios y
 * claves p256dh/auth no vacías (base64url). Devuelve null si no es válida.
 */
export function normalizePushSubscription(input: PushSubscriptionInput): {
	endpoint: string;
	keys: PushSubscriptionKeys;
} | null {
	if (typeof input.endpoint !== 'string' || typeof input.p256dh !== 'string' || typeof input.auth !== 'string') {
		return null;
	}
	const endpoint = input.endpoint.trim();
	const p256dh = input.p256dh.trim();
	const auth = input.auth.trim();
	if (endpoint.length < 8 || endpoint.length > 2048 || /\s/.test(endpoint)) return null;
	let url: URL;
	try {
		url = new URL(endpoint);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	if (p256dh.length < 16 || p256dh.length > 200 || /\s/.test(p256dh)) return null;
	if (auth.length < 8 || auth.length > 100 || /\s/.test(auth)) return null;
	return { endpoint, keys: { p256dh, auth } };
}

/** Clasifica el error de un envío push (por status HTTP) en gone / reintentable / permanente. */
export function classifyPushStatus(
	statusCode: number | null | undefined
): { gone: boolean; retryable: boolean; permanent: boolean } {
	if (statusCode === 410 || statusCode === 404) return { gone: true, retryable: false, permanent: true };
	if (statusCode === 400 || statusCode === 401 || statusCode === 403) {
		return { gone: false, retryable: false, permanent: true };
	}
	// 5xx, 429, red/timeout o desconocido: reintentable.
	return { gone: false, retryable: true, permanent: false };
}
