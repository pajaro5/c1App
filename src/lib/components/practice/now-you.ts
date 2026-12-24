/**
 * H-207 · "Now you" del primer encuentro: comparación local, sin LLM.
 *
 * Regla (primer-encuentro.md §5.2): se acepta si la respuesta contiene el
 * lema aceptado en cualquier inflexión; con la partícula si el hueco es
 * `full`, solo el verbo si es `verb_only`. El servidor manda los lemas
 * aceptados en el load para poder comparar en el cliente; aquí se generan
 * las flexiones regulares y las irregulares habituales de los verbos PHaVE.
 */

const IRREGULAR: Record<string, string[]> = {
  be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
  become: ['became', 'becoming', 'becomes'],
  begin: ['began', 'begun', 'beginning', 'begins'],
  blow: ['blew', 'blown', 'blowing', 'blows'],
  break: ['broke', 'broken', 'breaking', 'breaks'],
  bring: ['brought', 'bringing', 'brings'],
  build: ['built', 'building', 'builds'],
  buy: ['bought', 'buying', 'buys'],
  catch: ['caught', 'catching', 'catches'],
  choose: ['chose', 'chosen', 'choosing', 'chooses'],
  come: ['came', 'coming', 'comes'],
  cut: ['cutting', 'cuts'],
  deal: ['dealt', 'dealing', 'deals'],
  do: ['does', 'did', 'done', 'doing'],
  draw: ['drew', 'drawn', 'drawing', 'draws'],
  drink: ['drank', 'drunk', 'drinking', 'drinks'],
  drive: ['drove', 'driven', 'driving', 'drives'],
  eat: ['ate', 'eaten', 'eating', 'eats'],
  fall: ['fell', 'fallen', 'falling', 'falls'],
  feel: ['felt', 'feeling', 'feels'],
  find: ['found', 'finding', 'finds'],
  fly: ['flew', 'flown', 'flying', 'flies'],
  forget: ['forgot', 'forgotten', 'forgetting', 'forgets'],
  get: ['got', 'gotten', 'getting', 'gets'],
  give: ['gave', 'given', 'giving', 'gives'],
  go: ['went', 'gone', 'going', 'goes'],
  grow: ['grew', 'grown', 'growing', 'grows'],
  hang: ['hung', 'hanging', 'hangs'],
  have: ['has', 'had', 'having'],
  hear: ['heard', 'hearing', 'hears'],
  hold: ['held', 'holding', 'holds'],
  keep: ['kept', 'keeping', 'keeps'],
  know: ['knew', 'known', 'knowing', 'knows'],
  lay: ['laid', 'laying', 'lays'],
  lead: ['led', 'leading', 'leads'],
  leave: ['left', 'leaving', 'leaves'],
  lend: ['lent', 'lending', 'lends'],
  let: ['letting', 'lets'],
  lie: ['lay', 'lain', 'lying', 'lies'],
  lose: ['lost', 'losing', 'loses'],
  make: ['made', 'making', 'makes'],
  mean: ['meant', 'meaning', 'means'],
  meet: ['met', 'meeting', 'meets'],
  pay: ['paid', 'paying', 'pays'],
  put: ['putting', 'puts'],
  read: ['reading', 'reads'],
  ride: ['rode', 'ridden', 'riding', 'rides'],
  ring: ['rang', 'rung', 'ringing', 'rings'],
  rise: ['rose', 'risen', 'rising', 'rises'],
  run: ['ran', 'running', 'runs'],
  say: ['said', 'saying', 'says'],
  see: ['saw', 'seen', 'seeing', 'sees'],
  sell: ['sold', 'selling', 'sells'],
  send: ['sent', 'sending', 'sends'],
  set: ['setting', 'sets'],
  shake: ['shook', 'shaken', 'shaking', 'shakes'],
  shine: ['shone', 'shining', 'shines'],
  shoot: ['shot', 'shooting', 'shoots'],
  show: ['showed', 'shown', 'showing', 'shows'],
  shut: ['shutting', 'shuts'],
  sing: ['sang', 'sung', 'singing', 'sings'],
  sink: ['sank', 'sunk', 'sinking', 'sinks'],
  sit: ['sat', 'sitting', 'sits'],
  sleep: ['slept', 'sleeping', 'sleeps'],
  speak: ['spoke', 'spoken', 'speaking', 'speaks'],
  spend: ['spent', 'spending', 'spends'],
  stand: ['stood', 'standing', 'stands'],
  steal: ['stole', 'stolen', 'stealing', 'steals'],
  stick: ['stuck', 'sticking', 'sticks'],
  strike: ['struck', 'striking', 'strikes'],
  swim: ['swam', 'swum', 'swimming', 'swims'],
  take: ['took', 'taken', 'taking', 'takes'],
  teach: ['taught', 'teaching', 'teaches'],
  tear: ['tore', 'torn', 'tearing', 'tears'],
  tell: ['told', 'telling', 'tells'],
  think: ['thought', 'thinking', 'thinks'],
  throw: ['threw', 'thrown', 'throwing', 'throws'],
  understand: ['understood', 'understanding', 'understands'],
  wake: ['woke', 'woken', 'waking', 'wakes'],
  wear: ['wore', 'worn', 'wearing', 'wears'],
  win: ['won', 'winning', 'wins'],
  wind: ['wound', 'winding', 'winds'],
  write: ['wrote', 'written', 'writing', 'writes']
};

