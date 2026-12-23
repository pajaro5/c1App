import 'dotenv/config';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	throw new Error('DATABASE_URL no está definido. Copia .env.example a .env.');
}

export const pool = new pg.Pool({ connectionString });
export const db = drizzle(pool);