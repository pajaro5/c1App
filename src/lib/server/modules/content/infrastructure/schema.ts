/**
 * Esquema `content` (docs/specs/ontologia.md, docs/arquitectura.md §7,
 * docs/specs/modelo-datos.md §3.2). Dueño: módulo content.
 *
 * Notas de implementación:
 * - H-002 prohíbe que un módulo importe el `schema.ts` de otro, así que la FK
 *   `lexical_senses.learnability_set_by -> identity.users(id)` no se declara
 *   aquí con `.references`: vive solo en la migración `drizzle/0001_content.sql`
 *   (documento: modelo-datos §2 admite FK entre esquemas solo hacia
 *   `identity.users` y `content`).
 * - `frame_details` sigue `docs/specs/ontologia.md` §1.2 (C-07, RN-93/RN-95):
 *   `use` y `wave` obligatorios; sustituyen al `genres` del extracto antiguo
 *   de arquitectura §7.
 * - `exam_items.pool` y `content_releases` vienen de modelo-datos §3.2.
 * - El importador de PHaVE vive en `infrastructure/phave.ts`; la release se
 *   registra con `infrastructure/releases.ts`.
 */
import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	numeric,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

export const contentSchema = pgSchema('content');

/** Listas de referencia importadas (p. ej. PHaVE). `citation`/`version` cumplen RN-27. */
export const referenceLists = contentSchema.table('reference_lists', {
	id: text('id').primaryKey(),
	title: text('title').notNull(),
	citation: text('citation').notNull(),
	version: text('version').notNull(),
	importedAt: timestamp('imported_at', { withTimezone: true }).notNull()
});

export const LEXICAL_KINDS = ['word', 'chunk', 'phrasal_verb', 'frame'] as const;
export const LEARNABILITIES = ['directional', 'aspectual', 'idiomatic'] as const;

/** Forma de la que cuelgan las acepciones (ADR-014). Único por `(lemma, kind)`. */
export const lexicalItems = contentSchema.table(
	'lexical_items',
	{
		id: uuid('id').primaryKey(),
		lemma: text('lemma').notNull(),
		kind: text('kind').notNull(),
		pos: text('pos'),
		/**
		 * H-303: `list` = núcleo/importado (PHaVE, listas, C-05…); `capture` =
		 * acepción runtime creada al confirmar `high_value` una captura no-PHaVE.
		 * Solo `list` cuenta como núcleo en reglas 1/2(ii); las runtime se
		 * reutilizan en §4.2 pero no dan `core_list`/`useful_chunk` por existir.
		 */
		origin: text('origin').notNull().default('list')
	},
	(t) => [
		uniqueIndex('lexical_items_lemma_kind_unique').on(t.lemma, t.kind),
		check(
			'lexical_items_kind_check',
			sql`${t.kind} in ('word','chunk','phrasal_verb','frame')`
		),
		check('lexical_items_origin_check', sql`${t.origin} in ('list','capture')`)
	]
);

/**
 * Acepción: lo que programa el SRS. `learnability` entra nula al importar y la
 * asigna la regla (RN-55, H-614): autor `system` (sin usuario; `set_by` null,
 * `learnability_author_kind='system'`) o el admin (`set_by` UUID,
 * `learnability_author_kind='admin'`). La FK de `learnability_set_by` a `identity.users`
 * está en la migración (ver nota de cabecera).
 */
