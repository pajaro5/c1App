-- H-314 (#247) · capturas con origen `listening` (palabras guardadas desde la
-- transcripción de Listening review; ajustes-pruebas-r2.md §6.2).
-- Aditivo: las capturas del lector existentes conservan `origin='reading'` y
-- `chapter_id`; las de listening no tienen capítulo (se ancla al turno/frase).
-- No toca 0013 ni datos en `learner`/`assessment`; sin outbox nuevo.
ALTER TABLE "content"."captures" ALTER COLUMN "chapter_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN "origin" text DEFAULT 'reading' NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_check" CHECK ("content"."captures"."origin" in ('reading','listening'));--> statement-breakpoint
ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_chapter_check" CHECK (("content"."captures"."origin" = 'reading' and "content"."captures"."chapter_id" is not null) or ("content"."captures"."origin" = 'listening' and "content"."captures"."chapter_id" is null));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "captures_learner_origin" ON "content"."captures" USING btree ("learner_id","origin");
