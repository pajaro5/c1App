/**
 * H-210 · `GET /media/phave/{cardId}.mp3`: sirve el MP3 local de una ficha C-08
 * generado por `pnpm content:audio` (`.data/content-audio/phave/{cardId}.mp3`).
 *
 * Solo claves `phave/PHV-<rank3>-<sense>.mp3` (sin path traversal ni otros
 * archivos); 404 para cualquier otra cosa. `audioUrl` de la API de content
 * apunta aquí (`/media/phave/{cardId}.mp3`). En producción, cuando exista
 * Spaces (H-003), la URL pública podrá venir del almacenamiento de objetos.
 */
import { error, type RequestEvent } from '@sveltejs/kit';
import { readContentAudio } from '$lib/server/content-audio';

export const GET = async ({ params }: RequestEvent): Promise<Response> => {
	const key = params.key ?? '';
	const audio = await readContentAudio(key);
	if (!audio) throw error(404, 'Not found');
	const body = audio.body.slice();
	return new Response(body.buffer, {
		status: 200,
		headers: {
			'content-type': audio.contentType,
			'content-length': String(body.byteLength),
			'cache-control': 'public, max-age=86400'
		}
	});
};
