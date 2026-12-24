/**
 * Fichas de práctica C-08 + contextos con hueco (H-203).
 *
 * Lee, en runtime, `content/phave/encounters/band-*.yaml` (fichas C-08) y
 * `content/practice/phave-practice.yaml` (contexto con hueco + forma
 * superficial por acepción), y los deja listos para `getContent().phave`.
 * La unión con `content.lexical_senses` (senseId) la hace el servicio.
 *
 * Seguridad de datos: los errores de carga nombran archivo y número de
 * problema, nunca el contenido de una ficha. La respuesta (`form`,
 * `acceptedLemmas`, `acceptedVerbs`, `practice.answer`) es material de servidor.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { phaveParticleMarker } from '../domain/phave';
import type {
	PracticeCardData,
	PracticeCardSource,
	PracticeGap
} from '../../../ports/content';

const cardSchema = z.object({
	id: z.string().min(1),
	form: z.string().min(1),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	definition: z.string().min(1),
	definition_list: z.string().min(1),
	usage_pct: z.number().nullable().optional(),
	example_context: z.string().min(1),
	example_other_register: z.string().min(1),
	now_you: z.object({
		sentence: z.string().min(1),
		gap: z.enum(['full', 'verb_only']),
		accepted_lemmas: z.array(z.string().min(1)).min(1)
	})
});

const bandFileSchema = z.object({ cards: z.array(cardSchema).min(1) });

const practiceItemSchema = z.object({
	verb: z.string().min(1),
	sense: z.number().int().min(1).max(4),
	rank: z.number().int().min(1).max(150),
	band: z.number().int().min(1).max(6),
	context: z.string().min(1),
	answer: z.string().min(1),
	gap: z.enum(['full', 'verb_only']),
	lemmas: z.array(z.string().min(1)).min(1),
	source: z.enum(['phave_example', 'now_you'])
});

const practiceFileSchema = z.object({ items: z.array(practiceItemSchema).min(1) });

type CardSeed = z.infer<typeof cardSchema>;
type PracticeItem = z.infer<typeof practiceItemSchema>;

export interface PracticeCardSourceOptions {
	/** Directorio con `band-*.yaml` (por defecto `content/phave/encounters`). */
	encountersDir?: string;
	/** Archivo de contextos con hueco (por defecto `content/practice/phave-practice.yaml`). */
	practiceFile?: string;
}

function parseYamlFile(filePath: string, label: string): unknown {
	let text: string;
	try {
		text = fs.readFileSync(filePath, 'utf8');
	} catch {
		throw new Error(`${label}: no se pudo leer el archivo`);
	}
	try {
		return YAML.parse(text);
	} catch {
		throw new Error(`${label}: YAML inválido`);
	}
}

function readCards(encountersDir: string): CardSeed[] {
	let files: string[];
	try {
		files = fs
			.readdirSync(encountersDir)
			.filter((entry) => /^band-\d+\.yaml$/.test(entry))
			.sort();
	} catch {
		throw new Error('content/phave/encounters: no se pudo leer el directorio de fichas');
	}
	if (files.length === 0) {
		throw new Error('content/phave/encounters: no hay archivos band-*.yaml');
	}
	const cards: CardSeed[] = [];
	for (const file of files) {
		const label = `content/phave/encounters/${file}`;
		const parsed = bandFileSchema.safeParse(parseYamlFile(path.join(encountersDir, file), label));
		if (!parsed.success) {
			throw new Error(`${label}: forma inesperada (${parsed.error.issues.length} problema(s))`);
		}
		cards.push(...parsed.data.cards);
	}
	return cards;
}

function readPractice(practiceFile: string): Map<string, PracticeItem> {
	const label = 'content/practice/phave-practice.yaml';
	const parsed = practiceFileSchema.safeParse(parseYamlFile(practiceFile, label));
	if (!parsed.success) {
		throw new Error(`${label}: forma inesperada (${parsed.error.issues.length} problema(s))`);
	}
	const byKey = new Map<string, PracticeItem>();
	for (const item of parsed.data.items) byKey.set(`${item.verb}#${item.sense}`, item);
	return byKey;
}

/** Texto normalizado de una definición sencilla para detectar definiciones compartidas. */
function normalizeDefinition(value: string): string {
	return value
		.toLowerCase()
		.replace(/\([^)]*\)/g, ' ')
		.replace(/[^a-z0-9 ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Respuestas aceptadas de "Write it from the definition": el verbo base, la
 * forma con la partícula que marque la definición `(+ X)` y los verbos de otras
 * fichas con la misma definición sencilla (p. ej. hold on / hang on).
 */
function deriveAcceptedVerbs(cards: readonly CardSeed[]): Map<string, string[]> {
	const byDefinition = new Map<string, CardSeed[]>();
	for (const card of cards) {
		const key = normalizeDefinition(card.definition);
		const list = byDefinition.get(key) ?? [];
		list.push(card);
		byDefinition.set(key, list);
	}
	const result = new Map<string, string[]>();
	for (const card of cards) {
		const answers = new Set<string>([card.form]);
		const marker = phaveParticleMarker(card.definition);
		if (marker) answers.add(`${card.form} ${marker}`);
		for (const sibling of byDefinition.get(normalizeDefinition(card.definition)) ?? []) {
			answers.add(sibling.form);
		}
		result.set(`${card.form}#${card.sense}`, [...answers]);
	}
	return result;
}

export function createPracticeCardSource(
	options: PracticeCardSourceOptions = {}
): PracticeCardSource {
	const encountersDir =
		options.encountersDir ?? path.resolve(process.cwd(), 'content', 'phave', 'encounters');
	const practiceFile =
		options.practiceFile ??
		path.resolve(process.cwd(), 'content', 'practice', 'phave-practice.yaml');

	let cache: PracticeCardData[] | null = null;

	return {
		async listCards(): Promise<PracticeCardData[]> {
			if (cache) return cache;
			const cards = readCards(encountersDir);
			const practiceByKey = readPractice(practiceFile);
			const acceptedByKey = deriveAcceptedVerbs(cards);
			const missing = cards.filter(
				(card) => !practiceByKey.has(`${card.form}#${card.sense}`)
			).length;
			if (missing > 0) {
				throw new Error(
					`content/practice/phave-practice.yaml: faltan ${missing} entrada(s) de práctica`
				);
			}
			const result: PracticeCardData[] = cards
				.map((card) => {
					const key = `${card.form}#${card.sense}`;
					const practice = practiceByKey.get(key) as PracticeItem;
					const gap: PracticeGap = {
						sentence: practice.context,
						answer: practice.answer,
						gap: practice.gap,
						lemmas: practice.lemmas,
						source: practice.source
					};
					return {
						cardId: card.id,
						rank: card.rank,
						sense: card.sense,
						band: card.band,
						form: card.form,
						definition: card.definition,
						definitionList: card.definition_list,
						usagePct: card.usage_pct ?? null,
						exampleContext: card.example_context,
						exampleOtherRegister: card.example_other_register,
						nowYou: {
							sentence: card.now_you.sentence,
							gap: card.now_you.gap,
							acceptedLemmas: card.now_you.accepted_lemmas
						},
						acceptedVerbs: acceptedByKey.get(key) ?? [card.form],
						practice: gap
					};
				})
				.sort((a, b) => a.rank - b.rank || a.sense - b.sense);
			cache = result;
			return result;
		}
	};
}
