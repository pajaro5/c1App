ALTER TABLE "assessment"."speech_assessments" ALTER COLUMN "context" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "assessment"."speech_assessments" ADD COLUMN "reference_text" text;--> statement-breakpoint
ALTER TABLE "assessment"."speech_assessments" ADD CONSTRAINT "speech_assessments_context_check" CHECK ("assessment"."speech_assessments"."context" in ('speaking_eval', 'shadowing'));