export const lexicalSenses = contentSchema.table(
	'lexical_senses',
	{
		id: uuid('id').primaryKey(),
		lexicalItemId: uuid('lexical_item_id')
			.notNull()
			.references(() => lexicalItems.id),
		definition: text('definition').notNull(),
		example: text('example'),
		usagePct: numeric('usage_pct', { precision: 5, scale: 2 }),
		learnability: text('learnability'),
		learnabilitySetBy: uuid('learnability_set_by'),
		// H-614: 'system' (regla) o 'admin' (curador); null = legado/sin learnability.
		learnabilityAuthorKind: text('learnability_author_kind'),
		learnabilitySetAt: timestamp('learnability_set_at', { withTimezone: true }),
		learnabilityReason: text('learnability_reason'),
		formalEquivalent: text('formal_equivalent'),
		sourceListId: text('source_list_id').references(() => referenceLists.id),
		sourceRank: integer('source_rank'),
		sourceSenseNo: integer('source_sense_no')
	},
	(t) => [
		// Idempotencia de la importación: una fila por (lista, rank, acepción).
		uniqueIndex('lexical_senses_source_unique')
			.on(t.sourceListId, t.sourceRank, t.sourceSenseNo)
			.where(sql`${t.sourceListId} is not null`),
		index('lexical_senses_item').on(t.lexicalItemId),
		check(
			'lexical_senses_learnability_check',
			sql`${t.learnability} in ('directional','aspectual','idiomatic')`
		),
		check(
			'lexical_senses_learnability_author_kind_check',
			sql`${t.learnabilityAuthorKind} is null or ${t.learnabilityAuthorKind} in ('system','admin')`
		),
		// H-614: admin/así autor con set_by; system con set_by null; legado sin kind
		// con set_by se acepta (se trata como admin) y la migración lo backfillea.
		check(
			'lexical_senses_learnability_author_check',
			sql`(${t.learnability} is null and ${t.learnabilitySetBy} is null and ${t.learnabilityAuthorKind} is null) or (${t.learnability} is not null and (((${t.learnabilitySetBy} is not null) and (${t.learnabilityAuthorKind} is null or ${t.learnabilityAuthorKind} = 'admin')) or ((${t.learnabilitySetBy} is null) and ${t.learnabilityAuthorKind} = 'system')))`
		),
		check(
			'lexical_senses_source_sense_no_check',
			sql`${t.sourceSenseNo} is null or ${t.sourceSenseNo} between 1 and 4`
		),
		check(
			'lexical_senses_source_rank_check',
			sql`${t.sourceRank} is null or ${t.sourceRank} >= 1`
		)
	]
);

/** Qué versión de `content/` está cargada (ADR-033; modelo-datos §3.2). */
export const contentReleases = contentSchema.table(
	'content_releases',
	{
		id: text('id').primaryKey(),
		commitSha: text('commit_sha').notNull(),
		importedAt: timestamp('imported_at', { withTimezone: true }).notNull(),
		summary: jsonb('summary').notNull().default(sql`'{}'::jsonb`)
	},
	(t) => [index('content_releases_imported_at').on(t.importedAt)]
);

export const FRAME_FUNCTIONS = [
	'concession',
	'contrast',
	'addition',
	'cause',
	'result',
	'example',
	'emphasis',
	'hedging',
	'recommendation',
	'summary'
] as const;
export const FRAME_USES = [
	'essay',
	'report_proposal',
	'review',
	'email_letter',
	'speaking'
] as const;

/**
 * Detalle de un marco funcional: es la acepción de un `LexicalItem` de tipo
 * `frame` (ontología §1.2). `use` y `wave` son obligatorios (RN-95, RN-93).
 */
export const frameDetails = contentSchema.table(
	'frame_details',
	{
		senseId: uuid('sense_id')
			.primaryKey()
			.references(() => lexicalSenses.id),
		/**
		 * H-305: id estable C-07 (`fr-…`) del marco. `sense_id` es la acepción
		 * del `LexicalItem` kind `frame` (`learner_items.sense_id`); el id C-07
		 * es el `frameId` que exponen catálogo/detección/UI.
		 */
		frameId: text('frame_id').notNull().unique(),
		function: text('function').notNull(),
		/** Posición de la función en `functions.seed_order` (1..10). */
		functionOrder: integer('function_order').notNull(),
		use: text('use').array().notNull(),
		wave: integer('wave').notNull(),
		/** H-305: C-07 v0.2 usa uno o dos registros (`formal`, `neutral`, `informal`). */
		register: text('register').array().notNull(),
		/** Orden por defecto del marco (1..40): función y, dentro, ola 1 antes que ola 2. */
		seedOrder: integer('seed_order').notNull(),
		/** Regex determinista (sin flags) resuelta de `detect` o `structure`/`detect_via`; insensible a mayúsculas. */
		detect: text('detect').notNull(),
		structureCode: text('structure_code'),
		detectVia: text('detect_via'),
		example: text('example').notNull(),
		/** Nota de uso del marco (feedback de `frame_recognition`); puede ser null. */
		note: text('note'),
		alsoIn: text('also_in').array().notNull().default(sql`'{}'::text[]`),
		examTarget: jsonb('exam_target')
	},
	(t) => [
		check(
			'frame_details_function_check',
			sql`${t.function} in ('concession','contrast','addition','cause','result','example','emphasis','hedging','recommendation','summary')`
		),
		check(
			'frame_details_function_order_check',
			sql`${t.functionOrder} between 1 and 10`
		),
		check(
			'frame_details_use_check',
			sql`cardinality(${t.use}) >= 1 and ${t.use} <@ array['essay','report_proposal','review','email_letter','speaking']::text[]`
		),
		check('frame_details_wave_check', sql`${t.wave} in (1,2)`),
		check(
			'frame_details_register_check',
			sql`cardinality(${t.register}) between 1 and 3 and ${t.register} <@ array['formal','neutral','informal']::text[]`
		),
		check('frame_details_seed_order_check', sql`${t.seedOrder} between 1 and 40`)
	]
);

