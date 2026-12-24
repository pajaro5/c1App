/**
 * H-208 · notifications (N-L1, preferencias, push, in-app y reset) con BD real.
 *
 * Cubre dominio puro + `createNotificationsForPool`/`createReminderJobFor`
 * sobre c1_test con reloj y transporte push falsos (sin worker ni espera de
 * 15 min): ventana de 15 min, hora local, silencio (descarta), sesión del día
 * terminada, dedupe, in-app + push (ok / 410 / 3 reintentos / 400 / sin
 * VAPID / sin suscripción), preferencias y roles, suscripción, in-app y marcar
 * leído (solo dueño), plantilla (tono y ausencia), reset #190 y auditoría.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeAll, insertUser, pool } from '../identity/helpers';
import {
	createReminderJobFor,
	createNotificationsForPool
} from '../../../src/lib/server/reminder-job';
import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	NL1_TEMPLATE,
	PUSH_MAX_ATTEMPTS,
	classifyPushStatus,
	isQuietAt,
	isReminderDue,
	isTemplateToneSafe,
	isToneSafeText,
	localClockParts,
	normalizePushSubscription,
	reminderDedupeKey,
	type PushSendInput,
	type PushSendResult,
	type PushSender,
	type ReminderTemplate
} from '../../../src/lib/server/modules/notifications/domain/reminder';
import { createLearnerResetFor } from '../../../src/lib/server/learner-reset';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

const BOGOTA_1859 = new Date('2026-12-23T23:59:00.000Z');
const BOGOTA_1900 = new Date('2026-12-24T00:00:00.000Z'); // 19:00 del 23 en Bogotá
const BOGOTA_1914 = new Date('2026-12-24T00:14:00.000Z');
const BOGOTA_1915 = new Date('2026-12-24T00:15:00.000Z');
const BOGOTA_2300 = new Date('2026-12-24T04:00:00.000Z'); // 23:00 del 23 en Bogotá
const BOGOTA_NEXT_0800 = new Date('2026-12-24T13:00:00.000Z'); // 08:00 del 24 en Bogotá
const TOKYO_1900 = new Date('2026-12-23T10:00:00.000Z'); // 19:00 del 23 en Tokio (Bogotá 05:00)

const VAPID = { publicKey: 'test-public-key', privateKey: 'test-private-key', subject: 'mailto:test@example.test' };

function template(overrides: Partial<ReminderTemplate> = {}): ReminderTemplate {
	return {
		template: NL1_TEMPLATE,
		version: '1.0.0',
		status: 'draft',
		source: 'ai',
		channels: ['app', 'push'],
		variables: {},
		title: 'Practice reminder',
		body: 'A short session is ready when you are.',
		action: { label: 'Open Today', href: '/app/today' },
		...overrides
	};
}

function templatesFor(value: ReminderTemplate | null = template()) {
	return {
		async get(id: string) {
			if (value === null) return null;
			return id === value.template ? value : null;
		}
	};
}

function fakeSender(
	handler: (input: PushSendInput, call: number) => PushSendResult | Promise<PushSendResult>
): PushSender & { calls: PushSendInput[] } {
	const calls: PushSendInput[] = [];
	return {
		calls,
		async send(input) {
			calls.push(input);
			return handler(input, calls.length);
		}
	};
}

/** Llamadas del sender falso a un endpoint propio (el scan global puede tocar otros). */
function callsFor(sender: { calls: PushSendInput[] }, endpoint: string): PushSendInput[] {
	return sender.calls.filter((call) => call.subscription.endpoint === endpoint);
}

function service(options: {
	vapid?: { publicKey: string; privateKey: string; subject?: string } | null;
	pushSender?: PushSender;
	template?: ReminderTemplate | null;
} = {}) {
	return createNotificationsForPool(pool, {
		templates: templatesFor(options.template === undefined ? template() : options.template),
		vapid: options.vapid === undefined ? null : options.vapid,
		...(options.pushSender ? { pushSender: options.pushSender } : {})
	});
}

async function learner(emailSuffix: string): Promise<Actor> {
	return insertUser({
		email: `h208-${emailSuffix}-${randomUUID().slice(0, 8)}@example.test`,
		role: 'learner'
	});
}

async function setTimezone(userId: string, timezone: string): Promise<void> {
	await pool.query('insert into learner.profiles (learner_id, timezone) values ($1, $2)', [
		userId,
		timezone
	]);
}

