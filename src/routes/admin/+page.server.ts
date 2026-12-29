import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import type { Actions, PageServerLoad } from './$types';
import { getActor } from '$lib/server/auth/actor';
import { auditDenial } from '$lib/server/auth/guards';
import {
	AuthorizationError,
	IdentityRuleError,
	authorize,
	getIdentity,
	type Action,
	type Actor,
	type DenialDecision
} from '$lib/server/auth/identity';
import { performSignOut } from '$lib/server/auth/signout';
import { getContent } from '$lib/server/content';
import { listReportedSentenceFeedback } from '$lib/server/sentence-feedback';
import { CalibrationError, getCalibration } from '$lib/server/calibration';
import { getAiBudgetOverview } from '$lib/server/ai';
import {
	SPEECH_MAX_ASSESS_ATTEMPTS,
	SpeechApiError,
	getVoiceBudgetOverview,
	listPendingSpeechAssessments,
	retrySpeechAssessment
} from '$lib/server/speech';

const ROLE_VALUES = ['learner', 'tutor', 'admin'] as const;
const CAPABILITY_VALUES = ['platform', 'curator'] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const inviteSchema = z.object({
	email: z.string().trim().min(3).max(254),
	role: z.enum(ROLE_VALUES),
	capabilities: z.array(z.enum(CAPABILITY_VALUES)).max(2)
});

const disableSchema = z.object({ userId: z.string().regex(UUID_PATTERN) });

const setRoleSchema = z.object({
	userId: z.string().regex(UUID_PATTERN),
	role: z.enum(ROLE_VALUES),
	capabilities: z.array(z.enum(CAPABILITY_VALUES)).max(2)
});

function denyPage(decision: DenialDecision): never {
	throw error(
		decision.status === 404 ? 404 : decision.status === 401 ? 401 : 403,
		decision.status === 404 ? 'Not Found' : decision.status === 401 ? 'Unauthorized' : 'Forbidden'
	);
}

/** Guard de la consola: admin + capacidad `platform` (/admin; /admin/content usa curator en hooks). */
async function requireAdmin(event: RequestEvent, action: Action = 'admin.console.access'): Promise<Actor> {
	const actor = await getActor(event);
	if (!actor) throw redirect(303, '/sign-in');
	const decision = authorize(actor, action);
	if (!decision.allowed) {
		await auditDenial(actor, action, decision);
		denyPage(decision);
	}
	return actor;
}

/** Traduce errores de aplicación a respuestas de form action (400/403) sin filtrar datos. */
async function actionFailure(
	actor: Actor,
	action: Action,
	caught: unknown
): Promise<ReturnType<typeof fail>> {
	if (caught instanceof AuthorizationError) {
		await auditDenial(actor, action, caught.decision);
		return fail(caught.decision.status, { error: caught.decision.code });
	}
	if (caught instanceof IdentityRuleError) {
		return fail(400, { error: caught.code });
	}
	throw caught;
}

function iso(date: Date): string {
	return date.toISOString();
}

