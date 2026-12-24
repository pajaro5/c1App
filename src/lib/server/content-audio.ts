/**
 * H-210 · Lectura del audio local de C-08 para `GET /media/[...key]`.
 *
 * Solo sirve claves `phave/PHV-<rank3>-<sense>.mp3` del almacenamiento local
 * (`.data/content-audio` por defecto; `CONTENT_AUDIO_STORAGE_DIR` lo cambia en
 * tests/e2e). No hay bucket ni URL de Spaces hasta H-003; cuando exista, esta
 * ruta podrá redirigir/leer de Spaces o dejar de usarse. Sin path traversal:
 * la clave se valida con `ENCOUNTER_AUDIO_KEY_RE` y se resuelve dentro de la
 * raíz con `resolveAudioStoragePath`.
 */
import fs from 'node:fs/promises';
import { ENCOUNTER_AUDIO_KEY_RE } from './modules/content/domain/encounter-audio';
import {
	contentAudioStorageRoot,
	resolveAudioStoragePath
} from './modules/content/infrastructure/audio-storage';

export interface ContentAudioFile {
	body: Uint8Array;
	contentType: 'audio/mpeg';
}

/** Devuelve el MP3 local de una clave válida, o null si no existe/no es válida. */
export async function readContentAudio(key: string): Promise<ContentAudioFile | null> {
	if (!ENCOUNTER_AUDIO_KEY_RE.test(key)) return null;
	try {
		const file = resolveAudioStoragePath(contentAudioStorageRoot(), key);
		const body = await fs.readFile(file);
		if (body.length === 0) return null;
		return { body: new Uint8Array(body), contentType: 'audio/mpeg' };
	} catch {
		return null;
	}
}
