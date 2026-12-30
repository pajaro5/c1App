import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  acquireTestLock,
  closeAll,
  identity,
  insertUser,
  pool,
  resetIdentityTables,
} from '../identity/helpers';
import {
  createConsentFlows,
  createLlmTransferGuard,
  isGatedConsentPath,
  isPrivacyNoticeCurrent,
  isSignOutAction,
  LlmTransferNotAuthorizedError,
  resetConsentFlows,
  resetLlmTransferGuard,
  sanitizeReturnTo,
  withLlmTransferConsent,
  LLM_TRANSFER_DOCUMENT_VERSION,
  PRIVACY_NOTICE_DOCUMENT_VERSION,
} from '../../../src/lib/server/consents';

/**
 * H-306 · QA de integración (R2 · aviso de privacidad y consentimientos;
 * `privacidad.md` §3, RN-69, CU-01/CU-24, `modelo-datos.md` §3.1; card #210).
 *
 * Complementa (sin duplicar) los tests de auth-dev:
 * - schema/BD de `identity.consents` (migración 0012): columnas, CHECKs, FK
 *   sin cascade, índice único parcial `consents_one_active` (incl.
 *   `coalesce(subject_id, …)`), trigger de inmutabilidad (solo se permite
 *   pasar `revoked_at` de NULL a una fecha), `revoked_at >= granted_at`;
 * - servicio `identity.consents` + flujos de consentimiento: grant idempotente,
 *   versión nueva (revoca la activa, fila antigua intacta, `replaces_version`),
 *   revoke/regrant (fila nueva), A/B, `voice_recording` (schema/servicio),
 *   errores de validación y **auditoría sin PII** (`identity.consent_granted` /
 *   `identity.consent_revoked`, solo kind/version);
 * - decisiones del gate (rutas, exenciones de sign out, versión vigente,
 *   `sanitizeReturnTo`) y **guard de LLM con espía**: sin `llm_transfer` no se
 *   llama a `invoke`; con consentimiento se llama una vez; revocado no;
 *   A/B; `assertAllowed` lanza `LlmTransferNotAuthorizedError` (`not_authorized`);
 * - el texto legal/versiones reales se cubren en `h306-legal.test.ts` (content)
 *   y el gate/acciones/UI en `tests/e2e/h306-consents.e2e.ts`.
 *
 * No se copian ítems/claves ni textos legales; la auditoría se comprueba por
 * forma (sin correo/nombre) y las filas se comparan por id/versión/fechas.
 */

const USER_A = { email: 'qa-h306-a@example.test', displayName: 'QA H306 Alpha' };
const USER_B = { email: 'qa-h306-b@example.test', displayName: 'QA H306 Beta' };

interface AuditRow {
  action: string;
  details: Record<string, unknown>;
  actor_id: string;
  subject_type: string;
  subject_id: string | null;
}

async function consentAudits(): Promise<AuditRow[]> {
  const { rows } = await pool.query<AuditRow>(
    `select action, details, actor_id, subject_type, subject_id
       from public.audit_log
      where action like 'identity.consent_%'
      order by at, id`,
  );
  return rows;
}

function expectNoPii(rows: AuditRow[]): void {
  for (const row of rows) {
    const details = JSON.stringify(row.details ?? {});
    expect(details, `auditoría ${row.action} sin correo`).not.toContain('@');
    expect(details, `auditoría ${row.action} sin nombre`).not.toMatch(
      /Alpha|Beta|display_name|"email"|"name"/,
    );
    for (const key of Object.keys(row.details ?? {})) {
      expect(
        ['kind', 'document_version', 'replaces_version'],
        `auditoría ${row.action}: clave ${key}`,
      ).toContain(key);
    }
    expect(row.actor_id, `auditoría ${row.action}: actor = sujeto`).toBe(row.subject_id);
    expect(row.subject_type, `auditoría ${row.action}: subject_type`).toBe('user');
  }
}

