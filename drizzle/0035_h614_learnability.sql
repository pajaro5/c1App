-- H-614 · aprendibilidad automática (tutor-ia.md §6, reparto-papeles.md §6, srs.md §4.2).
-- Aditivo: autor system (regla) vs admin (curador). Se conserva set_by/fecha/motivo
-- y el check existente se sustituye para permitir system con set_by NULL. Las filas
-- con learnability existente pasan a autor admin; las nulas siguen sin autor.
ALTER TABLE "content"."lexical_senses" ADD COLUMN "learnability_author_kind" text;--> statement-breakpoint
ALTER TABLE "content"."lexical_senses" DROP CONSTRAINT "lexical_senses_learnability_author_check";--> statement-breakpoint
UPDATE "content"."lexical_senses" SET "learnability_author_kind" = 'admin' WHERE "learnability" IS NOT NULL AND "learnability_set_by" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."lexical_senses" ADD CONSTRAINT "lexical_senses_learnability_author_kind_check" CHECK ("learnability_author_kind" is null or "learnability_author_kind" in ('system','admin'));--> statement-breakpoint
ALTER TABLE "content"."lexical_senses" ADD CONSTRAINT "lexical_senses_learnability_author_check" CHECK (("learnability" is null and "learnability_set_by" is null and "learnability_author_kind" is null) or ("learnability" is not null and ((("learnability_set_by" is not null) and ("learnability_author_kind" is null or "learnability_author_kind" = 'admin')) or (("learnability_set_by" is null) and "learnability_author_kind" = 'system'))));--> statement-breakpoint
