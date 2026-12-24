/**
 * H-207 bis · Adaptador LOCAL del puerto `ImageStorage` para desarrollo.
 *
 * Escribe cada objeto en `<rootDir>/<key>` (por defecto
 * `.data/content-images/phave/{id}.webp`), de forma idempotente: si el archivo
 * ya existe con exactamente el mismo contenido no se reescribe. No conoce URL
 * pública (`url: null`): servir la imagen (p. ej. `/media/phave/{id}.webp`) es
 * responsabilidad de H-207; el almacenamiento de objetos (Spaces) queda para
 * H-003. No usa red ni credenciales.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ImageStorage, ImageStoragePutInput, ImageStoragePutResult } from '../../../ports/content';

/** Resuelve una clave lógica segura dentro de `rootDir` (sin `..` ni absolutas). */
export function resolveImageStoragePath(rootDir: string, key: string): string {
	if (typeof key !== 'string' || key.length === 0) {
		throw new Error('content:images · clave de imagen vacía');
	}
	if (key.startsWith('/') || key.startsWith('\\') || key.includes('\0')) {
		throw new Error('content:images · clave de imagen inválida');
	}
	const root = path.resolve(rootDir);
	const target = path.resolve(root, ...key.split('/'));
	if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
		throw new Error('content:images · clave de imagen fuera del almacenamiento local');
	}
	return target;
}

export function createLocalImageStorage(options: { rootDir: string }): ImageStorage {
	const rootDir = path.resolve(options.rootDir);

	return {
		async put(input: ImageStoragePutInput): Promise<ImageStoragePutResult> {
			const target = resolveImageStoragePath(rootDir, input.key);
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
		}
	};
}
