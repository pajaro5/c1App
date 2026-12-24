/**
 * `pnpm content:audio [--only <cardId,...>] [--force] [--storage-dir <dir>] [--voice <name>]`
 * · H-210 (C-08; primer-encuentro.md §5.1/§5.2/§7; voz.md §4/§8).
 *
 * Genera **un MP3 por ficha** C-08 con la forma + el ejemplo en otro registro
 * (`encounterAudioText`) mediante Azure Speech TTS REST (voz por defecto
 * `en-GB-SoniaNeural`, MP3 24 kHz/48 kbps mono):
 * - **Sin clave o `AI_MODE=fake`**: imprime el motivo y sale 0 **sin tocar la
 *   BD ni los archivos**; la ficha sigue sin botón de audio. No hay clave real
 *   en el repo; la generación real con Azure queda pendiente de la clave de
 *   Pablo (`AI_MODE=real` + `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`).
 * - `AZURE_SPEECH_ENDPOINT` permite apuntar a un servidor HTTP falso (tests/QA)
 *   sin clave real; la ruta REST es la misma.
 * - Guarda el MP3 en el almacenamiento local (`.data/content-audio/phave/
 *   {cardId}.mp3`; ignorada por git) por el puerto `AudioStorage` y fija
 *   `audio_key = phave/{cardId}.mp3` en `content.encounter_cards` con
 *   `encounters.setAudio`.
 * - **Idempotente**: un manifest local (`.data/content-audio/manifest.json`)
 *   guarda el hash de texto+voz+formato; si no cambia y el archivo existe, no
 *   se vuelve a llamar a Azure (`unchanged`). Si cambia el texto (p. ej.
 *   `example_other_register`) se regenera. `--force` regenera siempre.
 * - **No revive `reported`**: las fichas reportadas se saltan (ni TTS, ni
 *   archivo, ni `audio_key`); un error 4xx/5xx o de red no deja archivo,
 *   `audio_key` ni manifest para esa ficha (exit 1).
 * - Sin Spaces hasta H-003: el almacenamiento local devuelve `url: null`; la
 *   app sirve el MP3 en `GET /media/phave/{cardId}.mp3` (API: `audioUrl`).
 *
 * Uso con BD: `DATABASE_URL` debe apuntar a la base con C-08 importada.
 * `--only`/`--force` también sirven para pruebas y para regenerar fichas
 * concretas. Nunca se imprime la clave de Azure.
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../src/lib/server/modules/content/infrastructure/schema';
import { createContentFor } from '../src/lib/server/modules/content/infrastructure/composition';
import type { ContentService } from '../src/lib/server/modules/content/application/content-service';
import type { AudioStorage, ContentAudioSynthesizer } from '../src/lib/server/ports/content';
import {
	createLocalAudioStorage,
	contentAudioStorageRoot
} from '../src/lib/server/modules/content/infrastructure/audio-storage';
import {
	createAzureContentAudioSynthesizer,
	resolveContentAudioConfig
} from '../src/lib/server/modules/content/infrastructure/azure-tts';
import {
	ENCOUNTER_AUDIO_CONTENT_TYPE,
	ENCOUNTER_AUDIO_FORMAT,
	ENCOUNTER_AUDIO_VOICE,
	encounterAudioKey,
	encounterAudioLocale,
	encounterAudioText
} from '../src/lib/server/modules/content/domain/encounter-audio';

export interface ContentAudioOptions {
	/** Gateway de content (con BD real o doble en tests). Obligatorio para generar. */
	content?: Pick<ContentService, 'encounters'>;
	/** Sintetizador inyectable (tests con fake/HTTP falso). Si falta, resuelve Azure por entorno. */
	tts?: ContentAudioSynthesizer;
	/** Entorno a usar si no se inyecta `tts` (por defecto `process.env`). */
	env?: Record<string, string | undefined>;
	storage?: AudioStorage;
	storageDir?: string;
	manifestPath?: string;
	/** CardIds a procesar (`--only`); vacío/undefined = todas las fichas. */
	only?: string[];
	/** Regenera aunque el hash no haya cambiado (`--force`); nunca revive `reported`. */
	force?: boolean;
	voice?: string;
	format?: string;
	now?: () => Date;
}

