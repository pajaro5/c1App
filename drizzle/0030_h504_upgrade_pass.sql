CREATE TABLE "learner"."upgrade_passes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL REFERENCES "learner"."drafts"("id"),
	"week_start" date NOT NULL,
	"genre" text NOT NULL,
	"base_evaluation_id" uuid NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"v2_text" text,
	"v2_attempt_id" uuid,
	"v2_evaluation_id" uuid,
	"comparison" jsonb,
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learner"."upgrade_passes" ADD CONSTRAINT "upgrade_passes_draft_unique" UNIQUE ("draft_id");
--> statement-breakpoint
CREATE INDEX "upgrade_passes_learner_week" ON "learner"."upgrade_passes" USING btree ("learner_id", "week_start");
--> statement-breakpoint
CREATE TABLE "learner"."upgrade_dismissals" (
	"learner_id" uuid NOT NULL,
	"feature_key" text NOT NULL,
	"genre" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "upgrade_dismissals_pk" PRIMARY KEY ("learner_id", "feature_key", "genre")
);
