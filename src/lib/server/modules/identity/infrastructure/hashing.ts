import { createHash, createHmac } from 'node:crypto';
import type { TokenHasher } from '../../../ports/identity';

export function sha256Hex(value: string): string {
	return createHash('sha256').update(value).digest('hex');
}

/**
 * Hasher de tokens (RN-57, RN-58; arquitectura §7):
 * - `hashCode`: Auth.js guarda en `verification_tokens.token` el hash
 *   sha256(`<código><AUTH_SECRET>`) en hexadecimal (ver `createHash` en
 *   `@auth/core`). El código tiene 6 dígitos y no se guarda en claro.
 * - `hashSessionToken`: sha256 del token de sesión; solo se usa para auditar
 *   revocaciones y distinguir `session_revoked` (nunca se guarda el token).
 * - `hashEmail`: HMAC-SHA256 con `AUTH_SECRET`; es lo único que va a `audit_log`.
 */
export function createTokenHasher(authSecret: string): TokenHasher {
	if (!authSecret) throw new Error('AUTH_SECRET no está definido.');
	return {
		hashCode: (code: string) => sha256Hex(`${code}${authSecret}`),
		hashSessionToken: (sessionToken: string) => sha256Hex(sessionToken),
		hashEmail: (email: string) => createHmac('sha256', authSecret).update(email).digest('hex')
	};
}
