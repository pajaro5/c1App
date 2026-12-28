/**
 * H-302 · Capturas del lector: C-11 (lematización + glosa contextual),
 * límites de captura, chunks PHaVE/C-07 y LWW por campo (sync).
 *
 * `primer-encuentro.md` §3–4 (v0.8.44), C-11 (`content/reference/README.md`),
 * ADR-010 (texto privado), ADR-041/H-410 (sin tutor humano; sin LLM aquí).
 * Dominio puro: no importa nada externo (los datos C-11 y los marcos C-07 los
 * lee `infrastructure/reference-source.ts` y se pasan ya cargados).
 *
 * - **C-11**: primero se lematiza la forma y se consulta el **lema** en
 *   `zipf-en.json`/`glosses-en.json`; nunca se usa una flexión como atajo
 *   (p. ej. `children` → `child`, no `children: 5.47`; `hesitated` →
 *   `hesitate`, `glanced` → `glance`). Glosa = primera acepción WordNet por
 *   categoría, ≤15 palabras; si WordNet no la tiene y es una expresión PHaVE,
 *   se usa su definición (`source:'phave'`); si no hay nada, `gloss:null`
 *   (`source:'none'`). Sin LLM. La atribución (wordfreq/Open English WordNet)
 *   se pinta en la UI desde `content/reference/README.md`.
 * - **Límites** (`primer-encuentro.md` §3/§9): `selection` 1–200 chars
 *   (trim); `sentence` ≤40 palabras y ≤500 chars (null si vacía); `channel`
 *   manual|ocr|kindle; `proposed_chunk` ≤8 palabras/≤200 chars (H-303).
 * - **Chunks** (`CU-06`): expresiones PHaVE (con inflexiones comunes del
 *   verbo) y marcos C-07 (`detect`; los `detect_via` se resuelven a su
 *   patrón en infrastructure); rangos exactos, ordenados, sin solapar; si
 *   compiten, gana el más largo (empate: PHaVE); el texto no sale de la
 *   cuenta (se calcula en servidor; sin LLM).
 * - **LWW** (`capture.updated`): cada campo editable se aplica si
 *   `updatedAt` ≥ versión guardada; en empate gana el `deviceId` mayor
 *   (comparación lexicográfica; null = ''); el perdedor es no-op `accepted`.
 */
export const CAPTURE_LIMITS = {
	selectionMax: 200,
	sentenceMaxWords: 40,
	sentenceMaxChars: 500,
	glossMaxWords: 15,
	proposedChunkMaxChars: 200,
	proposedChunkMaxWords: 8
} as const;

export type CaptureChannel = 'manual' | 'ocr' | 'kindle';
/** H-314: lector (H-302) o transcripción de Listening review (H-314). */
export type CaptureOrigin = 'reading' | 'listening';
export type CaptureTriage = 'high_value' | 'low_frequency' | 'book_only';
export type CaptureStatus = 'new' | 'triaged' | 'resolved';

export const CAPTURE_CHANNELS: readonly CaptureChannel[] = ['manual', 'ocr', 'kindle'];
export const CAPTURE_ORIGINS: readonly CaptureOrigin[] = ['reading', 'listening'];
export const CAPTURE_TRIAGES: readonly CaptureTriage[] = ['high_value', 'low_frequency', 'book_only'];

export function isCaptureOrigin(value: unknown): value is CaptureOrigin {
	return typeof value === 'string' && (CAPTURE_ORIGINS as readonly string[]).includes(value);
}

export type GlossSource = 'wordnet' | 'phave' | 'none';

export interface GlossResult {
	lemma: string | null;
	zipf: number | null;
	gloss: string | null;
	source: GlossSource;
}

export interface ReferenceGlossEntry {
	n?: string;
	v?: string;
	a?: string;
	r?: string;
}

export interface ReferenceData {
	zipf: Record<string, number>;
	glosses: Record<string, ReferenceGlossEntry>;
}

export interface PhaveGlossEntry {
	/** Forma PHaVE (lema del verbo, p. ej. `go on`). */
	verb: string;
	definition: string;
}

export interface ReferenceFrameDetector {
	id: string;
	function: string;
	pattern: RegExp;
}

export interface ReaderChunk {
	start: number;
	end: number;
	text: string;
	kind: 'phave' | 'frame';
	label: string | null;
}

export interface CaptureEditableFields {
	selection?: string;
	sentence?: string | null;
	triageFinal?: CaptureTriage | null;
	chunkAccepted?: boolean | null;
	proposedChunk?: string | null;
	/** H-303: acepción elegida por el estudiante (PHaVE o runtime); null = quitar. */
	senseId?: string | null;
}

