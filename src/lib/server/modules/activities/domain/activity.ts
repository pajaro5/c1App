/**
 * H-203 · Generador y calificación de actividades de práctica (CU-11.2/11.3).
 *
 * Dominio puro: no importa otros módulos, ni BD, ni content. Recibe la ficha
 * PHaVE ya cargada (C-08) y decide la actividad según el estado de dominio y
 * las pistas vencidas (srs.md §2, §3.3). La vista que se envía al cliente
 * NUNCA incluye la respuesta, la forma base (`form`), `verb`, `accepted` ni
 * `explanation`: las claves se quedan en servidor.
 *
 * El mapeo intento → nota (`map-v1`) y FSRS viven en H-201 (learner); aquí solo
 * se califica (correcto / error formal menor / incorrecto / vacío) y se
 * devuelven los hechos para que H-201 aplique la nota.
 */

/** Estados de dominio (mismos códigos que `learner`, sin importar su dominio). */
export type MasteryState =
	| 'captured'
	| 'noticed'
	| 'recognized'
	| 'produced_cued'
	| 'produced_free'
	| 'transferred';

export type ActivityKind =
	| 'drag_words'
	| 'multiple_choice'
	| 'fill_blanks'
	| 'write_definition'
	// H-305 · C-07 (marcos/estructuras): MC de reconocimiento, familia recognition.
	| 'frame_recognition'
	| 'structure_recognition';

export type ActivityFamily = 'recognition' | 'cued_recall' | 'production';

export type PracticeTrack = 'receptive' | 'productive';

export type ActivityExamPart = 'RUE1' | 'RUE2' | 'RUE4';

export interface ActivityExamTarget {
	examPart: ActivityExamPart;
	subskills: string[];
}

/** Ficha PHaVE C-08 tal como la necesita el generador (sin copiar ítems). */
export interface PracticeCard {
	/** Id de la ficha C-08 (p. ej. PHV-001-1); no es clave. */
	cardId: string;
	/** Forma base PHaVE de 2 palabras (respuesta de Write it from the definition). */
	form: string;
	sense: number;
	rank: number;
	band: number;
	/** Definición sencilla en inglés (≤ 15 palabras; opción correcta de MC). */
	definition: string;
	exampleContext: string;
	exampleOtherRegister: string;
	/**
	 * C-20 (contexto de práctica): frase con un hueco `____`, forma superficial
	 * que cabe en el hueco (`answer`, con la inflexión que exige la frase) y
	 * lemas base aceptados. Lo usa Drag the Words / Fill in the Blanks.
	 */
	practice: {
		sentence: string;
		answer: string;
		gap: 'full' | 'verb_only';
		lemmas: readonly string[];
		source: 'phave_example' | 'now_you';
	};
	/** Respuestas aceptadas de "Write it from the definition" (base, +partícula, sinónimos). */
	acceptedVerbs: readonly string[];
}

/** Estado del ítem para elegir actividad (pistas ya efectivas según el turno). */
export interface PracticeItemState {
	learnerItemId: string;
	cardId: string;
	state: MasteryState;
	receptiveDue: boolean;
	productiveDue: boolean;
}

/** Vista de actividad para UI/e2e: sin claves. `id` es el activityId opaco. */
export interface ActivityView {
	id: string;
	learnerItemId: string;
	/** Id de la ficha C-08; no es clave. H-305 C-07: `null` (no hay C-08). */
	cardId: string | null;
	/** H-305 C-07: `frame`/`structure` (ausente en PHaVE). */
	itemType?: 'frame' | 'structure';
	/** H-305 C-07: id C-07 (`fr-…` o código `GS.…`); nunca la respuesta. */
	c07Id?: string;
	kind: ActivityKind;
	family: ActivityFamily;
	state: MasteryState;
	/** 1 = primer intento; 2 = reintento del mismo ítem (lo fija H-204/UI). */
	attemptNumber: 1 | 2;
	examTarget: ActivityExamTarget;
	examLabel: string;
	instruction: string;
	prompt: string | null;
	/** Huecos como `[[gap]]` (uno por hueco); MC: frase de contexto sin hueco. */
	context: string | null;
	/** Solo en `write_definition`; nunca incluye la respuesta ni primera letra. */
	definition: string | null;
	/** H-310: `come out · meaning 2 of 3` (solo PHaVE; null en C-07). */
	meaningLabel?: string | null;
	/** H-310: definición corta de la acepción (solo PHaVE). */
	meaningDefinition?: string | null;
	/** Solo en `fill_blanks`: primeras letras (p. ej. "g… o…"). */
	hint: string | null;
	/** Solo en `drag_words`: banco fijo (correctas + distractores, sin marcar). */
	chunks: string[] | null;
	/** Solo en `multiple_choice`: 4 definiciones en orden fijo, sin índice. */
	options: string[] | null;
	gaps: number | null;
}

