-- H-802 / CU-12 · Dictogloss (60). Migración aditiva; 0044 reservada a 47.
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."dictogloss_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "learner_id" uuid NOT NULL REFERENCES "identity"."users"("id") ON DELETE CASCADE,
  "text_id" text NOT NULL,
  "reconstruction" text NOT NULL,
  "notes" text,
  "listens" integer NOT NULL DEFAULT 1,
  "comparison" jsonb,
  "comparison_status" text NOT NULL DEFAULT 'pending',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "dictogloss_attempts_text_id_len_check" CHECK (length("text_id") between 1 and 80),
  CONSTRAINT "dictogloss_attempts_reconstruction_len_check" CHECK (length("reconstruction") between 1 and 5000),
  CONSTRAINT "dictogloss_attempts_notes_len_check" CHECK ("notes" is null or length("notes") <= 2000),
  CONSTRAINT "dictogloss_attempts_listens_check" CHECK ("listens" between 1 and 3),
  CONSTRAINT "dictogloss_attempts_status_check" CHECK ("comparison_status" in ('unchecked','pending','ready','failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dictogloss_attempts_learner_text_idx" ON "learner"."dictogloss_attempts" ("learner_id","text_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dictogloss_attempts_learner_created_idx" ON "learner"."dictogloss_attempts" ("learner_id","created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."dictogloss_attempt_targets" (
  "attempt_id" uuid NOT NULL REFERENCES "learner"."dictogloss_attempts"("id") ON DELETE CASCADE,
  "learner_id" uuid NOT NULL REFERENCES "identity"."users"("id") ON DELETE CASCADE,
  "target_id" text NOT NULL,
  "kind" text NOT NULL,
  "status" text NOT NULL,
  "in_repertoire" boolean NOT NULL DEFAULT false,
  "new_status" text NOT NULL DEFAULT 'none',
  "learner_item_id" uuid,
  "confirmed_at" timestamp with time zone,
  "evidence" text,
  CONSTRAINT "dictogloss_attempt_targets_pk" PRIMARY KEY ("attempt_id","target_id"),
  CONSTRAINT "dictogloss_attempt_targets_kind_check" CHECK ("kind" in ('sense','frame')),
  CONSTRAINT "dictogloss_attempt_targets_status_check" CHECK ("status" in ('used','paraphrased','missing','unconfirmed')),
  CONSTRAINT "dictogloss_attempt_targets_new_status_check" CHECK ("new_status" in ('none','pending','confirmed','declined')),
  CONSTRAINT "dictogloss_attempt_targets_evidence_len_check" CHECK ("evidence" is null or length("evidence") <= 200),
  CONSTRAINT "dictogloss_attempt_targets_target_id_len_check" CHECK (length("target_id") between 1 and 120)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dictogloss_attempt_targets_item_idx" ON "learner"."dictogloss_attempt_targets" ("learner_item_id");
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" DROP CONSTRAINT IF EXISTS "learner_items_origin_check";
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_origin_check" CHECK ("origin" in ('capture','core','placement','tutor','error_review','dictogloss'));

--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD COLUMN IF NOT EXISTS "promoted_at" timestamp with time zone;
