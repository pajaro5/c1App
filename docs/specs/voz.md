# Especificación: servicios de voz (TTS y ASR) · ADR-034

**Tarjetas:** P0-27 (#59), #119 · **Estado:** v1.1 (2026-12-25; H-412/task-108: contrato de adaptadores, gateway, acento y tope) · **Decisión de proveedor:** Pablo, 2026-12-22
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

- Se evalúan **inteligibilidad y prosodia**, no la fonética fina (D3). Las puntuaciones de Azure son **señales formativas**: alimentan el feedback y la revisión semanal del tutor IA, **no** son bandas de examen. La banda de *Pronunciation* de Speaking la pone el evaluador con rúbrica y la confirma el tutor.
- **Prosodia solo en inglés americano** **[Pablo]**. Azure solo la ofrece en `en-US`.
  - Si el estudiante habla en `en-US`, se piden `accuracy`, `fluency`, `completeness` y `prosody`.
  - Si habla en `en-GB`, se piden `accuracy`, `fluency` y `completeness`. `prosody_score` queda **nulo** y la pantalla dice *"Prosody isn't scored for British English."* (ADR-041: no hay tutor que la comente).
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
| Shadowing (CU-13, R5 · H-806) | En la sesión, tras grabar | `SpeechRecognizer.assess` con guion | Síncrono, objetivo < 3 s p95 para clips ≤ 15 s; el clip C-15 se reproduce pregrabado |
| Compañero IA y club de lectura (H-803/H-805, R5) | Por turno | `SpeechRecognizer.transcribe` síncrono + `SpeechSynthesizer` para la respuesta (caché) | Transcripción síncrona con estado visible; respuesta ≤300 caracteres con TTS en caché privada; audio del aprendiz en H-412 |
| Speaking: long turn y Part 4 (H-403, CU-16) | Al entregar | `transcribe` + `assess` sin guion | **Asíncrono** en el worker (job `speech.assess`), objetivo < 20 s p95 para 1 min. El estudiante ve *"Your feedback is on its way"* y recibe un aviso dentro de la app al terminar |
| Evaluación oral de la conversación (H-804, R5) | Al cerrar Part 4 | **Sin llamada de voz nueva**: solo transcripciones de H-803; H-804 no llama a `assess` | LLM para criterios; **PRON `Not measured yet` en v1** (sin banda ni métricas); sin banda global ni estimación |

**Audio de C-02:** se queda el generado con Edge TTS **[Pablo]**. Pablo aceptó el riesgo, que es leve: Edge TTS no es un servicio con contrato. Si algún día se cambia el guion o se quiere cerrar ese riesgo, se regenera con Azure con las mismas voces (`en-US-BrianNeural`, `en-US-EmmaNeural`, `en-GB-OliverNeural`, `en-GB-HollieNeural`). Edge TTS no se usa para contenido nuevo.

## 5. Privacidad, DPA y retención

- **DPA:** Azure se contrata bajo los Microsoft Product Terms y el DPA de Microsoft. Google Cloud, bajo el Cloud Data Processing Addendum. ElevenLabs no recibe datos de estudiantes (solo guiones del banco).
- **Qué guarda Azure:** en reconocimiento en tiempo real y *pronunciation assessment*, Microsoft declara que no almacena el audio ni el texto (se procesa en memoria). No se usa transcripción por lotes, que sí guardaría archivos. No se activa el registro de audio del recurso (*logging*). Por eso solo se usa reconocimiento en tiempo real, nunca la API por lotes **[Pablo]**.
- **Región:** un recurso de Azure Speech en **East US** (tiene todas las funciones de evaluación y voces HD) **[Pablo]**. Se anota en el registro de tratamiento del piloto (P0-32).
- **Consentimiento:** no se graba sin el consentimiento de voz (H-403). El consentimiento se puede retirar. Al retirarlo se borra el audio guardado.
- **Retención en la app** **[Pablo]**:
  - Audio crudo en Spaces: **90 días** desde la entrega. Luego se borra con un job nocturno.
  - Transcripción, puntuaciones y errores por palabra: mientras exista la cuenta (son evidencia de progreso). Entran en la exportación y el borrado de datos (R3).
  - Clips de shadowing (H-806): el audio del aprendiz se envía a H-412 para el `assess` y sigue la retención de **90 días** de Spaces; H-806 **no** guarda copia de audio en sus tablas, solo `speech_assessment_id`/métricas. Revocar `voice_recording` borra el audio en <24 h; las puntuaciones/errores por palabra se conservan como evidencia mientras exista la cuenta.
  - Conversaciones H-803/H-805: audio crudo en H-412 (90 días); transcripciones, respuestas y turnos se conservan como evidencia mientras exista la cuenta y entran en H-608; el audio no se guarda en las tablas de conversación.
  - Caché de TTS: no tiene datos personales (frases del contenido). Se conserva mientras se use. **Excepción H-803/H-805:** las respuestas del compañero pueden contener texto de la conversación; su audio se cachea en un espacio **privado por aprendiz**, con la clave `sha256(texto + voz + formato + locale)`, y se borra con H-608/expiración; no se comparte entre cuentas ni se mezcla con la caché pública de frases de contenido.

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

- **Tope de voz:** USD 3 por estudiante y mes, configurable (`AI_VOICE_BUDGET_USD_PER_LEARNER`). Al 80 % se avisa al admin. Al 100 % se pausa el **shadowing**, el **compañero IA/club de lectura (H-803/H-805)** y el TTS dinámico (se muestra el texto). **Speaking evaluado nunca se bloquea**: es evidencia para el plan. H-803/H-805 **no empiezan** con el presupuesto agotado y, si se agota a mitad, cierran, conservan los turnos y **no puntúan** (H-804 no se genera); H-806 no graba/assess con `exhausted` y explica el motivo. H-804 no añade llamadas de voz: usa transcripciones/métricas ya existentes.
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

Evento nuevo: `SpeechAssessed` (assessment → coaching y analytics), con `attempt_id`, `status` y las puntuaciones.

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
  Y prosody queda vacío con el aviso de que no se puntúa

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
  Dado una grabación entregada hace 91 días
  Cuando corre el job nocturno
  Entonces se borra el audio y se conservan la transcripción y las puntuaciones
```

## 10. Fuentes consultadas (2026-12-22)

- Microsoft Learn: *Use pronunciation assessment* (prosodia solo en `en-US`).
- Microsoft Learn: *Data, privacy, and security for speech to text* (en tiempo real y en pronunciation assessment no se almacenan datos).
- Microsoft Q&A: *Pricing and usage of Pronunciation Assessment* (se cobra como STT estándar).

## 11. Contrato H-412 · adaptadores, gateway, acento y tope (docs-v0.8.51)

> **Alcance.** H-412 entrega puertos/adaptadores de voz, gateway (presupuesto, ledger, reintentos, fallback, cortacircuitos), `assessment.speech_assessments`, `speech.assess`/`speech.retention`, APIs `/api/v1/voice/*`, selector de acento en Account y bloque de voz en `/admin`. **No** entrega UI de Speaking/grabación/shadowing (H-403/CU-13/CU-43): H-412 **no graba**; el audio lo aporta quien use la API (H-403/CU-13). H-210 `/media` y C-02 (Edge) intactos; H-410/LLM intacto; H-411 no se toca (solo errata H-613).

### 11.1 Adaptadores y normalización

- `SpeechSynthesizer.synthesize({text, voice?, locale?, format?}) → {audio, chars, provider, voice, locale, apiVersion}`: **Azure** principal, **Google** fallback de TTS, **fake** determinista; **ElevenLabs** solo scripts offline (no en servidor). Voces: `en-US` = `en-US-EmmaNeural`; `en-GB` = `en-GB-HollieNeural`. Caché de TTS por `sha256(texto|voz|formato|locale)` en Spaces/disco; **solo frases de contenido/UI**, nunca texto privado del alumno; cache hit no llama al proveedor y se registra `cached=true` (coste 0).
- `SpeechRecognizer.transcribe(audio, locale) → {text, words[{w,start_ms,end_ms,confidence}], provider,...}`: **Azure** principal, **Google** fallback, **fake**; `assess(audio,{locale,referenceText?,scripted}) → {accuracy,fluency,completeness,prosody?,prosodyScored,words,provider,...}`: **solo Azure** (fake determinista en tests); Google `assess` lanza **`AssessmentUnavailable`** y nunca inventa puntuaciones.
- Normalización 0–100 en adaptadores; cada resultado guarda `provider`, `model_or_voice`, `api_version`, `locale`. **Prosodia solo en-US:** con `speech_locale='en-US'` se piden accuracy/fluency/completeness/prosody; con `en-GB` se piden las tres primeras, **`prosody=null`**, `prosodyScored:false`, `prosodyNotice="Prosody isn't scored for British English."` (en-GB nunca envía prosodia al proveedor).
- `SPEECH_PRIMARY`/`SPEECH_FALLBACK` (`azure`/`google`/`fake`; local `fake`/vacío; prod `azure`/`google`); claves solo en servidor (`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `GOOGLE_APPLICATION_CREDENTIALS`, ElevenLabs solo PC de contenido); `AI_MODE=real` valida al arrancar y falla si falta la clave del primario. Google sin clave → real pendiente; ElevenLabs sin clave → scripts pendientes; **nunca** claves en HTML/`__data.json`/logs/URL.

### 11.2 Gateway: reintentos, fallback, cortacircuitos y ledger

- Timeout **10 s** por llamada síncrona (TTS/transcribe) y **60 s** por assessment asíncrono (1 min). **2 reintentos** exponenciales (0,5 s y 2 s) solo en 429/5xx/red; 4xx de datos no se reintenta. Fallback **solo TTS/transcribe** a Google (`outcome='fallback'`). **`assess` sin fallback:** Azure no responde/error → assessment **`pending`**, job `speech.assess` con **5 reintentos** (backoff de `api-eventos.md`) → cola de errores/DLQ + aviso admin + reproceso; **el audio ya subido no se pierde**.
- **Cortacircuitos:** 5 fallos seguidos de Azure en 5 min → Google para TTS/transcribe 10 min y aviso admin una vez; el primario se reintenta al abrir; `assess` no usa el cortacircuitos de Google.
- `ai.usage_ledger` (H-410, **extensión H-412** si falta alguna columna; incluye `provider='fake'` para tests y amplía el check): cada llamada de voz escribe `provider` (`azure|google|elevenlabs|fake`), `capability` (`tts|stt|assess`), `units` (chars/seconds), `unit`, `cost_usd` con `price_version` (p. ej. `speech-pricing-2026-12-22`), `cached`, `outcome` (`ok|fallback|error`), `learner_id` (nulo en contenido/scripts); sin texto/audio/PII. El gasto de contenido/scripts no cuenta contra el tope del alumno.
- **Tope mensual:** `AI_VOICE_BUDGET_USD_PER_LEARNER` (defecto **3**), mes calendario **UTC**; suma de voz (`tts`/`stt`/`assess`) del alumno en el mes. Estados: `<80 %` `ok`; `≥80 % <100 %` `warning` (aviso al admin **una vez**); `≥100 %` `exhausted` (aviso admin y pausa): **shadowing** se ofrece **sin evaluación** (su `assess` devuelve `voice_budget`; no se sube audio) y **TTS dinámico** se pausa (se muestra texto); **Speaking evaluado sigue siempre**, aunque supere el tope (se registra en ledger y avisa al admin). `GET /api/v1/voice/status` y `getVoiceBudgetState`/`getSpeechCapabilities` exponen `{budget:{limitUsd,spentUsd,percent,state},capabilities:{ttsDynamic,shadowing,speakingAssessment:true}}`; TTS desde caché también se pausa en `exhausted` (decisión simple); audio de contenido/C-02 no se afecta.
- **Consentimientos:** `voice_recording` (H-306) es obligatorio para subir/guardar audio y para `assess`; sin él `403 {error:'voice_consent_required'}` y no se sube/evalúa. **`llm_transfer` no aplica a voz** (Azure/Google bajo DPA; **el audio nunca va al LLM**). Revocar `voice_recording` borra el audio guardado en **<24 h** (`speech.retention`/cleanup); se conservan transcripción y puntuaciones; clips de shadowing **no se guardan**.
- **Retención:** audio crudo en Spaces **90 días** (`audio_delete_after`); `speech.retention` lo borra y conserva transcripción/puntuaciones; si un assessment `pending` pierde el audio por retención → `unavailable` (`audio_expired`), sin inventar. Caché TTS sin PII se conserva mientras se use.

### 11.3 Datos, API, worker y admin

- **Migración `0022`:** crea `assessment.speech_assessments` (`id`, `attempt_id` UUID del cliente, `learner_id`, `locale`, `scripted`, `context 'speaking_eval'|'shadowing'`, `status 'pending'|'done'|'unavailable'`, `accuracy/fluency/completeness`, `prosody` con check `locale='en-US' or prosody is null`, `transcript`, `words`, `audio_key`, `audio_delete_after`, `provider`, `provider_version`, `failure_code`, `retry_count`, **`reference_text text null`**, `created_at`, `updated_at`; una assessment por `attempt_id`; **check `(scripted and reference_text is not null) or (not scripted and reference_text is null)`**; `scripted=true` exige y guarda `reference_text`, y el worker lo pasa a `assess`). **Extiende `ai.usage_ledger`** si H-410 no trae `capability/units/unit/price_version/cached/outcome`; `speech_locale` ya existe (sin migración); 0019–0021 intactas. **`SpeechAssessed`** (outbox, assessment→coaching/analytics) **en `done` y `unavailable`**, payload **snake_case exacto** `{assessment_id, attempt_id, learner_id, status, scores, locale}` (`scores` = `{accuracy,fluency,completeness,prosody}` o `null` en unavailable), sin audio/transcripción; se emite una vez por transición a `done`/`unavailable` (incluida la retención `audio_expired`).
- **API (auth, dueño; 404 a ajeno):** `GET /api/v1/voice/status`; `POST /api/v1/voice/tts` `{text (≤300, frase de contenido/UI), format?}` → `{available:true,audioUrl,cached,voice,locale,provider}` o `{available:false,reason:'voice_budget'|'tts_unavailable'}`. **`POST /api/v1/voice/assessments`** multipart: `audio`, `attemptId` (UUID cliente), `scripted` (`true|false`, **obligatorio**), `context` (**obligatorio**: `speaking_eval`|`shadowing`; nunca `'speaking'` ni default silencioso; ausente/inválido → 400 `invalid_context`), `referenceText` (obligatorio si `scripted=true`; null/ausente si `false`; si falta con `scripted=true` → 400 `reference_text_required`); **`locale` no se envía: se toma de `learner.profiles.speech_locale` al entregar**. Respuesta **202 exacta `{assessmentId, status:'pending'}`** (sin `view`; el detalle se consulta con GET). A 100 % y `context='shadowing'` → **409 `{error:'voice_budget'}`**; `context='speaking_eval'` → 202 aunque supere el tope. `GET /api/v1/voice/assessments/{id}` → `{id, attemptId, context, scripted, locale, referenceText? (solo scripted), status, scores:{accuracy,fluency,completeness,prosody}, prosodyScored, prosodyNotice, transcript?, words?, provider, providerVersion, retryable, failureCode?}` (transcript al `done`); `POST /api/v1/voice/assessments/{id}/retry` (dueño o admin; solo pending/unavailable con audio; idempotente). `attemptId` es UUID del cliente; H-412 **no crea** `learner.attempts` (lo hará H-403/CU-13).
- **Worker:** `pnpm worker -- --speech-assess --once` = **un scan; como máximo un intento por job due** (pg-boss aplica backoff entre scans; **5 scans/intentos fallidos → DLQ**), no un bucle de 5 dentro de un scan; `pnpm worker -- --speech-retention --once` (borra audio vencido/revocado; **si un `pending` pierde el audio lo marca `unavailable` con `failure_code='audio_expired'` y emite `SpeechAssessed`**); load/acciones nunca llaman al proveedor. **DLQ ≠ `unavailable`:** un fallo transitorio persistente deja la assessment **`pending`** con el job en DLQ (`data-voice-dlq="true"` en admin) y audio conservado; `unavailable` es para `audio_expired` o `AssessmentUnavailable` (p. ej. Google sin assess / proveedor sin capacidad), no para reintentos. Admin `#admin-voice-pending` incluye pendientes (con `data-voice-dlq="true"` si el job está en DLQ) y `?/reprocess-speech` (`assessmentId`) los reencola idempotente; audit sin audio/texto/PII.
- **UI mínima:** Account, sección **Voice** `#account-voice` con **form propio `action="?/goals"`** y campo `speechLocale` (el action acepta actualización parcial: solo `speechLocale` → actualiza solo el locale; goals+speechLocale → ambos; **no** existe `?/speech-locale`). Fieldset "Variety of English"; radios `name="speechLocale"` `en-US` "American English"/`en-GB` "British English"; helper exacto **"Prosody isn't scored for British English."**; `#voice-locale-save`; **`#voice-locale-status`** (`role=status`, "Saved."); **`#voice-locale-error`** ("We couldn't save your preference. Try again."); `data-speech-locale`; sin romper la goals form, H-233 ni H-306b. `/admin` `#admin-voice-usage`: gasto mensual por proveedor/tipo, `data-voice-spend`, avisos 80/100 (`data-voice-state="warning|exhausted"`), pendientes `#admin-voice-pending` + `[data-voice-pending]` + `#admin-voice-retry-{assessmentId}`, acción **`?/reprocess-speech`** (`assessmentId`), `#admin-voice-status`; sin audio/transcripción. **No** hay pantalla propia de Speaking/pending/retry/tope en H-412: H-403 mostrará "Your feedback is on its way"/"We're still processing your recording. We'll let you know." y consumirá la API/estado; shadowing (R5) mostrará el texto sin evaluación al agotarse.
- **QA/e2e y harness:** (a) **fake**: `AI_MODE=fake`, `SPEECH_PRIMARY=fake`, `SPEECH_FALLBACK=''`; Account `#account-voice`/`?/goals`; `/admin` `#admin-voice-usage`; API TTS/assess con audio fixture + worker `--speech-assess --once`; retención `--speech-retention --once`. (b) **HTTP falso** (solo test/dev, nunca prod): los adaptadores aceptan **`AZURE_SPEECH_TTS_ENDPOINT`**, **`AZURE_SPEECH_STT_ENDPOINT`**, **`GOOGLE_TTS_ENDPOINT`**, **`GOOGLE_STT_ENDPOINT`** y **`GOOGLE_SPEECH_API_KEY`** (vacíos = endpoints oficiales; claves dummy en el harness); con `SPEECH_PRIMARY=azure`, `SPEECH_FALLBACK=google` y esos endpoints apuntando a un servidor HTTP falso local (API de Azure/Google simulada) se cubren fallback TTS/transcribe, `assess` sin fallback→pending, 5 reintentos→DLQ, cortacircuitos, Google-assess→`unavailable`, timeouts y errores transitorios/4xx; el worker usa el mismo env. QA puede levantar el harness (webServer + worker con ese env) o cubrirlo en integración auth; el smoke Azure real es manual (`SPEECH_PRIMARY=azure` + clave real en `.env`, **sin** override de endpoint; `pnpm voice:smoke` opcional, no CI; nunca imprimir claves). (c) **Consentimiento**: H-412 no crea UI; QA inserta/revoca en `identity.consents` una fila `kind='voice_recording'` activa (`revoked_at` null; `document_version='voice-recording-v1'`, la de H-403; H-412 solo exige consentimiento activo). `GET /api/v1/voice/status` incluye `voiceConsent:boolean`; sin consentimiento `assess` → `403 {error:'voice_consent_required'}`; revocar (`revoked_at`) y `--speech-retention --once` borra audio <24 h y conserva transcripción/puntuaciones. (d) **Tope**: QA siembra en `ai.usage_ledger` filas de voz del alumno del mes UTC (`provider='azure'`, `capability in ('tts','stt','assess')`, `cost_usd` 2.4/3.0) o ajusta `AI_VOICE_BUDGET_USD_PER_LEARNER`; el cálculo suma solo esas capabilities del alumno en el mes UTC (cualquier provider de voz; contenido/scripts con `learner_id` null no cuenta). `GET /api/v1/voice/status` devuelve exactamente `{speechLocale, voiceConsent, budget:{limitUsd,spentUsd,percent,state}, capabilities:{ttsDynamic,shadowing,speakingAssessment:true}, prosodyScored, prosodyNotice}`; `warning`/`exhausted` se **derivan** del ledger (no hay email; admin `#admin-voice-usage` muestra `data-voice-state="warning|exhausted"` y `data-voice-spend`, sin persistir aviso); en `exhausted` `POST /api/v1/voice/tts` → `{available:false,reason:'voice_budget'}` **también con caché**, `assess` shadowing → `409 {error:'voice_budget'}`, `speaking_eval` → `202` aunque supere el tope. (e) **Retención/DLQ**: QA pone `audio_delete_after` en el pasado (o revoca consentimiento) y corre `--speech-retention --once`: `audio_key=null`, audio borrado, transcripción/puntuaciones conservadas; si un `pending` pierde el audio → `status='unavailable'`, `failure_code='audio_expired'`; DLQ: fallo Azure persistente con HTTP falso → 5 scans/intentos, assessment **`pending`** (job en DLQ, admin `[data-voice-pending]` con `data-voice-dlq="true"`), audio conservado, aviso admin + `?/reprocess-speech`; `unavailable` solo por `audio_expired` o `AssessmentUnavailable`; `SpeechAssessed` outbox **snake_case exacto** en `done` y `unavailable` (`{assessment_id,attempt_id,learner_id,status,scores,locale}`, `scores` null en unavailable), sin audio/transcripción; retención que borra audio de un `pending` → `unavailable` `audio_expired` + evento. (f) Azure real smoke manual; Google/ElevenLabs real pendientes; content sin cambios (validate 80), C-04 Speaking ya cubierto por H-410; `speech_locale` no altera `speaking-v1`.
- **H-411 errata:** donde `evaluacion.md` §12/H-411 decían "H-413" debe leerse **H-613** (I disagree, R3); H-411 no muestra botón ni crea `challenges`.
- Investigación de Dev en la tarjeta P0-27 (#59): precios de TTS de Azure, Google y ElevenLabs.
