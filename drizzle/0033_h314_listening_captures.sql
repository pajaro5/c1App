-- H-314 (#247) · capturas con origen `listening` (palabras guardadas desde la
-- transcripción de Listening review; ajustes-pruebas-r2.md §6.2).
-- Aditivo e idempotente: las capturas del lector existentes conservan
-- `origin='reading'` y `chapter_id`; las de listening no tienen capítulo (se
-- ancla al turno/frase). No toca 0013 ni datos en `learner`/`assessment`; sin
-- outbox nuevo.
ALTER TABLE "content"."captures" ALTER COLUMN "chapter_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "origin" text DEFAULT 'reading' NOT NULL;--> statement-breakpoint
DO $h314$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'captures_origin_check'
       AND conrelid = '"content"."captures"'::regclass
  ) THEN
    ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_check" CHECK ("content"."captures"."origin" in ('reading','listening'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'captures_origin_chapter_check'
       AND conrelid = '"content"."captures"'::regclass
  ) THEN
    ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_chapter_check" CHECK (("content"."captures"."origin" = 'reading' and "content"."captures"."chapter_id" is not null) or ("content"."captures"."origin" = 'listening' and "content"."captures"."chapter_id" is null));
  END IF;
END
$h314$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "captures_learner_origin" ON "content"."captures" USING btree ("learner_id","origin");
