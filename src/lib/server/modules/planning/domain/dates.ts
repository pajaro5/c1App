/**
 * Fechas locales de planning (H-108). Copia local de la lógica de
 * `learner/domain/dates.ts`: el dominio no importa otro dominio (H-002).
 */

/** Fecha ISO 'YYYY-MM-DD' en la zona horaria del aprendiz (por defecto Bogotá). */
export function localDateInTimezone(date: Date, timeZone: string = 'America/Bogota'): string {
	try {
		const formatter = new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		});
		const parts = formatter.formatToParts(date);
		const year = parts.find((part) => part.type === 'year')?.value;
		const month = parts.find((part) => part.type === 'month')?.value;
		const day = parts.find((part) => part.type === 'day')?.value;
		if (year && month && day) return `${year}-${month}-${day}`;
	} catch {
		// Zona inválida: cae a UTC.
	}
	return date.toISOString().slice(0, 10);
}

export function isValidTimezone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
		return true;
	} catch {
		return false;
	}
}

export function isValidIsoDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const [year, month, day] = value.split('-').map(Number) as [number, number, number];
	const date = new Date(Date.UTC(year, month - 1, day));
	return (
		date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
	);
}
