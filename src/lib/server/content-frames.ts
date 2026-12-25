/**
 * H-305 · Adaptador app-root content→planning para C-07 (`getContent().c07`):
 * catálogo de marcos/estructuras y detección determinista en el pasaje del
 * dueño. Content es la fuente; planning/auth no leen `content.*`.
 *
 * El adaptador es estructural y tolera que content aún no exponga `c07`
 * (devuelve null → H-305 deshabilitado sin romper H-204/H-207). No hay LLM ni
 * salida del pasaje a terceros (ADR-010); `detectInChapter` valida pertenencia.
 */
import type {
	PlanningC07Catalog,
	PlanningC07Frame,
	PlanningC07Structure,
	PlanningDetectedFrame,
	PlanningFramesGateway
} from './ports/planning';
import { getContent } from './content';

type RawRecord = Record<string, unknown>;

function record(value: unknown): RawRecord {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as RawRecord) : {};
}

function text(value: unknown, fallback = ''): string {
	return typeof value === 'string' ? value : fallback;
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function int(value: unknown, fallback = 0): number {
	return Number.isInteger(value) ? (value as number) : fallback;
}

function waveOf(value: unknown): 1 | 2 {
	return value === 2 ? 2 : 1;
}

function groupOf(value: unknown): 1 | 2 | 3 | 4 {
	return value === 1 || value === 2 || value === 3 || value === 4 ? value : 1;
}

function mapFrame(raw: unknown): PlanningC07Frame {
	const entry = record(raw);
	return {
		frameId: text(entry.frameId ?? entry.frame_id),
		itemId: text(entry.itemId ?? entry.item_id),
		senseId: text(entry.senseId ?? entry.sense_id),
		functionId: text(entry.functionId ?? entry.function_id ?? entry.function),
		functionLabel: text(entry.functionLabel ?? entry.function_label),
		functionOrder: int(entry.functionOrder ?? entry.function_order),
		seedOrder: int(entry.seedOrder ?? entry.seed_order),
		wave: waveOf(entry.wave),
		use: stringList(entry.use),
		register: stringList(entry.register),
		example: text(entry.example),
		detect: typeof entry.detect === 'string' ? entry.detect : null,
		structureCode:
			typeof (entry.structureCode ?? entry.structure_code) === 'string'
				? text(entry.structureCode ?? entry.structure_code)
				: null,
		label: text(entry.label ?? entry.frame ?? entry.lemma ?? entry.text)
	};
}

function mapStructure(raw: unknown): PlanningC07Structure {
	const entry = record(raw);
	return {
		structureId: text(entry.structureId ?? entry.structure_id ?? entry.id),
		code: text(entry.code),
		name: text(entry.name),
		group: groupOf(entry.group ?? entry.groupNo ?? entry.group_no),
		seedOrder: int(entry.seedOrder ?? entry.seed_order),
		layer: entry.layer === 'cohesion' ? 'cohesion' : null,
		checkMode: entry.checkMode === 'llm' || entry.check_mode === 'llm' ? 'llm' : null,
		patternId:
			typeof (entry.patternId ?? entry.pattern_id) === 'string'
				? text(entry.patternId ?? entry.pattern_id)
				: null,
		detect: typeof entry.detect === 'string' ? entry.detect : null,
		frames: stringList(entry.frames),
		register: stringList(entry.register),
		cefrLevel: text(entry.cefrLevel ?? entry.cefr_level),
		examples: stringList(entry.examples),
		alsoIn: stringList(entry.alsoIn ?? entry.also_in),
		commonError: text(entry.commonError ?? entry.common_error)
	};
}

export function mapC07Catalog(raw: unknown): PlanningC07Catalog {
	const entry = record(raw);
	return {
		frames: Array.isArray(entry.frames) ? entry.frames.map(mapFrame) : [],
		structures: Array.isArray(entry.structures) ? entry.structures.map(mapStructure) : []
	};
}

export function mapDetectedFrames(raw: unknown): PlanningDetectedFrame[] {
	if (!Array.isArray(raw)) return [];
	return raw.map((value) => {
		const entry = record(value);
		const match = record(entry.match);
		const phrase = text(entry.phrase);
		return {
			frameId: text(entry.frameId ?? entry.frame_id),
			itemId: text(entry.itemId ?? entry.item_id),
			senseId: text(entry.senseId ?? entry.sense_id),
			functionId: text(entry.functionId ?? entry.function_id ?? entry.function),
			functionLabel: text(entry.functionLabel ?? entry.function_label),
			functionOrder: int(entry.functionOrder ?? entry.function_order),
			seedOrder: int(entry.seedOrder ?? entry.seed_order),
			wave: waveOf(entry.wave),
			phrase,
			match: { start: int(match.start), end: int(match.end) },
			matchedText: text(entry.matchedText ?? entry.matched_text)
		};
	});
}

interface ContentC07Api {
	catalog?: () => Promise<unknown>;
	detectInChapter?: (learnerId: string, chapterId: string) => Promise<unknown>;
}

/** Gateway C-07 o null si content no expone `c07` todavía. */
export function getContentFramesGateway(): PlanningFramesGateway | null {
	const content = getContent() as unknown as { c07?: ContentC07Api };
	const api = content.c07;
	if (!api || typeof api.catalog !== 'function' || typeof api.detectInChapter !== 'function') {
		return null;
	}
	return {
		async catalog() {
			return mapC07Catalog(await api.catalog!());
		},
		async detectInChapter(learnerId, chapterId) {
			const detected = await api.detectInChapter!(learnerId, chapterId);
			return detected === null || detected === undefined ? null : mapDetectedFrames(detected);
		}
	};
}
