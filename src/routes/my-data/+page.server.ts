/**
 * H-608 · MyData (CU-24/CU-24a): exportar mis datos y borrar mi cuenta.
 * Solo el aprendiz dueño de sus datos; la cuenta en gracia solo puede entrar
 * aquí (el hook bloquea el resto de la app).
 */
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getPrivacy } from '$lib/server/auth/privacy';
import { requireLearnerData, sendDeletionMagicLink } from '$lib/server/auth/my-data';

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearnerData(event, 'learner.data.read');
	const state = await getPrivacy().getState(actor);
	const params = event.url.searchParams;
	return {
		state,
		notices: {
			exportRequested: params.get('export') === 'requested',
			deleteLinkSent: params.get('delete') === 'link_sent',
			deleteInvalid: params.get('delete') === 'invalid',
			cancelled: params.get('cancelled') === '1'
		}
	};
};

export const actions: Actions = {
	/** Pide la exportación (máx. 1/día local); el worker la genera en <1 h. */
	export: async (event) => {
		const actor = await requireLearnerData(event, 'learner.data.read');
		try {
			const result = await getPrivacy().requestExport(actor);
			if (result.status === 'limit') return fail(429, { exportError: 'limit' as const });
			if (result.status === 'deletion_pending') {
				return fail(409, { exportError: 'deletion_pending' as const });
			}
			if (result.status === 'not_learner') {
				return fail(403, { exportError: 'forbidden' as const });
			}
		} catch {
			return fail(500, { exportError: 'unknown' as const });
		}
		throw redirect(303, '/my-data?export=requested');
	},

	/** Cancela el borrado durante los 7 días de gracia. */
	'cancel-deletion': async (event) => {
		const actor = await requireLearnerData(event, 'learner.data.delete');
		try {
			const result = await getPrivacy().cancelDeletion(actor);
			if (result.status !== 'cancelled') {
				return fail(409, { cancelError: 'not_grace' as const });
			}
		} catch {
			return fail(500, { cancelError: 'unknown' as const });
		}
		throw redirect(303, '/my-data?cancelled=1');
	},

	/**
	 * Paso 1 del borrado: escribir DELETE y pedir el enlace mágico de
	 * re-autenticación. No borra nada todavía; el enlace lleva a
	 * `/my-data/confirm-deletion?token=…`.
	 */
	'request-deletion': async (event) => {
		const actor = await requireLearnerData(event, 'learner.data.delete');
		const form = await event.request.formData();
		const rawConfirm = form.get('confirm');
		const confirm = typeof rawConfirm === 'string' ? rawConfirm.trim() : '';
		if (confirm !== 'DELETE') {
			return fail(400, { deleteError: 'confirmation_required' as const });
		}
		const intent = await getPrivacy().createDeletionIntent(actor);
		if (intent.status !== 'ok') {
			if (intent.status === 'deletion_exists') {
				return fail(409, { deleteError: 'deletion_exists' as const });
			}
			return fail(403, { deleteError: 'forbidden' as const });
		}
		const redirectTo = `/my-data/confirm-deletion?token=${intent.token}`;
		const sent = await sendDeletionMagicLink(event, actor.email, redirectTo);
		if (sent === 'rate_limited') {
			return fail(429, { deleteError: 'rate_limited' as const });
		}
		if (sent !== 'sent') {
			return fail(500, { deleteError: 'unknown' as const });
		}
		throw redirect(303, '/my-data?delete=link_sent');
	}
};
