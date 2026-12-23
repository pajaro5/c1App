/**
 * `pnpm seed` · H-001 / H-004.
 *
 * Crea las invitaciones de desarrollo (dominio `.test`, reservado) con las que
 * se prueba el registro cerrado (RN-56): la cuenta nace en el primer inicio de
 * sesión con enlace mágico o código de 6 dígitos. No hay atajos de login
 * (RN-60): el correo llega a Mailpit (http://localhost:8025).
 *
 * Idempotente: si el correo ya tiene cuenta o invitación pendiente, se omite.
 * Usa imports relativos (no `$lib`) para funcionar con `tsx` y en el contenedor.
 * Los correos de prueba no se imprimen en logs (solo conteos).
 */
import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../src/lib/server/modules/identity/infrastructure/schema';
import { createIdentityFor } from '../src/lib/server/modules/identity/infrastructure/composition';
import { readAuthEnv } from '../src/lib/server/auth/env';

const SEED_INVITATIONS = [
	{ email: 'learner@example.test', role: 'learner', capabilities: [] },
	{ email: 'tutor@example.test', role: 'tutor', capabilities: [] },
	{ email: 'admin@example.test', role: 'admin', capabilities: ['platform', 'curator'] }
] as const;

async function main(): Promise<void> {
	const env = readAuthEnv();
	const pool = new pg.Pool({ connectionString: env.databaseUrl });
	try {
		const db = drizzle(pool, { schema });
		const identity = createIdentityFor(db, env.authSecret);
		const result = await identity.seedDevInvitations(SEED_INVITATIONS);
		console.log(
			`seed · identidad: ${result.created.length} invitaciones creadas, ${result.skipped.length} omitidas (ya existían).`
		);
		console.log(
			'seed · entra en /sign-in con learner@example.test, tutor@example.test o admin@example.test; el enlace y el código llegan a Mailpit (http://localhost:8025).'
		);
	} finally {
		await pool.end();
	}
}

main().catch((error: unknown) => {
	const message = error instanceof Error ? error.message : 'error desconocido';
	console.error(`seed falló: ${message}`);
	process.exitCode = 1;
});
