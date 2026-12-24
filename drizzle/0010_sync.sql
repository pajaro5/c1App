CREATE SCHEMA "sync";
--> statement-breakpoint
CREATE SEQUENCE "sync"."server_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "sync"."processed_mutations" (
	"mutation_id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- H-205: el cursor de pull (`server_seq`) es una secuencia global para
-- intentos, ítems y snapshots de plan. Los intentos pasan a la global; los
-- ítems/planes existentes se rellenan con ella; los triggers la asignan en
-- cada INSERT/UPDATE (el índice de pull es (learner_id, server_seq)).
-- Nota: se escribe a mano sobre el SQL de `drizzle-kit generate` (columnas
-- NOT NULL sobre tablas con filas, backfill, triggers y FK entre esquemas).
ALTER TABLE "learner"."attempts" ALTER COLUMN "server_seq" SET DEFAULT nextval('sync.server_seq');--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ADD COLUMN "server_seq" bigint;--> statement-breakpoint
ALTER TABLE "planning"."plan_snapshots" ADD COLUMN "server_seq" bigint;--> statement-breakpoint
DO $$
DECLARE
	max_old bigint;
BEGIN
	-- Arranque monótono: los intentos antiguos usaron learner.attempts_server_seq;
	-- la secuencia global debe empezar por encima de su máximo para que el
	-- cursor (server_seq > cursor) no se salte filas antiguas.
	SELECT COALESCE(MAX(server_seq), 0) INTO max_old FROM learner.attempts;
	IF max_old > 0 THEN
		PERFORM setval('sync.server_seq', max_old, true);
	END IF;
END $$;
--> statement-breakpoint
UPDATE "learner"."learner_items" SET "server_seq" = nextval('sync.server_seq') WHERE "server_seq" IS NULL;--> statement-breakpoint
UPDATE "planning"."plan_snapshots" SET "server_seq" = nextval('sync.server_seq') WHERE "server_seq" IS NULL;--> statement-breakpoint
ALTER TABLE "learner"."learner_items" ALTER COLUMN "server_seq" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "planning"."plan_snapshots" ALTER COLUMN "server_seq" SET NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "sync"."set_server_seq"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	NEW."server_seq" := nextval('sync.server_seq');
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "learner_items_set_server_seq" BEFORE INSERT OR UPDATE ON "learner"."learner_items" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();--> statement-breakpoint
CREATE TRIGGER "plan_snapshots_set_server_seq" BEFORE INSERT OR UPDATE ON "planning"."plan_snapshots" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();--> statement-breakpoint
-- Los intentos son append-only; si en R2 se evalúa su `result` (pendiente), el
-- UPDATE debe bumpear el cursor para que el pull lo entregue.
CREATE TRIGGER "attempts_bump_server_seq" BEFORE UPDATE OF "result" ON "learner"."attempts" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();--> statement-breakpoint
CREATE INDEX "processed_mutations_learner" ON "sync"."processed_mutations" USING btree ("learner_id","processed_at");--> statement-breakpoint
CREATE INDEX "learner_items_learner_seq" ON "learner"."learner_items" USING btree ("learner_id","server_seq");--> statement-breakpoint
CREATE INDEX "plan_snapshots_learner_seq" ON "planning"."plan_snapshots" USING btree ("learner_id","server_seq");--> statement-breakpoint
-- H-002: FK entre esquemas declarada a mano (el schema de sync no importa identity).
ALTER TABLE "sync"."processed_mutations" ADD CONSTRAINT "processed_mutations_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
