import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import {
	AuthorizationError,
	authorize,
	getIdentity,
	type Action,
	type Actor,
	type DenialDecision
} from '$lib/server/auth/identity';
import { performSignOut } from '$lib/server/auth/signout';
import { getConsentFlows } from '$lib/server/consents';
import { PRIVACY_NOTICE_LEGAL_ES_URL } from '$lib/shared/legal';
import {
	getLearnerReset,
	isLearnerResetAllowed,
	LearnerResetUnavailableError
} from '$lib/server/auth/learner-reset';
import {
	getLearner,
	LearnerRuleError,
	readProfileForm
} from '$lib/server/learner';
import { getNotifications, NotificationsRuleError } from '$lib/server/notifications';

async function requireActor(event: Parameters<PageServerLoad>[0]): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	return actor;
}

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

async function authorizeOrDeny(actor: Actor, action: Action): Promise<void> {
	const decision = authorize(actor, action);
	if (!decision.allowed) {
		await auditDenial(actor, action, decision);
		denyPage(decision);
	}
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireActor(event);
	await authorizeOrDeny(actor, 'account.read');
	const saved = event.url.searchParams.get('saved') === '1';
	const voiceSaved = event.url.searchParams.get('voice') === '1';
	const resetDone = event.url.searchParams.get('reset') === '1';
	const reminderSaved = event.url.searchParams.get('reminder') === '1';
	const pushParam = event.url.searchParams.get('push');
	const pushSaved: 'on' | 'off' | null =
		pushParam === 'on' || pushParam === 'off' ? pushParam : null;
	// H-306 · Privacy & consents: estado de los consentimientos del propio
	// usuario (sin PII: solo versión/fecha), versión vigente y enlace legal ES.
	// `llm_transfer` solo aplica a learner (la evaluación IA de sus textos);
	// el aviso de privacidad aplica a toda cuenta autenticada (gate).
	const flows = getConsentFlows();
	const versions = await flows.getVersions();
	const consentRows = await getIdentity().consents.list(actor.userId);
	const activePrivacy =
		consentRows.find((row) => row.kind === 'privacy_notice' && row.revokedAt === null) ?? null;
	const activeLlm =
		consentRows.find((row) => row.kind === 'llm_transfer' && row.revokedAt === null) ?? null;
	const revokedLlmAt =
		consentRows
			.filter((row) => row.kind === 'llm_transfer' && row.revokedAt !== null)
			.map((row) => row.revokedAt as string)
			.sort()
			.at(-1) ?? null;
	const noticeForUrl = await flows.getPrivacyNotice();
	const consentsNotice: 'llm_revoked' | null =
		event.url.searchParams.get('consents') === 'llm_revoked' ? 'llm_revoked' : null;
	const base = {
		user: { email: actor.email, role: actor.role, displayName: actor.displayName },
		saved,
		// H-412 · solo lo usa el bloque Voice (learner); admin/tutor no lo ven.
		speechLocale: null as 'en-US' | 'en-GB' | null,
		voiceSaved,
		// #190: el reset de progreso solo existe para el propio learner y con
		// ALLOW_LEARNER_RESET=true; admin/tutor y flag off no lo ven.
		resetAvailable: actor.role === 'learner' && isLearnerResetAllowed(),
		resetDone,
		// H-208: avisos de guardado de recordatorio/push (PRG).
		reminderSaved,
		pushSaved,
		// H-306: consentimientos (Privacy & consents).
		consents: {
			privacyNotice: activePrivacy
				? { version: activePrivacy.documentVersion, grantedAt: activePrivacy.grantedAt }
				: null,
			llmTransfer:
				actor.role === 'learner' && activeLlm
					? { version: activeLlm.documentVersion, grantedAt: activeLlm.grantedAt }
					: null,
			llmTransferRevokedAt: actor.role === 'learner' ? revokedLlmAt : null,
			currentPrivacyVersion: versions.privacyNotice,
			currentLlmVersion: versions.llmTransfer,
			legalEsUrl: flows.getLegalEsUrl(noticeForUrl) || PRIVACY_NOTICE_LEGAL_ES_URL
		},
		consentsNotice
	};
	// Metas y preferencias (CU-03): solo el aprendiz las tiene; admin/tutor no
	// ven datos de aprendizaje (autorizacion.md §6). El recordatorio (H-208)
	// tampoco: solo learner con perfil.
	if (actor.role !== 'learner') {
		return { ...base, goals: null, interestsOptions: null, reminder: null };
	}
	const learner = getLearner();
	const profile = await learner.getProfile(actor);
	// Sin fila de perfil (aprendiz nuevo o tras el reset #190) no hay metas que
	// editar: la UI no pinta la sección y el CTA correcto está en /app.
	if (!profile.exists) {
		return { ...base, speechLocale: null, goals: null, interestsOptions: null, reminder: null };
	}
	const reminder = await getNotifications().getReminderSettings(actor);
	return {
		...base,
		// H-412 · variedad de inglés del perfil (default en-US del perfil).
		speechLocale: profile.speechLocale,
		goals: {
			examDate: profile.examDate,
			horizonMonths: profile.horizonMonths,
			minutes: profile.sessionTargetMinutes,
			interests: profile.interests,
			speechLocale: profile.speechLocale
		},
		interestsOptions: learner.getInterestOptions(),
		reminder: {
			pushEnabled: reminder.preferences.pushEnabled,
			reminderLocalTime: reminder.preferences.reminderLocalTime,
			quietFrom: reminder.preferences.quietFrom,
			quietTo: reminder.preferences.quietTo,
			weeklyReviewEmail: reminder.preferences.weeklyReviewEmail,
			vapidPublicKey: reminder.vapidPublicKey,
			timezone: reminder.timezone
		}
	};
};