export const load: PageServerLoad = async (event) => {
	const actor = await requireAdmin(event, 'admin.console.access');
	const identity = getIdentity();
	const [
		invitations,
		accounts,
		reportedCards,
		reportedSentenceFeedback,
		calibration,
		aiUsage,
		voiceOverview,
		voicePending
	] = await Promise.all([
		identity.listInvitations(actor),
		identity.listAccounts(actor),
		// H-207 bis · solo resúmenes seguros (sin nowYou/acceptedLemmas/respuestas).
		getContent().encounters.listReportedSummaries(),
		// H-307 · correcciones de frase reportadas (sin frase/email/PII).
		listReportedSentenceFeedback().catch(() => []),
		// H-410 · métricas/estado de la puerta de calibración (sin textos ni claves).
		getCalibration()
			.getAdminCalibration()
			.catch(() => ({
				state: 'empty' as const,
				current: true,
				lowConfidence: true,
				run: null,
				decision: null,
				error: 'calibration_unavailable'
			})),
		// H-410 · aviso de presupuesto (solo conteos; sin email/id/nombre).
		getAiBudgetOverview().catch(() => null),
		// H-412 · gasto agregado de voz del mes (solo cifras; sin PII).
		getVoiceBudgetOverview().catch(() => null),
		// H-412 · assessments pendientes/unavailable (sin audio/texto/PII).
		listPendingSpeechAssessments().catch(() => [])
	]);
	return {
		user: {
			email: actor.email,
			role: actor.role,
			displayName: actor.displayName,
			// H-614: la sidebar muestra Content solo con capacidad curator.
			capabilities: [...actor.capabilities]
		},
		// H-410 · sección Calibration de /admin (task-96).
		calibration,
		// H-410 · aviso 80 %/100 % del presupuesto LLM por aprendiz (conteos).
		aiUsage,
		// H-412 · bloque Voice de /admin. `voiceUsage` = overview agregado de
		// auth (sin PII): incluye spentUsd/limitUsd/percent/state/byProvider/
		// byType; no hay byWeek (la UI lo muestra vacío).
		voiceUsage: voiceOverview
			? {
					...voiceOverview,
					limitUsd: voiceOverview.limitUsd ?? voiceOverview.budgetUsd
				}
			: null,
		voicePending: voicePending.map((item) => ({
			assessmentId: item.id,
			id: item.id,
			status: item.status,
			retryCount: item.retryCount,
			context: item.context,
			failureCode: item.failureCode,
			createdAt: item.createdAt,
			// DLQ lógica (sin columna): pending con 5+ fallos; unavailable no es DLQ.
			dlq: item.status === 'pending' && item.retryCount >= SPEECH_MAX_ASSESS_ATTEMPTS
		})),
		voiceSaved: event.url.searchParams.get('voice') === '1',
		// H-307 · lista de correcciones reportadas (admin; sin frase/PII).
		sentenceFeedbackReports: reportedSentenceFeedback.map((item) => ({
			attemptId: item.attemptId,
			senseId: item.senseId,
			verdict: item.verdict,
			explanation: item.explanation,
			example: item.example,
			reportedAt: item.reportedAt instanceof Date ? item.reportedAt.toISOString() : item.reportedAt
		})),
		// H-207 bis · lista de fichas reportadas para la consola admin.
		reportedCards: reportedCards.map((card) => ({
			cardId: card.cardId,
			senseId: card.senseId,
			form: card.form,
			band: card.band,
			definition: card.definition,
			status: card.status
		})),
		invitations: invitations.map((invitation) => ({
			id: invitation.id,
			email: invitation.email,
			role: invitation.role,
			capabilities: invitation.capabilities,
			status: invitation.status,
			expiresAt: iso(invitation.expiresAt),
			createdAt: iso(invitation.createdAt)
		})),
		accounts: accounts.map((account) => ({
			id: account.id,
			email: account.email,
			displayName: account.displayName,
			role: account.role,
			status: account.status,
			createdAt: iso(account.createdAt)
		}))
	};
};

/**
 * H-410 · aprobar/rechazar la puerta de calibración (Pablo/admin). Solo
 * admin+platform (mismo guard que la consola); el estado/la auditoría los
 * escribe la aplicación correspondiente (`assessment`/identidad, sin PII).
 * Rechazar exige motivo; si ya está decidida o la corrida no es la vigente →
 * 409. Un run nuevo vuelve a `pending` (el estado se recalcula en el load).
 */
async function decideCalibrationAction(
	event: RequestEvent,
	decision: 'approved' | 'rejected'
): Promise<ReturnType<typeof fail>> {
	const actor = await requireAdmin(event, 'admin.console.access');
	const form = await event.request.formData();
	const rawReason = form.get('reason');
	const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
	if (reason.length > 500) return fail(400, { calibrationError: 'invalid_input' });
	if (decision === 'rejected' && reason.length === 0) {
		return fail(400, { calibrationError: 'reason_required' });
	}
	try {
		const calibration = await getCalibration().decideCalibration({
			decision,
			reason,
			decidedBy: 'admin'
		});
		const run = calibration.run;
		if (run) {
			await getIdentity().recordCalibrationDecision({
				actorId: actor.userId,
				runId: run.id,
				decision,
				promptVersion: run.promptVersion,
				rubricVersion: run.rubricVersion,
				anchorSetVersion: run.anchorSetVersion,
				model: run.model,
				reasonPresent: reason.length > 0
			});
		}
		throw redirect(303, '/admin#admin-calibration');
	} catch (caught) {
		if (caught instanceof CalibrationError) {
			const status =
				caught.code === 'already_decided' || caught.code === 'stale' || caught.code === 'no_run'
					? 409
					: caught.code === 'content_unavailable'
						? 503
						: 400;
			return fail(status, { calibrationError: caught.code });
		}
		throw caught;
	}
}

