import { json } from '@sveltejs/kit';
import { pool } from '$lib/server/db/client';

export async function GET() {
	try {
		await pool.query('select 1');
		return json({ status: 'ok', db: 'ok' });
	} catch {
		return json({ status: 'degraded', db: 'error' }, { status: 503 });
	}
}