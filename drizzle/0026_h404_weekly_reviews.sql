CREATE SCHEMA IF NOT EXISTS "coaching";
--> statement-breakpoint
CREATE TABLE "coaching"."weekly_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"decision" text NOT NULL,
	"decision_reason" text,
	"plan_adjustment_id" uuid,
	"message" text NOT NULL,
	"message_source" text NOT NULL,
	"student_note" text,
	"status" text NOT NULL,
	"no_production" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"opened_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"mode" text DEFAULT 'weekly' NOT NULL,
	"signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "weekly_reviews_mode_check" CHECK ("mode" in ('initial_assessment', 'weekly'))
);
--> statement-breakpoint
ALTER TABLE "coaching"."weekly_reviews" ADD CONSTRAINT "weekly_reviews_learner_week_unique" UNIQUE ("learner_id", "week_start");
--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_reviews_initial_unique" ON "coaching"."weekly_reviews" USING btree ("learner_id") WHERE "mode" = 'initial_assessment';
--> statement-breakpoint
CREATE INDEX "weekly_reviews_learner_week" ON "coaching"."weekly_reviews" USING btree ("learner_id", "week_start");