export type ActivityErrorKind = 'none' | 'minor' | 'incorrect' | 'empty';

export interface ActivityGrade {
	/** true si cuenta como acierto (`none` o `minor`). */
	correct: boolean;
	errorKind: ActivityErrorKind;
	normalizedResponse: string;
}

export const ACTIVITY_KINDS: readonly ActivityKind[] = [
	'drag_words',
	'multiple_choice',
	'fill_blanks',
	'write_definition',
	// H-305 C-07
	'frame_recognition',
	'structure_recognition'
];

/** Metadatos por actividad: familia, ExamTarget UoE 1/2/4, etiqueta y copy. */
export const ACTIVITY_META: Record<
	ActivityKind,
	{
		family: ActivityFamily;
		examTarget: ActivityExamTarget;
		examLabel: string;
		instruction: string;
		prompt: string | null;
	}
> = {
	drag_words: {
		family: 'recognition',
		examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] },
		examLabel: 'Use of English · Part 1',
		instruction: 'Drag the words into the gaps.',
		prompt: null
	},
	multiple_choice: {
		family: 'recognition',
		examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] },
		examLabel: 'Use of English · Part 1',
		instruction: 'Choose the best answer.',
		prompt: 'Choose the definition that matches the phrasal verb in the sentence.'
	},
	fill_blanks: {
		family: 'cued_recall',
		examTarget: { examPart: 'RUE2', subskills: ['RUE2.FIXED'] },
		examLabel: 'Use of English · Part 2',
		instruction: 'Fill in the blanks.',
		prompt: 'Complete the sentence with the phrasal verb.'
	},
	write_definition: {
		family: 'production',
		examTarget: { examPart: 'RUE4', subskills: ['RUE4.PHRV'] },
		examLabel: 'Use of English · Part 4',
		instruction: 'Write it from the definition.',
		prompt: 'Write the phrasal verb that matches the definition.'
	},
	// H-305 C-07: instrucción exacta de la spec §7 (activities la manda; UI la pinta).
	frame_recognition: {
		family: 'recognition',
		examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] },
		examLabel: 'C1 · Functional frames',
		instruction: 'Choose the frame that fits.',
		prompt: null
	},
	structure_recognition: {
		family: 'recognition',
		examTarget: { examPart: 'RUE1', subskills: ['RUE1.PHRV'] },
		examLabel: 'C1 · Grammar structures',
		instruction: 'Choose the sentence that uses it.',
		prompt: null
	}
};

const MASTERY_ORDER: Record<MasteryState, number> = {
	captured: 0,
	noticed: 1,
	recognized: 2,
	produced_cued: 3,
	produced_free: 4,
	transferred: 5
};

/** true si `after` es un nivel superior a `before` (para `movedUp`). */
export function stateMovedUp(before: MasteryState, after: MasteryState): boolean {
	return MASTERY_ORDER[after] > MASTERY_ORDER[before];
}

/**
 * Actividades válidas para el estado y las pistas vencidas (srs.md §3.3).
 * - `captured`: ninguna (primer encuentro es H-207).
 * - `noticed`: recognition si vence receptiva.
 * - `recognized`: cued_recall si vence productiva; recognition si solo vence receptiva.
 * - `produced_cued`: cued_recall o production si vence productiva (la menos usada);
 *   recognition si solo vence receptiva.
 * - `produced_free`/`transferred`: production si vence productiva; recognition si
 *   solo vence receptiva.
 * Si vencen las dos y el estado es `recognized` o superior, solo la productiva.
 */
