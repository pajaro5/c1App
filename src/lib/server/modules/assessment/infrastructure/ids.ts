import { randomBytes } from 'node:crypto';

/**
 * UUID v7 (ordenable por tiempo) generado en la app, como pide arquitectura §7.
 * Se copia el patrón de identity (H-002: assessment no importa la
 * infrastructure de otro módulo). 48 bits de timestamp Unix en ms + 74 bits
 * aleatorios; versión 7 y variante RFC.
 */
export function uuidv7(now: Date = new Date()): string {
	const bytes = randomBytes(16);
	const timestamp = BigInt(now.getTime());
	bytes[0] = Number((timestamp >> 40n) & 0xffn);
	bytes[1] = Number((timestamp >> 32n) & 0xffn);
	bytes[2] = Number((timestamp >> 24n) & 0xffn);
	bytes[3] = Number((timestamp >> 16n) & 0xffn);
	bytes[4] = Number((timestamp >> 8n) & 0xffn);
	bytes[5] = Number(timestamp & 0xffn);
	bytes[6] = (bytes[6] & 0x0f) | 0x70;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString('hex');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
