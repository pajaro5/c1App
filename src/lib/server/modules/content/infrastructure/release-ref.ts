/**
 * Resolución determinista de la release de contenido local (ADR-033).
 *
 * Orden:
 * 1. `CONTENT_RELEASE_ID` / `CONTENT_COMMIT_SHA` (sobreescriben cada campo).
 * 2. Último tag `docs-v*` alcanzable desde HEAD y el commit al que apunta
 *    (hoy `docs-v0.8.41` → 26d631b…): el contenido se versiona con los docs.
 * 3. Constantes `DEFAULT_CONTENT_RELEASE_*` si no hay git (p. ej. contenedor).
 *
 * `git` se lee solo aquí (infrastructure), nunca en domain/application.
 */
import { execFileSync } from 'node:child_process';
import {
	DEFAULT_CONTENT_RELEASE_COMMIT,
	DEFAULT_CONTENT_RELEASE_ID
} from '../domain/content-release';
import type { ContentReleaseRef } from '../application/content-service';

function git(args: string[], cwd: string): string | null {
	try {
		const output = execFileSync('git', args, {
			cwd,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
		return output || null;
	} catch {
		return null;
	}
}

export function resolveContentReleaseRef(
	options: { env?: NodeJS.ProcessEnv; cwd?: string } = {}
): ContentReleaseRef {
	const env = options.env ?? process.env;
	const cwd = options.cwd ?? process.cwd();
	const envId = env.CONTENT_RELEASE_ID?.trim() || null;
	const envSha = env.CONTENT_COMMIT_SHA?.trim() || null;

	if (envId && envSha) return { id: envId, commitSha: envSha };

	const tag = git(['describe', '--tags', '--abbrev=0', '--match', 'docs-v*'], cwd);
	const taggedCommit = tag ? git(['rev-parse', `${tag}^{commit}`], cwd) : null;

	if (envId) {
		// Id propio: el commit del tag docs-* no le corresponde; usar HEAD si hay git.
		return {
			id: envId,
			commitSha: envSha ?? git(['rev-parse', 'HEAD'], cwd) ?? DEFAULT_CONTENT_RELEASE_COMMIT
		};
	}
	return {
		id: tag ?? DEFAULT_CONTENT_RELEASE_ID,
		commitSha: envSha ?? taggedCommit ?? DEFAULT_CONTENT_RELEASE_COMMIT
	};
}
