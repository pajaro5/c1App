/**
 * H-210 · Azure Speech TTS (REST) para `pnpm content:audio`.
 *
 * - `resolveContentAudioConfig(env)`: exige `AI_MODE=real` y
 *   `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`. Sin clave o en modo fake
 *   devuelve `{ ok: false, message }` (el CLI lo imprime y sale 0, sin tocar la
 *   BD ni los archivos: la ficha sigue sin botón). `AZURE_SPEECH_ENDPOINT`
 *   permite apuntar a un servidor HTTP falso en tests/QA (nunca lleva clave
 *   real); `CONTENT_AUDIO_VOICE` sobrescribe la voz.
 * - `createAzureContentAudioSynthesizer(...)`: POST SSML a
 *   `https://{region}.tts.speech.microsoft.com/cognitiveservices/v1` con
 *   `X-Microsoft-OutputFormat` MP3 24 kHz / 48 kbps mono. `fetch` inyectable
 *   para tests; nunca registra la clave ni el texto en los errores.
 *
 * No es el `SpeechSynthesizer` de la app (voz dinámica, H-410): es el cliente
 * de generación de contenido. La clave real solo vive en `.env`/secrets.
 */
import type {
	ContentAudioSynthesisRequest,
	ContentAudioSynthesisResult,
	ContentAudioSynthesizer
} from '../../../ports/content';
import {
	ENCOUNTER_AUDIO_CONTENT_TYPE,
	ENCOUNTER_AUDIO_FORMAT,
	ENCOUNTER_AUDIO_VOICE,
	encounterAudioLocale
} from '../domain/encounter-audio';

export interface ContentAudioConfig {
	key: string;
	region: string;
	endpoint: string;
	voice: string;
	format: string;
}

export type ContentAudioConfigResult =
	| { ok: true; config: ContentAudioConfig }
	| { ok: false; reason: 'fake_mode' | 'missing_key' | 'missing_region'; message: string };

/** Mensaje común cuando no se genera audio (la ficha sigue sin botón). */
export const CONTENT_AUDIO_NO_KEY_MESSAGE =
	'content:audio · faltan AZURE_SPEECH_KEY y/o AZURE_SPEECH_REGION: no se genera audio; ' +
	'las fichas siguen sin botón.';

/**
 * Resuelve si se puede llamar a Azure. En `AI_MODE=fake` (o sin modo) **no** se
 * genera aunque haya claves: evita llamadas accidentales a Azure en local; para
 * generar hay que poner `AI_MODE=real` (y las claves). `AZURE_SPEECH_ENDPOINT`
 * solo se usa con `AI_MODE=real` (tests con HTTP falso).
 */
export function resolveContentAudioConfig(
	env: Record<string, string | undefined> = process.env
): ContentAudioConfigResult {
	const mode = (env.AI_MODE ?? 'fake').trim().toLowerCase();
	const key = env.AZURE_SPEECH_KEY?.trim() ?? '';
	const region = env.AZURE_SPEECH_REGION?.trim() ?? '';
	const voice = env.CONTENT_AUDIO_VOICE?.trim() || ENCOUNTER_AUDIO_VOICE;
	if (mode !== 'real') {
		return {
			ok: false,
			reason: 'fake_mode',
			message:
				'content:audio · AI_MODE=fake: no se genera audio (pon AI_MODE=real y ' +
				'AZURE_SPEECH_KEY/AZURE_SPEECH_REGION). Las fichas siguen sin botón.'
		};
	}
	if (!key && !region) return { ok: false, reason: 'missing_key', message: CONTENT_AUDIO_NO_KEY_MESSAGE };
	if (!key) return { ok: false, reason: 'missing_key', message: CONTENT_AUDIO_NO_KEY_MESSAGE };
	if (!region) return { ok: false, reason: 'missing_region', message: CONTENT_AUDIO_NO_KEY_MESSAGE };
	const endpoint =
		env.AZURE_SPEECH_ENDPOINT?.trim() ||
		`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;
	return { ok: true, config: { key, region, endpoint, voice, format: ENCOUNTER_AUDIO_FORMAT } };
}

export class ContentAudioTtsError extends Error {
	/** Código HTTP si Azure respondió con error; undefined en fallos de red. */
	readonly status: number | undefined;

	constructor(message: string, status?: number) {
		super(message);
		this.name = 'ContentAudioTtsError';
		this.status = status;
	}
}

function escapeSsml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

/** SSML de una locución (texto escapado, voz y locale). Exportado para tests. */
export function buildContentAudioSsml(text: string, voice: string, locale: string): string {
	return (
		'<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ' +
		`xml:lang="${escapeSsml(locale)}"><voice name="${escapeSsml(voice)}">` +
		`${escapeSsml(text)}</voice></speak>`
	);
}

export interface AzureContentAudioSynthesizerOptions {
	key: string;
	region: string;
	/** Override del endpoint (tests con HTTP falso); por defecto el de la región. */
	endpoint?: string;
	voice?: string;
	format?: string;
	/** Inyectable en tests; por defecto `fetch` global. */
	fetchImpl?: typeof fetch;
	/** Timeout por petición en ms (por defecto 30 000). */
	timeoutMs?: number;
}

export function createAzureContentAudioSynthesizer(
	options: AzureContentAudioSynthesizerOptions
): ContentAudioSynthesizer {
	const endpoint =
		options.endpoint?.trim() ||
		`https://${options.region}.tts.speech.microsoft.com/cognitiveservices/v1`;
	const defaultVoice = options.voice?.trim() || ENCOUNTER_AUDIO_VOICE;
	const format = options.format?.trim() || ENCOUNTER_AUDIO_FORMAT;
	const fetchImpl = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? 30_000;

	return {
		async synthesize(input: ContentAudioSynthesisRequest): Promise<ContentAudioSynthesisResult> {
			const voice = input.voice?.trim() || defaultVoice;
			const locale = input.locale?.trim() || encounterAudioLocale(voice);
			const ssml = buildContentAudioSsml(input.text, voice, locale);
			let response: Response;
			try {
				response = await fetchImpl(endpoint, {
					method: 'POST',
					headers: {
						'Ocp-Apim-Subscription-Key': options.key,
						'Content-Type': 'application/ssml+xml',
						'X-Microsoft-OutputFormat': format,
						'User-Agent': 'c1app-content-audio'
					},
					body: ssml,
					signal: AbortSignal.timeout(timeoutMs)
				});
			} catch {
				throw new ContentAudioTtsError('Azure TTS no respondió (red o timeout)');
			}
			if (!response.ok) {
				throw new ContentAudioTtsError(
					`Azure TTS respondió ${response.status} ${response.statusText}`.trim(),
					response.status
				);
			}
			let buffer: ArrayBuffer;
			try {
				buffer = await response.arrayBuffer();
			} catch {
				throw new ContentAudioTtsError('Azure TTS devolvió una respuesta ilegible', response.status);
			}
			const audio = new Uint8Array(buffer);
			if (audio.length === 0) {
				throw new ContentAudioTtsError('Azure TTS devolvió audio vacío', response.status);
			}
			return {
				audio,
				contentType: ENCOUNTER_AUDIO_CONTENT_TYPE,
				provider: 'azure',
				voice,
				chars: input.text.length
			};
		}
	};
}
