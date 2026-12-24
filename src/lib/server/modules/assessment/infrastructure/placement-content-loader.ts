/**
 * Carga en runtime de los YAML de `content/` que usa la evaluación inicial
 * (H-106 y H-107).
 *
 * Decisión del lead: content no expone loader para placement; assessment lee
 * los YAML validados (content:validate los valida) desde el disco. No se
 * copian ítems ni claves al código, a tests ni a logs: los datos son la fuente
 * versionada en `content/`.
 *
 * Seguridad de datos: el `answer`/`answer_text` (claves) se quedan en servidor;
 * la vista que se envía al cliente no los incluye. Los errores de validación
 * nombran archivo y campo, nunca el contenido de un ítem.
 *
 * H-107 lee además `content/exam-parts.yaml` (C-03) para `score_section` y
 * `marks_per_item` de Parts 1–5: con ellas H-108 convierte la etapa 1 a la
 * escala (`150 + 40·p` con p = marcas obtenidas / posibles).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type {
	PlacementContentGateway,
	PlacementPhaveContent,
	PlacementStage1Content,
	PlacementStage1Item,
	PlacementStage1Passage,
	PlacementVocabularyContent
} from '../../../ports/assessment';
import type { Stage1Part, Stage1ScoreSection } from '../domain/stage1';
import { normalizeStage1Answer } from '../domain/stage1';

const VOCAB_FILE = 'vocab-yes-no.yaml';
const PHAVE_FILE = 'phave-recognition.yaml';
const ROUTING_FILE = 'routing-stage1.yaml';
const EXAM_PARTS_FILE = '../exam-parts.yaml';

const vocabularyBandSchema = z.object({
	id: z.string().min(1),
	size: z.number().int().positive(),
	words: z.array(z.string().min(1)).length(10)
});

const vocabularySchema = z.object({
	version: z.string().min(1),
	instructions: z.string().optional(),
	bands: z.array(vocabularyBandSchema).length(6),
	pseudowords: z.array(z.string().min(1)).length(20)
});

const phaveItemSchema = z.object({
	id: z.string().min(1),
	verb: z.string().min(1),
	/** #192 · Forma a mostrar (opcional; verbo base + 1 palabra). */
	display_verb: z.string().min(1).optional(),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	context: z.string().min(1),
	options: z.array(z.string().min(1)).length(4),
	answer: z.number().int().min(0).max(3)
});

const phaveSchema = z.object({
	version: z.string().min(1),
	instructions: z.string().optional(),
	items: z.array(phaveItemSchema).length(20)
});

const routingPassageSchema = z.object({
	id: z.string().min(1),
	title: z.string().optional(),
	text: z.string().min(1)
});

const routingItemSchema = z.object({
	id: z.string().min(1),
	part: z.number().int().min(1).max(5),
	subskill: z.string().min(1),
	difficulty: z.number().int().min(1).max(3),
	prompt: z.string().min(1),
	options: z.array(z.string().min(1)).length(4).optional(),
	answer: z.number().int().min(0).max(3).optional(),
	answer_text: z.array(z.string().min(1)).min(1).optional(),
	passage: z.string().min(1).optional(),
	explanation: z.string().optional(),
	status: z.string().min(1)
});

const routingSchema = z.object({
	version: z.string().min(1),
	routing_threshold: z.number().int().min(1).max(12),
	part4_instructions: z.string().min(1),
	items: z.array(routingItemSchema).length(12),
	passages: z.array(routingPassageSchema).min(1)
});

const examPartsSchema = z.object({
	sections: z.object({
		reading_and_use_of_english: z.object({
			parts: z.array(
				z.object({
					part: z.number().int().min(1).max(8),
					score_section: z.enum(['reading', 'use_of_english']),
					marks_per_item: z.number().int().positive()
				})
			)
		})
	})
});

interface ParsedVocabularyContent {
	version: string;
	bands: { id: string; size: number; words: string[] }[];
	pseudowords: string[];
}

interface ParsedPhaveContent {
	version: string;
	items: {
		id: string;
		verb: string;
		display_verb?: string;
		sense: number;
		rank: number;
		band: number;
		context: string;
		options: string[];
		answer: number;
	}[];
}

function validationError(label: string, issues: readonly { path: PropertyKey[]; message: string }[]): Error {
	const first = issues[0];
	const where = first ? first.path.map(String).join('.') || '(raíz)' : '(desconocido)';
	return new Error(`content/${label}: contenido inválido en ${where} (${issues.length} problema(s))`);
}

function duplicateCount(values: readonly string[]): number {
	return values.length - new Set(values).size;
}

/**
 * #192 · Forma a mostrar del verbo PHaVE.
 *
 * - `verb` es el verbo base PHaVE de exactamente 2 palabras (la acepción/`sense`
 *   sigue ligada a él).
 * - `display_verb` es opcional: si está, debe ser `verb` + exactamente 1 palabra
 *   (forma de 3 palabras, p. ej. verbo + partícula/preposición) y sin espacios
 *   sobrantes; si no, la forma a mostrar es el propio `verb`.
 * - La regla de "la frase usa una partícula extra ⇒ debe haber `display_verb`"
 *   y la excepción de preposiciones viven en `content:validate` (#192); aquí
 *   solo se valida la coherencia/forma del campo, sin mirar el contexto.
 */
