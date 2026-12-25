CREATE TABLE "learner"."chapter_finishes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"frames" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "chapter_finishes_learner_chapter" ON "learner"."chapter_finishes" USING btree ("learner_id","chapter_id");--> statement-breakpoint
CREATE INDEX "chapter_finishes_learner_finished" ON "learner"."chapter_finishes" USING btree ("learner_id","finished_at");