export function validKindsFor(
	item: PracticeItemState,
	allowedFamilies?: readonly ActivityFamily[]
): ActivityKind[] {
	const recognition: ActivityKind[] = ['drag_words', 'multiple_choice'];
	let kinds: ActivityKind[];
	switch (item.state) {
		case 'captured':
			kinds = [];
			break;
		case 'noticed':
			kinds = item.receptiveDue ? recognition : [];
			break;
		case 'recognized':
			kinds = item.productiveDue ? ['fill_blanks'] : item.receptiveDue ? recognition : [];
			break;
		case 'produced_cued':
			kinds = item.productiveDue
				? ['fill_blanks', 'write_definition']
				: item.receptiveDue
					? recognition
					: [];
			break;
		case 'produced_free':
		case 'transferred':
			kinds = item.productiveDue ? ['write_definition'] : item.receptiveDue ? recognition : [];
			break;
		default:
			kinds = [];
	}
	if (!allowedFamilies) return kinds;
	return kinds.filter((kind) => allowedFamilies.includes(ACTIVITY_META[kind].family));
}

function toMs(value: string | Date | null | undefined): number {
	if (value === null || value === undefined) return Number.NEGATIVE_INFINITY;
	const ms = value instanceof Date ? value.getTime() : Date.parse(value);
	return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * Actividad usada menos recientemente para el ítem/estado. Si la primera
 * candidata es la actividad del turno anterior y hay otra válida, se evita
 * repetirla. Sin historial, el orden de desempate es fijo y determinista:
 * drag_words antes que multiple_choice; fill_blanks antes que write_definition.
 */
export function selectActivityKind(
	item: PracticeItemState,
	options: {
		lastUsed?: Partial<Record<ActivityKind, string | Date | null>>;
		previousKind?: ActivityKind | null;
		/** Restringe a familias pedidas por H-204 (p. ej. la pista vencida). */
		allowedFamilies?: readonly ActivityFamily[];
	} = {}
): ActivityKind | null {
	const valid = validKindsFor(item, options.allowedFamilies);
	if (valid.length === 0) return null;
	const lastUsed = options.lastUsed ?? {};
	const ordered = valid
		.map((kind, index) => ({ kind, index, at: toMs(lastUsed[kind]) }))
		.sort((a, b) => (a.at === b.at ? a.index - b.index : a.at - b.at));
	const first = ordered[0];
	if (!first) return null;
	if (first.kind === options.previousKind && ordered.length > 1) {
		return ordered[1]?.kind ?? first.kind;
	}
	return first.kind;
}

function normalizeText(value: string): string {
	return value
		.normalize('NFKC')
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/[\u201C\u201D]/g, '"')
		.trim()
		.replace(/\s+/g, ' ')
		.toLowerCase()
		.replace(/^[.,;:!?]+|[.,;:!?]+$/g, '')
		.trim();
}

/** Normalización de respuestas de práctica (texto, huecos, definiciones). */
export function normalizePracticeText(value: string): string {
	return normalizeText(value);
}

