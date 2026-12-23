/**
 * Prepara la base exclusiva de tests de integración (H-001/H-004).
 *
 * Crea la base de `TEST_DATABASE_URL` si no existe y le aplica las migraciones
 * de `drizzle/`. No toca `DATABASE_URL`. Uso: `pnpm db:test:setup`.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const devUrl = process.env.DATABASE_URL;
const testUrl = process.env.TEST_DATABASE_URL;
if (!devUrl || !testUrl) {
	console.error(
		'Faltan DATABASE_URL o TEST_DATABASE_URL. Copia .env.example a .env y ejecuta `pnpm db:test:setup`.'
	);
	process.exit(1);
}

const parsedTest = new URL(testUrl);
const testDb = decodeURIComponent(parsedTest.pathname.replace(/^\//, ''));
if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(testDb)) {
	console.error('El nombre de la base de tests no es válido.');
	process.exit(1);
}
if (new URL(devUrl).pathname === parsedTest.pathname && new URL(devUrl).host === parsedTest.host) {
	console.error('TEST_DATABASE_URL no puede apuntar a la misma base que DATABASE_URL.');
	process.exit(1);
}

const adminPool = new pg.Pool({ connectionString: devUrl });
try {
	const exists = await adminPool.query('select 1 from pg_database where datname = $1', [testDb]);
	if (exists.rowCount === 0) {
		await adminPool.query(`create database "${testDb}"`);
		console.log(`Base de tests creada: ${testDb}`);
	} else {
		console.log(`Base de tests existente: ${testDb}`);
	}
} finally {
	await adminPool.end();
}

const testPool = new pg.Pool({ connectionString: testUrl });
try {
	const folder = path.resolve(process.cwd(), 'drizzle');
	const journal = path.join(folder, 'meta', '_journal.json');
	if (fs.existsSync(journal)) {
		await migrate(drizzle(testPool), { migrationsFolder: folder });
		console.log('Migraciones aplicadas a la base de tests.');
	} else {
		console.log('No hay migraciones todavía; nada que aplicar.');
	}
} finally {
	await testPool.end();
}
