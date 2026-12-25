CREATE SCHEMA "ai";
--> statement-breakpoint
CREATE TABLE "ai"."usage_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text,
	"rubric_version" text,
	"prompt_tokens" integer DEFAULT 0 NOT NULL,
	"completion_tokens" integer DEFAULT 0 NOT NULL,
	"total_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"error_code" text,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assessment"."calibration_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"prompt_version" text NOT NULL,
	"rubric_version" text NOT NULL,
	"anchor_set_version" text NOT NULL,
	"model" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"passed" boolean NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"auto_trigger" jsonb,
	"external_reference" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decision" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"decision_reason" text,
	CONSTRAINT "calibration_runs_decision_check" CHECK ("assessment"."calibration_runs"."decision" in ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE INDEX "usage_ledger_learner_at" ON "ai"."usage_ledger" USING btree ("learner_id","at");--> statement-breakpoint
CREATE INDEX "usage_ledger_at" ON "ai"."usage_ledger" USING btree ("at");--> statement-breakpoint
CREATE INDEX "calibration_runs_combo" ON "assessment"."calibration_runs" USING btree ("prompt_version","rubric_version","anchor_set_version","model","run_at");--> statement-breakpoint
CREATE INDEX "calibration_runs_run_at" ON "assessment"."calibration_runs" USING btree ("run_at");