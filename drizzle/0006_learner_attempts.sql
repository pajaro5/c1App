CREATE SEQUENCE "learner"."attempts_server_seq";--> statement-breakpoint
CREATE TABLE "learner"."attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"learner_item_id" uuid,
	"task_id" uuid,
	"activity_type" text NOT NULL,
	"track" text,
	"exam_part" text NOT NULL,
	"subskill_codes" text[] NOT NULL,
	"verb" text NOT NULL,
	"response" jsonb NOT NULL,
	"result" jsonb,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"exam_item_id" uuid,
	"family" text,
	"clock_skew" boolean DEFAULT false NOT NULL,
	"server_seq" bigint DEFAULT nextval('learner.attempts_server_seq') NOT NULL,
	CONSTRAINT "attempts_track_check" CHECK ("learner"."attempts"."track" is null or "learner"."attempts"."track" in ('receptive','productive')),
	CONSTRAINT "attempts_family_check" CHECK ("learner"."attempts"."family" is null or "learner"."attempts"."family" in ('recognition','cued_recall','production','free_production','first_encounter','self_reported')),
	CONSTRAINT "attempts_subskill_codes_check" CHECK (cardinality("learner"."attempts"."subskill_codes") >= 1)
);
--> statement-breakpoint
CREATE TABLE "learner"."review_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"learner_item_id" uuid NOT NULL,
	"track" text NOT NULL,
	"grade" text NOT NULL,
	"state_before" text NOT NULL,
	"state_after" text NOT NULL,
	"fsrs_before" jsonb,
	"fsrs_after" jsonb NOT NULL,
	"mapping_version" text NOT NULL,
	"params_version" text NOT NULL,
	"fsrs_lib_version" text NOT NULL,
	"reviewed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "review_logs_track_check" CHECK ("learner"."review_logs"."track" in ('receptive','productive')),
	CONSTRAINT "review_logs_grade_check" CHECK ("learner"."review_logs"."grade" in ('again','hard','good','easy')),
	CONSTRAINT "review_logs_state_before_check" CHECK ("learner"."review_logs"."state_before" in ('captured','noticed','recognized','produced_cued','produced_free','transferred')),
	CONSTRAINT "review_logs_state_after_check" CHECK ("learner"."review_logs"."state_after" in ('captured','noticed','recognized','produced_cued','produced_free','transferred'))
);
--> statement-breakpoint
ALTER TABLE "learner"."attempts" ADD CONSTRAINT "attempts_learner_item_id_learner_items_id_fk" FOREIGN KEY ("learner_item_id") REFERENCES "learner"."learner_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."review_logs" ADD CONSTRAINT "review_logs_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "learner"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."review_logs" ADD CONSTRAINT "review_logs_learner_item_id_learner_items_id_fk" FOREIGN KEY ("learner_item_id") REFERENCES "learner"."learner_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_learner_occurred" ON "learner"."attempts" USING btree ("learner_id","occurred_at");--> statement-breakpoint
CREATE INDEX "attempts_item" ON "learner"."attempts" USING btree ("learner_item_id","occurred_at") WHERE "learner"."attempts"."learner_item_id" is not null;--> statement-breakpoint
CREATE INDEX "attempts_learner_seq" ON "learner"."attempts" USING btree ("learner_id","server_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "review_logs_attempt_unique" ON "learner"."review_logs" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "review_logs_item" ON "learner"."review_logs" USING btree ("learner_item_id","reviewed_at");
--> statement-breakpoint
-- H-002: FK entre esquemas declaradas a mano en el SQL de la migración
-- (el schema de Drizzle de learner no importa identity/content). Las FK
-- locales (attempts.learner_item_id, review_logs.attempt_id,
-- review_logs.learner_item_id) sí las generó Drizzle. Conservar al regenerar.
ALTER TABLE "learner"."attempts" ADD CONSTRAINT "attempts_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner"."attempts" ADD CONSTRAINT "attempts_exam_item_id_exam_items_id_fk" FOREIGN KEY ("exam_item_id") REFERENCES "content"."exam_items"("id") ON UPDATE no action ON DELETE no action;