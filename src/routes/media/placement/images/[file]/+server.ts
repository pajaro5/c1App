/**
 * H-403 · `GET /media/placement/images/{ps2-a|ps2-b|ps2-c}.jpg`: imágenes
 * públicas de C-02 para la consigna PS-2 (pictures de la evaluación inicial).
 * Whitelist estricta (sin path traversal); 404 para cualquier otra clave.
 */
import { error, type RequestEvent } from '@sveltejs/kit';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const ALLOWED = new Set(['ps2-a.jpg', 'ps2-b.jpg', 'ps2-c.jpg']);

export const GET = async ({ params }: RequestEvent): Promise<Response> => {
	const file = params.file ?? '';
	if (!ALLOWED.has(file)) throw error(404, 'Not found');
	try {
		const bytes = await readFile(
			path.resolve(process.cwd(), 'content', 'placement', 'images', file)
		);
		return new Response(new Uint8Array(bytes), {
			status: 200,
			headers: {
				'content-type': 'image/jpeg',
				'cache-control': 'public, max-age=86400'
			}
		});
	} catch {
		throw error(404, 'Not found');
	}
};
