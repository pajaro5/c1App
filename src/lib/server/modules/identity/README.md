# identity · H-306 · consentimientos (aviso de privacidad y `llm_transfer`)

Referencias: `privacidad.md` §3; `modelo-datos.md` §3.1; RN-69; CU-01/CU-24;
ADR-041 (evaluación IA definitiva, sin tutor humano); H-306; card #210;
auditoría R-01/R-02 (#224). Textos: `content/legal/privacy-notice-v1{,.es}.md` (registro histórico) y `privacy-notice-v2{,.es}.md` (vigente, #231);
constantes compartidas en `src/lib/shared/legal.ts`.

## 1. Migración `0012_consents` (aplicada en `c1` y `c1_test`)

`identity.consents` (una fila = una concesión):

| columna | tipo | notas |
|---|---|---|
| `id` | uuid PK | uuid v7 (generado en el repositorio) |
| `user_id` | uuid not null → `identity.users(id)` | **sin cascade** (RESTRICT): los consentimientos son prueba y se conservan; el borrado de cuenta (R3) decidirá su retención y, si aplica, deberá borrarlos antes que el usuario |
| `kind` | text not null | check `privacy_notice`, `llm_transfer`, `voice_recording` (solo R1/R2; `tutor_link_scope`/`anchor_contribution` son R3, privacidad §10) |
| `subject_id` | uuid | reservado (MVP: null). El índice trata null como un sujeto más |
| `document_version` | text not null | versión exacta del texto aceptado (`privacy-notice-v2`, `llm-transfer-v1`, …; `privacy-notice-v1` queda como registro histórico) |
| `granted_at` | timestamptz not null | fecha de la concesión |
| `revoked_at` | timestamptz | null = activa; check `revoked_at is null or revoked_at >= granted_at` |

- **Índice único parcial `consents_one_active`**:
  `(user_id, kind, coalesce(subject_id, '00000000-0000-0000-0000-000000000000')) where revoked_at is null`
  → como máximo una fila activa por (usuario, kind, sujeto).
- **Trigger `consents_immutable`** (función `identity.consents_immutable`): una
  fila nunca se edita. Un UPDATE solo puede pasar `revoked_at` de NULL a una
  fecha; cambiar `id`/`user_id`/`kind`/`subject_id`/`document_version`/`granted_at`
  o reescribir `revoked_at` ya fijado lanza `check_violation` (23514). El
  servicio no hace DELETE.
- **Versión nueva del aviso con cambios de fondo**: en una transacción se
  revoca la fila activa anterior (`revoked_at = grantedAt`, resto intacto) y se
  inserta la nueva; el historial queda como prueba. La fila anterior no se
  modifica salvo `revoked_at`.

## 2. Servicio `getIdentity().consents` (`IdentityConsentsService`)

Vistas sin PII: `{ id, kind, subjectId, documentVersion, grantedAt, revokedAt }`
(fechas ISO). Todo opera sobre el propio `userId`; `list` solo devuelve filas
del usuario indicado. No hay autorización por rol aquí: el llamador es el
servidor (rutas/flujos de la app); las rutas restringen qué rol puede pedir
cada cosa.

| método | comportamiento |
|---|---|
| `hasActive(userId, kind, { subjectId?, documentVersion? })` | true si hay fila activa; con `documentVersion` exige esa versión exacta |
| `getActive(userId, kind, { subjectId? })` | fila activa o null |
| `list(userId)` | todas las filas del usuario (activas y revocadas), `granted_at desc, id desc` |
| `grant(userId, kind, documentVersion, { subjectId? })` | ver abajo |
| `revoke(userId, kind, { subjectId? })` | `revoked_at = now` en la activa; `{status:'revoked', consent}` o `{status:'not_active', consent:null}` (idempotente, sin auditoría si no había) |

`grant` devuelve `{status:'granted'|'already_active', consent, supersededVersion?}`:

- **Misma versión activa** → `already_active` (idempotente; no inserta ni
  audita).
- **Versión distinta de la activa** → tx: revoca la activa y inserta la nueva
  → `granted` con `supersededVersion` = versión anterior.
- **Sin fila activa** (primera vez o tras revocar) → inserta fila nueva
  (`supersededVersion:null`); volver a dar crea otra fila, nunca reabre la
  revocada.
- Errores (`IdentityRuleError`): `invalid_consent_kind`,
  `invalid_document_version` (vacía/no string/`>120`/fuera de
  `[A-Za-z0-9][A-Za-z0-9._-]*`), `invalid_consent_subject`,
  `user_not_found` (grant).
- Carrera con otra concesión: el índice parcial y `FOR UPDATE` la resuelven; una
  violación 23505 con la misma versión ya activa se devuelve como
  `already_active`.

**Auditoría** (`public.audit_log`, solo en `granted`/`revoked`, sin PII; actor
= sujeto = `userId`, `subject_type='user'`, `details` solo kind/versión):

- `identity.consent_granted`: `{kind, document_version}` o
  `{kind, document_version, replaces_version}` cuando supersede una versión.
- `identity.consent_revoked`: `{kind, document_version}`.

`voice_recording`: schema y servicio listos; su flujo/UI es H-403 (no se expone
en H-306).

## 3. Versiones vigentes y textos

- `privacy_notice`: `getContent().legal.privacyNotice().documentVersion`
  (`privacy-notice-v2` vigente; `privacy-notice-v1` es registro histórico); si content falla se usa la constante
  `PRIVACY_NOTICE_DOCUMENT_VERSION` para el gate (el texto no está disponible;
  `/consent/privacy` devuelve `notice:null` y la UI muestra su respaldo). El
  texto EN sencillo y la versión legal ES (`/legal/privacy-notice-v2.es`,
  pública) son **borrador para revisión de Pablo** (no asesoría legal ni
  aprobación).
- `llm_transfer`: `LLM_TRANSFER_DOCUMENT_VERSION` (`llm-transfer-v1`, copy del
  prompt en i18n de UI).
- **v2 ya está activa** (#231, docs-v0.8.44): quien tenga `privacy-notice-v1`
  activo vuelve a ser redirigido al aviso; aceptar v2 revoca la fila v1
  (`revoked_at`, fila anterior intacta) e inserta una nueva fila v2
  (`replaces_version: privacy-notice-v1`). El texto v2 no cambia el prompt
  `llm_transfer` (`llm-transfer-v1`). Para una v3: cambiar documento/versión en
  content/shared legal, validar/registrar en `PRIVACY_NOTICE_DOCUMENT_VERSIONS`
  y subir el prompt si cambia; el gate y el servicio ya son version-aware; los
  tests inyectan el proveedor de versiones (`createConsentFlows({ versions })`).

## 4. Flujos y gate de la app (`src/lib/server/consents.ts`)

`createConsentFlows({consents, versions?, notice?})` / `getConsentFlows()`:
`needsPrivacyNotice`, `acceptPrivacyNotice` (versión vigente, nunca la del
cliente), `grantLlmTransfer`, `revokeLlmTransfer`, `hasActiveLlmTransfer`,
`getPrivacyNotice`, `getLegalEsUrl`. `sanitizeReturnTo` admite solo rutas
internas de app (bloquea externas, `//`, barra invertida, controles,
`/sign-in*`, `/auth*`, `/api*`, `/consent*`, `/legal*`); default `/account`.

**Gate de aviso** (`authorizationHandle` en `src/lib/server/auth/guards.ts`):
toda cuenta autenticada (**learner, admin y tutor**) sin `privacy_notice`
activo con la versión vigente es redirigida **303 a `/consent/privacy`** desde
`/app*`, `/account` y `/admin*` (incluye placement, `/account` y `/admin/*`).
Exentos: `/consent/privacy`, `/sign-in*`, `/auth/*`, `/offline-shell`,
`/legal/*`, assets y las acciones `POST /account?/signout` y
`/account?/signout-all` (para no atrapar a la cuenta en el aviso); el aviso
tiene su propia acción `?/signout`. Las **APIs no se bloquean** por el aviso
(`/api/v1/me`, sync, learner, admin…); el cliente no sincroniza en
`/consent/*`. `/consent`, `/app`, `/account`, `/admin`, `/api` y `/auth` son
`no-store`. Si la lectura de consentimientos falla, el gate no bloquea
(fail-open) y lo registra sin PII; el guard de LLM, en cambio, es fail-closed.

**Rutas** (server en `src/routes/consent/{privacy,llm}/+page.server.ts`; UI en
`+page.svelte`/`components/consent`):

- `/consent/privacy` (cualquier autenticado; sin sesión → `/sign-in`):
  load `{version, title, notice, legalEsUrl}`; si ya tiene la versión vigente →
  303 a `landingForRole` (`/app` learner, `/admin` admin, `/account` tutor).
  `POST ?/accept` (form `accept='1'`; si falta → 400
  `{success:false, errorCode:'privacy_accept_required'}`; ok → grant versión
  vigente + audit → 303 landing; fallo → 400 `errorCode:'unknown'`). Doble
  submit → `already_active` → 303 landing. `POST ?/signout` → `performSignOut`
  (303 `/sign-in`).
- `/consent/llm` (solo learner; otros roles → 403; sin sesión → `/sign-in`; sin
  aviso vigente → 303 `/consent/privacy`): load
  `{granted, version:'llm-transfer-v1', grantedAt, legalEsUrl, returnTo}`.
  `returnTo` se sanea; default `/account`; se conserva en la query, en un campo
  `returnTo` opcional del form o en la cookie corta `consent_return_to`
  (`path=/consent/llm`) que fija el load. `POST ?/grant` → grant
  `llm_transfer` con la versión vigente + audit → 303 `returnTo`;
  `POST ?/decline` → 303 `returnTo` **sin fila**. Ya concedido → la página
  muestra estado y "Continue" (no vuelve a pedir). H-410 puede enlazar
  `/consent/llm?returnTo=<ruta>`.
- `/account`: load añade `consents`
  `{privacyNotice:{version,grantedAt}|null, llmTransfer:{version,grantedAt}|null,
  llmTransferRevokedAt, currentPrivacyVersion, currentLlmVersion, legalEsUrl}`
  (para tutor/admin `llmTransfer` y `llmTransferRevokedAt` son null) y
  `consentsNotice: 'llm_revoked'|null` (PRG `?consents=llm_revoked`).
  `POST ?/revoke-llm` (solo learner; otros → 403
  `{success:false, errorCode:'forbidden'}`) revoca `llm_transfer` (solo
  `revoked_at`, fila intacta) + audit → 303
  `/account?consents=llm_revoked`; sin activa es idempotente y también
  redirige. Volver a darlo se hace desde `/consent/llm`.

## 5. Guard de `llm_transfer` para H-410 (RN-69; ADR-041)

`src/lib/server/consents.ts`:

- `LlmTransferNotAuthorizedError`: `code = 'not_authorized'`, `kind =
  'llm_transfer'` (evaluacion.md: la evaluación queda `not_authorized`, sin
  banda; **no** existe "pendiente de confirmación del tutor" — R-01/R-02).
- `withLlmTransferConsent(userId, invoke)` / `getLlmTransferGuard().withConsent`:
  comprueba `llm_transfer` activo y **solo entonces** llama a `invoke`; sin
  consentimiento lanza el error y **no se llama al LLM**.
- `getLlmTransferGuard().assertAllowed(userId)` para comprobar antes de
  construir la petición; `hasConsent(userId)`; `createLlmTransferGuard({
  hasActive })` para tests (espía). Fail-closed si la lectura falla.

Uso previsto en H-410 (evaluación IA definitiva):

```ts
const evaluation = await withLlmTransferConsent(learnerId, () => llm.evaluate(input));
// sin llm_transfer activo: LlmTransferNotAuthorizedError (code 'not_authorized');
// el proveedor no se invoca y no hay banda.
```

H-306 no implementa H-410 ni llama a ningún LLM; solo deja el guard y lo prueba
con espía (sin consentimiento 0 llamadas; con consentimiento 1; revocado 0).

## 6. Tests

- `tests/integration/identity/consents.test.ts` (7): migración 0012 (índice
  parcial con null, CHECKs, trigger, FK sin cascade), servicio
  (grant/revoke/regrant/versiones/supersede/list propio/A-B/errores/auditoría
  sin PII), `createConsentFlows` (v1→v2, override de versión, llm), versiones
  reales content/shared legal, guard LLM con espía + wiring
  `getLlmTransferGuard`, gate (learner/admin/tutor; exenciones; v0→v1;
  desbloqueo), utilidades puras (`isGatedConsentPath`, `isSignOutAction`,
  `isPrivacyNoticeCurrent`, `sanitizeReturnTo`).
- `tests/integration/identity/guards.test.ts` (9): H-005 intacto; los actores
  que deben pasar la guarda reciben antes el aviso vigente (su gate se prueba
  en `consents.test.ts`).
- `tests/e2e/h306-consents.e2e.ts` (QA; 2/2): aviso obligatorio/foco/versión/
  doble accept/signout; `/consent/llm` 403 admin/tutor, grant/decline,
  revoke/regrant, fila nueva, `llm_transfer` y `replaces_version`; Account
  Privacy & consents; axe/overflow 320–1920.
- `content` legal: `tests/integration/content/h306-legal.test.ts` (9) y
  `content:validate` 22.
- Corrida QA final en `1ce2616`: `pnpm check` 211/0, `pnpm test` 83 archivos /
  882 tests, `h306-consents.e2e` 2/2; e2e completo 45 passed + 4 skipped + 3
  fallos ajenos a H-306 (audio real en `c1` y flake de latencia de stage1,
  verdes en targeted tras limpiar).

## 7. Deudas / siguientes

- **Retención al borrar cuenta (R3)**: con el borrado real de usuario, las
  filas de `identity.consents` deben conservarse sin correo/nombre (privacidad
  §5.3: solo `user_id` que ya no apunta a nadie). Hoy la FK es RESTRICT; R3
  deberá archivar/desligar los consentimientos antes de borrar `identity.users`
  (o migrar la FK) y el test de borrado debe cubrirlo.
- **`voice_recording`**: flujo de consentimiento antes de la primera grabación
  y borrado del audio <24 h → H-403.
- **H-410**: consumir `withLlmTransferConsent` en toda llamada a DeepSeek;
  pantalla de primera evaluación con `/consent/llm?returnTo=…`; evaluación
  `not_authorized` sin banda si no hay consentimiento.
- **v2 del aviso**: sin cambios de fondo en H-306; al subirla, actualizar
  `PRIVACY_NOTICE_DOCUMENT_VERSION`/content y verificar gate/supersede (los
  tests ya cubren el cambio con proveedor inyectado).
- **R3**: kinds `tutor_link_scope`/`anchor_contribution` (privacidad §10) y
  exportación (`consents` en el JSON de CU-24).
- `subject_id` queda reservado (null en el MVP); `pdfUrl: null` (la versión
  legal ES se sirve como HTML en `/legal/privacy-notice-v2.es`; v1 queda como registro en `/legal/privacy-notice-v1[.es]`).