export const GRAMMAR_STATUSES = ['draft', 'validated', 'retired'] as const;

/** Estructura gramatical C1 (ontología §1.3). El SRS la programa por `code`. */
export const grammarStructures = contentSchema.table(
	'grammar_structures',
	{
		id: uuid('id').primaryKey(),
		code: text('code').notNull().unique(),
		name: text('name').notNull(),
		pattern: text('pattern').notNull(),
		cefrLevel: text('cefr_level'),
		egpRef: text('egp_ref'),
		examples: jsonb('examples').notNull().default(sql`'[]'::jsonb`),
		status: text('status').notNull().default('draft'),
		/** H-305: grupo de siembra 1–4 (`funciones-estructuras.md` §6). */
		groupNo: integer('group_no').notNull(),
		/** Orden de siembra por defecto (1..19; `structures.seed_order`). */
		seedOrder: integer('seed_order').notNull(),
		/** `cohesion` en las 3 estructuras de cohesión invisible (RN-96); null en el resto. */
		layer: text('layer'),
		/** Regex determinista resuelta del patrón (`detect`), o null si no hay detección determinista. */
		detect: text('detect'),
		/** Id del patrón en `content.grammar_patterns` que resolvió `detect` (si aplica). */
		detectPatternId: text('detect_pattern_id'),
		/** `llm` en las estructuras con `check: llm` (cohesión y otras sin regex); null si no aplica. H-504. */
		checkMode: text('check_mode'),
		register: text('register').array().notNull().default(sql`'{}'::text[]`),
		/** Ids C-07 (`fr-…`) de los marcos que usan esta estructura (`structures[].frames`). */
		frames: text('frames').array().notNull().default(sql`'{}'::text[]`),
		alsoIn: text('also_in').array().notNull().default(sql`'{}'::text[]`),
		examTarget: jsonb('exam_target'),
		commonError: text('common_error'),
		note: text('note')
	},
	(t) => [
		check(
			'grammar_structures_status_check',
			sql`${t.status} in ('draft','validated','retired')`
		),
		check('grammar_structures_group_check', sql`${t.groupNo} between 1 and 4`),
		check('grammar_structures_seed_order_check', sql`${t.seedOrder} between 1 and 19`),
		check(
			'grammar_structures_layer_check',
			sql`${t.layer} is null or ${t.layer} = 'cohesion'`
		),
		check(
			'grammar_structures_check_mode_check',
			sql`${t.checkMode} is null or ${t.checkMode} = 'llm'`
		)
	]
);

/**
 * Patrones de detección de C-07 (`content/grammar/patterns.yaml`): resuelven el
 * `detect` de estructuras y de marcos con `detect_via`/`structure` (cleft…).
 * H-305 los importa; la detección determinista de H-305 solo usa marcos.
 */
export const grammarPatterns = contentSchema.table(
	'grammar_patterns',
	{
		id: text('id').primaryKey(),
		name: text('name').notNull(),
		register: text('register').array().notNull().default(sql`'{}'::text[]`),
		detect: text('detect').notNull(),
		example: text('example').notNull(),
		hint: text('hint').notNull(),
		exclude: text('exclude'),
		notExample: text('not_example'),
		seedOrder: integer('seed_order').notNull()
	},
	(t) => [check('grammar_patterns_seed_order_check', sql`${t.seedOrder} between 1 and 13`)]
);

