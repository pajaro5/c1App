/**
 * H-210 · Audio de fichas: configuración, SSML/Azure REST (HTTP falso),
 * almacenamiento local, URL/clave y validación de `audio_key` en C-08.
 *
 * Sin BD y sin Azure real: `fetch` inyectado; los fixtures de C-08 mutan una
 * copia temporal. No copia ítems/claves ni textos de fichas a este archivo.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import YAML from 'yaml';
import {
	buildContentAudioSsml,
	ContentAudioTtsError,
	createAzureContentAudioSynthesizer,
	resolveContentAudioConfig
} from '../../../src/lib/server/modules/content/infrastructure/azure-tts';
import {
	contentAudioStorageRoot,
	createLocalAudioStorage,
	resolveAudioStoragePath
} from '../../../src/lib/server/modules/content/infrastructure/audio-storage';
import {
	ENCOUNTER_AUDIO_KEY_RE,
	encounterAudioKey,
	encounterAudioLocale,
	encounterAudioPublicUrl,
	encounterAudioText
} from '../../../src/lib/server/modules/content/domain/encounter-audio';
import { readContentAudio } from '../../../src/lib/server/content-audio';
import { validateContentDir } from '../../../src/lib/server/modules/content/infrastructure/validate';

const CONTENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../content');
const ENCOUNTERS_DIR = path.join(CONTENT_DIR, 'phave', 'encounters');
const tempDirs: string[] = [];

afterAll(() => {
	for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

interface BandDoc {
	band: number;
	cards: Array<Record<string, unknown>>;
	[key: string]: unknown;
}

function readBand(dir: string, band: number): BandDoc {
	return YAML.parse(fs.readFileSync(path.join(dir, `band-${band}.yaml`), 'utf8')) as BandDoc;
}

function writeBand(dir: string, band: number, doc: BandDoc): void {
	fs.writeFileSync(path.join(dir, `band-${band}.yaml`), YAML.stringify(doc));
}

/** Copia a un temporal lo que valida content:validate (sin notifications; 18 archivos). */
function copyValidatedContent(): string {
	const dir = tempDir('c1-content-h210-');
	for (const sub of ['subskills', 'guided-tasks', 'practice', 'placement', 'phave/encounters']) {
		fs.mkdirSync(path.join(dir, sub), { recursive: true });
	}
	fs.copyFileSync(path.join(CONTENT_DIR, 'exam-parts.yaml'), path.join(dir, 'exam-parts.yaml'));
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'subskills', 'subskills.yaml'),
		path.join(dir, 'subskills', 'subskills.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'guided-tasks', 'guided-tasks.yaml'),
		path.join(dir, 'guided-tasks', 'guided-tasks.yaml')
	);
	fs.copyFileSync(
		path.join(CONTENT_DIR, 'practice', 'phave-practice.yaml'),
		path.join(dir, 'practice', 'phave-practice.yaml')
	);
	for (const entry of fs.readdirSync(path.join(CONTENT_DIR, 'placement'))) {
		if (!entry.endsWith('.yaml')) continue;
		fs.copyFileSync(
			path.join(CONTENT_DIR, 'placement', entry),
			path.join(dir, 'placement', entry)
		);
	}
	// H-401: el validador de listening comprueba que el audio C-02 existe.
	fs.cpSync(
		path.join(CONTENT_DIR, 'placement', 'audio'),
		path.join(dir, 'placement', 'audio'),
		{ recursive: true }
	);
	for (const entry of fs.readdirSync(ENCOUNTERS_DIR)) {
		if (!/^band-\d+\.yaml$/.test(entry)) continue;
		fs.copyFileSync(
			path.join(ENCOUNTERS_DIR, entry),
			path.join(dir, 'phave', 'encounters', entry)
		);
	}
	return dir;
}

function messagesFor(result: { errors: Array<{ file: string; message: string }> }, filePart: string): string[] {
	return result.errors
		.filter((error) => error.file.replace(/\\/g, '/').endsWith(filePart))
		.map((error) => error.message);
}

