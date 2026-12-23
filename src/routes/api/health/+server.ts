import { json } from '@sveltejs/kit';
import { getIdentity } from '$lib/server/auth/identity';

export async function GET() {
	try {
		await getIdentity().ping();
		return json({ status: 'ok', db: 'ok' });
	} catch {
		return json({ status: 'degraded', db: 'error' }, { status: 503 });
	}
}