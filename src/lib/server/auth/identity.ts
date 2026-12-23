/**
 * Composition root de identidad para la app (rutas, hooks y Auth.js).
 * Los scripts y tests usan `createIdentityFor` (infrastructure/composition).
 */
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../modules/identity/infrastructure/schema';
import type { IdentityDb } from '../modules/identity/infrastructure/db';
import type { IdentityService } from '../modules/identity/application/service';
import { createIdentityFor } from '../modules/identity/infrastructure/composition';
import { readAuthEnv } from './env';

let pool: pg.Pool | null = null;
let database: IdentityDb | null = null;
let service: IdentityService | null = null;

/** Pool propio de identity (se crea al primer uso; los builds no leen el entorno). */
export function getIdentityDb(): IdentityDb {
	if (!database) {
		const env = readAuthEnv();
		pool = new pg.Pool({ connectionString: env.databaseUrl });
		database = drizzle(pool, { schema });
	}
	return database;
}

export function getIdentity(): IdentityService {
	if (!service) {
		const env = readAuthEnv();
		service = createIdentityFor(getIdentityDb(), env.authSecret);
	}
	return service;
}

/** Cierra el pool (tests y apagado ordenado). */
export async function closeIdentity(): Promise<void> {
	const currentPool = pool;
	pool = null;
	database = null;
	service = null;
	if (currentPool) await currentPool.end();
}

export { createIdentityFor } from '../modules/identity/infrastructure/composition';
export {
	ACTIONS,
	ADMIN_CAPABILITIES,
	ROLES,
	authorize,
	isAction,
	isAdminCapability,
	isRole,
	isValidEmail,
	landingForRole,
	normalizeEmail
} from '../modules/identity/application/authorization';
export type {
	Action,
	Actor,
	AuthorizationDecision,
	DenialCode,
	DenialDecision,
	Resource
} from '../modules/identity/application/authorization';
export { AuthorizationError, IdentityRuleError } from '../modules/identity/application/errors';
export type { IdentityRuleErrorCode } from '../modules/identity/application/errors';
export type { IdentityService } from '../modules/identity/application/service';
