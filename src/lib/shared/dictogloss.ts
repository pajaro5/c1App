/** H-802 · dominio puro de Dictogloss: detección por lema, salida IA y fake. */
export type DictoglossTargetKind = 'sense' | 'frame';
export type DictoglossTargetStatus = 'used' | 'paraphrased' | 'missing' | 'unconfirmed';
export type DictoglossNewStatus = 'none' | 'pending' | 'confirmed' | 'declined';

export interface DictoglossContentTarget {
	kind: DictoglossTargetKind;
	id: string;
}

export interface DictoglossContentText {
	id: string;
	title?: string;
	text: string;
	targets: DictoglossContentTarget[];
	audio: string;
	wordCount?: number;
	status: 'draft' | 'validated' | 'retired';
	validated_by?: string | null;
	validated_at?: string | null;
}

export interface DictoglossContent {
	version: string;
	status: 'draft' | 'validated' | 'retired';
	validated_by?: string;
	validated_at?: string;
	source?: string;
	plays?: number;
	max_plays?: number;
	texts: DictoglossContentText[];
}

export interface DictoglossAiTarget {
	targetId: string;
	status: 'paraphrased' | 'missing';
	evidence?: string | null;
}

export interface DictoglossAiOutput {
	targets: DictoglossAiTarget[];
}

export interface DictoglossPromptTarget {
	targetId: string;
	kind: DictoglossTargetKind;
	label: string;
	definition: string;
	example?: string | null;
}

export interface DictoglossPromptInput {
	original: string;
	reconstruction: string;
	targets: DictoglossPromptTarget[];
}

export type DictoglossFakeProfile = 'ok' | 'paraphrase' | 'missing' | 'error' | 'timeout';

export function parseDictoglossFakeProfile(raw: string | undefined): DictoglossFakeProfile {
	const value = (raw ?? 'ok').trim().toLowerCase();
	switch (value) {
		case 'paraphrase':
		case 'missing':
		case 'error':
		case 'timeout':
		case 'ok':
			return value;
		default:
			return 'ok';
	}
}

export function buildDictoglossPromptInput(input: {
	original: string;
	reconstruction: string;
	targets: readonly DictoglossPromptTarget[];
}): DictoglossPromptInput {
	return {
		original: input.original,
		reconstruction: input.reconstruction,
		targets: input.targets.slice(0, 8).map((target) => ({
			targetId: target.targetId,
			kind: target.kind,
			label: target.label,
			definition: target.definition,
			example: target.example ?? null
		}))
	};
}

const ALLOWED_TOP = new Set(['targets']);
const ALLOWED_TARGET = new Set(['targetId', 'status', 'evidence']);

/** Valida la salida de dictogloss-v1: IDs exactos, sin extras, evidence ≤200. */
export function validateDictoglossOutput(
	raw: unknown,
	requestedIds: readonly string[]
): { ok: true; output: DictoglossAiOutput } | { ok: false; error: string } {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'not_object' };
	const record = raw as Record<string, unknown>;
	for (const key of Object.keys(record)) {
		if (!ALLOWED_TOP.has(key)) return { ok: false, error: 'extra_field' };
	}
	if (!Array.isArray(record.targets)) return { ok: false, error: 'targets_required' };
	const expected = new Set(requestedIds);
	const seen = new Set<string>();
	const targets: DictoglossAiTarget[] = [];
	for (const entry of record.targets) {
		if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return { ok: false, error: 'bad_target' };
		const t = entry as Record<string, unknown>;
		for (const key of Object.keys(t)) {
			if (!ALLOWED_TARGET.has(key)) return { ok: false, error: 'extra_target_field' };
		}
		if (typeof t.targetId !== 'string' || !expected.has(t.targetId)) return { ok: false, error: 'unknown_target' };
		if (seen.has(t.targetId)) return { ok: false, error: 'duplicate_target' };
		seen.add(t.targetId);
		if (t.status !== 'paraphrased' && t.status !== 'missing') return { ok: false, error: 'bad_status' };
		if (t.evidence !== undefined && t.evidence !== null) {
			if (typeof t.evidence !== 'string' || t.evidence.length > 200) return { ok: false, error: 'bad_evidence' };
		}
		targets.push({
			targetId: t.targetId,
			status: t.status,
			...(typeof t.evidence === 'string' && t.evidence.length > 0 ? { evidence: t.evidence } : {})
		});
	}
	if (seen.size !== expected.size) return { ok: false, error: 'missing_target' };
	return { ok: true, output: { targets } };
}

export function fakeDictoglossOutput(
	requestedIds: readonly string[],
	profile: DictoglossFakeProfile,
	reconstruction: string
): DictoglossAiOutput {
	if (profile === 'error') throw new Error('dictogloss_fake_error');
	if (profile === 'timeout') throw new Error('dictogloss_fake_timeout');
	const status = profile === 'paraphrase' ? 'paraphrased' : 'missing';
	return {
		targets: requestedIds.map((targetId) => ({
			targetId,
			status,
			...(status === 'paraphrased' ? { evidence: reconstruction.slice(0, 80) } : {})
		}))
	};
}

