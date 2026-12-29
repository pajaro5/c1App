# Especificación: reparto de papeles entre la IA y Pablo (ADR-042)

**Decisión de Pablo (2026-12-23):** *"Si la IA juzga el inglés, yo con lo pedagógico"*. · **Estado:** v1.0 · **ADR:** 042 (nueva). Completa ADR-041 (el tutor es la IA) y manda sobre cualquier texto que trate a Pablo como experto en inglés.

> **[Pablo]** marca lo que decidió Pablo. Esta especificación no cambia `evaluacion.md` §6.4 (referencia externa de Cambridge).

## 1. Por qué

Pablo es el **primer estudiante** de la app: está aprendiendo inglés para el C1. No puede ser a la vez la referencia de lo que está bien en inglés:

- si califica un texto o valida una clave, la referencia de calidad es el nivel que la app quiere enseñarle;
- si ve las respuestas del banco, su propia práctica deja de medir algo.

Pablo sí es **educador**. Lo pedagógico (qué se aprende, en qué orden, con qué actividad y con qué andamiaje) sigue siendo suyo.

## 2. Quién hace qué

| Trabajo | Quién | Cómo | Pablo ve |
|---|---|---|---|
| **Juzgar el inglés de un texto o ítem** (correcto, natural, nivel C1) | **IA** | Lista de comprobación y prompts versionados (`item-review-v1`, `writing-eval-v1`, `speaking-eval-v1`) | Solo el resultado agregado |
| **Validar el banco de práctica (C-05) y bancos futuros** | **IA**, sin Pablo | §3 | Nada del banco: ni ítems ni claves |
| **Calificar anclas (C-04)** | **IA** | `content/anchors/CALIFICACION-IA.md` (cerrado en docs-v0.8.36) | — |
| **Impugnación que sigue en desacuerdo** (antes, cola del curador) | **Panel IA** | §4 | Nada, salvo como estudiante |
| **Calibración del evaluador** | **Automática** | §5 | Las métricas; aprueba con los números a la vista |
| **Fichas PHaVE reportadas (C-08)** | **IA** | Se corrigen y vuelven a pasar el validador (§6) | El aviso de que se corrigió |
| **Aprendibilidad (`learnability`)** | **Automática** | La regla asigna; el admin puede anularla (§6) | — |
| **Plantillas del mensaje semanal** | **IA** revisa el inglés; **Pablo** el tono y la intención | §6 | Las plantillas |
| **Diseño pedagógico:** secuencia, ciclo del capítulo, actividades, guardas del plan | **Pablo** | — | Todo |
| **Estrategias (C-06) y funciones y estructuras (C-07)** | **La IA redacta y revisa el inglés; Pablo decide lo pedagógico** | No traen claves de examen | Todo |
| **Rúbricas, tramos (C-09) y subdestrezas (C-03)** | **Pablo**, ya validados como decisión pedagógica; la IA revisa el inglés de los descriptores | — | Todo |

**Regla general:** a Pablo nunca se le pide un juicio de experto en inglés (una nota, una clave, si una frase es natural). Se le piden decisiones de diseño, con la evidencia que necesita para tomarlas.

## 3. Validar el banco sin Pablo (C-05 y siguientes)

1. **Autor:** Claude redacta los ítems en `content/bank/` (`status: draft`, `source: ai`).
2. **Revisión independiente:** DeepSeek con `item-review-v1`, un modelo distinto del autor.
   - `solve`: resuelve **sin** la clave.
   - `review`: recibe la clave y revisa los 5 puntos de `content/bank/CHECKLIST.md`.
3. **Decisión automática:**
   - los 5 puntos `ok` y la respuesta de `solve` coincide con la clave (o está entre las aceptadas) → `validated`, con `validated_by: ai:item-review-v1` y la fecha;
   - algún `problem` → el autor corrige y se repite la revisión. Tras **2 ciclos** sin pasar, el ítem se retira.
4. **Revisión con datos** (practica-examen.md §2): un ítem `flagged` vuelve a `item-review-v1` con las estadísticas. Si hay `problem`, sale una versión nueva o se retira, con las mismas reglas.
5. **Lo que ve Pablo:** solo el informe agregado (cuántos ítems, cuántos pasaron, por parte y subdestreza). **Ni el PR, ni las tarjetas del Kanban, ni los mensajes muestran ítems o respuestas.** Dev carga los archivos sin enseñarlos.

`pnpm content:validate` acepta `validated_by` con forma `ai:<prompt>` además de un usuario.

## 4. Panel IA para impugnaciones (reemplaza la cola del curador)

