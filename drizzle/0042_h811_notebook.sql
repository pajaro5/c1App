-- H-811 / CU-66 · Libreta de recomendaciones (punto 61). Migración aditiva 0042
-- (0040/0041 reservadas a H-807/H-808; ver docs/specs/libreta.md §3).
CREATE TABLE "learner"."notebook_entries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "learner_id" uuid NOT NULL REFERENCES "identity"."users"("id") ON DELETE CASCADE,
  "skill" text NOT NULL CHECK ("skill" IN ('writing','listening','reading','speaking','use_of_english')),
  "dedupe_key" text NOT NULL CHECK (char_length("dedupe_key") = 64),
  "recommendation" text NOT NULL CHECK (char_length("recommendation") BETWEEN 1 AND 500),
  "example" text CHECK ("example" IS NULL OR char_length("example") <= 300),
  "ai_generated" boolean DEFAULT true NOT NULL,
  "low_confidence" boolean DEFAULT false NOT NULL,
  "learned_at" timestamptz,
  "reported_at" timestamptz,
  "review_kind" text CHECK ("review_kind" IS NULL OR "review_kind" IN ('error','meaning')),
  "review_ref" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "notebook_entries_learner_dedupe_unique" UNIQUE ("learner_id","dedupe_key")
);
CREATE INDEX "notebook_entries_learner_skill_updated_idx" ON "learner"."notebook_entries" ("learner_id","skill","updated_at" DESC);

CREATE TABLE "learner"."notebook_occurrences" (
  "id" uuid PRIMARY KEY NOT NULL,
  "entry_id" uuid NOT NULL REFERENCES "learner"."notebook_entries"("id") ON DELETE CASCADE,
  "learner_id" uuid NOT NULL,
  "source_kind" text NOT NULL CHECK ("source_kind" IN ('writing_evaluation','error_review','listening_feedback','reading_meaning','reading_p8','uoe_error','speaking_practice','speaking_evaluation')),
  "source_ref" text NOT NULL CHECK (char_length("source_ref") BETWEEN 1 AND 120),
  "source_href" text NOT NULL CHECK ("source_href" LIKE '/app/%' AND char_length("source_href") <= 300),
  "source_label" text NOT NULL CHECK (char_length("source_label") BETWEEN 1 AND 80),
  "you_kind" text NOT NULL CHECK ("you_kind" IN ('wrote','said','chose')),
  "you_text" text CHECK ("you_text" IS NULL OR char_length("you_text") <= 300),
  "occurred_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "notebook_occurrences_entry_source_unique" UNIQUE ("entry_id","source_kind","source_ref")
);
CREATE INDEX "notebook_occurrences_entry_occurred_idx" ON "learner"."notebook_occurrences" ("entry_id","occurred_at");

CREATE TABLE "learner"."notebook_tombstones" (
  "learner_id" uuid NOT NULL,
  "dedupe_hash" text NOT NULL CHECK (char_length("dedupe_hash") = 64),
  "deleted_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "notebook_tombstones_pk" PRIMARY KEY ("learner_id","dedupe_hash")
);