describe('H-210 · configuración de Azure (sin clave / fake)', () => {
	it('AI_MODE=fake o claves ausentes → no configurado con mensaje; real + claves → config', () => {
		const fake = resolveContentAudioConfig({ AI_MODE: 'fake' });
		expect(fake.ok).toBe(false);
		if (!fake.ok) expect(fake.message).toContain('AI_MODE=fake');

		// Con claves pero en modo fake: tampoco se llama a Azure.
		const fakeWithKeys = resolveContentAudioConfig({
			AI_MODE: 'fake',
			AZURE_SPEECH_KEY: 'k',
			AZURE_SPEECH_REGION: 'eastus'
		});
		expect(fakeWithKeys.ok).toBe(false);
		if (!fakeWithKeys.ok) expect(fakeWithKeys.reason).toBe('fake_mode');

		for (const env of [
			{ AI_MODE: 'real' },
			{ AI_MODE: 'real', AZURE_SPEECH_KEY: 'k' },
			{ AI_MODE: 'real', AZURE_SPEECH_REGION: 'eastus' }
		]) {
			const result = resolveContentAudioConfig(env);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.message).toContain('AZURE_SPEECH_KEY');
				expect(result.message).not.toContain('k');
			}
		}

		const ok = resolveContentAudioConfig({
			AI_MODE: 'real',
			AZURE_SPEECH_KEY: 'secret-key',
			AZURE_SPEECH_REGION: 'eastus'
		});
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.config).toMatchObject({
				region: 'eastus',
				endpoint: 'https://eastus.tts.speech.microsoft.com/cognitiveservices/v1',
				voice: 'en-GB-SoniaNeural',
				format: 'audio-24khz-48kbitrate-mono-mp3'
			});
		}

		const custom = resolveContentAudioConfig({
			AI_MODE: 'real',
			AZURE_SPEECH_KEY: 'secret-key',
			AZURE_SPEECH_REGION: 'eastus',
			AZURE_SPEECH_ENDPOINT: 'http://127.0.0.1:9999/tts',
			CONTENT_AUDIO_VOICE: 'en-US-EmmaNeural'
		});
		expect(custom.ok).toBe(true);
		if (custom.ok) {
			expect(custom.config.endpoint).toBe('http://127.0.0.1:9999/tts');
			expect(custom.config.voice).toBe('en-US-EmmaNeural');
		}
	});
});