export const actions: Actions = {
	/** `?/invite`: invitación (email, role, capabilities[] opcional). Admin `platform`. */
	invite: async (event) => {
		const actor = await requireAdmin(event, 'admin.invitation.create');
		const form = await event.request.formData();
		const rawEmail = form.get('email');
		const rawRole = form.get('role');
		const capabilities = form
			.getAll('capabilities')
			.filter((value): value is string => typeof value === 'string' && value.length > 0);
		const parsed = inviteSchema.safeParse({
			email: typeof rawEmail === 'string' ? rawEmail : '',
			role: typeof rawRole === 'string' ? rawRole : '',
			capabilities
		});
		if (!parsed.success) return fail(400, { error: 'invalid_input' });
		try {
			const { invitation } = await getIdentity().createInvitation(actor, parsed.data);
			return {
				invited: {
					id: invitation.id,
					email: invitation.email,
					role: invitation.role,
					capabilities: invitation.capabilities,
					status: invitation.status,
					expiresAt: iso(invitation.expiresAt)
				}
			};
		} catch (caught) {
			return await actionFailure(actor, 'admin.invitation.create', caught);
		}
	},

	/** `?/disable` (userId): desactiva la cuenta y revoca todas sus sesiones. */
	disable: async (event) => {
		const actor = await requireAdmin(event, 'admin.account.disable');
		const form = await event.request.formData();
		const rawUserId = form.get('userId');
		const parsed = disableSchema.safeParse({
			userId: typeof rawUserId === 'string' ? rawUserId : ''
		});
		if (!parsed.success) return fail(400, { error: 'invalid_input' });
		try {
			const result = await getIdentity().disableAccount(actor, parsed.data.userId);
			return { disabled: { userId: result.user.id, revokedSessions: result.revokedSessions } };
		} catch (caught) {
			return await actionFailure(actor, 'admin.account.disable', caught);
		}
	},

	/** `?/set-role` (userId, role, capabilities[] opcional): cambia el rol y revoca sesiones. */
	'set-role': async (event) => {
		const actor = await requireAdmin(event, 'admin.role.assign');
		const form = await event.request.formData();
		const rawUserId = form.get('userId');
		const rawRole = form.get('role');
		const hasCapabilitiesField = form.has('capabilities');
		const capabilities = form
			.getAll('capabilities')
			.filter((value): value is string => typeof value === 'string' && value.length > 0);
		const parsed = setRoleSchema.safeParse({
			userId: typeof rawUserId === 'string' ? rawUserId : '',
			role: typeof rawRole === 'string' ? rawRole : '',
			capabilities
		});
		if (!parsed.success) return fail(400, { error: 'invalid_input' });
		try {
			const result = await getIdentity().changeRole(
				actor,
				parsed.data.userId,
				parsed.data.role,
				hasCapabilitiesField ? parsed.data.capabilities : undefined
			);
			return {
				changed: {
					userId: result.user.id,
					role: result.user.role,
					revokedSessions: result.revokedSessions
				}
			};
		} catch (caught) {
			return await actionFailure(actor, 'admin.role.assign', caught);
		}
	},

	/** `?/approveCalibration`: aprueba la puerta del run vigente (admin+platform). */
	approveCalibration: async (event) => decideCalibrationAction(event, 'approved'),

	/** `?/rejectCalibration`: rechaza la puerta; exige motivo. */
	rejectCalibration: async (event) => decideCalibrationAction(event, 'rejected'),

	/**
	 * H-412 · `?/reprocess-speech`: reproceso admin de un assessment pendiente/
	 * DLQ con audio. Idempotente (auth lo reencola); solo admin+platform.
	 * El dueño tiene su propio retry en `/api/v1/voice/assessments/{id}/retry`.
	 * No se toca audio/texto/transcripción ni se audita aquí con PII (la
	 * auditoría `recordVoiceReprocess` queda pendiente de auth; ver task-112).
	 */
	'reprocess-speech': async (event) => {
		await requireAdmin(event, 'admin.console.access');
		const form = await event.request.formData();
		const raw = form.get('assessmentId');
		const assessmentId = typeof raw === 'string' ? raw.trim() : '';
		if (!UUID_PATTERN.test(assessmentId)) {
			return fail(400, { voiceError: 'invalid_assessment' as const });
		}
		try {
			await retrySpeechAssessment(assessmentId, null);
		} catch (caught) {
			if (caught instanceof SpeechApiError) {
				if (caught.status === 404) return fail(404, { voiceError: 'not_found' as const });
				if (caught.status === 409) return fail(409, { voiceError: 'not_retryable' as const });
				if (caught.status === 403) return fail(403, { voiceError: 'forbidden' as const });
				return fail(400, { voiceError: 'unknown' as const });
			}
			throw caught;
		}
		// Sin auditoría de éxito todavía (auth añadirá recordVoiceReprocess); sin
		// PII, audio, texto ni transcripción en la respuesta.
		throw redirect(303, '/admin?voice=1#admin-voice-usage');
	},

	/** `?/signout`: cierra la sesión del admin y vuelve a SignIn. */
	signout: async (event) => {
		const actor = await getActor(event);
		if (!actor) throw redirect(303, '/sign-in');
		const decision = authorize(actor, 'account.sign_out');
		if (!decision.allowed) {
			await auditDenial(actor, 'account.sign_out', decision);
			denyPage(decision);
		}
		await performSignOut(event);
	}
};
