CREATE TABLE "content"."grammar_patterns" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"register" text[] DEFAULT '{}'::text[] NOT NULL,
	"detect" text NOT NULL,
	"example" text NOT NULL,
	"hint" text NOT NULL,
	"exclude" text,
	"not_example" text,
	"seed_order" integer NOT NULL,
	CONSTRAINT "grammar_patterns_seed_order_check" CHECK ("content"."grammar_patterns"."seed_order" between 1 and 13)
);
--> statement-breakpoint
ALTER TABLE "content"."frame_details" DROP CONSTRAINT "frame_details_register_check";
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ALTER COLUMN "register" SET DATA TYPE text[] USING ARRAY["register"]::text[];
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "frame_id" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "function_order" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "seed_order" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "detect" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "structure_code" text;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "detect_via" text;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "example" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "also_in" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD COLUMN "exam_target" jsonb;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "group_no" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "seed_order" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "layer" text;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "detect" text;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "detect_pattern_id" text;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "check_mode" text;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "register" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "frames" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "also_in" text[] DEFAULT '{}'::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "exam_target" jsonb;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "common_error" text;
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD COLUMN "note" text;
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD CONSTRAINT "frame_details_frame_id_unique" UNIQUE("frame_id");
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD CONSTRAINT "frame_details_function_order_check" CHECK ("content"."frame_details"."function_order" between 1 and 10);
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD CONSTRAINT "frame_details_seed_order_check" CHECK ("content"."frame_details"."seed_order" between 1 and 40);
--> statement-breakpoint
ALTER TABLE "content"."frame_details" ADD CONSTRAINT "frame_details_register_check" CHECK (cardinality("content"."frame_details"."register") between 1 and 3 and "content"."frame_details"."register" <@ array['formal','neutral','informal']::text[]);
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD CONSTRAINT "grammar_structures_group_check" CHECK ("content"."grammar_structures"."group_no" between 1 and 4);
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD CONSTRAINT "grammar_structures_seed_order_check" CHECK ("content"."grammar_structures"."seed_order" between 1 and 19);
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD CONSTRAINT "grammar_structures_layer_check" CHECK ("content"."grammar_structures"."layer" is null or "content"."grammar_structures"."layer" = 'cohesion');
--> statement-breakpoint
ALTER TABLE "content"."grammar_structures" ADD CONSTRAINT "grammar_structures_check_mode_check" CHECK ("content"."grammar_structures"."check_mode" is null or "content"."grammar_structures"."check_mode" = 'llm');