export const actions: Actions = {
	/** Cerrar sesión: revoca la sesión en el servidor, borra la cookie y va a SignIn. */
	signout: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		await authorizeOrDeny(actor, 'account.sign_out');
		await performSignOut(event);
	},

	/**
	 * Cerrar sesión en todos los dispositivos (CU-01 *b, RN-58): borra todas las
	 * sesiones de la cuenta (también la actual) y audita las revocaciones.
	 * Implementado en servidor; la UI de R0 no lo pinta (Account → Security).
	 */
	'signout-all': async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		await authorizeOrDeny(actor, 'account.sign_out_all');
		try {
			await getIdentity().revokeAllSessions(actor);
		} catch (caught) {
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'account.sign_out_all', caught.decision);
				denyPage(caught.decision);
			}
			throw caught;
		}
		await performSignOut(event);
	},

	/**
	 * `?/goals` (CU-03; H-105): cambia fecha de examen (o "sin fecha"), minutos
	 * diarios e intereses sin tocar la autoevaluación guardada. Solo learner:
	 * si admin/tutor lo envía, 403 `{ goalsError: 'forbidden' }` y auditoría.
	 * El plan se regenera "desde el día siguiente" cuando exista H-108; aquí
	 * solo se persiste el perfil (deuda documentada, no se simula).
	 */
	goals: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const form = await event.request.formData();
		// H-412 · actualización parcial: el form de Voice solo manda speechLocale;
		// el de Goals manda sus campos (y puede incluir speechLocale).
		const localeRaw = form.get('speechLocale');
		const speechLocale: 'en-US' | 'en-GB' | null =
			localeRaw === 'en-US' || localeRaw === 'en-GB' ? localeRaw : null;
		const hasLocaleField = form.has('speechLocale');
		if (hasLocaleField && speechLocale === null) {
			return fail(400, { voiceError: 'invalid_speech_locale' as const });
		}
		const hasGoals = ['examMode', 'examDate', 'minutes', 'interests', 'answers'].some((key) =>
			form.has(key)
		);

		// --- Solo variedad de inglés: guarda SOLO speechLocale (no toca metas). ---
		if (!hasGoals) {
			if (!speechLocale) return fail(400, { voiceError: 'invalid_speech_locale' as const });
			if (actor.role !== 'learner') return fail(403, { voiceError: 'forbidden' as const });
			try {
				const profile = await getLearner().getProfile(actor);
				if (!profile.exists) return fail(400, { voiceError: 'forbidden' as const });
				await getLearner().saveSpeechLocale(actor, speechLocale);
			} catch (caught) {
				if (caught instanceof LearnerRuleError) {
					return fail(400, { voiceError: caught.code });
				}
				if (caught instanceof AuthorizationError) {
					await auditDenial(actor, 'learner.data.write', caught.decision);
					return fail(caught.decision.status, { voiceError: 'forbidden' as const });
				}
				throw caught;
			}
			// Éxito parcial sin redirect: el form de Voice recibe {voiceSaved, speechLocale}.
			return { voiceSaved: true as const, speechLocale };
		}

		// --- Metas (con o sin locale): camino existente, añadiendo locale si viene. ---
		const parsed = readProfileForm(form, { withSelfAssessment: false });
		try {
			await getLearner().saveProfile(actor, {
				examDate: parsed.examDate,
				sessionTargetMinutes: parsed.sessionTargetMinutes,
				interests: parsed.interests,
				...(speechLocale ? { speechLocale } : {})
			});
		} catch (caught) {
			if (caught instanceof LearnerRuleError) {
				return fail(400, { goalsError: caught.code, values: parsed.values });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(caught.decision.status, {
					goalsError: 'forbidden',
					values: parsed.values
				});
			}
			throw caught;
		}
		// `voice=1` solo con locale: Goals+acento muestra “Saved.” en Voice; Goals solo
		// conserva el redirect histórico /account?saved=1.
		throw redirect(
			303,
			speechLocale ? '/account?saved=1&voice=1#account-voice' : '/account?saved=1'
		);
	},

	/**
	 * H-208 `?/reminder`: guarda hora del recordatorio y horas de silencio
	 * (solo learner con perfil). Éxito → 303 `/account?reminder=1`; fallo 400
	 * `{ reminderError: 'invalid_time'|'invalid_quiet'|'forbidden'|'unknown',
	 * values }`. `weeklyReviewEmail` es opcional (si no llega, no se toca).
	 */
	reminder: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const form = await event.request.formData();
		const field = (name: string): string => {
			const value = form.get(name);
			return typeof value === 'string' ? value : '';
		};
		const values = {
			reminderLocalTime: field('reminderLocalTime').trim(),
			quietFrom: field('quietFrom').trim(),
			quietTo: field('quietTo').trim()
		};
		const emailRaw = field('weeklyReviewEmail').trim();
		const weeklyReviewEmail =
			emailRaw === '' ? undefined : emailRaw === '1' || emailRaw === 'true';
		if (actor.role !== 'learner' || !(await getLearner().getProfile(actor)).exists) {
			return fail(400, { reminderError: 'forbidden' as const, values });
		}
		try {
			await getNotifications().updateReminder(actor, {
				reminderLocalTime: values.reminderLocalTime,
				quietFrom: values.quietFrom,
				quietTo: values.quietTo,
				...(weeklyReviewEmail === undefined ? {} : { weeklyReviewEmail })
			});
		} catch (caught) {
			if (caught instanceof NotificationsRuleError) {
				const code =
					caught.code === 'invalid_time' || caught.code === 'invalid_quiet'
						? caught.code
						: 'unknown';
				return fail(400, { reminderError: code, values });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(400, { reminderError: 'forbidden' as const, values });
			}
			throw caught;
		}
		throw redirect(303, '/account?reminder=1');
	},

	/**
	 * H-208 `?/push`: activa/desactiva el push del recordatorio. Al activar
	 * exige `endpoint`/`p256dh`/`auth` válidos y guarda la suscripción; al
	 * desactivar borra la suscripción de ese endpoint (o todas si no llega).
	 * Éxito → 303 `/account?push=on|off`; fallo 400
	 * `{ pushError: 'invalid_subscription'|'forbidden'|'unknown' }`.
	 */
	push: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const form = await event.request.formData();
		const field = (name: string): string => {
			const value = form.get(name);
			return typeof value === 'string' ? value : '';
		};
		const enabledRaw = field('enabled').trim();
		const enabled = enabledRaw === '1' || enabledRaw === 'true';
		const endpoint = field('endpoint').trim();
		const p256dh = field('p256dh').trim();
		const auth = field('auth').trim();
		if (actor.role !== 'learner' || !(await getLearner().getProfile(actor)).exists) {
			return fail(400, { pushError: 'forbidden' as const });
		}
		try {
			await getNotifications().updatePush(actor, {
				enabled,
				endpoint: endpoint.length > 0 ? endpoint : null,
				p256dh: p256dh.length > 0 ? p256dh : null,
				auth: auth.length > 0 ? auth : null
			});
		} catch (caught) {
			if (caught instanceof NotificationsRuleError) {
				return fail(400, {
					pushError: caught.code === 'invalid_subscription' ? 'invalid_subscription' : 'unknown'
				});
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.write', caught.decision);
				return fail(400, { pushError: 'forbidden' as const });
			}
			throw caught;
		}
		throw redirect(303, enabled ? '/account?push=on' : '/account?push=off');
	},

	/**
	 * H-306 · `?/revoke-llm`: el learner revoca `llm_transfer` (privacidad.md
	 * §3; RN-69). Solo pone `revoked_at` en la fila activa (la fila anterior
	 * queda intacta como historial) y audita sin PII; volver a darlo se hace
	 * desde `/consent/llm` y crea una fila nueva. La confirmación es de UI; el
	 * POST es la confirmación. Solo learner; sin `llm_transfer` activo es
	 * idempotente (`not_active`) y también redirige con el aviso.
	 */
	'revoke-llm': async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		if (actor.role !== 'learner') {
			return fail(403, { success: false as const, errorCode: 'forbidden' });
		}
		try {
			await getConsentFlows().revokeLlmTransfer(actor.userId);
		} catch {
			console.error('[account] no se pudo revocar llm_transfer');
			return fail(400, { success: false as const, errorCode: 'unknown' });
		}
		throw redirect(303, '/account?consents=llm_revoked');
	},

	/**
	 * `?/reset` (#190, Phase 2): reset de progreso del aprendiz de prueba.
	 * - Solo el propio learner (`authorize('learner.data.delete', owner)`); la
	 *   sesión y la cuenta siguen intactas.
	 * - Requiere `ALLOW_LEARNER_RESET=true`: con flag off → 403
	 *   `{ resetError: 'disabled' }` (se comprueba antes de autorizar).
	 * - Admin/tutor con flag on → 403 `{ resetError: 'forbidden' }` y auditoría
	 *   de la denegación. Error inesperado → 500 `{ resetError: 'unknown' }`.
	 * - Éxito → 303 `/account?reset=1` (PRG). Idempotente.
	 * - Sin confirmación en servidor: la UI hace la confirmación en dos pasos;
	 *   el POST es la confirmación. No se lee ningún campo del form.
	 */
	reset: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		try {
			await (await getLearnerReset()).resetForActor(actor);
		} catch (caught) {
			if (caught instanceof LearnerResetUnavailableError) {
				return fail(403, { resetError: 'disabled' });
			}
			if (caught instanceof AuthorizationError) {
				await auditDenial(actor, 'learner.data.delete', caught.decision);
				return fail(403, { resetError: 'forbidden' });
			}
			// Nunca se registran datos personales ni contenido; solo el fallo.
			console.error('[account] no se pudo resetear el progreso del aprendiz');
			return fail(500, { resetError: 'unknown' });
		}
		throw redirect(303, '/account?reset=1');
	}
};
