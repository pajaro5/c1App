# Especificación: servicios de voz (TTS y ASR) · ADR-034

**Tarjetas:** P0-27 (#59), #119 · **Estado:** v1.0 (2026-12-22) · **Decisión de proveedor:** Pablo, 2026-12-22
**Relacionado:** `arquitectura.md` §5.2, §7, §10, §12 y ADR-034; propuesta D3 (inteligibilidad y prosodia) y D7 (ambas variedades); `specs/api-eventos.md` (reintentos y cola de errores).

> **[Pablo]** marca lo que decidió Pablo (todas las decisiones de esta spec quedaron cerradas el 2026-12-22).
> El **LLM** está en `docs/specs/llm.md` (ADR-039, DeepSeek). Usa el mismo gateway, ledger y reintentos.

---

## 1. Decisión

| Rol | Proveedor | Para qué | Para qué **no** |
|---|---|---|---|
| **Principal** | **Azure AI Speech** **[Pablo]** | TTS (voces neuronales), ASR con marcas de tiempo por palabra, *pronunciation assessment* | — |
| **Fallback** | **Google Cloud** Text-to-Speech y Speech-to-Text **[Pablo]** | TTS y transcripción cuando Azure no responde | Evaluar pronunciación (no la ofrece): el resultado queda **pendiente**, nunca se inventa |
| **Opcional** | **ElevenLabs**, solo TTS **[Pablo]** | Generar **fuera de línea** audio con acentos regionales (por ejemplo, del norte de Inglaterra) o voces de personaje para el banco | Evaluar, transcribir o hablar en tiempo real con el estudiante |
| Solo histórico | Edge TTS | Generó el audio estático de C-02 | No es proveedor de producción. No se usa en la app ni en scripts nuevos |

**Por qué Azure:** es el único de los tres que trae *pronunciation assessment* (precisión, fluidez, completitud y prosodia) además de TTS y ASR. Así D3 se cumple con un solo proveedor y un solo DPA. Google queda de respaldo porque cubre TTS y transcripción con calidad empresarial y DPA propio.

## 2. Qué se evalúa en la pronunciación (D3 y D7)

- Se evalúan **inteligibilidad y prosodia**, no la fonética fina (D3). Las puntuaciones de Azure son **señales formativas**: alimentan el feedback y el panel del tutor, **no** son bandas de examen. La banda de *Pronunciation* de Speaking la pone el evaluador con rúbrica y la confirma el tutor.
- **Prosodia solo en inglés americano** **[Pablo]**. Azure solo la ofrece en `en-US`.
  - Si el estudiante habla en `en-US`, se piden `accuracy`, `fluency`, `completeness` y `prosody`.
  - Si habla en `en-GB`, se piden `accuracy`, `fluency` y `completeness`. `prosody_score` queda **nulo** y la pantalla dice *"Prosody isn't scored for British English. Your tutor will comment on it."* La prosodia la comenta el tutor (CU-52).
- **Variedad de habla del estudiante:** `learner.profiles.speech_locale` (`en-US` por defecto, o `en-GB`). La elige el estudiante en su perfil y la puede cambiar. Por defecto es `en-US` porque así tiene prosodia automática **[Pablo]**. Coherente con D7: se aceptan ambas variedades, solo cambia qué mide la máquina.
- Modo **con guion** (shadowing, lectura en voz alta: hay texto de referencia) y modo **sin guion** (long turn, Part 4: la referencia es la transcripción). En ambos se guardan los errores por palabra (`Mispronunciation`, `Omission`, `Insertion`) y, con prosodia, `UnexpectedBreak`, `MissingBreak` y `Monotone`.

## 3. Puertos y adaptadores

| Puerto | Métodos | Adaptadores |
|---|---|---|
| `SpeechSynthesizer` *(nuevo)* | `synthesize({ text \| ssml, voice, locale, format }) → { audio, chars, provider, voice }` | `azure` (principal), `google` (fallback), `elevenlabs` (solo scripts de contenido), `fake` (tono + duración proporcional al texto) |
| `SpeechRecognizer` | `transcribe(audio, locale) → { text, words[{ w, start_ms, end_ms, confidence }] }` · `assess(audio, { locale, referenceText? }) → { accuracy, fluency, completeness, prosody?, words[...], provider }` | `azure` (ambos métodos), `google` (solo `transcribe`; `assess` lanza `AssessmentUnavailable`), `fake` (puntuaciones deterministas a partir de la duración) |

- Las puntuaciones se normalizan a **0–100** en el adaptador. El dominio no conoce nombres de campos del proveedor.
- Cada resultado guarda `provider`, `model_or_voice`, `api_version` y `locale` (trazabilidad, como RN-11).
- Todo pasa por el **gateway de IA** (§6), que aplica presupuesto, reintentos y fallback. Ningún módulo llama a un SDK directamente.

## 4. Dónde se usa cada cosa

| Uso | Cuándo | Puerto | Modo |
|---|---|---|---|
| Audio del banco (Listening de evaluación, CU-43, dictogloss con texto fijo) | Al preparar contenido | `SpeechSynthesizer` | **Pregenerado** con `pnpm content:audio`, guardado en `content/**/audio/` y en Spaces. Nunca en tiempo real |
| Audio dinámico (por ejemplo, la frase "Now you" leída en voz alta) | En la sesión | `SpeechSynthesizer` | Tiempo real **con caché** en Spaces por `sha256(texto + voz + formato)`. Una misma frase se sintetiza una sola vez para todos |
| Shadowing (CU-13, R5) | En la sesión | `SpeechRecognizer.assess` con guion | Síncrono, objetivo < 3 s p95 para clips ≤ 15 s |
| Speaking: long turn y Part 4 (H-403, CU-16) | Al entregar | `transcribe` + `assess` sin guion | **Asíncrono** en el worker (job `speech.assess`), objetivo < 20 s p95 para 1 min. El estudiante ve *"Your feedback is on its way"* y recibe un aviso dentro de la app al terminar |

**Audio de C-02:** se queda el generado con Edge TTS **[Pablo]**. Pablo aceptó el riesgo, que es leve: Edge TTS no es un servicio con contrato. Si algún día se cambia el guion o se quiere cerrar ese riesgo, se regenera con Azure con las mismas voces (`en-US-BrianNeural`, `en-US-EmmaNeural`, `en-GB-OliverNeural`, `en-GB-HollieNeural`). Edge TTS no se usa para contenido nuevo.

## 5. Privacidad, DPA y retención

- **DPA:** Azure se contrata bajo los Microsoft Product Terms y el DPA de Microsoft. Google Cloud, bajo el Cloud Data Processing Addendum. ElevenLabs no recibe datos de estudiantes (solo guiones del banco).
- **Qué guarda Azure:** en reconocimiento en tiempo real y *pronunciation assessment*, Microsoft declara que no almacena el audio ni el texto (se procesa en memoria). No se usa transcripción por lotes, que sí guardaría archivos. No se activa el registro de audio del recurso (*logging*). Por eso solo se usa reconocimiento en tiempo real, nunca la API por lotes **[Pablo]**.
- **Región:** un recurso de Azure Speech en **East US** (tiene todas las funciones de evaluación y voces HD) **[Pablo]**. Se anota en el registro de tratamiento del piloto (P0-32).
- **Consentimiento:** no se graba sin el consentimiento de voz (H-403). El consentimiento se puede retirar. Al retirarlo se borra el audio guardado.
- **Retención en la app** **[Pablo]**:
  - Audio crudo en Spaces: **90 días** desde la entrega, o hasta que el tutor revise, lo que pase **después**. Luego se borra con un job nocturno.
  - Transcripción, puntuaciones y errores por palabra: mientras exista la cuenta (son evidencia de progreso). Entran en la exportación y el borrado de datos (R3).
  - Clips de shadowing: **no se guardan**. Solo se guardan las puntuaciones.
  - Caché de TTS: no tiene datos personales (frases del contenido). Se conserva mientras se use.

## 6. Gateway de IA: presupuesto, reintentos y fallback

### 6.1 Presupuesto por estudiante (tope de USD 3, **[Pablo]**)

Precios de lista consultados el 2026-12-22, que varían por región. Hay que verificarlos al crear el recurso:
- Azure STT estándar, *pronunciation assessment* incluido: unos **USD 1,32 por hora** de audio. Nivel gratis de 5 h al mes.
- Azure TTS Neural: unos **USD 15 por millón de caracteres**. HD: unos USD 22. Nivel gratis de 0,5 M al mes.

| Uso por estudiante y mes (estimado) | Cantidad | Costo |
|---|---|---|
| Speaking evaluado (4 long turns + 8 respuestas Part 4 + evaluación inicial) | ~15 min | ~USD 0,35 |
| Shadowing (desde R5) | ~60 min | ~USD 1,30 |
| TTS dinámico con caché | ~20 000 caracteres | ~USD 0,30 |
| **Total** | | **~USD 2,00** |

- **Tope de voz:** USD 3 por estudiante y mes, configurable (`AI_VOICE_BUDGET_USD_PER_LEARNER`). Al 80 % se avisa al admin. Al 100 % se pausa el **shadowing** y el TTS dinámico (se muestra el texto). **Speaking evaluado nunca se bloquea**: es evidencia para el plan.
- Con 20 estudiantes el gasto esperado es de unos **USD 40 al mes**. Pablo solo, dentro del nivel gratis.
- Cada llamada escribe una fila en `ai.usage_ledger` (§7). El panel `/admin` muestra el gasto por semana, proveedor y tipo, sin datos de aprendizaje (ADR-035).

### 6.2 Reintentos, fallback y latencia

1. **Tiempo de espera:** 10 s por llamada síncrona y 60 s por evaluación asíncrona de 1 min.
2. **Reintentos:** 2, con espera exponencial (0,5 s y 2 s), solo en errores transitorios (429, 5xx, red). Un 4xx de datos no se reintenta.
3. **Fallback:**
   - TTS y `transcribe` pasan a Google.
   - `assess` no tiene fallback. El job vuelve a la cola de pg-boss con los reintentos de `api-eventos.md` (5 y luego la cola de errores, con aviso al admin y botón de reproceso).
4. **Cortacircuitos:** con 5 fallos seguidos de Azure en 5 min, el gateway usa Google durante 10 min para TTS y transcripción, y avisa al admin una vez.
5. **Lo que ve el estudiante:**
   - Si falla el TTS: el texto en pantalla y *"Audio isn't available right now."*
   - Si la evaluación queda pendiente: *"We're still processing your recording. We'll let you know."*
   - Nunca se pierde una grabación entregada: se sube primero a Spaces y después se encola.

## 7. Datos

```sql
create schema ai;  -- dueño: gateway de IA (infraestructura compartida)
create table ai.usage_ledger (
  id uuid primary key,
  at timestamptz not null default now(),
  learner_id uuid,                       -- nulo para contenido (scripts)
  provider text not null check (provider in ('azure','google','elevenlabs','deepseek')),
  capability text not null check (capability in ('tts','stt','assess','llm')),
  units numeric not null,                -- caracteres o segundos de audio
  unit text not null check (unit in ('chars','seconds','tokens')),
  cost_usd numeric(10,5) not null,       -- con la tabla de precios versionada
  price_version text not null,
  cached boolean not null default false,
  outcome text not null check (outcome in ('ok','fallback','error'))
);
create index usage_ledger_learner_month on ai.usage_ledger (learner_id, at);

-- assessment
create table assessment.speech_assessments (
  id uuid primary key,
  attempt_id uuid not null,              -- intento xAPI que lo origina
  learner_id uuid not null,
  locale text not null check (locale in ('en-US','en-GB')),
  scripted boolean not null,
  status text not null check (status in ('pending','done','unavailable')),
  accuracy numeric(5,2), fluency numeric(5,2), completeness numeric(5,2),
  prosody numeric(5,2),                  -- siempre nulo si locale = 'en-GB'
  transcript text,
  words jsonb,                           -- errores y marcas por palabra
  audio_key text,                        -- Spaces; nulo tras la retención
  audio_delete_after timestamptz,
  provider text, provider_version text,
  created_at timestamptz not null default now(),
  check (locale = 'en-US' or prosody is null)
);

alter table learner.profiles add column speech_locale text not null default 'en-US'
  check (speech_locale in ('en-US','en-GB'));
```

Evento nuevo: `SpeechAssessed` (assessment → tutoring y analytics), con `attempt_id`, `status` y las puntuaciones.

## 8. Configuración

En local todo funciona con `AI_MODE=fake` y **sin claves** (ADR-031, ADR-037). Las claves reales solo existen en el servidor (P0-32) y nunca van al repositorio ni al Kanban.

| Variable | Local | Producción |
|---|---|---|
| `AI_MODE` | `fake` | `real` |
| `SPEECH_PRIMARY` / `SPEECH_FALLBACK` | `fake` / vacío | `azure` / `google` |
| `AZURE_SPEECH_KEY` | Vacía | Secreto del servidor |
| `AZURE_SPEECH_REGION` | Vacía | `eastus` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Vacía | Ruta al JSON de una cuenta de servicio con permisos solo de TTS y STT. Secreto del servidor |
| `ELEVENLABS_API_KEY` | Vacía | **No va en el servidor**: solo en el PC de quien genere contenido |
| `AI_VOICE_BUDGET_USD_PER_LEARNER` | `3` | `3` |
| `TTS_CACHE_BUCKET` | Vacía (caché en disco) | Bucket de Spaces |

- Con `AI_MODE=real` y una clave faltante, la app **no arranca** y dice cuál falta (validación con Zod al iniciar).
- Se puede probar Azure en local poniendo una clave propia en `.env` (nunca en `.env.example`).

## 9. Criterios de aceptación

```gherkin
Escenario: Prosodia solo en inglés americano
  Dado un estudiante con speech_locale "en-GB"
  Cuando entrega un long turn
  Entonces la evaluación tiene accuracy, fluency y completeness
  Y prosody queda vacío con el aviso de que lo comentará el tutor

Escenario: Fallback de TTS
  Dado que Azure devuelve 503 tres veces
  Cuando se pide el audio de una frase
  Entonces se sintetiza con Google
  Y el ledger registra outcome "fallback"

Escenario: Sin fallback para evaluar
  Dado que Azure no responde
  Cuando se evalúa una grabación
  Entonces la evaluación queda "pending" y el job se reintenta
  Y el estudiante ve "We're still processing your recording"

Escenario: Tope de voz
  Dado que un estudiante gastó el 100 % de su tope del mes
  Cuando abre un ejercicio de shadowing
  Entonces se le ofrece sin evaluación
  Pero su Speaking de la revisión semanal se sigue evaluando

Escenario: Caché de TTS
  Dado que la frase ya se sintetizó con la misma voz
  Cuando otro estudiante la pide
  Entonces se sirve desde la caché sin llamar al proveedor

Escenario: Retención del audio
  Dado una grabación entregada hace 91 días y ya revisada por el tutor
  Cuando corre el job nocturno
  Entonces se borra el audio y se conservan la transcripción y las puntuaciones
```

## 10. Fuentes consultadas (2026-12-22)

- Microsoft Learn: *Use pronunciation assessment* (prosodia solo en `en-US`).
- Microsoft Learn: *Data, privacy, and security for speech to text* (en tiempo real y en pronunciation assessment no se almacenan datos).
- Microsoft Q&A: *Pricing and usage of Pronunciation Assessment* (se cobra como STT estándar).
- Investigación de Dev en la tarjeta P0-27 (#59): precios de TTS de Azure, Google y ElevenLabs.