export interface ContentAudioResult {
	exitCode: number;
	/** false si no se generó nada por falta de clave o `AI_MODE=fake`. */
	configured: boolean;
	message: string | null;
	scanned: number;
	generated: number;
	unchanged: number;
	/** Fichas con MP3 ya existente pero sin `audio_key` en BD: se enlazó sin regenerar. */
	linked: number;
	skippedReported: number;
	failed: number;
	errors: string[];
}

interface ManifestEntry {
	key: string;
	textHash: string;
	voice: string;
	format: string;
	updatedAt: string;
}

interface Manifest {
	version: 1;
	entries: Record<string, ManifestEntry>;
}

function audioTextHash(text: string, voice: string, format: string): string {
	return createHash('sha256').update(`${voice}\n${format}\n${text}`).digest('hex');
}

async function readManifest(manifestPath: string): Promise<Manifest | null> {
	try {
		const raw = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as unknown;
		if (
			typeof raw === 'object' &&
			raw !== null &&
			(raw as { version?: unknown }).version === 1 &&
			typeof (raw as { entries?: unknown }).entries === 'object' &&
			(raw as { entries?: unknown }).entries !== null
		) {
			return raw as Manifest;
		}
	} catch {
		// Sin manifest (o corrupto) → se regenera y se reescribe.
	}
	return null;
}

async function writeManifest(manifestPath: string, entries: Record<string, ManifestEntry>): Promise<void> {
	const sorted: Record<string, ManifestEntry> = {};
	for (const cardId of Object.keys(entries).sort()) sorted[cardId] = entries[cardId]!;
	const content = `${JSON.stringify({ version: 1, entries: sorted }, null, 2)}\n`;
	await fs.mkdir(path.dirname(manifestPath), { recursive: true });
	const temp = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
	try {
		await fs.writeFile(temp, content, 'utf8');
		await fs.rename(temp, manifestPath);
	} catch (error) {
		await fs.rm(temp, { force: true }).catch(() => {});
		throw error;
	}
}

/**
 * Genera/enlaza los MP3 de C-08. Sin `tts` inyectado y sin configuración de
 * Azure (`AI_MODE=fake` o claves ausentes) devuelve `configured:false`,
 * `exitCode:0` y el mensaje, sin tocar content/storage/BD.
 */
