/**
 * H-302 · `runSync` con capturas en el pull: `captures` opcional (compatibilidad
 * con servidores PR2), se cuenta en `pulled` y se entrega al store para
 * integrarla en la misma transacción local; `captures` mal formado → retry.
 */
import { describe, expect, it } from 'vitest';
import {
	runSync,
	type OutboxMutation,
	type RejectedAnswer,
	type SyncPullPage,
	type SyncStore
} from '../../../src/lib/client/sync-core';
import type { SyncCaptureRecord } from '../../../src/lib/client/captures-core';

class MemoryStore implements SyncStore {
	outbox: OutboxMutation[] = [];
	rejected: RejectedAnswer[] = [];
	cursor = 0;
	pages: SyncPullPage[] = [];
	syncedAt: number | null = null;

	async listOutbox(): Promise<OutboxMutation[]> {
		return [...this.outbox];
	}
	async countOutbox(): Promise<number> {
		return this.outbox.length;
	}
	async applyPushResults(input: { acceptedIds: string[]; rejected: RejectedAnswer[] }): Promise<void> {
		this.outbox = this.outbox.filter((item) => !input.acceptedIds.includes(item.mutation_id));
		this.rejected.push(...input.rejected);
	}
	async incrementOutboxAttempts(): Promise<void> {
		/* no-op */
	}
	async getCursor(): Promise<number> {
		return this.cursor;
	}
	async applyPullPage(page: SyncPullPage): Promise<void> {
		this.pages.push(page);
		this.cursor = page.cursor;
	}
	async markSynced(at: number): Promise<void> {
		this.syncedAt = at;
	}
}

function capture(overrides: Partial<SyncCaptureRecord> = {}): SyncCaptureRecord {
	return {
		id: '01900000-0000-7000-8000-000000000101',
		chapterId: '01900000-0000-7000-8000-000000000201',
		selection: 'reluctant',
		sentence: 'She was reluctant to speak.',
		channel: 'manual',
		lemma: 'reluctant',
		zipf: 4.1,
		triageSuggested: null,
		triageFinal: null,
		triageRulesVersion: null,
		proposedChunk: null,
		chunkAccepted: null,
		senseId: null,
		learnerItemId: null,
		gloss: 'not willing to do something',
		status: 'new',
		createdAt: '2026-12-24T17:00:00.000Z',
		serverSeq: 7,
		...overrides
	};
}

function page(overrides: Partial<SyncPullPage> = {}): SyncPullPage {
	return {
		cursor: 7,
		hasMore: false,
		learnerItems: [],
		attempts: [],
		plans: [],
		estimates: null,
		contentVersion: 'docs-v0.8.44',
		...overrides
	};
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

/** URL del fetch (string, URL o Request). */
function fetchUrl(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

describe('H-302 · pull de capturas en runSync', () => {
	it('pull con captures: se aplica la página y se cuenta en pulled; la captura llega con glosa y sentence propias', async () => {
		const store = new MemoryStore();
		const captured = capture();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({
					...page(),
					captures: [captured]
				});
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'synced', pushed: 0, pulled: 1, cursor: 7 });
		expect(store.pages).toHaveLength(1);
		expect(store.pages[0]!.captures).toEqual([captured]);
		expect(store.syncedAt).toBe(1);
	});

	it('servidor PR2 sin captures: la página sigue siendo válida y pulled no cuenta capturas', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json(page({ cursor: 3, learnerItems: [{ id: 'i1', serverSeq: 3 }] }));
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'synced', pushed: 0, pulled: 1, cursor: 3 });
		expect(store.pages[0]!.captures).toBeUndefined();
	});

	it('captures mal formado (no array) → retry server sin aplicar la página', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({ ...page(), captures: 'no-es-array' });
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'retry', error: 'server', pending: 0 });
		expect(store.pages).toHaveLength(0);
	});
});

describe('H-303 · pull de contextos en runSync', () => {
	const context = {
		id: '01900000-0000-7000-8000-000000000501',
		learnerItemId: '01900000-0000-7000-8000-000000000401',
		kind: 'book' as const,
		text: 'Frase privada del dueño.',
		source: '01900000-0000-7000-8000-000000000101',
		createdAt: '2026-12-24T17:00:00.000Z',
		serverSeq: 9
	};

	it('pull con contexts: se aplica la página, se cuenta en pulled y se entrega al store', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({ ...page(), contexts: [context] });
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'synced', pushed: 0, pulled: 1, cursor: 7 });
		expect(store.pages).toHaveLength(1);
		expect(store.pages[0]!.contexts).toEqual([context]);
	});

	it('servidor previo sin contexts: la página es válida y pulled no cuenta contextos', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({ ...page({ cursor: 3 }), learnerItems: [{ id: 'i1', serverSeq: 3 }] });
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'synced', pushed: 0, pulled: 1, cursor: 3 });
		expect(store.pages[0]!.contexts).toBeUndefined();
	});

	it('contexts mal formado (no array) → retry server sin aplicar la página', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({ ...page(), contexts: 'no-es-array' });
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'retry', error: 'server', pending: 0 });
		expect(store.pages).toHaveLength(0);
	});

	it('captures + contexts en la misma página: pulled cuenta ambos', async () => {
		const store = new MemoryStore();
		const fetchFn: typeof fetch = async (input) => {
			const url = fetchUrl(input);
			if (url.startsWith('/api/v1/sync/pull')) {
				return json({ ...page(), captures: [capture()], contexts: [context] });
			}
			return json({ results: [], serverTime: '2026-12-24T17:00:00.000Z' });
		};
		const result = await runSync({ store, fetch: fetchFn, online: true, now: () => 1 });
		expect(result).toMatchObject({ kind: 'synced', pushed: 0, pulled: 2, cursor: 7 });
	});
});
