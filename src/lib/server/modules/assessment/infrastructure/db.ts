import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

/** Base Drizzle con el schema de assessment (el composition root la construye sobre un pool). */
export type AssessmentDb = NodePgDatabase<typeof schema>;