function hashSeed(text: string): number {
	let hash = 2166136261;
	for (let i = 0; i < text.length; i += 1) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function deterministicShuffle<T>(values: readonly T[], seedText: string): T[] {
	const result = [...values];
	const random = mulberry32(hashSeed(seedText));
	for (let i = result.length - 1; i > 0; i -= 1) {
		const j = Math.floor(random() * (i + 1));
		const a = result[i];
		const b = result[j];
		if (a !== undefined && b !== undefined) {
			result[i] = b;
			result[j] = a;
		}
	}
	return result;
}

function words(value: string): string[] {
	return value.trim().split(/\s+/);
}

/** Forma superficial que cabe en el hueco de la práctica (C-20 `practice.answer`). */
function practiceAnswer(card: PracticeCard): string {
	return card.practice.answer;
}

function targetTokens(card: PracticeCard): string[] {
	return words(practiceAnswer(card));
}

/** Respuestas aceptadas de Write (C-08 `acceptedVerbs`; fallback `form`). */
function writeAccepted(card: PracticeCard): string[] {
	return card.acceptedVerbs.length > 0 ? [...card.acceptedVerbs] : [card.form];
}

function sentenceWithGap(sentence: string, gapCount: number): string {
	const token = Array.from({ length: gapCount }, () => '[[gap]]').join(' ');
	if (/_{2,}/.test(sentence)) return sentence.replace(/_{2,}/, token);
	if (sentence.includes('[[gap]]')) return sentence.replace('[[gap]]', token);
	return `${sentence} ${token}`.trim();
}

function sameBandCandidates(card: PracticeCard, library: readonly PracticeCard[]): PracticeCard[] {
	return library
		.filter((candidate) => candidate.cardId !== card.cardId && candidate.band === card.band)
		.sort((a, b) => a.rank - b.rank || a.sense - b.sense || a.cardId.localeCompare(b.cardId));
}

/** Opciones MC: definición correcta + 3 distractores de la misma banda, sin duplicar. */
export function buildMultipleChoiceOptions(
	card: PracticeCard,
	library: readonly PracticeCard[]
): string[] {
	const correctKey = normalizeText(card.definition);
	const seen = new Set<string>([correctKey]);
	const candidates = sameBandCandidates(card, library);
	const distractors: string[] = [];
	const pick = (pool: readonly PracticeCard[]) => {
		for (const candidate of pool) {
			const key = normalizeText(candidate.definition);
			if (seen.has(key)) continue;
			seen.add(key);
			distractors.push(candidate.definition);
			if (distractors.length === 3) return;
		}
	};
	pick(candidates);
	if (distractors.length < 3) {
		// Fallback determinista: cualquier ficha con definición distinta.
		pick(
			[...library].sort(
				(a, b) => a.band - b.band || a.rank - b.rank || a.sense - b.sense || a.cardId.localeCompare(b.cardId)
			)
		);
	}
	if (distractors.length < 3) {
		throw new Error('H-203: no hay suficientes definiciones distintas para Multiple Choice');
	}
	return deterministicShuffle([card.definition, ...distractors], `${card.cardId}:multiple_choice`);
}

/**
 * Banco de Drag the Words: palabras de la forma aceptada + distractores de la
 * misma banda. Orden fijo y mezclado (sin marcar cuál es correcta).
 */
export function buildDragChunks(card: PracticeCard, library: readonly PracticeCard[]): string[] {
	const target = targetTokens(card);
	if (target.length === 0) throw new Error('H-203: ficha sin respuesta aceptada para Drag the Words');
	const forbidden = new Set(target.map((word) => normalizeText(word)));
	const distractors: string[] = [];
	const pool = sameBandCandidates(card, library);
	for (const candidate of pool) {
		for (const word of words(candidate.form)) {
			const key = normalizeText(word);
			if (forbidden.has(key)) continue;
			forbidden.add(key);
			distractors.push(word);
			if (distractors.length === 4) break;
		}
		if (distractors.length === 4) break;
	}
	if (distractors.length < 3) {
		throw new Error('H-203: no hay suficientes distractores para Drag the Words');
	}
	return deterministicShuffle([...target, ...distractors], `${card.cardId}:drag_words`);
}

/**
 * Pista de Fill in the Blanks: primera letra + longitud de cada palabra de la
 * forma superficial (`practice.answer`), p. ej. "w___ o_". Nunca la palabra completa.
 */
function gapHint(value: string): string {
	return words(value)
		.map((word) => `${word.slice(0, 1)}${'_'.repeat(Math.max(0, word.length - 1))}`)
		.join(' ');
}

/**
 * Construye la vista de una actividad concreta (ya elegida por
 * `selectActivityKind`). Nunca incluye `form`, `verb`, `accepted` ni la
 * respuesta; el `id` es el `activityId` opaco que genera el servicio.
 */
export function buildActivity(input: {
	item: PracticeItemState;
	card: PracticeCard;
	library: readonly PracticeCard[];
	kind: ActivityKind;
	turnId: string;
	/** 1 (defecto) o 2 si H-204 re-sirve el ítem como reintento. */
	attemptNumber?: 1 | 2;
}): ActivityView {
	const { item, card, library, kind, turnId } = input;
	const meta = ACTIVITY_META[kind];
	const senseCount = library.filter((candidate) => candidate.rank === card.rank).length;
	// H-310: la forma (`form`) es la respuesta en fill_blanks/drag_words/
	// write_definition; no se revela antes de responder (H-203 «sin claves»).
	// `multiple_choice` pregunta por la definición (no por la forma): puede
	// mostrar `form · meaning N of M`, pero no la definición correcta. En el
	// resto se muestra `meaning N of M` + definición corta (pista, no la
	// respuesta). La ficha/FirstEncounter sí muestra `form · meaning N of M`.
	const meaningLabel =
		card.sense > 0 && senseCount > 0
			? kind === 'multiple_choice'
				? `${card.form} · meaning ${card.sense} of ${senseCount}`
				: `meaning ${card.sense} of ${senseCount}`
			: null;
	const base = {
		id: turnId,
		learnerItemId: item.learnerItemId,
		cardId: card.cardId,
		kind,
		family: meta.family,
		state: item.state,
		attemptNumber: input.attemptNumber ?? 1,
		examTarget: { ...meta.examTarget, subskills: [...meta.examTarget.subskills] },
		examLabel: meta.examLabel,
		instruction: meta.instruction,
		prompt: meta.prompt,
		meaningLabel,
		meaningDefinition: kind === 'multiple_choice' ? null : card.definition
	};
	switch (kind) {
		case 'multiple_choice':
			return {
				...base,
				context: card.exampleContext,
				definition: null,
				hint: null,
				chunks: null,
				options: buildMultipleChoiceOptions(card, library),
				gaps: null
			};
		case 'drag_words': {
			const tokens = targetTokens(card);
			const context = sentenceWithGap(card.practice.sentence, tokens.length);
			return {
				...base,
				context,
				definition: null,
				hint: null,
				chunks: buildDragChunks(card, library),
				options: null,
				gaps: tokens.length
			};
		}
		case 'fill_blanks': {
			const context = sentenceWithGap(card.practice.sentence, 1);
			return {
				...base,
				context,
				definition: null,
				hint: gapHint(practiceAnswer(card)),
				chunks: null,
				options: null,
				gaps: 1
			};
		}
		case 'write_definition':
			return {
				...base,
				context: null,
				definition: card.definition,
				hint: null,
				chunks: null,
				options: null,
				gaps: null
			};
		default:
			// H-305 · C-07: no se construye como actividad PHaVE; su MC se arma en
			// `activities/application/service` con `recognitionItem` de content.
			throw new Error('H-305: actividad C-07 no se construye con buildActivity');
	}
}

export interface GenerateActivityInput {
	item: PracticeItemState;
	card: PracticeCard;
	library: readonly PracticeCard[];
	turnId: string;
	lastUsed?: Partial<Record<ActivityKind, string | Date | null>>;
	/** Restringe a familias pedidas por H-204 (p. ej. la pista vencida). */
	allowedFamilies?: readonly ActivityFamily[];
	/** 1 = primer intento; 2 = reintento. */
	attemptNumber?: 1 | 2;
	/** Turno anterior: evita repetir actividad si hay alternativa. */
	previous?: { kind?: ActivityKind | null; verb?: string | null };
}

/**
 * Elige y construye la actividad del turno. Devuelve null si el estado no
 * admite práctica (`captured`) o no hay pista vencida (H-207 fuera de alcance).
 */
export function generateActivity(input: GenerateActivityInput): ActivityView | null {
	const kind = selectActivityKind(input.item, {
		lastUsed: input.lastUsed,
		previousKind: input.previous?.kind ?? null,
		allowedFamilies: input.allowedFamilies
	});
	if (!kind) return null;
	return buildActivity({
		item: input.item,
		card: input.card,
		library: input.library,
		kind,
		turnId: input.turnId,
		attemptNumber: input.attemptNumber
	});
}

/** Respuesta esperada (solo servidor; para feedback tras enviar y tests). */
export function expectedAnswerFor(card: PracticeCard, kind: ActivityKind): string {
	if (kind === 'multiple_choice') return card.definition;
	if (kind === 'write_definition') return writeAccepted(card)[0] ?? card.form;
	return practiceAnswer(card);
}

function levenshtein(a: string, b: string): number {
	if (a === b) return 0;
	if (a.length === 0) return b.length;
	if (b.length === 0) return a.length;
	let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i += 1) {
		const current = [i];
		for (let j = 1; j <= b.length; j += 1) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			current[j] = Math.min(
				(current[j - 1] ?? 0) + 1,
				(previous[j] ?? 0) + 1,
				(previous[j - 1] ?? 0) + cost
			);
		}
		previous = current;
	}
	return previous[b.length] ?? 0;
}