export async function runContentAudio(options: ContentAudioOptions = {}): Promise<ContentAudioResult> {
	const env = options.env ?? process.env;
	const result: ContentAudioResult = {
		exitCode: 0,
		configured: true,
		message: null,
		scanned: 0,
		generated: 0,
		unchanged: 0,
		linked: 0,
		skippedReported: 0,
		failed: 0,
		errors: []
	};

	let tts = options.tts;
	let voice = options.voice?.trim() || ENCOUNTER_AUDIO_VOICE;
	const format = options.format?.trim() || ENCOUNTER_AUDIO_FORMAT;
	if (!tts) {
		const config = resolveContentAudioConfig(env);
		if (!config.ok) {
			return { ...result, configured: false, exitCode: 0, message: config.message };
		}
		tts = createAzureContentAudioSynthesizer({
			key: config.config.key,
			region: config.config.region,
			endpoint: config.config.endpoint,
			voice,
			format
		});
		if (!options.voice) voice = config.config.voice;
	} else if (options.voice) {
		voice = options.voice.trim();
	}

	const content = options.content;
	if (!content) throw new Error('content:audio · falta el gateway de content');

	const storageDir = path.resolve(
		options.storageDir ?? contentAudioStorageRoot(env)
	);
	const manifestPath = options.manifestPath
		? path.resolve(options.manifestPath)
		: path.join(storageDir, 'manifest.json');
	const storage = options.storage ?? createLocalAudioStorage({ rootDir: storageDir });

	const manifest = await readManifest(manifestPath);
	const entries: Record<string, ManifestEntry> = { ...(manifest?.entries ?? {}) };
	let manifestDirty = false;

	const allCards = await content.encounters.list();
	const onlySet =
		options.only && options.only.length > 0
			? new Set(options.only.map((id) => id.trim()).filter(Boolean))
			: null;
	let selected = allCards;
	if (onlySet) {
		const known = new Set(allCards.map((card) => card.cardId));
		for (const id of onlySet) {
			if (!known.has(id)) {
				result.failed += 1;
				result.errors.push(`--only: no existe la ficha ${id}`);
			}
		}
		selected = allCards.filter((card) => onlySet.has(card.cardId));
	}

	// Poda de entradas de fichas que ya no existen (mantiene el manifest al día).
	const knownIds = new Set(allCards.map((card) => card.cardId));
	for (const cardId of Object.keys(entries)) {
		if (!knownIds.has(cardId)) {
			delete entries[cardId];
			manifestDirty = true;
		}
	}

	for (const card of selected) {
		result.scanned += 1;
		if (card.status === 'reported') {
			result.skippedReported += 1;
			continue;
		}
		const key = encounterAudioKey(card.cardId);
		const text = encounterAudioText(card.form, card.exampleOtherRegister);
		if (!text) {
			result.failed += 1;
			result.errors.push(`${card.cardId}: sin texto para sintetizar`);
			continue;
		}
		const hash = audioTextHash(text, voice, format);
		const entry = entries[card.cardId];
		const hasFile = storage.has ? await storage.has(key) : Boolean(entry);
		const reusable =
			!options.force &&
			entry !== undefined &&
			entry.key === key &&
			entry.textHash === hash &&
			entry.voice === voice &&
			entry.format === format &&
			hasFile;

		if (reusable) {
			if (card.audioKey === key) {
				result.unchanged += 1;
				continue;
			}
			// Archivo y manifest válidos pero la ficha aún no apunta a la clave.
			const set = await content.encounters.setAudio(card.cardId, { key });
			if (set === 'updated' || set === 'unchanged') {
				result.linked += 1;
			} else if (set === 'reported') {
				result.skippedReported += 1;
			} else {
				result.failed += 1;
				result.errors.push(`${card.cardId}: no se pudo fijar el audio (${set})`);
			}
			continue;
		}

		let audio: Uint8Array;
		let contentType: string;
		try {
			const synthesized = await tts.synthesize({
				text,
				voice,
				locale: encounterAudioLocale(voice)
			});
			audio = synthesized.audio;
			contentType = synthesized.contentType || ENCOUNTER_AUDIO_CONTENT_TYPE;
		} catch (error) {
			result.failed += 1;
			result.errors.push(
				`${card.cardId}: ${error instanceof Error ? error.message : 'error de síntesis'}`
			);
			continue;
		}
		if (audio.length === 0) {
			result.failed += 1;
			result.errors.push(`${card.cardId}: el TTS devolvió audio vacío`);
			continue;
		}
		try {
			await storage.put({ key, body: audio, contentType });
		} catch (error) {
			result.failed += 1;
			result.errors.push(
				`${card.cardId}: no se pudo guardar el MP3 (${
					error instanceof Error ? error.message : 'error de almacenamiento'
				})`
			);
			continue;
		}
		const set = await content.encounters.setAudio(card.cardId, { key });
		if (set === 'reported') {
			// Carrera con un reporte: no se revive la ficha ni se apunta en manifest.
			result.skippedReported += 1;
			continue;
		}
		if (set !== 'updated' && set !== 'unchanged') {
			result.failed += 1;
			result.errors.push(`${card.cardId}: no se pudo fijar el audio (${set})`);
			continue;
		}
		entries[card.cardId] = {
			key,
			textHash: hash,
			voice,
			format,
			updatedAt: (options.now?.() ?? new Date()).toISOString()
		};
		manifestDirty = true;
		result.generated += 1;
	}

	if (manifestDirty) {
		try {
			await writeManifest(manifestPath, entries);
		} catch (error) {
			result.failed += 1;
			result.errors.push(
				`no se pudo escribir el manifest (${error instanceof Error ? error.message : 'error'})`
			);
		}
	}

	result.exitCode = result.failed > 0 ? 1 : 0;
	return result;
}