describe('H-210 · Azure TTS REST con HTTP falso', () => {
	it('SSML escapa el texto y lleva voz/locale; la petición lleva la clave y el formato MP3', async () => {
		const ssml = buildContentAudioSsml('Go & <on> "now" \'x\'', 'en-GB-SoniaNeural', 'en-GB');
		expect(ssml).toContain('xml:lang="en-GB"');
		expect(ssml).toContain('name="en-GB-SoniaNeural"');
		expect(ssml).toContain('Go &amp; &lt;on&gt; &quot;now&quot; &apos;x&apos;');

		let captured: { url: string; init: RequestInit | undefined } | null = null;
		const audioBytes = new TextEncoder().encode('ID3-azure-mp3-bytes');
		const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url =
				typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			captured = { url, init };
			return new Response(audioBytes, { status: 200 });
		}) as typeof fetch;
		const tts = createAzureContentAudioSynthesizer({
			key: 'secret-key',
			region: 'eastus',
			endpoint: 'http://127.0.0.1:9999/tts',
			fetchImpl
		});
		const result = await tts.synthesize({
			text: 'go on. What on earth is going on in here?',
			voice: 'en-GB-SoniaNeural',
			locale: 'en-GB'
		});
		expect(result.provider).toBe('azure');
		expect(result.contentType).toBe('audio/mpeg');
		expect(result.voice).toBe('en-GB-SoniaNeural');
		expect(result.chars).toBe('go on. What on earth is going on in here?'.length);
		expect(Buffer.from(result.audio).equals(Buffer.from(audioBytes))).toBe(true);

		expect(captured).not.toBeNull();
		expect(captured!.url).toBe('http://127.0.0.1:9999/tts');
		expect(captured!.init?.method).toBe('POST');
		const headers = new Headers(captured!.init?.headers);
		expect(headers.get('ocp-apim-subscription-key')).toBe('secret-key');
		expect(headers.get('content-type')).toBe('application/ssml+xml');
		expect(headers.get('x-microsoft-outputformat')).toBe('audio-24khz-48kbitrate-mono-mp3');
		expect(captured!.init?.body).toBeTypeOf('string');
		expect(captured!.init?.body as string).toContain('go on. What on earth is going on in here?');
	});

	it('4xx/5xx, red caída o audio vacío lanzan error sin filtrar la clave', async () => {
		const make = (fetchImpl: typeof fetch) =>
			createAzureContentAudioSynthesizer({ key: 'secret-key', region: 'eastus', fetchImpl });
		const request = { text: 'form. example', voice: 'en-GB-SoniaNeural', locale: 'en-GB' };

		for (const status of [400, 500, 503]) {
			const fetchImpl = (async () =>
				new Response('error', { status, statusText: 'Error' })) as typeof fetch;
			let caught: unknown;
			try {
				await make(fetchImpl).synthesize(request);
			} catch (error) {
				caught = error;
			}
			expect(caught).toBeInstanceOf(ContentAudioTtsError);
			expect((caught as ContentAudioTtsError).status).toBe(status);
			expect((caught as Error).message).toContain(String(status));
			expect((caught as Error).message).not.toContain('secret-key');
		}

		const network = (async () => {
			throw new Error('ECONNREFUSED');
		}) as typeof fetch;
		await expect(make(network).synthesize(request)).rejects.toThrow(/no respondió/);

		const empty = (async () => new Response(new Uint8Array(), { status: 200 })) as typeof fetch;
		await expect(make(empty).synthesize(request)).rejects.toThrow(/vacío/);
	});
});

