CREATE TABLE "learner"."contexts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"learner_item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text" text NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"server_seq" bigint NOT NULL,
	CONSTRAINT "contexts_kind_check" CHECK ("learner"."contexts"."kind" in ('authentic','personal','book')),
	CONSTRAINT "contexts_text_length_check" CHECK (length("learner"."contexts"."text") <= 400)
);
--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD COLUMN "capture_id" uuid;--> statement-breakpoint
ALTER TABLE "learner"."contexts" ADD CONSTRAINT "contexts_learner_item_id_learner_items_id_fk" FOREIGN KEY ("learner_item_id") REFERENCES "learner"."learner_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contexts_item" ON "learner"."contexts" USING btree ("learner_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contexts_item_source" ON "learner"."contexts" USING btree ("learner_item_id","source") WHERE "learner"."contexts"."source" is not null;--> statement-breakpoint
CREATE INDEX "contexts_learner_seq" ON "learner"."contexts" USING btree ("learner_id","server_seq");
--> statement-breakpoint
-- H-303: `learner.contexts.server_seq` (cursor de pull del dueño) lo asigna el
-- trigger `contexts_set_server_seq` en INSERT/UPDATE; la aplicación no lo escribe.
CREATE TRIGGER "contexts_set_server_seq" BEFORE INSERT OR UPDATE ON "learner"."contexts" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();