async function insertConsentDirect(input: {
  userId: string;
  kind: string;
  documentVersion: string;
  subjectId?: string | null;
  grantedAt?: Date;
  revokedAt?: Date | null;
  id?: string;
}): Promise<string> {
  const id = input.id ?? randomUUID();
  const grantedAt = input.grantedAt ?? new Date();
  await pool.query(
    `insert into identity.consents
       (id, user_id, kind, subject_id, document_version, granted_at, revoked_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      input.userId,
      input.kind,
      input.subjectId ?? null,
      input.documentVersion,
      grantedAt,
      input.revokedAt ?? null,
    ],
  );
  return id;
}

describe('H-306 · identity.consents (schema, servicio, auditoría) y guard de LLM', () => {
  beforeAll(async () => {
    await acquireTestLock();
  });

  beforeEach(async () => {
    await resetIdentityTables();
    // TRUNCATE users CASCADE ya arrastra consents por la FK; se explicita por si
    // la FK cambiara en el futuro (solo tests).
    await pool.query('truncate table identity.consents');
  });

  afterAll(async () => {
    resetConsentFlows();
    resetLlmTransferGuard();
    await closeAll();
  });

  describe('migración 0012 · schema, índice único parcial e inmutabilidad', () => {
    test('columnas, CHECKs, FK sin cascade, índice parcial y trigger', async () => {
      const columns = await pool.query<{
        column_name: string;
        data_type: string;
        is_nullable: string;
      }>(
        `select column_name, data_type, is_nullable
           from information_schema.columns
          where table_schema = 'identity' and table_name = 'consents'
          order by ordinal_position`,
      );
      expect(
        columns.rows.map((row) => [row.column_name, row.data_type, row.is_nullable]),
        'columnas de identity.consents',
      ).toEqual([
        ['id', 'uuid', 'NO'],
        ['user_id', 'uuid', 'NO'],
        ['kind', 'text', 'NO'],
        ['subject_id', 'uuid', 'YES'],
        ['document_version', 'text', 'NO'],
        ['granted_at', 'timestamp with time zone', 'NO'],
        ['revoked_at', 'timestamp with time zone', 'YES'],
      ]);

      const constraints = await pool.query<{ conname: string; def: string }>(
        `select conname, pg_get_constraintdef(oid) as def
           from pg_constraint
          where conrelid = 'identity.consents'::regclass
          order by conname`,
      );
      const byName = new Map(constraints.rows.map((row) => [row.conname, row.def]));
      expect(byName.get('consents_kind_check'), 'CHECK de kind').toMatch(
        /kind.*privacy_notice.*llm_transfer.*voice_recording/,
      );
      expect(byName.get('consents_revoked_check'), 'CHECK revoked_at >= granted_at').toMatch(
        /revoked_at IS NULL.*revoked_at >= granted_at/,
      );
      // H-608: la FK consents.user_id -> identity.users se elimina para poder
      // borrar la cuenta conservando los consentimientos pseudónimos.
      expect(
        byName.get('consents_user_id_users_id_fk'),
        'FK user_id → identity.users eliminada (H-608)',
      ).toBeUndefined();

      const indexes = await pool.query<{ indexname: string; indexdef: string }>(
        `select indexname, indexdef from pg_indexes
          where schemaname = 'identity' and tablename = 'consents'
          order by indexname`,
      );
      const unique = indexes.rows.find((row) => row.indexname === 'consents_one_active');
      expect(unique, 'índice consents_one_active').toBeTruthy();
      expect(unique?.indexdef).toMatch(/UNIQUE INDEX/i);
      expect(unique?.indexdef).toMatch(/user_id, kind/i);
      expect(unique?.indexdef).toMatch(/COALESCE\(subject_id/i);
      expect(unique?.indexdef).toMatch(/WHERE \(revoked_at IS NULL\)/i);

      const triggers = await pool.query<{ tgname: string }>(
        `select tgname from pg_trigger
          where tgrelid = 'identity.consents'::regclass and not tgisinternal`,
      );
      expect(triggers.rows.map((row) => row.tgname)).toContain('consents_immutable');
    });

    test('índice único parcial: una sola fila activa por (user, kind, subject); CHECKs de kind y fechas; FK NO ACTION', async () => {
      const a = await insertUser(USER_A);
      const active = await insertConsentDirect({
        userId: a.userId,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
      });
      await expect(
        insertConsentDirect({
          userId: a.userId,
          kind: 'privacy_notice',
          documentVersion: 'privacy-notice-v1',
        }),
        'dos activas del mismo kind/titular',
      ).rejects.toMatchObject({ code: '23505' });
      // Otro kind activo sí se permite.
      await insertConsentDirect({
        userId: a.userId,
        kind: 'llm_transfer',
        documentVersion: 'llm-transfer-v1',
      });
      // Revocada + nueva activa: permitido por el índice parcial.
      await pool.query(`update identity.consents set revoked_at = now() where id = $1`, [active]);
      await insertConsentDirect({
        userId: a.userId,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
      });
      // subject_id: el índice usa coalesce(subject_id, uuid 0). Para B: dos
      // activas con el MISMO subject → único; con subject distinto/null el
      // índice las considera claves distintas (subject reservado en el MVP).
      const b = await insertUser(USER_B);
      const subject = randomUUID();
      await insertConsentDirect({
        userId: b.userId,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
        subjectId: subject,
      });
      await expect(
        insertConsentDirect({
          userId: b.userId,
          kind: 'privacy_notice',
          documentVersion: 'privacy-notice-v1',
          subjectId: subject,
        }),
        'mismo (user, kind, subject) activo',
      ).rejects.toMatchObject({ code: '23505' });
      await insertConsentDirect({
        userId: b.userId,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
        subjectId: null,
      });

      // CHECK de kind (SQL directo) y de fechas.
      await expect(
        insertConsentDirect({
          userId: a.userId,
          kind: 'not_a_kind',
          documentVersion: 'v1',
        }),
        'kind inválido',
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        insertConsentDirect({
          userId: a.userId,
          kind: 'voice_recording',
          documentVersion: 'voice-recording-v1',
          grantedAt: new Date('2026-12-24T10:00:00Z'),
          revokedAt: new Date('2026-12-24T09:59:59Z'),
        }),
        'revoked_at < granted_at',
      ).rejects.toMatchObject({ code: '23514' });

      // H-608: sin FK, borrar la cuenta funciona y los consentimientos
      // pseudónimos se conservan (privacidad.md §5.3).
      await expect(
        pool.query('delete from identity.users where id = $1', [a.userId]),
        'H-608: borrar la cuenta conservando los consentimientos',
      ).resolves.toBeDefined();
      const kept = await pool.query<{ n: number }>(
        'select count(*)::int as n from identity.consents where user_id = $1',
        [a.userId],
      );
      expect(kept.rows[0]!.n).toBeGreaterThan(0);
    });

    test('inmutabilidad: solo se permite pasar revoked_at de NULL a una fecha; no se edita ni se re-revoca', async () => {
      const a = await insertUser(USER_A);
      const b = await insertUser(USER_B);
      const id = await insertConsentDirect({
        userId: a.userId,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
      });
      const before = await pool.query(
        `select document_version, granted_at, user_id, kind, subject_id
           from identity.consents where id = $1`,
        [id],
      );

      for (const [label, sqlText, params] of [
        [
          'cambiar document_version',
          `update identity.consents set document_version = 'privacy-notice-v9' where id = $1`,
          [id],
        ],
        [
          'cambiar granted_at',
          `update identity.consents set granted_at = granted_at - interval '1 day' where id = $1`,
          [id],
        ],
        [
          'cambiar user_id',
          `update identity.consents set user_id = $2 where id = $1`,
          [id, b.userId],
        ],
        [
          'cambiar kind',
          `update identity.consents set kind = 'llm_transfer' where id = $1`,
          [id],
        ],
        [
          'cambiar subject_id',
          `update identity.consents set subject_id = $2 where id = $1`,
          [id, randomUUID()],
        ],
      ] as Array<[string, string, unknown[]]>) {
        await expect(pool.query(sqlText, params), label).rejects.toMatchObject({ code: '23514' });
      }
      const unchanged = await pool.query(
        `select document_version, granted_at, user_id, kind, subject_id
           from identity.consents where id = $1`,
        [id],
      );
      expect(unchanged.rows[0], 'fila intacta tras updates rechazados').toEqual(before.rows[0]);

      // Revocar (null → fecha) es el único UPDATE permitido.
      await pool.query(`update identity.consents set revoked_at = now() where id = $1`, [id]);
      const revoked = await pool.query<{ revoked_at: Date }>(
        `select revoked_at from identity.consents where id = $1`,
        [id],
      );
      expect(revoked.rows[0]?.revoked_at, 'revoked_at fijado').toBeTruthy();
      await expect(
        pool.query(`update identity.consents set revoked_at = now() + interval '1 hour' where id = $1`, [
          id,
        ]),
        're-revocar / cambiar revoked_at',
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query(`update identity.consents set revoked_at = null where id = $1`, [id]),
        'volver revoked_at a null',
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        pool.query(`update identity.consents set document_version = 'privacy-notice-v9' where id = $1`, [
          id,
        ]),
        'editar una fila ya revocada',
      ).rejects.toMatchObject({ code: '23514' });
    });
  });

  describe('servicio identity.consents + flujos (versiones, revoke/regrant, A/B, auditoría)', () => {
    const versionsV1 = async () => ({
      privacyNotice: 'privacy-notice-v1',
      llmTransfer: LLM_TRANSFER_DOCUMENT_VERSION,
    });
    const versionsV2 = async () => ({
      privacyNotice: 'privacy-notice-v2',
      llmTransfer: LLM_TRANSFER_DOCUMENT_VERSION,
    });
    const flowsV1 = () =>
      createConsentFlows({ consents: identity.consents, versions: versionsV1, notice: async () => null });
    const flowsV2 = () =>
      createConsentFlows({ consents: identity.consents, versions: versionsV2, notice: async () => null });

    test('aviso: grant idempotente; versión nueva revoca la activa (fila intacta) y crea otra; necesidades por versión', async () => {
      const a = await insertUser(USER_A);
      expect(await flowsV1().needsPrivacyNotice(a.userId), 'sin fila → pide aviso').toBe(true);
      const first = await flowsV1().acceptPrivacyNotice(a.userId);
      expect(first).toEqual({ status: 'granted', documentVersion: 'privacy-notice-v1' });
      expect(await flowsV1().needsPrivacyNotice(a.userId), 'v1 vigente aceptada').toBe(false);

      const again = await flowsV1().acceptPrivacyNotice(a.userId);
      expect(again.status, 'misma versión activa → already_active').toBe('already_active');
      let rows = await identity.consents.list(a.userId);
      expect(rows, 'sin fila duplicada').toHaveLength(1);
      expect(rows[0]).toMatchObject({
        kind: 'privacy_notice',
        subjectId: null,
        documentVersion: 'privacy-notice-v1',
        revokedAt: null,
      });
      const oldRow = rows[0]!;

      // Nueva versión vigente (v2): se vuelve a pedir; aceptar revoca v1 y crea v2.
      expect(
        await flowsV1().needsPrivacyNotice(a.userId, { currentVersion: 'privacy-notice-v2' }),
        'activa v1 ≠ vigente v2 → pide de nuevo',
      ).toBe(true);
      expect(await flowsV2().needsPrivacyNotice(a.userId), 'flows v2 → pide de nuevo').toBe(true);
      const upgraded = await flowsV2().acceptPrivacyNotice(a.userId);
      expect(upgraded).toEqual({ status: 'granted', documentVersion: 'privacy-notice-v2' });
      expect(await flowsV2().needsPrivacyNotice(a.userId), 'v2 vigente aceptada').toBe(false);

      rows = await identity.consents.list(a.userId);
      expect(rows, 'fila vieja + nueva').toHaveLength(2);
      const oldAfter = rows.find((row) => row.id === oldRow.id)!;
      const newAfter = rows.find((row) => row.id !== oldRow.id)!;
      expect(oldAfter, 'fila v1 intacta salvo revoked_at').toMatchObject({
        id: oldRow.id,
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v1',
        grantedAt: oldRow.grantedAt,
      });
      expect(oldAfter.revokedAt, 'fila v1 revocada').toBeTruthy();
      expect(Date.parse(oldAfter.revokedAt!)).toBeGreaterThanOrEqual(Date.parse(oldRow.grantedAt));
      expect(newAfter, 'fila v2 activa').toMatchObject({
        kind: 'privacy_notice',
        documentVersion: 'privacy-notice-v2',
        revokedAt: null,
      });
      expect(newAfter.id, 'id nuevo').not.toBe(oldRow.id);
      expect(await identity.consents.hasActive(a.userId, 'privacy_notice'), 'hay una activa').toBe(
        true,
      );
      expect(
        await identity.consents.hasActive(a.userId, 'privacy_notice', {
          documentVersion: 'privacy-notice-v1',
        }),
        'hasActive con versión concreta',
      ).toBe(false);
      expect(
        await identity.consents.hasActive(a.userId, 'privacy_notice', {
          documentVersion: 'privacy-notice-v2',
        }),
      ).toBe(true);

      const audits = await consentAudits();
      expect(audits, 'sin auditoría del already_active').toHaveLength(2);
      expect(audits[0]?.action).toBe('identity.consent_granted');
      expect(audits[0]?.details).toEqual({
        kind: 'privacy_notice',
        document_version: 'privacy-notice-v1',
      });
      expect(audits[1]?.details).toEqual({
        kind: 'privacy_notice',
        document_version: 'privacy-notice-v2',
        replaces_version: 'privacy-notice-v1',
      });
      expectNoPii(audits);
    });

    test('llm_transfer: grant/revoke/regrant, fila anterior intacta, A/B, idempotencia y auditoría sin PII', async () => {
      const a = await insertUser(USER_A);
      const b = await insertUser(USER_B);
      expect(await flowsV1().hasActiveLlmTransfer(a.userId), 'sin llm_transfer').toBe(false);

      expect(await flowsV1().grantLlmTransfer(a.userId), 'primer grant').toEqual({
        status: 'granted',
      });
      expect(await flowsV1().hasActiveLlmTransfer(a.userId)).toBe(true);
      expect(await flowsV1().grantLlmTransfer(a.userId), 'grant idempotente').toEqual({
        status: 'already_active',
      });
      let rows = await identity.consents.list(a.userId);
      expect(rows, 'una sola fila activa').toHaveLength(1);
      const first = rows[0]!;
      expect(first).toMatchObject({
        kind: 'llm_transfer',
        subjectId: null,
        documentVersion: LLM_TRANSFER_DOCUMENT_VERSION,
        revokedAt: null,
      });

      // Revocar: solo revoked_at; la fila queda intacta; idempotente al repetir.
      expect(await flowsV1().revokeLlmTransfer(a.userId)).toEqual({ status: 'revoked' });
      expect(await flowsV1().hasActiveLlmTransfer(a.userId)).toBe(false);
      expect(await flowsV1().revokeLlmTransfer(a.userId), 'revocar sin activa').toEqual({
        status: 'not_active',
      });
      rows = await identity.consents.list(a.userId);
      const revoked = rows.find((row) => row.id === first.id)!;
      expect(revoked, 'fila revocada intacta').toMatchObject({
        id: first.id,
        kind: 'llm_transfer',
        documentVersion: first.documentVersion,
        grantedAt: first.grantedAt,
      });
      expect(revoked.revokedAt, 'revoked_at anotado').toBeTruthy();
      expect(Date.parse(revoked.revokedAt!)).toBeGreaterThanOrEqual(Date.parse(first.grantedAt));

      // Volver a dar: fila nueva; la anterior sigue revocada e intacta.
      expect(await flowsV1().grantLlmTransfer(a.userId)).toEqual({ status: 'granted' });
      rows = await identity.consents.list(a.userId);
      expect(rows, 'revocada + nueva').toHaveLength(2);
      const regranted = rows.find((row) => row.id !== first.id)!;
      expect(regranted).toMatchObject({
        kind: 'llm_transfer',
        documentVersion: LLM_TRANSFER_DOCUMENT_VERSION,
        revokedAt: null,
      });
      expect(regranted.id).not.toBe(first.id);
      expect(rows.find((row) => row.id === first.id)).toEqual(revoked);
      expect(
        rows.filter((row) => row.kind === 'llm_transfer' && row.revokedAt === null),
        'exactamente una activa',
      ).toHaveLength(1);

      // A/B: B no tiene filas ni consentimiento por lo de A; los suyos son propios.
      expect(await identity.consents.list(b.userId), 'B sin filas').toHaveLength(0);
      expect(await flowsV1().hasActiveLlmTransfer(b.userId), 'B sin llm_transfer').toBe(false);
      expect(await flowsV1().hasActiveLlmTransfer(a.userId), 'A activo').toBe(true);
      await flowsV1().grantLlmTransfer(b.userId);
      const rowsB = await identity.consents.list(b.userId);
      expect(rowsB).toHaveLength(1);
      expect(rowsB[0]!.kind).toBe('llm_transfer');
      const rowsA2 = await identity.consents.list(a.userId);
      expect(rowsA2).toHaveLength(2);
      expect(rowsA2.every((row) => row.id !== rowsB[0]!.id)).toBe(true);

      // Auditoría: 2 concesiones + 1 revocación por A; 1 concesión por B;
      // sin PII y con solo kind/versión.
      const audits = await consentAudits();
      const auditsA = audits.filter((row) => row.actor_id === a.userId);
      const auditsB = audits.filter((row) => row.actor_id === b.userId);
      expect(auditsA.map((row) => row.action)).toEqual([
        'identity.consent_granted',
        'identity.consent_revoked',
        'identity.consent_granted',
      ]);
      expect(auditsA[2]?.details).toEqual({
        kind: 'llm_transfer',
        document_version: LLM_TRANSFER_DOCUMENT_VERSION,
      });
      expect(auditsA[1]?.details).toEqual({
        kind: 'llm_transfer',
        document_version: LLM_TRANSFER_DOCUMENT_VERSION,
      });
      expect(auditsB).toHaveLength(1);
      expect(auditsB[0]?.details).toEqual({
        kind: 'llm_transfer',
        document_version: LLM_TRANSFER_DOCUMENT_VERSION,
      });
      expectNoPii(audits);
      // La auditoría no lleva el texto de ningún pasaje/aviso ni nombres.
      const allAudit = await pool.query<{ details: unknown }>(
        `select details from public.audit_log where action like 'identity.consent_%'`,
      );
      expect(JSON.stringify(allAudit.rows)).not.toMatch(/Alpha|Beta|@/);
    });

    test('voice_recording (solo schema/servicio): grant, active, revoke; list y validaciones', async () => {
      const a = await insertUser(USER_A);
      const granted = await identity.consents.grant(a.userId, 'voice_recording', 'voice-recording-v1');
      expect(granted.status).toBe('granted');
      expect(granted.consent).toMatchObject({
        kind: 'voice_recording',
        documentVersion: 'voice-recording-v1',
        revokedAt: null,
      });
      expect(await identity.consents.hasActive(a.userId, 'voice_recording')).toBe(true);
      const revoked = await identity.consents.revoke(a.userId, 'voice_recording');
      expect(revoked.status).toBe('revoked');
      expect(revoked.consent?.revokedAt).toBeTruthy();
      expect(await identity.consents.hasActive(a.userId, 'voice_recording')).toBe(false);

      // subject_id válido (reservado): se guarda y filtra.
      const subjectId = randomUUID();
      const withSubject = await identity.consents.grant(
        a.userId,
        'privacy_notice',
        'privacy-notice-v1',
        { subjectId },
      );
      expect(withSubject.status).toBe('granted');
      expect(withSubject.consent.subjectId).toBe(subjectId);
      expect(await identity.consents.hasActive(a.userId, 'privacy_notice', { subjectId })).toBe(true);
      expect(await identity.consents.hasActive(a.userId, 'privacy_notice')).toBe(false);

      // Errores de validación del servicio (no escriben filas ni auditoría).
      const auditBefore = (await consentAudits()).length;
      const rowsBefore = (await identity.consents.list(a.userId)).length;
      await expect(
        identity.consents.grant(a.userId, 'not_a_kind' as never, 'v1'),
        'kind inválido',
      ).rejects.toMatchObject({ code: 'invalid_consent_kind' });
      await expect(
        identity.consents.grant(a.userId, 'llm_transfer', '   '),
        'versión vacía',
      ).rejects.toMatchObject({ code: 'invalid_document_version' });
      await expect(
        identity.consents.grant(a.userId, 'llm_transfer', 'x'.repeat(121)),
        'versión > 120',
      ).rejects.toMatchObject({ code: 'invalid_document_version' });
      await expect(
        identity.consents.grant(a.userId, 'llm_transfer', 123 as never),
        'versión no string',
      ).rejects.toMatchObject({ code: 'invalid_document_version' });
      await expect(
        identity.consents.grant(randomUUID(), 'llm_transfer', 'llm-transfer-v1'),
        'usuario inexistente',
      ).rejects.toMatchObject({ code: 'user_not_found' });
      await expect(
        identity.consents.grant(a.userId, 'llm_transfer', 'llm-transfer-v1', {
          subjectId: 'no-es-uuid',
        }),
        'subject_id inválido',
      ).rejects.toMatchObject({ code: 'invalid_consent_subject' });
      await expect(
        identity.consents.hasActive(a.userId, 'bad' as never),
        'hasActive kind inválido',
      ).rejects.toMatchObject({ code: 'invalid_consent_kind' });
      await expect(
        identity.consents.revoke(a.userId, 'bad' as never),
        'revoke kind inválido',
      ).rejects.toMatchObject({ code: 'invalid_consent_kind' });
      expect((await consentAudits()).length, 'errores sin auditoría').toBe(auditBefore);
      expect((await identity.consents.list(a.userId)).length, 'errores sin filas').toBe(rowsBefore);
    });
  });

  describe('gate (decisiones) y guard de LLM con espía', () => {
    test('rutas gated/exentas, sign out, versión vigente y returnTo saneado', () => {
      for (const path of [
        '/app',
        '/app/today',
        '/app/placement/profile',
        '/account',
        '/account/security',
        '/admin',
        '/admin/content',
      ]) {
        expect(isGatedConsentPath(path), `${path} gated`).toBe(true);
      }
      for (const path of [
        '/',
        '/sign-in',
        '/sign-in/check-email',
        '/auth/callback',
        '/consent/privacy',
        '/consent/llm',
        '/legal/privacy-notice-v1.es',
        '/offline-shell',
        '/api/v1/me',
        '/api/v1/sync/pull',
      ]) {
        expect(isGatedConsentPath(path), `${path} exenta`).toBe(false);
      }
      expect(isSignOutAction(new URL('http://localhost:5173/account?/signout'))).toBe(true);
      expect(isSignOutAction(new URL('http://localhost:5173/account?/signout-all'))).toBe(true);
      expect(isSignOutAction(new URL('http://localhost:5173/consent/privacy?/signout'))).toBe(true);
      expect(isSignOutAction(new URL('http://localhost:5173/account'))).toBe(false);
      expect(isSignOutAction(new URL('http://localhost:5173/account?/reset'))).toBe(false);

      expect(isPrivacyNoticeCurrent(null, 'privacy-notice-v1')).toBe(false);
      expect(isPrivacyNoticeCurrent({ documentVersion: 'privacy-notice-v0' }, 'privacy-notice-v1')).toBe(
        false,
      );
      expect(isPrivacyNoticeCurrent({ documentVersion: 'privacy-notice-v1' }, 'privacy-notice-v1')).toBe(
        true,
      );

      expect(sanitizeReturnTo(null)).toBe('/account');
      expect(sanitizeReturnTo('')).toBe('/account');
      expect(sanitizeReturnTo('https://evil.test/x')).toBe('/account');
      expect(sanitizeReturnTo('//evil.test/x')).toBe('/account');
      expect(sanitizeReturnTo('/\\evil')).toBe('/account');
      expect(sanitizeReturnTo('/sign-in')).toBe('/account');
      expect(sanitizeReturnTo('/auth/callback')).toBe('/account');
      expect(sanitizeReturnTo('/api/v1/me')).toBe('/account');
      expect(sanitizeReturnTo('/consent/privacy')).toBe('/account');
      expect(sanitizeReturnTo('/consent/privacy?x=1')).toBe('/account');
      // Todo `/consent/*` se excluye del returnTo (evita bucles entre aviso y
      // prompt de LLM); H-410 enlazará rutas de la app (p. ej. `/app/essay`).
      expect(sanitizeReturnTo('/consent/llm')).toBe('/account');
      expect(sanitizeReturnTo('/consent/llm?returnTo=%2Faccount')).toBe('/account');
      expect(sanitizeReturnTo('/legal/privacy-notice-v1.es')).toBe('/account');
      expect(sanitizeReturnTo('/app/today')).toBe('/app/today');
      expect(sanitizeReturnTo('/app/essay?x=1')).toBe('/app/essay?x=1');
      expect(PRIVACY_NOTICE_DOCUMENT_VERSION).toBe('privacy-notice-v2');
      expect(LLM_TRANSFER_DOCUMENT_VERSION).toBe('llm-transfer-v1');
    });

    test('guard con espía: sin consentimiento NO se invoca el LLM; con consentimiento una vez; revocado no; A/B; assertAllowed', async () => {
      const calls: string[] = [];
      let invokeCalls = 0;
      const denied = createLlmTransferGuard({
        hasActive: async (userId, kind) => {
          calls.push(`${userId}:${kind}`);
          return false;
        },
      });
      expect(await denied.hasConsent('user-x')).toBe(false);
      await expect(denied.assertAllowed('user-x'), 'assertAllowed sin consentimiento').rejects.toBeInstanceOf(
        LlmTransferNotAuthorizedError,
      );
      await expect(
        denied.withConsent('user-x', () => {
          invokeCalls += 1;
          return 'llm-result';
        }),
        'withConsent sin consentimiento',
      ).rejects.toMatchObject({ code: 'not_authorized', kind: 'llm_transfer' });
      expect(invokeCalls, 'espía: el LLM no se invocó').toBe(0);
      expect(calls, 'hasActive consultado con llm_transfer').toEqual([
        'user-x:llm_transfer',
        'user-x:llm_transfer',
        'user-x:llm_transfer',
      ]);

      let allowedCalls = 0;
      let allowedInvokes = 0;
      const allowed = createLlmTransferGuard({
        hasActive: async () => {
          allowedCalls += 1;
          return true;
        },
      });
      expect(await allowed.hasConsent('user-y')).toBe(true);
      await allowed.assertAllowed('user-y');
      const value = await allowed.withConsent('user-y', () => {
        allowedInvokes += 1;
        return 'llm-ok';
      });
      expect(value, 'withConsent con consentimiento devuelve el resultado').toBe('llm-ok');
      expect(allowedInvokes, 'invoca una vez').toBe(1);
      expect(allowedCalls).toBe(3);

      // Guard real contra identity.consents (lo que usará H-410): A sin
      // consentimiento no llama; con consentimiento sí; revocado no; B aislado.
      const a = await insertUser(USER_A);
      const b = await insertUser(USER_B);
      let realCalls = 0;
      const invoke = (): string => {
        realCalls += 1;
        return 'deepseek-response';
      };
      await expect(
        withLlmTransferConsent(a.userId, invoke),
        'A sin llm_transfer no llama',
      ).rejects.toMatchObject({ code: 'not_authorized', kind: 'llm_transfer' });
      expect(realCalls, 'sin consentimiento: 0 llamadas').toBe(0);
      await expect(
        withLlmTransferConsent(b.userId, () => {
          realCalls += 1;
          return 'b';
        }),
        'B sin llm_transfer no llama',
      ).rejects.toMatchObject({ code: 'not_authorized' });
      expect(realCalls).toBe(0);

      await identity.consents.grant(a.userId, 'llm_transfer', 'llm-transfer-v1');
      expect(await withLlmTransferConsent(a.userId, invoke), 'con consentimiento llama').toBe(
        'deepseek-response',
      );
      expect(realCalls, 'con consentimiento: 1 llamada').toBe(1);
      await expect(
        withLlmTransferConsent(b.userId, invoke),
        'B sigue sin consentimiento',
      ).rejects.toMatchObject({ code: 'not_authorized' });
      expect(realCalls, 'B no llama').toBe(1);

      await identity.consents.revoke(a.userId, 'llm_transfer');
      await expect(
        withLlmTransferConsent(a.userId, invoke),
        'revocado: no llama',
      ).rejects.toMatchObject({ code: 'not_authorized', kind: 'llm_transfer' });
      expect(realCalls, 'revocado: no llama').toBe(1);

      await identity.consents.grant(a.userId, 'llm_transfer', 'llm-transfer-v1');
      expect(await withLlmTransferConsent(a.userId, invoke), 'regrant: vuelve a llamar').toBe(
        'deepseek-response',
      );
      expect(realCalls, 'regrant: 2 llamadas').toBe(2);
    });
  });
});
