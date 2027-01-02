CREATE TABLE IF NOT EXISTS "learner"."generated_exercises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"part" integer NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"generation_version" text DEFAULT 'v1' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prompt_version" text,
	"validator_prompt_version" text,
	"model" text,
	"provider" text,
	"validator_passed" boolean DEFAULT false NOT NULL,
	"failure_code" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"reported_at" timestamp with time zone,
	"reported_reason" text,
	"audio_key" text,
	"audio_mime" text,
	"audio_chars" integer,
	"audio_duration_ms" integer,
	"cached" boolean DEFAULT false NOT NULL,
	"last_served_at" timestamp with time zone,
	"validated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generated_exercises_kind_check" CHECK ("kind" in ('uoe','listening','speaking_question')),
	CONSTRAINT "generated_exercises_part_check" CHECK (("kind" = 'uoe' and "part" between 1 and 4) or ("kind" = 'listening' and "part" in (1,2,3)) or ("kind" = 'speaking_question' and "part" = 1)),
	CONSTRAINT "generated_exercises_status_check" CHECK ("status" in ('requested','generating','validating','validated','rejected','reported','retired')),
	CONSTRAINT "generated_exercises_failure_check" CHECK ("status" <> 'rejected' or "failure_code" is not null),
	CONSTRAINT "generated_exercises_reported_check" CHECK ("status" <> 'reported' or "reported_at" is not null),
	CONSTRAINT "generated_exercises_reason_len" CHECK ("reported_reason" is null or length("reported_reason") <= 300),
	CONSTRAINT "generated_exercises_attempts_check" CHECK ("attempt_count" between 0 and 2)
);
--> statement-breakpoint
ALTER TABLE "learner"."generated_exercises" ADD CONSTRAINT "generated_exercises_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "generated_exercises_learner_kind" ON "learner"."generated_exercises" USING btree ("learner_id","kind","part","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "generated_exercises_learner_created" ON "learner"."generated_exercises" USING btree ("learner_id","created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "learner"."generated_exercise_audio" (
	"exercise_id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"bytes" bytea NOT NULL,
	"chars" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learner"."generated_exercise_audio" ADD CONSTRAINT "generated_exercise_audio_exercise_id_fkey" FOREIGN KEY ("exercise_id") REFERENCES "learner"."generated_exercises"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."generated_exercise_audio" ADD CONSTRAINT "generated_exercise_audio_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "generated_exercise_audio_learner" ON "learner"."generated_exercise_audio" USING btree ("learner_id");
