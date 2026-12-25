CREATE TABLE "assessment"."evaluations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"kind" text DEFAULT 'writing' NOT NULL,
	"genre" text,
	"task_ref" text NOT NULL,
	"status" text NOT NULL,
	"output" jsonb,
	"runs" jsonb,
	"low_confidence" boolean DEFAULT false NOT NULL,
	"low_confidence_source" text,
	"sigma" integer,
	"bands" jsonb,
	"self_assessment" jsonb,
	"self_assessment_at" timestamp with time zone,
	"rubric_version" text NOT NULL,
	"prompt_version" text NOT NULL,
	"anchor_set_version" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"calibrated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "evaluations_attempt_unique" UNIQUE("attempt_id"),
	CONSTRAINT "evaluations_kind_check" CHECK ("assessment"."evaluations"."kind" in ('writing', 'speaking')),
	CONSTRAINT "evaluations_status_check" CHECK ("assessment"."evaluations"."status" in ('queued', 'running', 'completed', 'changed', 'partial', 'pending', 'not_authorized')),
	CONSTRAINT "evaluations_low_confidence_source_check" CHECK ("assessment"."evaluations"."low_confidence_source" is null or "assessment"."evaluations"."low_confidence_source" in ('calibration', 'dispersion', 'both')),
	CONSTRAINT "evaluations_sigma_check" CHECK ("assessment"."evaluations"."sigma" is null or "assessment"."evaluations"."sigma" in (10, 15))
);
--> statement-breakpoint
CREATE INDEX "evaluations_learner_created" ON "assessment"."evaluations" USING btree ("learner_id","created_at");--> statement-breakpoint
CREATE INDEX "evaluations_status" ON "assessment"."evaluations" USING btree ("status");