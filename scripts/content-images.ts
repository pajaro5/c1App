/**
 * `pnpm content:images [--images-dir <dir>] [--content-dir <dir>] [--storage-dir <dir>]`
 * · H-207 bis (C-08, §5.4).
 *
 * - Sin archivos en `content/phave/images/` (o sin alt) termina con código 0 y
 *   no toca nada: la ficha funciona sin imagen (`image.status='pending'`).
 * - Con archivos `PHV-xxx-y.(png|jpg|jpeg|webp)`: convierte a **WebP 512×512**
 *   con `sharp`, lo guarda por el **puerto `ImageStorage`** (adaptador local en
 *   dev, raíz `.data/content-images/`; clave lógica `phave/{id}.webp`) y fija
 *   `image.key` + `image_status='generated'` en `content.encounter_cards` vía
 *   la API de aplicación de content (`encounters.setImage`). Idempotente:
 *   repetir no reescribe el archivo ni la ficha (`unchanged`).
 * - Nunca revive una ficha o imagen `reported`; exige `image.alt` (sin alt la
 *   imagen no se muestra). No sube a Spaces: el puerto de objetos y la URL
 *   pública quedan para H-003/H-207 (el adaptador local devuelve `url: null`;
 *   los bytes quedan en `<storage-dir>/phave/{id}.webp`).
 * - La consola admin NO usa este script; `/admin` solo lista resúmenes seguros
 *   de fichas reportadas (`encounters.listReportedSummaries`).
 *
 * Uso con BD: `DATABASE_URL` debe apuntar a la base con C-08 importada (para
 * tests: `DATABASE_URL=$TEST_DATABASE_URL`, como `content:import`).
 * `--content-dir` se conserva para validar/leer la fuente YAML en modo sin BD
 * (tests de contenido); con BD manda la ficha importada (alt/estado reportado
 * reales).
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import sharp from 'sharp';
import YAML from 'yaml';
import * as schema from '../src/lib/server/modules/content/infrastructure/schema';
import { createContentFor } from '../src/lib/server/modules/content/infrastructure/composition';
import type { ContentService } from '../src/lib/server/modules/content/application/content-service';
import type { ImageStorage } from '../src/lib/server/ports/content';
import { createLocalImageStorage } from '../src/lib/server/modules/content/infrastructure/image-storage';

export interface ContentImagesOptions {
	/** Directorio con archivos `PHV-xxx-y.(png|jpg|jpeg|webp)` (por defecto `content/phave/images`). */
	imagesDir?: string;
	/** Raíz de content/ (por defecto `content`); solo se usa como fallback sin BD. */
	contentDir?: string;
	/** Raíz del almacenamiento local (por defecto `.data/content-images`). */
	storageDir?: string;
	/** Inyectable en tests: gateway de content (con BD real o doble). */
	content?: Pick<ContentService, 'encounters'>;
	/** Inyectable en tests: puerto de almacenamiento. */
	storage?: ImageStorage;
	/**
	 * CLI: abre la BD (`DATABASE_URL`/`TEST_DATABASE_URL`) para leer la ficha
	 * importada (alt/estado) y fijar `image.key`. Sin esto, y sin `content`, se
	 * mantiene el modo de solo validación sobre el YAML (sin subir ni escribir).
	 */
	useDatabase?: boolean;
}

export interface ContentImagesResult {
	exitCode: number;
	/** Archivos `PHV-*` encontrados en el directorio de imágenes. */
	filesFound: number;
	/** Fichas con archivo, alt y sin ficha/imagen reportada: aptas para subir. */
	ready: number;
	skippedNoCard: number;
	skippedNoAlt: number;
	skippedReported: number;
	/** Imágenes nuevas/actualizadas en este pase (archivo o `image.key`). */
	uploaded: number;
	/** Imágenes ya idénticas en almacenamiento y ficha (idempotencia). */
	unchanged: number;
	/** Fallos de conversión/almacenamiento/BD (si > 0, exitCode=1). */
	failed: number;
	/** Raíz del adaptador local usado (informativo). */
	storageDir?: string;
	messages: string[];
}

interface ImageMeta {
	alt: string | null;
	status: string | null;
}

const DEFAULT_STORAGE_DIR = '.data/content-images';

