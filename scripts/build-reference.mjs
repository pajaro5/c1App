/**
 * C-11 · Genera content/reference/ a partir de dos fuentes abiertas.
 *
 *   node scripts/build-reference.mjs <large_en.msgpack.gz> <english-wordnet-2026.xml.gz>
 *
 * - large_en.msgpack.gz: dentro del wheel de wordfreq 3.1.1 (PyPI).
 * - english-wordnet-2026.xml.gz: release "2026-edition" de globalwordnet/english-wordnet.
 * Solo usa la biblioteca estándar de Node. Licencias: content/reference/README.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [wordfreqFile, wordnetFile] = process.argv.slice(2);
if (!wordfreqFile || !wordnetFile) {
	console.error('uso: node scripts/build-reference.mjs <large_en.msgpack.gz> <wordnet.xml.gz>');
	process.exit(1);
}

const MIN_ZIPF_TABLE = 2; // por debajo de 2,5 el triage trata igual "raro" y "sin dato"
const MIN_ZIPF_GLOSS = 1.5; // las expresiones de varias palabras entran siempre
const MAX_GLOSS_WORDS = 15; // primer-encuentro.md §4.4
const LEMMA = /^[a-z][a-z' -]*$/;

/** MessagePack mínimo: solo los tipos que usa el formato cB de wordfreq. */
function decode(buf) {
	let p = 0;
	const uint = (n) => {
		const v = buf.readUIntBE(p, n);
		p += n;
		return v;
	};
	const str = (n) => buf.toString('utf8', p, (p += n));
	const array = (n) => Array.from({ length: n }, read);
	const map = (n) => Object.fromEntries(Array.from({ length: n }, () => [read(), read()]));
	function read() {
		const t = buf[p++];
		if (t <= 0x7f) return t;
		if (t <= 0x8f) return map(t & 0x0f);
		if (t <= 0x9f) return array(t & 0x0f);
		if (t <= 0xbf) return str(t & 0x1f);
		if (t === 0xcc) return uint(1);
		if (t === 0xcd) return uint(2);
		if (t === 0xd9) return str(uint(1));
		if (t === 0xda) return str(uint(2));
		if (t === 0xdb) return str(uint(4));
		if (t === 0xdc) return array(uint(2));
		if (t === 0xdd) return array(uint(4));
		if (t === 0xde) return map(uint(2));
		throw new Error(`tipo msgpack no soportado: 0x${t.toString(16)}`);
	}
	return read();
}

const [header, ...buckets] = decode(zlib.gunzipSync(fs.readFileSync(wordfreqFile)));
if (header?.format !== 'cB') throw new Error('formato de wordfreq inesperado');

const zipf = new Map();
buckets.forEach((words, centibels) => {
	const value = Math.round(900 - centibels) / 100;
	for (const word of words) zipf.set(word, value);
});

const xml = zlib.gunzipSync(fs.readFileSync(wordnetFile)).toString('utf8');
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) =>
	s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
		if (e[0] !== '#') return ENTITIES[e] ?? all;
		return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
	});

const definitions = new Map();
for (const [, id, body] of xml.matchAll(/<Synset id="([^"]+)"[^>]*?>([\s\S]*?)<\/Synset>/g)) {
	const definition = body.match(/<Definition[^>]*>([\s\S]*?)<\/Definition>/)?.[1];
	if (definition) definitions.set(id, unescapeXml(definition).trim());
}

function shorten(definition) {
	let text = definition.replace(/^\([^)]*\)\s*/, '').split(';')[0].trim();
	if (text.split(/\s+/).length > MAX_GLOSS_WORDS) {
		text = text.replace(/\s*\([^)]*\)/g, '');
	}
	const words = text.split(/\s+/);
	return words.length > MAX_GLOSS_WORDS
		? `${words.slice(0, MAX_GLOSS_WORDS).join(' ').replace(/[,:]$/, '')}…`
		: text;
}

// Primero las entradas en minúscula: así un nombre propio no tapa la palabra común.
const entries = [];
for (const [, body] of xml.matchAll(/<LexicalEntry [^>]*>([\s\S]*?)<\/LexicalEntry>/g)) {
	const lemma = body.match(/<Lemma writtenForm="([^"]*)" partOfSpeech="(\w)"/);
	const synset = body.match(/<Sense [^>]*synset="([^"]+)"/)?.[1];
	if (lemma && synset) entries.push({ form: unescapeXml(lemma[1]), pos: lemma[2], synset });
}
entries.sort((a, b) => Number(a.form !== a.form.toLowerCase()) - Number(b.form !== b.form.toLowerCase()));

const glosses = new Map();
for (const { form, pos, synset } of entries) {
	const key = form.toLowerCase();
	if (!LEMMA.test(key)) continue;
	if (!key.includes(' ') && (zipf.get(key) ?? 0) < MIN_ZIPF_GLOSS) continue;
	const definition = definitions.get(synset);
	if (!definition) continue;
	const partOfSpeech = pos === 's' ? 'a' : pos; // "satellite" es un adjetivo
	const bySense = glosses.get(key) ?? {};
	bySense[partOfSpeech] ??= shorten(definition);
	glosses.set(key, bySense);
}

const table = [...zipf]
	.filter(([word, value]) => value >= MIN_ZIPF_TABLE && LEMMA.test(word))
	.sort(([a], [b]) => (a < b ? -1 : 1));

const out = path.join('content', 'reference');
fs.mkdirSync(out, { recursive: true });
/** Una entrada por línea: diffs legibles sin inflar el archivo. */
function write(file, meta, key, rows) {
	const head = JSON.stringify(meta).slice(0, -1);
	const body = rows.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n');
	fs.writeFileSync(path.join(out, file), `${head},"${key}":{\n${body}\n}}\n`);
	console.log(file, rows.length, 'entradas');
}

write(
	'zipf-en.json',
	{ version: '1.0.0', source: 'wordfreq 3.1.1 (large_en)', license: 'CC BY-SA 4.0', min: MIN_ZIPF_TABLE },
	'zipf',
	table
);
write(
	'glosses-en.json',
	{ version: '1.0.0', source: 'Open English WordNet 2026', license: 'CC BY 4.0' },
	'glosses',
	[...glosses].sort(([a], [b]) => (a < b ? -1 : 1))
);
