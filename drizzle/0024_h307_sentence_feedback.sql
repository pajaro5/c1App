CREATE TABLE "learner"."sentence_feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"learner_item_id" uuid,
	"sense_id" uuid,
	"status" text NOT NULL,
	"verdict" text,
	"explanation" text,
	"example" text,
	"failure_code" text,
	"prompt_version" text DEFAULT 'sentence-feedback-v1' NOT NULL,
	"reported" boolean DEFAULT false NOT NULL,
	"reported_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sentence_feedback_status_check" CHECK ("status" in ('done', 'failed', 'not_authorized')),
	CONSTRAINT "sentence_feedback_verdict_check" CHECK ("verdict" is null or "verdict" in ('correct', 'minor', 'incorrect')),
	CONSTRAINT "sentence_feedback_failure_code_check" CHECK ("failure_code" is null or "failure_code" in ('timeout', 'network', 'invalid_output', 'provider_error')),
	CONSTRAINT "sentence_feedback_status_shape_check" CHECK (
		("status" = 'done' and "verdict" is not null and "explanation" is not null and "failure_code" is null)
		or ("status" = 'failed' and "verdict" is null and "explanation" is null and "example" is null and "failure_code" is not null)
		or ("status" = 'not_authorized' and "verdict" is null and "explanation" is null and "example" is null and "failure_code" is null)
	)
);
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "learner"."attempts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_learner_item_id_learner_items_id_fk" FOREIGN KEY ("learner_item_id") REFERENCES "learner"."learner_items"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "sentence_feedback_attempt_unique" ON "learner"."sentence_feedback" USING btree ("attempt_id");
--> statement-breakpoint
CREATE INDEX "sentence_feedback_learner" ON "learner"."sentence_feedback" USING btree ("learner_id");
--> statement-breakpoint
CREATE INDEX "sentence_feedback_reported" ON "learner"."sentence_feedback" USING btree ("reported_at") WHERE "reported" = true;
