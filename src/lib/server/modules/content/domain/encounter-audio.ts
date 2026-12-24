/**
 * H-210 · Audio de las fichas C-08 (`docs/specs/primer-encuentro.md` §5.1/§5.2/§7;
 * `docs/specs/voz.md` §4/§8). Un MP3 por ficha: la forma + el ejemplo en otro
 * registro, con voz neural de Azure.
 *
 * - clave lógica: `phave/{cardId}.mp3` (cardId = `PHV-<rank3>-<sense>`);
 * - URL pública/local: `/media/{key}` (ruta `GET /media/[...key]`, solo claves
 *   `phave/*.mp3` locales; en producción será la URL de Spaces cuando exista);
 * - voz por defecto `en-GB-SoniaNeural` (C1 Advanced, inglés británico) y
 *   formato MP3 24 kHz / 48 kbps mono; ambos se pueden sobrescribir al generar.
 */
export const ENCOUNTER_AUDIO_VOICE = 'en-GB-SoniaNeural';
export const ENCOUNTER_AUDIO_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
export const ENCOUNTER_AUDIO_CONTENT_TYPE = 'audio/mpeg';
/** Patrón de las claves servibles por `/media/[...key]` (sin rutas arbitrarias). */
export const ENCOUNTER_AUDIO_KEY_RE = /^phave\/PHV-\d{3}-\d+\.mp3$/;

/** Clave lógica del MP3 de una ficha: `phave/{cardId}.mp3`. */
export function encounterAudioKey(cardId: string): string {
	return `phave/${cardId}.mp3`;
}

/**
 * URL local de una clave de audio (`/media/{key}`), o null si no hay clave.
 * La UI muestra el botón de audio solo si hay URL/clave reproducible.
 */
export function encounterAudioPublicUrl(key: string | null | undefined): string | null {
	const trimmed = (key ?? '').trim();
	return trimmed ? `/media/${trimmed}` : null;
}

/** Texto que se lee: forma + ejemplo en otro registro (p. ej. «go on. What…?»). */
export function encounterAudioText(
	form: string,
	exampleOtherRegister: string | null | undefined
): string {
	const base = form.trim();
	const example = (exampleOtherRegister ?? '').trim();
	return example ? `${base}. ${example}` : base;
}

/** Locale de la voz (`en-GB-SoniaNeural` → `en-GB`); fallback `en-GB`. */
export function encounterAudioLocale(voice: string): string {
	const parts = voice.split('-');
	return parts.length >= 2 && parts[0] && parts[1] ? `${parts[0]}-${parts[1]}` : 'en-GB';
}