export const EXAM_PAPERS = [
	'reading_use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;
export const SCORE_SECTIONS = [
	'reading',
	'use_of_english',
	'writing',
	'listening',
	'speaking'
] as const;

/** Parte del examen con código estable (`RUE1`…`RUE8`, `W1`, `W2`, `L1`…`L4`, `S1`…`S4`, `S`). */
export const examParts = contentSchema.table(
	'exam_parts',
	{
		code: text('code').primaryKey(),
		paper: text('paper').notNull(),
		part: integer('part'),
		scoreSection: text('score_section').notNull(),
		label: text('label').notNull()
	},
	(t) => [
		check(
			'exam_parts_paper_check',
			sql`${t.paper} in ('reading_use_of_english','writing','listening','speaking')`
		),
		check(
			'exam_parts_score_section_check',
			sql`${t.scoreSection} in ('reading','use_of_english','writing','listening','speaking')`
		),
		check('exam_parts_part_check', sql`${t.part} is null or ${t.part} between 1 and 8`)
	]
);

/** Subdestreza de C-03. `part_code` es el prefijo estable del código (`RUE3.NEG` → `RUE3`). */
export const subskills = contentSchema.table(
	'subskills',
	{
		id: uuid('id').primaryKey(),
		// `unique` como constraint (no índice) porque `exam_item_subskills.subskill_code`
		// la referencia con FK. El CHECK de status/source queda abajo.
		code: text('code').notNull().unique(),
		paper: text('paper').notNull(),
		part: integer('part'),
		scoreSection: text('score_section').notNull(),
		taskType: text('task_type').notNull(),
		name: text('name').notNull(),
		source: text('source').notNull(),
		status: text('status').notNull().default('draft'),
		partCode: text('part_code')
			.notNull()
			.references(() => examParts.code)
	},
	(t) => [
		index('subskills_part_code').on(t.partCode),
		check(
			'subskills_paper_check',
			sql`${t.paper} in ('reading_use_of_english','writing','listening','speaking')`
		),
		check(
			'subskills_score_section_check',
			sql`${t.scoreSection} in ('reading','use_of_english','writing','listening','speaking')`
		),
		check('subskills_source_check', sql`${t.source} in ('handbook','expert')`),
		check(
			'subskills_status_check',
			sql`${t.status} in ('draft','validated','retired')`
		)
	]
);

export const EXAM_ITEM_POOLS = ['placement', 'practice', 'mock'] as const;
export const EXAM_ITEM_STATUSES = ['draft', 'validated', 'retired'] as const;

/**
 * Ítem de banco tipo examen. `id` interno UUID; el `id` del YAML (`R1-01`) se
 * conserva en `source_id` junto al archivo y la versión de origen (ontología §3).
 * `pool` distingue la evaluación inicial de la práctica (modelo-datos §3.2).
 */
export const examItems = contentSchema.table(
	'exam_items',
	{
		id: uuid('id').primaryKey(),
		sourceFile: text('source_file').notNull(),
		sourceId: text('source_id').notNull(),
		sourceVersion: text('source_version').notNull(),
		examPart: text('exam_part')
			.notNull()
			.references(() => examParts.code),
		format: text('format').notNull(),
		difficulty: integer('difficulty'),
		body: jsonb('body').notNull(),
		status: text('status').notNull(),
		pool: text('pool').notNull().default('practice')
	},
	(t) => [
		uniqueIndex('exam_items_source_unique').on(t.sourceFile, t.sourceId),
		index('exam_items_part').on(t.examPart),
		index('exam_items_pool').on(t.pool),
		check(
			'exam_items_difficulty_check',
			sql`${t.difficulty} is null or ${t.difficulty} between 1 and 3`
		),
		check(
			'exam_items_status_check',
			sql`${t.status} in ('draft','validated','retired')`
		),
		check('exam_items_pool_check', sql`${t.pool} in ('placement','practice','mock')`)
	]
);

/**
 * Subdestrezas de un ítem (RN-65: al menos una). "Al menos una" no se puede
 * expresar con un CHECK; se comprueba con `content.assert_item_has_subskill(id)`
 * al final de la transacción de importación (ontología §2.3) y con tests.
 */
export const examItemSubskills = contentSchema.table(
	'exam_item_subskills',
	{
		examItemId: uuid('exam_item_id')
			.notNull()
			.references(() => examItems.id),
		subskillCode: text('subskill_code')
			.notNull()
			.references(() => subskills.code)
	},
	(t) => [
		primaryKey({ columns: [t.examItemId, t.subskillCode] }),
		index('exam_item_subskills_subskill').on(t.subskillCode)
	]
);

/** Acepciones o estructuras que practica un ítem (exactamente una de las dos). */
export const examItemTargets = contentSchema.table(
	'exam_item_targets',
	{
		examItemId: uuid('exam_item_id')
			.notNull()
			.references(() => examItems.id),
		senseId: uuid('sense_id').references(() => lexicalSenses.id),
		structureId: uuid('structure_id').references(() => grammarStructures.id)
	},
	(t) => [
		index('exam_item_targets_item').on(t.examItemId),
		index('exam_item_targets_sense').on(t.senseId),
		index('exam_item_targets_structure').on(t.structureId),
		check(
			'exam_item_targets_one_target_check',
			sql`(${t.senseId} is null) <> (${t.structureId} is null)`
		)
	]
);

export const ENCOUNTER_CARD_STATUSES = ['unreviewed', 'validated', 'reported'] as const;
export const ENCOUNTER_IMAGE_STATUSES = ['pending', 'generated', 'reported'] as const;

/**
 * Fichas del primer encuentro (C-08/H-207; `docs/specs/primer-encuentro.md` §9).
 * Una por acepción (`sense_id` PK y FK a `lexical_senses`). `partners`, `family`
 * y `now_you` son JSONB: en C-08, `partners`/`family` son arrays de strings y
 * `now_you` = `{ sentence, gap, accepted_lemmas }`. `image_key`/`image_alt` son
 * nulos mientras no haya imagen (H-207 funciona sin imagen). `validated_by` es
 * FK a `identity.users` solo en la migración `0008_content_encounters.sql`
 * (H-002); `content_version` es la versión del YAML de la ficha (p. ej. 0.1.0).
 * `status = 'reported'` lo fija la API de reporte y el importador no lo pisa.
 */
export const encounterCards = contentSchema.table(
	'encounter_cards',
	{
		senseId: uuid('sense_id')
			.primaryKey()
			.references(() => lexicalSenses.id),
		form: text('form').notNull(),
		ipa: text('ipa'),
		definition: text('definition').notNull(),
		exampleOtherRegister: text('example_other_register'),
		partners: jsonb('partners').notNull().default(sql`'[]'::jsonb`),
		family: jsonb('family').notNull().default(sql`'[]'::jsonb`),
		metaphor: text('metaphor'),
		nowYou: jsonb('now_you').notNull(),
		imageKey: text('image_key'),
		imageAlt: text('image_alt'),
		imageStatus: text('image_status').notNull().default('pending'),
		audioKey: text('audio_key'),
		status: text('status').notNull(),
		source: text('source').notNull(),
		contentVersion: text('content_version').notNull(),
		validatedBy: uuid('validated_by'),
		validatedAt: timestamp('validated_at', { withTimezone: true })
	},
	(t) => [
		check(
			'encounter_cards_status_check',
			sql`${t.status} in ('unreviewed','validated','reported')`
		),
		check('encounter_cards_source_check', sql`${t.source} in ('author','ai')`),
		check(
			'encounter_cards_image_status_check',
			sql`${t.imageStatus} in ('pending','generated','reported')`
		),
		check(
			'encounter_cards_validated_check',
			sql`(${t.status} = 'validated') = (${t.validatedBy} is not null)`
		)
	]
);

/**
 * H-301 · Lectura privada del estudiante (lectura-escritura.md §2; ADR-010;
 * modelo-datos §3.2). `books` y `chapters` solo los lee su dueño; ninguna otra
 * tabla/módulo los consulta. El `passage` es texto privado: los listados no lo
 * seleccionan y los errores/logs nunca lo incluyen.
 *
 * `server_seq` (H-301/H-205): bigint NOT NULL que asigna el trigger
 * `BEFORE INSERT OR UPDATE` con `sync.set_server_seq()` (migración
 * `0011_reading_books`); no lo escribe la aplicación. La FK
 * `books.learner_id -> identity.users(id)` (sin cascade) y los triggers viven
 * solo en la migración (H-002: el esquema content no importa identity).
 * `status` (reading/finished/abandoned) está en la spec §2 pero NO en
 * modelo-datos: H-301 no lo implementa (pregunta abierta en #205).
 */
export const books = contentSchema.table(
	'books',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		title: text('title').notNull(),
		author: text('author'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(t) => [index('books_learner').on(t.learnerId, t.serverSeq)]
);

export const chapters = contentSchema.table(
	'chapters',
	{
		id: uuid('id').primaryKey(),
		bookId: uuid('book_id')
			.notNull()
			.references(() => books.id, { onDelete: 'cascade' }),
		learnerId: uuid('learner_id').notNull(),
		number: integer('number').notNull(),
		title: text('title'),
		/** Texto pegado/resumido por el estudiante (privado; RN-87/ADR-010). */
		passage: text('passage'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(t) => [
		unique('chapters_book_number_unique').on(t.bookId, t.number),
		index('chapters_learner').on(t.learnerId, t.serverSeq)
	]
);

/**
 * H-302 · Capturas del lector (`primer-encuentro.md` §3/§9; ADR-010; C-11).
 *
 * - `id` lo genera el cliente (UUID; sync) o el servidor en la API online.
 * - `sentence` es **privada**: solo la ve su dueño; nunca en listados de banco/
 *   tutor/admin/logs (sí en el pull propio y en `CaptureView` propia).
 * - `lemma`/`zipf`/`gloss` se calculan con C-11 al crear/sincronizar (sin LLM);
 *   `triage_suggested`/`triage_final`/`proposed_chunk`/`chunk_accepted` quedan
 *   como hook de H-303 (null en H-302) y se editan por `capture.updated`.
 * - `field_versions` (H-302/sync) guarda `{ campo: { updatedAt, deviceId } }`
 *   para el LWW por campo de `capture.updated`; `server_seq` lo asigna el
 *   trigger `captures_set_server_seq` (INSERT y UPDATE) con `sync.server_seq`.
 * - `chapter_id -> content.chapters(id)` sin cascade (modelo-datos §9): borrar
 *   un libro/capítulo con capturas exige borrar antes sus capturas (limpieza/
 *   H-604). `learner_id` sin FK (según modelo), siempre filtrado por la app.
 */
export const practiceArticles = contentSchema.table(
	'practice_articles',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		learnerId: uuid('learner_id').notNull(),
		fingerprint: text('fingerprint').notNull(),
		title: text('title').notNull(),
		sourceUrl: text('source_url'),
		sections: jsonb('sections').notNull().default(sql`'[]'::jsonb`),
		wordCount: integer('word_count').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('practice_articles_learner_fingerprint').on(t.learnerId, t.fingerprint),
		index('practice_articles_learner_created').on(t.learnerId, t.createdAt)
	]
);

export const captures = contentSchema.table(
	'captures',
	{
		id: uuid('id').primaryKey(),
		learnerId: uuid('learner_id').notNull(),
		/** Lector: capítulo del libro; H-314 listening: null (se ancla al turno). */
		chapterId: uuid('chapter_id').references(() => chapters.id),
		/** H-314: `reading` (H-302 lector) o `listening` (transcripción de review). */
		origin: text('origin').notNull().default('reading'),
		selection: text('selection').notNull(),
		/** Frase privada del libro (≤40 palabras); null si no se aportó. */
		sentence: text('sentence'),
		channel: text('channel').notNull(),
		lemma: text('lemma'),
		zipf: numeric('zipf', { precision: 3, scale: 2 }),
		triageSuggested: text('triage_suggested'),
		triageFinal: text('triage_final'),
		triageRulesVersion: text('triage_rules_version'),
		/** H-303: código estable de la regla que ganó (`triage-v1`); la UI lo traduce. */
		triageReason: text('triage_reason'),
		proposedChunk: text('proposed_chunk'),
		chunkAccepted: boolean('chunk_accepted'),
		senseId: uuid('sense_id').references(() => lexicalSenses.id),
		learnerItemId: uuid('learner_item_id'),
		articleId: uuid('article_id').references(() => practiceArticles.id, { onDelete: 'cascade' }),
		gloss: text('gloss'),
		/** Encargo final 55: decisión de repaso elegida por el aprendiz (sin triage). */
		reviewChoice: text('review_choice'),
		reviewReason: text('review_reason'),
		/** Encargo final 51: si el significado se comprobó con IA y su estado. */
		meaningStatus: text('meaning_status').notNull().default('unverified'),
		meaningCheckedAt: timestamp('meaning_checked_at', { withTimezone: true }),
		reportedAt: timestamp('reported_at', { withTimezone: true }),
		status: text('status').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
		fieldVersions: jsonb('field_versions').notNull().default(sql`'{}'::jsonb`),
		serverSeq: bigint('server_seq', { mode: 'number' }).notNull()
	},
	(t) => [
		index('captures_learner_seq').on(t.learnerId, t.serverSeq),
		index('captures_learner_chapter').on(t.learnerId, t.chapterId),
		index('captures_learner_origin').on(t.learnerId, t.origin),
		index('captures_learner_article').on(t.learnerId, t.articleId),
		check('captures_channel_check', sql`${t.channel} in ('manual','ocr','kindle')`),
		check('captures_origin_check', sql`${t.origin} in ('reading','listening','reading_p8')`),
		check(
			'captures_origin_chapter_check',
			sql`(${t.origin} = 'reading' and ${t.chapterId} is not null and ${t.articleId} is null) or (${t.origin} = 'listening' and ${t.chapterId} is null and ${t.articleId} is null) or (${t.origin} = 'reading_p8' and ${t.chapterId} is null and ${t.articleId} is not null)`
		),
		check(
			'captures_triage_suggested_check',
			sql`${t.triageSuggested} is null or ${t.triageSuggested} in ('high_value','low_frequency','book_only')`
		),
		check(
			'captures_triage_final_check',
			sql`${t.triageFinal} is null or ${t.triageFinal} in ('high_value','low_frequency','book_only')`
		),
		check(
			'captures_triage_reason_check',
			sql`${t.triageReason} is null or ${t.triageReason} in ('core_list','useful_chunk','common_exam','less_common','book_specific','rare_word')`
		),
		check(
			'captures_review_choice_check',
			sql`${t.reviewChoice} is null or ${t.reviewChoice} in ('review','skip')`
		),
		check(
			'captures_review_reason_check',
			sql`${t.reviewReason} is null or ${t.reviewReason} in ('looked_up','book_specific','rare_word','user')`
		),
		check(
			'captures_meaning_status_check',
			sql`${t.meaningStatus} in ('verified','unverified','reported')`
		),
		check('captures_status_check', sql`${t.status} in ('new','triaged','resolved')`)
	]
);

export type ReferenceListRow = typeof referenceLists.$inferSelect;
export type LexicalItemRow = typeof lexicalItems.$inferSelect;
export type LexicalSenseRow = typeof lexicalSenses.$inferSelect;
export type EncounterCardRow = typeof encounterCards.$inferSelect;
export type ContentReleaseRow = typeof contentReleases.$inferSelect;
export type FrameDetailRow = typeof frameDetails.$inferSelect;
export type GrammarStructureRow = typeof grammarStructures.$inferSelect;
export type ExamPartRow = typeof examParts.$inferSelect;
export type SubskillRow = typeof subskills.$inferSelect;
export type ExamItemRow = typeof examItems.$inferSelect;
export type ExamItemSubskillRow = typeof examItemSubskills.$inferSelect;
export type ExamItemTargetRow = typeof examItemTargets.$inferSelect;
export type BookRow = typeof books.$inferSelect;
export type ChapterRow = typeof chapters.$inferSelect;
export type CaptureRow = typeof captures.$inferSelect;
