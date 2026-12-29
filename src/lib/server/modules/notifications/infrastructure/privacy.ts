/**
 * H-608 · Borrado de las tablas del módulo notifications para una cuenta:
 * avisos, preferencias y suscripciones push. No se exportan en CU-24 (no están
 * en el inventario §2; el reset #190 usa `deleteAllForUser`).
 */
import type pg from 'pg';

export async function eraseNotificationsPrivacy(
	pool: pg.Pool,
	userId: string
): Promise<Record<string, number>> {
	const client = await pool.connect();
	const counts: Record<string, number> = {};
	try {
		await client.query('begin');
		const notifications = await client.query(
			'delete from notifications.notifications where recipient_id = $1',
			[userId]
		);
		const preferences = await client.query(
			'delete from notifications.preferences where user_id = $1',
			[userId]
		);
		const push = await client.query(
			'delete from notifications.push_subscriptions where user_id = $1',
			[userId]
		);
		counts.notifications = notifications.rowCount ?? 0;
		counts.preferences = preferences.rowCount ?? 0;
		counts.push_subscriptions = push.rowCount ?? 0;
		await client.query('commit');
		return counts;
	} catch (error) {
		await client.query('rollback').catch(() => undefined);
		throw error;
	} finally {
		client.release();
	}
}