export interface FieldVersion {
	updatedAt: string;
	deviceId: string | null;
}

export type FieldVersions = Record<string, FieldVersion>;

export interface CaptureCreateValues {
	captureId: string;
	chapterId: string;
	selection: string;
	sentence: string | null;
	channel: CaptureChannel;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: 'invalid_payload' };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
	return typeof value === 'string' && UUID_RE.test(value);
}

export function wordCount(text: string): number {
	return text.trim().split(/\s+/).filter(Boolean).length;
}

export function normalizeSelection(raw: unknown): ValidationResult<string> {
	if (typeof raw !== 'string') return { ok: false, error: 'invalid_payload' };
	const value = raw.replace(/\s+/g, ' ').trim();
	if (!value || value.length > CAPTURE_LIMITS.selectionMax) {
		return { ok: false, error: 'invalid_payload' };
	}
	return { ok: true, value };
}

export function normalizeSentence(raw: unknown): ValidationResult<string | null> {
	if (raw === null || raw === undefined) return { ok: true, value: null };
	if (typeof raw !== 'string') return { ok: false, error: 'invalid_payload' };
	const value = raw.replace(/\s+/g, ' ').trim();
	if (!value) return { ok: true, value: null };
	if (value.length > CAPTURE_LIMITS.sentenceMaxChars) {
		return { ok: false, error: 'invalid_payload' };
	}
	if (wordCount(value) > CAPTURE_LIMITS.sentenceMaxWords) {
		return { ok: false, error: 'invalid_payload' };
	}
	return { ok: true, value };
}

export function isCaptureChannel(value: unknown): value is CaptureChannel {
	return typeof value === 'string' && (CAPTURE_CHANNELS as readonly string[]).includes(value);
}

export function isCaptureTriage(value: unknown): value is CaptureTriage {
	return typeof value === 'string' && (CAPTURE_TRIAGES as readonly string[]).includes(value);
}

/** Valida y normaliza un `capture.created` (id/chapter UUID, selection, sentence, canal). */
export function validateCaptureCreate(input: {
	captureId?: unknown;
	chapterId?: unknown;
	selection?: unknown;
	sentence?: unknown;
	channel?: unknown;
}): ValidationResult<CaptureCreateValues> {
	if (!isUuid(input.captureId) || !isUuid(input.chapterId)) {
		return { ok: false, error: 'invalid_payload' };
	}
	if (!isCaptureChannel(input.channel)) return { ok: false, error: 'invalid_payload' };
	const selection = normalizeSelection(input.selection);
	if (!selection.ok) return { ok: false, error: 'invalid_payload' };
	const sentence = normalizeSentence(input.sentence);
	if (!sentence.ok) return { ok: false, error: 'invalid_payload' };
	return {
		ok: true,
		value: {
			captureId: input.captureId,
			chapterId: input.chapterId,
			selection: selection.value,
			sentence: sentence.value,
			channel: input.channel
		}
	};
}

/** Valida/actualiza solo los campos presentes de `capture.updated`. */
export function validateCaptureFields(raw: unknown): ValidationResult<CaptureEditableFields> {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
		return { ok: false, error: 'invalid_payload' };
	}
	const input = raw as Record<string, unknown>;
	const out: CaptureEditableFields = {};
	if (Object.hasOwn(input, 'selection')) {
		const selection = normalizeSelection(input.selection);
		if (!selection.ok) return { ok: false, error: 'invalid_payload' };
		out.selection = selection.value;
	}
	if (Object.hasOwn(input, 'sentence')) {
		const sentence = normalizeSentence(input.sentence);
		if (!sentence.ok) return { ok: false, error: 'invalid_payload' };
		out.sentence = sentence.value;
	}
	if (Object.hasOwn(input, 'triageFinal')) {
		const value = input.triageFinal;
		if (value !== null && !isCaptureTriage(value)) return { ok: false, error: 'invalid_payload' };
		out.triageFinal = value;
	}
	if (Object.hasOwn(input, 'chunkAccepted')) {
		const value = input.chunkAccepted;
		if (value !== null && typeof value !== 'boolean') return { ok: false, error: 'invalid_payload' };
		out.chunkAccepted = value;
	}
	if (Object.hasOwn(input, 'proposedChunk')) {
		const value = input.proposedChunk;
		if (value === null || value === undefined) {
			out.proposedChunk = null;
		} else if (typeof value === 'string') {
			const text = value.replace(/\s+/g, ' ').trim();
			if (text.length > CAPTURE_LIMITS.proposedChunkMaxChars) {
				return { ok: false, error: 'invalid_payload' };
			}
			if (text && wordCount(text) > CAPTURE_LIMITS.proposedChunkMaxWords) {
				return { ok: false, error: 'invalid_payload' };
			}
			out.proposedChunk = text || null;
		} else {
			return { ok: false, error: 'invalid_payload' };
		}
	}
	if (Object.hasOwn(input, 'senseId')) {
		const value = input.senseId;
		if (value === null || value === undefined) {
			out.senseId = null;
		} else if (isUuid(value)) {
			out.senseId = value;
		} else {
			return { ok: false, error: 'invalid_payload' };
		}
	}
	return { ok: true, value: out };
}

