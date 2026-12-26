ALTER TABLE "learner"."drafts" ADD COLUMN "task" jsonb;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "task_prompt_version" text;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "task_generated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "source" text DEFAULT 'book' NOT NULL;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD CONSTRAINT "drafts_source_check" CHECK ("source" in ('book','bank'));
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "attempt_id" uuid;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "evaluation_id" uuid;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "submitted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "learner"."drafts" ADD COLUMN "chunk_usage" jsonb;