async function addSession(
	userId: string,
	localDay: string,
	patch: { startedAt?: string; reviewFinishedAt?: string | null; closedAt?: string | null } = {}
): Promise<void> {
	await pool.query(
		`insert into planning.practice_sessions
			(id, learner_id, local_day, started_at, last_active_at, review_finished_at, closed_at)
		 values ($1, $2, $3::date, $4, $4, $5, $6)`,
		[
			randomUUID(),
			userId,
			localDay,
			patch.startedAt ?? '2026-12-23T13:00:00.000Z',
			patch.reviewFinishedAt ?? null,
			patch.closedAt ?? null
		]
	);
}

async function notificationRows(userId: string): Promise<
	Array<{
		id: string;
		template: string;
		template_version: string;
		dedupe_key: string;
		channels: string[];
		payload: { title: string; body: string; action: { label: string; href: string } };
		status: string;
		read_at: Date | null;
		sent_at: Date | null;
	}>
> {
	const result = await pool.query<{
		id: string;
		template: string;
		template_version: string;
		dedupe_key: string;
		channels: string[];
		payload: { title: string; body: string; action: { label: string; href: string } };
		status: string;
		read_at: Date | null;
		sent_at: Date | null;
	}>(
		`select id, template, template_version, dedupe_key, channels, payload, status, read_at, sent_at
		   from notifications.notifications where recipient_id = $1 order by created_at, id`,
		[userId]
	);
	return result.rows;
}

async function enablePush(
	svc: ReturnType<typeof service>,
	actor: Actor,
	endpoint: string,
	options: { p256dh?: string; auth?: string } = {}
): Promise<void> {
	await svc.updatePush(actor, {
		enabled: true,
		endpoint,
		p256dh: options.p256dh ?? 'p'.repeat(32),
		auth: options.auth ?? 'a'.repeat(16)
	});
}

// Serializa con la suite de integración R1 (mismo advisory lock) para no
// chocar con sus TRUNCATE/limpiezas sobre c1_test; limpia solo lo h208-*.
let lockClient: pg.Client | null = null;

async function cleanupH208(): Promise<void> {
	await pool.query(
		`delete from public.audit_log
		  where actor_id in (select id from identity.users where email like 'h208-%@example.test')
		     or subject_id in (select id from identity.users where email like 'h208-%@example.test')`
	);
	await pool.query("delete from identity.users where email like 'h208-%@example.test'");
}

beforeAll(async () => {
	lockClient = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-r1-integration')::bigint)");
	await cleanupH208();
});
afterAll(async () => {
	await cleanupH208();
	if (lockClient) {
		const client = lockClient;
		lockClient = null;
		try {
			await client.query("select pg_advisory_unlock(hashtext('c1app-r1-integration')::bigint)");
		} finally {
			await client.end();
		}
	}
	await closeAll();
});