function readImageMeta(contentDir: string): Map<string, ImageMeta> {
	const map = new Map<string, ImageMeta>();
	const encountersDir = path.join(contentDir, 'phave', 'encounters');
	let entries: string[];
	try {
		entries = fs.readdirSync(encountersDir).filter((entry) => /^band-\d+\.yaml$/.test(entry));
	} catch {
		return map;
	}
	for (const entry of entries) {
		let doc: unknown;
		try {
			doc = YAML.parse(fs.readFileSync(path.join(encountersDir, entry), 'utf8'));
		} catch {
			continue;
		}
		if (typeof doc !== 'object' || doc === null) continue;
		const cards = (doc as { cards?: unknown }).cards;
		if (!Array.isArray(cards)) continue;
		for (const raw of cards) {
			if (typeof raw !== 'object' || raw === null) continue;
			const card = raw as { id?: unknown; image?: { alt?: unknown; status?: unknown } | null };
			if (typeof card.id !== 'string') continue;
			const alt = card.image && typeof card.image.alt === 'string' ? card.image.alt : null;
			const status =
				card.image && typeof card.image.status === 'string' ? card.image.status : null;
			map.set(card.id, { alt, status });
		}
	}
	return map;
}

/** Convierte una imagen local a WebP 512×512 (recorte central, calidad 82). */
export async function convertToWebp512(input: Buffer): Promise<Buffer> {
	return sharp(input)
		.resize(512, 512, { fit: 'cover', position: 'centre' })
		.webp({ quality: 82 })
		.toBuffer();
}

function imageKeyFor(cardId: string): string {
	return `phave/${cardId}.webp`;
}

interface EncounterMeta {
	cardId: string;
	alt: string | null;
	reported: boolean;
}

async function openDatabaseContent(): Promise<{
	content: Pick<ContentService, 'encounters'>;
	close: () => Promise<void>;
}> {
	const connectionString = process.env.DATABASE_URL;
	if (!connectionString) {
		throw new Error('content:images · falta DATABASE_URL (o TEST_DATABASE_URL) para leer/escribir content');
	}
	const pool = new pg.Pool({ connectionString });
	const content = createContentFor(drizzle(pool, { schema }));
	return { content, close: () => pool.end() };
}

