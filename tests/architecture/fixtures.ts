/**
 * Árboles de fixtures para H-002.
 *
 * `CLEAN_FIXTURE` es una mini-app con tres módulos (`identity`, `content`,
 * `learner`) que respeta todas las reglas: debe pasar. `VIOLATING_FIXTURE`
 * añade un archivo por cada regla rota: el test comprueba que el verificador
 * falla y que cada infracción nombra el archivo y la regla.
 *
 * Los archivos se escriben en un directorio temporal al ejecutar el test; no
 * se compilan ni los lintan las herramientas del repo.
 */

/** tsconfig mínimo para que dependency-cruiser resuelva `$lib/*` en los fixtures. */
export const FIXTURE_TSCONFIG = JSON.stringify(
  {
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'bundler',
      baseUrl: '.',
      paths: { $lib: ['./src/lib'], '$lib/*': ['./src/lib/*'] },
      strict: true,
      skipLibCheck: true,
    },
    include: ['src/**/*.ts'],
  },
  null,
  2,
);

export const FIXTURE_MIGRATION_SQL = `create schema if not exists identity;
create schema if not exists content;
create schema if not exists learner;

create table if not exists identity.users (
  id uuid primary key,
  email text not null
);
create table if not exists identity.invitations (
  id uuid primary key,
  email text not null
);
create table if not exists content.exam_items (
  id uuid primary key,
  stem text not null
);
create table if not exists learner.attempts (
  id uuid primary key,
  occurred_at timestamptz not null
);
create table if not exists public.audit_log (
  id uuid primary key,
  action text not null
);
`;

export const CLEAN_FIXTURE: Record<string, string> = {
  'src/lib/shared/guards.ts': `export const isEmail = (value: string): boolean => value.includes('@');\n`,
  'src/lib/server/ports/mailer.ts': `export interface Mailer {\n  send(to: string, body: string): Promise<void>;\n}\n`,
  'src/lib/server/db/client.ts': `import { drizzle } from 'drizzle-orm/node-postgres';\nexport const db = { drizzle };\n`,
  'src/lib/server/modules/identity/domain/user.ts': `export type Role = 'learner' | 'tutor' | 'admin';\nexport interface User {\n  id: string;\n  email: string;\n  role: Role;\n}\n`,
  'src/lib/server/modules/identity/domain/email.ts': `export const normalizeEmail = (email: string): string => email.trim().toLowerCase();\n`,
  'src/lib/server/modules/identity/domain/index.ts': `export type { Role, User } from './user';\nexport { normalizeEmail } from './email';\n`,
  'src/lib/server/modules/identity/application/sign-in.ts': `import { normalizeEmail, type User } from '../domain';\nimport type { Mailer } from '$lib/server/ports/mailer';\nimport { isEmail } from '$lib/shared/guards';\n\nexport async function requestSignIn(email: string, mailer: Mailer): Promise<User | null> {\n  const normalized = normalizeEmail(email);\n  if (!isEmail(normalized)) return null;\n  await mailer.send(normalized, 'link');\n  return null;\n}\n`,
  'src/lib/server/modules/identity/infrastructure/schema.ts': `import { pgSchema, uuid, text, timestamp } from 'drizzle-orm/pg-core';\n\nexport const identitySchema = pgSchema('identity');\n\nexport const users = identitySchema.table('users', {\n  id: uuid('id').primaryKey(),\n  email: text('email').notNull(),\n  createdAt: timestamp('created_at').notNull(),\n});\n`,
  'src/lib/server/modules/identity/infrastructure/repo.ts': `import { eq } from 'drizzle-orm';\nimport { db } from '$lib/server/db/client';\nimport { users } from './schema';\nimport type { User } from '../domain';\nimport type { Mailer } from '$lib/server/ports/mailer';\n\nexport async function findByEmail(email: string): Promise<User | null> {\n  const rows = await db.select().from(users).where(eq(users.email, email));\n  return rows[0] ?? null;\n}\nexport function mailer(): Mailer {\n  return { send: async () => undefined };\n}\n`,
  'src/lib/server/modules/content/application/catalog.ts': `export function listItems(): string[] {\n  return [];\n}\n`,
  'src/lib/server/modules/content/infrastructure/schema.ts': `import { pgSchema, uuid, text } from 'drizzle-orm/pg-core';\n\nexport const contentSchema = pgSchema('content');\n\nexport const examItems = contentSchema.table('exam_items', {\n  id: uuid('id').primaryKey(),\n  stem: text('stem').notNull(),\n});\n`,
  'src/lib/server/modules/learner/domain/item.ts': `export interface LearnerItem {\n  id: string;\n  due: string;\n}\n`,
  'src/lib/server/modules/learner/application/today.ts': `import type { LearnerItem } from '../domain/item';\nimport { listItems } from '$lib/server/modules/content/application/catalog';\n\nexport function dueItems(items: LearnerItem[]): LearnerItem[] {\n  return listItems().length > 0 ? items : items;\n}\n`,
  'src/lib/server/modules/learner/infrastructure/schema.ts': `import { pgSchema, uuid, timestamp } from 'drizzle-orm/pg-core';\n\nexport const learnerSchema = pgSchema('learner');\n\nexport const attempts = learnerSchema.table('attempts', {\n  id: uuid('id').primaryKey(),\n  occurredAt: timestamp('occurred_at').notNull(),\n});\n`,
  'src/lib/server/modules/learner/infrastructure/repo.ts': `import { sql } from 'drizzle-orm';\nimport { db } from '$lib/server/db/client';\n\nexport async function countAttempts(): Promise<number> {\n  const rows = await db.execute(sql\`select count(*)::int as total from learner.attempts\`);\n  return rows[0]?.total ?? 0;\n}\nexport async function ownAudit(): Promise<void> {\n  await db.execute(sql\`insert into public.audit_log (action) values ('learner.attempt')\`);\n}\nexport async function rawOwn(): Promise<unknown> {\n  return db.execute(sql.raw('select id from attempts limit 1'));\n}\n`,
  'src/routes/sign-in/+page.server.ts': `import { requestSignIn } from '$lib/server/modules/identity/application/sign-in';\n\nexport const actions = {\n  default: async () => {\n    await requestSignIn('learner@example.test', { send: async () => undefined });\n  },\n};\n`,
};

