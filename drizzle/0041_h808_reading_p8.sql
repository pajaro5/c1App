-- H-808/CU-63 · Reading Parte 8 con artículo pegado (entrega 4, nota 45).
-- Aditiva: artículo privado del aprendiz, set de 10 preguntas y respuestas;
-- capturas de artículo (`origin='reading_p8'`, `article_id`). No toca libros,
-- capítulos, H-501, H-302/H-303 existentes. Sin datos compartidos.
CREATE TABLE IF NOT EXISTS "content"."practice_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"title" text NOT NULL,
	"source_url" text,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"word_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_articles_title_check" CHECK (length("title") between 1 and 200),
	CONSTRAINT "practice_articles_url_check" CHECK ("source_url" is null or length("source_url") <= 500),
	CONSTRAINT "practice_articles_word_count_check" CHECK ("word_count" between 400 and 1200),
	CONSTRAINT "practice_articles_sections_check" CHECK (jsonb_typeof("sections") = 'array' and jsonb_array_length("sections") = 4)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "practice_articles_learner_fingerprint" ON "content"."practice_articles" USING btree ("learner_id","fingerprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "practice_articles_learner_created" ON "content"."practice_articles" USING btree ("learner_id","created_at");
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "article_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_article_id_practice_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "content"."practice_articles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "captures_learner_article" ON "content"."captures" USING btree ("learner_id","article_id");
--> statement-breakpoint
ALTER TABLE "content"."captures" DROP CONSTRAINT IF EXISTS "captures_origin_check";
--> statement-breakpoint
ALTER TABLE "content"."captures" DROP CONSTRAINT IF EXISTS "captures_origin_chapter_check";
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_check" CHECK ("origin" in ('reading','listening','reading_p8'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_origin_chapter_check" CHECK (
   ("origin" = 'reading' and "chapter_id" is not null and "article_id" is null)
   or ("origin" = 'listening' and "chapter_id" is null and "article_id" is null)
   or ("origin" = 'reading_p8' and "chapter_id" is null and "article_id" is not null)
 );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."reading_p8_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generation_attempts" integer DEFAULT 1 NOT NULL,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_p8_sets_status_check" CHECK ("status" in ('ready','failed')),
	CONSTRAINT "reading_p8_sets_attempts_check" CHECK ("generation_attempts" between 1 and 2),
	CONSTRAINT "reading_p8_sets_failure_check" CHECK (("status" = 'failed') = ("failure_code" is not null)),
	CONSTRAINT "reading_p8_sets_ready_ten_check" CHECK ("status" = 'failed' or jsonb_array_length("questions") = 10)
);
--> statement-breakpoint
ALTER TABLE "learner"."reading_p8_sets" ADD CONSTRAINT "reading_p8_sets_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."reading_p8_sets" ADD CONSTRAINT "reading_p8_sets_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "content"."practice_articles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reading_p8_sets_learner_article" ON "learner"."reading_p8_sets" USING btree ("learner_id","article_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reading_p8_sets_learner" ON "learner"."reading_p8_sets" USING btree ("learner_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."reading_p8_answers" (
	"set_id" uuid NOT NULL,
	"question_index" integer NOT NULL,
	"attempt_id" uuid NOT NULL,
	"chosen_section" text NOT NULL,
	"verdict" text NOT NULL,
	"evidence_section" text NOT NULL,
	"evidence_quote" text NOT NULL,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_p8_answers_pkey" PRIMARY KEY ("set_id","question_index"),
	CONSTRAINT "reading_p8_answers_question_check" CHECK ("question_index" between 1 and 10),
	CONSTRAINT "reading_p8_answers_section_check" CHECK ("chosen_section" in ('A','B','C','D')),
	CONSTRAINT "reading_p8_answers_verdict_check" CHECK ("verdict" in ('correct','incorrect')),
	CONSTRAINT "reading_p8_answers_evidence_section_check" CHECK ("evidence_section" in ('A','B','C','D'))
);
--> statement-breakpoint
ALTER TABLE "learner"."reading_p8_answers" ADD CONSTRAINT "reading_p8_answers_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "learner"."reading_p8_sets"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."reading_p8_answers" ADD CONSTRAINT "reading_p8_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "learner"."attempts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reading_p8_answers_attempt" ON "learner"."reading_p8_answers" USING btree ("attempt_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reading_p8_answers_set" ON "learner"."reading_p8_answers" USING btree ("set_id");
