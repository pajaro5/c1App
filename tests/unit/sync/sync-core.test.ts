/**
 * H-205 PR2 · Motor de sync del cliente (sync-core) con fetch y store falsos.
 *
 * Cubre: push en orden y lotes ≤200; accepted/duplicate/rejected (los
 * rechazados salen de la outbox y se conservan con su texto); reintentos ante
 * red/5xx/incompletos sin perder la cola; 401 session_expired (conserva) vs
 * session_revoked; pull por cursor con hasMore; offline; backoff 2 s…5 min;
 * UUID v7; store de estado; helpers de presentación de rechazados.
 */
import { describe, expect, it } from 'vitest';
import {
  backoffDelay,
  createSyncStatusStore,
  formatRejectedAt,
  rejectedAnswerText,
  runSync,
  uuidv7,
  type OutboxMutation,
  type RejectedAnswer,
  type SyncPullPage,
  type SyncStore
} from '../../../src/lib/client/sync-core';

function mutation(overrides: Partial<OutboxMutation> = {}): OutboxMutation {
  return {
    mutation_id: '01900000-0000-7000-8000-000000000001',
    type: 'attempt.recorded',
    payload: { attempt: { id: 'a1', response: '0' } },
    occurred_at: '2026-12-24T10:00:00.000Z',
    attempts: 0,
    created_at: 1,
    ...overrides
  };
}

class MemoryStore implements SyncStore {
  outbox: OutboxMutation[];
  rejected: RejectedAnswer[] = [];
  cursor = 0;
  lastSyncAt: number | null = null;
  pages: SyncPullPage[] = [];
  syncedAt: number | null = null;

  constructor(outbox: OutboxMutation[] = []) {
    this.outbox = outbox.map((item) => ({ ...item }));
  }

  async listOutbox(): Promise<OutboxMutation[]> {
    return [...this.outbox].sort((a, b) => {
      const diff = Date.parse(a.occurred_at) - Date.parse(b.occurred_at);
      return diff !== 0 ? diff : a.mutation_id.localeCompare(b.mutation_id);
    });
  }

  async countOutbox(): Promise<number> {
    return this.outbox.length;
  }

  async applyPushResults(input: { acceptedIds: string[]; rejected: RejectedAnswer[] }): Promise<void> {
    const accepted = new Set(input.acceptedIds);
    const rejectedIds = new Set(input.rejected.map((item) => item.mutation_id));
    this.outbox = this.outbox.filter(
      (item) => !accepted.has(item.mutation_id) && !rejectedIds.has(item.mutation_id)
    );
    this.rejected.push(...input.rejected);
  }

  async incrementOutboxAttempts(ids: string[]): Promise<void> {
    const set = new Set(ids);
    for (const item of this.outbox) {
      if (set.has(item.mutation_id)) item.attempts += 1;
    }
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
    this.lastSyncAt = at;
  }
}

type FetchCall = { url: string; init?: RequestInit };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function problem(code: 'session_expired' | 'session_revoked'): Response {
  return json({ type: 'about:blank', title: 'Unauthorized', status: 401, code }, 401);
}

