CREATE SCHEMA "planning";
--> statement-breakpoint
CREATE TABLE "planning"."plan_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"author_kind" text NOT NULL,
	"kind" text NOT NULL,
	"skill" text,
	"params" jsonb NOT NULL,
	"reason" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"status" text DEFAULT 'active' NOT NULL,
	"superseded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_adjustments_author_kind_check" CHECK ("planning"."plan_adjustments"."author_kind" in ('ai_tutor','learner')),
	CONSTRAINT "plan_adjustments_kind_check" CHECK ("planning"."plan_adjustments"."kind" in ('weight','focus','pace','exam_date','task','pin','core','pause')),
	CONSTRAINT "plan_adjustments_skill_check" CHECK ("planning"."plan_adjustments"."skill" is null or "planning"."plan_adjustments"."skill" in ('reading','use_of_english','writing','listening','speaking')),
	CONSTRAINT "plan_adjustments_reason_len" CHECK (length("planning"."plan_adjustments"."reason") between 5 and 280),
	CONSTRAINT "plan_adjustments_status_check" CHECK ("planning"."plan_adjustments"."status" in ('active','expired','superseded','revoked')),
	CONSTRAINT "plan_adjustments_valid_to_required" CHECK ("planning"."plan_adjustments"."kind" not in ('weight','pause') or "planning"."plan_adjustments"."valid_to" is not null),
	CONSTRAINT "plan_adjustments_max_weeks" CHECK ("planning"."plan_adjustments"."valid_to" is null or "planning"."plan_adjustments"."valid_to" <= "planning"."plan_adjustments"."valid_from" + 56),
	CONSTRAINT "plan_adjustments_valid_range" CHECK ("planning"."plan_adjustments"."valid_to" is null or "planning"."plan_adjustments"."valid_to" >= "planning"."plan_adjustments"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "planning"."plan_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"algorithm_version" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"allocation" jsonb NOT NULL,
	"slots" jsonb NOT NULL,
	"writing_genre" text NOT NULL,
	"guards_applied" jsonb NOT NULL,
	"explanations" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_snapshots_status_check" CHECK ("planning"."plan_snapshots"."status" in ('provisional','validated')),
	CONSTRAINT "plan_snapshots_version_check" CHECK ("planning"."plan_snapshots"."version" >= 1),
	CONSTRAINT "plan_snapshots_algorithm_check" CHECK ("planning"."plan_snapshots"."algorithm_version" = 'plan-v1'),
	CONSTRAINT "plan_snapshots_writing_genre_check" CHECK ("planning"."plan_snapshots"."writing_genre" in ('essay','email_letter','proposal','report','review'))
);
--> statement-breakpoint
CREATE TABLE "planning"."slot_completions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"plan_snapshot_id" uuid NOT NULL,
	"slot_key" text NOT NULL,
	"skill" text NOT NULL,
	"kind" text NOT NULL,
	"reflection" text NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slot_completions_skill_check" CHECK ("planning"."slot_completions"."skill" in ('reading','use_of_english','writing','listening','speaking')),
	CONSTRAINT "slot_completions_kind_check" CHECK ("planning"."slot_completions"."kind" in ('self_reported','weekly_writing')),
	CONSTRAINT "slot_completions_reflection_len" CHECK (length("planning"."slot_completions"."reflection") between 1 and 280)
);
--> statement-breakpoint
ALTER TABLE "planning"."slot_completions" ADD CONSTRAINT "slot_completions_plan_snapshot_id_plan_snapshots_id_fk" FOREIGN KEY ("plan_snapshot_id") REFERENCES "planning"."plan_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_adjustments_one_active" ON "planning"."plan_adjustments" USING btree ("learner_id","kind",coalesce("skill", '*')) WHERE "planning"."plan_adjustments"."status" = 'active';--> statement-breakpoint
CREATE INDEX "plan_adjustments_learner" ON "planning"."plan_adjustments" USING btree ("learner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_snapshots_learner_week_version" ON "planning"."plan_snapshots" USING btree ("learner_id","week_start","version");--> statement-breakpoint
CREATE INDEX "plan_snapshots_learner_week" ON "planning"."plan_snapshots" USING btree ("learner_id","week_start");--> statement-breakpoint
CREATE UNIQUE INDEX "slot_completions_learner_snapshot_slot" ON "planning"."slot_completions" USING btree ("learner_id","plan_snapshot_id","slot_key");--> statement-breakpoint
CREATE INDEX "slot_completions_learner" ON "planning"."slot_completions" USING btree ("learner_id");
--> statement-breakpoint
-- H-002: FK entre esquemas declaradas a mano en el SQL de la migración (el
-- schema de Drizzle de planning no importa identity). Las FK locales
-- (slot_completions.plan_snapshot_id → plan_snapshots) sí las generó Drizzle.
-- Al regenerar migraciones, conservar estas líneas; si identity.users cambia
-- de nombre/clave, añadir una migración nueva.
ALTER TABLE "planning"."plan_snapshots" ADD CONSTRAINT "plan_snapshots_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning"."plan_adjustments" ADD CONSTRAINT "plan_adjustments_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning"."slot_completions" ADD CONSTRAINT "slot_completions_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning"."plan_adjustments" ADD CONSTRAINT "plan_adjustments_superseded_by_plan_adjustments_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "planning"."plan_adjustments"("id") ON UPDATE no action ON DELETE no action;