/**
 * H-210 · `content:audio` con TTS falso + adaptador local (BD de tests).
 *
 * No usa Azure real ni claves: inyecta un sintetizador fake (`ContentAudioSynthesizer`)
 * y un almacenamiento local temporal; las fichas se importan de C-08 en la BD de
 * tests. No copia ítems/claves ni textos de fichas a este archivo: los textos
 * esperados se calculan en runtime con `encounterAudioText`.
 *
 * Cubre: sin clave / `AI_MODE=fake` (mensaje, exit 0, sin tocar BD ni archivos);
 * generación de 1–2 fichas (MP3 no vacío, `audio_key`, `audioUrl`, manifest);
 * idempotencia (2.ª pasada no llama al TTS); cambio de texto → regenera;
 * `--force`; `reported` no revive (ni audio nuevo ni `audio_key`); error del
 * TTS sin efectos; `setAudio` (`invalid_key`/`not_found`/`reported`);
 * reimport preserva `audio_key`; API `audioKey`/`audioUrl`; lectura local para
 * `/media/...`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runContentAudio } from '../../../scripts/content-audio';
import { importPhaveFromFile } from '../../../src/lib/server/modules/content/infrastructure/phave';
import { importEncountersFromDir } from '../../../src/lib/server/modules/content/infrastructure/encounters';
import { createLocalAudioStorage } from '../../../src/lib/server/modules/content/infrastructure/audio-storage';
import { readContentAudio } from '../../../src/lib/server/content-audio';
import { encounterAudioKey, encounterAudioText } from '../../../src/lib/server/modules/content/domain/encounter-audio';
import type { ContentAudioSynthesizer } from '../../../src/lib/server/ports/content';
import type { ContentService } from '../../../src/lib/server/modules/content/application/content-service';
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

interface FakeTts {
	tts: ContentAudioSynthesizer;
	calls: Array<{ text: string; voice: string; locale: string }>;
}

function fakeTts(options: { failOn?: (text: string) => boolean } = {}): FakeTts {
	const calls: Array<{ text: string; voice: string; locale: string }> = [];
	const tts: ContentAudioSynthesizer = {
		async synthesize(input) {
			calls.push({ text: input.text, voice: input.voice, locale: input.locale });
			if (options.failOn?.(input.text)) {
				throw new Error('Azure TTS respondió 500 Internal Server Error');
			}
			const audio = new TextEncoder().encode(`ID3-fake-mp3:${input.text}`);
			return {
				audio,
				contentType: 'audio/mpeg',
				provider: 'fake',
				voice: input.voice,
				chars: input.text.length
			};
		}
	};
	return { tts, calls };
}

async function baseImport() {
	await importPhaveFromFile({ db, filePath: PHAVE_JSON });
	await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
	const cards = await contentService().encounters.list();
	if (cards.length < 2) throw new Error('expected at least two encounter cards');
	return { cards, target: cards[0]!, other: cards[1]! };
}

async function readAudioRow(senseId: string): Promise<{ audio_key: string | null; status: string }> {
	const { rows } = await pool.query<{ audio_key: string | null; status: string }>(
		'select audio_key, status from content.encounter_cards where sense_id = $1',
		[senseId]
	);
	const row = rows[0];
	if (!row) throw new Error('expected encounter card row');
	return row;
}

function storedBytes(storageDir: string, key: string): Buffer | null {
	const file = path.join(storageDir, ...key.split('/'));
	return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

function readManifest(storageDir: string): { version: number; entries: Record<string, { textHash: string; key: string }> } | null {
	const file = path.join(storageDir, 'manifest.json');
	if (!fs.existsSync(file)) return null;
	return JSON.parse(fs.readFileSync(file, 'utf8')) as {
		version: number;
		entries: Record<string, { textHash: string; key: string }>;
	};
}

beforeAll(async () => {
	await acquireContentTestLock();
});

beforeEach(async () => {
	await resetContentTables();
});

afterAll(async () => {
	try {
		// Baseline para archivos posteriores: PHaVE + release; C-08 se trunca.
		await resetContentTables();
		await importPhaveFromFile({ db, filePath: PHAVE_JSON });
		await contentService().releases.ensure();
	} finally {
		await closeContentTest();
		for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('H-210 · content:audio', () => {
	it('sin clave / AI_MODE=fake: mensaje, exit 0 y no toca BD ni almacenamiento', async () => {
		const storageDir = tempDir('c1-audio-nokey-');
		const contentProxy = {
			encounters: {
				get list() {
					throw new Error('content:audio no debe tocar content sin clave');
				}
			}
		} as unknown as Pick<ContentService, 'encounters'>;

		const fake = await runContentAudio({
			content: contentProxy,
			env: { AI_MODE: 'fake', AZURE_SPEECH_KEY: 'fake-key', AZURE_SPEECH_REGION: 'eastus' },
			storageDir
		});
		expect(fake.configured).toBe(false);
		expect(fake.exitCode).toBe(0);
		expect(fake.message).toContain('AI_MODE=fake');
		expect(fake.scanned).toBe(0);
		expect(fs.readdirSync(storageDir)).toEqual([]);

		const noKey = await runContentAudio({
			content: contentProxy,
			env: { AI_MODE: 'real', AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '' },
			storageDir
		});
		expect(noKey.configured).toBe(false);
		expect(noKey.exitCode).toBe(0);
		expect(noKey.message).toContain('AZURE_SPEECH_KEY');
		expect(fs.readdirSync(storageDir)).toEqual([]);

		// CLI real sin clave y con DATABASE_URL inválida: sale 0 sin conectar a la BD.
		const tsxCli = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
		const cli = spawnSync(process.execPath, [tsxCli, 'scripts/content-audio.ts'], {
			cwd: REPO_ROOT,
			encoding: 'utf8',
			env: {
				...process.env,
				AI_MODE: 'fake',
				AZURE_SPEECH_KEY: '',
				AZURE_SPEECH_REGION: '',
				DATABASE_URL: 'postgres://invalid:invalid@127.0.0.1:1/none',
				CONTENT_AUDIO_STORAGE_DIR: storageDir
			}
		});
		expect(cli.status, `${cli.stdout}\n${cli.stderr}`).toBe(0);
		expect(cli.stdout).toContain('AI_MODE=fake');
		expect(fs.readdirSync(storageDir)).toEqual([]);
	});

	it('genera 1–2 fichas: MP3 no vacío, audio_key, manifest, audioUrl y lectura local', async () => {
		const { target, other } = await baseImport();
		const storageDir = tempDir('c1-audio-gen-');
		const fake = fakeTts();
		const result = await runContentAudio({
			content: contentService(),
			tts: fake.tts,
			storageDir,
			only: [target.cardId, other.cardId]
		});
		expect(result.configured).toBe(true);
		expect(result.exitCode).toBe(0);
		expect(result).toMatchObject({
			scanned: 2,
			generated: 2,
			unchanged: 0,
			linked: 0,
			skippedReported: 0,
			failed: 0
		});
		expect(fake.calls).toHaveLength(2);

		const expectedText = encounterAudioText(target.form, target.exampleOtherRegister);
		const call = fake.calls.find((entry) => entry.text === expectedText);
		expect(call).toBeDefined();
		expect(call!.voice).toBe('en-GB-SoniaNeural');
		expect(call!.locale).toBe('en-GB');
		// El texto leído incluye la forma y el ejemplo en otro registro.
		expect(expectedText).toContain(target.form);
		expect(expectedText).toContain(target.exampleOtherRegister ?? '');

		const key = encounterAudioKey(target.cardId);
		expect(key).toBe(`phave/${target.cardId}.mp3`);
		const bytes = storedBytes(storageDir, key);
		expect(bytes).not.toBeNull();
		expect(bytes!.length).toBeGreaterThan(0);
		expect(bytes!.toString('utf8')).toContain(expectedText);

		const manifest = readManifest(storageDir);
		expect(manifest?.version).toBe(1);
		expect(manifest?.entries[target.cardId]?.key).toBe(key);
		expect(manifest?.entries[target.cardId]?.textHash).toMatch(/^[0-9a-f]{64}$/);
		expect(manifest?.entries[other.cardId]?.key).toBe(encounterAudioKey(other.cardId));

		const api = contentService().encounters;
		const after = await api.getBySenseId(target.senseId);
		expect(after?.audioKey).toBe(key);
		expect(after?.audioUrl).toBe(`/media/${key}`);
		expect(after?.status).toBe('unreviewed');
		expect(await readAudioRow(target.senseId)).toMatchObject({ audio_key: key, status: 'unreviewed' });

		// La app lee el MP3 local para `/media/[...key]`.
		const previousRoot = process.env.CONTENT_AUDIO_STORAGE_DIR;
		process.env.CONTENT_AUDIO_STORAGE_DIR = storageDir;
		try {
			const read = await readContentAudio(key);
			expect(read).not.toBeNull();
			expect(read!.contentType).toBe('audio/mpeg');
			expect(Buffer.from(read!.body).equals(bytes!)).toBe(true);
			expect(await readContentAudio('phave/PHV-999-9.mp3')).toBeNull();
			expect(await readContentAudio('../outside.mp3')).toBeNull();
			expect(await readContentAudio('phave/../outside.mp3')).toBeNull();
			expect(await readContentAudio('other/file.mp3')).toBeNull();
		} finally {
			if (previousRoot === undefined) delete process.env.CONTENT_AUDIO_STORAGE_DIR;
			else process.env.CONTENT_AUDIO_STORAGE_DIR = previousRoot;
		}
	});

	it('idempotente: 2.ª pasada no llama al TTS; cambio de texto regenera; --force regenera', async () => {
		const { target } = await baseImport();
		const storageDir = tempDir('c1-audio-idem-');
		const only = [target.cardId];
		const first = fakeTts();
		expect(
			(await runContentAudio({ content: contentService(), tts: first.tts, storageDir, only })).generated
		).toBe(1);
		expect(first.calls).toHaveLength(1);
		const bytesBefore = storedBytes(storageDir, encounterAudioKey(target.cardId));

		const second = fakeTts();
		const again = await runContentAudio({ content: contentService(), tts: second.tts, storageDir, only });
		expect(again).toMatchObject({ generated: 0, unchanged: 1, linked: 0, failed: 0 });
		expect(second.calls).toHaveLength(0);
		expect(storedBytes(storageDir, encounterAudioKey(target.cardId))!.equals(bytesBefore!)).toBe(true);

		// Cambia el texto en BD (p. ej. se corrige el ejemplo en otro registro): regenera.
		const edited = `${target.exampleOtherRegister} Again.`;
		await pool.query(
			'update content.encounter_cards set example_other_register = $1 where sense_id = $2',
			[edited, target.senseId]
		);
		const third = fakeTts();
		const regenerated = await runContentAudio({ content: contentService(), tts: third.tts, storageDir, only });
		expect(regenerated).toMatchObject({ generated: 1, unchanged: 0, failed: 0 });
		expect(third.calls).toHaveLength(1);
		expect(third.calls[0]!.text).toBe(encounterAudioText(target.form, edited));
		expect(storedBytes(storageDir, encounterAudioKey(target.cardId))!.equals(bytesBefore!)).toBe(false);

		// --force regenera aunque el texto no haya cambiado.
		const fourth = fakeTts();
		const forced = await runContentAudio({
			content: contentService(),
			tts: fourth.tts,
			storageDir,
			only,
			force: true
		});
		expect(forced).toMatchObject({ generated: 1, unchanged: 0, failed: 0 });
		expect(fourth.calls).toHaveLength(1);
	});

	it('reported no revive: no genera ni fija audio; setAudio protegido; error de TTS sin efectos', async () => {
		const { cards, target, other } = await baseImport();
		const errorCard = cards[2]!;
		const storageDir = tempDir('c1-audio-report-');
		const api = contentService().encounters;
		expect(await api.report(target.senseId)).toEqual({ status: 'reported' });

		const fake = fakeTts();
		const result = await runContentAudio({
			content: { encounters: api },
			tts: fake.tts,
			storageDir,
			only: [target.cardId, other.cardId]
		});
		expect(result).toMatchObject({
			scanned: 2,
			generated: 1,
			skippedReported: 1,
			unchanged: 0,
			failed: 0
		});
		expect(fake.calls.map((entry) => entry.text)).not.toContain(
			encounterAudioText(target.form, target.exampleOtherRegister)
		);
		expect(fake.calls).toHaveLength(1);
		expect(storedBytes(storageDir, encounterAudioKey(target.cardId))).toBeNull();
		expect(storedBytes(storageDir, encounterAudioKey(other.cardId))).not.toBeNull();
		const reported = await api.getBySenseId(target.senseId);
		expect(reported?.status).toBe('reported');
		expect(reported?.audioKey).toBeNull();
		expect(reported?.audioUrl).toBeNull();
		expect(await readAudioRow(target.senseId)).toMatchObject({ audio_key: null, status: 'reported' });

		// setAudio: nunca revive reportada; valida clave y existencia.
		expect(await api.setAudio(target.cardId, { key: encounterAudioKey(target.cardId) })).toBe('reported');
		expect(await api.setAudio(target.cardId, { key: 'phave/PHV-999-9.mp3' })).toBe('invalid_key');
		expect(await api.setAudio('PHV-999-9', { key: 'phave/PHV-999-9.mp3' })).toBe('not_found');
		expect(await readAudioRow(target.senseId)).toMatchObject({ audio_key: null, status: 'reported' });
		expect((await api.getBySenseId(target.senseId))?.audioUrl).toBeNull();

		// Error del TTS (4xx/5xx): sin archivo, sin audio_key y sin manifest para esa ficha.
		const errorDir = tempDir('c1-audio-error-');
		const failingText = encounterAudioText(errorCard.form, errorCard.exampleOtherRegister);
		const failing = fakeTts({ failOn: (text) => text === failingText });
		const failedRun = await runContentAudio({
			content: { encounters: api },
			tts: failing.tts,
			storageDir: errorDir,
			only: [errorCard.cardId]
		});
		expect(failedRun.exitCode).toBe(1);
		expect(failedRun).toMatchObject({ generated: 0, failed: 1, skippedReported: 0 });
		expect(failedRun.errors.some((line) => line.includes(errorCard.cardId))).toBe(true);
		expect(storedBytes(errorDir, encounterAudioKey(errorCard.cardId))).toBeNull();
		expect(readManifest(errorDir)).toBeNull();
		expect((await api.getBySenseId(errorCard.senseId))?.audioKey).toBeNull();
		expect(await readAudioRow(errorCard.senseId)).toMatchObject({
			audio_key: null,
			status: 'unreviewed'
		});

		// Un pase sano posterior sí genera (el fallo no dejó estado sucio).
		const healthy = fakeTts();
		const okRun = await runContentAudio({
			content: { encounters: api },
			tts: healthy.tts,
			storageDir: errorDir,
			only: [errorCard.cardId]
		});
		expect(okRun).toMatchObject({ generated: 1, failed: 0 });
		expect(storedBytes(errorDir, encounterAudioKey(errorCard.cardId))).not.toBeNull();
	});

	it('reimport preserva audio_key y no toca fichas reportadas', async () => {
		const { target, other } = await baseImport();
		const storageDir = tempDir('c1-audio-reimport-');
		const only = [target.cardId, other.cardId];
		const fake = fakeTts();
		expect(
			(await runContentAudio({ content: contentService(), tts: fake.tts, storageDir, only })).generated
		).toBe(2);

		const api = contentService().encounters;
		const key = encounterAudioKey(target.cardId);
		expect((await api.getBySenseId(target.senseId))?.audioKey).toBe(key);
		// Reimportar C-08 (YAML sin audio_key) no borra el audio ya generado.
		const reimport = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(reimport).toMatchObject({ total: 288, inserted: 0, updated: 0, unchanged: 288, skippedReported: 0 });
		expect((await api.getBySenseId(target.senseId))?.audioKey).toBe(key);
		expect((await api.getBySenseId(target.senseId))?.audioUrl).toBe(`/media/${key}`);

		// Reportar la otra ficha y reimportar: no se revive ni se le quita el audio.
		expect(await api.report(other.senseId)).toEqual({ status: 'reported' });
		const afterReport = await importEncountersFromDir({ db, dir: ENCOUNTERS_DIR });
		expect(afterReport.skippedReported).toBe(1);
		const reported = await api.getBySenseId(other.senseId);
		expect(reported?.status).toBe('reported');
		expect(reported?.audioKey).toBe(encounterAudioKey(other.cardId));
		expect(reported?.audioUrl).toBeNull();
	});

	it('la local storage es idempotente en bytes (no reescribe si no cambia)', async () => {
		const dir = tempDir('c1-audio-store-');
		const storage = createLocalAudioStorage({ rootDir: dir });
		const key = 'phave/PHV-001-1.mp3';
		const body = new TextEncoder().encode('mp3-bytes');
		const first = await storage.put({ key, body, contentType: 'audio/mpeg' });
		expect(first).toMatchObject({ key, url: null, skipped: false });
		expect(await storage.has?.(key)).toBe(true);
		const second = await storage.put({ key, body, contentType: 'audio/mpeg' });
		expect(second.skipped).toBe(true);
		const other = await storage.put({
			key,
			body: new TextEncoder().encode('other-mp3-bytes'),
			contentType: 'audio/mpeg'
		});
		expect(other.skipped).toBe(false);
	});
});
