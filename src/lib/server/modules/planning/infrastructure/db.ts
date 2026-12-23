import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

export type PlanningDb = NodePgDatabase<typeof schema>;
