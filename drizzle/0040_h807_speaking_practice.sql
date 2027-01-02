-- Nota DEV 44 · Speaking P1 en la app (H-807/CU-62). Aditiva: intentos de
-- práctica por aprendiz/tarea/ronda con transcripción y feedback (listas)
-- para la Libreta (H-811). Sin audio (vive en H-412), sin FK cross-módulo,
-- sin tocar Attempts/FSRS/estimación. Se borra con el aprendiz (H-608).
CREATE TABLE IF NOT EXISTS "learner"."speaking_practice_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"task_ref" text DEFAULT 'speak-01' NOT NULL,
	"practice_day" date NOT NULL,
	"round" integer NOT NULL,
	"speech_assessment_id" uuid,
	"speech_attempt_id" uuid,
	"transcript" text,
	"feedback" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."speaking_practice_attempts" ADD CONSTRAINT "speaking_practice_attempts_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "speaking_practice_attempts_round_unique" ON "learner"."speaking_practice_attempts" USING btree ("learner_id","task_ref","practice_day","round");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "speaking_practice_attempts_speech_attempt_unique" ON "learner"."speaking_practice_attempts" USING btree ("learner_id","task_ref","speech_attempt_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "speaking_practice_attempts_learner" ON "learner"."speaking_practice_attempts" USING btree ("learner_id","practice_day","created_at");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."speaking_practice_attempts" ADD CONSTRAINT "speaking_practice_attempts_task_ref_check" CHECK ("task_ref" = 'speak-01');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."speaking_practice_attempts" ADD CONSTRAINT "speaking_practice_attempts_round_check" CHECK ("round" in (1,2));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "learner"."speaking_practice_attempts" ADD CONSTRAINT "speaking_practice_attempts_status_check" CHECK ("status" in ('pending','feedback','unavailable','failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

