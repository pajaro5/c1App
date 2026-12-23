CREATE SCHEMA "content";
--> statement-breakpoint
CREATE TABLE "content"."content_releases" (
	"id" text PRIMARY KEY NOT NULL,
	"commit_sha" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content"."exam_item_subskills" (
	"exam_item_id" uuid NOT NULL,
	"subskill_code" text NOT NULL,
	CONSTRAINT "exam_item_subskills_exam_item_id_subskill_code_pk" PRIMARY KEY("exam_item_id","subskill_code")
);
--> statement-breakpoint
CREATE TABLE "content"."exam_item_targets" (
	"exam_item_id" uuid NOT NULL,
	"sense_id" uuid,
	"structure_id" uuid,
	CONSTRAINT "exam_item_targets_one_target_check" CHECK (("content"."exam_item_targets"."sense_id" is null) <> ("content"."exam_item_targets"."structure_id" is null))
);
--> statement-breakpoint
CREATE TABLE "content"."exam_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_file" text NOT NULL,
	"source_id" text NOT NULL,
	"source_version" text NOT NULL,
	"exam_part" text NOT NULL,
	"format" text NOT NULL,
	"difficulty" integer,
	"body" jsonb NOT NULL,
	"status" text NOT NULL,
	"pool" text DEFAULT 'practice' NOT NULL,
	CONSTRAINT "exam_items_difficulty_check" CHECK ("content"."exam_items"."difficulty" is null or "content"."exam_items"."difficulty" between 1 and 3),
	CONSTRAINT "exam_items_status_check" CHECK ("content"."exam_items"."status" in ('draft','validated','retired')),
	CONSTRAINT "exam_items_pool_check" CHECK ("content"."exam_items"."pool" in ('placement','practice','mock'))
);
--> statement-breakpoint
CREATE TABLE "content"."exam_parts" (
	"code" text PRIMARY KEY NOT NULL,
	"paper" text NOT NULL,
	"part" integer,
	"score_section" text NOT NULL,
	"label" text NOT NULL,
	CONSTRAINT "exam_parts_paper_check" CHECK ("content"."exam_parts"."paper" in ('reading_use_of_english','writing','listening','speaking')),
	CONSTRAINT "exam_parts_score_section_check" CHECK ("content"."exam_parts"."score_section" in ('reading','use_of_english','writing','listening','speaking')),
	CONSTRAINT "exam_parts_part_check" CHECK ("content"."exam_parts"."part" is null or "content"."exam_parts"."part" between 1 and 8)
);
--> statement-breakpoint
CREATE TABLE "content"."frame_details" (
	"sense_id" uuid PRIMARY KEY NOT NULL,
	"function" text NOT NULL,
	"use" text[] NOT NULL,
	"wave" integer NOT NULL,
	"register" text NOT NULL,
	CONSTRAINT "frame_details_function_check" CHECK ("content"."frame_details"."function" in ('concession','contrast','addition','cause','result','example','emphasis','hedging','recommendation','summary')),
	CONSTRAINT "frame_details_use_check" CHECK (cardinality("content"."frame_details"."use") >= 1 and "content"."frame_details"."use" <@ array['essay','report_proposal','review','email_letter','speaking']::text[]),
	CONSTRAINT "frame_details_wave_check" CHECK ("content"."frame_details"."wave" in (1,2)),
	CONSTRAINT "frame_details_register_check" CHECK ("content"."frame_details"."register" in ('formal','neutral','informal'))
);
--> statement-breakpoint
CREATE TABLE "content"."grammar_structures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"pattern" text NOT NULL,
	"cefr_level" text,
	"egp_ref" text,
	"examples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	CONSTRAINT "grammar_structures_code_unique" UNIQUE("code"),
	CONSTRAINT "grammar_structures_status_check" CHECK ("content"."grammar_structures"."status" in ('draft','validated','retired'))
);
--> statement-breakpoint
CREATE TABLE "content"."lexical_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lemma" text NOT NULL,
	"kind" text NOT NULL,
	"pos" text,
	CONSTRAINT "lexical_items_kind_check" CHECK ("content"."lexical_items"."kind" in ('word','chunk','phrasal_verb','frame'))
);
--> statement-breakpoint
CREATE TABLE "content"."lexical_senses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lexical_item_id" uuid NOT NULL,
	"definition" text NOT NULL,
	"example" text,
	"usage_pct" numeric(5, 2),
	"learnability" text,
	"learnability_set_by" uuid,
	"learnability_set_at" timestamp with time zone,
	"learnability_reason" text,
	"formal_equivalent" text,
	"source_list_id" text,
	"source_rank" integer,
	"source_sense_no" integer,
	CONSTRAINT "lexical_senses_learnability_check" CHECK ("content"."lexical_senses"."learnability" in ('directional','aspectual','idiomatic')),
	CONSTRAINT "lexical_senses_learnability_author_check" CHECK (("content"."lexical_senses"."learnability" is null) = ("content"."lexical_senses"."learnability_set_by" is null)),
	CONSTRAINT "lexical_senses_source_sense_no_check" CHECK ("content"."lexical_senses"."source_sense_no" is null or "content"."lexical_senses"."source_sense_no" between 1 and 4),
	CONSTRAINT "lexical_senses_source_rank_check" CHECK ("content"."lexical_senses"."source_rank" is null or "content"."lexical_senses"."source_rank" >= 1)
);
--> statement-breakpoint
CREATE TABLE "content"."reference_lists" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"citation" text NOT NULL,
	"version" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content"."subskills" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"paper" text NOT NULL,
	"part" integer,
	"score_section" text NOT NULL,
	"task_type" text NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"part_code" text NOT NULL,
	CONSTRAINT "subskills_code_unique" UNIQUE("code"),
	CONSTRAINT "subskills_paper_check" CHECK ("content"."subskills"."paper" in ('reading_use_of_english','writing','listening','speaking')),
	CONSTRAINT "subskills_score_section_check" CHECK ("content"."subskills"."score_section" in ('reading','use_of_english','writing','listening','speaking')),
	CONSTRAINT "subskills_source_check" CHECK ("content"."subskills"."source" in ('handbook','expert')),
	CONSTRAINT "subskills_status_check" CHECK ("content"."subskills"."status" in ('draft','validated','retired'))
);
--> statement-breakpoint
ALTER TABLE "content"."exam_item_subskills" ADD CONSTRAINT "exam_item_subskills_exam_item_id_exam_items_id_fk" FOREIGN KEY ("exam_item_id") REFERENCES "content"."exam_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."exam_item_subskills" ADD CONSTRAINT "exam_item_subskills_subskill_code_subskills_code_fk" FOREIGN KEY ("subskill_code") REFERENCES "content"."subskills"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."exam_item_targets" ADD CONSTRAINT "exam_item_targets_exam_item_id_exam_items_id_fk" FOREIGN KEY ("exam_item_id") REFERENCES "content"."exam_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."exam_item_targets" ADD CONSTRAINT "exam_item_targets_sense_id_lexical_senses_id_fk" FOREIGN KEY ("sense_id") REFERENCES "content"."lexical_senses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."exam_item_targets" ADD CONSTRAINT "exam_item_targets_structure_id_grammar_structures_id_fk" FOREIGN KEY ("structure_id") REFERENCES "content"."grammar_structures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."exam_items" ADD CONSTRAINT "exam_items_exam_part_exam_parts_code_fk" FOREIGN KEY ("exam_part") REFERENCES "content"."exam_parts"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD CONSTRAINT "frame_details_sense_id_lexical_senses_id_fk" FOREIGN KEY ("sense_id") REFERENCES "content"."lexical_senses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."lexical_senses" ADD CONSTRAINT "lexical_senses_lexical_item_id_lexical_items_id_fk" FOREIGN KEY ("lexical_item_id") REFERENCES "content"."lexical_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."lexical_senses" ADD CONSTRAINT "lexical_senses_source_list_id_reference_lists_id_fk" FOREIGN KEY ("source_list_id") REFERENCES "content"."reference_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."subskills" ADD CONSTRAINT "subskills_part_code_exam_parts_code_fk" FOREIGN KEY ("part_code") REFERENCES "content"."exam_parts"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_releases_imported_at" ON "content"."content_releases" USING btree ("imported_at");--> statement-breakpoint
CREATE INDEX "exam_item_subskills_subskill" ON "content"."exam_item_subskills" USING btree ("subskill_code");--> statement-breakpoint
CREATE INDEX "exam_item_targets_item" ON "content"."exam_item_targets" USING btree ("exam_item_id");--> statement-breakpoint
CREATE INDEX "exam_item_targets_sense" ON "content"."exam_item_targets" USING btree ("sense_id");--> statement-breakpoint
CREATE INDEX "exam_item_targets_structure" ON "content"."exam_item_targets" USING btree ("structure_id");--> statement-breakpoint
CREATE UNIQUE INDEX "exam_items_source_unique" ON "content"."exam_items" USING btree ("source_file","source_id");--> statement-breakpoint
CREATE INDEX "exam_items_part" ON "content"."exam_items" USING btree ("exam_part");--> statement-breakpoint
CREATE INDEX "exam_items_pool" ON "content"."exam_items" USING btree ("pool");--> statement-breakpoint
CREATE UNIQUE INDEX "lexical_items_lemma_kind_unique" ON "content"."lexical_items" USING btree ("lemma","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "lexical_senses_source_unique" ON "content"."lexical_senses" USING btree ("source_list_id","source_rank","source_sense_no") WHERE "content"."lexical_senses"."source_list_id" is not null;--> statement-breakpoint
CREATE INDEX "lexical_senses_item" ON "content"."lexical_senses" USING btree ("lexical_item_id");--> statement-breakpoint
CREATE INDEX "subskills_part_code" ON "content"."subskills" USING btree ("part_code");--> statement-breakpoint
-- Añadido a mano (no lo genera drizzle-kit): H-002 prohíbe que content importe el
-- schema de identity, así que la FK a identity.users vive solo aquí (modelo-datos §2
-- admite FK entre esquemas solo hacia identity.users y content). RN-55: el tutor
-- que infiere la aprendibilidad es una cuenta de identity.users.
ALTER TABLE "content"."lexical_senses" ADD CONSTRAINT "lexical_senses_learnability_set_by_identity_users_id_fk" FOREIGN KEY ("learnability_set_by") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Añadido a mano (ontología §2.3, RN-65): "al menos una subdestreza" no se puede
-- expresar con un CHECK; el importador de ítems la llama al final de su transacción
-- y hay tests que la ejercitan. Lanza error si el ítem no existe o no tiene subskills.
CREATE OR REPLACE FUNCTION "content"."assert_item_has_subskill"(p_item_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "content"."exam_items" WHERE "id" = p_item_id) THEN
		RAISE EXCEPTION 'content.exam_items % does not exist', p_item_id USING ERRCODE = '23503';
	END IF;
	IF NOT EXISTS (SELECT 1 FROM "content"."exam_item_subskills" WHERE "exam_item_id" = p_item_id) THEN
		RAISE EXCEPTION 'exam item % has no subskill (RN-65)', p_item_id USING ERRCODE = '23514';
	END IF;
END;
$$;