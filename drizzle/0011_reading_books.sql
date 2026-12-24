-- H-301 · Lectura privada del estudiante (CU-36/CU-05; lectura-escritura.md §2;
-- ADR-010; RN-87; modelo-datos §3.2). `books`/`chapters` solo los lee su dueño
-- (learner_id); el pasaje nunca entra al banco, al tutor ni a analítica.
-- Nota: `status` (reading/finished/abandoned) está en la spec §2 pero NO en
-- modelo-datos; pregunta abierta en #205: H-301 no lo añade. Si se decide,
-- será una columna nueva en `content.books` (migración posterior).
CREATE TABLE "content"."books" (
	"id" uuid PRIMARY KEY NOT NULL,
	"learner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"server_seq" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content"."chapters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" uuid NOT NULL,
	"learner_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text,
	"passage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"server_seq" bigint NOT NULL,
	CONSTRAINT "chapters_book_number_unique" UNIQUE("book_id","number")
);
--> statement-breakpoint
ALTER TABLE "content"."chapters" ADD CONSTRAINT "chapters_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "content"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "books_learner" ON "content"."books" USING btree ("learner_id","server_seq");--> statement-breakpoint
CREATE INDEX "chapters_learner" ON "content"."chapters" USING btree ("learner_id","server_seq");--> statement-breakpoint
-- H-301 · privacidad/ADR-010: el libro pertenece a un usuario de identity. FK
-- entre esquemas declarada a mano (H-002); SIN cascade, según modelo-datos:
-- el borrado de cuenta (H-604) y el reset/limpieza deben borrar capítulos y
-- libros antes que el usuario (los capítulos caen en cascade con su libro).
ALTER TABLE "content"."books" ADD CONSTRAINT "books_learner_id_users_id_fk" FOREIGN KEY ("learner_id") REFERENCES "identity"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- H-301/H-205 (sync.md §8): `server_seq` es el de la secuencia global
-- `sync.server_seq` y se asigna en cada INSERT/UPDATE con el trigger común
-- `sync.set_server_seq()` (misma mecánica que learner_items/plan_snapshots).
-- Así el pull de sync (cuando llegue para books/chapters) puede usar el cursor.
CREATE TRIGGER "books_set_server_seq" BEFORE INSERT OR UPDATE ON "content"."books" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();--> statement-breakpoint
CREATE TRIGGER "chapters_set_server_seq" BEFORE INSERT OR UPDATE ON "content"."chapters" FOR EACH ROW EXECUTE FUNCTION "sync"."set_server_seq"();