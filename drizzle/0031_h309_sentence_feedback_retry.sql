ALTER TABLE "learner"."sentence_feedback" ADD COLUMN "tip_fragment" text;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD COLUMN "tip_note" text;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD COLUMN "context" jsonb;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD COLUMN "retry_of" uuid;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD COLUMN "retry_index" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_tip_shape_check" CHECK (("tip_fragment" is null and "tip_note" is null) or ("tip_fragment" is not null and "tip_note" is not null));
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_tip_status_check" CHECK ("status" = 'done' or ("tip_fragment" is null and "tip_note" is null));
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_retry_shape_check" CHECK (("retry_of" is null and "retry_index" = 0) or ("retry_of" is not null and "retry_index" in (1, 2)));
--> statement-breakpoint
ALTER TABLE "learner"."sentence_feedback" ADD CONSTRAINT "sentence_feedback_retry_of_attempts_id_fk" FOREIGN KEY ("retry_of") REFERENCES "learner"."attempts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "sentence_feedback_retry_unique" ON "learner"."sentence_feedback" USING btree ("retry_of","retry_index") WHERE "retry_of" is not null;