function resolveDisplayVerb(
	item: { id: string; verb: string; display_verb?: string },
	label: string
): string {
	const verbWords = item.verb.split(/\s+/);
	if (verbWords.length !== 2 || item.verb !== verbWords.join(' ')) {
		throw new Error(`content/${label}: el ítem ${item.id} tiene un verb que no es de 2 palabras`);
	}
	if (item.display_verb === undefined) return item.verb;

	const display = item.display_verb;
	if (display !== display.trim().replace(/\s+/g, ' ')) {
		throw new Error(`content/${label}: el ítem ${item.id} tiene display_verb con espacios sobrantes`);
	}
	if (!display.startsWith(`${item.verb} `)) {
		throw new Error(`content/${label}: el ítem ${item.id} tiene display_verb incoherente con verb`);
	}
	const extra = display.slice(item.verb.length + 1);
	if (extra.length === 0 || /\s/.test(extra)) {
		throw new Error(`content/${label}: el ítem ${item.id} tiene display_verb incoherente con verb`);
	}
	return display;
}

function createLoader(contentDir: string): PlacementContentGateway {
	const vocabularyPath = path.join(contentDir, VOCAB_FILE);
	const phavePath = path.join(contentDir, PHAVE_FILE);
	const routingPath = path.join(contentDir, ROUTING_FILE);
	const examPartsPath = path.join(contentDir, EXAM_PARTS_FILE);

	async function readYaml(filePath: string, label: string): Promise<unknown> {
		let raw: string;
		try {
			raw = await readFile(filePath, 'utf8');
		} catch {
			// Sin ruta ni contenido de ítems en el mensaje.
			throw new Error(`content/${label}: no se pudo leer el banco`);
		}
		try {
			return parse(raw);
		} catch {
			throw new Error(`content/${label}: YAML inválido`);
		}
	}

	return {
		async loadVocabulary(): Promise<PlacementVocabularyContent> {
			const label = `placement/${VOCAB_FILE}`;
			const parsed = vocabularySchema.safeParse(await readYaml(vocabularyPath, label));
			if (!parsed.success) throw validationError(label, parsed.error.issues);

			const content = parsed.data as ParsedVocabularyContent;
			const allWords = [...content.bands.flatMap((band) => band.words), ...content.pseudowords];
			if (duplicateCount(allWords) > 0) {
				throw new Error(`content/${label}: hay palabras repetidas en el banco`);
			}
			if (duplicateCount(content.pseudowords) > 0) {
				throw new Error(`content/${label}: hay pseudopalabras repetidas`);
			}

			return {
				version: content.version,
				test: {
					bands: content.bands.map((band) => ({
						id: band.id,
						size: band.size,
						words: band.words
					})),
					pseudowords: content.pseudowords
				},
				allWords
			};
		},

		async loadPhave(): Promise<PlacementPhaveContent> {
			const label = `placement/${PHAVE_FILE}`;
			const parsed = phaveSchema.safeParse(await readYaml(phavePath, label));
			if (!parsed.success) throw validationError(label, parsed.error.issues);

			const content = parsed.data as ParsedPhaveContent;
			const ids = content.items.map((item) => item.id);
			if (duplicateCount(ids) > 0) {
				throw new Error(`content/${label}: hay ids de ítem repetidos`);
			}
			const bandCounts = new Map<number, number>();
			for (const item of content.items) {
				bandCounts.set(item.band, (bandCounts.get(item.band) ?? 0) + 1);
			}
			if (
				content.items.length !== 20 ||
				bandCounts.get(1) !== 10 ||
				bandCounts.get(2) !== 10 ||
				bandCounts.size !== 2
			) {
				throw new Error(
					`content/${label}: se esperan 10 ítems de la banda 1 y 10 de la banda 2`
				);
			}

			return {
				version: content.version,
				items: content.items.map((item) => ({
					id: item.id,
					verb: item.verb,
					displayVerb: resolveDisplayVerb(item, label),
					sense: item.sense,
					rank: item.rank,
					band: item.band,
					context: item.context,
					options: item.options,
					answer: item.answer
				}))
			};
		},

		async loadStage1(): Promise<PlacementStage1Content> {
			const routingLabel = `placement/${ROUTING_FILE}`;
			const examPartsLabel = 'exam-parts.yaml';
			const [routingRaw, examPartsRaw] = await Promise.all([
				readYaml(routingPath, routingLabel),
				readYaml(examPartsPath, examPartsLabel)
			]);
			const routingParsed = routingSchema.safeParse(routingRaw);
			if (!routingParsed.success) throw validationError(routingLabel, routingParsed.error.issues);
			const examPartsParsed = examPartsSchema.safeParse(examPartsRaw);
			if (!examPartsParsed.success) throw validationError(examPartsLabel, examPartsParsed.error.issues);

			const routing = routingParsed.data;
			const examParts = examPartsParsed.data;

			// C-03: score_section y marks_per_item de Parts 1–5 (C-03 es la fuente).
			const partInfo = new Map<number, { scoreSection: Stage1ScoreSection; marks: number }>();
			for (const part of examParts.sections.reading_and_use_of_english.parts) {
				if (part.part >= 1 && part.part <= 5) {
					partInfo.set(part.part, {
						scoreSection: part.score_section,
						marks: part.marks_per_item
					});
				}
			}
			for (let part = 1; part <= 5; part += 1) {
				if (!partInfo.has(part)) {
					throw new Error(
						`content/${examPartsLabel}: falta score_section/marks_per_item de la parte ${part}`
					);
				}
			}

			const passages: Record<string, PlacementStage1Passage> = {};
			for (const passage of routing.passages) {
				if (passages[passage.id]) {
					throw new Error(`content/${routingLabel}: id de pasaje repetido (${passage.id})`);
				}
				passages[passage.id] = {
					id: passage.id,
					title: passage.title ?? null,
					text: passage.text
				};
			}

			const ids = routing.items.map((item) => item.id);
			if (duplicateCount(ids) > 0) {
				throw new Error(`content/${routingLabel}: hay ids de ítem repetidos`);
			}

			const items: PlacementStage1Item[] = routing.items.map((item) => {
				const info = partInfo.get(item.part)!;
				const examPart = `RUE${item.part}`;
				if (item.status !== 'validated') {
					throw new Error(`content/${routingLabel}: el ítem ${item.id} no está validated`);
				}
				if (!item.subskill.startsWith(`${examPart}.`)) {
					throw new Error(`content/${routingLabel}: el ítem ${item.id} tiene un subskill de otra parte`);
				}

				if (item.options !== undefined) {
					if (item.answer === undefined || item.answer_text !== undefined) {
						throw new Error(`content/${routingLabel}: el ítem ${item.id} mezcla opciones y answer_text`);
					}
					if (new Set(item.options).size !== item.options.length) {
						throw new Error(`content/${routingLabel}: el ítem ${item.id} repite opciones`);
					}
					// Part 5 (Reading) lleva pasaje obligatorio; Part 1 no lleva.
					if (item.part === 5) {
						if (!item.passage || !passages[item.passage]) {
							throw new Error(`content/${routingLabel}: el ítem ${item.id} referencia un pasaje inexistente`);
						}
					} else if (item.passage !== undefined) {
						throw new Error(`content/${routingLabel}: el ítem ${item.id} de opción múltiple no lleva pasaje`);
					}
					return {
						id: item.id,
						part: item.part as Stage1Part,
						subskill: item.subskill,
						examPart,
						difficulty: item.difficulty,
						prompt: item.prompt,
						scoreSection: info.scoreSection,
						marks: info.marks,
						options: item.options,
						answerIndex: item.answer,
						passageId: item.part === 5 ? (item.passage ?? null) : null
					};
				}

				// Abierta (Parts 2, 3, 4): answer_text; sin options/answer.
				if (item.answer !== undefined || !item.answer_text || item.answer_text.length === 0) {
					throw new Error(`content/${routingLabel}: el ítem abierto ${item.id} no tiene answer_text válido`);
				}
				const normalizedAccepted = item.answer_text.map(normalizeStage1Answer);
				if (normalizedAccepted.some((value) => value.length === 0)) {
					throw new Error(`content/${routingLabel}: el ítem ${item.id} tiene una respuesta aceptada vacía`);
				}
				if (new Set(normalizedAccepted).size !== normalizedAccepted.length) {
					throw new Error(`content/${routingLabel}: el ítem ${item.id} repite respuestas aceptadas`);
				}
				if (item.part === 4 && item.answer_text.length < 2) {
					throw new Error(`content/${routingLabel}: el ítem Part 4 ${item.id} necesita al menos 2 respuestas aceptadas`);
				}
				if (item.part === 5) {
					if (!item.passage || !passages[item.passage]) {
						throw new Error(`content/${routingLabel}: el ítem ${item.id} referencia un pasaje inexistente`);
					}
				}
				return {
					id: item.id,
					part: item.part as Stage1Part,
					subskill: item.subskill,
					examPart,
					difficulty: item.difficulty,
					prompt: item.prompt,
					scoreSection: info.scoreSection,
					marks: info.marks,
					acceptedAnswers: item.answer_text,
					passageId: item.passage ?? null
				};
			});

			return {
				version: routing.version,
				routingThreshold: routing.routing_threshold,
				part4Instructions: routing.part4_instructions,
				items,
				passages
			};
		}
	};
}

/**
 * Gateway de contenido de la evaluación inicial. Por defecto lee
 * `content/placement` y `content/exam-parts.yaml` desde la raíz del proceso
 * (`process.cwd()`); `contentDir` permite inyectar otra ruta en tests. En la
 * imagen de producción `content/` debe estar presente o montada.
 */
export function createYamlPlacementContentGateway(options: { contentDir?: string } = {}): PlacementContentGateway {
	return createLoader(options.contentDir ?? path.resolve(process.cwd(), 'content', 'placement'));
}