describe('H-208 · dominio N-L1 (puro)', () => {
	it('ventana de 15 min: incluye R y excluye R+15', () => {
		expect(isReminderDue(19 * 60, '19:00')).toBe(true);
		expect(isReminderDue(19 * 60 + 14, '19:00')).toBe(true);
		expect(isReminderDue(19 * 60 + 15, '19:00')).toBe(false);
		expect(isReminderDue(18 * 60 + 59, '19:00')).toBe(false);
		expect(isReminderDue(0, '19:00')).toBe(false);
	});

	it('silencio: ventana [from,to) que cruza medianoche; from===to = sin silencio', () => {
		expect(isQuietAt(21 * 60 + 30, '21:30', '08:00')).toBe(true);
		expect(isQuietAt(23 * 60, '21:30', '08:00')).toBe(true);
		expect(isQuietAt(0, '21:30', '08:00')).toBe(true);
		expect(isQuietAt(7 * 60 + 59, '21:30', '08:00')).toBe(true);
		expect(isQuietAt(8 * 60, '21:30', '08:00')).toBe(false);
		expect(isQuietAt(21 * 60 + 29, '21:30', '08:00')).toBe(false);
		expect(isQuietAt(13 * 60, '21:30', '08:00')).toBe(false);
		expect(isQuietAt(13 * 60, '13:00', '14:00')).toBe(true);
		expect(isQuietAt(13 * 60, '13:00', '13:00')).toBe(false);
	});

	it('dedupe `N-L1:<user>:<fecha local>` y tono sin rachas/culpa', () => {
		expect(reminderDedupeKey('u-1', '2026-12-23')).toBe('N-L1:u-1:2026-12-23');
		expect(isToneSafeText('Time for a short practice session')).toBe(true);
		expect(isToneSafeText('You broke your streak')).toBe(false);
		expect(isToneSafeText('You missed yesterday')).toBe(false);
		expect(isToneSafeText('You lost what you learned')).toBe(false);
		expect(
			isTemplateToneSafe({
				title: 'Practice reminder',
				body: 'A short session is ready.',
				action: { label: 'Open Today', href: '/app/today' }
			})
		).toBe(true);
		expect(isTemplateToneSafe({ title: 'Lost progress', body: 'x', action: { label: 'Open', href: '/app/today' } })).toBe(false);
	});

	it('localClockParts usa la zona horaria del perfil', () => {
		expect(localClockParts(TOKYO_1900, 'Asia/Tokyo')).toEqual({ localDay: '2026-12-23', localMinute: 19 * 60 });
		expect(localClockParts(TOKYO_1900, 'America/Bogota')).toEqual({ localDay: '2026-12-23', localMinute: 5 * 60 });
		expect(localClockParts(BOGOTA_1900, 'America/Bogota')).toEqual({ localDay: '2026-12-23', localMinute: 19 * 60 });
		expect(localClockParts(BOGOTA_1900, 'UTC')).toEqual({ localDay: '2026-12-24', localMinute: 0 });
	});

	it('suscripción push válida y clasificación de estados HTTP', () => {
		expect(
			normalizePushSubscription({
				endpoint: 'https://push.example.test/send/abc',
				p256dh: 'p'.repeat(32),
				auth: 'a'.repeat(16)
			})
		).toMatchObject({ endpoint: 'https://push.example.test/send/abc' });
		expect(normalizePushSubscription({ endpoint: 'ftp://x', p256dh: 'p'.repeat(32), auth: 'a'.repeat(16) })).toBeNull();
		expect(normalizePushSubscription({ endpoint: 'https://push.example.test/x', p256dh: 'corta', auth: 'a'.repeat(16) })).toBeNull();
		expect(normalizePushSubscription({ endpoint: 'https://push.example.test/x', p256dh: 'p'.repeat(32), auth: 'x' })).toBeNull();
		expect(classifyPushStatus(410)).toEqual({ gone: true, retryable: false, permanent: true });
		expect(classifyPushStatus(404)).toEqual({ gone: true, retryable: false, permanent: true });
		expect(classifyPushStatus(400)).toEqual({ gone: false, retryable: false, permanent: true });
		expect(classifyPushStatus(401)).toEqual({ gone: false, retryable: false, permanent: true });
		expect(classifyPushStatus(403)).toEqual({ gone: false, retryable: false, permanent: true });
		expect(classifyPushStatus(500)).toEqual({ gone: false, retryable: true, permanent: false });
		expect(classifyPushStatus(null)).toEqual({ gone: false, retryable: true, permanent: false });
	});
});

