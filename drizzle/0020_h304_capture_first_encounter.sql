CREATE TABLE "learner"."first_encounter_pending" (
	"learner_item_id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"pending_for" date NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "learner"."first_encounter_pending" ADD CONSTRAINT "first_encounter_pending_learner_item_id_learner_items_id_fk" FOREIGN KEY ("learner_item_id") REFERENCES "learner"."learner_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "first_encounter_pending_learner_for" ON "learner"."first_encounter_pending" USING btree ("learner_id","pending_for");