-- H-608 · Exportar/borrar mis datos, re-autenticación y retención (privacidad.md §4–§7, §10; RN-80/RN-81).
--
-- Aditivo. Crea las tablas de solicitudes de datos, intenciones de borrado
-- (re-autenticación con enlace mágico) y el registro de borrados para RN-81.
-- Los consentimientos se conservan sin correo ni nombre con su user_id
-- pseudónimo: por eso se elimina la FK consents.user_id -> identity.users
-- (privacidad.md §5.3), que impedía borrar la cuenta conservándolos.
ALTER TABLE "identity"."consents" DROP CONSTRAINT "consents_user_id_users_id_fk";
--> statement-breakpoint
CREATE TABLE "identity"."data_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"origin" text DEFAULT 'user' NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"file_key" text,
	"payload" "bytea",
	"payload_filename" text,
	"payload_mime" text,
	"payload_size" integer,
	"modules_confirmed" text[] DEFAULT '{}'::text[] NOT NULL,
	"failure_code" text,
	"completed_at" timestamp with time zone,
	CONSTRAINT "data_requests_kind_check" CHECK ("kind" in ('export','deletion')),
	CONSTRAINT "data_requests_origin_check" CHECK ("origin" in ('user','inactivity')),
	CONSTRAINT "data_requests_status_check" CHECK ("status" in ('requested','grace','processing','ready','completed','cancelled','failed')),
	CONSTRAINT "data_requests_payload_check" CHECK ("kind" = 'export' or "payload" is null)
);
--> statement-breakpoint
CREATE INDEX "data_requests_user_kind_status" ON "identity"."data_requests" USING btree ("user_id","kind","status");
--> statement-breakpoint
CREATE INDEX "data_requests_due" ON "identity"."data_requests" USING btree ("kind","status","due_at");
--> statement-breakpoint
CREATE TABLE "identity"."erasure_log" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"erased_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."deletion_intents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deletion_intents_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "identity"."deletion_intents" ADD CONSTRAINT "deletion_intents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "deletion_intents_user" ON "identity"."deletion_intents" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "deletion_intents_expires" ON "identity"."deletion_intents" USING btree ("expires_at");
