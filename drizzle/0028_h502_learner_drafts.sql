CREATE TABLE "learner"."drafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"kind" text DEFAULT 'weekly_writing' NOT NULL,
	"week_start" date NOT NULL,
	"genre" text NOT NULL,
	"plan" jsonb,
	"plan_skipped" boolean DEFAULT false NOT NULL,
	"skip_streak" integer DEFAULT 0 NOT NULL,
	"text" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "drafts_kind_check" CHECK ("kind" in ('weekly_writing')),
	CONSTRAINT "drafts_genre_check" CHECK ("genre" in ('essay','email_letter','proposal','report','review'))
);
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD CONSTRAINT "drafts_learner_kind_week_unique" UNIQUE ("learner_id", "kind", "week_start");
--> statement-breakpoint
CREATE INDEX "drafts_learner_week" ON "learner"."drafts" USING btree ("learner_id", "week_start");
