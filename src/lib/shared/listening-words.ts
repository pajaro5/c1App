/**
 * H-314 · tokens de la transcripción de Listening review para tocar una
 * palabra/chunk. Compartido cliente/servidor: el cliente pinta botones por
 * palabra con offsets del turno; el servidor valida los offsets y deriva la
 * selección del texto del turno (nunca confía en una frase del cliente).
 */
export interface ListeningToken {
	text: string;
	start: number;
	end: number;
	/** true = palabra tocable; false = espacio/puntuación. */
	word: boolean;
}

const WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
const SELECTION_RE = /^[A-Za-z][A-Za-z'’]*(?:[\s-]+[A-Za-z][A-Za-z'’]*)*$/;

/** Parte un turno en palabras y separadores, conservando offsets exactos. */
export function listeningTokens(text: string): ListeningToken[] {
	const tokens: ListeningToken[] = [];
	let cursor = 0;
	for (const match of text.matchAll(WORD_RE)) {
		const start = match.index ?? 0;
		const end = start + match[0].length;
		if (start > cursor) {
			tokens.push({ text: text.slice(cursor, start), start: cursor, end: start, word: false });
		}
		tokens.push({ text: match[0], start, end, word: true });
		cursor = end;
	}
	if (cursor < text.length) {
		tokens.push({ text: text.slice(cursor), start: cursor, end: text.length, word: false });
	}
	return tokens;
}

/**
 * Selección literal de un turno a partir de offsets: palabra o chunk (hasta 40
 * palabras / 200 caracteres), sin espacios en los extremos. `null` si no es
 * válida (el llamador responde `invalid_selection`).
 */
export function listeningSelectionAt(text: string, start: unknown, end: unknown): string | null {
	if (
		typeof start !== 'number' ||
		typeof end !== 'number' ||
		!Number.isInteger(start) ||
		!Number.isInteger(end) ||
		start < 0 ||
		end <= start ||
		end > text.length
	) {
		return null;
	}
	const selection = text.slice(start, end);
	if (selection.length === 0 || selection.length > 200) return null;
	if (selection !== selection.trim()) return null;
	if (!SELECTION_RE.test(selection)) return null;
	if (selection.split(/\s+/).length > 40) return null;
	return selection;
}
