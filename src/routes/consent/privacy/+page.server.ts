/**
 * H-306 · `/consent/privacy`: aviso de privacidad obligatorio (privacidad.md
 * §3; CU-01/CU-24).
 *
 * - Gate: toda cuenta autenticada sin `privacy_notice` activo con la versión
 *   vigente es redirigida aquí desde `/app*`, `/account` y `/admin*`.
 * - Load `{version, title, notice, legalEsUrl}`; el texto en inglés sencillo
 *   viene de `getContent().legal.privacyNotice()` (content, content-dev) y la
 *   versión legal en español se sirve en `/legal/privacy-notice-v2.es` (v1, registro, en `/legal/privacy-notice-v1.es`).
 * - Si ya tiene la versión vigente aceptada (o la acepta mientras tanto) →
 *   303 a la landing de su rol (`/app`, `/admin`, `/account`).
 * - Acciones: `?/accept` (checkbox `accept='1'`; el servidor usa **siempre** la
 *   versión vigente, no la del cliente; `privacy_accept_required` si falta) y
 *   `?/signout` (para no atrapar a la cuenta en el aviso).
 */
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { getIdentity, landingForRole } from '$lib/server/auth/identity';
import { performSignOut } from '$lib/server/auth/signout';
import { getConsentFlows } from '$lib/server/consents';
import { PRIVACY_NOTICE_LEGAL_ES_URL } from '$lib/shared/legal';

export const load: PageServerLoad = async (event) => {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	const flows = getConsentFlows();
	const versions = await flows.getVersions();
	const active = await getIdentity().consents.getActive(actor.userId, 'privacy_notice');
	if (active && active.documentVersion === versions.privacyNotice) {
		throw redirect(303, landingForRole(actor.role));
	}
	const notice = await flows.getPrivacyNotice();
	const legalEsUrl = flows.getLegalEsUrl(notice) || PRIVACY_NOTICE_LEGAL_ES_URL;
	return {
		version: notice?.documentVersion ?? versions.privacyNotice,
		title: notice?.title ?? 'Privacy notice',
		notice,
		legalEsUrl
	};
};

export const actions: Actions = {
	accept: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const form = await event.request.formData();
		if (form.get('accept') !== '1') {
			return fail(400, { success: false as const, errorCode: 'privacy_accept_required' });
		}
		try {
			// La versión la decide el servidor (vigente); no se confía en el cliente.
			await getConsentFlows().acceptPrivacyNotice(actor.userId);
		} catch {
			// Sin PII en el log; error genérico para la UI.
			console.error('[consent] no se pudo registrar la aceptación del aviso');
			return fail(400, { success: false as const, errorCode: 'unknown' });
		}
		throw redirect(303, landingForRole(actor.role));
	},

	signout: async (event) => {
		await performSignOut(event);
	}
};
