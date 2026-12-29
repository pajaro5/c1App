-- H-501 (#219) · preguntas del capítulo (lectura-escritura.md §3; CU-32/CU-42).
-- Aditivo: un conjunto de preguntas por aprendiz/capítulo (generación única y
-- regeneración interna de H-501) y una respuesta por pregunta. Cada respuesta
-- referencia su `learner.attempts` (append-only; H-501 inserta el Attempt y la
-- respuesta en la misma transacción). Sin claves ni evidencia antes de responder:
-- `questions` guarda las preguntas validadas (con clave/evidencia) y el load
-- sólo envía la vista sin clave.
CREATE TABLE "learner"."comprehension_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"learner_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"passage_hash" text NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"questions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"discarded" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"generation_attempts" integer DEFAULT 1 NOT NULL,
	"failure_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comprehension_sets_status_check" CHECK ("status" in ('ready','failed')),
	CONSTRAINT "comprehension_sets_attempts_check" CHECK ("generation_attempts" between 1 and 2),
	CONSTRAINT "comprehension_sets_failure_check" CHECK (("status" = 'failed') = ("failure_code" is not null)),
	CONSTRAINT "comprehension_sets_ready_min_check" CHECK ("status" = 'failed' or jsonb_array_length("questions") >= 3)
);
--> statement-breakpoint
ALTER TABLE "learner"."comprehension_sets" ADD CONSTRAINT "comprehension_sets_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."comprehension_sets" ADD CONSTRAINT "comprehension_sets_chapter_id_fkey" FOREIGN KEY ("chapter_id") REFERENCES "content"."chapters"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "comprehension_sets_learner_chapter" ON "learner"."comprehension_sets" USING btree ("learner_id","chapter_id");
--> statement-breakpoint
CREATE INDEX "comprehension_sets_learner" ON "learner"."comprehension_sets" USING btree ("learner_id");
--> statement-breakpoint
CREATE TABLE "learner"."comprehension_answers" (
	"set_id" uuid NOT NULL,
	"question_index" integer NOT NULL,
	"attempt_id" uuid NOT NULL,
	"answer" jsonb NOT NULL,
	"verdict" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"explanation" text NOT NULL,
	"follow_up" text,
	"counterpoint" text,
	"correct_order" jsonb,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comprehension_answers_pkey" PRIMARY KEY ("set_id","question_index"),
	CONSTRAINT "comprehension_answers_question_check" CHECK ("question_index" >= 0),
	CONSTRAINT "comprehension_answers_verdict_check" CHECK ("verdict" in ('correct','partial','incorrect','ungraded'))
);
--> statement-breakpoint
ALTER TABLE "learner"."comprehension_answers" ADD CONSTRAINT "comprehension_answers_set_id_fkey" FOREIGN KEY ("set_id") REFERENCES "learner"."comprehension_sets"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "learner"."comprehension_answers" ADD CONSTRAINT "comprehension_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "learner"."attempts"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "comprehension_answers_attempt" ON "learner"."comprehension_answers" USING btree ("attempt_id");
--> statement-breakpoint
CREATE INDEX "comprehension_answers_set" ON "learner"."comprehension_answers" USING btree ("set_id");
