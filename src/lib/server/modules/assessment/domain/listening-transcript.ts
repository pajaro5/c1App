/**
 * H-313 · dominio puro de la transcripción de Listening review (CU-02e).
 *
 * El contenido `content/placement/listening.yaml` declara `voices[].name`
 * (nombres inventados, #249). Cada turno de la revisión empieza por el nombre
 * completo del hablante; si el extracto no tiene voz/nombre, `name` queda null
 * y la UI conserva la etiqueta actual (`speaker`). Nunca se construyen turnos
 * durante la prueba: el app root solo los expone en `review`.
 */
export interface ListeningTranscriptTurn {
	speaker: string;
	/** Nombre completo del hablante (`voices[].name`) o null → etiqueta actual. */
	name: string | null;
	text: string;
}

export interface ListeningVoice {
	speaker: string;
	name?: string | null;
}

export interface ListeningScriptLine {
	speaker: string;
	text: string;
}

/** Construye los turnos de revisión (orden y texto intactos); no muta la entrada. */
export function transcriptTurnsOf(
	script: ListeningScriptLine[],
	voices: ListeningVoice[] | null | undefined
): ListeningTranscriptTurn[] {
	const names = new Map<string, string | null>();
	for (const voice of voices ?? []) {
		const name = typeof voice.name === 'string' ? voice.name.trim() : '';
		if (!names.has(voice.speaker) || (names.get(voice.speaker) === null && name.length > 0)) {
			names.set(voice.speaker, name.length > 0 ? name : null);
		}
	}
	return script.map((line) => ({
		speaker: line.speaker,
		name: names.get(line.speaker) ?? null,
		text: line.text
	}));
}
