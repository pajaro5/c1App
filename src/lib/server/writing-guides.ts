/**
 * H-315 · guía de escritura y andamiaje (ajustes-pruebas-r2.md §7; CU-15b/CU-33).
 *
 * Solo práctica: `/app/writing/plan` (H-502) y `/app/writing/creative` (H-503).
 * Nunca en la evaluación inicial (H-402) ni en `/app/writing` (H-411).
 *
 * - La guía sale de `content/writing/guides.yaml` (texto fijo de Claude,
 *   ejemplo sobre otro tema) y de los párrafos/reader/purpose de
 *   `content/writing/genres.yaml`; no se genera con IA.
 * - El nivel de andamiaje se deriva de las evaluaciones de escritura de
 *   práctica (H-411 y H-503), excluyendo la evaluación inicial (placement):
 *   full → partial con 2 textos seguidos Organisation ≥3; partial → none con
 *   2 textos seguidos ≥4. Sin migración.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { pool } from './db/client';
import { deriveScaffoldingLevel, type ScaffoldingLevel } from '$lib/shared/writing-scaffolding';
import type {
	WritingGuideExampleParagraph,
	WritingGuideTemplate,
	WritingGuideView
} from '$lib/client/writing-guide';

interface RawGuideTemplate {
	task?: unknown;
	example?: unknown;
	starters?: unknown;
}
interface RawGuideGenre {
	what?: unknown;
	templates?: Record<string, RawGuideTemplate>;
}
interface RawGuidesCatalog {
	genres?: Record<string, RawGuideGenre>;
}

interface RawGenreTemplate {
	id?: unknown;
	label?: unknown;
	paragraphs?: Array<{ function?: unknown; guide?: unknown }>;
}
interface RawGenre {
	reader?: unknown;
	purpose?: unknown;
	templates?: RawGenreTemplate[];
}
interface RawGenresCatalog {
	genres?: Record<string, RawGenre>;
}

let cached: RawGuidesCatalog | null = null;
let cachedGenres: RawGenresCatalog | null = null;

function loadGuidesCatalog(): RawGuidesCatalog {
	if (cached) return cached;
	const file = path.join(process.cwd(), 'content', 'writing', 'guides.yaml');
	const raw = fs.readFileSync(file, 'utf8');
	const parsed = YAML.parse(raw) as unknown;
	cached = parsed && typeof parsed === 'object' ? parsed : {};
	return cached;
}

function loadGenresCatalog(): RawGenresCatalog {
	if (cachedGenres) return cachedGenres;
	const file = path.join(process.cwd(), 'content', 'writing', 'genres.yaml');
	const raw = fs.readFileSync(file, 'utf8');
	const parsed = YAML.parse(raw) as unknown;
	cachedGenres = parsed && typeof parsed === 'object' ? parsed : {};
	return cachedGenres;
}

function text(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

function rawTemplate(genre: string, templateId: string): RawGuideTemplate | null {
	const templates = loadGuidesCatalog().genres?.[genre]?.templates;
	if (!templates) return null;
	return templates[templateId] ?? Object.values(templates)[0] ?? null;
}

function guideWhat(genre: string): string {
	return text(loadGuidesCatalog().genres?.[genre]?.what);
}

function exampleOf(raw: RawGuideTemplate | null): WritingGuideExampleParagraph[] {
	if (!raw || !Array.isArray(raw.example)) return [];
	return raw.example
		.map((entry) => {
			const obj = entry as { function?: unknown; text?: unknown };
			return { function: text(obj.function), text: text(obj.text) };
		})
		.filter((entry) => entry.function.length > 0 && entry.text.length > 0);
}

function starterOf(raw: RawGuideTemplate | null, fn: string): string | null {
	const starters = raw?.starters;
	if (!starters || typeof starters !== 'object') return null;
	return text((starters as Record<string, unknown>)[fn]) || null;
}

/**
 * Nivel actual: evaluaciones de escritura de práctica (H-411 y H-503) en orden
 * cronológico; se excluyen las de la evaluación inicial (placement block 3).
 * Solo las completas/parciales con banda de Organisation cuentan como texto.
 */
export async function getScaffoldingLevel(learnerId: string): Promise<ScaffoldingLevel> {
	const rows = await pool.query<{ organisation: string | null }>(
		`select e.bands->>'organisation' as organisation
		   from assessment.evaluations e
		  where e.learner_id=$1
		    and e.kind='writing'
		    and e.status in ('completed','partial')
		    and not exists (
		      select 1 from assessment.placement_sessions ps
		       where ps.learner_id=$1 and ps.block=3
		         and ps.result->'writing'->>'evaluationId' = e.id::text
		    )
		  order by coalesce(e.completed_at, e.created_at) asc, e.id asc`,
		[learnerId]
	);
	const bands = rows.rows.map((row) => {
		const value = row.organisation === null ? null : Number(row.organisation);
		return value !== null && Number.isFinite(value) ? value : null;
	});
	return deriveScaffoldingLevel(bands);
}

function buildTemplates(genre: string, level: ScaffoldingLevel): WritingGuideTemplate[] {
	const rawGenre = loadGenresCatalog().genres?.[genre] ?? {};
	const templates = Array.isArray(rawGenre.templates) ? rawGenre.templates : [];
	return templates
		.map((template) => {
			const id = text(template.id);
			if (!id) return null;
			const raw = rawTemplate(genre, id);
			const rawParagraphs = Array.isArray(template.paragraphs) ? template.paragraphs : [];
			const paragraphs = rawParagraphs
				.map((paragraph, index) => {
					const fn = text(paragraph.function);
					if (!fn) return null;
					const isEdge = index === 0 || index === rawParagraphs.length - 1;
					const allowed = level === 'full' || (level === 'partial' && isEdge);
					return {
						function: fn,
						guide: text(paragraph.guide),
						starter: allowed ? starterOf(raw, fn) : null
					};
				})
				.filter((entry): entry is WritingGuideTemplate['paragraphs'][number] => entry !== null);
			return {
				id,
				label: text(template.label) || id,
				task: text(raw?.task),
				example: exampleOf(raw),
				paragraphs
			};
		})
		.filter((entry): entry is WritingGuideTemplate => entry !== null);
}

/** Guía + andamiaje para un género (plan y creative). Nunca LLM. */
export async function getWritingScaffolding(
	learnerId: string,
	genre: string
): Promise<WritingGuideView | null> {
	const rawGenre = loadGenresCatalog().genres?.[genre];
	if (!rawGenre) return null;
	const level = await getScaffoldingLevel(learnerId);
	return {
		genre,
		what: guideWhat(genre),
		reader: text(rawGenre.reader),
		purpose: text(rawGenre.purpose),
		level,
		templates: buildTemplates(genre, level)
	};
}
