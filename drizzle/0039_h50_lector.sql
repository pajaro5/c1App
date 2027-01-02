-- Encargo final 50–55 · lector rediseñado (H-301/H-302/H-303/H-308/H-314).
-- Aditiva: posición de lectura por parte, campos de decisión de repaso y
-- comprobación de significado en capturas, y retiro de ítems al cambiar el
-- significado. No borra ni reescribe datos; triage_*/zipf quedan como legado.
CREATE TABLE IF NOT EXISTS "learner"."reading_positions" (
	"learner_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"page_index" integer DEFAULT 0 NOT NULL,
	"anchor_offset" integer DEFAULT 0 NOT NULL,
	"font_scale" text DEFAULT 'm' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_positions_learner_id_chapter_id_pk" PRIMARY KEY("learner_id","chapter_id")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."reading_positions" ADD CONSTRAINT "reading_positions_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."reading_positions" ADD CONSTRAINT "reading_positions_chapter_id_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "content"."chapters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reading_positions_learner_updated" ON "learner"."reading_positions" USING btree ("learner_id","updated_at");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."reading_positions" ADD CONSTRAINT "reading_positions_page_index_check" CHECK ("page_index" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."reading_positions" ADD CONSTRAINT "reading_positions_anchor_offset_check" CHECK ("anchor_offset" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."reading_positions" ADD CONSTRAINT "reading_positions_font_scale_check" CHECK ("font_scale" in ('s','m','l'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "review_choice" text;
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "review_reason" text;
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "meaning_status" text DEFAULT 'unverified' NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "meaning_checked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "content"."captures" ADD COLUMN IF NOT EXISTS "reported_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_review_choice_check" CHECK ("review_choice" is null or "review_choice" in ('review','skip'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_review_reason_check" CHECK ("review_reason" is null or "review_reason" in ('looked_up','book_specific','rare_word','user'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_meaning_status_check" CHECK ("meaning_status" in ('verified','unverified','reported'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD COLUMN IF NOT EXISTS "retired_at" timestamp with time zone;