interface CliArgs {
	only: string[];
	force: boolean;
	storageDir: string | null;
	voice: string | null;
	help: boolean;
	error: string | null;
}

function parseArgs(argv: string[]): CliArgs {
	const args: CliArgs = {
		only: [],
		force: false,
		storageDir: null,
		voice: null,
		help: false,
		error: null
	};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index] ?? '';
		if (arg === '--help' || arg === '-h') {
			args.help = true;
			continue;
		}
		if (arg === '--force') {
			args.force = true;
			continue;
		}
		if (arg === '--only' || arg === '--storage-dir' || arg === '--voice') {
			const value = argv[index + 1];
			if (!value || value.startsWith('--')) {
				args.error = `${arg} necesita un valor`;
				return args;
			}
			if (arg === '--only') {
				args.only = value
					.split(',')
					.map((id) => id.trim())
					.filter(Boolean);
			} else if (arg === '--storage-dir') {
				args.storageDir = value;
			} else {
				args.voice = value;
			}
			index += 1;
			continue;
		}
		args.error = `opción desconocida: ${arg}`;
		return args;
	}
	return args;
}

function printUsage(): void {
	console.error(
		'Uso: pnpm content:audio [--only <cardId,...>] [--force] [--storage-dir <dir>] [--voice <name>]'
	);
}

async function main(argv: string[]): Promise<number> {
	const args = parseArgs(argv);
	if (args.help) {
		printUsage();
		return 0;
	}
	if (args.error) {
		console.error(`content:audio · ${args.error}`);
		printUsage();
		return 2;
	}

	// Sin clave / AI_MODE=fake: mensaje y exit 0, SIN abrir la BD ni tocar archivos.
	const config = resolveContentAudioConfig(process.env);
	if (!config.ok) {
		console.log(config.message);
		return 0;
	}

	const databaseUrl = process.env.DATABASE_URL?.trim();
	if (!databaseUrl) {
		console.error('content:audio · DATABASE_URL no está definido. Copia .env.example a .env.');
		return 2;
	}
	const storageDir = path.resolve(
		process.cwd(),
		args.storageDir ?? process.env.CONTENT_AUDIO_STORAGE_DIR?.trim() ?? '.data/content-audio'
	);
	const pool = new pg.Pool({ connectionString: databaseUrl });
	try {
		const db = drizzle(pool, { schema });
		const content = createContentFor(db);
		const tts = createAzureContentAudioSynthesizer({
			key: config.config.key,
			region: config.config.region,
			endpoint: config.config.endpoint,
			voice: args.voice ?? config.config.voice,
			format: config.config.format
		});
		const storage = createLocalAudioStorage({ rootDir: storageDir });
		const result = await runContentAudio({
			content,
			tts,
			storage,
			storageDir,
			only: args.only,
			force: args.force,
			voice: args.voice ?? config.config.voice,
			format: config.config.format
		});
		console.log(
			`content:audio · ${result.scanned} ficha(s): ${result.generated} generada(s), ` +
				`${result.unchanged} sin cambios, ${result.linked} enlazada(s), ` +
				`${result.skippedReported} reportada(s) saltada(s), ${result.failed} fallida(s) ` +
				`(voz ${args.voice ?? config.config.voice}, ${config.config.format}).`
		);
		for (const error of result.errors) console.error(`  ${error}`);
		if (result.generated > 0 || result.linked > 0) {
			console.log(
				`content:audio · MP3 en ${storageDir}; la app los sirve en /media/phave/{cardId}.mp3 ` +
					'(sin Spaces hasta H-003).'
			);
		}
		return result.exitCode;
	} finally {
		await pool.end();
	}
}

main(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error: unknown) => {
		console.error(
			`content:audio · error inesperado: ${error instanceof Error ? error.message : String(error)}`
		);
		process.exitCode = 1;
	});
