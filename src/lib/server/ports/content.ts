/**
 * Puertos del módulo content. Son interfaces: no implementan nada ni importan
 * infrastructure, adapters, db ni rutas.
 *
 * `ContentReleaseDirectory` y `PhaveSenseDirectory` son la API que otros
 * módulos (p. ej. assessment en H-104/H-106) consumen a través del composition
 * root de la app (`src/lib/server/content.ts` → `getContent()`). Así ningún
 * módulo importa la infrastructure de content (H-002).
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

/** Resolución de acepciones PHaVE por `(rank, sense)` para H-106. */
export interface PhaveSenseDirectory {
	resolveSenses(refs: readonly PhaveSenseRef[]): Promise<ResolvedPhaveSense[]>;
}

/** Fila ya resuelta de una acepción PHaVE (la usa el servicio, no otros módulos). */
export interface PhaveSenseRecord {
	rank: number;
	sense: number;
	senseId: string;
	lexicalItemId: string;
	lemma: string;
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
