-- H-612 · WeeklyReview del estudiante: meta de la semana siguiente.
-- Aditiva e idempotente: la nota (student_note), el estado y las marcas de
-- apertura/cierre ya existen desde 0026. No toca datos ni constraints previos.
ALTER TABLE "coaching"."weekly_reviews" ADD COLUMN IF NOT EXISTS "student_goal" text;
