/**
 * H-502 · Planificar antes de escribir (`lectura-escritura.md` §4.1/§4.1.1).
 *
 * Content expone los **géneros y plantillas** de `content/writing/genres.yaml`
 * (párrafos con `function` y `guide`). No expone chunks ni C1:
 * - Chunks = marcos funcionales C-07 (`FunctionFrame`) del repertorio del
 *   alumno; la compatibilidad es `frame.use` + `frame.register` frente al
 *   género/registro (auth/planning); no hay campo chunk↔género en content.
 * - C1 = estructuras C-07 (`getContent().c07.catalog()`), con `register`;
 *   el registro efectivo de la plantilla y el filtro RN-25 son de auth.
 * - El registro efectivo de una plantilla se deriva de su id (`-informal` →
 *   `['informal']`, `-formal` → `['formal']`, si no `genre.register`); content
 *   no añade campo; expone `genre.register` y los ids de plantilla.
 * Sin BD, sin LLM, sin red; sin ítems/claves/PII.
 */
export const WRITING_PLAN_GENRES = [
	'essay',
	'email_letter',
	'proposal',
	'report',
	'review'
] as const;
export type WritingPlanGenreKey = (typeof WRITING_PLAN_GENRES)[number];

export const WRITING_PLAN_REGISTERS = ['formal', 'neutral', 'informal'] as const;
export type WritingPlanRegister = (typeof WRITING_PLAN_REGISTERS)[number];

export interface WritingPlanParagraph {
	function: string;
	guide: string;
}

export interface WritingPlanTemplate {
	id: string;
	label: string;
	paragraphs: WritingPlanParagraph[];
}

export interface WritingPlanGenre {
	genre: WritingPlanGenreKey;
	part: number;
	register: WritingPlanRegister[];
	templates: WritingPlanTemplate[];
}

export interface WritingPlanCatalog {
	version: string;
	status: string;
	genres: WritingPlanGenre[];
}

/** API de content para H-502 (auth consume solo `getContent()`). */
export interface WritingPlanDirectory {
	genres(): Promise<WritingPlanGenre[]>;
}
