/**
 * Dominio puro de `content_releases` (ADR-033, modelo-datos §3.2/§4).
 *
 * Una release dice qué versión de `content/` está cargada. Las sesiones de
 * placement (H-104/H-106) guardan su `id` en `content_release_id`.
 *
 * El id por defecto es determinista: el último tag `docs-v*` del repo, y el
 * commit es el que apunta ese tag. Así toda la app y los scripts coinciden en
 * la misma release local sin leer `git` en tiempo de ejecución (si no hay git,
 * se usan las constantes de abajo, que corresponden a `docs-v0.8.41`).
 * Puede sobreescribirse con `CONTENT_RELEASE_ID` / `CONTENT_COMMIT_SHA`.
 * Ver `infrastructure/release-ref.ts`.
 */

export type ContentSummary = Record<string, number>;

export interface ContentRelease {
	id: string;
	commitSha: string;
	importedAt: Date;
	summary: ContentSummary;
}

export interface ContentReleaseInput {
	id?: string;
	commitSha?: string;
	summary?: ContentSummary;
	importedAt?: Date;
}

/** Release de contenido de referencia si no hay git ni variables de entorno. */
export const DEFAULT_CONTENT_RELEASE_ID = 'docs-v0.8.41';
export const DEFAULT_CONTENT_RELEASE_COMMIT = '26d631bc2d67f86dc5fdf6ca0a819fbc0af63d9d';

/** Orden estable de las claves de `summary` (conteos de content). */
export const CONTENT_SUMMARY_KEYS = [
	'reference_lists',
	'lexical_items',
	'lexical_senses',
	'frame_details',
	'grammar_structures',
	'grammar_patterns',
	'exam_parts',
	'subskills',
	'exam_items',
	'exam_item_subskills',
	'exam_item_targets',
	'encounter_cards'
] as const;

export type ContentSummaryKey = (typeof CONTENT_SUMMARY_KEYS)[number];

/** Valida el input de `ensure`: id/commitSha no vacíos si se pasan. */
export function normalizeContentReleaseInput(
	input: ContentReleaseInput | undefined
): ContentReleaseInput {
	const id = input?.id?.trim();
	const commitSha = input?.commitSha?.trim();
	return {
		id: id ? id : undefined,
		commitSha: commitSha ? commitSha : undefined,
		summary: input?.summary,
		importedAt: input?.importedAt
	};
}
