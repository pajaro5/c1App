/**
 * Puertos del módulo content. Son interfaces: no implementan nada ni importan
 * infrastructure, adapters, db ni rutas.
 *
 * `ContentReleaseDirectory` y `PhaveSenseDirectory` son la API que otros
 * módulos (p. ej. assessment en H-104/H-106, learning/planning en H-202 y
 * activities en H-203) consumen a través del composition root de la app
 * (`src/lib/server/content.ts` → `getContent()`). Así ningún módulo importa la
 * infrastructure de content (H-002).
 *
 * IMPORTANTE (respuestas): `PracticeCard` incluye material de corrección
 * (`form`, `nowYou.acceptedLemmas`, `acceptedVerbs`, `practice.answer`) y es
 * SOLO para uso en servidor. Las rutas/loads que se envían al cliente deben
 * exponer solo contexto/definición/pista, nunca la respuesta.
 */
import type {
	ContentRelease,
	ContentReleaseInput,
	ContentSummary
} from '../modules/content/domain/content-release';

/** Qué versión de `content/` está cargada (tabla `content.content_releases`). */
export interface ContentReleaseDirectory {
	/** Release más reciente por `imported_at` (la que está cargada), o null si no hay ninguna. */
	current(): Promise<ContentRelease | null>;
	get(id: string): Promise<ContentRelease | null>;
	/**
	 * Upsert idempotente por `id`. Sin argumentos usa la release determinista
	 * del repo (tag `docs-v*`; ver `infrastructure/release-ref.ts`) y el summary
	 * de conteos reales de content. Devuelve la release guardada.
	 */
	ensure(input?: ContentReleaseInput): Promise<ContentRelease>;
}

export interface PhaveSenseRef {
	/** `rank` del verbo en la PHaVE List (1–150). */
	rank: number;
	/** Número de acepción dentro del verbo (1–4). */
	sense: number;
}

/** Resultado en el mismo orden que `refs`; `null` si esa acepción no está importada. */
export interface ResolvedPhaveSense extends PhaveSenseRef {
	senseId: string | null;
	lexicalItemId: string | null;
	lemma: string | null;
}

export type PhaveLearnability = 'directional' | 'aspectual' | 'idiomatic';

/**
 * Acepción PHaVE importada (H-202 cola/siembra; H-203 definición/ejemplo/forma).
 * `band` = ceil(rank/25); `displayVerb` = verbo base + partícula marcada "(+ X)".
 */
export interface PhaveCatalogSense {
	senseId: string;
	lexicalItemId: string;
	/** Verbo PHaVE base (lemma), 2 palabras. */
	verb: string;
	/** Alias de `verb` (mismo valor) para consumidores que usan `lemma`. */
	lemma: string;
	/** Forma mostrada: `verb` o `verb` + partícula de la acepción. */
	displayVerb: string;
	sense: number;
	rank: number;
	/** Banda PHaVE 1–6 (`ceil(rank/25)`). */
	band: number;
	/** Definición de la PHaVE List (literal; incluye "(+ X)" si la acepción lo marca). */
	definition: string;
	example: string | null;
	usagePct: number | null;
	learnability: PhaveLearnability | null;
}

export interface PracticeNowYou {
	sentence: string;
	gap: 'full' | 'verb_only';
	acceptedLemmas: string[];
}

/**
 * Contexto de práctica con hueco para Drag the Words / Fill in the Blanks
 * (`content/practice/phave-practice.yaml`, H-203). `answer` es la forma
 * superficial que cabe en el hueco; `lemmas` el lema base aceptado.
 */
export interface PracticeGap {
	sentence: string;
	answer: string;
	gap: 'full' | 'verb_only';
	lemmas: string[];
	source: 'phave_example' | 'now_you';
}

/**
 * Ficha C-08 (`PHV-<rank3>-<sense>`) unida a `content.lexical_senses` por
 * `(rank, sense, verb)`. `acceptedVerbs` = respuestas válidas de "Write it from
 * the definition" (base, con partícula marcada y sinónimos de definición
 * compartida). Material de servidor: no enviar al cliente tal cual.
 */
export interface PracticeCard {
	senseId: string;
	cardId: string;
	rank: number;
	sense: number;
	band: number;
	/** Verbo PHaVE base de 2 palabras (respuesta de "Write it from the definition"). */
	form: string;
	/** Definición sencilla de la ficha (≤ 15 palabras; puede llevar "(+ X)"). */
	definition: string;
	/** Definición literal de la PHaVE List. */
	definitionList: string;
	usagePct: number | null;
	/** Frase de contexto con el verbo en contexto (Multiple Choice). */
	exampleContext: string;
	exampleOtherRegister: string;
	nowYou: PracticeNowYou;
	acceptedVerbs: string[];
	/** Contexto con hueco y forma superficial para Drag the Words / Fill in the Blanks. */
	practice: PracticeGap;
}

/** Ficha C-08 ya cargada de `content/phave/encounters` + `content/practice`. */
export type PracticeCardData = Omit<PracticeCard, 'senseId'>;

/** Fuente de fichas de práctica (infrastructure/practice-cards.ts). */
export interface PracticeCardSource {
	listCards(): Promise<PracticeCardData[]>;
}

/** Resolución de acepciones PHaVE por `(rank, sense)` para H-106. */
export interface PhaveSenseDirectory {
	resolveSenses(refs: readonly PhaveSenseRef[]): Promise<ResolvedPhaveSense[]>;
	/**
	 * Todas las acepciones PHaVE importadas, ordenadas por rank y sense
	 * (H-202: cola/siembra; H-203: definición/ejemplo/forma).
	 */
	list(): Promise<PhaveCatalogSense[]>;
	/** Fichas C-08 de todas las acepciones PHaVE importadas (288 tras `content:import phave`). */
	listPracticeCards(): Promise<PracticeCard[]>;
	/** Ficha de una acepción por `senseId` (`content.lexical_senses.id`), o null si no existe. */
	findCardBySenseId(senseId: string): Promise<PracticeCard | null>;
}

/** Fila ya resuelta de una acepción PHaVE (la usa el servicio, no otros módulos). */
export interface PhaveSenseRecord {
	rank: number;
	sense: number;
	senseId: string;
	lexicalItemId: string;
	lemma: string;
	definition: string;
	example: string | null;
	usagePct: number | null;
	learnability: PhaveLearnability | null;
}

/** Persistencia que implementa el módulo content (infrastructure/releases.ts). */
export interface ContentRepository {
	currentRelease(): Promise<ContentRelease | null>;
	getRelease(id: string): Promise<ContentRelease | null>;
	upsertRelease(release: ContentRelease): Promise<ContentRelease>;
	/** Conteos reales de las tablas de content para `summary` de la release. */
	countContentSummary(): Promise<ContentSummary>;
	listPhaveSenses(): Promise<PhaveSenseRecord[]>;
}
