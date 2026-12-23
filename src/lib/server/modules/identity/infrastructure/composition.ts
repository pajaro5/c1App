import type { IdentityService } from '../application/service';
import { createIdentityService } from '../application/service';
import type { IdentityDb } from './db';
import { createTokenHasher } from './hashing';
import { createDrizzleIdentityRepository } from './repository';

/**
 * Composition root del módulo identity para scripts y tests: construye el
 * servicio de aplicación sobre Drizzle. La app usa `$lib/server/auth/identity`.
 */
export function createIdentityFor(db: IdentityDb, authSecret: string): IdentityService {
	return createIdentityService({
		repository: createDrizzleIdentityRepository(db),
		hasher: createTokenHasher(authSecret),
		clock: { now: () => new Date() }
	});
}
