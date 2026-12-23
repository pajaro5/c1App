CREATE SCHEMA "assessment";
--> statement-breakpoint
CREATE TABLE "assessment"."placement_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"block" integer NOT NULL,
	"status" text NOT NULL,
	"stage2_route" text,
	"content_release_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"result" jsonb,
	CONSTRAINT "placement_sessions_learner_block" UNIQUE("learner_id","block"),
	CONSTRAINT "placement_sessions_block_check" CHECK ("assessment"."placement_sessions"."block" in (1, 2, 3)),
	CONSTRAINT "placement_sessions_status_check" CHECK ("assessment"."placement_sessions"."status" in ('in_progress', 'completed', 'skipped')),
	CONSTRAINT "placement_sessions_stage2_route_check" CHECK ("assessment"."placement_sessions"."stage2_route" is null or "assessment"."placement_sessions"."stage2_route" in ('easy', 'hard'))
);
--> statement-breakpoint
CREATE INDEX "placement_sessions_learner" ON "assessment"."placement_sessions" USING btree ("learner_id");--> statement-breakpoint
-- Columna extra H-104/H-106 (decisión del lead): `result jsonb` guarda avance y
-- resultado de vocabulario/PHaVE del bloque 1 (forma `StoredPlacementResult` en
-- src/lib/server/modules/assessment/domain/placement.ts). H-108 lee de aquí.
-- FK entre esquemas declarada a mano en SQL (H-002: assessment no importa el
-- schema de content). El snapshot de Drizzle no la incluye; no la borres al
-- regenerar. Si content.content_releases cambia de nombre, nueva migración.
ALTER TABLE "assessment"."placement_sessions" ADD CONSTRAINT "placement_sessions_content_release_id_content_releases_id_fk" FOREIGN KEY ("content_release_id") REFERENCES "content"."content_releases"("id") ON DELETE no action ON UPDATE no action;
