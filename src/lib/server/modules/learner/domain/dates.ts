/**
 * Fechas locales del aprendiz (RN-61; modelo-datos §1). Dominio puro: solo
 * usa `Intl` y aritmética de fechas, sin dependencias externas.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'YYYY-MM-DD' del instante `date` en la zona IANA `timeZone` (por defecto America/Bogota). */
export function localDateInTimezone(date: Date, timeZone: string = 'America/Bogota'): string {
	try {
		const formatter = new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		});
		const formatted = formatter.format(date);
		if (ISO_DATE.test(formatted)) return formatted;
	} catch {
		// Zona inválida: se cae a UTC (no debería pasar; la zona se valida al guardar).
	}
	return date.toISOString().slice(0, 10);
}

/** Valida una fecha de calendario real en formato 'YYYY-MM-DD' (rechaza 2026-02-30). */
export function isValidIsoDate(value: string): boolean {
	const match = ISO_DATE.exec(value);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const candidate = new Date(Date.UTC(year, month - 1, day));
	return (
		candidate.getUTCFullYear() === year &&
		candidate.getUTCMonth() === month - 1 &&
		candidate.getUTCDate() === day
	);
}

/** Suma meses a una fecha 'YYYY-MM-DD'; si el día no existe en el mes destino, usa el último día. */
export function addMonthsToDate(isoDate: string, months: number): string {
	if (!isValidIsoDate(isoDate)) throw new Error('Fecha ISO inválida');
	const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
	const targetIndex = year * 12 + (month - 1) + months;
	const targetYear = Math.floor(targetIndex / 12);
	const targetMonthIndex = ((targetIndex % 12) + 12) % 12;
	const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
	const targetDay = Math.min(day, daysInTargetMonth);
	const mm = String(targetMonthIndex + 1).padStart(2, '0');
	const dd = String(targetDay).padStart(2, '0');
	return `${String(targetYear).padStart(4, '0')}-${mm}-${dd}`;
}

/**
 * Horizonte del plan (RN-48): si hay fecha de examen, manda la fecha; si no
 * ("I don't have a date yet"), hoy local + `horizonMonths` (12 por defecto).
 */
export function planHorizonEnd(input: {
	examDate: string | null;
	horizonMonths: number;
	today: string;
}): string {
	if (input.examDate) return input.examDate;
	return addMonthsToDate(input.today, input.horizonMonths);
}

/** ¿La zona IANA es válida para `Intl`? */
export function isValidTimezone(timeZone: string): boolean {
	if (!timeZone) return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
		return true;
	} catch {
		return false;
	}
}