function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): {
  fetch: typeof fetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

function bodyOf(init?: RequestInit): { mutations: OutboxMutation[] } {
  const raw = init?.body;
  if (typeof raw !== 'string') throw new Error('se esperaba un cuerpo JSON string');
  return JSON.parse(raw) as { mutations: OutboxMutation[] };
}

function page(overrides: Partial<SyncPullPage> = {}): SyncPullPage {
  return {
    cursor: 0,
    hasMore: false,
    learnerItems: [],
    attempts: [],
    plans: [],
    estimates: null,
    contentVersion: null,
    ...overrides
  };
}

function acceptedResults(mutations: OutboxMutation[]): Response {
  return json({
    results: mutations.map((item) => ({ mutation_id: item.mutation_id, status: 'accepted' }))
  });
}

function pullHandler(pages: SyncPullPage[]) {
  let index = 0;
  return () => {
    const next = pages[index] ?? pages[pages.length - 1];
    index += 1;
    return json(next);
  };
}

describe('H-205 PR2 · runSync push', () => {
  it('envía la outbox en orden y en lotes de ≤200, y después hace pull', async () => {
    const outbox: OutboxMutation[] = [];
    for (let i = 0; i < 205; i += 1) {
      const n = String(i + 1).padStart(12, '0');
      outbox.push(
        mutation({
          mutation_id: `01900000-0000-7000-8000-${n}`,
          occurred_at: new Date(Date.UTC(2026, 11, 24, 10, 0, i)).toISOString(),
          payload: { attempt: { id: `a-${i}` } }
        })
      );
    }
    const store = new MemoryStore(outbox.reverse()); // desordenada a propósito
    const bodies: Array<{ mutations: OutboxMutation[] }> = [];
    const { fetch, calls } = fakeFetch((url, init) => {
      if (url === '/api/v1/sync/push') {
        const body = bodyOf(init);
        bodies.push(body);
        return acceptedResults(body.mutations);
      }
      if (url.startsWith('/api/v1/sync/pull')) {
        return json(page({ cursor: 0, hasMore: false }));
      }
      throw new Error(`url inesperada: ${url}`);
    });

    const result = await runSync({ store, fetch, online: true, now: () => 1_000 });

    expect(result).toEqual({ kind: 'synced', pushed: 205, pulled: 0, cursor: 0 });
    expect(bodies.map((body) => body.mutations.length)).toEqual([200, 5]);
    const sent = bodies.flatMap((body) => body.mutations);
    expect(sent).toHaveLength(205);
    expect(sent[0]?.occurred_at).toBe('2026-12-24T10:00:00.000Z');
    expect(sent[1]?.occurred_at).toBe('2026-12-24T10:00:01.000Z');
    expect(sent[204]?.occurred_at).toBe('2026-12-24T10:03:24.000Z');
    expect(new Set(sent.map((item) => item.mutation_id)).size).toBe(205);
    expect(store.outbox).toHaveLength(0);
    expect(calls.map((call) => call.url.split('?')[0])).toEqual([
      '/api/v1/sync/push',
      '/api/v1/sync/push',
      '/api/v1/sync/pull'
    ]);
    expect(store.lastSyncAt).toBe(1_000);
  });

  it('accepted y duplicate salen de la outbox; rejected se mueve a rechazados con su payload', async () => {
    const m1 = mutation({ mutation_id: '01900000-0000-7000-8000-000000000001', occurred_at: '2026-12-24T10:00:00.000Z' });
    const m2 = mutation({ mutation_id: '01900000-0000-7000-8000-000000000002', occurred_at: '2026-12-24T10:00:01.000Z' });
    const m3 = mutation({
      mutation_id: '01900000-0000-7000-8000-000000000003',
      occurred_at: '2026-12-24T10:00:02.000Z',
      type: 'attempt.recorded',
      payload: { attempt: { id: 'a3', response: 'my own text' } }
    });
    const store = new MemoryStore([m1, m2, m3]);
    const { fetch } = fakeFetch((url, init) => {
      if (url === '/api/v1/sync/push') {
        const body = bodyOf(init);
        return json({
          results: [
            { mutation_id: body.mutations[0]?.mutation_id, status: 'accepted' },
            { mutation_id: body.mutations[1]?.mutation_id, status: 'duplicate' },
            { mutation_id: body.mutations[2]?.mutation_id, status: 'rejected', reason: 'unsupported_type' }
          ]
        });
      }
      return json(page());
    });

    const result = await runSync({ store, fetch, online: true, now: () => 500 });

    expect(result).toEqual({ kind: 'synced', pushed: 2, pulled: 0, cursor: 0 });
    expect(store.outbox).toHaveLength(0);
    expect(store.rejected).toHaveLength(1);
    expect(store.rejected[0]).toMatchObject({
      mutation_id: m3.mutation_id,
      reason: 'unsupported_type',
      payload: m3.payload,
      type: 'attempt.recorded',
      rejected_at: 500
    });
    expect(rejectedAnswerText(store.rejected[0]!)).toBe('my own text');
  });

  it('un 5xx reintenta el lote sin perder el orden ni hacer pull', async () => {
    const m1 = mutation({ mutation_id: '01900000-0000-7000-8000-000000000001' });
    const m2 = mutation({ mutation_id: '01900000-0000-7000-8000-000000000002', occurred_at: '2026-12-24T10:00:01.000Z' });
    const store = new MemoryStore([m2, m1]);
    const { fetch, calls } = fakeFetch(() => json({ title: 'error' }, 503));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'server', pending: 2 });
    expect(store.outbox).toHaveLength(2);
    expect(store.outbox.map((item) => item.attempts)).toEqual([1, 1]);
    expect(store.rejected).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/v1/sync/push');
  });

  it('un fallo de red reintenta sin hacer pull', async () => {
    const store = new MemoryStore([mutation()]);
    const { fetch, calls } = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'network', pending: 1 });
    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]?.attempts).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('si el primer lote se acepta y el segundo falla, conserva solo el segundo en orden', async () => {
    const outbox: OutboxMutation[] = [];
    for (let i = 0; i < 201; i += 1) {
      outbox.push(
        mutation({
          mutation_id: `01900000-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
          occurred_at: new Date(Date.UTC(2026, 11, 24, 10, 0, i)).toISOString()
        })
      );
    }
    const store = new MemoryStore(outbox);
    let pushCount = 0;
    const { fetch, calls } = fakeFetch((url, init) => {
      if (url === '/api/v1/sync/push') {
        pushCount += 1;
        if (pushCount === 1) {
          const body = bodyOf(init);
          return acceptedResults(body.mutations);
        }
        return json({ title: 'error' }, 500);
      }
      return json(page());
    });

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'server', pending: 1 });
    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]?.occurred_at).toBe(new Date(Date.UTC(2026, 11, 24, 10, 3, 20)).toISOString());
    expect(store.outbox[0]?.attempts).toBe(1);
    expect(store.rejected).toHaveLength(0);
    expect(calls.map((call) => call.url)).toEqual(['/api/v1/sync/push', '/api/v1/sync/push']);
  });

  it('401 session_expired conserva la cola y no hace pull', async () => {
    const store = new MemoryStore([mutation()]);
    const { fetch, calls } = fakeFetch(() => problem('session_expired'));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'expired' });
    expect(store.outbox).toHaveLength(1);
    expect(store.outbox[0]?.attempts).toBe(1);
    expect(store.rejected).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('401 session_revoked devuelve revoked sin tocar la cola (la borra el controlador)', async () => {
    const store = new MemoryStore([mutation(), mutation({ mutation_id: '01900000-0000-7000-8000-000000000002' })]);
    const { fetch, calls } = fakeFetch(() => problem('session_revoked'));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'revoked' });
    expect(store.outbox).toHaveLength(2);
    expect(store.outbox[0]?.attempts).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it('403 forbidden y 400 client son errores terminales sin pull', async () => {
    const store1 = new MemoryStore([mutation()]);
    const forbidden = fakeFetch(() => json({ title: 'Forbidden', code: 'forbidden_role' }, 403));
    await expect(runSync({ store: store1, fetch: forbidden.fetch, online: true })).resolves.toEqual({
      kind: 'error',
      error: 'forbidden',
      pending: 1
    });
    expect(forbidden.calls).toHaveLength(1);

    const store2 = new MemoryStore([mutation()]);
    const bad = fakeFetch(() => json({ title: 'Bad request' }, 400));
    await expect(runSync({ store: store2, fetch: bad.fetch, online: true })).resolves.toEqual({
      kind: 'error',
      error: 'client',
      pending: 1
    });
    expect(bad.calls).toHaveLength(1);
  });

  it('una respuesta sin resultado para cada mutación se reintenta entera', async () => {
    const m1 = mutation();
    const m2 = mutation({ mutation_id: '01900000-0000-7000-8000-000000000002', occurred_at: '2026-12-24T10:00:01.000Z' });
    const store = new MemoryStore([m1, m2]);
    const { fetch, calls } = fakeFetch((url, init) => {
      if (url === '/api/v1/sync/push') {
        const body = bodyOf(init);
        return json({ results: [{ mutation_id: body.mutations[0]?.mutation_id, status: 'accepted' }] });
      }
      return json(page());
    });

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'server', pending: 2 });
    expect(store.outbox).toHaveLength(2);
    expect(store.outbox.map((item) => item.attempts)).toEqual([1, 1]);
    expect(calls).toHaveLength(1);
  });

  it('si el navegador está offline no llama a la red', async () => {
    const store = new MemoryStore([mutation()]);
    const { fetch, calls } = fakeFetch(() => json({}));

    const result = await runSync({ store, fetch, online: false });

    expect(result).toEqual({ kind: 'offline' });
    expect(calls).toHaveLength(0);
    expect(store.outbox).toHaveLength(1);
  });
});

describe('H-205 PR2 · runSync pull', () => {
  it('aplica páginas por cursor hasta hasMore=false y guarda cursor/estimaciones/versión', async () => {
    const store = new MemoryStore();
    store.cursor = 7;
    const page1 = page({
      cursor: 9,
      hasMore: true,
      learnerItems: [{ id: 'i1', serverSeq: 8 }, { id: 'i2', serverSeq: 9 }],
      attempts: [{ id: 'at1', serverSeq: 9 }],
      plans: [{ id: 'p1', serverSeq: 7 }],
      estimates: { reading: { mean: 60 } },
      contentVersion: 'docs-v0.8.43'
    });
    const page2 = page({
      cursor: 12,
      hasMore: false,
      learnerItems: [{ id: 'i3', serverSeq: 12 }],
      attempts: [],
      plans: [],
      estimates: { reading: { mean: 61 } },
      contentVersion: 'docs-v0.8.44'
    });
    const pull = pullHandler([page1, page2]);
    const { fetch, calls } = fakeFetch((url) => (url.startsWith('/api/v1/sync/pull') ? pull() : json({}, 500)));

    const result = await runSync({ store, fetch, online: true, now: () => 777 });

    expect(result).toEqual({ kind: 'synced', pushed: 0, pulled: 5, cursor: 12 });
    expect(calls.map((call) => call.url)).toEqual([
      '/api/v1/sync/pull?cursor=7',
      '/api/v1/sync/pull?cursor=9'
    ]);
    expect(store.pages).toHaveLength(2);
    expect(store.pages[0]?.cursor).toBe(9);
    expect(store.pages[1]?.contentVersion).toBe('docs-v0.8.44');
    expect(store.cursor).toBe(12);
    expect(store.lastSyncAt).toBe(777);
  });

  it('push primero y pull después: la outbox se vacía antes de pedir la primera página', async () => {
    const store = new MemoryStore([mutation()]);
    const order: string[] = [];
    const { fetch } = fakeFetch((url, init) => {
      order.push(url.split('?')[0] ?? url);
      if (url === '/api/v1/sync/push') {
        const body = bodyOf(init);
        return acceptedResults(body.mutations);
      }
      // En la primera página ya no debe quedar nada en la outbox.
      expect(store.outbox).toHaveLength(0);
      return json(page({ cursor: 3 }));
    });

    const result = await runSync({ store, fetch, online: true, now: () => 10 });

    expect(result).toEqual({ kind: 'synced', pushed: 1, pulled: 0, cursor: 3 });
    expect(order).toEqual(['/api/v1/sync/push', '/api/v1/sync/pull']);
  });

  it('un 5xx en pull devuelve retry sin mover el cursor ni marcar synced', async () => {
    const store = new MemoryStore();
    store.cursor = 5;
    const { fetch, calls } = fakeFetch(() => json({ title: 'error' }, 500));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'server', pending: 0 });
    expect(calls.map((call) => call.url)).toEqual(['/api/v1/sync/pull?cursor=5']);
    expect(store.cursor).toBe(5);
    expect(store.pages).toHaveLength(0);
    expect(store.lastSyncAt).toBeNull();
  });

  it('un 401 session_expired en pull devuelve expired y conserva el cursor', async () => {
    const store = new MemoryStore();
    store.cursor = 4;
    const { fetch } = fakeFetch(() => problem('session_expired'));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'expired' });
    expect(store.cursor).toBe(4);
    expect(store.pages).toHaveLength(0);
  });

  it('un 401 session_revoked en pull devuelve revoked', async () => {
    const store = new MemoryStore();
    const { fetch } = fakeFetch(() => problem('session_revoked'));

    await expect(runSync({ store, fetch, online: true })).resolves.toEqual({ kind: 'revoked' });
  });

  it('una página con forma inválida se reintenta sin avanzar el cursor', async () => {
    const store = new MemoryStore();
    store.cursor = 2;
    const { fetch, calls } = fakeFetch(() => json({ cursor: 'bad', hasMore: false }));

    const result = await runSync({ store, fetch, online: true });

    expect(result).toEqual({ kind: 'retry', error: 'server', pending: 0 });
    expect(calls).toHaveLength(1);
    expect(store.cursor).toBe(2);
    expect(store.pages).toHaveLength(0);
  });
});

describe('H-205 PR2 · espera, ids, estado y rechazados', () => {
  it('backoffDelay: 2 s, 4 s, 8 s… con tope de 5 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20].map((n) => backoffDelay(n))).toEqual([
      2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000, 300000, 300000
    ]);
    expect(backoffDelay(0)).toBe(2000);
    expect(backoffDelay(-3)).toBe(2000);
    expect(backoffDelay(Number.NaN)).toBe(2000);
  });

  it('uuidv7: formato RFC, versión 7, variante y orden temporal', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    const c = uuidv7(1_700_000_000_001);
    for (const id of [a, b, c]) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(a < b).toBe(true);
    // Mismo milisegundo: el prefijo temporal es igual; el resto es aleatorio.
    expect(b.slice(0, 13)).toBe(c.slice(0, 13));
    expect(b).not.toBe(c);
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it('el store de estado notifica a los suscriptores y permite leer el valor', () => {
    const store = createSyncStatusStore();
    const seen: string[] = [];
    const unsubscribe = store.subscribe((value) => seen.push(value.state));
    expect(store.get().state).toBe('idle');
    store.set({ ...store.get(), state: 'syncing', pending: 2 });
    store.set({ ...store.get(), state: 'synced', pending: 0 });
    expect(store.get()).toMatchObject({ state: 'synced', pending: 0 });
    expect(seen).toEqual(['idle', 'syncing', 'synced']);
    unsubscribe();
    store.set({ ...store.get(), state: 'offline' });
    expect(seen).toEqual(['idle', 'syncing', 'synced']);
  });

  it('rejectedAnswerText conserva el texto del estudiante para cada tipo', () => {
    expect(
      rejectedAnswerText({ type: 'attempt.recorded', payload: { attempt: { response: 'My answer' } } })
    ).toBe('My answer');
    expect(
      rejectedAnswerText({
        type: 'attempt.recorded',
        payload: { attempt: { response: ['word', 'other'] } }
      })
    ).toBe('["word","other"]');
    expect(
      rejectedAnswerText({ type: 'attempt.recorded', payload: { attempt: { response: null } } })
    ).toBe('');
    expect(
      rejectedAnswerText({ type: 'first_encounter.completed', payload: { now_you: 'A sentence.' } })
    ).toBe('A sentence.');
    expect(rejectedAnswerText({ type: 'session.completed', payload: { anything: 1 } })).toBe('');
    expect(rejectedAnswerText({ type: 'attempt.recorded', payload: null })).toBe('');
    expect(rejectedAnswerText({ type: 'attempt.recorded', payload: 'not-an-object' })).toBe('');
  });

  it('formatRejectedAt formatea ISO válidos y deja intacto lo inválido', () => {
    expect(formatRejectedAt('2026-12-24T10:00:00.000Z')).not.toBe('');
    expect(formatRejectedAt('no-es-fecha')).toBe('no-es-fecha');
  });
});
