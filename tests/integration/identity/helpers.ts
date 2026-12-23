/**
 * Helpers de integración de identity (H-004/H-005).
 *
 * Usa `TEST_DATABASE_URL` (base exclusiva de tests, para no tocar la base de
 * desarrollo). Nunca cae a `DATABASE_URL`: si falta, falla antes de truncar.
 * Trunca SOLO las tablas de identity y `public.audit_log` entre tests. Un
 * advisory lock de Postgres serializa los archivos de test que comparten base.
 */
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import type { RequestEvent } from '@sveltejs/kit';
import * as schema from '../../../src/lib/server/modules/identity/infrastructure/schema';
import type { IdentityDb } from '../../../src/lib/server/modules/identity/infrastructure/db';
import { createIdentityFor } from '../../../src/lib/server/modules/identity/infrastructure/composition';
import type { IdentityService } from '../../../src/lib/server/modules/identity/application/service';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';
import type {
	AdminCapability,
	Role
} from '../../../src/lib/server/modules/identity/domain/identity';

// Base exclusiva de tests: nunca se trunca DATABASE_URL (la de desarrollo).
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
	throw new Error(
		'TEST_DATABASE_URL es obligatorio para los tests de identity. ' +
			'Copia .env.example y ejecuta `pnpm db:test:setup`.'
	);
}
process.env.DATABASE_URL = databaseUrl;
const FALLBACK_SECRET = 'test-auth-secret-not-for-production-0123456789';
if (!process.env.AUTH_SECRET) process.env.AUTH_SECRET = FALLBACK_SECRET;
export const testAuthSecret: string = process.env.AUTH_SECRET ?? FALLBACK_SECRET;

export const pool = new pg.Pool({ connectionString: databaseUrl });
export const db: IdentityDb = drizzle(pool, { schema });
export const identity: IdentityService = createIdentityFor(db, testAuthSecret);

let lockClient: pg.Client | null = null;

/** Serializa los archivos de test que truncan las mismas tablas. */
export async function acquireTestLock(): Promise<void> {
	if (lockClient) return;
	lockClient = new pg.Client({ connectionString: databaseUrl });
	await lockClient.connect();
	await lockClient.query("select pg_advisory_lock(hashtext('c1app-identity-integration')::bigint)");
}

export async function releaseTestLock(): Promise<void> {
	if (!lockClient) return;
	const client = lockClient;
	lockClient = null;
	try {
		await client.query("select pg_advisory_unlock(hashtext('c1app-identity-integration')::bigint)");
	} finally {
		await client.end();
	}
}

/** Deja identity y audit_log vacías (solo para tests). */
export async function resetIdentityTables(): Promise<void> {
	await db.execute(sql`
		TRUNCATE TABLE
			identity.users,
			identity.invitations,
			identity.verification_tokens,
			identity.sessions,
			identity.accounts,
			identity.user_roles,
			identity.admin_capabilities,
			public.audit_log
		RESTART IDENTITY CASCADE
	`);
}

/** Cierra el pool de tests y el pool de la app (si se importó `auth/identity`). */
export async function closeAll(): Promise<void> {
	await releaseTestLock();
	try {
		const app = await import('../../../src/lib/server/auth/identity');
		await app.closeIdentity();
	} catch {
		// Si ningún test cargó la composición de la app, no hay pool que cerrar.
	}
	await pool.end();
}

export interface UserSeed {
	email: string;
	role?: Role;
	capabilities?: readonly AdminCapability[];
	displayName?: string;
	status?: 'active' | 'disabled';
}

/** Inserta una cuenta activa (o desactivada) con su rol y capacidades; devuelve su Actor. */
export async function insertUser(seed: UserSeed): Promise<Actor> {
	const id = randomUUID();
	const role = seed.role ?? 'learner';
	const capabilities = role === 'admin' ? [...(seed.capabilities ?? [])] : [];
	const displayName = seed.displayName ?? 'Test User';
	const now = new Date();
	await db.insert(schema.users).values({
		id,
		email: seed.email,
		emailVerified: now,
		displayName,
		status: seed.status ?? 'active',
		disabledAt: seed.status === 'disabled' ? now : null,
		createdAt: now
	});
	await db.insert(schema.userRoles).values({ userId: id, role, grantedAt: now });
	for (const capability of capabilities) {
		await db.insert(schema.adminCapabilities).values({ userId: id, capability });
	}
	return { userId: id, email: seed.email, displayName, role, capabilities };
}

export async function insertInvitation(input: {
	email: string;
	role: Role;
	capabilities?: readonly AdminCapability[];
	expiresAt?: Date;
	invitedBy?: string | null;
}): Promise<{ id: string; email: string; role: Role }> {
	const id = randomUUID();
	const expiresAt =
		input.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
	await db.insert(schema.invitations).values({
		id,
		email: input.email,
		role: input.role,
		capabilities: input.role === 'admin' ? [...(input.capabilities ?? [])] : [],
		invitedBy: input.invitedBy ?? null,
		status: 'pending',
		expiresAt,
		createdAt: new Date()
	});
	return { id, email: input.email, role: input.role };
}

export async function insertSession(
	userId: string,
	expiresAt: Date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
): Promise<{ sessionToken: string; userId: string; expires: Date }> {
	const sessionToken = randomUUID();
	await db.insert(schema.sessions).values({ sessionToken, userId, expires: expiresAt });
	return { sessionToken, userId, expires: expiresAt };
}

export async function auditRows(action?: string) {
	const rows = await db.select().from(schema.auditLog);
	return action ? rows.filter((row) => row.action === action) : rows;
}

export async function auditText(): Promise<string> {
	const rows = await auditRows();
	return JSON.stringify(rows);
}

/** Sesión con la forma que devuelve el callback `session` de Auth.js (para hooks). */
export function sessionFor(actor: Actor) {
	return {
		user: {
			id: actor.userId,
			email: actor.email,
			name: actor.displayName,
			displayName: actor.displayName,
			role: actor.role,
			capabilities: actor.capabilities
		},
		expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
	};
}

/** RequestEvent mínimo para ejercitar las guardas/hooks sin levantar HTTP. */
export function fakeEvent(input: {
	path: string;
	method?: string;
	actor?: Actor | null;
	cookieHeader?: string;
}): RequestEvent {
	const url = new URL(input.path, 'http://localhost:5173');
	const headers = new Headers();
	if (input.cookieHeader) headers.set('cookie', input.cookieHeader);
	const request = new Request(url, { method: input.method ?? 'GET', headers });
	const cookies = new Map<string, string>();
	const session = input.actor ? sessionFor(input.actor) : null;
	return {
		url,
		request,
		locals: { auth: async () => session },
		cookies: {
			get: (name: string) => cookies.get(name),
			set: (name: string, value: string) => {
				cookies.set(name, value);
			},
			delete: (name: string) => {
				cookies.delete(name);
			},
			getAll: () => [...cookies.entries()].map(([name, value]) => ({ name, value }))
		},
		params: {},
		route: { id: '' },
		isDataRequest: false,
		isSubRequest: false,
		fetch: fetch,
		getClientAddress: () => '127.0.0.1',
		platform: undefined,
		setHeaders: () => {}
	} as unknown as RequestEvent;
}
