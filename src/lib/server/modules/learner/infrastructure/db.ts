import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema';

/** Base Drizzle con el schema de learner (la construye el composition root sobre `pool`). */
export type LearnerDb = NodePgDatabase<typeof schema>;
