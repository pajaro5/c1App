/**
 * H-608 · Composition root de privacidad para la app (rutas MyData y API de
 * descarga). Crea un pool propio perezoso y el orquestador script-safe
 * `src/lib/server/privacy.ts`; el worker y el CLI usan `createPrivacyFor(pool)`
 * directamente.
 */
import pg from 'pg';
import { readAuthEnv } from './env';
import { createPrivacyFor, type PrivacyService } from '../privacy';

let pool: pg.Pool | null = null;
let service: PrivacyService | null = null;

export function getPrivacy(): PrivacyService {
	if (!service) {
		const env = readAuthEnv();
		pool = new pg.Pool({ connectionString: env.databaseUrl });
		service = createPrivacyFor(pool);
	}
	return service;
}

/** Solo para apagado ordenado/tests: cierra el pool y descarta la instancia. */
export async function closePrivacy(): Promise<void> {
	const currentPool = pool;
	pool = null;
	service = null;
	if (currentPool) await currentPool.end().catch(() => undefined);
}
