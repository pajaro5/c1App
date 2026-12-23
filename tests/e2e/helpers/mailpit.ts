/**
 * Cliente mínimo de la API HTTP de Mailpit (sin dependencias).
 *
 * Se usa en los e2e de SignIn para leer el enlace mágico y el código de 6
 * dígitos del correo real. Mailpit escucha en localhost:8025 (docker compose
 * de desarrollo) sin autenticación. `MAILPIT_URL` permite apuntar a otro.
 */

export interface MailpitAddress {
  Name?: string;
  Address: string;
}

export interface MailpitSummary {
  ID: string;
  Subject?: string;
  Created?: string;
  To?: MailpitAddress[];
}

export interface MailpitMessage extends MailpitSummary {
  Text?: string;
  HTML?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function mailpitUrl(): string {
  return (process.env.MAILPIT_URL ?? 'http://localhost:8025').replace(/\/+$/, '');
}

async function mailpitGet<T>(pathname: string): Promise<T> {
  const url = `${mailpitUrl()}${pathname}`;
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(
      `No se pudo conectar con Mailpit en ${mailpitUrl()}. ¿Está levantado (docker compose -f docker-compose.dev.yml up -d)? (${String(error)})`,
    );
  }
  if (!response.ok) {
    throw new Error(`Mailpit respondió ${response.status} en ${pathname}`);
  }
  return (await response.json()) as T;
}

/**
 * Mensajes dirigidos a un correo, del más nuevo al más antiguo.
 * `/api/v1/messages` devuelve resúmenes (sin cuerpo); el cuerpo se pide con
 * `getMessage(ID)`.
 */
export async function listMessagesTo(email: string): Promise<MailpitSummary[]> {
  const target = email.toLowerCase();
  const data = await mailpitGet<{ messages?: MailpitSummary[] }>('/api/v1/messages?limit=500');
  return (data.messages ?? [])
    .filter((message) => (message.To ?? []).some((to) => to.Address.toLowerCase() === target))
    .sort((a, b) => Date.parse(b.Created ?? '') - Date.parse(a.Created ?? ''));
}

export async function getMessage(id: string): Promise<MailpitMessage> {
  return mailpitGet<MailpitMessage>(`/api/v1/message/${encodeURIComponent(id)}`);
}

/** IDs de los correos que ya había para ese destinatario antes de pedir uno nuevo. */
export async function knownMessageIds(email: string): Promise<Set<string>> {
  return new Set((await listMessagesTo(email)).map((message) => message.ID));
}

/**
 * Espera a que llegue un correo nuevo para `email` (ID que no está en `known`)
 * y devuelve su resumen. Sondea Mailpit hasta `timeoutMs`.
 */
export async function waitForNewMessageTo(
  email: string,
  known: Set<string>,
  timeoutMs = 20_000,
): Promise<MailpitSummary> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const fresh = (await listMessagesTo(email)).find((message) => !known.has(message.ID));
    if (fresh) return fresh;
    await sleep(300);
  }
  throw new Error(
    `No llegó ningún correo nuevo a ${email} en ${timeoutMs} ms. Revisa Mailpit (${mailpitUrl()}) y que el SMTP local sea localhost:1025.`,
  );
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/gi, '/');
}

function messageText(message: MailpitMessage): string {
  return decodeEntities(`${message.Text ?? ''}\n${message.HTML ?? ''}`);
}

/**
 * Extrae el enlace mágico del cuerpo del correo. Si el correo trae una URL
 * relativa, la resuelve contra `baseUrl`.
 */
export function extractMagicLink(message: MailpitMessage, baseUrl: string): string {
  const text = messageText(message);
  const match = text.match(
    /(?:https?:\/\/[^\s"'<>()]+)?\/auth\/callback\/email\?[^\s"'<>()]+/i,
  );
  if (!match) {
    throw new Error('El correo no contiene un enlace /auth/callback/email?…');
  }
  const link = match[0].replace(/[.,;]+$/, '');
  return new URL(link, baseUrl).toString();
}

/**
 * Extrae el código de 6 dígitos del correo. Primero busca una mención a
 * "code" cerca de un número de 6 dígitos; si no, el primer número de 6 dígitos.
 */
export function extractCode(message: MailpitMessage): string {
  const text = messageText(message);
  const contextual = text.match(/(?:code|code is|sign-in code)[^0-9]{0,80}?(\d{6})(?!\d)/i);
  if (contextual) return contextual[1];
  const any = text.match(/(?<!\d)(\d{6})(?!\d)/);
  if (any) return any[1];
  throw new Error('El correo no contiene un código de 6 dígitos');
}
