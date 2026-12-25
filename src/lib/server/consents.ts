/**
 * H-306 · Composition root de consentimientos para la app (gate de aviso,
 * `llm_transfer` y guard de LLM) — privacidad.md §3; RN-69; CU-01/CU-24;
 * ADR-041 (evaluación IA definitiva, sin tutor humano).
 *
 * - **Gate `privacy_notice`** (lead H-306): toda cuenta autenticada sin una
 *   fila activa de `privacy_notice` con la versión vigente es redirigida a
 *   `/consent/privacy` desde las rutas de app (`/app*`, `/account`, `/admin*`).
 *   La versión vigente sale de `getContent().legal.privacyNotice()`
 *   (`privacy-notice-v2` vigente; `privacy-notice-v1` es registro histórico); si content falla se usa la constante compartida.
 *   Una versión nueva con cambios de fondo vuelve a pedir el aviso: al
 *   aceptarla, el servicio revoca la fila activa anterior y crea una nueva.
 *   Sign out no queda atrapado: `/account?/signout` y `?/signout-all` se
 *   eximen del gate y `/consent/privacy` tiene su propia acción `?/signout`.
 * - **`llm_transfer`**: no es gate global; se pide en `/consent/llm` (learner,
 *   aviso vigente) o desde Account. Sin una fila activa, el **guard** de LLM
 *   no invoca al proveedor: `withLlmTransferConsent(userId, invoke)` lanza
 *   `LlmTransferNotAuthorizedError` (`code: 'not_authorized'`) sin llamar a
 *   `invoke`. H-410 (evaluación IA) debe envolver toda llamada al LLM con
 *   este guard; no existe "confirmación del tutor" (R-01/R-02, ADR-041).
 * - Las APIs no se bloquean por el aviso (el gate es de páginas); el cliente
 *   no sincroniza en `/consent/*`. `/legal/*` es público.
 */
import { getContent } from './content';
import { getIdentity } from './auth/identity';
import {
	LLM_TRANSFER_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	PRIVACY_NOTICE_LEGAL_ES_URL
} from '../shared/legal';
import type { PrivacyNotice } from './modules/content/application/content-service';
import type { IdentityConsentsService } from './modules/identity/application/service';

export { LLM_TRANSFER_DOCUMENT_VERSION, PRIVACY_NOTICE_DOCUMENT_VERSION };

/** Ruta de la pantalla de aviso obligatorio (gate). */
export const PRIVACY_CONSENT_PATH = '/consent/privacy';
/** Ruta del prompt de `llm_transfer` (H-410 podrá enlazarla con `returnTo`). */
export const LLM_CONSENT_PATH = '/consent/llm';
export const CONSENT_RETURN_TO_COOKIE = 'consent_return_to';

export interface ConsentVersions {
	privacyNotice: string;
	llmTransfer: string;
}

/** Rutas de app sujetas al gate de aviso (páginas; las APIs no se bloquean). */
export function isGatedConsentPath(pathname: string): boolean {
	return (
		pathname === '/app' ||
		pathname.startsWith('/app/') ||
		pathname === '/account' ||
		pathname.startsWith('/account/') ||
		pathname === '/admin' ||
		pathname.startsWith('/admin/')
	);
}

/** Acciones de cierre de sesión que nunca deben quedar atrapadas por el gate. */
export function isSignOutAction(url: URL): boolean {
	return url.searchParams.has('/signout') || url.searchParams.has('/signout-all');
}

/** ¿La fila activa corresponde a la versión vigente del aviso? */
export function isPrivacyNoticeCurrent(
	active: { documentVersion: string } | null | undefined,
	currentVersion: string
): boolean {
	return active != null && active.documentVersion === currentVersion;
}

