-- H-303 (CU-30/30a/30b; primer-encuentro.md §4, docs-v0.8.47; task-84/#207):
-- - `captures.triage_reason`: código estable de la regla de triage que ganó
--   (`core_list|useful_chunk|common_exam|less_common|book_specific|rare_word`;
--   null en capturas H-302). La UI lo traduce con i18n; no guarda texto.
-- - `lexical_items.origin`: `list` (núcleo/importado: PHaVE, listas, C-05…) o
--   `capture` (acepción runtime creada al confirmar `high_value` una captura
--   no-PHaVE; §4.2). Solo `list` cuenta como núcleo en reglas 1/2(ii).
-- H-303 no añade más columnas a content (`triage_*`, `proposed_chunk`,
-- `chunk_accepted`, `sense_id`, `learner_item_id`, `status` ya en 0013);
-- `learner.contexts` + `learner_items.capture_id` van en `0015` (learner).
ALTER TABLE "content"."captures" ADD COLUMN "triage_reason" text;--> statement-breakpoint
ALTER TABLE "content"."lexical_items" ADD COLUMN "origin" text DEFAULT 'list' NOT NULL;--> statement-breakpoint
ALTER TABLE "content"."captures" ADD CONSTRAINT "captures_triage_reason_check" CHECK ("content"."captures"."triage_reason" is null or "content"."captures"."triage_reason" in ('core_list','useful_chunk','common_exam','less_common','book_specific','rare_word'));--> statement-breakpoint
ALTER TABLE "content"."lexical_items" ADD CONSTRAINT "lexical_items_origin_check" CHECK ("content"."lexical_items"."origin" in ('list','capture'));