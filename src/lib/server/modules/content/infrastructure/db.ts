import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

/** Base Drizzle con el schema de content (el composition root la construye sobre `pool`). */
export type ContentDb = NodePgDatabase<typeof schema>;