const IRREGULAR: Record<string, string[]> = {
	be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
	become: ['became', 'become', 'becoming'],
	begin: ['began', 'begun', 'beginning'],
	blow: ['blew', 'blown'],
	break: ['broke', 'broken'],
	bring: ['brought'],
	build: ['built'],
	buy: ['bought'],
	catch: ['caught'],
	choose: ['chose', 'chosen'],
	come: ['came'],
	cut: ['cutting'],
	deal: ['dealt'],
	do: ['does', 'did', 'done', 'doing'],
	draw: ['drew', 'drawn'],
	drive: ['drove', 'driven'],
	eat: ['ate', 'eaten'],
	fall: ['fell', 'fallen'],
	feel: ['felt'],
	fight: ['fought'],
	find: ['found'],
	forget: ['forgot', 'forgotten'],
	get: ['got', 'gotten', 'getting'],
	give: ['gave', 'given', 'giving'],
	go: ['goes', 'went', 'gone', 'going'],
	grow: ['grew', 'grown'],
	have: ['has', 'had', 'having'],
	hear: ['heard'],
	hold: ['held'],
	keep: ['kept'],
	know: ['knew', 'known'],
	lay: ['laid'],
	lead: ['led'],
	leave: ['left'],
	let: ['letting'],
	lie: ['lay', 'lain', 'lying'],
	lose: ['lost'],
	make: ['made', 'making'],
	mean: ['meant'],
	meet: ['met'],
	pay: ['paid'],
	put: ['putting'],
	read: ['read'],
	ride: ['rode', 'ridden'],
	ring: ['rang', 'rung'],
	rise: ['rose', 'risen'],
	run: ['ran', 'running'],
	say: ['said'],
	see: ['saw', 'seen'],
	sell: ['sold'],
	send: ['sent'],
	set: ['setting'],
	shake: ['shook', 'shaken'],
	shoot: ['shot'],
	sing: ['sang', 'sung'],
	sit: ['sat', 'sitting'],
	sleep: ['slept'],
	speak: ['spoke', 'spoken'],
	spend: ['spent'],
	stand: ['stood'],
	steal: ['stole', 'stolen'],
	strike: ['struck'],
	take: ['took', 'taken', 'taking'],
	teach: ['taught'],
	tell: ['told'],
	think: ['thought'],
	throw: ['threw', 'thrown'],
	understand: ['understood'],
	wake: ['woke', 'woken'],
	wear: ['wore', 'worn'],
	win: ['won'],
	write: ['wrote', 'written', 'writing']
};

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Formas flexivas razonables del primer verbo de un lema (base, -s, -ed, -ing, irregulares). */
export function verbForms(verb: string): string[] {
	const v = verb.toLowerCase();
	const forms = new Set<string>([v, `${v}s`, `${v}ed`, `${v}ing`]);
	if (v.endsWith('e')) {
		forms.add(`${v}d`);
		forms.add(`${v.slice(0, -1)}ing`);
	}
	if (v.endsWith('y')) {
		forms.add(`${v.slice(0, -1)}ies`);
		forms.add(`${v.slice(0, -1)}ied`);
	}
	if (/[^aeiou][aeiou][^aeiouwxy]$/.test(v)) {
		forms.add(`${v}${v.slice(-1)}ed`);
		forms.add(`${v}${v.slice(-1)}ing`);
	}
	for (const form of IRREGULAR[v] ?? []) forms.add(form);
	return [...forms];
}

/** Detección determinista de una acepción PHaVE por su lema (frase verbal). */
export function detectPhaveLemma(text: string, lemma: string): boolean {
	const words = lemma.trim().toLowerCase().split(/\s+/).filter(Boolean);
	if (words.length === 0) return false;
	const verb = words[0];
	const rest = words.slice(1).map(escapeRegex);
	const forms = verbForms(verb).map(escapeRegex).join('|');
	const pattern = `\\b(?:${forms})(?:\\s+${rest.join('\\s+')})\\b`;
	try {
		return new RegExp(pattern, 'i').test(text);
	} catch {
		return false;
	}
}

/** Detección determinista de un marco C-07 con su regex `detect` (si existe). */
export function detectFrame(text: string, detect: string | null | undefined): boolean {
	if (!detect || detect.trim().length === 0) return false;
	try {
		return new RegExp(detect, 'i').test(text);
	} catch {
		return false;
	}
}

/** Para el índice: el texto con más coincidencias se recomienda; desempate por orden. */
export function pickRecommended<T extends { matchCount: number }>(items: readonly T[]): T | null {
	let best: T | null = null;
	for (const item of items) {
		if (!best || item.matchCount > best.matchCount) best = item;
	}
	return best;
}
