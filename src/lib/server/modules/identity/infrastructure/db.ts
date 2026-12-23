import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

/** Base Drizzle con el schema de identity (el composition root la construye sobre `pool`). */
export type IdentityDb = NodePgDatabase<typeof schema>;
