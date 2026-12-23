/**
 * Código de 6 dígitos y envío del correo de inicio de sesión (RN-57, RN-60,
 * arquitectura §10.1.1). En local el SMTP es Mailpit (localhost:1025); no hay
 * atajos de inicio de sesión: el correo es el único canal.
 */
import { randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import { SIGN_IN_CODE_LENGTH, SIGN_IN_TOKEN_TTL_MINUTES } from '../modules/identity/domain/identity';
import type { AuthEnv } from './env';

/** Código numérico de 6 dígitos con aleatoriedad criptográfica (el mismo que usa Auth.js como token). */
export function generateSignInCode(): string {
	const max = 10 ** SIGN_IN_CODE_LENGTH;
	return randomInt(0, max).toString().padStart(SIGN_IN_CODE_LENGTH, '0');
}

export interface SignInEmailParams {
	identifier: string;
	url: string;
	token: string;
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

/**
 * Cuerpo del correo: enlace (para el navegador) y código de 6 dígitos (para la
 * PWA instalada, CU-01 4b). No incluye el correo del destinatario ni datos
 * personales (la dirección solo va en el sobre `to`).
 */
export function buildSignInEmail(input: {
	url: string;
	token: string;
	host: string;
}): { subject: string; text: string; html: string } {
	const { url, token, host } = input;
	const subject = `Your C1 Advanced sign-in code`;
	const text = [
		`Sign in to ${host}`,
		'',
		`Your 6-digit code: ${token}`,
		'',
		`Or open this link: ${url}`,
		'',
		`The code and the link work once and expire in ${SIGN_IN_TOKEN_TTL_MINUTES} minutes.`,
		"If you didn't ask for this email, you can ignore it."
	].join('\n');
	const safeUrl = escapeHtml(url);
	const safeHost = escapeHtml(host);
	const safeToken = escapeHtml(token);
	const html = `<div style="font-family: system-ui, -apple-system, sans-serif; line-height: 1.5; color: #16181D;">
  <p>Sign in to <strong>${safeHost}</strong></p>
  <p>Your 6-digit code: <strong style="font-size: 24px; letter-spacing: 4px;">${safeToken}</strong></p>
  <p><a href="${safeUrl}">Open the sign-in link</a></p>
  <p>The code and the link work once and expire in ${SIGN_IN_TOKEN_TTL_MINUTES} minutes.</p>
  <p>If you didn't ask for this email, you can ignore it.</p>
</div>`;
	return { subject, text, html };
}

/** `sendVerificationRequest` del proveedor de email de Auth.js, contra el SMTP configurado. */
export function createSendVerificationRequest(env: AuthEnv) {
	return async (params: SignInEmailParams): Promise<void> => {
		const host = new URL(params.url).host;
		const { subject, text, html } = buildSignInEmail({
			url: params.url,
			token: params.token,
			host
		});
		const transport = nodemailer.createTransport({
			host: env.emailServerHost,
			port: env.emailServerPort,
			secure: env.emailServerPort === 465,
			...(env.emailServerUser
				? { auth: { user: env.emailServerUser, pass: env.emailServerPassword ?? '' } }
				: {})
		});
		try {
			const result = await transport.sendMail({
				to: params.identifier,
				from: env.emailFrom,
				subject,
				text,
				html
			});
			const failed = [...(result.rejected ?? []), ...(result.pending ?? [])].filter(Boolean);
			if (failed.length > 0) throw new Error('El correo de inicio de sesión fue rechazado');
		} finally {
			transport.close();
		}
	};
}
