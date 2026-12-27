/**
 * H-503 · Producción creativa semanal (`lectura-escritura.md` §4.2/§4.2.1,
 * CU-33, H-503). Dominio puro: sin BD, sin LLM, sin red.
 *
 * - `creative-task-v1`: consigna semanal a partir de un pasaje del capítulo
 *   (dato), género/reader/purpose/puntos, 180–220 palabras y chunks C-07
 *   obligatorios. Valida schema, `wordCount {180,220}`, **9-gramas normalizados**
 *   contra el pasaje (nunca >8 palabras seguidas) y PII; el pasaje no se
 *   incluye en la salida ni en reasons/logs.
 * - `chunk-use-v1`: confirma uso de los marcos obligatorios (good/easy/hard/
 *   absent). Valida todos los chunks exactamente una vez, ratings, feedback
 *   ≤240, ejemplo ≤160 y **no reescritura** (sin 5+ palabras seguidas del
 *   texto del alumno en feedback/ejemplo). No calcula due/lema/SRS ni escribe
 *   ReviewLog: eso es auth/planning.
 * - Chunks = marcos C-07 (`frame.lemma`, fallback `frame`); no PHaVE/C-08.
 * - Prompt y validadores son de content; la orquestación LLM, el ledger
 *   (`purpose='creative_task'|'chunk_use'`), reintentos y SRS son de auth.
 */
import { z } from 'zod';
import {
	WRITING_PLAN_GENRES,
	type WritingPlanGenre,
	type WritingPlanGenreKey
} from './writing-plan';

export const CREATIVE_TASK_SCHEMA_VERSION = 'creative-task-v1' as const;
export const CHUNK_USE_SCHEMA_VERSION = 'chunk-use-v1' as const;
export const CREATIVE_TASK_TEMPERATURE = 0.2;
export const CREATIVE_WORD_MIN = 180;
export const CREATIVE_WORD_MAX = 220;
export const CREATIVE_MAX_PASSAGE_REPEAT_WORDS = 8;
export const CREATIVE_CHUNK_FEEDBACK_MAX = 240;
export const CREATIVE_CHUNK_EXAMPLE_MAX = 160;
export const CREATIVE_MIN_REPEATED_WORDS = 5;

export interface CreativePromptContent {
	version: string;
	promptVersion: string;
	outputSchema: string;
	template: string;
}

export interface CreativeTaskOutput {
	taskText: string;
	reader: string;
	purpose: string;
	points: string[];
	wordCount: { min: 180; max: 220 };
}

export interface CreativeTaskRenderChunk {
	frame: string;
	lemma?: string;
	function?: string;
}

export interface CreativeTaskRenderInput {
	passage: string;
	genre: WritingPlanGenreKey;
	chunks: CreativeTaskRenderChunk[];
	reader?: string;
	purpose?: string;
	points?: string[];
	wordCount?: { min: number; max: number };
}

export interface CreativeTaskRenderedPrompt {
	prompt: string;
	promptVersion: string;
	outputSchemaVersion: typeof CREATIVE_TASK_SCHEMA_VERSION;
	temperature: number;
	genre: WritingPlanGenreKey;
}

export type CreativeTaskValidationResult =
	| { ok: true; output: CreativeTaskOutput }
	| { ok: false; reasons: string[] };

export interface ChunkUseChunk {
	chunkId: string;
	frame: string;
	lemma?: string;
	function?: string;
}

export type ChunkUseRating = 'good' | 'easy' | 'hard' | 'absent';
export interface ChunkUseResult {
	chunkId: string;
	rating: ChunkUseRating;
	feedback: string;
	example: string | null;
}

export interface ChunkUseOutput {
	results: ChunkUseResult[];
}

export interface ChunkUseRenderInput {
	learnerText: string;
	genre: WritingPlanGenreKey;
	chunks: ChunkUseChunk[];
}

export interface ChunkUseRenderedPrompt {
	prompt: string;
	promptVersion: string;
	outputSchemaVersion: typeof CHUNK_USE_SCHEMA_VERSION;
	temperature: number;
	genre: WritingPlanGenreKey;
}

export type ChunkUseValidationResult =
	| { ok: true; output: ChunkUseOutput }
	| { ok: false; reasons: string[] };

const creativeTaskSchema = z
	.strictObject({
		taskText: z.string().min(1).max(2000),
		reader: z.string().min(1).max(240),
		purpose: z.string().min(1).max(240),
		points: z.array(z.string().min(1).max(240)).min(1).max(6),
		wordCount: z.strictObject({ min: z.literal(180), max: z.literal(220) })
	})
	.strict();

