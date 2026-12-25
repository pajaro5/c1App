/**
 * H-306 · `/consent/llm`: prompt de `llm_transfer` (RN-69; privacidad.md §3;
 * ADR-041 — la evaluación IA es definitiva; sin consentimiento no hay llamada
 * al LLM ni banda; no existe "confirmación del tutor").
 *
 * - Solo learner; exige el aviso de privacidad vigente (si no → `/consent/privacy`).
 * - Load `{granted, version, grantedAt, legalEsUrl, returnTo}`; `version` es
 *   `LLM_TRANSFER_DOCUMENT_VERSION` (`llm-transfer-v1`, constante compartida;
 *   el copy del prompt vive en la i18n de UI).
 * - Acciones: `?/grant` (crea/activa `llm_transfer` con la versión vigente +
 *   auditoría; idempotente) y `?/decline` (no crea fila). Ambas vuelven a
 *   `returnTo` interno saneado (default `/account`).
 * - `returnTo` se toma del formulario (`returnTo`), de la query o de una cookie
 *   corta que fija el load (las formas de UI no llevan campo oculto). H-410
 *   puede enlazar `/consent/llm?returnTo=<ruta>`.
 * - H-306 no llama a ningún LLM: el guard está en `src/lib/server/consents.ts`
 *   (`withLlmTransferConsent` / `getLlmTransferGuard`) y lo consumirá H-410.
 */
import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getIdentity } from '$lib/server/auth/identity';
import {
	CONSENT_RETURN_TO_COOKIE,
	getConsentFlows,
	sanitizeReturnTo
} from '$lib/server/consents';

const RETURN_TO_COOKIE_PATH = '/consent/llm';

interface LlmActor {
	userId: string;
}

async function requireLlmActor(event: RequestEvent): Promise<LlmActor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	if (actor.role !== 'learner') throw error(403, 'Forbidden');
	return actor;
}

function returnToFrom(event: RequestEvent, form: FormData): string {
	const candidates = [
		form.get('returnTo'),
		event.url.searchParams.get('returnTo'),
		event.cookies.get(CONSENT_RETURN_TO_COOKIE)
	];
	for (const candidate of candidates) {
		if (typeof candidate === 'string' && candidate.trim().length > 0) {
			return sanitizeReturnTo(candidate);
		}
	}
	return '/account';
}

function clearReturnToCookie(event: RequestEvent): void {
	event.cookies.delete(CONSENT_RETURN_TO_COOKIE, { path: RETURN_TO_COOKIE_PATH });
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireLlmActor(event);
	const flows = getConsentFlows();
	const versions = await flows.getVersions();
	// El aviso de privacidad es obligatorio antes de hablar de transferencia a IA.
	const privacy = await getIdentity().consents.getActive(actor.userId, 'privacy_notice');
	if (!privacy || privacy.documentVersion !== versions.privacyNotice) {
		throw redirect(303, '/consent/privacy');
	}
	const returnTo = sanitizeReturnTo(event.url.searchParams.get('returnTo'), '/account');
	event.cookies.set(CONSENT_RETURN_TO_COOKIE, returnTo, {
		path: RETURN_TO_COOKIE_PATH,
		httpOnly: true,
		sameSite: 'lax',
		secure: event.url.protocol === 'https:',
		maxAge: 15 * 60
	});
	const active = await getIdentity().consents.getActive(actor.userId, 'llm_transfer');
	const notice = await flows.getPrivacyNotice();
	const legalEsUrl = flows.getLegalEsUrl(notice);
	return {
		granted: active !== null,
		version: versions.llmTransfer,
		grantedAt: active?.grantedAt ?? null,
		legalEsUrl,
		returnTo
	};
};

export const actions: Actions = {
	grant: async (event) => {
		const actor = await requireLlmActor(event);
		const form = await event.request.formData();
		const returnTo = returnToFrom(event, form);
		clearReturnToCookie(event);
		try {
			await getConsentFlows().grantLlmTransfer(actor.userId);
		} catch {
			console.error('[consent] no se pudo registrar llm_transfer');
			return fail(400, { success: false as const, errorCode: 'unknown' });
		}
		throw redirect(303, returnTo);
	},

	decline: async (event) => {
		await requireLlmActor(event);
		const form = await event.request.formData();
		const returnTo = returnToFrom(event, form);
		clearReturnToCookie(event);
		// "Not now": no se crea fila; sin consentimiento no se llamará al LLM.
		throw redirect(303, returnTo);
	}
};
