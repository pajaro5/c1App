/**
 * H-207 bis · `content:images` con adaptador local (WebP 512×512, sharp).
 *
 * Fixture temporal: una imagen PNG sintética en un directorio temporal, una
 * ficha C-08 importada con `image.alt`, y almacenamiento local temporal. No se
 * toca `content/phave/images` real ni el YAML C-08.
 *
 * Cubre: sin imágenes exit 0; convierte a WebP 512×512; sube por `ImageStorage`
 * local con clave `phave/{id}.webp`; llena `image.key` e `image_status=generated`;
 * idempotente (2.º pase = unchanged); no revive ficha/imagen `reported`; sin alt
 * se salta; limpia temporales.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { runContentImages } from '../../../scripts/content-images';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { importEncountersFromDir } from '../../../src/lib/server/modules/content/infrastructure/encounters';
import {
	PHAVE_JSON,
	REPO_ROOT,
	acquireContentTestLock,
	closeContentTest,
	contentService,
	db,
	pool,
	resetContentTables
} from './helpers';

const ENCOUNTERS_DIR = path.join(REPO_ROOT, 'content', 'phave', 'encounters');
const tempDirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

async function pngFixture(width = 800, height = 600): Promise<Buffer> {
	return sharp({
		create: {
			width,
			height,
			channels: 3,
			background: { r: 90, g: 140, b: 190 }
		}
	})
		.png()
		.toBuffer();
}

async function baseImport() {
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
	const all = await contentService().encounters.list();
	const target = all[0];
	const other = all[1];
	if (!target || !other) throw new Error('expected at least two encounter cards');
	return { target, other };
}

async function setImageAlt(senseId: string, alt: string | null): Promise<void> {
	await pool.query('update content.encounter_cards set image_alt = $1 where sense_id = $2', [
		alt,
		senseId
	]);
}

async function readImageRow(senseId: string): Promise<{
	image_key: string | null;
	image_status: string;
	status: string;
	image_alt: string | null;
}> {
	const { rows } = await pool.query<{
		image_key: string | null;
		image_status: string;
		status: string;
		image_alt: string | null;
	}>(
		'select image_key, image_status, status, image_alt from content.encounter_cards where sense_id = $1',
		[senseId]
	);
	const row = rows[0];
	if (!row) throw new Error('expected encounter card row');
	return row;
}

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContentTest();
		for (const dir of tempDirs) {
			try {
				// En Windows, libvips (sharp) puede retener el handle del WebP recién
				// leído hasta que el proceso termina; el directorio está fuera del
				// repo y es temporal. En Linux/CI se borra normalmente.
				fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
			} catch {
				// limpieza best-effort (solo Windows con sharp)
			}
		}
	}
});

describe('H-207 bis · content:images con almacenamiento local', () => {
	it('sin imágenes: exit 0, sin tocar BD ni almacenamiento', async () => {
		const { target } = await baseImport();
		const before = await readImageRow(target.senseId);
		const imagesDir = tempDir('c1-img-empty-');
		const storageDir = tempDir('c1-img-store-');
		const result = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(result.exitCode).toBe(0);
		expect(result.filesFound).toBe(0);
		expect(result.uploaded).toBe(0);
		expect(result.failed).toBe(0);
		expect(result.messages.join('\n')).toContain('0 imágenes locales');
		expect(await readImageRow(target.senseId)).toEqual(before);
	});

	it('convierte a WebP 512×512, guarda en phave/{id}.webp, llena image.key y es idempotente', async () => {
		const { target } = await baseImport();
		const alt = 'A person walking through a doorway';
		await setImageAlt(target.senseId, alt);
		const imagesDir = tempDir('c1-img-files-');
		const storageDir = tempDir('c1-img-store-');
		fs.writeFileSync(path.join(imagesDir, `${target.cardId}.png`), await pngFixture());

		const first = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(first.exitCode).toBe(0);
		expect(first.failed).toBe(0);
		expect(first.filesFound).toBe(1);
		expect(first.ready).toBe(1);
		expect(first.uploaded).toBe(1);
		expect(first.unchanged).toBe(0);

		const key = `phave/${target.cardId}.webp`;
		const stored = path.join(storageDir, 'phave', `${target.cardId}.webp`);
		expect(fs.existsSync(stored)).toBe(true);
		const metadata = await sharp(stored).metadata();
		expect(metadata.format).toBe('webp');
		expect(metadata.width).toBe(512);
		expect(metadata.height).toBe(512);

		const row = await readImageRow(target.senseId);
		expect(row.image_key).toBe(key);
		expect(row.image_status).toBe('generated');
		expect(row.status).not.toBe('reported');
		expect(row.image_alt).toBe(alt);

		const card = await contentService().encounters.getBySenseId(target.senseId);
		expect(card?.image).toEqual({ key, alt, status: 'generated' });

		// Reimportar C-08 no borra la imagen ya subida (el YAML no trae image.key).
		const reimport = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(reimport.updated).toBe(0);
		expect(await readImageRow(target.senseId)).toEqual(row);

		// 2.º pase: mismo archivo y misma ficha → no reescribe ni actualiza.
		const second = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(second.exitCode).toBe(0);
		expect(second.failed).toBe(0);
		expect(second.uploaded).toBe(0);
		expect(second.unchanged).toBe(1);
		expect(await readImageRow(target.senseId)).toEqual(row);
	});

	it('no revive una ficha reportada y no modifica su image.key/estado', async () => {
		const { target } = await baseImport();
		await setImageAlt(target.senseId, 'Safe alt for the reported card');
		const imagesDir = tempDir('c1-img-files-');
		const storageDir = tempDir('c1-img-store-');
		fs.writeFileSync(path.join(imagesDir, `${target.cardId}.png`), await pngFixture());
		await contentService().encounters.report(target.senseId);
		const before = await readImageRow(target.senseId);
		expect(before.status).toBe('reported');
		expect(before.image_status).toBe('reported');

		const result = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(result.exitCode).toBe(0);
		expect(result.filesFound).toBe(1);
		expect(result.ready).toBe(0);
		expect(result.skippedReported).toBe(1);
		expect(result.uploaded).toBe(0);
		const after = await readImageRow(target.senseId);
		expect(after.status).toBe('reported');
		expect(after.image_status).toBe('reported');
		expect(after.image_key).toBe(before.image_key);
		expect(fs.existsSync(path.join(storageDir, 'phave', `${target.cardId}.webp`))).toBe(false);
	});

	it('sin alt: no sube ni llena image.key; no alt no se muestra (§5.4)', async () => {
		const { target } = await baseImport();
		await setImageAlt(target.senseId, null);
		const before = await readImageRow(target.senseId);
		const imagesDir = tempDir('c1-img-files-');
		const storageDir = tempDir('c1-img-store-');
		fs.writeFileSync(path.join(imagesDir, `${target.cardId}.png`), await pngFixture());

		const result = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(result.exitCode).toBe(0);
		expect(result.ready).toBe(0);
		expect(result.skippedNoAlt).toBe(1);
		expect(result.uploaded).toBe(0);
		expect(await readImageRow(target.senseId)).toEqual(before);
		expect(fs.existsSync(path.join(storageDir, 'phave', `${target.cardId}.webp`))).toBe(false);
	});

	it('archivo sin ficha: se salta y no falla', async () => {
		await baseImport();
		const imagesDir = tempDir('c1-img-files-');
		const storageDir = tempDir('c1-img-store-');
		fs.writeFileSync(path.join(imagesDir, 'PHV-999-9.png'), await pngFixture());
		const result = await runContentImages({
			content: contentService(),
			imagesDir,
			storageDir
		});
		expect(result.exitCode).toBe(0);
		expect(result.filesFound).toBe(1);
		expect(result.ready).toBe(0);
		expect(result.skippedNoCard).toBe(1);
		expect(result.uploaded).toBe(0);
	});
});
