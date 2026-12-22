# Especificación: seguridad de la PWA, caché y sesión sin conexión · ADR-040 (P0-11)

**Tarjeta:** P0-11 (#43) · **Estado:** v1.0 (2026-12-22) · **Historias:** H-001, H-004, H-205 · **Relacionado:** `specs/sync.md` (cola local, 7 días offline), `specs/api-eventos.md` (426, errores), casos de uso CU-01 (RN-56 a RN-60), `arquitectura.md` §11.

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Amenazas que cubre

| # | Amenaza | Ejemplo | Defensa principal |
|---|---|---|---|
| A1 | **Dispositivo compartido** | Dos hermanos usan el mismo PC | Base local por usuario; se borra al cerrar sesión (§4) |
| A2 | **Dispositivo perdido o robado** | Se pierde el celular con la PWA instalada | "Cerrar sesión en todos los dispositivos" y la sesión offline caduca a los 7 días (§3) |
| A3 | **Caché que filtra datos entre roles** | La consola del tutor queda en la caché del service worker de una cuenta de estudiante | El service worker no guarda HTML ni respuestas de la API (§2) |
| A4 | **Inyección de scripts (XSS)** | Texto del libro o del LLM con HTML | CSP estricta y nada de `{@html}` con texto de usuario o de IA (§5) |
| A5 | **CSRF** | Un sitio externo publica en `/api/v1` | `SameSite=Lax`, comprobación de origen de SvelteKit y JSON obligatorio (§5) |
| A6 | **Cliente viejo** | La PWA en caché no entiende un cambio de la API | `X-Client-Version` y 426 (api-eventos) con actualización controlada (§6) |

Fuera de alcance en el MVP: un atacante con acceso al sistema operativo desbloqueado del dispositivo (ver §4.3).

## 2. Service worker y caché

PWA, consola del tutor y consola de admin comparten origen. Regla de oro: **la caché del service worker solo guarda código y recursos públicos. Nunca datos de un usuario.** Los datos sin conexión viven en IndexedDB, por usuario (sync.md §3.1).

| Recurso | Estrategia (Workbox, `@vite-pwa/sveltekit`) | Notas |
|---|---|---|
| App shell: JS y CSS con hash, fuentes, iconos, manifiesto | **Precache**, versionado por build | Se borra el precache del build anterior al activar el nuevo |
| Navegación a rutas del estudiante (`/`, `/practice`, `/read`, `/write`, `/progress`) | `NetworkFirst` con 3 s de espera; sin red, **shell genérico** (`/offline-shell`, sin datos) que arranca desde IndexedDB | El HTML con datos nunca se guarda |
| Navegación a `/tutor/**`, `/admin/**`, `/auth/**` | **NetworkOnly**; sin red, página *"This area needs a connection."* | La consola requiere conexión (arquitectura §4) |
| `/api/**` | **NetworkOnly**, nunca en caché | Lo offline lo resuelve la cola local |
| Audio del banco y fichas (`/content/**`, nombre con hash) | `CacheFirst`, máximo 300 entradas, 30 días | Público e igual para todos |
| Audio TTS dinámico (caché de voz.md) | `CacheFirst`, máximo 200 entradas | Generado desde texto del contenido, sin datos personales |
| Grabaciones del estudiante pendientes de subir | **IndexedDB del usuario**, no la caché | Se borran al subirse |

- El servidor envía `Cache-Control: no-store` en toda respuesta autenticada (HTML y API) y `private` en nada más. Así ni el navegador ni un proxy guardan una página con datos.
- El service worker se registra con `scope: '/'` y **no** intercepta `POST`.

## 3. Sesión sin conexión

La sesión real es la del servidor: cookie `HttpOnly` de 30 días, revocable (RN-58). Sin red, la cookie no se puede validar, así que el cliente usa un **marcador local**:

```ts
// IndexedDB c1app-meta (no contiene secretos)
{ userId, role, displayName, lastValidatedAt, offlineUntil = lastValidatedAt + 7 días }
```

1. Cada respuesta autenticada correcta renueva `lastValidatedAt`.
2. **Sin red y antes de `offlineUntil`:** se abre la PWA del estudiante con su base local. Tutor y admin no tienen modo sin conexión.
3. **Pasado `offlineUntil`:** se muestra lo que hay, pero no se genera cola nueva (sync.md §7, decisión de Pablo) y aparece *"Connect to keep practising."*
4. **Al volver la red:**
   - **200:** se sincroniza como siempre.
   - **401 `session_expired`** (venció por tiempo): la cola se conserva. Al entrar de nuevo con la **misma** cuenta, se sube (sync.md §3.2). Si entra otra cuenta, la base de la primera no se abre ni se sube.
   - **401 `session_revoked`** (cierre remoto, cuenta desactivada o cambio de rol): el cliente **borra la base local de ese usuario sin subirla** y vuelve a `SignIn`. Antes de borrar, si hay intentos pendientes, se guarda en `c1app-meta` solo **cuántos** se perdieron, para avisar.
     - La seguridad pesa más que esos datos: quien revoca sospecha de un dispositivo **[Revisar]**.
     - Un cambio de rol no hace perder datos de estudiante, porque esa cuenta deja de ser de estudiante y en el MVP hay una cuenta por rol.
5. **Cerrar sesión en todos los dispositivos:** un botón en Account → Security. Revoca todas las sesiones de la cuenta (`identity.sessions`) y lo anota en `audit_log`.

**Enlace mágico en la PWA instalada** (iOS y Android abren el enlace en el navegador, no en la PWA): la pantalla de la PWA pide el **código de 6 dígitos** (ya está en CU-01 y ADR-037). El enlace sirve en el navegador. Los dos crean la sesión en el contexto donde se usan.

## 4. Datos locales

### 4.1 Qué se guarda en el dispositivo

Por usuario, en `c1app-<user_id>`:
- cola de sincronización;
- ítems y tarjetas;
- cola y plan del día;
- fichas del primer encuentro;
- borradores;
- capítulos del libro que el estudiante pegó;
- grabaciones pendientes de subir.

**No** se guardan tokens, cookies, correos de otros usuarios ni nada del tutor o del admin.

### 4.2 Cerrar sesión (CU-01 \*a, sync.md §7)

1. Con red: se sincroniza primero. Si sube todo, se revoca la sesión en el servidor y se **borra** `c1app-<user_id>` y su entrada en `c1app-meta`.
2. Con intentos pendientes y **sin red**, el diálogo ofrece:
   - **Stay signed in** (por defecto): no se borra nada.
   - **Sign out and delete N unsynced answers:** borra, previa confirmación escrita con la palabra `DELETE`. La sesión del servidor se revoca la próxima vez que haya red: la petición queda en `c1app-meta` como `pendingRevoke`.
3. Tras borrar, se llama `caches.delete` solo para cachés con datos de usuario. Por §2 no debería haber ninguna; el test lo comprueba.
4. Si queda abierta otra pestaña con la app, se cierra su sesión con `BroadcastChannel('c1app-auth')`.

### 4.3 Cifrado local

**No** se cifra IndexedDB a nivel de la app en el MVP **[Revisar]**. Una clave de WebCrypto guardada en el mismo navegador no protege contra quien ya tiene el dispositivo desbloqueado, y una clave derivada de una contraseña no existe porque no hay contraseñas (ADR-029). La protección real es esta:
- base por usuario y borrado al cerrar sesión;
- caducidad offline de 7 días y revocación remota;
- datos mínimos en el dispositivo;
- recomendar el bloqueo del dispositivo (texto en la ayuda).

Se revisa si entran menores de edad o datos más sensibles.

### 4.4 Persistencia en Safari

Safari puede borrar los datos de un sitio **no instalado** tras 7 días sin uso. Por eso:
- se pide `navigator.storage.persist()` (sync.md §3.1);
- en iOS, si no está instalada, Today muestra una vez *"Add to Home Screen to practise offline safely."*

## 5. Cabeceras y endurecimiento

| Medida | Valor |
|---|---|
| **CSP** (con `kit.csp` de SvelteKit, en modo `nonce`) | `default-src 'self'; script-src 'self' 'nonce-…'; style-src 'self' 'nonce-…'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` |
| HSTS | Caddy: `max-age=31536000; includeSubDomains` |
| Otras | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: microphone=(self), camera=(self), geolocation=()` |
| Terceros | Ningún script, fuente ni analítica externa. Las fuentes van locales con `@fontsource` (design-system) |
| XSS | El texto del libro, del estudiante y del LLM se muestra **siempre como texto**. `{@html}` solo con contenido versionado del repositorio, pasado por un sanitizador en el build. Hay una regla de lint que lo prohíbe en todo lo demás |
| CSRF | Cookie `SameSite=Lax` + `checkOrigin` de SvelteKit (form actions) + la API exige `Content-Type: application/json` y rechaza otro origen con 403 |
| Llamadas externas | Ninguna desde el cliente. LLM y voz se llaman solo desde el servidor o el worker (voz.md, llm.md) |

## 6. Actualizaciones de la PWA

- Un service worker nuevo queda **en espera**. La app muestra *"Update ready · Restart"* y lo activa (`skipWaiting`) solo **fuera** de una sesión de práctica, o al recibir 426.
- Antes de activarlo se intenta sincronizar. La cola local sobrevive a la actualización: las migraciones de Dexie se versionan y se prueban.
- Un build nuevo borra el precache anterior. Las cachés de contenido se conservan.

## 7. Tests de seguridad (cierre de la tarjeta)

```gherkin
Escenario: Cerrar sesión borra la base local
  Dado un estudiante con todo sincronizado
  Cuando cierra sesión
  Entonces la base c1app-<su id> no existe
  Y ninguna caché del service worker contiene respuestas de /api ni HTML con datos

Escenario: Dispositivo compartido
  Dado que la estudiante A practicó sin conexión y no cerró sesión
  Cuando el estudiante B entra en el mismo navegador
  Entonces B no ve ni sube nada de A
  Y si A vuelve a entrar, su cola sigue ahí y se sube

Escenario: Sesión revocada
  Dado que el estudiante cerró sesión en todos los dispositivos desde su celular
  Cuando su PC recupera la red
  Entonces el PC recibe 401 session_revoked, borra la base local y muestra SignIn

Escenario: Consola sin conexión
  Dado un tutor sin conexión
  Cuando abre /tutor
  Entonces ve "This area needs a connection." y ningún dato en caché

Escenario: Caducidad offline
  Dado un estudiante sin red durante 8 días
  Cuando abre la app
  Entonces ve lo que tenía, pero no se genera una cola nueva

Escenario: CSP
  Cuando se carga cualquier página
  Entonces la respuesta trae Content-Security-Policy con frame-ancestors 'none'
  Y un script inyectado en el texto de un capítulo no se ejecuta

Escenario: Cerrar sesión sin red con pendientes
  Dado 12 respuestas sin sincronizar y sin conexión
  Cuando el estudiante pulsa Sign out
  Entonces la opción por defecto es "Stay signed in"
  Y borrar exige escribir DELETE
```

Se implementan en Playwright (`tests/e2e/security/*.spec.ts`), con `context.setOffline` y la inspección de `caches` e `indexedDB` desde la página, más un test de cabeceras en la CI.

## 8. Decisión (ADR-040)

**La PWA guarda en caché solo código y recursos públicos. Los datos van en IndexedDB por usuario, con un marcador de sesión offline de 7 días. La revocación remota borra los datos locales. Al cerrar sesión se borra todo si hay red; sin red, el estudiante decide. No hay cifrado local propio. CSP estricta sin terceros.**
