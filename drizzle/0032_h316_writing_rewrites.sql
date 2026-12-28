CREATE TABLE "assessment"."writing_rewrites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"base_evaluation_id" uuid NOT NULL REFERENCES "assessment"."evaluations"("id"),
	"v2_text" text NOT NULL,
	"v2_attempt_id" uuid NOT NULL,
	"v2_evaluation_id" uuid NOT NULL REFERENCES "assessment"."evaluations"("id"),
	"comparison" jsonb,
	"submitted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assessment"."writing_rewrites" ADD CONSTRAINT "writing_rewrites_base_unique" UNIQUE ("base_evaluation_id");
--> statement-breakpoint
ALTER TABLE "assessment"."writing_rewrites" ADD CONSTRAINT "writing_rewrites_v2_unique" UNIQUE ("v2_evaluation_id");
--> statement-breakpoint
CREATE INDEX "writing_rewrites_learner_idx" ON "assessment"."writing_rewrites" USING btree ("learner_id");
