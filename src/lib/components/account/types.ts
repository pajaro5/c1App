/**
 * H-208 · Preferencias del recordatorio diario (N-L1) en `/account`.
 *
 * Contrato con `src/routes/account/+page.server.ts` (auth-dev):
 * load → `reminder` { pushEnabled, reminderLocalTime, quietFrom, quietTo,
 * weeklyReviewEmail, vapidPublicKey, timezone } | null (solo learner con
 * perfil; null en admin/tutor y tras el reset #190).
 * ?/reminder → guarda hora/silencio (303 `/account?reminder=1`; fallo
 * `{ reminderError, values }`); ?/push → activa/desactiva suscripción
 * (303 `/account?push=on|off`; fallo `{ pushError }`).
 */

export interface ReminderData {
  pushEnabled?: boolean;
  /** 'HH:MM' 24h; por defecto 19:00. */
  reminderLocalTime?: string | null;
  /** 'HH:MM' 24h; por defecto 21:30. */
  quietFrom?: string | null;
  /** 'HH:MM' 24h; por defecto 08:00. */
  quietTo?: string | null;
  weeklyReviewEmail?: boolean;
  /** Clave pública VAPID (base64url) para `applicationServerKey`; nunca la privada. */
  vapidPublicKey?: string | null;
  /** Zona horaria del perfil (p. ej. America/Bogota), para el hint de horas locales. */
  timezone?: string | null;
}

export interface ReminderValues {
  reminderLocalTime?: string;
  quietFrom?: string;
  quietTo?: string;
}
