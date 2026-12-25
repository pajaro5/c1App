CREATE TABLE "identity"."consents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid,
	"document_version" text NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "consents_kind_check" CHECK ("identity"."consents"."kind" in ('privacy_notice','llm_transfer','voice_recording')),
	CONSTRAINT "consents_revoked_check" CHECK ("identity"."consents"."revoked_at" is null or "identity"."consents"."revoked_at" >= "identity"."consents"."granted_at")
);
--> statement-breakpoint
ALTER TABLE "identity"."consents" ADD CONSTRAINT "consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "consents_one_active" ON "identity"."consents" USING btree ("user_id","kind",coalesce("subject_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "identity"."consents"."revoked_at" is null;--> statement-breakpoint
-- H-306 · inmutabilidad de la prueba de consentimiento (privacidad.md §3;
-- modelo-datos §3.1): una fila nunca se edita. El único UPDATE permitido es
-- pasar `revoked_at` de NULL a una fecha (revocar o superseder por versión
-- nueva); no se pueden cambiar user/kind/subject/document_version/granted_at
-- ni reescribir `revoked_at` una vez fijado. No se concede DELETE.
CREATE OR REPLACE FUNCTION "identity"."consents_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.id IS DISTINCT FROM OLD.id
		OR NEW.user_id IS DISTINCT FROM OLD.user_id
		OR NEW.kind IS DISTINCT FROM OLD.kind
		OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
		OR NEW.document_version IS DISTINCT FROM OLD.document_version
		OR NEW.granted_at IS DISTINCT FROM OLD.granted_at THEN
		RAISE EXCEPTION 'identity.consents: fila inmutable' USING ERRCODE = 'check_violation';
	END IF;
	IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
		RAISE EXCEPTION 'identity.consents: revoked_at ya estaba fijado' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "consents_immutable" BEFORE UPDATE ON "identity"."consents" FOR EACH ROW EXECUTE FUNCTION "identity"."consents_immutable"();