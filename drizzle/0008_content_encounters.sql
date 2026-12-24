CREATE TABLE "content"."encounter_cards" (
	"sense_id" uuid PRIMARY KEY NOT NULL,
	"form" text NOT NULL,
	"ipa" text,
	"definition" text NOT NULL,
	"example_other_register" text,
	"partners" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"family" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metaphor" text,
	"now_you" jsonb NOT NULL,
	"image_key" text,
	"image_alt" text,
	"image_status" text DEFAULT 'pending' NOT NULL,
	"audio_key" text,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"content_version" text NOT NULL,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	CONSTRAINT "encounter_cards_image_status_check" CHECK (("content"."encounter_cards"."image_status" in ('pending','generated','reported'))),
	CONSTRAINT "encounter_cards_source_check" CHECK (("content"."encounter_cards"."source" in ('author','ai'))),
	CONSTRAINT "encounter_cards_status_check" CHECK (("content"."encounter_cards"."status" in ('unreviewed','validated','reported'))),
	CONSTRAINT "encounter_cards_validated_check" CHECK ((("content"."encounter_cards"."status" = 'validated') = ("content"."encounter_cards"."validated_by" is not null)))
);
--> statement-breakpoint
-- H-002: FKs entre esquemas declaradas a mano en el SQL de la migración
-- (el schema de Drizzle de content no importa identity). Conservar al regenerar.
-- `validated_by` es el usuario que validó la ficha (hoy siempre null: C-08 es
-- unreviewed); `sense_id` referencia la acepción PHaVE.
ALTER TABLE "content"."encounter_cards" ADD CONSTRAINT "encounter_cards_sense_id_lexical_senses_id_fk" FOREIGN KEY ("sense_id") REFERENCES "content"."lexical_senses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "content"."encounter_cards" ADD CONSTRAINT "encounter_cards_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;
