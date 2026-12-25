/**
 * H-306 · `GET /legal/[...doc]`: versión legal en español del aviso de
 * privacidad vigente (`privacy-notice-v2.es`) y aviso en inglés (`privacy-notice-v2`); v1 (registro) sigue servible (`privacy-notice-v1[.es]`),
 * servidos como HTML autónomo sin scripts (renderizado desde
 * `content/legal/*.md`; sin PDF: `pdfUrl: null`).
 *
 * Público (sin sesión; auth exime `/legal/*` del gate): es la referencia legal
 * fuera de la interfaz de estudio, enlazada desde el aviso. Solo ids de la
 * versión vigente; cualquier otro (`../`, versiones no publicadas, etc.) → 404.
 * Sin estado, sin BD, sin logs del contenido.
 */
import { error, type RequestEvent } from '@sveltejs/kit';
import { getContent } from '$lib/server/content';

export const GET = async ({ params }: RequestEvent): Promise<Response> => {
	const documentId = params.doc ?? '';
	const page = await getContent().legal.page(documentId);
	if (!page) throw error(404, "This page isn't available.");
	return new Response(page.html, {
		status: 200,
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};
