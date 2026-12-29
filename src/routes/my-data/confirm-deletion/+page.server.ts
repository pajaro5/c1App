/**
 * H-608 · Confirmación final del borrado tras re-autenticarse con el enlace
 * mágico. El token prueba que se abrió el correo; si es válido y del propio
 * aprendiz, `?/delete` crea la solicitud (gracia de 7 días, cuenta desactivada
 * y sesiones revocadas) y vuelve a sign-in con el aviso.
 */
import { fail, isRedirect, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getPrivacy } from '$lib/server/auth/privacy';
import { requireLearnerData } from '$lib/server/auth/my-data';

export const load: PageServerLoad = async (event) => {
	const actor = await requireLearnerData(event, 'learner.data.read');
	const token = event.url.searchParams.get('token') ?? '';
	if (!/^[0-9a-f]{64}$/i.test(token)) throw redirect(303, '/my-data?delete=invalid');
	const intent = await getPrivacy().getDeletionIntent(actor, token);
	if (!intent.valid) throw redirect(303, '/my-data?delete=invalid');
	return {
		token,
		email: actor.email
	};
};

export const actions: Actions = {
	delete: async (event) => {
		const actor = await requireLearnerData(event, 'learner.data.delete');
		const form = await event.request.formData();
		const rawToken = form.get('token');
		const token = typeof rawToken === 'string' ? rawToken : '';
		try {
			const result = await getPrivacy().confirmDeletion(actor, token);
			if (result.status === 'scheduled') {
				throw redirect(303, '/sign-in?deletion=scheduled');
			}
			if (result.status === 'deletion_exists') {
				return fail(409, { confirmError: 'deletion_exists' as const });
			}
			if (result.status === 'not_learner') {
				return fail(403, { confirmError: 'forbidden' as const });
			}
			return fail(400, { confirmError: 'invalid' as const });
		} catch (caught) {
			// `redirect()` se relanza; cualquier otro fallo no filtra detalles.
			if (isRedirect(caught)) throw caught;
			return fail(500, { confirmError: 'unknown' as const });
		}
	}
};
