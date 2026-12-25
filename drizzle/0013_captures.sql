-- H-302 · Capturas del lector (primer-encuentro.md §3/§9; ADR-010; C-11).
-- `id` del cliente (sync) o del servidor (API online); `sentence` es privada
-- (solo dueño; nunca banco/tutor/admin/logs); `lemma`/`zipf`/`gloss` se
-- calculan con C-11 sin LLM; `triage_*`/`proposed_chunk`/`chunk_accepted` son
-- hook de H-303 (null en H-302); `field_versions` guarda el LWW por campo de
-- `capture.updated`; `server_seq` lo asigna el trigger `captures_set_server_seq`
-- (INSERT y UPDATE) con la secuencia global `sync.server_seq`.
-- `chapter_id -> content.chapters(id)` sin cascade y `learner_id` sin FK
-- (modelo-datos §9): las limpiezas/borrado deben borrar capturas antes que
-- capítulos/libros (H-604).
CREATE TABLE "content"."captures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"selection" text NOT NULL,
	"sentence" text,
	"channel" text NOT NULL,
	"lemma" text,
	"zipf" numeric(3, 2),
	"triage_suggested" text,
	"triage_final" text,
	"triage_rules_version" text,
	"proposed_chunk" text,
	"chunk_accepted" boolean,
	"sense_id" uuid,
	"learner_item_id" uuid,
	"gloss" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"field_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"server_seq" bigint NOT NULL,
	CONSTRAINT "captures_channel_check" CHECK ("content"."captures"."channel" in ('manual','ocr','kindle')),
	CONSTRAINT "captures_triage_suggested_check" CHECK ("content"."captures"."triage_suggested" is null or "content"."captures"."triage_suggested" in ('high_value','low_frequency','book_only')),
	CONSTRAINT "captures_triage_final_check" CHECK ("content"."captures"."triage_final" is null or "content"."captures"."triage_final" in ('high_value','low_frequency','book_only')),
	CONSTRAINT "captures_status_check" CHECK ("content"."captures"."status" in ('new','triaged','resolved'))
);
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_chapter_id_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "content"."chapters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_sense_id_lexical_senses_id_fk" FOREIGN KEY ("sense_id") REFERENCES "content"."lexical_senses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "captures_learner_seq" ON "content"."captures" USING btree ("learner_id","server_seq");--> statement-breakpoint
CREATE INDEX "captures_learner_chapter" ON "content"."captures" USING btree ("learner_id","chapter_id");--> statement-breakpoint
-- H-302/H-205 (sync.md §8): `server_seq` de la secuencia global en cada
-- INSERT/UPDATE (glosa/triage/edit LWW bumpea el cursor del pull).
CREATE TRIGGER "captures_set_server_seq" BEFORE INSERT OR UPDATE ON "content"."captures" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();