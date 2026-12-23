/**
 * Configuración de Auth.js para SvelteKit (H-004).
 *
 * - Registro cerrado (RN-56): el callback `signIn` solo deja pasar un correo
 *   con invitación vigente o cuenta activa; crear la cuenta acepta la
 *   invitación en una transacción (ver `adapter.ts`).
 * - Enlace mágico + código de 6 dígitos (RN-57): el proveedor `email` usa como
 *   token el código de 6 dígitos, guarda el hash que calcula Auth.js y caduca a
 *   los 15 minutos; el correo sale por SMTP (Mailpit en local).
 * - Google es opcional: el proveedor solo se registra si existen
 *   `AUTH_GOOGLE_ID` y `AUTH_GOOGLE_SECRET` (ADR-037); sin ellos no hay botón.
 * - Sesión en base de datos, revocable, 30 días, cookie HttpOnly/SameSite=Lax
 *   y `Secure` cuando el sitio es HTTPS (RN-58).
 * - Sin atajos de inicio de sesión, en ningún entorno (RN-60).
 */
import { SvelteKitAuth, type SvelteKitAuthConfig } from '@auth/sveltekit';
import Google from '@auth/sveltekit/providers/google';
import Nodemailer from '@auth/sveltekit/providers/nodemailer';
import {
	SESSION_TTL_DAYS,
	SIGN_IN_TOKEN_TTL_MINUTES,
	isAdminCapability,
	isRole,
	normalizeEmail
} from '../modules/identity/domain/identity';
import { createAuthAdapter } from './adapter';
import { isGoogleConfigured, readAuthEnv } from './env';
import { getIdentity } from './identity';
import { createSendVerificationRequest, generateSignInCode } from './mail';

const SESSION_MAX_AGE_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60;
const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

function buildAuthConfig(): SvelteKitAuthConfig {
	const env = readAuthEnv();
	const providers: SvelteKitAuthConfig['providers'] = [];

	// ADR-037: Google solo si hay credenciales; si no, no existe el proveedor ni
	// el botón. Se confía en que Google verifica el correo; el callback `signIn`
	// exige `email_verified` y que el correo tenga invitación o cuenta.
	if (isGoogleConfigured(env)) {
		providers.push(
			Google({
				clientId: env.googleId ?? '',
				clientSecret: env.googleSecret ?? '',
				allowDangerousEmailAccountLinking: true
			})
		);
	}

	// Proveedor de enlace mágico. `id: 'email'` para que el callback sea
	// `/auth/callback/email` (el proveedor Nodemailer por defecto usa
	// 'nodemailer'). El token que viaja en el enlace y en el correo es el
	// código de 6 dígitos; Auth.js lo guarda con hash y lo consume una vez.
	const emailProvider = Nodemailer({
		id: 'email',
		server: {
			host: env.emailServerHost,
			port: env.emailServerPort,
			secure: env.emailServerPort === 465,
			...(env.emailServerUser
				? { auth: { user: env.emailServerUser, pass: env.emailServerPassword ?? '' } }
				: {})
		},
		from: env.emailFrom,
		maxAge: SIGN_IN_TOKEN_TTL_MINUTES * 60,
		normalizeIdentifier: normalizeEmail,
		generateVerificationToken: generateSignInCode,
		sendVerificationRequest: createSendVerificationRequest(env)
	});
	providers.push(emailProvider);

	return {
		secret: env.authSecret,
		trustHost: true,
		basePath: '/auth',
		providers,
		adapter: createAuthAdapter(),
		session: {
			strategy: 'database',
			maxAge: SESSION_MAX_AGE_SECONDS,
			updateAge: SESSION_UPDATE_AGE_SECONDS
		},
		pages: {
			signIn: '/sign-in',
			verifyRequest: '/sign-in/check-email',
			// Los errores de Auth.js (enlace vencido/usado, Google sin invitación)
			// vuelven a SignIn, que los mapea a códigos estables y a su copy.
			error: '/sign-in'
		},
		callbacks: {
			async signIn(params) {
				try {
					const account = params.account;
					const user = params.user;
					if (account?.provider === 'google') {
						const profile = params.profile as
							| { email?: unknown; email_verified?: unknown }
							| undefined;
						if (profile?.email_verified !== true) return false;
						const email =
							typeof profile.email === 'string' ? profile.email : (user.email ?? '');
						return email ? await getIdentity().isSignInAllowed(email) : false;
					}
					if (account?.provider === 'email') {
						// Fase de solicitud (`verificationRequest`) y fase de callback:
						// el correo debe tener invitación vigente o cuenta activa.
						return user.email ? await getIdentity().isSignInAllowed(user.email) : false;
					}
					return false;
				} catch {
					console.error('[auth] signIn gate failed');
					return false;
				}
			},

			async session(params) {
				const session = params.session;
				const user = (
					params as {
						user?: {
							id?: string;
							email?: string;
							displayName?: string | null;
							name?: string | null;
							role?: unknown;
							capabilities?: unknown;
						};
					}
				).user;
				const role = isRole(user?.role) ? user.role : null;
				const capabilities =
					role === 'admin' && Array.isArray(user?.capabilities)
						? user.capabilities.filter(isAdminCapability)
						: [];
				const displayName =
					user?.displayName ?? user?.name ?? user?.email ?? '';
				const rawExpires = (session as { expires?: unknown }).expires;
				const expires = rawExpires instanceof Date ? rawExpires.toISOString() : rawExpires;
				return {
					...session,
					user: {
						id: user?.id ?? '',
						email: user?.email ?? '',
						name: displayName,
						displayName,
						role,
						capabilities
					},
					expires
				} as unknown as typeof session;
			},

			async redirect({ url, baseUrl }) {
				if (url.startsWith('/')) return `${baseUrl}${url}`;
				try {
					if (new URL(url).origin === new URL(baseUrl).origin) return url;
				} catch {
					// URL inválida: se cae al baseUrl.
				}
				return baseUrl;
			}
		},
		events: {
			async signIn(params) {
				try {
					const userId = params.user.id;
					if (userId) {
						await getIdentity().recordSignIn({
							userId,
							provider: params.account?.provider
						});
					}
				} catch {
					console.error('[auth] signIn audit failed');
				}
			},
			async signOut(params) {
				try {
					const session = (
						params as { session?: { sessionToken?: string; userId?: string } }
					).session;
					if (session?.sessionToken && session.userId) {
						await getIdentity().recordSignOut({
							userId: session.userId,
							sessionToken: session.sessionToken
						});
					}
				} catch {
					console.error('[auth] signOut audit failed');
				}
			}
		},
		logger: {
			// Nada de datos personales en logs (CLAUDE.md): solo el nombre del error.
			error(error) {
				console.error('[auth] error', error?.name ?? 'Error');
			},
			warn(message) {
				console.warn('[auth] warning', message);
			},
			debug() {
				// Silencio en desarrollo: Auth.js puede incluir correos en debug.
			}
		}
	};
}

let cachedConfig: SvelteKitAuthConfig | null = null;

/** Configuración perezosa y única (no lee el entorno al construir). */
export function getAuthConfig(): SvelteKitAuthConfig {
	if (!cachedConfig) cachedConfig = buildAuthConfig();
	return cachedConfig;
}

export const {
	handle: authHandle,
	signIn: authSignInAction,
	signOut: authSignOutAction
} = SvelteKitAuth(async () => getAuthConfig());