// ---------------------------------------------------------------------------
// Lematización (C-11): sin dependencias nuevas; irregular + reglas + protecciones
// ---------------------------------------------------------------------------

/** Formas irregulares frecuentes (verbo/sustantivo/adjetivo) → lema. */
const IRREGULAR_LEMMAS: Record<string, string> = {
	// verbos irregulares (pasado/participio/3.ª persona y formas de be/have/do)
	am: 'be',
	is: 'be',
	are: 'be',
	was: 'be',
	were: 'be',
	been: 'be',
	being: 'be',
	has: 'have',
	had: 'have',
	having: 'have',
	does: 'do',
	did: 'do',
	done: 'do',
	doing: 'do',
	went: 'go',
	gone: 'go',
	goes: 'go',
	going: 'go',
	made: 'make',
	making: 'make',
	said: 'say',
	saying: 'say',
	took: 'take',
	taken: 'take',
	taking: 'take',
	came: 'come',
	coming: 'come',
	saw: 'see',
	seen: 'see',
	seeing: 'see',
	thought: 'think',
	thinking: 'think',
	felt: 'feel',
	feeling: 'feel',
	left: 'leave',
	leaving: 'leave',
	kept: 'keep',
	keeping: 'keep',
	gave: 'give',
	given: 'give',
	giving: 'give',
	found: 'find',
	finding: 'find',
	told: 'tell',
	telling: 'tell',
	became: 'become',
	becoming: 'become',
	brought: 'bring',
	bringing: 'bring',
	bought: 'buy',
	buying: 'buy',
	caught: 'catch',
	catching: 'catch',
	taught: 'teach',
	teaching: 'teach',
	built: 'build',
	building: 'build',
	sent: 'send',
	sending: 'send',
	spent: 'spend',
	spending: 'spend',
	ran: 'run',
	running: 'run',
	began: 'begin',
	begun: 'begin',
	beginning: 'begin',
	wrote: 'write',
	written: 'write',
	writing: 'write',
	spoke: 'speak',
	spoken: 'speak',
	speaking: 'speak',
	broke: 'break',
	broken: 'break',
	breaking: 'break',
	chose: 'choose',
	chosen: 'choose',
	choosing: 'choose',
	drove: 'drive',
	driven: 'drive',
	driving: 'drive',
	ate: 'eat',
	eaten: 'eat',
	eating: 'eat',
	fell: 'fall',
	fallen: 'fall',
	falling: 'fall',
	held: 'hold',
	holding: 'hold',
	heard: 'hear',
	hearing: 'hear',
	led: 'lead',
	leading: 'lead',
	met: 'meet',
	meeting: 'meet',
	paid: 'pay',
	paying: 'pay',
	sat: 'sit',
	sitting: 'sit',
	stood: 'stand',
	standing: 'stand',
	understood: 'understand',
	understanding: 'understand',
	won: 'win',
	winning: 'win',
	lost: 'lose',
	losing: 'lose',
	slept: 'sleep',
	sleeping: 'sleep',
	drank: 'drink',
	drunk: 'drink',
	drinking: 'drink',
	sang: 'sing',
	sung: 'sing',
	singing: 'sing',
	swam: 'swim',
	swum: 'swim',
	swimming: 'swim',
	threw: 'throw',
	thrown: 'throw',
	throwing: 'throw',
	grew: 'grow',
	grown: 'grow',
	growing: 'grow',
	knew: 'know',
	known: 'know',
	knowing: 'know',
	drew: 'draw',
	drawn: 'draw',
	drawing: 'draw',
	flew: 'fly',
	flown: 'fly',
	flying: 'fly',
	wore: 'wear',
	worn: 'wear',
	wearing: 'wear',
	tore: 'tear',
	torn: 'tear',
	tearing: 'tear',
	rose: 'rise',
	risen: 'rise',
	rising: 'rise',
	shook: 'shake',
	shaken: 'shake',
	shaking: 'shake',
	hid: 'hide',
	hidden: 'hide',
	hiding: 'hide',
	// `bit` se deja como `bit` (sustantivo común y C-11 lo tiene como lema;
	// mapearlo a `bite` rompía "a bit" / "bit"). `bitten`/`biting` sí son formas de bite.
	bitten: 'bite',
	biting: 'bite',
	blew: 'blow',
	blown: 'blow',
	blowing: 'blow',
	burnt: 'burn',
	learnt: 'learn',
	meant: 'mean',
	meaning: 'mean',
	smelt: 'smell',
	spelt: 'spell',
	spilt: 'spill',
	spoilt: 'spoil',
	stuck: 'stick',
	striking: 'strike',
	struck: 'strike',
	hung: 'hang',
	hanging: 'hang',
	dug: 'dig',
	digging: 'dig',
	clung: 'cling',
	clinging: 'cling',
	flung: 'fling',
	flinging: 'fling',
	stung: 'sting',
	stinging: 'sting',
	swung: 'swing',
	swinging: 'swing',
	wound: 'wind',
	winding: 'wind',
	// sustantivos irregulares
	children: 'child',
	men: 'man',
	women: 'woman',
	people: 'person',
	feet: 'foot',
	teeth: 'tooth',
	mice: 'mouse',
	geese: 'goose',
	oxen: 'ox',
	// pluralia tantum / palabras acabadas en -s que NO se recortan
	odds: 'odds',
	news: 'news',
	series: 'series',
	species: 'species',
	means: 'means',
	physics: 'physics',
	mathematics: 'mathematics',
	politics: 'politics',
	economics: 'economics',
	ethics: 'ethics',
	thanks: 'thanks',
	stairs: 'stairs',
	clothes: 'clothes',
	goods: 'goods',
	savings: 'savings',
	earnings: 'earnings',
	belongings: 'belongings',
	surroundings: 'surroundings',
	whereabouts: 'whereabouts',
	headquarters: 'headquarters',
	crossroads: 'crossroads',
	always: 'always',
	perhaps: 'perhaps',
	towards: 'towards',
	besides: 'besides',
	across: 'across',
	unless: 'unless',
	afterwards: 'afterwards',
	upwards: 'upwards',
	downstairs: 'downstairs',
	upstairs: 'upstairs',
	outdoors: 'outdoors',
	indoors: 'indoors',
	nevertheless: 'nevertheless',
	meanwhile: 'meanwhile',
	otherwise: 'otherwise',
	likewise: 'likewise',
	this: 'this',
	his: 'his',
	its: 'its',
	us: 'us',
	yes: 'yes',
	less: 'less',
	'mrs': 'mrs',
	'ms': 'ms'
};

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

