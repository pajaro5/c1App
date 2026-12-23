CREATE TABLE "assessment"."estimates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"skill" text NOT NULL,
	"mean" numeric(5,1) NOT NULL,
	"lo" numeric(5,1) NOT NULL,
	"hi" numeric(5,1) NOT NULL,
	"provisional" boolean NOT NULL,
	"source" text NOT NULL,
	"model_version" text NOT NULL,
	"evidence_count" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"sd" numeric(4,1) DEFAULT 15 NOT NULL,
	"conversion_version" text DEFAULT 'conversion-v1' NOT NULL,
	CONSTRAINT "estimates_skill_check" CHECK ("assessment"."estimates"."skill" in ('reading', 'use_of_english', 'writing', 'listening', 'speaking')),
	CONSTRAINT "estimates_source_check" CHECK ("assessment"."estimates"."source" in ('self_assessment', 'placement', 'practice', 'mock')),
	CONSTRAINT "estimates_interval_check" CHECK ("assessment"."estimates"."lo" <= "assessment"."estimates"."mean" and "assessment"."estimates"."mean" <= "assessment"."estimates"."hi"),
	CONSTRAINT "estimates_sd_check" CHECK ("assessment"."estimates"."sd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "assessment"."score_observations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"skill" text NOT NULL,
	"source" text NOT NULL,
	"ref_id" uuid,
	"raw" numeric(5,1),
	"raw_max" numeric(5,1),
	"scale_score" numeric(5,1) NOT NULL,
	"below_scale" boolean DEFAULT false NOT NULL,
	"sd" numeric(4,1) NOT NULL,
	"conversion_version" text NOT NULL,
	"superseded_by" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "score_observations_skill_check" CHECK ("assessment"."score_observations"."skill" in ('reading', 'use_of_english', 'writing', 'listening', 'speaking')),
	CONSTRAINT "score_observations_source_check" CHECK ("assessment"."score_observations"."source" in ('self_assessment', 'placement', 'part_practice', 'production_llm', 'section_mock', 'full_mock'))
);
--> statement-breakpoint
CREATE INDEX "estimates_current" ON "assessment"."estimates" USING btree ("learner_id","skill","computed_at" DESC);--> statement-breakpoint
CREATE INDEX "score_obs_learner" ON "assessment"."score_observations" USING btree ("learner_id","skill","occurred_at");--> statement-breakpoint
-- Self-FK declarada a mano en SQL (el snapshot de Drizzle no la incluye; no la borres
-- al regenerar). Es la única FK dentro del propio esquema assessment.
ALTER TABLE "assessment"."score_observations" ADD CONSTRAINT "score_observations_superseded_by_score_observations_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "assessment"."score_observations"("id") ON DELETE no action ON UPDATE no action;