const chunkUseResultSchema = z
	.strictObject({
		chunkId: z.string().min(1),
		rating: z.enum(['good', 'easy', 'hard', 'absent']),
		feedback: z.string().min(1).max(CREATIVE_CHUNK_FEEDBACK_MAX),
		example: z.union([z.string().min(1).max(CREATIVE_CHUNK_EXAMPLE_MAX), z.null()]).optional()
	})
	.strict();

const chunkUseSchema = z
	.strictObject({
		results: z.array(chunkUseResultSchema).min(1)
	})
	.strict();

function wordsOf(text: string): string[] {
	return (text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? []).slice();
}

/** 9-gramas normalizados (minúsculas, sin puntuación, espacios colapsados). */
function hasPassageNineGram(text: string, passage: string): boolean {
	const output = wordsOf(text);
	const source = wordsOf(passage);
	const size = CREATIVE_MAX_PASSAGE_REPEAT_WORDS + 1;
	if (output.length < size || source.length < size) return false;
	const sourceRuns = new Set<string>();
	for (let i = 0; i + size <= source.length; i += 1) {
		sourceRuns.add(source.slice(i, i + size).join(' '));
	}
	for (let i = 0; i + size <= output.length; i += 1) {
		if (sourceRuns.has(output.slice(i, i + size).join(' '))) return true;
	}
	return false;
}

function removeChunkWords(words: string[], chunkWords: readonly string[]): string[] {
	if (chunkWords.length === 0) return words;
	const result: string[] = [];
	for (let i = 0; i < words.length; ) {
		let matches = i + chunkWords.length <= words.length;
		if (matches) {
			for (let j = 0; j < chunkWords.length; j += 1) {
				if (words[i + j] !== chunkWords[j]) {
					matches = false;
					break;
				}
			}
		}
		if (matches) {
			i += chunkWords.length;
			continue;
		}
		result.push(words[i]);
		i += 1;
	}
	return result;
}

/** 5+ palabras seguidas del texto; se excluye el propio chunk (se permite usarlo/ejemplificarlo). */
function hasRepeatedFive(outputText: string, learnerText: string, chunkWords: readonly string[] = []): boolean {
	const output = removeChunkWords(wordsOf(outputText), chunkWords);
	const source = removeChunkWords(wordsOf(learnerText), chunkWords);
	if (output.length < CREATIVE_MIN_REPEATED_WORDS || source.length < CREATIVE_MIN_REPEATED_WORDS) {
		return false;
	}
	const sourceRuns = new Set<string>();
	for (let i = 0; i + CREATIVE_MIN_REPEATED_WORDS <= source.length; i += 1) {
		sourceRuns.add(source.slice(i, i + CREATIVE_MIN_REPEATED_WORDS).join(' '));
	}
	for (let i = 0; i + CREATIVE_MIN_REPEATED_WORDS <= output.length; i += 1) {
		if (sourceRuns.has(output.slice(i, i + CREATIVE_MIN_REPEATED_WORDS).join(' '))) return true;
	}
	return false;
}

function containsPii(text: string): boolean {
	return /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text) || /\+?\d[\d\s().-]{7,}\d/.test(text);
}

function isGenre(value: unknown): value is WritingPlanGenreKey {
	return typeof value === 'string' && (WRITING_PLAN_GENRES as readonly string[]).includes(value);
}

function cleanChunks(chunks: readonly ChunkUseChunk[]): { chunkId: string; frame: string; lemma: string; function: string }[] | null {
	if (chunks.length < 1 || chunks.length > 5) return null;
	const seen = new Set<string>();
	const cleaned: { chunkId: string; frame: string; lemma: string; function: string }[] = [];
	for (const chunk of chunks) {
		if (!chunk || typeof chunk !== 'object') return null;
		const chunkId = typeof chunk.chunkId === 'string' ? chunk.chunkId.trim() : '';
		const frame = typeof chunk.frame === 'string' ? chunk.frame.trim() : '';
		if (!chunkId || !frame || seen.has(chunkId)) return null;
		seen.add(chunkId);
		cleaned.push({
			chunkId,
			frame,
			lemma: typeof chunk.lemma === 'string' && chunk.lemma.trim() ? chunk.lemma.trim() : frame,
			function: typeof chunk.function === 'string' ? chunk.function.trim() : ''
		});
	}
	return cleaned;
}

