CREATE TABLE "planning"."practice_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"local_day" date NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review_finished_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"one_chunk_item_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "practice_sessions_learner_day" ON "planning"."practice_sessions" USING btree ("learner_id","local_day");--> statement-breakpoint
CREATE INDEX "practice_sessions_learner" ON "planning"."practice_sessions" USING btree ("learner_id","started_at");
--> statement-breakpoint
-- H-002: FK entre esquemas declarada a mano en el SQL de la migración
-- (el schema de Drizzle de planning no importa identity). Conservar al regenerar.
-- `one_chunk_item_id` es una referencia débil a learner.learner_items (sin FK
-- cruzada, H-002); al resetear el aprendiz se borra la sesión.
ALTER TABLE "planning"."practice_sessions" ADD CONSTRAINT "practice_sessions_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;