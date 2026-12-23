CREATE SCHEMA "learner";
--> statement-breakpoint
CREATE TABLE "learner"."learner_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"sense_id" uuid,
	"structure_id" uuid,
	"mastery_state" text NOT NULL,
	"receptive_fsrs" jsonb,
	"productive_fsrs" jsonb,
	"advance_days" date[] DEFAULT '{}'::date[] NOT NULL,
	"consecutive_again" jsonb DEFAULT '{"receptive": 0, "productive": 0}'::jsonb NOT NULL,
	"origin" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learner_items_mastery_state_check" CHECK ("learner"."learner_items"."mastery_state" in ('captured','noticed','recognized','produced_cued','produced_free','transferred')),
	CONSTRAINT "learner_items_origin_check" CHECK ("learner"."learner_items"."origin" in ('capture','core','placement','tutor')),
	CONSTRAINT "learner_items_exactly_one_target" CHECK (("learner"."learner_items"."sense_id" is null) <> ("learner"."learner_items"."structure_id" is null)),
	CONSTRAINT "learner_items_receptive_required" CHECK ("learner"."learner_items"."mastery_state" = 'captured' or "learner"."learner_items"."receptive_fsrs" is not null),
	CONSTRAINT "learner_items_productive_required" CHECK ("learner"."learner_items"."mastery_state" in ('captured','noticed') or "learner"."learner_items"."productive_fsrs" is not null)
);
--> statement-breakpoint
CREATE TABLE "learner"."profiles" (
	"learner_id" uuid PRIMARY KEY NOT NULL,
	"timezone" text DEFAULT 'America/Bogota' NOT NULL,
	"session_target_minutes" integer DEFAULT 18 NOT NULL,
	"new_items_per_day" integer DEFAULT 10 NOT NULL,
	"core_pace_per_day" integer DEFAULT 4 NOT NULL,
	"speech_locale" text DEFAULT 'en-US' NOT NULL,
	"sessions_per_week" integer DEFAULT 6 NOT NULL,
	"session_days" smallint[] DEFAULT '{1,2,3,4,5,6}'::smallint[] NOT NULL,
	"exam_date" date,
	"horizon_months" integer DEFAULT 12 NOT NULL,
	"interests" text[] DEFAULT '{}'::text[] NOT NULL,
	"self_assessment" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_session_target_minutes_check" CHECK ("learner"."profiles"."session_target_minutes" between 5 and 60),
	CONSTRAINT "profiles_speech_locale_check" CHECK ("learner"."profiles"."speech_locale" in ('en-US','en-GB')),
	CONSTRAINT "profiles_sessions_per_week_check" CHECK ("learner"."profiles"."sessions_per_week" between 2 and 7),
	CONSTRAINT "profiles_horizon_months_check" CHECK ("learner"."profiles"."horizon_months" >= 1),
	CONSTRAINT "profiles_session_days_check" CHECK ("learner"."profiles"."session_days" <@ array[1,2,3,4,5,6,7]::smallint[])
);
--> statement-breakpoint
CREATE UNIQUE INDEX "learner_items_one_per_sense" ON "learner"."learner_items" USING btree ("learner_id","sense_id") WHERE "learner"."learner_items"."sense_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "learner_items_one_per_structure" ON "learner"."learner_items" USING btree ("learner_id","structure_id") WHERE "learner"."learner_items"."structure_id" is not null;--> statement-breakpoint
CREATE INDEX "learner_items_learner" ON "learner"."learner_items" USING btree ("learner_id");
--> statement-breakpoint
-- FKs entre esquemas declaradas a mano en SQL (H-002: learner no importa los
-- schemas de identity/content). El snapshot de Drizzle no las incluye; no las
-- borres al regenerar. Si content/identity cambian de nombre, nueva migración.
ALTER TABLE "learner"."profiles" ADD CONSTRAINT "profiles_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_sense_id_lexical_senses_id_fk" FOREIGN KEY ("sense_id") REFERENCES "content"."lexical_senses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD CONSTRAINT "learner_items_structure_id_grammar_structures_id_fk" FOREIGN KEY ("structure_id") REFERENCES "content"."grammar_structures"("id") ON DELETE no action ON UPDATE no action;