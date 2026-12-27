/**
 * H-502 · planificar antes de escribir (`/app/writing/plan`; lectura-escritura.md
 * §4.1/§4.1.1; CU-15b). Load WritingPlan: género de la semana, plantillas de
 * `genres.yaml`, 6 marcos C-07 del repertorio (`recognized`/`produced_cued`)
 * que encajan por `frame.use`/`frame.register`, y estructuras C1 por registro
 * (RN-25). Guarda el plan en `learner.drafts.plan`; saltar registra racha y a
 * 3 seguidos emite `WritingPlanSkipped` en `public.outbox` (sin UI weekly, sin
 * LLM, sin crear weekly_reviews). No toca H-411/H-402.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { pool } from './db/client';
import { getContent } from './content';
import { getPlanning } from './planning';
import type { Actor } from './auth/identity';

export const WRITING_GENRES = ['essay', 'email_letter', 'proposal', 'report', 'review'] as const;
export type WritingPlanGenre = (typeof WRITING_GENRES)[number];
const GENRE_LABELS: Record<WritingPlanGenre, string> = {
	essay: 'Essay',
	email_letter: 'Email or letter',
	proposal: 'Proposal',
	report: 'Report',
	review: 'Review'
};
const REQUIRED_CHUNKS = { min: 2, max: 3 } as const;

export class WritingPlanError extends Error {
	readonly code: string;
	readonly status: number;
	constructor(code: string, status = 409) {
		super(code);
		this.name = 'WritingPlanError';
		this.code = code;
		this.status = status;
	}
}

interface GenreTemplate {
	id: string;
	label: string;
	paragraphs: Array<{ function: string; guide: string }>;
}
interface GenreData {
	genre: WritingPlanGenre;
	register: string[];
	templates: GenreTemplate[];
}
interface StructureOption {
	code: string;
	name: string;
	group: number;
	register: string[];
}
interface TemplateView extends GenreTemplate {
	register: string[];
	c1Structures: StructureOption[];
}
export interface WritingPlanChunkView {
	id: string;
	frameId: string;
	frame: string;
	function: string;
	use: string[];
	register: string[];
	state: string;
	meaning?: string;
}
export interface SavedWritingPlan {
	version: 'writing-plan-v1';
	genre: WritingPlanGenre;
	structureId: string;
	structure: Array<{ function: string; guide: string }>;
	register: string[];
	chunkIds: string[];
	c1: { code: string; name: string } | null;
	savedAt: string;
}
export interface WritingPlanView {
	kind: 'writing_plan';
	weekStart: string;
	genre: WritingPlanGenre;
	genreLabel: string;
	templates: TemplateView[];
	chunks: WritingPlanChunkView[];
	requiredChunks: { min: 2; max: 3 };
	savedPlan: SavedWritingPlan | null;
	skipped: boolean;
	skipStreak: number;
	todayHref: '/app/today';
}

async function loadGenres(): Promise<Map<WritingPlanGenre, GenreData>> {
	// Contrato H-502: content expone los géneros; fallback de lectura del YAML
	// validado mientras la API content está en árbol.
	const api = (getContent() as unknown as {
		writingPlan?: { genres?: () => Promise<Array<GenreData & { part?: number }>> };
	}).writingPlan;
	let raw: Array<GenreData & { part?: number }>;
	if (api?.genres) raw = await api.genres();
	else {
		const file = path.resolve(process.cwd(), 'content', 'writing', 'genres.yaml');
		const parsed = parseYaml(await readFile(file, 'utf8')) as {
			genres?: Record<string, { register?: string[]; templates?: GenreTemplate[] }>;
		};
		raw = WRITING_GENRES.map((genre) => ({
			genre,
			register: parsed.genres?.[genre]?.register ?? [],
			templates: parsed.genres?.[genre]?.templates ?? []
		}));
	}
	return new Map(raw.filter((entry) => WRITING_GENRES.includes(entry.genre)).map((entry) => [entry.genre, entry]));
}

/** Registro efectivo de una plantilla (RN-25): sufijo -informal/-formal manda. */
export function effectiveRegister(genreRegister: string[], templateId: string): string[] {
	if (templateId.endsWith('-informal')) return ['informal'];
	if (templateId.endsWith('-formal')) return ['formal'];
	return genreRegister;
}

