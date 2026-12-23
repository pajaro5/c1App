/**
 * Carga en runtime de los YAML de `content/placement/` que usa H-106.
 *
 * Decisión del lead: content no expone loader para placement; assessment lee
 * los YAML validados (content:validate los valida) desde el disco. No se
 * copian ítems ni claves al código, a tests ni a logs: los datos son la fuente
 * versionada en `content/placement/`.
 *
 * Seguridad de datos: el `answer` (índice 0-based de la opción correcta) se
 * queda en servidor; la vista que se envía al cliente no lo incluye. Los
 * errores de validación nombran archivo y campo, nunca el contenido de un ítem.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type {
	PlacementContentGateway,
	PlacementPhaveContent,
	PlacementVocabularyContent
} from '../../../ports/assessment';

const VOCAB_FILE = 'vocab-yes-no.yaml';
const PHAVE_FILE = 'phave-recognition.yaml';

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
		sense: number;
		rank: number;
		band: number;
		context: string;
		options: string[];
		answer: number;
	}[];
}

function validationError(file: string, issues: readonly { path: PropertyKey[]; message: string }[]): Error {
	const first = issues[0];
	const where = first ? first.path.map(String).join('.') || '(raíz)' : '(desconocido)';
	return new Error(`content/placement/${file}: contenido inválido en ${where} (${issues.length} problema(s))`);
}

function duplicateCount(values: readonly string[]): number {
	return values.length - new Set(values).size;
}

function createLoader(contentDir: string): PlacementContentGateway {
	const vocabularyPath = path.join(contentDir, VOCAB_FILE);
	const phavePath = path.join(contentDir, PHAVE_FILE);

	async function readYaml(filePath: string, file: string): Promise<unknown> {
		let raw: string;
		try {
			raw = await readFile(filePath, 'utf8');
		} catch {
			// Sin ruta ni contenido de ítems en el mensaje.
			throw new Error(`content/placement/${file}: no se pudo leer el banco`);
		}
		try {
			return parse(raw);
		} catch {
			throw new Error(`content/placement/${file}: YAML inválido`);
		}
	}

	return {
		async loadVocabulary(): Promise<PlacementVocabularyContent> {
			const parsed = vocabularySchema.safeParse(await readYaml(vocabularyPath, VOCAB_FILE));
			if (!parsed.success) throw validationError(VOCAB_FILE, parsed.error.issues);

			const content = parsed.data as ParsedVocabularyContent;
			const allWords = [...content.bands.flatMap((band) => band.words), ...content.pseudowords];
			if (duplicateCount(allWords) > 0) {
				throw new Error(`content/placement/${VOCAB_FILE}: hay palabras repetidas en el banco`);
			}
			if (duplicateCount(content.pseudowords) > 0) {
				throw new Error(`content/placement/${VOCAB_FILE}: hay pseudopalabras repetidas`);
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
			const parsed = phaveSchema.safeParse(await readYaml(phavePath, PHAVE_FILE));
			if (!parsed.success) throw validationError(PHAVE_FILE, parsed.error.issues);

			const content = parsed.data as ParsedPhaveContent;
			const ids = content.items.map((item) => item.id);
			if (duplicateCount(ids) > 0) {
				throw new Error(`content/placement/${PHAVE_FILE}: hay ids de ítem repetidos`);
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
					`content/placement/${PHAVE_FILE}: se esperan 10 ítems de la banda 1 y 10 de la banda 2`
				);
			}

			return {
				version: content.version,
				items: content.items.map((item) => ({
					id: item.id,
					verb: item.verb,
					sense: item.sense,
					rank: item.rank,
					band: item.band,
					context: item.context,
					options: item.options,
					answer: item.answer
				}))
			};
		}
	};
}

/**
 * Gateway de contenido de placement. Por defecto lee `content/placement` desde
 * la raíz del proceso (`process.cwd()`); `contentDir` permite inyectar otra
 * ruta en tests. En la imagen de producción `content/` debe estar presente o
 * montada (ver nota de despliegue en el informe de H-106).
 */
export function createYamlPlacementContentGateway(options: { contentDir?: string } = {}): PlacementContentGateway {
	return createLoader(options.contentDir ?? path.resolve(process.cwd(), 'content', 'placement'));
}