/** Flexiones regulares del verbo base (para aceptar una inflexión como error formal menor). */
function regularInflections(expected: string): string[] {
	const parts = words(expected);
	const verb = parts[0] ?? '';
	const rest = parts.slice(1);
	if (verb.length === 0) return [];
	const add = (inflected: string) => [inflected, ...rest].join(' ');
	const forms = new Set<string>();
	// go/do → goes/does; tras s/x/z/ch/sh → +es; resto → +s.
	forms.add(add(/(s|x|z|ch|sh|o)$/.test(verb) ? `${verb}es` : `${verb}s`));
	if (verb.endsWith('e')) forms.add(add(`${verb}d`));
	else if (/[^aeiou]y$/.test(verb)) forms.add(add(`${verb.slice(0, -1)}ied`));
	else forms.add(add(`${verb}ed`));
	if (verb.endsWith('ie')) forms.add(add(`${verb.slice(0, -2)}ying`));
	else if (verb.endsWith('e') && !verb.endsWith('ee')) forms.add(add(`${verb.slice(0, -1)}ing`));
	else forms.add(add(`${verb}ing`));
	// Doble consonante final (stop → stopped/stopping) para verbos cortos CVC.
	if (/[^aeiou][aeiou][bcdfgklmnprstvz]$/.test(verb)) {
		const doubled = `${verb}${verb.slice(-1)}`;
		forms.add(add(`${doubled}ed`));
		forms.add(add(`${doubled}ing`));
	}
	return [...forms];
}

