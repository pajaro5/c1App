/**
 * H-412 · `pnpm voice:smoke` — smoke REAL de Azure Speech (manual, nunca CI).
 * Requiere AI_MODE=real + AZURE_SPEECH_KEY/REGION; no imprime claves ni audio.
 * Salida: JSON con `{ok, provider, locale, chars, bytes, cached}` o error.
 */
import 'dotenv/config';
import { loadSpeechConfig, synthesizeTts } from '../src/lib/server/speech';

async function main(): Promise<number> {
	const config = loadSpeechConfig();
	if (config.mode !== 'real' || config.primary !== 'azure') {
		process.stdout.write(
			`${JSON.stringify({ ok: false, reason: 'smoke_requires_ai_mode_real_and_azure', mode: config.mode })}\n`
		);
		return 0;
	}
	if (!config.azureKey || !config.azureRegion) {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: 'missing_azure_speech_env' })}\n`);
		return 2;
	}
	const result = await synthesizeTts({
		learnerId: null,
		text: 'This is a short voice smoke test for the C1 Advanced practice app.'
	});
	if (!result.available) {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: result.reason ?? 'tts_unavailable' })}\n`);
		return 1;
	}
	const base64 = (result.audioUrl ?? '').split(',')[1] ?? '';
	process.stdout.write(
		`${JSON.stringify({
			ok: true,
			provider: result.provider,
			locale: result.locale,
			chars: result.chars,
			bytes: Math.floor((base64.length * 3) / 4),
			cached: result.cached,
			voice: result.voice
		})}\n`
	);
	return 0;
}

main()
	.then((code) => {
		process.exitCode = code;
	})
	.catch(() => {
		process.stdout.write(`${JSON.stringify({ ok: false, reason: 'smoke_failed' })}\n`);
		process.exitCode = 1;
	});
