/**
 * Variables de entorno de auth y correo (arquitectura §10.1.1, ADR-037).
 * Se leen con `process.env` (no `$env`) para que scripts y tests funcionen sin
 * SvelteKit. Nunca se registran en logs.
 */
export interface AuthEnv {
	authSecret: string;
	authUrl: string | null;
	databaseUrl: string;
	googleId: string | null;
	googleSecret: string | null;
	emailServerHost: string;
	emailServerPort: number;
	emailServerUser: string | null;
	emailServerPassword: string | null;
	emailFrom: string;
}

function optional(value: string | undefined): string | null {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
}

export function readAuthEnv(source: NodeJS.ProcessEnv = process.env): AuthEnv {
	const authSecret = source.AUTH_SECRET?.trim();
	if (!authSecret) {
		throw new Error('AUTH_SECRET no está definido. Copia .env.example a .env y genera un secreto.');
	}
	const databaseUrl = source.DATABASE_URL?.trim();
	if (!databaseUrl) {
		throw new Error('DATABASE_URL no está definido. Copia .env.example a .env.');
	}
	const portRaw = source.EMAIL_SERVER_PORT?.trim();
	const emailServerPort = portRaw ? Number.parseInt(portRaw, 10) : 1025;
	return {
		authSecret,
		authUrl: optional(source.AUTH_URL),
		databaseUrl,
		googleId: optional(source.AUTH_GOOGLE_ID),
		googleSecret: optional(source.AUTH_GOOGLE_SECRET),
		emailServerHost: source.EMAIL_SERVER_HOST?.trim() || 'localhost',
		emailServerPort: Number.isFinite(emailServerPort) ? emailServerPort : 1025,
		emailServerUser: optional(source.EMAIL_SERVER_USER),
		emailServerPassword: optional(source.EMAIL_SERVER_PASSWORD),
		emailFrom: source.EMAIL_FROM?.trim() || 'C1 Advanced <no-reply@c1app.test>'
	};
}

/** ADR-037: Google solo se registra (y su botón solo se muestra) si existen ambas variables. */
export function isGoogleConfigured(env: AuthEnv = readAuthEnv()): boolean {
	return Boolean(env.googleId && env.googleSecret);
}
