import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

/** Base Drizzle con el schema de ai (el composition root la construye sobre un pool). */
export type AiDb = NodePgDatabase<typeof schema>;
