/**
 * H-306 · Consentimientos (`identity.consents`, privacidad.md §3; RN-69;
 * CU-01/CU-24; ADR-041 — evaluación IA definitiva, sin tutor).
 *
 * Cubre (BD real `c1_test`):
 * - Migración 0012: índice único parcial `consents_one_active` (también con
 *   `subject_id` null), CHECK de kind/revoked, trigger de inmutabilidad (una
 *   fila nunca se edita; solo `revoked_at` null→fecha), FK sin cascade.
 * - Servicio `identity.consents`: grant idempotente, revoke, regrant, versión
 *   nueva (supersede: fila anterior revocada e intacta + fila nueva), list
 *   propio, A/B, errores, `voice_recording` solo schema/servicio, auditoría
 *   `identity.consent_granted`/`identity.consent_revoked` sin PII.
 * - Flujos (`createConsentFlows`): aviso vigente vs versión antigua, aceptar
 *   nueva versión, `llm_transfer` grant/revoke, versión vigente de content.
 * - Guard LLM: sin `llm_transfer` activo **no se invoca** al proveedor
 *   (`LlmTransferNotAuthorizedError`, `code:'not_authorized'`), con
 *   consentimiento sí, revocado no; A/B; wiring `getLlmTransferGuard()`.
 * - Gate de páginas: `/app*`, `/account`, `/admin*` para toda cuenta
 *   autenticada (learner/admin/tutor) sin aviso vigente → 303
 *   `/consent/privacy`; `/account?/signout` y `?/signout-all` exentos; APIs,
 *   `/consent/privacy` y `/legal/*` no gateados; versión antigua → vuelve a
 *   pedirse; aceptar la vigente desbloquea.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRedirect } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import {
	acquireTestLock,
	auditRows,
	auditText,
	closeAll,
	fakeEvent,
	identity,
	insertUser,
	pool,
	resetIdentityTables
} from './helpers';
import { authorizationHandle } from '../../../src/lib/server/auth/guards';
import { closeContent } from '../../../src/lib/server/content';
import {
	LLM_TRANSFER_DOCUMENT_VERSION,
	PRIVACY_NOTICE_DOCUMENT_VERSION,
	LlmTransferNotAuthorizedError,
	createConsentFlows,
	createLlmTransferGuard,
	getConsentFlows,
	getCurrentConsentVersions,
	getLlmTransferGuard,
	isGatedConsentPath,
	isPrivacyNoticeCurrent,
	isSignOutAction,
	resetConsentFlows,
	resetLlmTransferGuard,
	sanitizeReturnTo
} from '../../../src/lib/server/consents';
import type { IdentityRuleError } from '../../../src/lib/server/modules/identity/application/errors';
import type { Actor } from '../../../src/lib/server/modules/identity/application/authorization';

async function ruleCode(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		throw new Error('se esperaba un IdentityRuleError');
	} catch (caught) {
		const error = caught as Partial<IdentityRuleError>;
		if (error.name !== 'IdentityRuleError') throw caught;
		return error.code ?? '';
	}
}

async function sqlErrorCode(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		throw new Error('se esperaba un error SQL');
	} catch (caught) {
		const record = caught as { code?: string; cause?: { code?: string } };
		return record.code ?? record.cause?.code ?? '';
	}
}

async function consentRows(userId: string) {
	const { rows } = await pool.query<{
		id: string;
		kind: string;
		subject_id: string | null;
		document_version: string;
		granted_at: Date;
		revoked_at: Date | null;
	}>(
		`select id, kind, subject_id, document_version, granted_at, revoked_at
		   from identity.consents where user_id = $1 order by granted_at, id`,
		[userId]
	);
	return rows;
}

async function runGuard(input: Parameters<typeof fakeEvent>[0]): Promise<{
	resolved: boolean;
	thrown: unknown;
}> {
	let resolved = false;
	try {
		await authorizationHandle({
			event: fakeEvent(input),
			resolve: async () => {
				resolved = true;
				return new Response('ok', { status: 200 });
			}
		} as Parameters<typeof authorizationHandle>[0]);
		return { resolved, thrown: null };
	} catch (caught) {
		return { resolved, thrown: caught };
	}
}

function redirectLocation(thrown: unknown): { status: number; location: string } {
	if (!isRedirect(thrown)) throw new Error('se esperaba un redirect de SvelteKit');
	return { status: thrown.status, location: thrown.location };
}

describe('H-306 · consentimientos', () => {
	beforeAll(async () => {
		await acquireTestLock();
	});
	beforeEach(async () => {
		await resetIdentityTables();
		resetConsentFlows();
		resetLlmTransferGuard();
	});
	afterAll(async () => {
		try {
			await closeContent();
		} catch {
			// content no se inicializó en este archivo.
		}
		await closeAll();
	});

	it('migración 0012: índice único parcial (null coalesce), CHECK y trigger de inmutabilidad; FK sin cascade', async () => {
		const actor = await insertUser({ email: 'h306-db@example.test', displayName: 'Consent DB' });
		const granted = await identity.consents.grant(
			actor.userId,
			'privacy_notice',
			PRIVACY_NOTICE_DOCUMENT_VERSION
		);
		expect(granted.status).toBe('granted');
		expect(granted.consent.subjectId).toBeNull();

		// Segunda fila activa con el mismo (user, kind, subject null): el índice
		// parcial la rechaza (23505).
		expect(
			await sqlErrorCode(
				pool.query(
					`insert into identity.consents (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
					 values ($1, $2, 'privacy_notice', null, 'privacy-notice-v1', now(), null)`,
					[randomUUID(), actor.userId]
				)
			)
		).toBe('23505');
		// Con otro subject_id la fila activa sí es posible (coalesce distinto).
		await pool.query(
			`insert into identity.consents (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
			 values ($1, $2, 'privacy_notice', $3, 'privacy-notice-v1', now(), null)`,
			[randomUUID(), actor.userId, randomUUID()]
		);

		// CHECK de kind y de revoked >= granted.
		expect(
			await sqlErrorCode(
				pool.query(
					`insert into identity.consents (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
					 values ($1, $2, 'anchor_contribution', null, 'v1', now(), null)`,
					[randomUUID(), actor.userId]
				)
			)
		).toBe('23514');
		expect(
			await sqlErrorCode(
				pool.query(
					`insert into identity.consents (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
					 values ($1, $2, 'voice_recording', null, 'v1', now(), now() - interval '1 hour')`,
					[randomUUID(), actor.userId]
				)
			)
		).toBe('23514');

		// Trigger: no se editan user/kind/subject/document_version/granted_at.
		const row = granted.consent;
		expect(
			await sqlErrorCode(
				pool.query(`update identity.consents set document_version = 'privacy-notice-v9' where id = $1`, [
					row.id
				])
			)
		).toBe('23514');
		expect(
			await sqlErrorCode(
				pool.query(`update identity.consents set kind = 'llm_transfer' where id = $1`, [row.id])
			)
		).toBe('23514');
		expect(
			await sqlErrorCode(
				pool.query(`update identity.consents set granted_at = granted_at - interval '1 minute' where id = $1`, [
					row.id
				])
			)
		).toBe('23514');
		// El único UPDATE permitido: revoked_at null → fecha.
		await pool.query(`update identity.consents set revoked_at = now() where id = $1`, [row.id]);
		const revoked = (await consentRows(actor.userId)).find((item) => item.id === row.id)!;
		expect(revoked.revoked_at).not.toBeNull();
		expect(revoked.document_version).toBe(PRIVACY_NOTICE_DOCUMENT_VERSION);
		expect(
			await sqlErrorCode(
				pool.query(`update identity.consents set revoked_at = revoked_at + interval '1 minute' where id = $1`, [
					row.id
				])
			)
		).toBe('23514');

		// H-608: la FK consents.user_id -> users se elimina para conservar los
		// consentimientos pseudónimos; borrar la cuenta ya no falla por consents y
		// la fila de consentimiento se conserva.
		const fk = await pool.query(
			`select 1 from pg_constraint where conname = 'consents_user_id_users_id_fk'`
		);
		expect(fk.rowCount, 'FK user_id → users eliminada (H-608)').toBe(0);
		await expect(
			pool.query('delete from identity.users where id = $1', [actor.userId])
		).resolves.toBeDefined();
		expect((await consentRows(actor.userId)).map((item) => item.id)).toContain(row.id);
	});

	it('servicio: grant idempotente, versión nueva (supersede), revoke, regrant, list propio, A/B y errores', async () => {
		const a = await insertUser({
			email: 'h306-a@example.test',
			displayName: 'Consent A',
			role: 'learner'
		});
		const b = await insertUser({
			email: 'h306-b@example.test',
			displayName: 'Consent B',
			role: 'learner'
		});

		// A: privacy v1.
		const first = await identity.consents.grant(
			a.userId,
			'privacy_notice',
			'privacy-notice-v1'
		);
		expect(first).toMatchObject({
			status: 'granted',
			supersededVersion: null,
			consent: { kind: 'privacy_notice', documentVersion: 'privacy-notice-v1', revokedAt: null }
		});
		expect(
			(await auditRows('identity.consent_granted')).map((row) => row.details)
		).toEqual([{ kind: 'privacy_notice', document_version: 'privacy-notice-v1' }]);

		// Misma versión activa: idempotente, no inserta ni audita.
		const again = await identity.consents.grant(
			a.userId,
			'privacy_notice',
			'privacy-notice-v1'
		);
		expect(again).toMatchObject({ status: 'already_active', supersededVersion: null });
		expect(await consentRows(a.userId)).toHaveLength(1);
		expect(await auditRows('identity.consent_granted')).toHaveLength(1);

		// Versión nueva: revoca la activa (solo revoked_at) e inserta fila nueva.
		const v2 = await identity.consents.grant(a.userId, 'privacy_notice', 'privacy-notice-v2');
		expect(v2).toMatchObject({
			status: 'granted',
			supersededVersion: 'privacy-notice-v1',
			consent: { documentVersion: 'privacy-notice-v2', revokedAt: null }
		});
		const rowsAfterV2 = await consentRows(a.userId);
		expect(rowsAfterV2).toHaveLength(2);
		expect(rowsAfterV2[0]).toMatchObject({ document_version: 'privacy-notice-v1' });
		expect(rowsAfterV2[0]!.revoked_at).not.toBeNull();
		expect(rowsAfterV2[1]).toMatchObject({ document_version: 'privacy-notice-v2' });
		expect(rowsAfterV2[1]!.revoked_at).toBeNull();
		expect(rowsAfterV2[0]!.granted_at).not.toEqual(rowsAfterV2[1]!.granted_at);
		expect((await auditRows('identity.consent_granted')).at(-1)?.details).toEqual({
			kind: 'privacy_notice',
			document_version: 'privacy-notice-v2',
			replaces_version: 'privacy-notice-v1'
		});
		expect(await identity.consents.hasActive(a.userId, 'privacy_notice')).toBe(true);
		expect(
			await identity.consents.hasActive(a.userId, 'privacy_notice', {
				documentVersion: 'privacy-notice-v1'
			})
		).toBe(false);
		expect(await identity.consents.getActive(a.userId, 'privacy_notice')).toMatchObject({
			documentVersion: 'privacy-notice-v2'
		});

		// Revocar: solo revoked_at; la fila queda intacta; repetir es not_active.
		const revoked = await identity.consents.revoke(a.userId, 'privacy_notice');
		expect(revoked).toMatchObject({
			status: 'revoked',
			consent: { documentVersion: 'privacy-notice-v2', kind: 'privacy_notice' }
		});
		expect((await auditRows('identity.consent_revoked')).at(-1)?.details).toEqual({
			kind: 'privacy_notice',
			document_version: 'privacy-notice-v2'
		});
		const afterRevoke = await consentRows(a.userId);
		expect(afterRevoke).toHaveLength(2);
		expect(afterRevoke[0]).toMatchObject({ document_version: 'privacy-notice-v1' });
		expect(afterRevoke[1]).toMatchObject({ document_version: 'privacy-notice-v2' });
		expect(afterRevoke[1]!.revoked_at).not.toBeNull();
		expect(await identity.consents.hasActive(a.userId, 'privacy_notice')).toBe(false);
		expect(await identity.consents.getActive(a.userId, 'privacy_notice')).toBeNull();
		expect(await identity.consents.revoke(a.userId, 'privacy_notice')).toEqual({
			status: 'not_active',
			consent: null
		});
		expect(await auditRows('identity.consent_revoked')).toHaveLength(1);

		// Volver a dar: fila nueva (historial de 3), sin supersede.
		const regrant = await identity.consents.grant(a.userId, 'privacy_notice', 'privacy-notice-v1');
		expect(regrant).toMatchObject({ status: 'granted', supersededVersion: null });
		const rowsAfterRegrant = await consentRows(a.userId);
		expect(rowsAfterRegrant).toHaveLength(3);
		expect(rowsAfterRegrant[2]).toMatchObject({ document_version: 'privacy-notice-v1' });
		expect(rowsAfterRegrant[2]!.revoked_at).toBeNull();
		expect(rowsAfterRegrant[1]!.revoked_at).not.toBeNull();
		expect(rowsAfterRegrant[0]!.revoked_at).not.toBeNull();

		// List propio (orden granted_at desc): A ve 3; B no ve nada de A.
		const listA = await identity.consents.list(a.userId);
		expect(listA).toHaveLength(3);
		expect(listA.map((item) => item.documentVersion)).toEqual([
			'privacy-notice-v1',
			'privacy-notice-v2',
			'privacy-notice-v1'
		]);
		expect(await identity.consents.list(b.userId)).toEqual([]);
		expect(await identity.consents.hasActive(b.userId, 'privacy_notice')).toBe(false);

		// B concede llm_transfer: A sigue sin él (A/B aislados).
		await identity.consents.grant(b.userId, 'llm_transfer', LLM_TRANSFER_DOCUMENT_VERSION);
		expect(await identity.consents.hasActive(b.userId, 'llm_transfer')).toBe(true);
		expect(await identity.consents.hasActive(a.userId, 'llm_transfer')).toBe(false);
		expect(await identity.consents.getActive(a.userId, 'llm_transfer')).toBeNull();

		// voice_recording: solo schema/servicio (H-403 lo cablea).
		expect(
			(await identity.consents.grant(a.userId, 'voice_recording', 'voice-v1')).status
		).toBe('granted');
		expect((await identity.consents.revoke(a.userId, 'voice_recording')).status).toBe('revoked');

		// Errores de validación.
		expect(await ruleCode(identity.consents.grant(a.userId, 'privacy_notice', ''))).toBe(
			'invalid_document_version'
		);
		expect(await ruleCode(identity.consents.grant(a.userId, 'privacy_notice', 'con espacio'))).toBe(
			'invalid_document_version'
		);
		expect(
			await ruleCode(
				identity.consents.grant(
					a.userId,
					'anchor_contribution' as unknown as 'privacy_notice',
					'v1'
				)
			)
		).toBe('invalid_consent_kind');
		expect(await ruleCode(identity.consents.grant(randomUUID(), 'llm_transfer', 'llm-transfer-v1'))).toBe(
			'user_not_found'
		);
		expect(
			await ruleCode(
				identity.consents.grant(a.userId, 'llm_transfer', 'llm-transfer-v1', {
					subjectId: 'no-es-uuid'
				})
			)
		).toBe('invalid_consent_subject');

		// Auditoría sin PII: ni correos ni nombres en ninguna fila.
		const text = await auditText();
		expect(text).not.toContain('h306-a@example.test');
		expect(text).not.toContain('h306-b@example.test');
		expect(text).not.toContain('Consent A');
		expect(text).not.toContain('Consent B');
		for (const row of await auditRows()) {
			expect(row.actorId).toBeTruthy();
			expect(row.subjectType).toBe('user');
			expect(row.subjectId).toBe(row.actorId);
		}
	});

	it('createConsentFlows: versión vigente, aceptar aviso, nueva versión → vuelve a pedirse y supersede; llm grant/revoke', async () => {
		const actor = await insertUser({ email: 'h306-flows@example.test', role: 'learner' });
		let currentPrivacy = 'privacy-notice-v1';
		const currentLlm = 'llm-transfer-v1';
		const flows = createConsentFlows({
			consents: identity.consents,
			versions: async () => ({ privacyNotice: currentPrivacy, llmTransfer: currentLlm })
		});
		expect(await flows.needsPrivacyNotice(actor.userId)).toBe(true);
		expect((await flows.acceptPrivacyNotice(actor.userId)).status).toBe('granted');
		expect(await flows.needsPrivacyNotice(actor.userId)).toBe(false);
		expect((await flows.acceptPrivacyNotice(actor.userId)).status).toBe('already_active');
		expect((await identity.consents.getActive(actor.userId, 'privacy_notice'))?.documentVersion).toBe(
			'privacy-notice-v1'
		);

		// Nueva versión con cambios de fondo: vuelve a pedirse; aceptar revoca la
		// fila v1 y crea v2 (la v1 queda intacta salvo revoked_at).
		currentPrivacy = 'privacy-notice-v2';
		expect(await flows.needsPrivacyNotice(actor.userId)).toBe(true);
		expect((await flows.acceptPrivacyNotice(actor.userId)).status).toBe('granted');
		expect(await flows.needsPrivacyNotice(actor.userId)).toBe(false);
		const rows = await consentRows(actor.userId);
		expect(rows.filter((row) => row.kind === 'privacy_notice')).toHaveLength(2);
		expect(rows.find((row) => row.document_version === 'privacy-notice-v1')?.revoked_at).not.toBeNull();
		expect(rows.find((row) => row.document_version === 'privacy-notice-v2')?.revoked_at).toBeNull();

		// `needsPrivacyNotice` con override de versión (para tests de gate).
		currentPrivacy = 'privacy-notice-v1';
		expect(await flows.needsPrivacyNotice(actor.userId, { currentVersion: 'privacy-notice-v3' })).toBe(
			true
		);
		expect(await flows.needsPrivacyNotice(actor.userId, { currentVersion: 'privacy-notice-v2' })).toBe(
			false
		);

		// llm_transfer: grant con versión vigente, idempotente, revoke y regrant.
		expect(await flows.hasActiveLlmTransfer(actor.userId)).toBe(false);
		expect((await flows.grantLlmTransfer(actor.userId)).status).toBe('granted');
		expect(await flows.hasActiveLlmTransfer(actor.userId)).toBe(true);
		expect((await flows.grantLlmTransfer(actor.userId)).status).toBe('already_active');
		expect((await flows.revokeLlmTransfer(actor.userId)).status).toBe('revoked');
		expect(await flows.hasActiveLlmTransfer(actor.userId)).toBe(false);
		expect((await flows.revokeLlmTransfer(actor.userId)).status).toBe('not_active');
		expect((await flows.grantLlmTransfer(actor.userId)).status).toBe('granted');
		const llmRows = (await consentRows(actor.userId)).filter((row) => row.kind === 'llm_transfer');
		expect(llmRows).toHaveLength(2);
		expect(llmRows[0]!.revoked_at).not.toBeNull();
		expect(llmRows[0]!.document_version).toBe('llm-transfer-v1');
		expect(llmRows[1]!.revoked_at).toBeNull();
	});

	it('versiones reales: content legal (privacy-notice-v2 vigente) y shared legal (llm-transfer-v1); aviso con URL legal ES', async () => {
		expect(await getCurrentConsentVersions()).toEqual({
			privacyNotice: 'privacy-notice-v2',
			llmTransfer: 'llm-transfer-v1'
		});
		const flows = getConsentFlows();
		const notice = await flows.getPrivacyNotice();
		expect(notice).not.toBeNull();
		expect(notice).toMatchObject({
			documentVersion: 'privacy-notice-v2',
			status: 'draft',
			language: 'en',
			legalVersion: {
				language: 'es',
				url: '/legal/privacy-notice-v2.es',
				format: 'html',
				status: 'draft'
			},
			pdfUrl: null
		});
		expect(flows.getLegalEsUrl(notice)).toBe('/legal/privacy-notice-v2.es');
		expect(flows.getLegalEsUrl(null)).toBe('/legal/privacy-notice-v2.es');
		expect(notice?.draftNotice).toMatch(/draft/i);
	});

	it('guard LLM: sin consentimiento NO se llama al proveedor; con consentimiento sí; revocado no; A/B; wiring getLlmTransferGuard', async () => {
		const a = await insertUser({ email: 'h306-llm-a@example.test', role: 'learner' });
		const b = await insertUser({ email: 'h306-llm-b@example.test', role: 'learner' });
		const flows = createConsentFlows({
			consents: identity.consents,
			versions: async () => ({
				privacyNotice: 'privacy-notice-v1',
				llmTransfer: 'llm-transfer-v1'
			})
		});
		const guard = createLlmTransferGuard({
			hasActive: (userId, kind) => identity.consents.hasActive(userId, kind)
		});
		const provider = vi.fn(async () => 'evaluación');
		await expect(guard.withConsent(a.userId, provider)).rejects.toBeInstanceOf(
			LlmTransferNotAuthorizedError
		);
		expect(provider).not.toHaveBeenCalled();
		expect(await guard.hasConsent(a.userId)).toBe(false);
		const error = await guard.assertAllowed(a.userId).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(LlmTransferNotAuthorizedError);
		expect(error).toMatchObject({ code: 'not_authorized', kind: 'llm_transfer' });

		// A concede llm_transfer; B no: A llama una vez; B no llama.
		await flows.grantLlmTransfer(a.userId);
		expect(await guard.withConsent(a.userId, provider)).toBe('evaluación');
		expect(provider).toHaveBeenCalledTimes(1);
		await expect(guard.withConsent(b.userId, provider)).rejects.toBeInstanceOf(
			LlmTransferNotAuthorizedError
		);
		expect(provider).toHaveBeenCalledTimes(1);

		// Revocar A: vuelve a no llamar.
		await flows.revokeLlmTransfer(a.userId);
		await expect(guard.withConsent(a.userId, provider)).rejects.toBeInstanceOf(
			LlmTransferNotAuthorizedError
		);
		expect(provider).toHaveBeenCalledTimes(1);

		// Wiring de la app (`getLlmTransferGuard` sobre getIdentity()).
		const c = await insertUser({ email: 'h306-llm-c@example.test', role: 'learner' });
		const appProvider = vi.fn(async () => 'ok');
		await expect(getLlmTransferGuard().withConsent(c.userId, appProvider)).rejects.toBeInstanceOf(
			LlmTransferNotAuthorizedError
		);
		expect(appProvider).not.toHaveBeenCalled();
		await identity.consents.grant(c.userId, 'llm_transfer', LLM_TRANSFER_DOCUMENT_VERSION);
		expect(await getLlmTransferGuard().withConsent(c.userId, appProvider)).toBe('ok');
		expect(appProvider).toHaveBeenCalledTimes(1);
	});

	it('gate de páginas: learner/admin/tutor sin aviso → 303 /consent/privacy; APIs, /consent/privacy, /legal y signout exentos; versión antigua vuelve a pedir; aceptar desbloquea', async () => {
		const learner = await insertUser({ email: 'h306-gate-l@example.test', role: 'learner' });
		const admin = await insertUser({
			email: 'h306-gate-a@example.test',
			role: 'admin',
			capabilities: ['platform', 'curator']
		});
		const tutor = await insertUser({ email: 'h306-gate-t@example.test', role: 'tutor' });

		// Gate de páginas: /app*, /account, /admin* para toda cuenta autenticada.
		for (const [actor, path] of [
			[learner, '/app'],
			[learner, '/app/today'],
			[learner, '/account'],
			[admin, '/admin'],
			[admin, '/admin/content'],
			[admin, '/account'],
			[tutor, '/account']
		] as Array<[Actor, string]>) {
			const result = await runGuard({ path, actor });
			expect(result.resolved, `${actor.role} ${path}`).toBe(false);
			expect(redirectLocation(result.thrown), `${actor.role} ${path}`).toEqual({
				status: 303,
				location: '/consent/privacy'
			});
		}

		// Exentos: signout/signout-all (para no atrapar), APIs, /consent/privacy y /legal.
		expect((await runGuard({ path: '/account?/signout', method: 'POST', actor: learner })).resolved).toBe(
			true
		);
		expect(
			(await runGuard({ path: '/account?/signout-all', method: 'POST', actor: admin })).resolved
		).toBe(true);
		expect((await runGuard({ path: '/api/v1/me', actor: learner })).resolved).toBe(true);
		expect((await runGuard({ path: '/api/v1/sync/pull?cursor=0', actor: learner })).resolved).toBe(
			true
		);
		expect((await runGuard({ path: '/api/v1/admin/content', actor: admin })).resolved).toBe(true);
		expect((await runGuard({ path: '/consent/privacy', actor: learner })).resolved).toBe(true);
		expect((await runGuard({ path: '/legal/privacy-notice-v1.es', actor: learner })).resolved).toBe(
			true
		);
		expect((await runGuard({ path: '/offline-shell', actor: learner })).resolved).toBe(true);

		// Versión antigua aceptada: vuelve a pedirse; aceptar la vigente desbloquea
		// y revoca la fila antigua (sin editarla).
		await identity.consents.grant(learner.userId, 'privacy_notice', 'privacy-notice-v1');
		expect(redirectLocation((await runGuard({ path: '/app', actor: learner })).thrown)).toEqual({
			status: 303,
			location: '/consent/privacy'
		});
		const flows = getConsentFlows();
		expect(await flows.needsPrivacyNotice(learner.userId)).toBe(true);
		expect((await flows.acceptPrivacyNotice(learner.userId)).status).toBe('granted');
		expect(await flows.needsPrivacyNotice(learner.userId)).toBe(false);
		expect((await runGuard({ path: '/app', actor: learner })).resolved).toBe(true);
		const rows = await consentRows(learner.userId);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ document_version: 'privacy-notice-v1' });
		expect(rows[0]!.revoked_at).not.toBeNull();
		expect(rows[1]).toMatchObject({ document_version: 'privacy-notice-v2' });
		expect(rows[1]!.revoked_at).toBeNull();

		// Admin y tutor: aceptar el aviso vigente desbloquea /admin y /account.
		await flows.acceptPrivacyNotice(admin.userId);
		expect((await runGuard({ path: '/admin', actor: admin })).resolved).toBe(true);
		expect((await runGuard({ path: '/account', actor: admin })).resolved).toBe(true);
		await flows.acceptPrivacyNotice(tutor.userId);
		expect((await runGuard({ path: '/account', actor: tutor })).resolved).toBe(true);
	});

	it('utilidades puras: paths gateados, signout, versión vigente y sanitización de returnTo', () => {
		for (const path of ['/app', '/app/today', '/account', '/account/', '/admin', '/admin/content']) {
			expect(isGatedConsentPath(path), path).toBe(true);
		}
		for (const path of [
			'/',
			'/consent/privacy',
			'/consent/llm',
			'/sign-in',
			'/auth/callback',
			'/legal/privacy-notice-v1.es',
			'/api/v1/me',
			'/offline-shell',
			'/appx',
			'/administrator'
		]) {
			expect(isGatedConsentPath(path), path).toBe(false);
		}
		expect(isSignOutAction(new URL('http://x/account?/signout'))).toBe(true);
		expect(isSignOutAction(new URL('http://x/account?/signout-all'))).toBe(true);
		expect(isSignOutAction(new URL('http://x/account?/revoke-llm'))).toBe(false);
		expect(isSignOutAction(new URL('http://x/account'))).toBe(false);

		expect(isPrivacyNoticeCurrent(null, 'privacy-notice-v1')).toBe(false);
		expect(isPrivacyNoticeCurrent({ documentVersion: 'privacy-notice-v1' }, 'privacy-notice-v1')).toBe(
			true
		);
		expect(isPrivacyNoticeCurrent({ documentVersion: 'privacy-notice-v0' }, 'privacy-notice-v1')).toBe(
			false
		);

		expect(sanitizeReturnTo('/app/practice', '/account')).toBe('/app/practice');
		expect(sanitizeReturnTo('/account?x=1', '/account')).toBe('/account?x=1');
		expect(sanitizeReturnTo('/consent/llm?x=1', '/account')).toBe('/account');
		expect(sanitizeReturnTo('https://evil.example/app', '/account')).toBe('/account');
		expect(sanitizeReturnTo('//evil.example/app', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/sign-in', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/auth/signin', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/api/v1/me', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/consent/privacy', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/legal/privacy-notice-v1.es', '/account')).toBe('/account');
		expect(sanitizeReturnTo(null, '/account')).toBe('/account');
		expect(sanitizeReturnTo('', '/account')).toBe('/account');
		expect(sanitizeReturnTo('/app\\evil', '/account')).toBe('/account');
	});
});