/** Verbos cuya última sílaba no lleva el acento: no duplican consonante. */
const NO_DOUBLE = new Set([
  'open',
  'happen',
  'listen',
  'visit',
  'offer',
  'enter',
  'answer',
  'remember',
  'consider',
  'cover',
  'deliver',
  'develop',
  'limit',
  'benefit',
  'focus',
  'order',
  'bother',
  'gather',
  'follow',
  'allow',
  'borrow',
  'swallow',
  'brighten',
  'threaten',
  'widen',
  'shorten',
  'fasten',
  'loosen',
  'strengthen',
  'tighten',
  'reason',
  'season',
  'pardon',
  'abandon',
  'travel',
  'cancel',
  'label',
  'model',
  'signal',
  'total',
  'equal'
]);

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

/** Trocea en palabras normalizadas (minúsculas, sin puntuación; conserva apóstrofos). */
export function normalizeTokens(text: string | null | undefined): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

/** Texto normalizado para comparar (copia exacta). */
export function normalizeAnswer(text: string | null | undefined): string {
  return normalizeTokens(text).join(' ');
}

function isConsonant(char: string): boolean {
  return /[a-z]/.test(char) && !VOWELS.has(char);
}

function shouldDouble(word: string): boolean {
  if (word.length < 3 || NO_DOUBLE.has(word)) return false;
  const [a, b, c] = word.slice(-3).split('');
  if (!a || !b || !c) return false;
  return isConsonant(a) && VOWELS.has(b) && isConsonant(c) && !['w', 'x', 'y'].includes(c);
}

function thirdPerson(base: string): string {
  if (/(s|x|z|ch|sh|o)$/.test(base)) return `${base}es`;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
  return `${base}s`;
}

function pastTense(base: string): string {
  if (/e$/.test(base)) return `${base}d`;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ied`;
  if (shouldDouble(base)) return `${base}${base.slice(-1)}ed`;
  return `${base}ed`;
}

function gerund(base: string): string {
  if (/ie$/.test(base)) return `${base.slice(0, -2)}ying`;
  if (/[^e]e$/.test(base)) return `${base.slice(0, -1)}ing`;
  if (shouldDouble(base)) return `${base}${base.slice(-1)}ing`;
  return `${base}ing`;
}

/** Formas verbales aceptadas para un verbo base (base + flexiones). */
export function verbForms(base: string): string[] {
  const lower = base.toLowerCase();
  const irregular = IRREGULAR[lower];
  if (irregular) return [...new Set([lower, ...irregular])];
  return [...new Set([lower, thirdPerson(lower), pastTense(lower), gerund(lower)])];
}

function containsInflectedPhrase(inputTokens: readonly string[], phrase: readonly string[]): boolean {
  const [verb] = phrase;
  if (!verb) return false;
  const forms = new Set(verbForms(verb));
  for (let start = 0; start + phrase.length <= inputTokens.length; start += 1) {
    if (!forms.has(inputTokens[start] ?? '')) continue;
    let matches = true;
    for (let offset = 1; offset < phrase.length; offset += 1) {
      if (inputTokens[start + offset] !== phrase[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

/**
 * ¿La respuesta escrita contiene alguno de los lemas aceptados?
 * - `gap = 'full'`: verbo (en cualquier inflexión) + partícula, en orden.
 * - `gap = 'verb_only'`: solo el verbo (la partícula ya está en la frase).
 * Si un lema `verb_only` viniera con partícula, se acepta también solo el verbo.
 */
export function matchesAccepted(
  input: string | null | undefined,
  acceptedLemmas: readonly string[] | null | undefined,
  gap: string | null | undefined
): boolean {
  const inputTokens = normalizeTokens(input);
  if (inputTokens.length === 0) return false;
  for (const raw of acceptedLemmas ?? []) {
    const tokens = normalizeTokens(raw);
    if (tokens.length === 0) continue;
    const variants = gap === 'verb_only' && tokens.length > 1 ? [tokens.slice(0, 1), tokens] : [tokens];
    for (const variant of variants) {
      if (containsInflectedPhrase(inputTokens, variant)) return true;
    }
  }
  return false;
}

/** ¿La respuesta escrita copia exactamente (normalizado) la respuesta mostrada? */
export function matchesCopy(input: string | null | undefined, expected: string | null | undefined): boolean {
  const wanted = normalizeAnswer(expected);
  if (!wanted) return false;
  return normalizeAnswer(input) === wanted;
}

/** Respuesta que se muestra tras 2 fallos y que hay que copiar. */
export function revealAnswer(
  acceptedLemmas: readonly string[] | null | undefined,
  gap: string | null | undefined
): string {
  const first = (acceptedLemmas ?? []).map((lemma) => String(lemma ?? '').trim()).find(Boolean) ?? '';
  if (!first) return '';
  const tokens = first.split(/\s+/);
  if (gap === 'verb_only' && tokens.length > 1) return tokens[0] ?? first;
  return first;
}