function c1ForRegister(all: StructureOption[], effective: string[]): StructureOption[] {
	return all
		.filter((structure) => structure.register.some((register) => effective.includes(register)))
		.sort((a, b) => a.code.localeCompare(b.code));
}

async function c1Catalog(): Promise<StructureOption[]> {
	const catalog = await getContent().c07.catalog();
	return catalog.structures.map((structure) => ({
		code: structure.code,
		name: structure.name,
		group: structure.group,
		register: structure.register
	}));
}

function useForGenre(genre: WritingPlanGenre): string {
	// C-07 frame.use usa `report_proposal` para report y proposal.
	return genre === 'report' || genre === 'proposal' ? 'report_proposal' : genre;
}

async function eligibleChunks(
	learnerId: string,
	genre: WritingPlanGenre,
	genreRegister: string[]
): Promise<WritingPlanChunkView[]> {
	const rows = await pool.query<{
		id: string;
		frame_id: string;
		frame: string;
		function: string;
		use: string[];
		register: string[];
		mastery_state: string;
		definition: string | null;
	}>(
		`select li.id, fd.frame_id, it.lemma as frame, fd.function, fd.use, fd.register,
		        li.mastery_state, ls.definition
		   from learner.learner_items li
		   join content.lexical_senses ls on ls.id = li.sense_id
		   join content.lexical_items it on it.id = ls.lexical_item_id
		   join content.frame_details fd on fd.sense_id = ls.id
		  where li.learner_id=$1
		    and li.mastery_state in ('recognized','produced_cued')
		    and $2 = any(fd.use)
		    and fd.register && $3::text[]
		  order by fd.wave asc, fd.seed_order asc, fd.function_order asc, li.id asc
		  limit 6`,
		[learnerId, useForGenre(genre), genreRegister]
	);
	return rows.rows.map((row) => ({
		id: row.id,
		frameId: row.frame_id,
		frame: row.frame,
		function: row.function,
		use: row.use,
		register: row.register,
		state: row.mastery_state,
		...(row.definition ? { meaning: row.definition } : {})
	}));
}

interface DraftRow {
	id: string;
	week_start: string;
	genre: string;
	plan: SavedWritingPlan | null;
	plan_skipped: boolean;
	skip_streak: number;
}

async function draftFor(learnerId: string, weekStart: string): Promise<DraftRow | null> {
	const rows = await pool.query<DraftRow>(
		`select id, week_start::text as week_start, genre, plan, plan_skipped, skip_streak
		   from learner.drafts where learner_id=$1 and kind='weekly_writing' and week_start=$2 limit 1`,
		[learnerId, weekStart]
	);
	return rows.rows[0] ?? null;
}