/**
 * Califica una respuesta determinista.
 * - `multiple_choice`: `response` es el índice `'0'..'3'` de `options`.
 * - `drag_words`: `response` es un JSON array de índices de `chunks` en orden.
 * - `fill_blanks`: `response` es texto contra `practice.answer` (forma
 *   superficial); se aceptan como `minor` el lema base y sus flexiones
 *   regulares (y sinónimos de definición) si no coinciden exactamente.
 * - `write_definition`: `response` es texto contra `acceptedVerbs` (base,
 *   +partícula y sinónimos de definición).
 * `minor`: una letra de diferencia o flexión regular; cuenta como acierto y
 * H-201 lo mapea a `hard`. Para MC/Drag no hay `minor`.
 */
export function gradeActivity(input: {
	card: PracticeCard;
	kind: ActivityKind;
	response: string;
	chunks?: readonly string[] | null;
	options?: readonly string[] | null;
}): ActivityGrade {
	const { card, kind, response } = input;
	const raw = typeof response === 'string' ? response : '';
	if (raw.trim() === '') {
		return { correct: false, errorKind: 'empty', normalizedResponse: '' };
	}

	if (kind === 'multiple_choice') {
		const options = input.options ?? [];
		const trimmed = raw.trim();
		const index = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : -1;
		const chosen = index >= 0 ? options[index] : undefined;
		if (chosen === undefined) {
			return { correct: false, errorKind: 'incorrect', normalizedResponse: normalizeText(raw) };
		}
		const correct = normalizeText(chosen) === normalizeText(card.definition);
		return {
			correct,
			errorKind: correct ? 'none' : 'incorrect',
			normalizedResponse: normalizeText(chosen)
		};
	}

	if (kind === 'drag_words') {
		const chunks = input.chunks ?? [];
		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			return { correct: false, errorKind: 'incorrect', normalizedResponse: normalizeText(raw) };
		}
		const expected = targetTokens(card).map(normalizeText);
		if (
			!Array.isArray(parsed) ||
			parsed.length !== expected.length ||
			parsed.some((entry) => typeof entry !== 'number' || !Number.isInteger(entry))
		) {
			return { correct: false, errorKind: 'incorrect', normalizedResponse: normalizeText(raw) };
		}
		const placed = (parsed as number[]).map((index) => chunks[index]);
		if (placed.some((token) => token === undefined)) {
			return { correct: false, errorKind: 'incorrect', normalizedResponse: normalizeText(raw) };
		}
		const normalized = placed.map((token) => normalizeText(token ?? ''));
		const correct = normalized.length === expected.length && normalized.every((token, index) => token === expected[index]);
		return {
			correct,
			errorKind: correct ? 'none' : 'incorrect',
			normalizedResponse: normalized.join(' ')
		};
	}

	const normalizedResponse = normalizeText(raw);
	if (kind === 'write_definition') {
		const accepted = writeAccepted(card).map(normalizeText);
		if (accepted.includes(normalizedResponse)) {
			return { correct: true, errorKind: 'none', normalizedResponse };
		}
		const minor = accepted.some(
			(candidate) =>
				levenshtein(normalizedResponse, candidate) === 1 ||
				regularInflections(candidate).some(
					(inflected) => normalizeText(inflected) === normalizedResponse
				)
		);
		return {
			correct: minor,
			errorKind: minor ? 'minor' : 'incorrect',
			normalizedResponse
		};
	}

	const expected = normalizeText(practiceAnswer(card));
	if (normalizedResponse === expected) {
		return { correct: true, errorKind: 'none', normalizedResponse };
	}
	const alternativeBases = new Set(
		[card.practice.lemmas, card.form, ...card.acceptedVerbs].flat().map(normalizeText)
	);
	const alternativeAccepted =
		alternativeBases.has(normalizedResponse) ||
		[...alternativeBases].some((base) =>
			regularInflections(base).some((inflected) => normalizeText(inflected) === normalizedResponse)
		);
	const minor =
		levenshtein(normalizedResponse, expected) === 1 ||
		regularInflections(expected).some((inflected) => normalizeText(inflected) === normalizedResponse) ||
		alternativeAccepted;
	return {
		correct: minor,
		errorKind: minor ? 'minor' : 'incorrect',
		normalizedResponse
	};
}

