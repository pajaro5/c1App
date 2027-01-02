-- H-809 / CU-64 · errores de práctica y escritura → repaso (48)
-- Migración aditiva. No backfill: los datos existentes no se reinterpretan.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."error_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "learner_id" uuid NOT NULL REFERENCES "identity"."users"("id") ON DELETE CASCADE,
  "source" text NOT NULL,
  "source_ref" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "type" text NOT NULL,
  "original" text NOT NULL,
  "correction" text NOT NULL,
  "pattern" text NOT NULL,
  "alternatives" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "correction_source" text NOT NULL,
  "status" text NOT NULL DEFAULT 'proposed',
  "dedupe_key" text NOT NULL,
  "context" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "confirmed_at" timestamp with time zone,
  "reported_at" timestamp with time zone,
  "report_reason" text,
  "review_item_id" uuid,
  "ai_prompt_version" text,
  "ai_model" text,
  "ai_meta" jsonb,
  CONSTRAINT "error_reviews_source_check" CHECK ("source" in ('uoe_practice','writing')),
  CONSTRAINT "error_reviews_type_check" CHECK ("type" in ('expression','preposition','collocation','word_form','structure')),
  CONSTRAINT "error_reviews_correction_source_check" CHECK ("correction_source" in ('practice_key','ai')),
  CONSTRAINT "error_reviews_status_check" CHECK ("status" in ('proposed','confirmed','discarded','reported','pending_cap')),
  CONSTRAINT "error_reviews_original_len_check" CHECK (length("original") between 1 and 500),
  CONSTRAINT "error_reviews_correction_len_check" CHECK (length("correction") between 1 and 500),
  CONSTRAINT "error_reviews_pattern_len_check" CHECK (length("pattern") between 1 and 200),
  CONSTRAINT "error_reviews_context_len_check" CHECK ("context" is null or length("context") <= 200)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "error_reviews_learner_status_idx" ON "learner"."error_reviews" ("learner_id","status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "error_reviews_item_idx" ON "learner"."error_reviews" ("review_item_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "error_reviews_confirmed_dedupe_idx" ON "learner"."error_reviews" ("learner_id","dedupe_key") WHERE "status" in ('confirmed','pending_cap');
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD COLUMN IF NOT EXISTS "error_review_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_error_review_id_fk" FOREIGN KEY ("error_review_id") REFERENCES "learner"."error_reviews"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" DROP CONSTRAINT IF EXISTS "learner_items_exactly_one_target";
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_exactly_one_target" CHECK (
  (CASE WHEN "sense_id" IS NOT NULL THEN 1 ELSE 0 END) +
  (CASE WHEN "structure_id" IS NOT NULL THEN 1 ELSE 0 END) +
  (CASE WHEN "error_review_id" IS NOT NULL THEN 1 ELSE 0 END) = 1
);
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" DROP CONSTRAINT IF EXISTS "learner_items_origin_check";
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_origin_check" CHECK ("origin" in ('capture','core','placement','tutor','error_review'));
