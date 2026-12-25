# Runbook · H-412 voz (Azure/Google/fake)

## Configuración

| Variable | Uso |
|---|---|
| `AI_MODE` | `fake` local/CI; `real` exige Azure (`AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`; la app no arranca si faltan) |
| `SPEECH_PRIMARY` | `fake` (local) / `azure` (producción) / `google` (solo pruebas de `assess`→unavailable) |
| `SPEECH_FALLBACK` | `google` (fallback de TTS/transcribe; **nunca** para `assess`) |
| `AZURE_SPEECH_TTS_ENDPOINT` / `AZURE_SPEECH_STT_ENDPOINT` | Override solo test/dev (HTTP falso) |
| `GOOGLE_TTS_ENDPOINT` / `GOOGLE_STT_ENDPOINT` / `GOOGLE_SPEECH_API_KEY` | Google; real pendiente de credenciales |
| `AI_VOICE_BUDGET_USD_PER_LEARNER` | Tope mensual por aprendiz (por defecto 3 USD; mes UTC) |
| `SPEECH_TIMEOUT_MS` / `SPEECH_ASSESS_TIMEOUT_MS` | 10 s / 60 s (override test) |
| `SPEECH_RETRY_BASE_MS` | Base de reintentos 0,5 s y 2 s (0 en tests) |
| `SPEECH_CIRCUIT_FAILS` / `_WINDOW_MS` / `_OPEN_MS` | 5 fallos / 5 min → 10 min con Google (TTS/transcribe) |
| `SPEECH_ASSESS_MAX_ATTEMPTS` | 5 fallos → DLQ (el assessment sigue `pending`) |
| `SPEECH_AUDIO_RETENTION_DAYS` | 90 días (por defecto) |

Las claves solo viven en `.env`/secrets del servidor; nunca en repo, logs, HTML, URL ni `__data.json`. El audio no va al LLM.

## Worker

```bash
pnpm worker                               # bucle: reminder, capture-card, writing-evaluation, speech.assess, speech.retention
pnpm worker -- --speech-assess --once     # 1 scan: pending (retry_count<5); máxima 1 intento por assessment
pnpm worker -- --speech-retention --once  # borra audio 90 d o con voice_recording revocado
pnpm worker -- --help
```

- `speech.assess`: cola + barrido cada 2 min; fallo persistente (5) deja el assessment **`pending`** con su audio y `retry_count=5` (DLQ visible en admin; `unavailable` solo por `audio_expired`/`AssessmentUnavailable`). `?/reprocess-speech`/retry resetea y reencola.
- `speech.retention`: cron horario; `pending` que pierde audio → `unavailable` + `failure_code='audio_expired'` + `SpeechAssessed` (scores null); `done` conserva transcripción/puntuaciones.
- Outbox `SpeechAssessed` (snake_case): `{assessment_id, attempt_id, learner_id, status, scores, locale}`; sin audio, transcripción ni palabras.

## Smoke real (manual, nunca CI)

```bash
pnpm voice:smoke   # AI_MODE=real + AZURE_SPEECH_KEY/REGION; salida JSON sin clave ni audio
```

Voces por defecto: `en-US-EmmaNeural` y `en-GB-HollieNeural` (Brian/Oliver quedan como alternativas de contenido; se pueden sobrescribir). Azure solo puntúa prosodia en `en-US`; en `en-GB` `prosody` es `null` y la UI muestra *"Prosody isn't scored for British English."*.

> **Smoke real (2026-12-25, content-dev):** `pnpm voice:smoke` → `{"ok":true,"provider":"azure","locale":"en-US","chars":66,"bytes":24768,"cached":false,"voice":"en-US-EmmaNeural"}`. El primer smoke usó `en-US-JennyNeural` (valor por defecto antiguo); auth lo alineó con el contrato a **Emma/Hollie** (decisión de auth, 2026-12-25), y este smoke lo confirma. Brian/Oliver siguen como alternativas. El smoke real nunca corre en CI y no imprime claves ni audio.

## Tope de voz y consentimiento

- Tope = gasto del mes UTC del aprendiz en `ai.usage_ledger` con `capability in ('tts','stt','assess')`; 80 % → aviso admin (`state='warning'`); 100 % → `exhausted`: TTS dinámico `{available:false,reason:'voice_budget'}`, shadowing `409 voice_budget`; **Speaking evaluado (`speaking_eval`) siempre se evalúa**.
- `voice_recording` (H-403) es obligatorio para assess/guardar audio: sin él → `403 voice_consent_required`; `llm_transfer` no aplica a voz. Retirarlo borra el audio en el job de retención (<24 h) y conserva transcripción/puntuaciones.

## Adaptadores y errores

- **Azure**: TTS REST (SSML, MP3 24 kHz), ASR/assess REST con `Pronunciation-Assessment` (HundredMark, Word); normalización 0–100; provenance `provider/model_or_voice/api_version/locale`.
- **Google**: TTS y STT REST; `assess` lanza `AssessmentUnavailable` (nunca inventa bandas).
- **Fake**: determinista (sin red, coste 0); usado por `AI_MODE=fake`/`SPEECH_PRIMARY=fake`.
- **ElevenLabs**: solo fuera de runtime (scripts de contenido); no recibe datos de estudiantes.
- Reintentos solo en 429/5xx/red; fallback Azure→Google solo TTS/transcribe; `assess` sin fallback.