export async function runContentImages(options: ContentImagesOptions = {}): Promise<ContentImagesResult> {
	const cwd = process.cwd();
	const contentDir = path.resolve(cwd, options.contentDir ?? 'content');
	const imagesDir = path.resolve(cwd, options.imagesDir ?? path.join(contentDir, 'phave', 'images'));
	const storageDir = path.resolve(cwd, options.storageDir ?? DEFAULT_STORAGE_DIR);
	const messages: string[] = [];
	const result: ContentImagesResult = {
		exitCode: 0,
		filesFound: 0,
		ready: 0,
		skippedNoCard: 0,
		skippedNoAlt: 0,
		skippedReported: 0,
		uploaded: 0,
		unchanged: 0,
		failed: 0,
		storageDir,
		messages
	};

	let files: string[];
	try {
		files = fs
			.readdirSync(imagesDir)
			.filter((entry) => /^PHV-\d{3}-\d+\.(png|jpe?g|webp)$/i.test(entry))
			.sort();
	} catch {
		files = [];
	}
	result.filesFound = files.length;
	if (files.length === 0) {
		messages.push(
			'content:images · 0 imágenes locales en content/phave/images; las fichas siguen con ' +
				'image.status="pending" y se muestran sin imagen (la ficha funciona igual).'
		);
		return result;
	}

	// Con BD (CLI o `content` inyectado) la ficha importada manda: alt y estado
	// reported reales. Sin BD se mantiene el modo de solo validación del YAML.
	let content = options.content ?? null;
	let close: (() => Promise<void>) | null = null;
	if (!content && options.useDatabase) {
		const opened = await openDatabaseContent();
		content = opened.content;
		close = opened.close;
	}
	const storage = options.storage ?? createLocalImageStorage({ rootDir: storageDir });

	try {
		let dbCardsById: Map<string, EncounterMeta> | null = null;
		if (content) {
			const cards = await content.encounters.list();
			dbCardsById = new Map(
				cards.map((card) => [
					card.cardId,
					{
						cardId: card.cardId,
						alt: card.image.alt,
						reported: card.status === 'reported' || card.image.status === 'reported'
					}
				])
			);
		}
		const yamlMeta = content ? null : readImageMeta(contentDir);

		for (const file of files) {
			const id = file.replace(/\.(png|jpe?g|webp)$/i, '');
			const meta: EncounterMeta | null = content
				? (dbCardsById?.get(id) ?? null)
				: (() => {
						const yaml = yamlMeta?.get(id) ?? null;
						if (!yaml) return null;
						return {
							cardId: id,
							alt: yaml.alt,
							reported: yaml.status === 'reported'
						};
					})();
			if (!meta) {
				result.skippedNoCard += 1;
				continue;
			}
			if (meta.reported) {
				result.skippedReported += 1;
				continue;
			}
			if (!meta.alt) {
				result.skippedNoAlt += 1;
				continue;
			}
			result.ready += 1;

			// Modo sin BD (tests de contenido): solo validación; no sube ni escribe.
			if (!content) continue;

			const key = imageKeyFor(id);
			try {
				const input = fs.readFileSync(path.join(imagesDir, file));
				const body = await convertToWebp512(input);
				const put = await storage.put({ key, body, contentType: 'image/webp' });
				const set = await content.encounters.setImage(meta.cardId, { key });
				if (set === 'reported') {
					result.skippedReported += 1;
					result.ready -= 1;
					continue;
				}
				if (set === 'missing_alt') {
					result.skippedNoAlt += 1;
					result.ready -= 1;
					continue;
				}
				if (set === 'not_found') {
					result.skippedNoCard += 1;
					result.ready -= 1;
					continue;
				}
				if (put.skipped && set === 'unchanged') result.unchanged += 1;
				else result.uploaded += 1;
			} catch {
				result.failed += 1;
			}
		}

		if (!content) {
			messages.push(
				`content:images · ${result.filesFound} imagen(es) local(es): ${result.ready} lista(s), ` +
					`${result.skippedNoAlt} sin alt (no se muestran, §5.4), ${result.skippedNoCard} sin ficha, ` +
					`${result.skippedReported} reportada(s). Sin BD: solo validación; no se sube ni se modifica image.key.`
			);
		} else {
			messages.push(
				`content:images · ${result.filesFound} imagen(es) local(es): ${result.ready} lista(s), ` +
					`${result.uploaded} subida(s)/actualizada(s), ${result.unchanged} sin cambios, ` +
					`${result.skippedNoAlt} sin alt (no se muestran, §5.4), ${result.skippedNoCard} sin ficha, ` +
					`${result.skippedReported} reportada(s). Almacenamiento local: ${storageDir} (clave phave/{id}.webp).`
			);
			if (result.failed > 0) {
				result.exitCode = 1;
				messages.push(
					`content:images · ${result.failed} imagen(es) fallaron al convertirse/guardarse; revisa los archivos y reintenta.`
				);
			}
			messages.push(
				'content:images · Spaces no está conectado en este entorno: las imágenes quedan en el almacenamiento local; ' +
					'la URL pública (p. ej. /media/phave/{id}.webp) queda para H-207/H-003.'
			);
		}
	} finally {
		await close?.();
	}
	return result;
}

function parseArgs(argv: string[]): {
	options: ContentImagesOptions;
	help: boolean;
	error: string | null;
} {
	const options: ContentImagesOptions = {};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index] ?? '';
		if (arg === '--help' || arg === '-h') return { options, help: true, error: null };
		if (arg === '--images-dir' || arg === '--content-dir' || arg === '--storage-dir') {
			const value = argv[index + 1];
			if (!value || value.startsWith('--')) {
				return { options, help: false, error: `${arg} necesita una ruta` };
			}
			if (arg === '--images-dir') options.imagesDir = value;
			else if (arg === '--content-dir') options.contentDir = value;
			else options.storageDir = value;
			index += 1;
			continue;
		}
		return { options, help: false, error: `opción desconocida: ${arg}` };
	}
	return { options, help: false, error: null };
}

const isDirectRun =
	process.argv[1] !== undefined &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
	const parsed = parseArgs(process.argv.slice(2));
	if (parsed.help) {
		console.log(
			'Uso: pnpm content:images [--images-dir <dir>] [--content-dir <dir>] [--storage-dir <dir>]'
		);
		process.exitCode = 0;
	} else if (parsed.error) {
		console.error(`content:images · ${parsed.error}`);
		process.exitCode = 2;
	} else {
		runContentImages({ ...parsed.options, useDatabase: true })
			.then((result) => {
				for (const message of result.messages) console.log(message);
				process.exitCode = result.exitCode;
			})
			.catch((error) => {
				console.error(
					`content:images · error inesperado: ${error instanceof Error ? error.message : String(error)}`
				);
				process.exitCode = 1;
			});
	}
}