export interface OrderableTurn {
	kind: ActivityKind;
	/** Verbo base de la ficha (`card.form`); solo para decidir el orden, no se envía. */
	verb: string;
}

/**
 * Intercalado (srs.md §5.3 paso 6): reordena para no dejar dos turnos seguidos
 * de la misma actividad ni dos acepciones del mismo verbo, si hay alternativa.
 * Estable y determinista; si no hay alternativa acepta el mejor orden posible.
 */
export function orderTurns<T extends OrderableTurn>(
	turns: readonly T[],
	previous: { kind?: ActivityKind | null; verb?: string | null } = {}
): T[] {
	const remaining = [...turns];
	const ordered: T[] = [];
	let lastKind: ActivityKind | null = previous.kind ?? null;
	let lastVerb: string | null = previous.verb ?? null;
	while (remaining.length > 0) {
		let index = remaining.findIndex((turn) => turn.kind !== lastKind && turn.verb !== lastVerb);
		if (index === -1) index = 0;
		const [turn] = remaining.splice(index, 1);
		if (!turn) break;
		ordered.push(turn);
		lastKind = turn.kind;
		lastVerb = turn.verb;
	}
	return ordered;
}

// ---------------------------------------------------------------------------
// H-205 PR3 · datos deterministas de corrección para la sesión offline
// ---------------------------------------------------------------------------

/**
 * Descriptor para que el cliente califique un turno determinista sin red:
 * - `multiple_choice`: `response` = índice `'0'..'3'`; correcto si
 *   `Number(response) === correctIndex`.
 * - `drag_words`: `response` = JSON de índices de `chunks`; correcto si el
 *   array es exactamente `correctIndices`.
 * - `fill_blanks` / `write_definition`: `response` normalizada con
 *   `normalizeText` (NFKC, comillas rectas, trim, espacios colapsados,
 *   minúsculas, sin `.,;:!?` en extremos); en `exact` → correcto sin error
 *   formal; en `minor` → correcto con `minorErrorAccepted:true`; si no,
 *   incorrecto.
 * `write_definition` (producción) va como pending en offline; su descriptor
 * existe por completitud pero el cliente no debe usarlo.
 */
