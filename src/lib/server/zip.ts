/**
 * H-608 · Escritor ZIP mínimo (método store, sin compresión ni dependencias)
 * para la exportación de datos (privacidad.md §4). Los nombres van en UTF-8 y
 * con separador `/`; el contenido de cada fichero es un Buffer o string.
 *
 * Formato: local file header (0x04034b50) + datos + central directory
 * (0x02014b50) + end of central directory (0x06054b50). Sin ZIP64: el tamaño
 * de una exportación personal queda muy por debajo de 4 GiB.
 */

export interface ZipEntry {
	name: string;
	data: Buffer | string;
	/** Fecha de modificación (por defecto, la fecha indicada en `buildZip`). */
	mtime?: Date;
}

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
	if (crcTable) return crcTable;
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[n] = c >>> 0;
	}
	crcTable = table;
	return table;
}

export function crc32(data: Buffer): number {
	const table = getCrcTable();
	let crc = 0xffffffff;
	for (const byte of data) {
		crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
	const year = Math.max(1980, date.getUTCFullYear());
	const month = date.getUTCMonth() + 1;
	const day = date.getUTCDate();
	const hours = date.getUTCHours();
	const minutes = date.getUTCMinutes();
	const seconds = Math.floor(date.getUTCSeconds() / 2);
	return {
		time: (hours << 11) | (minutes << 5) | seconds,
		date: ((year - 1980) << 9) | (month << 5) | day
	};
}

export function buildZip(entries: ZipEntry[], options: { mtime?: Date } = {}): Buffer {
	const defaultDate = options.mtime ?? new Date();
	const localParts: Buffer[] = [];
	const centralParts: Buffer[] = [];
	let offset = 0;
	for (const entry of entries) {
		const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data;
		const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
		const crc = crc32(data);
		const { time, date } = dosDateTime(entry.mtime ?? defaultDate);

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4); // versión necesaria
		local.writeUInt16LE(0x0800, 6); // flag: nombres UTF-8
		local.writeUInt16LE(0, 8); // método store
		local.writeUInt16LE(time, 10);
		local.writeUInt16LE(date, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(0, 28); // extra
		localParts.push(local, name, data);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4); // versión que lo creó
		central.writeUInt16LE(20, 6); // versión necesaria
		central.writeUInt16LE(0x0800, 8);
		central.writeUInt16LE(0, 10);
		central.writeUInt16LE(time, 12);
		central.writeUInt16LE(date, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt16LE(0, 30); // extra
		central.writeUInt16LE(0, 32); // comentario
		central.writeUInt16LE(0, 34); // disco
		central.writeUInt16LE(0, 36); // atributos internos
		central.writeUInt32LE(0, 38); // atributos externos
		central.writeUInt32LE(offset, 42);
		centralParts.push(central, name);

		offset += local.length + name.length + data.length;
	}
	const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralSize, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);
	return Buffer.concat([...localParts, ...centralParts, eocd]);
}