1. El estudiante impugna un criterio con una cita de su texto (evaluacion.md §8).
2. Primero, la reevaluación con `challenge-v1`. Si la banda sube, se reemplaza.
3. Si el estudiante sigue en desacuerdo, pasa al **panel IA**: **3 corridas independientes** de `challenge-v1` en modo `panel`, cada una con las anclas de la banda pedida y de la banda dada como ejemplos calificados. La **mediana** es la banda final.
4. Responde en minutos, no en 7 días. Estados: `panel_kept` o `panel_changed` (antes `curator_kept` y `curator_changed`).
5. Las decisiones del panel alimentan la vigilancia de deriva (§5), pero **no** entran solas al set de calibración: un texto entra como ancla nueva solo si el panel coincide en las 3 corridas.
6. **H-613 (docs-v0.8.60):** solo Writing/H-411; 3 corridas independientes de `challenge-v1` modo `panel` con anclas de banda dada/pedida (C-04 Writing); mediana; `panel_kept`/`panel_changed`; `panel_candidate=true` si las 3 bandas coinciden; **candidatos/drift no se implementan en H-613** (sin set nuevo ni recalibración; `panel_candidate` queda para H-611/admin). Detalle en `evaluacion.md` §8.1.

## 5. Calibración automática

- `pnpm calibrate` corre solo: cuando cambian prompt, rúbrica, anclas o modelo, y una vez al mes **[Pablo]**.
- El informe (acuerdo por criterio, sesgo, `evaluacion.md` §6.1 y §6.4) llega a `/admin` en forma de números.
- **Pablo aprueba o rechaza la puerta con los números a la vista.** No lee textos ni bandas una por una.
- Deriva: si en 4 semanas el panel cambia más del 30 % de las bandas impugnadas, se avisa al admin y la combinación pasa a *"Low confidence"* hasta recalibrar.

## 6. Contenido que se corrige sin Pablo

- **Fichas PHaVE reportadas:** la IA propone la corrección, el validador de `primer-encuentro.md` §6 la comprueba y la ficha vuelve a `unreviewed` con versión nueva. Sin cola humana.
- **Aprendibilidad:** con 20 intentos productivos o más, la regla de `tutor-ia.md` §6 **asigna** la etiqueta (autor `system`, con fecha y motivo). El admin la puede cambiar en `CuratorLearnability`, pero no tiene que confirmarla. Se ejecuta con `pnpm learnability:recalc` o "Apply rule now" (`docs/runbooks/learnability.md`); no pisa etiquetas `admin`.
- **Plantillas del mensaje semanal:** la IA revisa el inglés; Pablo revisa si el tono motiva y si el mensaje dice lo que tiene que decir.

## 7. La evaluación inicial de Pablo es provisional

Pablo ya vio las claves de C-01 y C-02 al validarlas. Su primer resultado de la evaluación inicial queda **provisional** y no se usa para comparar más adelante. La que cuenta es la **reevaluación de la semana 3** (puntuacion.md §4), con **ítems nuevos** que él no ha visto. Esos ítems se validan como el banco (§3).

## 8. Qué cambia en cada documento

| Documento | Cambio |
|---|---|
| `tutor-ia.md` §2, §5, §6 | Curador → panel IA y calibración automática; aprendibilidad asignada por regla |
| `evaluacion.md` §6.3, §8 y el DDL de `challenges` | Panel IA; estados `panel_kept` y `panel_changed` (§6.4 sin cambios) |
| `practica-examen.md` §1 y §2 | Valida la IA; Pablo no ve el banco |
| `content/bank/CHECKLIST.md`, `content/prompts/item-review-v1.md`, `challenge-v1.md` | Decisión automática; modo `panel` |
| `primer-encuentro.md` §7 y §8 | Reportes los corrige la IA; Pablo no califica anclas |
| `casos-de-uso.md` (actor), `backlog-mvp.md` §4, `content/README.md`, `politica-contenido.md`, `srs.md` §3 | Texto ajustado al reparto |

## 9. Criterios de aceptación

```gherkin
Escenario: Un ítem del banco pasa la revisión IA
  Dado un ítem draft de content/bank/ redactado por Claude
  Cuando item-review-v1 lo resuelve sin la clave y coincide, y los 5 puntos salen ok
  Entonces queda validated con validated_by "ai:item-review-v1"
  Y ninguna pantalla de admin muestra el ítem ni su clave

Escenario: Un ítem no pasa en dos ciclos
  Dado un ítem con un problem en la revisión
  Cuando la versión corregida vuelve a tener un problem
  Entonces el ítem pasa a retired

Escenario: Impugnación resuelta por el panel IA
  Dado una impugnación que challenge-v1 dejó en kept
  Cuando el estudiante la pasa al panel
  Entonces se hacen 3 corridas con las anclas de las dos bandas
  Y la banda final es la mediana, con estado panel_kept o panel_changed

Escenario: La calibración no pide notas a Pablo
  Dado que cambió el prompt de Writing
  Cuando corre pnpm calibrate
  Entonces el admin ve solo métricas y aprueba o rechaza la puerta
```
