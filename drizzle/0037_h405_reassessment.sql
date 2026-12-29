-- H-405 · Reevaluación de la semana 3 (C-10): segunda ronda de evaluación.
-- Cada ronda (`initial` o `reassessment`) tiene sus propios bloques 1–3; la
-- evaluación inicial se conserva intacta como histórica.
ALTER TABLE "assessment"."placement_sessions" ADD COLUMN "round" text DEFAULT 'initial' NOT NULL;
--> statement-breakpoint
ALTER TABLE "assessment"."placement_sessions" DROP CONSTRAINT "placement_sessions_learner_block";
--> statement-breakpoint
ALTER TABLE "assessment"."placement_sessions" ADD CONSTRAINT "placement_sessions_learner_round_block" UNIQUE ("learner_id", "round", "block");
--> statement-breakpoint
ALTER TABLE "assessment"."placement_sessions" ADD CONSTRAINT "placement_sessions_round_check" CHECK ("assessment"."placement_sessions"."round" in ('initial', 'reassessment'));
--> statement-breakpoint
-- Las observaciones y estimaciones de la reevaluación se distinguen de las de
-- la evaluación inicial: así `puntuacion.md` §4.2 puede saber que ya no son
-- "solo autoevaluación y evaluación inicial".
ALTER TABLE "assessment"."estimates" DROP CONSTRAINT "estimates_source_check";
--> statement-breakpoint
ALTER TABLE "assessment"."estimates" ADD CONSTRAINT "estimates_source_check" CHECK ("assessment"."estimates"."source" in ('self_assessment', 'placement', 'reassessment', 'practice', 'mock'));
--> statement-breakpoint
ALTER TABLE "assessment"."score_observations" DROP CONSTRAINT "score_observations_source_check";
--> statement-breakpoint
ALTER TABLE "assessment"."score_observations" ADD CONSTRAINT "score_observations_source_check" CHECK ("assessment"."score_observations"."source" in ('self_assessment', 'placement', 'reassessment', 'part_practice', 'production_llm', 'section_mock', 'full_mock'));
