import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Supabase, SupabaseError } from '../src/index.js';

const mockResponse = (status: number, body: unknown): Response =>
  status === 204
    ? new Response(null, { status })
    : new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });

describe('P2-3: supabase_flutter runtime adapter', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    Supabase.resetForTesting();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    Supabase.resetForTesting();
  });

  it('throws when reading Supabase.instance before initialize()', () => {
    expect(() => Supabase.instance).toThrow(/Supabase\.initialize/);
  });

  it('builds PostgREST select/eq/order/limit and insert/update/delete requests', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return mockResponse(200, [{ id: 1, title: 'Hello' }]);
    }) as unknown as typeof fetch;

    await Supabase.initialize({ url: 'https://proj.supabase.co/', anonKey: 'anon-key' });
    const client = Supabase.instance.client;

    const rows = await client
      .from('todos')
      .select('id,title')
      .eq('done', false)
      .order('id', { ascending: false })
      .limit(10);

    expect(rows).toEqual([{ id: 1, title: 'Hello' }]);
    expect(calls[0]?.url).toBe(
      'https://proj.supabase.co/rest/v1/todos?select=id%2Ctitle&done=eq.false&order=id.desc&limit=10',
    );
    expect(calls[0]?.init?.method).toBe('GET');
    expect((calls[0]?.init?.headers as Record<string, string>).apikey).toBe('anon-key');
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer anon-key');

    await client.from('todos').insert({ title: 'New' }).select('*');
    expect(calls[1]?.init?.method).toBe('POST');
    expect((calls[1]?.init?.headers as Record<string, string>).prefer).toBe('return=representation');
    expect(calls[1]?.init?.body).toBe(JSON.stringify({ title: 'New' }));

    await client.from('todos').update({ done: true }).eq('id', 1);
    expect(calls[2]?.init?.method).toBe('PATCH');
    expect(calls[2]?.url).toBe('https://proj.supabase.co/rest/v1/todos?id=eq.1');

    await client.from('todos').delete().eq('id', 1);
    expect(calls[3]?.init?.method).toBe('DELETE');
  });

  it('handles auth signInWithPassword, session token forwarding, listeners, and signOut', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const session = {
      access_token: 'user-jwt',
      user: { id: 'u-1', email: 'a@b.com' },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      const url = String(input);
      if (url.includes('/auth/v1/token')) return mockResponse(200, session);
      if (url.includes('/auth/v1/logout')) return mockResponse(204, '');
      return mockResponse(200, []);
    }) as unknown as typeof fetch;

    await Supabase.initialize({ url: 'https://proj.supabase.co', anonKey: 'anon-key' });
    const client = Supabase.instance.client;

    const events: string[] = [];
    const { subscription } = client.auth.onAuthStateChange((event) => events.push(event));

    const res = await client.auth.signInWithPassword({ email: 'a@b.com', password: 'secret' });
    expect(res.user?.id).toBe('u-1');
    expect(client.auth.currentUser?.email).toBe('a@b.com');
    expect(events).toEqual(['SIGNED_IN']);

    await client.from('todos').select('*');
    expect((calls[1]?.init?.headers as Record<string, string>).authorization).toBe('Bearer user-jwt');

    await client.auth.signOut();
    expect(client.auth.currentSession).toBeNull();
    expect(events).toEqual(['SIGNED_IN', 'SIGNED_OUT']);

    subscription.unsubscribe();
  });

  it('throws SupabaseError on non-2xx responses', async () => {
    globalThis.fetch = vi.fn(async () => mockResponse(404, { message: 'not found' })) as unknown as typeof fetch;
    await Supabase.initialize({ url: 'https://proj.supabase.co', anonKey: 'anon-key' });
    await expect(Supabase.instance.client.from('missing').select()).rejects.toBeInstanceOf(SupabaseError);
  });
});