/**
 * Valida la salida `creative-task-v1`: schema, `wordCount {180,220}`, 9-gramas
 * normalizados contra el pasaje (nunca >8 palabras seguidas) y sin PII. El
 * pasaje no se incluye en `reasons` (solo códigos/índices).
 */
export function validateCreativeTask(input: {
	output: unknown;
	passage: string;
}): CreativeTaskValidationResult {
	const reasons: string[] = [];
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	if (passage.trim().length === 0) reasons.push('passage: missing');
	const parsed = creativeTaskSchema.safeParse(input?.output);
	if (!parsed.success) {
		reasons.push(
			...new Set(
				parsed.error.issues.map(
					(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
				)
			)
		);
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	const data = parsed.data!;
	const texts = [data.taskText, data.reader, data.purpose, ...data.points];
	if (passage.trim().length > 0 && texts.some((text) => hasPassageNineGram(text, passage))) {
		reasons.push('passage_repetition');
	}
	if (texts.some((text) => containsPii(text))) reasons.push('pii_in_output');
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return {
		ok: true,
		output: {
			taskText: data.taskText.trim(),
			reader: data.reader.trim(),
			purpose: data.purpose.trim(),
			points: data.points.map((point) => point.trim()),
			wordCount: { min: 180, max: 220 }
		}
	};
}

/**
 * Valida `chunk-use-v1`: schema, todos los chunks obligatorios exactamente
 * una vez, ratings, feedback ≤240, ejemplo ≤160, sin PII y **sin reescritura**
 * (5+ palabras seguidas del texto del alumno en feedback/ejemplo).
 */
export function validateChunkUseOutput(input: {
	output: unknown;
	learnerText: string;
	chunks: readonly ChunkUseChunk[];
}): ChunkUseValidationResult {
	const reasons: string[] = [];
	const learnerText = typeof input?.learnerText === 'string' ? input.learnerText : '';
	if (learnerText.trim().length === 0) reasons.push('learner_text: missing');
	const rawChunks: unknown = input?.chunks;
	const cleanedChunks = Array.isArray(rawChunks) ? cleanChunks(rawChunks as readonly ChunkUseChunk[]) : null;
	if (!cleanedChunks) reasons.push('chunks: invalid');
	const parsed = chunkUseSchema.safeParse(input?.output);
	if (!parsed.success) {
		reasons.push(
			...new Set(
				parsed.error.issues.map(
					(issue) => `schema${issue.path.length > 0 ? `.${issue.path.join('.')}` : ''}`
				)
			)
		);
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	const data = parsed.data!;
	const expected = cleanedChunks!;
	const byId = new Map<string, (typeof data.results)[number]>();
	const unexpected = new Set<string>();
	for (const result of data.results) {
		if (byId.has(result.chunkId)) reasons.push(`results.${result.chunkId}: repeated`);
		else byId.set(result.chunkId, result);
		if (!expected.some((chunk) => chunk.chunkId === result.chunkId)) {
			unexpected.add(result.chunkId);
		}
	}
	for (const chunk of expected) {
		if (!byId.has(chunk.chunkId)) reasons.push(`results.${chunk.chunkId}: missing`);
	}
	for (const id of unexpected) reasons.push(`results.${id}: unexpected`);
	const results: ChunkUseResult[] = [];
	for (const chunk of expected) {
		const result = byId.get(chunk.chunkId);
		if (!result) continue;
		const example = result.example === undefined || result.example === null ? null : result.example.trim();
		if (example !== null && example.length === 0) {
			reasons.push(`results.${chunk.chunkId}.example: empty`);
		}
		const chunkWords = wordsOf(chunk.lemma || chunk.frame);
		if (hasRepeatedFive(result.feedback, learnerText, chunkWords)) {
			reasons.push(`results.${chunk.chunkId}: no_rewrite_5_words`);
		}
		if (example !== null && hasRepeatedFive(example, learnerText, chunkWords)) {
			reasons.push(`results.${chunk.chunkId}: no_rewrite_5_words`);
		}
		if (containsPii(result.feedback) || (example !== null && containsPii(example))) {
			reasons.push(`results.${chunk.chunkId}: pii_in_output`);
		}
		results.push({
			chunkId: chunk.chunkId,
			rating: result.rating,
			feedback: result.feedback.trim(),
			example: example === null ? null : example
		});
	}
	if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
	return { ok: true, output: { results } };
}

/**
 * Renderiza `creative-task-v1` (pasaje como dato; género/reader/purpose/
 * puntos; chunks C-07; 180–220). `reader`/`purpose`/`points` pueden venir de
 * auth; si faltan, se usan los del género/plantilla de `genres`. `chunks`
 * 1–5 (H-503 garantiza 3–5). `null` si la entrada no es válida.
 */
export function renderCreativeTaskPrompt(
	prompt: Pick<CreativePromptContent, 'template' | 'promptVersion'>,
	genres: readonly WritingPlanGenre[],
	input: CreativeTaskRenderInput
): CreativeTaskRenderedPrompt | null {
	const passage = typeof input?.passage === 'string' ? input.passage : '';
	if (passage.trim().length === 0) return null;
	if (!isGenre(input.genre)) return null;
	if (!Array.isArray(input.chunks) || input.chunks.length < 1 || input.chunks.length > 5) return null;
	const chunkLines: string[] = [];
	for (const chunk of input.chunks) {
		if (!chunk || typeof chunk !== 'object') return null;
		const frame = typeof chunk.frame === 'string' ? chunk.frame.trim() : '';
		if (!frame) return null;
		chunkLines.push(
			`- frame: ${frame}${chunk.lemma ? ` | lemma: ${chunk.lemma.trim()}` : ''}${chunk.function ? ` | function: ${chunk.function.trim()}` : ''}`
		);
	}
	const genre = genres.find((candidate) => candidate.genre === input.genre);
	if (!genre) return null;
	const reader = (typeof input.reader === 'string' ? input.reader.trim() : '') || (genre.templates[0]?.paragraphs[0]?.guide ?? '');
	const purpose = (typeof input.purpose === 'string' ? input.purpose.trim() : '') || (genre.templates[0]?.label ?? '');
	const points = Array.isArray(input.points) && input.points.length > 0
		? input.points.map((point) => (typeof point === 'string' ? point.trim() : '')).filter((point) => point.length > 0)
		: (genre.templates[0]?.paragraphs.map((paragraph) => paragraph.guide) ?? []);
	if (!reader || !purpose || points.length === 0 || points.length > 6) return null;
	const wordCount = input.wordCount ?? { min: CREATIVE_WORD_MIN, max: CREATIVE_WORD_MAX };
	if (wordCount.min !== CREATIVE_WORD_MIN || wordCount.max !== CREATIVE_WORD_MAX) return null;
	const values: Record<string, string> = {
		passage,
		genre: input.genre,
		reader,
		purpose,
		points: points.map((point, index) => `${index + 1}. ${point}`).join('\n'),
		word_count_min: String(CREATIVE_WORD_MIN),
		word_count_max: String(CREATIVE_WORD_MAX),
		chunks: chunkLines.join('\n')
	};
	const rendered = prompt.template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
	if (/\{\{\w+\}\}/.test(rendered)) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		outputSchemaVersion: CREATIVE_TASK_SCHEMA_VERSION,
		temperature: CREATIVE_TASK_TEMPERATURE,
		genre: input.genre
	};
}

/** Renderiza `chunk-use-v1` (texto como dato; género; chunks con frame/lemma). */
export function renderChunkUsePrompt(
	prompt: Pick<CreativePromptContent, 'template' | 'promptVersion'>,
	input: ChunkUseRenderInput
): ChunkUseRenderedPrompt | null {
	const learnerText = typeof input?.learnerText === 'string' ? input.learnerText : '';
	if (learnerText.trim().length === 0) return null;
	if (!isGenre(input.genre)) return null;
	const chunks = cleanChunks(input.chunks);
	if (!chunks) return null;
	if (chunks.some((chunk) => chunk.chunkId === '{{chunkId}}')) return null;
	const chunkLines = chunks.map(
		(chunk) =>
			`- chunkId: ${chunk.chunkId} | frame: ${chunk.frame} | lemma: ${chunk.lemma}${chunk.function ? ` | function: ${chunk.function}` : ''}`
	);
	const values: Record<string, string> = {
		learner_text: learnerText,
		genre: input.genre,
		chunks: chunkLines.join('\n')
	};
	const rendered = prompt.template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match
	);
	if (/\{\{\w+\}\}/.test(rendered)) return null;
	return {
		prompt: rendered,
		promptVersion: prompt.promptVersion,
		outputSchemaVersion: CHUNK_USE_SCHEMA_VERSION,
		temperature: CREATIVE_TASK_TEMPERATURE,
		genre: input.genre
	};
}
