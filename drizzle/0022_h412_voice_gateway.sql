CREATE TABLE "ai"."tts_cache" (
	"hash" text PRIMARY KEY NOT NULL,
	"audio_data" text NOT NULL,
	"mime" text NOT NULL,
	"voice" text NOT NULL,
	"locale" text NOT NULL,
	"format" text NOT NULL,
	"provider" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assessment"."speech_assessments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"learner_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"scripted" boolean DEFAULT false NOT NULL,
	"context" text DEFAULT 'speaking' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"accuracy" numeric(5, 2),
	"fluency" numeric(5, 2),
	"completeness" numeric(5, 2),
	"prosody" numeric(5, 2),
	"transcript" text,
	"words" jsonb,
	"audio_key" text,
	"audio_data" text,
	"audio_mime" text,
	"audio_delete_after" timestamp with time zone,
	"provider" text,
	"provider_version" text,
	"failure_code" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "speech_assessments_attempt_unique" UNIQUE("attempt_id"),
	CONSTRAINT "speech_assessments_locale_check" CHECK ("assessment"."speech_assessments"."locale" in ('en-US', 'en-GB')),
	CONSTRAINT "speech_assessments_status_check" CHECK ("assessment"."speech_assessments"."status" in ('pending', 'done', 'unavailable')),
	CONSTRAINT "speech_assessments_prosody_check" CHECK ("assessment"."speech_assessments"."locale" = 'en-US' or "assessment"."speech_assessments"."prosody" is null)
);
--> statement-breakpoint
CREATE TABLE "assessment"."speech_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"assessment_id" uuid NOT NULL,
	"learner_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "capability" text DEFAULT 'llm' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "units" numeric(12, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "unit" text DEFAULT 'tokens' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "price_version" text;--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "cached" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai"."usage_ledger" ADD COLUMN "outcome" text;--> statement-breakpoint
CREATE INDEX "speech_assessments_learner_created" ON "assessment"."speech_assessments" USING btree ("learner_id","created_at");--> statement-breakpoint
CREATE INDEX "speech_assessments_status" ON "assessment"."speech_assessments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "speech_outbox_created" ON "assessment"."speech_outbox" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "usage_ledger_capability_learner" ON "ai"."usage_ledger" USING btree ("capability","learner_id","at");