describe('H-210 · clave, URL y almacenamiento local', () => {
	it('helpers de dominio: clave phave/{id}.mp3, URL /media/…, texto forma + ejemplo, locale', () => {
		expect(encounterAudioKey('PHV-001-1')).toBe('phave/PHV-001-1.mp3');
		expect(encounterAudioPublicUrl('phave/PHV-001-1.mp3')).toBe('/media/phave/PHV-001-1.mp3');
		expect(encounterAudioPublicUrl(null)).toBeNull();
		expect(encounterAudioPublicUrl('')).toBeNull();
		expect(encounterAudioText('go on', 'What is going on?')).toBe('go on. What is going on?');
		expect(encounterAudioText('go on', null)).toBe('go on');
		expect(encounterAudioText('go on', '  ')).toBe('go on');
		expect(encounterAudioLocale('en-GB-SoniaNeural')).toBe('en-GB');
		expect(encounterAudioLocale('en-US-EmmaNeural')).toBe('en-US');
		expect(encounterAudioLocale('weird')).toBe('en-GB');
		expect(ENCOUNTER_AUDIO_KEY_RE.test('phave/PHV-001-1.mp3')).toBe(true);
		expect(ENCOUNTER_AUDIO_KEY_RE.test('phave/PHV-001-1.webp')).toBe(false);
		expect(ENCOUNTER_AUDIO_KEY_RE.test('phave/../x.mp3')).toBe(false);
		expect(ENCOUNTER_AUDIO_KEY_RE.test('https://x.test/a.mp3')).toBe(false);
	});

	it('almacenamiento local: idempotente en bytes, has() y rechazo de path traversal', async () => {
		const root = tempDir('c1-audio-store-');
		expect(resolveAudioStoragePath(root, 'phave/PHV-001-1.mp3')).toBe(
			path.join(root, 'phave', 'PHV-001-1.mp3')
		);
		expect(() => resolveAudioStoragePath(root, '../x.mp3')).toThrow(/fuera del almacenamiento/);
		expect(() => resolveAudioStoragePath(root, '/etc/passwd')).toThrow(/inválida/);
		expect(() => resolveAudioStoragePath(root, 'phave/../../x.mp3')).toThrow(/fuera del almacenamiento/);
		expect(() => resolveAudioStoragePath(root, '')).toThrow(/vacía/);

		const envBefore = process.env.CONTENT_AUDIO_STORAGE_DIR;
		process.env.CONTENT_AUDIO_STORAGE_DIR = root;
		try {
			expect(contentAudioStorageRoot()).toBe(path.resolve(root));
			const storage = createLocalAudioStorage({ rootDir: root });
			const key = 'phave/PHV-001-1.mp3';
			const body = new TextEncoder().encode('mp3-bytes');
			expect(await storage.put({ key, body, contentType: 'audio/mpeg' })).toMatchObject({
				key,
				url: null,
				skipped: false
			});
			expect(await storage.has?.(key)).toBe(true);
			expect((await storage.put({ key, body, contentType: 'audio/mpeg' })).skipped).toBe(true);
			expect(
				(await storage.put({ key, body: new TextEncoder().encode('other'), contentType: 'audio/mpeg' }))
					.skipped
			).toBe(false);

			const read = await readContentAudio(key);
			expect(read?.contentType).toBe('audio/mpeg');
			expect(Buffer.from(read!.body).toString('utf8')).toBe('other');
			expect(await readContentAudio('phave/PHV-002-1.mp3')).toBeNull();
			expect(await readContentAudio('phave/../PHV-001-1.mp3')).toBeNull();
			expect(await readContentAudio('other/PHV-001-1.mp3')).toBeNull();
		} finally {
			if (envBefore === undefined) delete process.env.CONTENT_AUDIO_STORAGE_DIR;
			else process.env.CONTENT_AUDIO_STORAGE_DIR = envBefore;
		}
	});
});

describe('H-210 · validación de audio_key en C-08', () => {
	it('el C-08 actual no trae audio_key; si viene, debe ser phave/{cardId}.mp3 (no URL ni ruta)', () => {
		const actual = validateContentDir(CONTENT_DIR, { displayRoot: path.dirname(CONTENT_DIR) });
		expect(actual.errors).toEqual([]);
		for (const band of [1, 2, 3, 4, 5, 6]) {
			for (const card of readBand(ENCOUNTERS_DIR, band).cards) {
				expect(card.audio_key ?? null).toBeNull();
			}
		}

		const dir = copyValidatedContent();
		const encounters = path.join(dir, 'phave', 'encounters');
		const band1 = readBand(encounters, 1);
		const card = band1.cards[0]!;
		const cardId = String(card.id);
		const expectedKey = `phave/${cardId}.mp3`;

		// URL absoluta: rechazada (la clave es lógica, no una URL).
		card.audio_key = `https://example.test/${cardId}.mp3`;
		writeBand(encounters, 1, band1);
		expect(messagesFor(validateContentDir(dir), 'phave/encounters/band-1.yaml')).toContain(
			`audio_key: must be "${expectedKey}" for this card (logical MP3 key, not a URL/path)`
		);

		// Clave de otra ficha: rechazada.
		card.audio_key = 'phave/PHV-999-9.mp3';
		writeBand(encounters, 1, band1);
		expect(messagesFor(validateContentDir(dir), 'phave/encounters/band-1.yaml')).toContain(
			`audio_key: must be "${expectedKey}" for this card (logical MP3 key, not a URL/path)`
		);

		// Clave lógica correcta: válida.
		card.audio_key = expectedKey;
		writeBand(encounters, 1, band1);
		expect(messagesFor(validateContentDir(dir), 'phave/encounters/band-1.yaml')).toEqual([]);
	});
});