describe('H-208 · recordatorio N-L1 (servicio + BD real)', () => {
	beforeEach(async () => {
		await cleanupH208();
	});

	it('ventana y dedupe: 18:59 no avisa; 19:00 crea in-app; 19:14 no duplica; 19:15 ya no toca; dedupe `N-L1:<user>:<día local>`', async () => {
		const actor = await learner('window');
		const svc = service();
		// La suite completa corre archivos en paralelo y el scan N-L1 recorre a
		// TODOS los aprendices activos de c1_test (también los de otros tests):
		// las aserciones globales del summary son relativas; las filas propias,
		// exactas. No se asume que c1_test esté vacío.
		await svc.runReminderScan({ now: BOGOTA_1859 });
		expect(await notificationRows(actor.userId)).toHaveLength(0);

		const first = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(first.created).toBeGreaterThanOrEqual(1);
		const rows = await notificationRows(actor.userId);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			template: 'N-L1',
			template_version: '1.0.0',
			dedupe_key: `N-L1:${actor.userId}:2026-12-23`,
			channels: ['app'],
			status: 'sent',
			read_at: null
		});
		expect(rows[0]!.payload).toEqual({
			title: 'Practice reminder',
			body: 'A short session is ready when you are.',
			action: { label: 'Open Today', href: '/app/today' }
		});
		expect(rows[0]!.sent_at).not.toBeNull();

		// Mismo día, otro tick dentro de la ventana: dedupe, no duplica ni reenvía.
		const again = await svc.runReminderScan({ now: BOGOTA_1914 });
		expect(again.deduped).toBeGreaterThanOrEqual(1);
		expect(await notificationRows(actor.userId)).toHaveLength(1);
		// 19:15 ya está fuera de la ventana [19:00, 19:15): el aviso propio sigue
		// siendo uno (no se crea otro ni se duplica el dedupe de hoy).
		await svc.runReminderScan({ now: BOGOTA_1915 });
		expect(await notificationRows(actor.userId)).toHaveLength(1);

		// In-app: aviso de hoy visible y marcar leído (idempotente, solo dueño).
		const notice = await svc.getTodayReminder(actor, { now: BOGOTA_1914 });
		expect(notice).toEqual({
			id: rows[0]!.id,
			title: 'Practice reminder',
			body: 'A short session is ready when you are.'
		});
		const inbox = await svc.listInApp(actor);
		expect(inbox.unreadCount).toBe(1);
		expect(inbox.items).toHaveLength(1);
		expect(inbox.items[0]).toMatchObject({
			id: rows[0]!.id,
			template: 'N-L1',
			title: 'Practice reminder',
			action: { label: 'Open Today', href: '/app/today' },
			readAt: null
		});
		expect(await svc.markRead(actor, { ids: [rows[0]!.id] })).toEqual({ updated: 1, unreadCount: 0 });
		expect(await svc.markRead(actor, { ids: [rows[0]!.id] })).toEqual({ updated: 0, unreadCount: 0 });
		expect(await svc.getTodayReminder(actor, { now: BOGOTA_1914 })).toBeNull();
		const stored = await notificationRows(actor.userId);
		expect(stored[0]!.read_at).not.toBeNull();
	});

	it('silencio 21:30–08:00: el recordatorio de hoy se descarta (sin fila); a las 08:00 en punto sí sale', async () => {
		const actor = await learner('quiet');
		const svc = service();
		await svc.updateReminder(actor, { reminderLocalTime: '23:00', quietFrom: '21:30', quietTo: '08:00' });
		const quiet = await svc.runReminderScan({ now: BOGOTA_2300 });
		expect(quiet.suppressedQuiet).toBeGreaterThanOrEqual(1);
		expect(await notificationRows(actor.userId)).toHaveLength(0);

		// 08:00 es el borde abierto del silencio: [21:30, 08:00) → 08:00 no es silencio.
		await svc.updateReminder(actor, { reminderLocalTime: '08:00' });
		const morning = await svc.runReminderScan({ now: BOGOTA_NEXT_0800 });
		expect(morning.created).toBeGreaterThanOrEqual(1);
		const rows = await notificationRows(actor.userId);
		expect(rows).toHaveLength(1);
		expect(rows[0]!.dedupe_key).toBe(`N-L1:${actor.userId}:2026-12-24`);
	});

	it('no avisa si ya terminó la sesión del día (closed_at o review_finished_at); en_progress sí avisa', async () => {
		const closed = await learner('closed');
		const reviewDone = await learner('reviewdone');
		const inProgress = await learner('inprogress');
		await addSession(closed.userId, '2026-12-23', { closedAt: '2026-12-23T13:10:00.000Z' });
		await addSession(reviewDone.userId, '2026-12-23', { reviewFinishedAt: '2026-12-23T13:10:00.000Z' });
		await addSession(inProgress.userId, '2026-12-23', {});
		const svc = service();
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.skippedFinished).toBeGreaterThanOrEqual(2);
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(await notificationRows(closed.userId)).toHaveLength(0);
		expect(await notificationRows(reviewDone.userId)).toHaveLength(0);
		expect(await notificationRows(inProgress.userId)).toHaveLength(1);
		// getTodayReminder también oculta el aviso si la sesión está terminada.
		await pool.query(
			`update planning.practice_sessions set closed_at = $1 where learner_id = $2 and local_day = $3::date`,
			['2026-12-23T13:20:00.000Z', inProgress.userId, '2026-12-23']
		);
		expect(await svc.getTodayReminder(inProgress, { now: BOGOTA_1900 })).toBeNull();
	});

	it('hora local: un aprendiz en Asia/Tokyo recibe a sus 19:00 (10:00 UTC); uno en Bogotá no', async () => {
		const tokyo = await learner('tokyo');
		const bogota = await learner('bogota');
		await setTimezone(tokyo.userId, 'Asia/Tokyo');
		const svc = service();
		const summary = await svc.runReminderScan({ now: TOKYO_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		const rows = await notificationRows(tokyo.userId);
		expect(rows[0]!.dedupe_key).toBe(`N-L1:${tokyo.userId}:2026-12-23`);
		expect(await notificationRows(bogota.userId)).toHaveLength(0);
	});

	it('sin VAPID o sin suscripción: in-app sí, push no, sin error; `channels` solo app', async () => {
		const actor = await learner('novapid');
		const sender = fakeSender(() => ({ ok: true }));
		const svcNoVapid = service({ vapid: null, pushSender: sender });
		await enablePush(svcNoVapid, actor, 'https://push.example.test/novapid');
		const summary = await svcNoVapid.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(summary.pushSent).toBe(0);
		expect(summary.pushFailed).toBe(0);
		expect(sender.calls).toHaveLength(0);
		const rows = await notificationRows(actor.userId);
		expect(rows[0]).toMatchObject({ channels: ['app'], status: 'sent' });
	});

	it('push ok: `{title, body, url}` de la plantilla, `channels` app+push, status sent y last_ok_at', async () => {
		const actor = await learner('pushok');
		const sender = fakeSender(() => ({ ok: true }));
		const svc = service({ vapid: VAPID, pushSender: sender });
		await enablePush(svc, actor, 'https://push.example.test/ok');
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(summary.pushFailed).toBe(0);
		expect(summary.subscriptionsRemoved).toBe(0);
		const okCalls = callsFor(sender, 'https://push.example.test/ok');
		expect(okCalls).toHaveLength(1);
		expect(okCalls[0]).toMatchObject({
			subscription: { endpoint: 'https://push.example.test/ok', keys: { p256dh: 'p'.repeat(32), auth: 'a'.repeat(16) } },
			message: { title: 'Practice reminder', body: 'A short session is ready when you are.', url: '/app/today' }
		});
		const rows = await notificationRows(actor.userId);
		expect(rows[0]).toMatchObject({ channels: ['app', 'push'], status: 'sent' });
		const sub = await pool.query<{ last_ok_at: Date | null }>(
			'select last_ok_at from notifications.push_subscriptions where user_id = $1',
			[actor.userId]
		);
		expect(sub.rows[0]!.last_ok_at).not.toBeNull();
	});

	it('push 410 Gone: borra la suscripción sin reintentar; fila partial; in-app intacto', async () => {
		const actor = await learner('gone');
		const ownEndpoint = 'https://push.example.test/gone';
		// Solo el endpoint propio devuelve 410: el scan es global y no debe borrar
		// suscripciones de aprendices de otros tests que corran en paralelo.
		const sender = fakeSender((input) =>
			input.subscription.endpoint === ownEndpoint
				? { ok: false, gone: true, retryable: false, statusCode: 410 }
				: { ok: true }
		);
		const svc = service({ vapid: VAPID, pushSender: sender });
		await enablePush(svc, actor, ownEndpoint);
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(summary.subscriptionsRemoved).toBeGreaterThanOrEqual(1);
		expect(callsFor(sender, ownEndpoint)).toHaveLength(1);
		expect(await notificationRows(actor.userId)).toMatchObject([
			{ channels: ['app', 'push'], status: 'partial' }
		]);
		const subs = await pool.query('select id from notifications.push_subscriptions where user_id = $1', [actor.userId]);
		expect(subs.rows).toHaveLength(0);
		const inbox = await svc.listInApp(actor);
		expect(inbox.unreadCount).toBe(1);
	});

	it('3 reintentos (4 intentos máx.) para 5xx/red: éxito al 4.º → sent; 4 fallos → partial; 400 → sin reintento y conserva suscripción', async () => {
		const retryOk = await learner('retryok');
		const retryFail = await learner('retryfail');
		const bad = await learner('badrequest');
		const svcNoPush = service();
		for (const actor of [retryOk, retryFail, bad]) {
			await enablePush(svcNoPush, actor, `https://push.example.test/${actor.userId}`);
		}
		const attemptsByEndpoint = new Map<string, number>();
		const sender = fakeSender((input) => {
			const endpoint = input.subscription.endpoint;
			const count = (attemptsByEndpoint.get(endpoint) ?? 0) + 1;
			attemptsByEndpoint.set(endpoint, count);
			if (endpoint.endsWith(retryOk.userId)) {
				return count < PUSH_MAX_ATTEMPTS
					? { ok: false, gone: false, retryable: true, statusCode: 500 }
					: { ok: true };
			}
			if (endpoint.endsWith(retryFail.userId)) {
				return { ok: false, gone: false, retryable: true, statusCode: 503 };
			}
			return { ok: false, gone: false, retryable: false, statusCode: 400 };
		});
		const svc = service({ vapid: VAPID, pushSender: sender });
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(3);
		expect(summary.pushSent).toBeGreaterThanOrEqual(1);
		expect(summary.pushFailed).toBeGreaterThanOrEqual(2);
		expect(summary.subscriptionsRemoved).toBe(0);
		expect(attemptsByEndpoint.get(`https://push.example.test/${retryOk.userId}`)).toBe(PUSH_MAX_ATTEMPTS);
		expect(attemptsByEndpoint.get(`https://push.example.test/${retryFail.userId}`)).toBe(PUSH_MAX_ATTEMPTS);
		expect(attemptsByEndpoint.get(`https://push.example.test/${bad.userId}`)).toBe(1);
		expect(PUSH_MAX_ATTEMPTS).toBe(4);
		expect((await notificationRows(retryOk.userId))[0]).toMatchObject({ status: 'sent' });
		expect((await notificationRows(retryFail.userId))[0]).toMatchObject({ status: 'partial' });
		expect((await notificationRows(bad.userId))[0]).toMatchObject({ status: 'partial' });
		// 400 no borra la suscripción; los fallos reintentables tampoco.
		const subs = await pool.query<{ user_id: string }>(
			'select user_id from notifications.push_subscriptions where user_id = any($1::uuid[])',
			[[retryFail.userId, bad.userId]]
		);
		expect(subs.rows).toHaveLength(2);
	});

	it('un fallo lanzado por el transporte cuenta como reintentable (no rompe el in-app)', async () => {
		const actor = await learner('throw');
		const svcNoPush = service();
		await enablePush(svcNoPush, actor, 'https://push.example.test/throw');
		const ownEndpoint = 'https://push.example.test/throw';
		let throwCalls = 0;
		const sender: PushSender = {
			async send(input) {
				if (input.subscription.endpoint === ownEndpoint) throwCalls += 1;
				throw Object.assign(new Error('network'), { statusCode: 502 });
			}
		};
		const svc = service({ vapid: VAPID, pushSender: sender });
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(summary.pushFailed).toBeGreaterThanOrEqual(1);
		expect(summary.subscriptionsRemoved).toBe(0);
		expect(throwCalls).toBe(PUSH_MAX_ATTEMPTS);
		expect((await notificationRows(actor.userId))[0]).toMatchObject({ status: 'partial' });
	});

	it('sin suscripción con push activado: in-app sí, push no', async () => {
		const actor = await learner('nosub');
		const sender = fakeSender(() => ({ ok: true }));
		const svc = service({ vapid: VAPID, pushSender: sender });
		await svc.updatePush(actor, { enabled: false });
		await pool.query(
			`insert into notifications.preferences (user_id, push_enabled) values ($1, true)
			 on conflict (user_id) do update set push_enabled = true`,
			[actor.userId]
		);
		const summary = await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(callsFor(sender, 'https://push.example.test/nosub')).toHaveLength(0);
		expect((await notificationRows(actor.userId))[0]).toMatchObject({ channels: ['app'], status: 'sent' });
	});

	it('plantilla: ausente → template_not_found; con "streak/missed/lost" → template_unsafe (no crea fila)', async () => {
		const actor = await learner('template');
		await expect(service({ template: null }).runReminderScan({ now: BOGOTA_1900 })).rejects.toMatchObject({
			code: 'template_not_found'
		});
		await expect(
			service({ template: template({ body: 'Your streak is waiting.' }) }).runReminderScan({
				now: BOGOTA_1900
			})
		).rejects.toMatchObject({ code: 'template_unsafe' });
		expect(await notificationRows(actor.userId)).toHaveLength(0);
	});
});

