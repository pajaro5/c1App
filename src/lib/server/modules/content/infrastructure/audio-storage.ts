/**
 * H-210 · Adaptador LOCAL del puerto `AudioStorage` para desarrollo.
 *
 * Escribe cada MP3 en `<rootDir>/<key>` (por defecto
 * `.data/content-audio/phave/{cardId}.mp3`, ignorada por git), de forma
 * idempotente: si el archivo ya existe con exactamente el mismo contenido no se
 * reescribe. No conoce URL pública (`url: null`): la app sirve el archivo en
 * `GET /media/{key}` (solo `phave/*.mp3`); el almacenamiento de objetos
 * (Spaces) y su URL pública quedan para H-003.
 *
 * `rootDir` se puede fijar con `CONTENT_AUDIO_STORAGE_DIR` (útil en tests/e2e);
 * el script también acepta `--storage-dir`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AudioStorage, AudioStoragePutInput, AudioStoragePutResult } from '../../../ports/content';

/** Raíz del almacenamiento local de audio (env > `.data/content-audio`). */
export function contentAudioStorageRoot(
	env: Record<string, string | undefined> = process.env
): string {
	const fromEnv = env.CONTENT_AUDIO_STORAGE_DIR?.trim();
	return fromEnv
		? path.resolve(fromEnv)
		: path.resolve(process.cwd(), '.data', 'content-audio');
}

/** Resuelve una clave lógica segura dentro de `rootDir` (sin `..` ni absolutas). */
export function resolveAudioStoragePath(rootDir: string, key: string): string {
	if (typeof key !== 'string' || key.length === 0) {
		throw new Error('content:audio · clave de audio vacía');
	}
	if (key.startsWith('/') || key.startsWith('\\') || key.includes('\0')) {
		throw new Error('content:audio · clave de audio inválida');
	}
	const root = path.resolve(rootDir);
	const target = path.resolve(root, ...key.split('/'));
	if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
		throw new Error('content:audio · clave de audio fuera del almacenamiento local');
	}
	return target;
}

export function createLocalAudioStorage(options: { rootDir?: string } = {}): AudioStorage {
	const rootDir = path.resolve(options.rootDir ?? contentAudioStorageRoot());

	return {
		async put(input: AudioStoragePutInput): Promise<AudioStoragePutResult> {
			const target = resolveAudioStoragePath(rootDir, input.key);
			await fs.mkdir(path.dirname(target), { recursive: true });
			const existing = await fs.readFile(target).catch(() => null);
			if (existing && existing.equals(Buffer.from(input.body))) {
				return { key: input.key, url: null, skipped: true };
			}
			// Escritura atómica: temporal en el mismo directorio y rename.
			const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
			try {
				await fs.writeFile(temp, input.body);
				await fs.rename(temp, target);
			} catch (error) {
				await fs.rm(temp, { force: true }).catch(() => {});
				throw error;
			}
			return { key: input.key, url: null, skipped: false };
		},

		async has(key: string): Promise<boolean> {
			try {
				await fs.access(resolveAudioStoragePath(rootDir, key));
				return true;
			} catch {
				return false;
			}
		}
	};
}