/**
 * Un archivo por regla. Las claves son el archivo; el valor, su contenido.
 * `clean` reutiliza todo lo válido para que solo fallen los casos malos.
 */
export const BAD_FIXTURE: Record<string, string> = {
  // domain: no importa npm ni shared.
  'src/lib/server/modules/learner/domain/bad-npm.ts': `import { z } from 'zod';\nexport const schema = z.string();\n`,
  'src/lib/server/modules/learner/domain/bad-shared.ts': `import { isEmail } from '$lib/shared/guards';\nexport const ok = isEmail('a@b.c');\n`,
  // Un módulo no importa infrastructure ajena (relativo, $lib y type-only).
  'src/lib/server/modules/learner/application/bad-cross-infra.ts': `import { examItems } from '../../content/infrastructure/schema';\nexport const first = examItems;\n`,
  'src/lib/server/modules/learner/application/bad-cross-infra-lib.ts': `import type { examItems } from '$lib/server/modules/content/infrastructure/schema';\nexport type Item = typeof examItems;\n`,
  // application no importa su propia infrastructure ni db.
  'src/lib/server/modules/learner/application/bad-own-infra.ts': `import { attempts } from '../infrastructure/schema';\nexport const t = attempts;\n`,
  'src/lib/server/modules/learner/application/bad-db.ts': `import { db } from '$lib/server/db/client';\nexport const d = db;\n`,
  // Un módulo no importa el domain de otro.
  'src/lib/server/modules/learner/application/bad-cross-domain.ts': `import type { User } from '../../identity/domain/user';\nexport type U = User;\n`,
  // Las rutas no importan infrastructure ni db.
  'src/routes/account/+page.server.ts': `import { find } from '$lib/server/modules/identity/infrastructure/repo';\nexport const load = async () => ({ find });\n`,
  'src/routes/admin/+page.server.ts': `import { db } from '$lib/server/db/client';\nexport const load = async () => ({ db });\n`,
  // shared no importa server.
  'src/lib/shared/bad-server.ts': `import { normalizeEmail } from '$lib/server/modules/identity/domain/email';\nexport const n = normalizeEmail;\n`,
  // ports y adapters no dependen de implementaciones.
  'src/lib/server/ports/bad-port.ts': `import { users } from '$lib/server/modules/identity/infrastructure/schema';\nexport type Row = typeof users;\n`,
  'src/lib/server/adapters/bad-adapter.ts': `import { users } from '$lib/server/modules/identity/infrastructure/schema';\nexport const a = users;\n`,
  // Tablas de otro módulo con SQL crudo: cualificado, sin cualificar, string y Svelte.
  'src/lib/server/modules/learner/infrastructure/bad-sql.ts': `import { sql } from 'drizzle-orm';\nimport { db } from '$lib/server/db/client';\n\nexport async function leak() {\n  return db.execute(sql\`select id, stem from content.exam_items where id = $1\`);\n}\n`,
  'src/lib/server/modules/learner/infrastructure/bad-sql-unqualified.ts': `import { sql } from 'drizzle-orm';\nimport { db } from '$lib/server/db/client';\n\nexport async function leakUsers() {\n  return db.execute(sql.raw("select email from users"));\n}\n`,
  'src/lib/server/modules/learner/infrastructure/bad-sql-string.ts': `import { db } from '$lib/server/db/client';\n\nexport async function leak() {\n  return db.execute('select * from content.exam_items join learner.attempts on true');\n}\n`,
  'src/lib/server/modules/learner/infrastructure/bad-sql.svelte': `<script lang="ts">\n  import { sql } from 'drizzle-orm';\n  const q = sql\`select * from content.exam_items\`;\n</script>\n`,
  // Un schema pertenece a un único módulo.
  'src/lib/server/modules/analytics/infrastructure/schema.ts': `import { pgSchema, uuid } from 'drizzle-orm/pg-core';\n\nexport const contentSchema = pgSchema('content');\nexport const borrowed = contentSchema.table('borrowed', { id: uuid('id').primaryKey() });\n`,
};