describe('H-208 · preferencias, suscripción, in-app y roles', () => {
	beforeEach(async () => {
		await cleanupH208();
	});

	it('preferencias: defaults sin fila; guardar hora/silencio/email; validaciones; fila se crea al guardar', async () => {
		const actor = await learner('prefs');
		const svc = service();
		const initial = await svc.getReminderSettings(actor);
		expect(initial.preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
		expect(initial.preferences).toMatchObject({
			pushEnabled: false,
			reminderLocalTime: '19:00',
			quietFrom: '21:30',
			quietTo: '08:00',
			weeklyReviewEmail: true
		});
		expect(initial.vapidPublicKey).toBeNull();
		const before = await pool.query('select user_id from notifications.preferences where user_id = $1', [actor.userId]);
		expect(before.rows).toHaveLength(0);

		await expect(svc.updateReminder(actor, { reminderLocalTime: '25:00' })).rejects.toMatchObject({
			code: 'invalid_time'
		});
		await expect(
			svc.updateReminder(actor, { quietFrom: '21:30', quietTo: '21:30' })
		).rejects.toMatchObject({ code: 'invalid_quiet' });
		await expect(svc.updateReminder(actor, { quietFrom: '9:00' })).rejects.toMatchObject({
			code: 'invalid_quiet'
		});

		const saved = await svc.updateReminder(actor, {
			reminderLocalTime: '07:30',
			quietFrom: '22:00',
			quietTo: '06:30',
			weeklyReviewEmail: false
		});
		expect(saved).toEqual({
			pushEnabled: false,
			reminderLocalTime: '07:30',
			quietFrom: '22:00',
			quietTo: '06:30',
			weeklyReviewEmail: false
		});
		const row = await pool.query<{ reminder_local_time: string; quiet_from: string; quiet_to: string }>(
			'select reminder_local_time, quiet_from, quiet_to from notifications.preferences where user_id = $1',
			[actor.userId]
		);
		expect(row.rows[0]).toMatchObject({ reminder_local_time: '07:30:00', quiet_from: '22:00:00', quiet_to: '06:30:00' });
		expect((await svc.getReminderSettings(actor)).preferences).toEqual(saved);
	});

	it('suscripción: activar valida y guarda; desactivar borra la del endpoint o todas', async () => {
		const actor = await learner('subs');
		const svc = service({ vapid: VAPID, pushSender: fakeSender(() => ({ ok: true })) });
		const settings = await svc.getReminderSettings(actor);
		expect(settings.vapidPublicKey).toBe(VAPID.publicKey);
		await expect(
			svc.updatePush(actor, { enabled: true, endpoint: 'ftp://bad', p256dh: 'p'.repeat(32), auth: 'a'.repeat(16) })
		).rejects.toMatchObject({ code: 'invalid_subscription' });
		await enablePush(svc, actor, 'https://push.example.test/a');
		await enablePush(svc, actor, 'https://push.example.test/b');
		expect((await svc.getReminderSettings(actor)).preferences.pushEnabled).toBe(true);
		let subs = await pool.query<{ endpoint: string }>(
			'select endpoint from notifications.push_subscriptions where user_id = $1 order by endpoint',
			[actor.userId]
		);
		expect(subs.rows.map((r) => r.endpoint)).toEqual([
			'https://push.example.test/a',
			'https://push.example.test/b'
		]);
		// Desactivar con endpoint: solo esa.
		await svc.updatePush(actor, { enabled: false, endpoint: 'https://push.example.test/a' });
		expect((await svc.getReminderSettings(actor)).preferences.pushEnabled).toBe(false);
		subs = await pool.query('select endpoint from notifications.push_subscriptions where user_id = $1', [actor.userId]);
		expect(subs.rows).toHaveLength(1);
		// Desactivar sin endpoint: todas.
		await svc.updatePush(actor, { enabled: false });
		subs = await pool.query('select endpoint from notifications.push_subscriptions where user_id = $1', [actor.userId]);
		expect(subs.rows).toHaveLength(0);
	});

	it('in-app y marcar leído: solo propias; listInApp devuelve no leídas y propias', async () => {
		const owner = await learner('owner');
		const other = await learner('other');
		const svc = service();
		await svc.runReminderScan({ now: BOGOTA_1900 });
		const rows = await notificationRows(owner.userId);
		expect(rows).toHaveLength(1);
		const id = rows[0]!.id;
		// El otro aprendiz no puede marcar el aviso ajeno (su no leído propio sigue).
		expect(await svc.markRead(other, { ids: [id] })).toEqual({ updated: 0, unreadCount: 1 });
		const otherInbox = await svc.listInApp(other);
		expect(otherInbox.items).toHaveLength(1);
		expect(otherInbox.items[0]!.id).not.toBe(id);
		expect((await notificationRows(owner.userId))[0]!.read_at).toBeNull();
		// El dueño sí; ids inválidos → invalid_ids.
		await expect(svc.markRead(owner, { ids: [''] })).rejects.toMatchObject({ code: 'invalid_ids' });
		expect(await svc.markRead(owner, { ids: [id] })).toEqual({ updated: 1, unreadCount: 0 });
		expect((await notificationRows(owner.userId))[0]!.read_at).not.toBeNull();
		// Un segundo aviso (otro día) y marcar todo.
		await svc.runReminderScan({ now: new Date('2026-12-25T00:00:00.000Z') });
		expect((await svc.listInApp(owner)).unreadCount).toBe(1);
		expect(await svc.markRead(owner)).toEqual({ updated: 1, unreadCount: 0 });
	});

	it('roles: tutor/admin no tienen recordatorio (authorize); el dueño sí; getTodayReminder no learner → null', async () => {
		const tutor = await insertUser({ email: `h208-tutor-${randomUUID().slice(0, 8)}@example.test`, role: 'tutor' });
		const admin = await insertUser({ email: `h208-admin-${randomUUID().slice(0, 8)}@example.test`, role: 'admin' });
		const svc = service();
		for (const actor of [tutor, admin]) {
			await expect(svc.getReminderSettings(actor)).rejects.toMatchObject({ name: 'AuthorizationError' });
			await expect(svc.updateReminder(actor, { reminderLocalTime: '07:00' })).rejects.toMatchObject({
				name: 'AuthorizationError'
			});
			await expect(
				svc.updatePush(actor, { enabled: false })
			).rejects.toMatchObject({ name: 'AuthorizationError' });
			await expect(svc.markRead(actor, { ids: [] })).rejects.toMatchObject({ name: 'AuthorizationError' });
			expect(await svc.getTodayReminder(actor)).toBeNull();
		}
	});
});

describe('H-208 · reset #190 (notifications) y job', () => {
	beforeEach(async () => {
		await cleanupH208();
	});

	it('deleteAllForUser borra notificaciones, preferencias y suscripciones del usuario (no toca a otro)', async () => {
		const actor = await learner('deluser');
		const other = await learner('keepuser');
		const svc = service();
		await enablePush(svc, actor, 'https://push.example.test/del');
		await enablePush(svc, other, 'https://push.example.test/keep');
		await svc.runReminderScan({ now: BOGOTA_1900 });
		expect(await notificationRows(actor.userId)).toHaveLength(1);
		expect(await notificationRows(other.userId)).toHaveLength(1);
		const deleted = await svc.deleteAllForUser(actor.userId);
		expect(deleted).toEqual({ notifications: 1, preferences: 1, pushSubscriptions: 1 });
		expect(await notificationRows(actor.userId)).toHaveLength(0);
		const prefs = await pool.query('select user_id from notifications.preferences where user_id = $1', [actor.userId]);
		expect(prefs.rows).toHaveLength(0);
		const subs = await pool.query('select id from notifications.push_subscriptions where user_id = $1', [actor.userId]);
		expect(subs.rows).toHaveLength(0);
		// El otro aprendiz queda intacto.
		expect(await notificationRows(other.userId)).toHaveLength(1);
		const otherPrefs = await pool.query('select push_enabled from notifications.preferences where user_id = $1', [other.userId]);
		expect(otherPrefs.rows).toHaveLength(1);
	});

	it('reset #190 vía orquestador: borra avisos/preferencias/suscripciones, añade claves solo si >0, conserva cuenta y audita sin PII', async () => {
		const actor = await learner('reset');
		const svc = service();
		await enablePush(svc, actor, 'https://push.example.test/reset');
		await svc.runReminderScan({ now: BOGOTA_1900 });
		const reset = createLearnerResetFor(pool, { isAllowed: () => true, authSecret: 'test-secret' });
		const result = await reset.resetById(actor.userId, { source: 'cli' });
		expect(result.deleted).toMatchObject({
			notifications: 1,
			notification_preferences: 1,
			push_subscriptions: 1
		});
		expect(result.total).toBe(3);
		expect(await notificationRows(actor.userId)).toHaveLength(0);
		// Cuenta intacta (usuario y rol siguen).
		const user = await pool.query<{ id: string }>('select id from identity.users where id = $1', [actor.userId]);
		expect(user.rows).toHaveLength(1);
		const roles = await pool.query('select role from identity.user_roles where user_id = $1', [actor.userId]);
		expect(roles.rows).toHaveLength(1);
		// Auditoría sin PII: solo ids/counts.
		const audit = await pool.query<{ actor_id: string | null; details: Record<string, unknown> }>(
			`select actor_id, details from public.audit_log where action = 'learner.progress_reset' and subject_id = $1`,
			[actor.userId]
		);
		expect(audit.rows).toHaveLength(1);
		expect(audit.rows[0]!.details.counts).toMatchObject({
			notifications: 1,
			notification_preferences: 1,
			push_subscriptions: 1
		});
		expect(JSON.stringify(audit.rows[0])).not.toContain('@example.test');
	});

	it('sin filas de notifications el reset conserva las 8 claves y total 0', async () => {
		const actor = await learner('resetempty');
		const reset = createLearnerResetFor(pool, { isAllowed: () => true, authSecret: 'test-secret' });
		const result = await reset.resetById(actor.userId, { source: 'cli' });
		expect(Object.keys(result.deleted).sort()).toEqual(
			[
				'estimates',
				'learner_items',
				'placement_sessions',
				'plan_adjustments',
				'plan_snapshots',
				'profiles',
				'score_observations',
				'slot_completions'
			].sort()
		);
		expect(result.total).toBe(0);
	});

	it('createReminderJobFor.run(now) ejecuta el escaneo (usado por worker/CLI) y devuelve counts sin PII', async () => {
		const actor = await learner('job');
		const job = createReminderJobFor(pool, {
			templates: templatesFor(template()),
			vapid: null
		});
		const summary = await job.run(BOGOTA_1900);
		expect(summary.created).toBeGreaterThanOrEqual(1);
		expect(summary.pushSent).toBe(0);
		expect(summary.pushFailed).toBe(0);
		expect(await notificationRows(actor.userId)).toHaveLength(1);
		expect(Object.keys(summary).sort()).toEqual(
			[
				'created',
				'deduped',
				'due',
				'now',
				'pushFailed',
				'pushSent',
				'scanned',
				'skippedFinished',
				'subscriptionsRemoved',
				'suppressedQuiet'
			].sort()
		);
		expect(JSON.stringify(summary)).not.toContain(actor.userId);
	});
});
