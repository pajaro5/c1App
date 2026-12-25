# Especificación: proveedor de LLM · ADR-039

**Tarjetas:** P0-27 (#59), H-410 · **Estado:** v1.0 (2026-12-22) · **Decisión:** Pablo, 2026-12-22 **[Pablo]**
**Relacionado:** `arquitectura.md` §5.2, §12 y ADR-039; `specs/voz.md` §6 (gateway de IA, ledger, reintentos); P0-18 (rúbricas, prompts, anclas, calibración); P0-09 (privacidad).

---

## 1. Decisión

**DeepSeek** es el proveedor de LLM del MVP, por la API oficial (`api.deepseek.com`, compatible con el formato de OpenAI) **[Pablo]**.

| Uso | Modelo | Por qué |
|---|---|---|
| Todo: evaluación con rúbrica (Writing, bandas de Speaking sobre la transcripción, pasada de mejora), respuestas cortas, validación de ítems, mensaje semanal del tutor IA y fichas de contenido | **`deepseek-flash`** **[Pablo]** | Un solo modelo, el más barato. Si la calibración (§5) no alcanza la meta, se ajustan los prompts y las bandas siguen como "pending tutor confirmation"; cambiar de modelo requiere una nueva decisión de Pablo |

- El nombre del modelo es configuración (`LLM_MODEL`), no código. DeepSeek ya retiró nombres antes (`deepseek-chat` se retiró en 2026).
- Salida en **JSON** (`response_format: json_object`), validada con Zod. Si no cumple, hay un reintento y después queda pendiente (H-411). Se usa temperatura baja. Cada evaluación guarda la versión de la rúbrica, del prompt y del modelo (RN-11).

## 2. Costo

Precios oficiales consultados el 2026-12-22, por millón de tokens. El primer valor es fuera de hora pico y el segundo, en hora pico:

| Modelo | Entrada | Salida |
|---|---|---|
| `deepseek-flash` | USD 0,15 / 0,30 | USD 0,60 / 1,20 |

- La hora pico es de 01:00 a 04:00 y de 06:00 a 10:00 UTC, de lunes a viernes. En Bogotá equivale a 20:00–23:00 y 01:00–05:00.
- La caché de prompt de DeepSeek abarata mucho la entrada que se repite (rúbrica y anclas). Por eso los prompts ponen primero la parte fija.
- Uso estimado: unos 150 000 tokens de entrada y 30 000 de salida por estudiante y mes, lo que da **menos de USD 0,10 por estudiante y mes**.
- **Tope de LLM:** USD 1 por estudiante y mes (`AI_LLM_BUDGET_USD_PER_LEARNER`). Se avisa al admin al llegar al 80 %. Al 100 % se pausan el mensaje semanal (sale de plantillas) y la validación de ítems. **La evaluación de producciones nunca se bloquea**, igual que el Speaking en voz.
- Los trabajos asíncronos que no son urgentes (validación de ítems del banco, recalibración) se programan fuera de hora pico.

## 3. Datos y privacidad

DeepSeek procesa y guarda los datos en la República Popular China. Su política (versión del 2026-02-10) incluye el entrenamiento de modelos entre sus fines, con derecho de exclusión, y conserva los datos mientras exista la cuenta. Pablo lo aceptó. Estas medidas son obligatorias:

1. **Minimización:**
   - Al LLM solo va el texto que se evalúa, la consigna, la rúbrica y las anclas.
   - No van el nombre, el correo, el id de la cuenta ni el título del libro (ADR-010).
   - El gateway reemplaza cualquier correo o teléfono que aparezca en el texto del estudiante por `[redacted]` antes de enviarlo.
   - No se envía audio: solo la transcripción.
2. **Exclusión del entrenamiento:** antes de pasar a `AI_MODE=real`, Pablo pide por escrito a `privacy@deepseek.com` la exclusión de la cuenta de API. La respuesta se archiva fuera del repositorio. *(Tarea de P0-32.)*
3. **Aviso y autorización del estudiante (P0-09, R3):**
   - El aviso de privacidad dice en claro que sus textos se evalúan con un servicio que los procesa en China.
   - La invitación pide autorizar esa transferencia internacional (buena práctica; si la app se abre a terceros, lo exige la LOPDP de Ecuador, privacidad.md §1).
   - Si un estudiante no autoriza, no hay evaluación de IA ni banda para sus producciones. Esto queda como **RN-69**.
4. **Sin menores de edad en el piloto** con esta configuración, salvo que se revise de nuevo.
5. **Puerta de salida:**
   - El puerto `LlmEvaluator` no depende de DeepSeek.
   - Cambiar de proveedor es una variable de entorno más recalibrar con las anclas (P0-18).
   - Si se pasa a estudiantes que pagan, o a más de 20, se revisa este ADR.

## 4. Fallos y fallback

- No hay proveedor de LLM de respaldo en el MVP. Si DeepSeek falla, la evaluación queda **pendiente** y se reintenta según `api-eventos.md` (5 intentos y luego la cola de errores, con aviso al admin), igual que RN-68 en voz.
- Tiempo de espera: 60 s para rúbricas (asíncronas) y 15 s para respuestas cortas. Hay 2 reintentos en errores transitorios.
- Para una respuesta corta en la sesión: si no llega en 15 s, el ítem se puntúa en el cliente con la clave cuando la hay. Si no la hay, queda pendiente y no reprograma FSRS hasta tener la nota.
- Si DeepSeek falla con frecuencia (más de 5 % de errores en una semana), se activa la puerta de salida.

## 5. Calibración

Elegir un proveedor no exime de calibrar. Antes de mostrar bandas de LLM al estudiante:
- se corren las anclas de C-04 con `deepseek-flash`;
- el criterio de aceptación es que **≥ 80 % de las bandas coincidan ±1 con las anclas** (calificadas por IA), más la referencia externa de Cambridge (evaluacion.md §6.4);
- el detalle es de P0-18. Si no se alcanza, las bandas se muestran con "Low confidence" y σ 15 (tutor-ia.md §5) mientras se ajustan los prompts.

## 6. Configuración

| Variable | Local | Producción |
|---|---|---|
| `LLM_PROVIDER` | `fake` | `deepseek` |
| `DEEPSEEK_API_KEY` | Vacía | Secreto del servidor (P0-32) |
| `DEEPSEEK_BASE_URL` | Vacía | `https://api.deepseek.com` |
| `LLM_MODEL` | Vacía | `deepseek-flash` |
| `AI_LLM_BUDGET_USD_PER_LEARNER` | `1` | `1` |

Las claves nunca van al repositorio ni al Kanban. Con `AI_MODE=real` y una variable faltante, la app no arranca.

## 7. Criterios de aceptación

```gherkin
Escenario: Minimización
  Dado un ensayo que incluye el correo del estudiante
  Cuando se envía a evaluar
  Entonces el texto enviado contiene "[redacted]" en lugar del correo
  Y la petición no incluye nombre, id de cuenta ni título del libro

Escenario: Estudiante sin autorización de transferencia
  Dado un estudiante que no autorizó el procesamiento en China
  Cuando entrega un ensayo
  Entonces no se llama al LLM
  Y no hay banda; se ofrece la autoevaluación guiada

Escenario: Proveedor caído
  Dado que DeepSeek devuelve 503
  Cuando se evalúa un ensayo
  Entonces la evaluación queda "pending" y el job se reintenta

Escenario: Tope de LLM
  Dado que un estudiante llegó a su tope del mes
  Cuando entrega un ensayo
  Entonces se evalúa igual
  Pero el mensaje semanal de ese estudiante sale de plantillas
```

## 8. Fuentes consultadas (2026-12-22)

- Precios de la API de DeepSeek: documentación oficial, resumida por morphllm.com (verificada el 2026-12-21).
- Política de privacidad de DeepSeek, versión del 2026-02-10.
- Comparación con Claude, Gemini y OpenAI: hilo del proyecto, 2026-12-22.