/** Sanitiza un `returnTo` interno (sin open redirect ni rutas de auth/API). */
export function sanitizeReturnTo(
	value: string | null | undefined,
	fallback = '/account'
): string {
	if (typeof value !== 'string') return fallback;
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > 500) return fallback;
	if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
		return fallback;
	}
	for (const character of trimmed) {
		const code = character.charCodeAt(0);
		if (code < 0x20 || code === 0x7f) return fallback;
	}
	const pathname = trimmed.split(/[?#]/, 1)[0] ?? '';
	if (
		pathname === '/sign-in' ||
		pathname.startsWith('/sign-in/') ||
		pathname === '/auth' ||
		pathname.startsWith('/auth/') ||
		pathname === '/api' ||
		pathname.startsWith('/api/') ||
		pathname === '/consent' ||
		pathname.startsWith('/consent/') ||
		pathname === '/legal' ||
		pathname.startsWith('/legal/')
	) {
		return fallback;
	}
	return trimmed;
}

/** Versiones vigentes: aviso desde content (fallback constante) y llm-transfer. */
export async function getCurrentConsentVersions(): Promise<ConsentVersions> {
	let privacyNotice: string = PRIVACY_NOTICE_DOCUMENT_VERSION;
	try {
		const notice = await getContent().legal.privacyNotice();
		if (notice?.documentVersion) privacyNotice = notice.documentVersion;
	} catch {
		// Fallback: la versión compartida sigue siendo la vigente aunque el texto
		// no se pueda leer (p. ej. content no disponible en un test).
	}
	return { privacyNotice, llmTransfer: LLM_TRANSFER_DOCUMENT_VERSION };
}

export interface ConsentFlows {
	getVersions(): Promise<ConsentVersions>;
	/** Texto del aviso vigente o null si content no puede leerlo. */
	getPrivacyNotice(): Promise<PrivacyNotice | null>;
	/** URL de la versión legal en español (del aviso; fallback compartido). */
	getLegalEsUrl(notice?: PrivacyNotice | null): string;
	/**
	 * ¿Debe pedirse el aviso? (sin fila activa o con versión distinta de la
	 * vigente). Ante un fallo de lectura no bloquea la app (fail-open) y lo
	 * registra sin datos personales.
	 */
	needsPrivacyNotice(userId: string, options?: { currentVersion?: string }): Promise<boolean>;
	/** Acepta el aviso con la versión vigente (idempotente; supersede si cambia). */
	acceptPrivacyNotice(userId: string): Promise<{
		status: 'granted' | 'already_active';
		documentVersion: string;
	}>;
	/** Concede `llm_transfer` con la versión vigente (`llm-transfer-v1`). */
	grantLlmTransfer(userId: string): Promise<{ status: 'granted' | 'already_active' }>;
	/** Revoca `llm_transfer` (solo `revoked_at`; la fila anterior queda intacta). */
	revokeLlmTransfer(userId: string): Promise<{ status: 'revoked' | 'not_active' }>;
	hasActiveLlmTransfer(userId: string): Promise<boolean>;
}

export interface ConsentFlowsDeps {
	consents: IdentityConsentsService;
	/** Por defecto, versiones de content/shared legal. Inyectable en tests. */
	versions?: () => Promise<ConsentVersions>;
	/** Por defecto, `getContent().legal.privacyNotice()`. Inyectable en tests. */
	notice?: () => Promise<PrivacyNotice | null>;
}

export function createConsentFlows(deps: ConsentFlowsDeps): ConsentFlows {
	const getVersions = deps.versions ?? getCurrentConsentVersions;
	const readNotice =
		deps.notice ??
		(async (): Promise<PrivacyNotice | null> => {
			try {
				return await getContent().legal.privacyNotice();
			} catch {
				return null;
			}
		});
	const getLegalEsUrl = (notice?: PrivacyNotice | null): string =>
		notice?.legalVersion?.url ?? PRIVACY_NOTICE_LEGAL_ES_URL;
	return {
		getVersions,
		getPrivacyNotice: readNotice,
		getLegalEsUrl,
		async needsPrivacyNotice(userId, options) {
			try {
				const current = options?.currentVersion ?? (await getVersions()).privacyNotice;
				const active = await deps.consents.getActive(userId, 'privacy_notice');
				return !isPrivacyNoticeCurrent(active, current);
			} catch {
				console.error('[consents] no se pudo comprobar el aviso de privacidad');
				return false;
			}
		},
		async acceptPrivacyNotice(userId) {
			const current = (await getVersions()).privacyNotice;
			const outcome = await deps.consents.grant(userId, 'privacy_notice', current);
			return { status: outcome.status, documentVersion: outcome.consent.documentVersion };
		},
		async grantLlmTransfer(userId) {
			const current = (await getVersions()).llmTransfer;
			const outcome = await deps.consents.grant(userId, 'llm_transfer', current);
			return { status: outcome.status };
		},
		async revokeLlmTransfer(userId) {
			const outcome = await deps.consents.revoke(userId, 'llm_transfer');
			return { status: outcome.status };
		},
		hasActiveLlmTransfer: (userId) => deps.consents.hasActive(userId, 'llm_transfer')
	};
}

let flows: ConsentFlows | null = null;

/** Flujos de consentimiento de la app (singleton perezoso). */
export function getConsentFlows(): ConsentFlows {
	if (!flows) {
		flows = createConsentFlows({ consents: getIdentity().consents });
	}
	return flows;
}

/** Solo tests: descarta la instancia cacheada. */
export function resetConsentFlows(): void {
	flows = null;
}

// ---------------------------------------------------------------------------
// Guard de `llm_transfer` (H-410 / RN-69 / ADR-041)
// ---------------------------------------------------------------------------

/**
 * Error del guard de transferencia a DeepSeek (China): sin `llm_transfer`
 * activo no se llama al LLM. `code` estable para H-410: `'not_authorized'`
 * (evaluacion.md: la evaluación queda `not_authorized`, sin banda; no hay
 * tutor humano ni "pending tutor confirmation" — R-01/R-02).
 */
export class LlmTransferNotAuthorizedError extends Error {
	readonly code = 'not_authorized' as const;
	readonly kind = 'llm_transfer' as const;

	constructor() {
		super('llm_transfer consent is required before calling the LLM');
		this.name = 'LlmTransferNotAuthorizedError';
	}
}

export interface LlmTransferGuard {
	hasConsent(userId: string): Promise<boolean>;
	/** Lanza `LlmTransferNotAuthorizedError` si no hay `llm_transfer` activo. */
	assertAllowed(userId: string): Promise<void>;
	/**
	 * Comprueba el consentimiento y **solo entonces** invoca `invoke` (la
	 * llamada al LLM). Sin consentimiento, `invoke` no se ejecuta.
	 */
	withConsent<T>(userId: string, invoke: () => Promise<T> | T): Promise<T>;
}

export interface LlmTransferGuardDeps {
	hasActive: (userId: string, kind: 'llm_transfer') => Promise<boolean>;
}

export function createLlmTransferGuard(deps: LlmTransferGuardDeps): LlmTransferGuard {
	async function hasConsent(userId: string): Promise<boolean> {
		try {
			return await deps.hasActive(userId, 'llm_transfer');
		} catch {
			// Ante un fallo de lectura, no se autoriza la transferencia (fail-closed).
			return false;
		}
	}
	async function assertAllowed(userId: string): Promise<void> {
		if (!(await hasConsent(userId))) throw new LlmTransferNotAuthorizedError();
	}
	return {
		hasConsent,
		assertAllowed,
		async withConsent<T>(userId: string, invoke: () => Promise<T> | T): Promise<T> {
			await assertAllowed(userId);
			return await invoke();
		}
	};
}

let llmGuard: LlmTransferGuard | null = null;

/** Guard de LLM de la app (consulta `identity.consents`). H-410 lo consume. */
export function getLlmTransferGuard(): LlmTransferGuard {
	if (!llmGuard) {
		llmGuard = createLlmTransferGuard({
			hasActive: (userId, kind) => getIdentity().consents.hasActive(userId, kind)
		});
	}
	return llmGuard;
}

/** Solo tests: descarta el guard cacheado. */
export function resetLlmTransferGuard(): void {
	llmGuard = null;
}

/**
 * Atajo para H-410: envuelve la llamada al LLM. Sin `llm_transfer` activo se
 * lanza `LlmTransferNotAuthorizedError` (`code:'not_authorized'`) y `invoke`
 * no se ejecuta.
 */
export function withLlmTransferConsent<T>(
	userId: string,
	invoke: () => Promise<T> | T
): Promise<T> {
	return getLlmTransferGuard().withConsent(userId, invoke);
}
