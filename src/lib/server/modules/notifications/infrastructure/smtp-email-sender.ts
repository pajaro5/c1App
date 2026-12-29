/**
 * H-611 · envío SMTP de avisos por correo (N-L11), con la misma configuración
 * que Auth.js (`EMAIL_SERVER_HOST/PORT/USER/PASSWORD`, `EMAIL_FROM`).
 *
 * El módulo notifications es el único que manda correos de aviso; el llamador
 * decide qué plantilla y texto (N-L11 no lleva contenido de aprendizaje).
 * Sin configuración SMTP devuelve null y el aviso sigue por app/push.
 */
import nodemailer from 'nodemailer';
import type { EmailSender } from '../domain/reminder';

export function createSmtpEmailSender(env: NodeJS.ProcessEnv = process.env): EmailSender | null {
	const host = env.EMAIL_SERVER_HOST?.trim() ?? '';
	const port = Number(env.EMAIL_SERVER_PORT ?? '');
	const from = env.EMAIL_FROM?.trim() ?? '';
	if (!host || !Number.isFinite(port) || port <= 0 || !from) return null;
	const user = env.EMAIL_SERVER_USER?.trim() ?? '';
	const pass = env.EMAIL_SERVER_PASSWORD ?? '';
	const transport = nodemailer.createTransport({
		host,
		port,
		secure: port === 465,
		...(user ? { auth: { user, pass } } : {})
	});
	return {
		async send(input) {
			try {
				await transport.sendMail({
					from,
					to: input.to,
					subject: input.subject,
					text: input.text,
					html: input.html
				});
				return { ok: true };
			} catch {
				// Sin detalles de SMTP/destinatario en logs (sin PII).
				return { ok: false };
			}
		}
	};
}
