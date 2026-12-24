/**
 * `pnpm content:images [--images-dir <dir>] [--content-dir <dir>]` · H-207 (C-08).
 *
 * Importación de las imágenes de las fichas del primer encuentro (§5.4).
 * En H-207 **no hay bucket, credenciales ni SDK de Spaces** y el script NO sube
 * nada: valida lo que haya en `content/phave/images/` (nombre `PHV-xxx-y.*`),
 * comprueba que la ficha tenga `image.alt` (sin alt la imagen no se muestra) y
 * deja `image.key` como está. Sin imágenes o sin bucket termina con código 0:
 * la ficha funciona sin imagen (`image.status: pending`).
 *
 * Cuando exista el bucket/SDK, la subida real (WebP 512×512 → `phave/{id}.webp`
 * y `image.key`) se añadirá aquí sin cambiar el contrato de las fichas; esta
 * versión deja el punto de extensión documentado y probado (nunca sube nada).
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export interface ContentImagesOptions {
	/** Directorio con archivos `PHV-xxx-y.(png|jpg|jpeg|webp)` (por defecto `content/phave/images`). */
	imagesDir?: string;
	/** Raíz de content/ (por defecto `content`); las bandas se leen de `phave/encounters`. */
	contentDir?: string;
}

export interface ContentImagesResult {
	exitCode: number;
	/** Archivos `PHV-*` encontrados en el directorio de imágenes. */
	filesFound: number;
	/** Fichas con archivo, alt y sin imagen reportada: listas para subir cuando haya bucket. */
	ready: number;
	skippedNoCard: number;
	skippedNoAlt: number;
	skippedReported: number;
	uploaded: 0;
	messages: string[];
}

interface ImageMeta {
	alt: string | null;
	status: string | null;
}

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

/**
 * Ejecuta la importación local de imágenes (sin red y sin subir nada).
 * Devuelve el resultado y los mensajes; el CLI los imprime y sale con `exitCode`.
 */
export function runContentImages(options: ContentImagesOptions = {}): ContentImagesResult {
	const cwd = process.cwd();
	const contentDir = path.resolve(cwd, options.contentDir ?? 'content');
	const imagesDir = path.resolve(cwd, options.imagesDir ?? path.join(contentDir, 'phave', 'images'));
	const messages: string[] = [];
	const result: ContentImagesResult = {
		exitCode: 0,
		filesFound: 0,
		ready: 0,
		skippedNoCard: 0,
		skippedNoAlt: 0,
		skippedReported: 0,
		uploaded: 0,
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

	const meta = readImageMeta(contentDir);
	const bucketConfigured = Boolean(
		process.env.SPACES_BUCKET?.trim() ||
			process.env.SPACES_ENDPOINT?.trim() ||
			process.env.S3_BUCKET?.trim()
	);
	for (const file of files) {
		const id = file.replace(/\.(png|jpe?g|webp)$/i, '');
		const image = meta.get(id);
		if (!image) {
			result.skippedNoCard += 1;
			continue;
		}
		if (image.status === 'reported') {
			result.skippedReported += 1;
			continue;
		}
		if (!image.alt) {
			result.skippedNoAlt += 1;
			continue;
		}
		result.ready += 1;
	}
	messages.push(
		`content:images · ${result.filesFound} imagen(es) local(es): ${result.ready} lista(s), ` +
			`${result.skippedNoAlt} sin alt (no se muestran, §5.4), ${result.skippedNoCard} sin ficha, ` +
			`${result.skippedReported} reportada(s).`
	);
	if (result.ready > 0) {
		messages.push(
			bucketConfigured
				? 'content:images · hay bucket configurado, pero la subida a Spaces no está disponible ' +
						'en este entorno (sin SDK): no se ha subido nada; image.key sigue sin cambiar.'
				: 'content:images · sin bucket/credenciales: no se sube nada; image.key sigue sin cambiar ' +
						'(las fichas se muestran sin imagen).'
		);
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
		if (arg === '--images-dir' || arg === '--content-dir') {
			const value = argv[index + 1];
			if (!value || value.startsWith('--')) {
				return { options, help: false, error: `${arg} necesita una ruta` };
			}
			if (arg === '--images-dir') options.imagesDir = value;
			else options.contentDir = value;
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
		console.log('Uso: pnpm content:images [--images-dir <dir>] [--content-dir <dir>]');
		process.exitCode = 0;
	} else if (parsed.error) {
		console.error(`content:images · ${parsed.error}`);
		process.exitCode = 2;
	} else {
		try {
			const result = runContentImages(parsed.options);
			for (const message of result.messages) console.log(message);
			process.exitCode = result.exitCode;
		} catch (error) {
			console.error(
				`content:images · error inesperado: ${error instanceof Error ? error.message : String(error)}`
			);
			process.exitCode = 1;
		}
	}
}
