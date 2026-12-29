import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import {
	authorize,
	type Action,
	type Actor,
	type DenialDecision
} from '$lib/server/auth/identity';
import {
	getLearnabilityAdmin,
	recalculateLearnability,
	setManualLearnability
} from '$lib/server/learnability';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEARNABILITY_VALUES = ['directional', 'aspectual', 'idiomatic'] as const;

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

/**
 * H-614 · `/admin/content` (CuratorLearnability): solo admin con capacidad
 * `curator` (route-access ya exige `admin.content.manage`; se vuelve a
 * comprobar aquí). No se muestran textos de alumnos ni PII: solo cifras
 * agregadas por acepción.
 */
async function requireCurator(event: RequestEvent, action: Action = 'admin.content.manage'): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	const decision = authorize(actor, action);
	if (!decision.allowed) {
		await auditDenial(actor, action, decision);
		denyPage(decision);
	}
	return actor;
}

const learnabilitySchema = z.object({
	senseId: z.string().regex(UUID_PATTERN),
	learnability: z.enum(LEARNABILITY_VALUES),
	reason: z.string().trim().min(1).max(500)
});

export const load: PageServerLoad = async (event) => {
	const actor = await requireCurator(event);
	const selectedSense = event.url.searchParams.get('sense');
	const view = await getLearnabilityAdmin(selectedSense);
	return {
		capabilities: [...actor.capabilities],
		view,
		saved: event.url.searchParams.get('saved') === '1',
		recalculated: event.url.searchParams.get('recalculated') === '1'
	};
};

export const actions: Actions = {
	/**
	 * `?/learnability`: cambia la etiqueta con motivo (autor admin, fecha y
	 * motivo). Solo escribe `content.lexical_senses`; los LearnerItems
	 * existentes no se reescriben (las siembras futuras leen la nueva etiqueta).
	 */
	learnability: async (event) => {
		const actor = await requireCurator(event);
		const form = await event.request.formData();
		const parsed = learnabilitySchema.safeParse({
			senseId: typeof form.get('senseId') === 'string' ? form.get('senseId') : '',
			learnability: typeof form.get('learnability') === 'string' ? form.get('learnability') : '',
			reason: typeof form.get('reason') === 'string' ? form.get('reason') : ''
		});
		if (!parsed.success) {
			return fail(400, { learnabilityError: 'invalid_input' as const });
		}
		const updated = await setManualLearnability({
			senseId: parsed.data.senseId,
			learnability: parsed.data.learnability,
			reason: parsed.data.reason,
			actorId: actor.userId
		});
		if (!updated) {
			return fail(404, { learnabilityError: 'not_found' as const });
		}
		throw redirect(
			303,
			`/admin/content?sense=${encodeURIComponent(parsed.data.senseId)}&saved=1`
		);
	},

	/**
	 * `?/recalculate`: ejecuta la regla automática sobre todas las acepciones
	 * con evidencia. Asigna autor `system`; nunca pisa etiquetas del curador; es
	 * idempotente. No toca ítems de aprendices.
	 */
	recalculate: async (event) => {
		await requireCurator(event);
		await recalculateLearnability();
		throw redirect(303, '/admin/content?recalculated=1');
	}
};