export const VIOLATING_FIXTURE: Record<string, string> = {
  ...CLEAN_FIXTURE,
  ...BAD_FIXTURE,
};

/**
 * Pares archivo + regla que el verificador debe nombrar en la salida.
 * Se usa `includes` sobre la salida para no depender del formato exacto.
 */
export const EXPECTED_VIOLATIONS: Array<{ rule: string; file: string }> = [
  { rule: 'h002-domain-isolated', file: 'src/lib/server/modules/learner/domain/bad-npm.ts' },
  { rule: 'h002-domain-isolated', file: 'src/lib/server/modules/learner/domain/bad-shared.ts' },
  {
    rule: 'h002-no-cross-module-infrastructure',
    file: 'src/lib/server/modules/learner/application/bad-cross-infra.ts',
  },
  {
    rule: 'h002-no-cross-module-infrastructure',
    file: 'src/lib/server/modules/learner/application/bad-cross-infra-lib.ts',
  },
  {
    rule: 'h002-application-no-infrastructure',
    file: 'src/lib/server/modules/learner/application/bad-own-infra.ts',
  },
  {
    rule: 'h002-application-no-infrastructure',
    file: 'src/lib/server/modules/learner/application/bad-db.ts',
  },
  {
    rule: 'h002-no-cross-module-domain',
    file: 'src/lib/server/modules/learner/application/bad-cross-domain.ts',
  },
  { rule: 'h002-routes-only-application', file: 'src/routes/account/+page.server.ts' },
  { rule: 'h002-routes-only-application', file: 'src/routes/admin/+page.server.ts' },
  { rule: 'h002-shared-no-server', file: 'src/lib/shared/bad-server.ts' },
  { rule: 'h002-ports-no-implementation', file: 'src/lib/server/ports/bad-port.ts' },
  { rule: 'h002-adapters-no-module-infrastructure', file: 'src/lib/server/adapters/bad-adapter.ts' },
  {
    rule: 'h002-schema-ownership',
    file: 'src/lib/server/modules/analytics/infrastructure/schema.ts',
  },
  {
    rule: 'h002-no-cross-module-table',
    file: 'src/lib/server/modules/learner/infrastructure/bad-sql.ts:5',
  },
  {
    rule: 'h002-no-cross-module-table',
    file: 'src/lib/server/modules/learner/infrastructure/bad-sql-unqualified.ts:5',
  },
  {
    rule: 'h002-no-cross-module-table',
    file: 'src/lib/server/modules/learner/infrastructure/bad-sql-string.ts:4',
  },
  {
    rule: 'h002-no-cross-module-table',
    file: 'src/lib/server/modules/learner/infrastructure/bad-sql.svelte:3',
  },
];

/** Archivos válidos que no deben aparecer como infracción. */
export const ALLOWED_FILES: string[] = [
  'src/lib/server/modules/identity/domain/email.ts',
  'src/lib/server/modules/identity/application/sign-in.ts',
  'src/lib/server/modules/identity/infrastructure/repo.ts',
  'src/lib/server/modules/content/infrastructure/schema.ts',
  'src/lib/server/modules/learner/application/today.ts',
  'src/lib/server/modules/learner/infrastructure/repo.ts',
  'src/routes/sign-in/+page.server.ts',
];