function isVowel(ch: string | undefined): boolean {
	return ch !== undefined && VOWELS.has(ch);
}

/**
 * Lematiza una palabra inglesa (minúsculas; sin puntuación de borde). Reglas
 * conservadoras + irregulares + protecciones; nunca consulta datos externos.
 */
export function lemmatizeWord(raw: string): string {
	const word = raw
		.toLowerCase()
		.replace(/^[^a-z']+|[^a-z']+$/g, '')
		.replace(/['’]s$/, '');
	if (!word) return '';
	if (Object.hasOwn(IRREGULAR_LEMMAS, word)) return IRREGULAR_LEMMAS[word];
	// Adverbios -ly (reluctantly → reluctant; happily → happy); no tocar 'only', 'family', 'likely'…
	if (word.length > 4 && word.endsWith('ly') && !['only', 'family', 'likely', 'early', 'ugly', 'silly', 'reply', 'supply', 'apply', 'rely', 'ally', 'italy'].includes(word)) {
		const base = word.slice(0, -2);
		if (base.endsWith('i')) return `${base.slice(0, -1)}y`;
		if (base.length >= 3) return base;
	}
	// Plurales -ies → -y, -ves → -f/-fe, -es tras s/x/z/ch/sh, -s.
	if (word.length > 3 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
	if (word.length > 3 && word.endsWith('ves')) {
		const base = word.slice(0, -3);
		return /(?:li|wi|kni|li|hal|cal|el|sel|shel|thie|wol|lea|loa|kni)/.test(base) ? `${base}fe` : `${base}f`;
	}
	if (word.length > 3 && /(?:s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
	if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) {
		return word.slice(0, -1);
	}
	// Verbos -ied → -y, -ed, -ing (con doble consonante y -e final).
	if (word.length > 4 && word.endsWith('ied')) return `${word.slice(0, -3)}y`;
	if (word.length > 3 && word.endsWith('ed')) {
		const stem = word.slice(0, -2);
		if (stem.length >= 2 && stem.at(-1) === stem.at(-2) && !isVowel(stem.at(-1))) {
			return stem.slice(0, -1);
		}
		return stem;
	}
	if (word.length > 4 && word.endsWith('ing')) {
		const stem = word.slice(0, -3);
		if (stem.length >= 2 && stem.at(-1) === stem.at(-2) && !isVowel(stem.at(-1))) {
			return stem.slice(0, -1);
		}
		return stem;
	}
	return word;
}

/** Lematiza una selección (palabra o expresión): cada token; conserva el orden. */
export function lemmatizeSelection(selection: string): string {
	const tokens = selection
		.toLowerCase()
		.replace(/\s+/g, ' ')
		.trim()
		.split(' ')
		.map((token) => {
			const cleaned = token.replace(/^[^a-z']+|[^a-z']+$/g, '');
			if (!cleaned) return token;
			const lemma = lemmatizeWord(cleaned);
			return lemma || cleaned;
		})
		.filter(Boolean);
	// Colapsa tokens vacíos manteniendo el texto si no se pudo limpiar nada.
	return tokens.length > 0 ? tokens.join(' ') : selection.trim().toLowerCase();
}

export type GlossCategory = 'n' | 'v' | 'a' | 'r';

/**
 * H-303 · lema C-11 de una palabra suelta (resuelve `-e` restaurada: hesitated
 * → hesitate, making → make); si no hay dato, devuelve el lema base.
 */
export function resolveSingleLemma(word: string, reference: ReferenceData): string {
	const lower = word.trim().toLowerCase();
	const base = lemmatizeWord(lower);
	const extended = `${base}e`;
	const hasData = (candidate: string): boolean =>
		Object.hasOwn(reference.zipf, candidate) || Object.hasOwn(reference.glosses, candidate);
	if (!hasData(base) && base && hasData(extended)) return extended;
	return base;
}

/**
 * H-303 · categoría C-11 de la glosa de una **palabra suelta** (`pos` de la
 * acepción runtime; en chunks multi-palabra el caller usa null). Misma
 * preferencia que `computeGloss` (n→v→a→r; -ly y -ed/-ing ajustan).
 */
export function glossCategoryFor(selection: string, reference: ReferenceData): GlossCategory | null {
	const normalized = selection.replace(/\s+/g, ' ').trim();
	if (!normalized || normalized.split(' ').length > 1) return null;
	const lower = normalized.toLowerCase();
	const lemma = resolveSingleLemma(lower, reference);
	const entry = reference.glosses[lemma] ?? reference.glosses[lower];
	if (!entry) return null;
	let order: GlossCategory[] = ['n', 'v', 'a', 'r'];
	if (lemma.endsWith('ly')) order = ['r', 'a', 'n', 'v'];
	else if (/(?:ed|ing)$/.test(lemma) && lemma.length > 4) order = ['v', 'n', 'a', 'r'];
	for (const category of order) {
		const value = entry[category];
		if (typeof value === 'string' && value.trim()) return category;
	}
	return null;
}

// ---------------------------------------------------------------------------
// C-11 · glosa contextual (WordNet; PHaVE si WordNet no tiene)
// ---------------------------------------------------------------------------

function trimGloss(text: string): string {
	const words = text.trim().split(/\s+/).filter(Boolean);
	return words.slice(0, CAPTURE_LIMITS.glossMaxWords).join(' ');
}

function pickCategory(
	entry: ReferenceGlossEntry,
	selectionLemma: string,
	multiword: boolean,
	phaveVerbs: Set<string>
): string | null {
	// Categorías preferidas según la forma (sin POS tagger; heurística estable).
	let order: Array<keyof ReferenceGlossEntry> = ['n', 'v', 'a', 'r'];
	if (multiword || phaveVerbs.has(selectionLemma)) {
		order = ['v', 'n', 'a', 'r'];
	} else if (selectionLemma.endsWith('ly')) {
		order = ['r', 'a', 'n', 'v'];
	} else if (/(?:ed|ing)$/.test(selectionLemma) && selectionLemma.length > 4) {
		order = ['v', 'n', 'a', 'r'];
	}
	for (const category of order) {
		const value = entry[category];
		if (typeof value === 'string' && value.trim()) return value.trim();
	}
	return null;
}

/**
 * Glosa C-11 de una selección. `phave` (opcional) aporta las formas PHaVE y su
 * definición para el fallback cuando WordNet no tiene glosa; `zipf` se busca
 * **solo en el lema** (salvo fallback a la superficie cuando el lema no tiene
 * ningún dato y la superficie sí es una clave de C-11; p. ej. pluralia tantum
 * no listadas o extranjerismos que ya son lema).
 */
export function computeGloss(
	selection: string,
	reference: ReferenceData,
	phave: readonly PhaveGlossEntry[] = []
): GlossResult {
	const normalized = selection.replace(/\s+/g, ' ').trim();
	const lower = normalized.toLowerCase();
	const phaveByVerb = new Map<string, string>();
	for (const entry of phave) {
		const verb = entry.verb.toLowerCase().trim();
		if (verb && entry.definition.trim() && !phaveByVerb.has(verb)) {
			phaveByVerb.set(verb, entry.definition.trim());
		}
	}
	const phaveVerbs = new Set(phaveByVerb.keys());
	const tokens = lower.split(' ').filter(Boolean);
	const multiword = tokens.length > 1;
	const hasData = (candidate: string): boolean =>
		Object.hasOwn(reference.zipf, candidate) || Object.hasOwn(reference.glosses, candidate);
	let lemma = lemmatizeSelection(normalized);
	let candidates: string[];
	if (multiword) {
		const firstLemma = lemmatizeWord(tokens[0] ?? '');
		const firstExtended = `${firstLemma}e`;
		const rest = tokens.slice(1).join(' ');
		const alt = firstExtended && hasData(`${firstExtended} ${rest}`) ? `${firstExtended} ${rest}` : `${firstLemma} ${rest}`;
		candidates = [lemma, alt, lower].filter((value, index, list) => value && list.indexOf(value) === index);
	} else {
		// `-ed`/`-ing` de verbos acabados en -e: hesitated → hesitat → hesitate,
		// glanced → glanc → glance, making → mak → make (si el lema con -e existe
		// en C-11 se usa ese; si no, el lema base: walked → walk).
		const base = lemmatizeWord(lower);
		const extended = `${base}e`;
		if (!hasData(base) && base && hasData(extended)) {
			lemma = extended;
			candidates = [extended, lower];
		} else {
			lemma = base;
			candidates = [base, lower];
		}
	}

	const firstHit = (map: Record<string, unknown>): string | null => {
		for (const candidate of candidates) {
			if (candidate && Object.hasOwn(map, candidate)) return candidate;
		}
		return null;
	};

	const zipfHit = firstHit(reference.zipf);
	let zipf: number | null = null;
	if (zipfHit !== null) {
		const value = reference.zipf[zipfHit];
		if (typeof value === 'number' && Number.isFinite(value)) {
			zipf = Math.round(value * 100) / 100;
		}
	}

	// 1) WordNet (primera acepción por categoría, ≤15 palabras).
	const glossHit = firstHit(reference.glosses);
	if (glossHit !== null) {
		const entry = reference.glosses[glossHit];
		const picked = pickCategory(entry, lemma, multiword, phaveVerbs);
		if (picked) {
			return { lemma, zipf, gloss: trimGloss(picked), source: 'wordnet' };
		}
	}

	// 2) Fallback PHaVE si la expresión es un verbo PHaVE (definición ya ≤15 palabras).
	const phaveCandidates = [lemma, lower, ...candidates];
	for (const candidate of phaveCandidates) {
		const definition = phaveByVerb.get(candidate);
		if (definition) {
			return { lemma, zipf, gloss: trimGloss(definition), source: 'phave' };
		}
	}
	return { lemma, zipf, gloss: null, source: 'none' };
}

// ---------------------------------------------------------------------------
// Chunks PHaVE + marcos C-07 (server-side, sin LLM)
// ---------------------------------------------------------------------------

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function regularVerbForms(verb: string): string[] {
	const forms = new Set<string>([verb]);
	if (verb === 'be') {
		for (const form of ['am', 'is', 'are', 'was', 'were', 'been', 'being']) forms.add(form);
		return [...forms];
	}
	if (verb === 'have') {
		for (const form of ['has', 'had', 'having']) forms.add(form);
		return [...forms];
	}
	if (verb === 'do') {
		for (const form of ['does', 'did', 'done', 'doing']) forms.add(form);
		return [...forms];
	}
	if (verb === 'go') {
		for (const form of ['goes', 'went', 'gone', 'going']) forms.add(form);
		return [...forms];
	}
	if (verb.endsWith('y') && !isVowel(verb.at(-2))) {
		const stem = verb.slice(0, -1);
		forms.add(`${stem}ies`);
		forms.add(`${stem}ied`);
		forms.add(`${verb}ing`);
		return [...forms];
	}
	if (verb.endsWith('e')) {
		forms.add(`${verb}s`);
		forms.add(`${verb}d`);
		forms.add(`${verb.slice(0, -1)}ing`);
		return [...forms];
	}
	if (/[^aeiou][aeiou][^aeiouwxy]$/.test(verb) && verb.length <= 4) {
		const last = verb.at(-1)!;
		forms.add(`${verb}s`);
		forms.add(`${verb}${last}ed`);
		forms.add(`${verb}${last}ing`);
		return [...forms];
	}
	forms.add(`${verb}s`);
	forms.add(`${verb}ed`);
	forms.add(`${verb}ing`);
	return [...forms];
}

/** Formas del primer token de un verbo PHaVE (incluye irregulares frecuentes). */
function verbFormsForPhave(verb: string): string[] {
	const forms = new Set(regularVerbForms(verb));
	const irregular: Record<string, string[]> = {
		be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
		have: ['has', 'had', 'having'],
		do: ['does', 'did', 'done', 'doing'],
		go: ['goes', 'went', 'gone', 'going'],
		take: ['takes', 'took', 'taken', 'taking'],
		come: ['comes', 'came', 'coming'],
		see: ['sees', 'saw', 'seen', 'seeing'],
		think: ['thinks', 'thought', 'thinking'],
		feel: ['feels', 'felt', 'feeling'],
		leave: ['leaves', 'left', 'leaving'],
		keep: ['keeps', 'kept', 'keeping'],
		give: ['gives', 'gave', 'given', 'giving'],
		find: ['finds', 'found', 'finding'],
		tell: ['tells', 'told', 'telling'],
		make: ['makes', 'made', 'making'],
		bring: ['brings', 'brought', 'bringing'],
		buy: ['buys', 'bought', 'buying'],
		catch: ['catches', 'caught', 'catching'],
		run: ['runs', 'ran', 'running'],
		begin: ['begins', 'began', 'begun', 'beginning'],
		write: ['writes', 'wrote', 'written', 'writing'],
		speak: ['speaks', 'spoke', 'spoken', 'speaking'],
		break: ['breaks', 'broke', 'broken', 'breaking'],
		choose: ['chooses', 'chose', 'chosen', 'choosing'],
		drive: ['drives', 'drove', 'driven', 'driving'],
		eat: ['eats', 'ate', 'eaten', 'eating'],
		fall: ['falls', 'fell', 'fallen', 'falling'],
		hold: ['holds', 'held', 'holding'],
		hear: ['hears', 'heard', 'hearing'],
		lead: ['leads', 'led', 'leading'],
		meet: ['meets', 'met', 'meeting'],
		pay: ['pays', 'paid', 'paying'],
		sit: ['sits', 'sat', 'sitting'],
		stand: ['stands', 'stood', 'standing'],
		understand: ['understands', 'understood', 'understanding'],
		win: ['wins', 'won', 'winning'],
		lose: ['loses', 'lost', 'losing'],
		send: ['sends', 'sent', 'sending'],
		spend: ['spends', 'spent', 'spending'],
		build: ['builds', 'built', 'building'],
		teach: ['teaches', 'taught', 'teaching'],
		say: ['says', 'said', 'saying'],
		know: ['knows', 'knew', 'known', 'knowing'],
		grow: ['grows', 'grew', 'grown', 'growing'],
		throw: ['throws', 'threw', 'thrown', 'throwing'],
		draw: ['draws', 'drew', 'drawn', 'drawing'],
		fly: ['flies', 'flew', 'flown', 'flying'],
		wear: ['wears', 'wore', 'worn', 'wearing'],
		tear: ['tears', 'tore', 'torn', 'tearing'],
		rise: ['rises', 'rose', 'risen', 'rising'],
		shake: ['shakes', 'shook', 'shaken', 'shaking'],
		hide: ['hides', 'hid', 'hidden', 'hiding'],
		bite: ['bites', 'bit', 'bitten', 'biting'],
		blow: ['blows', 'blew', 'blown', 'blowing'],
		stick: ['sticks', 'stuck', 'sticking'],
		strike: ['strikes', 'struck', 'striking'],
		hang: ['hangs', 'hung', 'hanging'],
		dig: ['digs', 'dug', 'digging'],
		cling: ['clings', 'clung', 'clinging'],
		fling: ['flings', 'flung', 'flinging'],
		sting: ['stings', 'stung', 'stinging'],
		swing: ['swings', 'swung', 'swinging'],
		wind: ['winds', 'wound', 'winding']
	};
	for (const form of irregular[verb] ?? []) forms.add(form);
	return [...forms];
}

/**
 * Encuentra chunks en el pasaje: expresiones PHaVE (con inflexiones del verbo
 * y partículas exactas) y marcos C-07 (regex `detect` ya resueltos). Devuelve
 * rangos exactos, ordenados y **sin solapamientos**; si compiten gana el más
 * largo (empate: PHaVE). Sin LLM; el pasaje no sale del servidor.
 */
export function findReaderChunks(
	passage: string,
	input: { phaveVerbs: readonly string[]; frames: readonly ReferenceFrameDetector[] }
): ReaderChunk[] {
	interface Candidate {
		start: number;
		end: number;
		kind: 'phave' | 'frame';
		label: string | null;
	}
	const candidates: Candidate[] = [];
	for (const verb of input.phaveVerbs) {
		const tokens = verb.toLowerCase().replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
		if (tokens.length === 0 || tokens.length > 5) continue;
		const forms = verbFormsForPhave(tokens[0]);
		const rest = tokens.slice(1).map(escapeRegex).join('\\s+');
		for (const form of forms) {
			const source = rest ? `${escapeRegex(form)}\\s+${rest}` : escapeRegex(form);
			const regex = new RegExp(`(?<![A-Za-z'])${source}(?![A-Za-z'])`, 'gi');
			for (const match of passage.matchAll(regex)) {
				const start = match.index ?? 0;
				const end = start + match[0].length;
				if (end > start) candidates.push({ start, end, kind: 'phave', label: null });
			}
		}
	}
	for (const frame of input.frames) {
		const regex = new RegExp(frame.pattern.source, frame.pattern.flags.includes('g') ? frame.pattern.flags : `${frame.pattern.flags}g`);
		for (const match of passage.matchAll(regex)) {
			const start = match.index ?? 0;
			const end = start + match[0].length;
			if (end > start && match[0].trim()) {
				candidates.push({ start, end, kind: 'frame', label: frame.function });
			}
		}
	}
	// Prioridad: más largo primero; empate → PHaVE; después start asc.
	candidates.sort(
		(a, b) =>
			b.end - b.start - (a.end - a.start) ||
			(a.kind === b.kind ? 0 : a.kind === 'phave' ? -1 : 1) ||
			a.start - b.start
	);
	const chosen: Candidate[] = [];
	for (const candidate of candidates) {
		if (candidate.start < 0 || candidate.end > passage.length) continue;
		if (chosen.some((other) => candidate.start < other.end && candidate.end > other.start)) continue;
		chosen.push(candidate);
	}
	chosen.sort((a, b) => a.start - b.start || a.end - b.end);
	return chosen.map((chunk) => ({
		start: chunk.start,
		end: chunk.end,
		text: passage.slice(chunk.start, chunk.end),
		kind: chunk.kind,
		label: chunk.label
	}));
}

// ---------------------------------------------------------------------------
// LWW por campo (`capture.updated`)
// ---------------------------------------------------------------------------

const EDITABLE_FIELDS = [
	'selection',
	'sentence',
	'triageFinal',
	'chunkAccepted',
	'proposedChunk',
	'senseId'
] as const;

/** Versiones iniciales de una captura recién creada (createdAt; sin device). */
export function initialFieldVersions(createdAt: Date): FieldVersions {
	const iso = createdAt.toISOString();
	const versions: FieldVersions = {};
	for (const field of EDITABLE_FIELDS) versions[field] = { updatedAt: iso, deviceId: null };
	return versions;
}

/**
 * Aplica LWW por campo. Devuelve los campos ganadores y las versiones
 * actualizadas; si no gana ninguno, `applied` está vacío (no-op `accepted`).
 * Regla sync: aplica si `updatedAt` > versión guardada, o igual y `deviceId`
 * > el guardado (null = ''); el perdedor no pisa (empate exacto = no-op).
 */
export function applyCaptureFieldLww(params: {
	fields: CaptureEditableFields;
	existing: { createdAt: Date; fieldVersions: FieldVersions };
	updatedAt: Date;
	deviceId: string | null;
}): { applied: CaptureEditableFields; fieldVersions: FieldVersions } {
	const applied: CaptureEditableFields = {};
	const fieldVersions: FieldVersions = { ...params.existing.fieldVersions };
	const incomingMs = params.updatedAt.getTime();
	const incomingDevice = params.deviceId ?? '';
	for (const field of EDITABLE_FIELDS) {
		if (!Object.hasOwn(params.fields, field)) continue;
		const value = params.fields[field];
		if (value === undefined) continue;
		const previous = fieldVersions[field];
		const previousMs = previous ? Date.parse(previous.updatedAt) : params.existing.createdAt.getTime();
		const previousDevice = previous?.deviceId ?? '';
		const wins =
			incomingMs > previousMs || (incomingMs === previousMs && incomingDevice > previousDevice);
		if (!wins) continue;
		(applied as Record<string, unknown>)[field] = value;
		fieldVersions[field] = {
			updatedAt: params.updatedAt.toISOString(),
			deviceId: params.deviceId
		};
	}
	return { applied, fieldVersions };
}
