/**
 * H-608 · Descarga de la exportación (CU-24). Requiere sesión activa del
 * aprendiz dueño: sin sesión → 401; otra cuenta o id inexistente → 404;
 * exportación aún no lista → 409; caducada → 410. Nunca hay enlace público:
 * el ZIP vive en `identity.data_requests.payload` y se sirve solo aquí.
 */
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getPrivacy } from '$lib/server/auth/privacy';

function safeFilename(value: string): string {
	return value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'c1-my-data.zip';
}

export const GET: RequestHandler = async ({ params, locals }) => {
	const actor = await getActor({ locals });
	if (!actor) {
		return json({ error: 'unauthorized' }, { status: 401, headers: { 'cache-control': 'no-store' } });
	}
	if (actor.role !== 'learner') {
		return json({ error: 'forbidden' }, { status: 403, headers: { 'cache-control': 'no-store' } });
	}
	const result = await getPrivacy().getExportDownload(actor, params.id);
	if (result.status !== 'ok') {
		const status = result.status === 'not_found' ? 404 : result.status === 'not_ready' ? 409 : 410;
		return json({ error: result.status }, { status, headers: { 'cache-control': 'no-store' } });
	}
	return new Response(new Uint8Array(result.bytes), {
		status: 200,
		headers: {
			'content-type': result.mime,
			'content-disposition': `attachment; filename="${safeFilename(result.filename)}"`,
			'content-length': String(result.bytes.length),
			'cache-control': 'no-store'
		}
	});
};
