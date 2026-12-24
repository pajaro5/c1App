CREATE SCHEMA "notifications";
--> statement-breakpoint
CREATE TABLE "notifications"."notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recipient_id" uuid NOT NULL,
	"template" text NOT NULL,
	"template_version" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"channels" text[] NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "notifications_template_recipient_dedupe" UNIQUE("template","recipient_id","dedupe_key"),
	CONSTRAINT "notifications_status_check" CHECK ("notifications"."notifications"."status" in ('queued','sent','partial','failed','suppressed')),
	CONSTRAINT "notifications_channels_check" CHECK (cardinality("notifications"."notifications"."channels") >= 1 and "notifications"."notifications"."channels" <@ array['app','email','push']::text[])
);
--> statement-breakpoint
CREATE TABLE "notifications"."preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"push_enabled" boolean DEFAULT false NOT NULL,
	"reminder_local_time" time DEFAULT '19:00' NOT NULL,
	"quiet_from" time DEFAULT '21:30' NOT NULL,
	"quiet_to" time DEFAULT '08:00' NOT NULL,
	"weekly_review_email" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications"."push_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"keys" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_ok_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE INDEX "notifications_inbox" ON "notifications"."notifications" USING btree ("recipient_id","created_at");--> statement-breakpoint
CREATE INDEX "push_subscriptions_user" ON "notifications"."push_subscriptions" USING btree ("user_id");--> statement-breakpoint
-- H-002: FKs entre esquemas declaradas a mano en el SQL de la migración
-- (el schema de notifications no importa identity). Conservar al regenerar.
-- El reset #190 borra por aplicación (notifications.deleteAllForUser); la
-- cascada es para borrar la cuenta.
ALTER TABLE "notifications"."notifications" ADD CONSTRAINT "notifications_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications"."preferences" ADD CONSTRAINT "notifications_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications"."push_subscriptions" ADD CONSTRAINT "notifications_push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
