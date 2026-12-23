/**
 * `pnpm admin:bootstrap` · §11.1 (ADR-035), CU-01, H-005.
 *
 * Arranque del primer admin: lee `BOOTSTRAP_ADMIN_EMAIL` del entorno y crea la
 * invitación admin (rol admin + capacidades platform y curator) solo si no
 * existe ninguna cuenta admin. La invitación queda con `invited_by` nulo (único
 * caso permitido) y auditada como `identity.admin_bootstrapped` con el correo en
 * hash. La cuenta nace al iniciar sesión con ese correo (RN-56, sin atajos).
 *
 * Sale con código 1 si ya existe un admin, si el correo ya es de otra cuenta o
 * si falta/bad `BOOTSTRAP_ADMIN_EMAIL`. No imprime el correo.
 */
import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../src/lib/server/modules/identity/infrastructure/schema';
import { createIdentityFor } from '../src/lib/server/modules/identity/infrastructure/composition';
import { readAuthEnv } from '../src/lib/server/auth/env';

async function main(): Promise<void> {
	const env = readAuthEnv();
	const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim() ?? '';
	if (!email) {
		console.error('admin:bootstrap: BOOTSTRAP_ADMIN_EMAIL no está definido en el entorno.');
		process.exitCode = 1;
		return;
	}
	const pool = new pg.Pool({ connectionString: env.databaseUrl });
	try {
		const db = drizzle(pool, { schema });
		const identity = createIdentityFor(db, env.authSecret);
		const result = await identity.bootstrapFirstAdmin(email);
		switch (result.status) {
			case 'created':
				console.log(
					'admin:bootstrap: invitación admin creada. Inicia sesión en /sign-in con BOOTSTRAP_ADMIN_EMAIL para crear la cuenta; el enlace llega al correo configurado.'
				);
				break;
			case 'already_invited':
				console.log(
					'admin:bootstrap: ya hay una invitación admin pendiente para BOOTSTRAP_ADMIN_EMAIL; no se crea otra.'
				);
				break;
			case 'admin_exists':
				console.error(
					'admin:bootstrap: ya existe una cuenta con rol admin; no se hace nada.'
				);
				process.exitCode = 1;
				break;
			case 'account_exists':
				console.error(
					'admin:bootstrap: ya existe una cuenta con BOOTSTRAP_ADMIN_EMAIL pero no es admin; no se hace nada.'
				);
				process.exitCode = 1;
				break;
		}
	} finally {
		await pool.end();
	}
}

main().catch((error: unknown) => {
	const message = error instanceof Error ? error.message : 'error desconocido';
	console.error(`admin:bootstrap falló: ${message}`);
	process.exitCode = 1;
});
