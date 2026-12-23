import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	console.error('DATABASE_URL no está definido. Copia .env.example a .env.');
	process.exit(1);
}

const pool = new pg.Pool({ connectionString });
const folder = path.resolve(process.cwd(), 'drizzle');
const journal = path.join(folder, 'meta', '_journal.json');

try {
	if (!fs.existsSync(journal)) {
		console.log('No hay migraciones todavía; nada que aplicar.');
	} else {
		await migrate(drizzle(pool), { migrationsFolder: folder });
		console.log('Migraciones aplicadas.');
	}
} finally {
	await pool.end();
}