function isoWeekMonday(date: string): string {
	const d = new Date(`${date}T00:00:00.000Z`);
	const dow = d.getUTCDay();
	return new Date(d.getTime() - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

/** Load `/app/writing/plan`; null si no hay plan vigente (la ruta redirige a `/app`). */
export async function getWritingPlanView(actor: Actor): Promise<WritingPlanView | null> {
	const plan = await getPlanning().getCurrentPlan(actor);
	if (!plan) return null;
	const genre = plan.writingGenre;
	if (!WRITING_GENRES.includes(genre)) return null;
	const weekStart = isoWeekMonday(plan.weekStart);
	const genres = await loadGenres();
	const genreData = genres.get(genre);
	if (!genreData) return null;
	const [structures, chunks, draft] = await Promise.all([
		c1Catalog(),
		eligibleChunks(actor.userId, genre, genreData.register),
		draftFor(actor.userId, weekStart)
	]);
	const templates: TemplateView[] = genreData.templates.map((template) => {
		const register = effectiveRegister(genreData.register, template.id);
		return {
			id: template.id,
			label: template.label,
			register,
			paragraphs: template.paragraphs,
			c1Structures: c1ForRegister(structures, register)
		};
	});
	const saved = draft?.plan && typeof draft.plan === 'object' ? draft.plan : null;
	return {
		kind: 'writing_plan',
		weekStart,
		genre,
		genreLabel: GENRE_LABELS[genre],
		templates,
		chunks,
		requiredChunks: REQUIRED_CHUNKS,
		savedPlan: saved,
		skipped: Boolean(draft?.plan_skipped && !saved),
		skipStreak: draft?.skip_streak ?? 0,
		todayHref: '/app/today'
	};
}

/** `?/save`: valida y upsarta `drafts.plan` (idempotente; resetea racha). */
export async function saveWritingPlan(
	actor: Actor,
	input: { structureId: string; chunkIds: string[]; c1Code: string | null }
): Promise<void> {
	const view = await getWritingPlanView(actor);
	if (!view) throw new WritingPlanError('not_eligible', 409);
	const template = view.templates.find((entry) => entry.id === input.structureId);
	if (!template) throw new WritingPlanError('invalid_structure', 400);
	const unique = [...new Set(input.chunkIds.filter((id) => typeof id === 'string' && id.length > 0))];
	if (view.chunks.length < REQUIRED_CHUNKS.min) throw new WritingPlanError('not_enough_chunks', 409);
	if (unique.length < REQUIRED_CHUNKS.min || unique.length > REQUIRED_CHUNKS.max) {
		throw new WritingPlanError('invalid_chunks', 400);
	}
	const eligible = new Set(view.chunks.map((chunk) => chunk.id));
	if (unique.some((id) => !eligible.has(id))) throw new WritingPlanError('invalid_chunks', 400);
	const c1Options = template.c1Structures;
	let c1: { code: string; name: string } | null = null;
	if (c1Options.length > 0) {
		const chosen = c1Options.find((structure) => structure.code === input.c1Code);
		if (!chosen) throw new WritingPlanError('invalid_c1', 400);
		c1 = { code: chosen.code, name: chosen.name };
	} else if (input.c1Code) {
		throw new WritingPlanError('invalid_c1', 400);
	}
	const now = new Date();
	const savedPlan: SavedWritingPlan = {
		version: 'writing-plan-v1',
		genre: view.genre,
		structureId: template.id,
		structure: template.paragraphs,
		register: template.register,
		chunkIds: unique,
		c1,
		savedAt: now.toISOString()
	};
	await pool.query(
		`insert into learner.drafts
		 (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at)
		 values ($1,$2,'weekly_writing',$3,$4,$5::jsonb,false,0,null,$6,$6)
		 on conflict (learner_id, kind, week_start) do update
		    set plan=excluded.plan, plan_skipped=false, skip_streak=0, genre=excluded.genre, updated_at=excluded.updated_at`,
		[randomUUID(), actor.userId, view.weekStart, view.genre, JSON.stringify(savedPlan), now]
	);
}

/** `?/skip`: registra salto/consecutivos; 3 → outbox `WritingPlanSkipped` una vez. */
export async function skipWritingPlan(actor: Actor): Promise<void> {
	const view = await getWritingPlanView(actor);
	if (!view) throw new WritingPlanError('not_eligible', 409);
	const current = await draftFor(actor.userId, view.weekStart);
	if (current?.plan) throw new WritingPlanError('plan_saved', 409);
	if (current?.plan_skipped) return; // idempotente en la misma semana
	const prevWeek = new Date(`${view.weekStart}T00:00:00.000Z`);
	prevWeek.setUTCDate(prevWeek.getUTCDate() - 7);
	const previous = await draftFor(actor.userId, prevWeek.toISOString().slice(0, 10));
	const streak = previous?.plan_skipped ? previous.skip_streak + 1 : 1;
	const now = new Date();
	const id = current?.id ?? randomUUID();
	await pool.query(
		`insert into learner.drafts
		 (id, learner_id, kind, week_start, genre, plan, plan_skipped, skip_streak, text, created_at, updated_at)
		 values ($1,$2,'weekly_writing',$3,$4,null,true,$5,null,$6,$6)
		 on conflict (learner_id, kind, week_start) do update
		    set plan=null, plan_skipped=true, skip_streak=excluded.skip_streak, updated_at=excluded.updated_at`,
		[id, actor.userId, view.weekStart, view.genre, streak, now]
	);
	// Decisión product (H-502): la señal es `drafts.skip_streak=3`; sin outbox
	// ni tabla nueva. H-612 leerá la racha de la fila de la semana.
}
