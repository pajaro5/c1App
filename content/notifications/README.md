# content/notifications — plantillas de avisos (H-208)

Plantillas versionadas en inglés (D4) para los avisos de `docs/specs/notificaciones.md`.
En R1/H-208 solo hay una plantilla de **aviso** (N-L1) y una de **mensaje**
(`weekly-review.yaml`, del tutor IA; no es un aviso y no sale por la API de avisos).

## N-L1 · Recordatorio diario (`n-l1-reminder.yaml`)

| Campo | Regla |
|---|---|
| `template` | `N-L1` (único aviso soportado en R1). |
| `version` | Semver (`1.0.0`); es la que notifications guarda en `template_version` y en el payload. |
| `status` | `draft` (texto redactado por IA; pendiente de revisión de inglés/pedagogía) o `validated` (entonces exige `validated_by` + `validated_at` ISO). |
| `source` | `ai` o `author`. |
| `channels` | `[app, push]`: in-app siempre; push solo si el aprendiz lo activó (`push_enabled` + suscripción + VAPID). No admite `email`; `app` es obligatorio; sin duplicados. |
| `variables` | Mapa tipado `nombre: tipo`; en N-L1 está **vacío** (`{}`): solo textos de plantilla, sin nombre, hora ni datos del aprendiz en el payload. |
| `title` | Una línea, ≤ 60 caracteres. |
| `body` | Una línea, ≤ 180 caracteres. |
| `action.label` | ≤ 24 caracteres (etiqueta de la acción; la UI in-app puede usar la suya). |
| `action.href` | Ruta interna que empieza por `/app/` (N-L1: `/app/today`); sin espacios, sin URL absoluta. |

- **In-app y push usan el mismo `title`/`body`/`action`.** notifications construye el
  push como `{ title, body, url: action.href }` (el service worker abre/enfoca
  `url`); el aviso in-app lleva `{ title, body, action }`.
- **Tono:** invita, no regaña; sin rachas ni culpa. **Ninguna** plantilla del
  estudiante (N-L1 ni `weekly-review.yaml`) puede contener `streak`/`streaks`,
  `missed` ni `lost` (criterio abajo). El recordatorio no se envía si la sesión
  del día ya terminó; la hora local, el silencio y el dedupe
  (`N-L1:<user>:<fecha local>`) los decide notifications.
- **Sin contenido de aprendizaje:** las variables de un aviso solo pueden ser
  ids/textos de plantilla (`int`, `number`, `string`, `bool`, `time`, `date`,
  opcionalmente `|null`); se rechazan tipos docentes (`skill_name`,
  `genre_name`) y nombres de variable de contenido (answer, definition,
  example, context, translation, gloss, sense, item, word, phrase, option,
  prompt). Campos extra en la plantilla se rechazan (`.strict()`).

## API de content (servidor)

`getContent().notifications` (puerto `src/lib/server/ports/content.ts`; implementado
en `application/content-service.ts` + `infrastructure/notification-templates.ts`):

```ts
const tpl = await getContent().notifications.get('N-L1'); // NotificationTemplate | null
const all = await getContent().notifications.list();       // [N-L1] (los mensajes no salen)
// NotificationTemplate = {
//   template: 'N-L1', version: '1.0.0', status: 'draft', source: 'ai',
//   channels: ['app', 'push'], variables: {}, title, body,
//   action: { label, href: '/app/today' }
// }
```

- `get` no distingue mayúsculas/minúsculas; devuelve `null` si la plantilla no
  existe (notifications debe fallar el escaneo con error claro si falta N-L1).
- N-L1 no tiene variables: `title`/`body`/`action` se usan tal cual (no hay
  sustitución). En futuras plantillas con variables, los `{{nombre}}` solo
  pueden ser variables declaradas.
- Contrato acordado con auth-dev/ui-dev: icono/click del push → `action.href`
  (`/app/today`); la UI in-app pinta `title` + `body` del backend y añade su
  propio botón "Mark as read"; el copy de preferencias ("Remind me", iOS,
  horas de silencio…) vive en i18n, no aquí.

## N-L11 · Your weekly review is ready (H-611)

`N-L11` es el **aviso** de la revisión semanal (lunes 08:00 local; in-app + push/email según preferencias; dedupe `N-L11:<user>:<week_start>`). No tiene YAML en `content/notifications`: sus textos (`N-L11_TITLE`/`N-L11_BODY`/acción `/app/weekly-review`) son constantes del dominio de `notifications` (`src/lib/server/modules/notifications/domain/reminder.ts`) y el servicio los entrega; el correo solo lleva el aviso y el enlace (RN-85), sin contenido de aprendizaje. `weekly-review.yaml` sigue siendo la **plantilla del mensaje** de la revisión (la usa el tutor IA sin LLM), no un aviso.

## `weekly-review.yaml` (plantilla de mensaje, no aviso)

Se valida también en `content:validate`: `version`/`status`, `variables`
tipadas (`int|number|string|bool|time|date|skill_name|genre_name` + `|null`),
placeholders `{{var}}` declarados, condiciones `when` con variables declaradas
y el mismo criterio de tono. Sigue en `draft`; no la modifica H-208.

## Validación (`pnpm content:validate`, 20 archivos)

Además de lo anterior: `title`/`body`/`action.label` de una sola línea;
`channels`; `status`/`validated_by`/`validated_at`; `template` debe ser `N-L1`;
si `content/notifications/` no existe o está vacío, la validación lo omite (las
copias de fixtures sin plantillas siguen validando 18 archivos).

Criterio de tono: se recorren **todas las claves y valores de texto parseados**
de cada `.yaml` de `content/notifications/`, sin distinguir mayúsculas, con
palabra completa: `\b(streaks?|missed|lost)\b`. Los comentarios YAML no se
parsean, pero tampoco deben incluirlas (un escaneo de texto del archivo las
vería). Error: `<ruta> · <campo>: must not contain "<palabra>" (sin rachas ni
culpa; notificaciones.md §1 y §8)`.

Tests: `tests/integration/content/h208-notifications-template.test.ts` (sin BD:
actual + fixtures + fuente) y `h208-notifications-api.test.ts` (API de content;
sin consultas a BD). QA tiene su comprobación externa (CLI, runtime del YAML y
e2e).