export type OfflineGrading =
	| { kind: 'multiple_choice'; correctIndex: number }
	| { kind: 'drag_words'; correctIndices: number[] }
	| { kind: 'fill_blanks'; exact: string[]; minor: string[] }
	| { kind: 'write_definition'; exact: string[]; minor: string[] };

const MINOR_ALPHABET = 'abcdefghijklmnopqrstuvwxyz ';

/** Todas las cadenas a distancia de edición 1 de `value` (sustitución/inserción/borrado). */
function editDistanceOne(value: string): string[] {
	const result = new Set<string>();
	for (let i = 0; i < value.length; i += 1) {
		result.add(value.slice(0, i) + value.slice(i + 1));
		for (const char of MINOR_ALPHABET) {
			result.add(value.slice(0, i) + char + value.slice(i + 1));
		}
	}
	for (let i = 0; i <= value.length; i += 1) {
		for (const char of MINOR_ALPHABET) {
			result.add(value.slice(0, i) + char + value.slice(i));
		}
	}
	result.delete(value);
	return [...result];
}

/**
 * Formas que cuentan como acierto con error formal (`minorErrorAccepted`) para
 * `candidates`: las propias candidatas que no sean exactas (p. ej. lemas
 * alternativos en Fill), sus flexiones regulares y las cadenas a distancia 1.
 * `exactValues` son las formas exactas (no van en `minor`).
 */
function minorForms(
	candidates: readonly string[],
	exactValues: readonly string[] = candidates
): string[] {
	const exact = new Set(exactValues);
	const minor = new Set<string>();
	for (const candidate of candidates) {
		if (!exact.has(candidate)) minor.add(candidate);
		for (const neighbor of editDistanceOne(candidate)) minor.add(neighbor);
		for (const inflected of regularInflections(candidate)) minor.add(inflectNormalized(inflected));
	}
	for (const candidate of exact) minor.delete(candidate);
	return [...minor].sort();
}

function inflectNormalized(value: string): string {
	return normalizeText(value);
}

/** Construye el descriptor de corrección de un turno ya generado. */
export function buildOfflineGrading(input: {
	card: PracticeCard;
	activity: ActivityView;
}): OfflineGrading {
	const { card, activity } = input;
	switch (activity.kind) {
		case 'multiple_choice': {
			const options = activity.options ?? [];
			const correctIndex = options.findIndex(
				(option) => normalizeText(option) === normalizeText(card.definition)
			);
			return { kind: 'multiple_choice', correctIndex };
		}
		case 'drag_words': {
			const chunks = activity.chunks ?? [];
			const expected = targetTokens(card).map(normalizeText);
			const used = new Set<number>();
			const correctIndices: number[] = [];
			for (const token of expected) {
				const index = chunks.findIndex(
					(chunk, chunkIndex) =>
						!used.has(chunkIndex) && normalizeText(chunk) === token
				);
				if (index < 0) return { kind: 'drag_words', correctIndices: [] };
				used.add(index);
				correctIndices.push(index);
			}
			return { kind: 'drag_words', correctIndices };
		}
		case 'fill_blanks': {
			const exact = [normalizeText(practiceAnswer(card))];
			const alternativeBases = [card.practice.lemmas, card.form, ...card.acceptedVerbs]
				.flat()
				.map(normalizeText);
			const minor = minorForms(
				[...new Set([...exact, ...alternativeBases])],
				exact
			);
			return { kind: 'fill_blanks', exact, minor };
		}
		case 'write_definition': {
			const exact = [...new Set(writeAccepted(card).map(normalizeText))];
			return { kind: 'write_definition', exact, minor: minorForms(exact) };
		}
		default:
			// H-305: C-07 es solo online; no hay descriptor offline.
			throw new Error('H-305: C-07 no tiene grading offline');
	}
}
