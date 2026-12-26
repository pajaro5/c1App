ALTER TABLE "assessment"."evaluations" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "assessment"."evaluations" ADD COLUMN "parent_evaluation_id" uuid;
--> statement-breakpoint
ALTER TABLE "assessment"."evaluations" ADD COLUMN "superseded_by" uuid;
--> statement-breakpoint
ALTER TABLE "assessment"."evaluations" ADD COLUMN "changed_criterion" text;
--> statement-breakpoint
ALTER TABLE "assessment"."evaluations" ADD COLUMN "changed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "assessment"."evaluations" DROP CONSTRAINT "evaluations_attempt_unique";
--> statement-breakpoint
CREATE UNIQUE INDEX "evaluations_attempt_root_unique" ON "assessment"."evaluations" USING btree ("attempt_id") WHERE "parent_evaluation_id" IS NULL;
--> statement-breakpoint
CREATE INDEX "evaluations_parent_idx" ON "assessment"."evaluations" USING btree ("parent_evaluation_id");
--> statement-breakpoint
CREATE TABLE "assessment"."challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"evaluation_id" uuid NOT NULL REFERENCES "assessment"."evaluations"("id"),
	"learner_id" uuid NOT NULL,
	"criterion" text NOT NULL,
	"quote" text NOT NULL,
	"quote_start" integer NOT NULL,
	"quote_end" integer NOT NULL,
	"reason" text,
	"original_band" integer NOT NULL,
	"requested_band" integer NOT NULL,
	"status" text NOT NULL,
	"rerun_band" integer,
	"rerun_evaluation_id" uuid,
	"panel_bands" jsonb,
	"panel_runs" jsonb,
	"panel_candidate" boolean DEFAULT false NOT NULL,
	"final_band" integer,
	"final_evaluation_id" uuid,
	"failure_code" text,
	"escalated_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "challenges_criterion_check" CHECK ("criterion" in ('content','communicative_achievement','organisation','language')),
	CONSTRAINT "challenges_status_check" CHECK ("status" in ('queued','running','kept','changed','panel_queued','panel_running','panel_kept','panel_changed','pending','not_authorized')),
	CONSTRAINT "challenges_bands_check" CHECK ("original_band" between 0 and 5 and "requested_band" between 0 and 5 and "rerun_band" is null or "rerun_band" between 0 and 5 and "final_band" is null or "final_band" between 0 and 5)
);
--> statement-breakpoint
ALTER TABLE "assessment"."challenges" ADD CONSTRAINT "challenges_evaluation_criterion_unique" UNIQUE ("evaluation_id", "criterion");
--> statement-breakpoint
CREATE UNIQUE INDEX "challenges_one_open" ON "assessment"."challenges" USING btree ("evaluation_id") WHERE "status" in ('queued','running','panel_queued','panel_running');
--> statement-breakpoint
CREATE INDEX "challenges_learner_idx" ON "assessment"."challenges" USING btree ("learner_id");
--> statement-breakpoint
CREATE TABLE "assessment"."challenge_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"challenge_id" uuid NOT NULL,
	"evaluation_id" uuid NOT NULL,
	"learner_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "challenge_outbox_created" ON "assessment"."challenge_outbox" USING btree ("created_at");
