// `package:supabase_flutter` / `package:supabase` adapter backed by `fetch` (P2-3).
//
// Speaks Supabase's real PostgREST (`/rest/v1/<table>`) and GoTrue (`/auth/v1/*`) HTTP APIs.
// No external SDK dependency is required and no backend responses are invented or mocked.

/** Minimal representation of a Supabase auth user returned by GoTrue. */
export interface SupabaseUser {
  readonly id: string;
  readonly email?: string;
  readonly [key: string]: unknown;
}

/** Minimal representation of a Supabase auth session returned by GoTrue. */
export interface SupabaseSession {
  readonly access_token: string;
  readonly refresh_token?: string;
  readonly token_type?: string;
  readonly user: SupabaseUser;
  readonly [key: string]: unknown;
}

/** Result of a GoTrue auth call. */
export class AuthResponse {
  public readonly session: SupabaseSession | null;
  public readonly user: SupabaseUser | null;

  public constructor(options: {
    readonly session?: SupabaseSession | null;
    readonly user?: SupabaseUser | null;
  } = {}) {
    this.session = options.session ?? null;
    this.user = options.user ?? options.session?.user ?? null;
  }
}

/** Error thrown when Supabase returns a non-2xx HTTP response. */
export class SupabaseError extends Error {
  public readonly status: number;
  public readonly body: string;

  public constructor(status: number, message: string, body = '') {
    super(message);
    this.name = 'SupabaseError';
    this.status = status;
    this.body = body;
  }
}

export interface SupabaseAuthCredentials {
  readonly email: string;
  readonly password: string;
}

export interface SupabaseInitializeOptions {
  readonly url: string;
  readonly anonKey: string;
}

export interface SupabaseOrderOptions {
  readonly ascending?: boolean;
}

/**
 * Thenable query builder mirroring Supabase's `PostgrestFilterBuilder` over PostgREST HTTP.
 *
 * Awaiting a builder executes the configured request against `${url}/rest/v1/${table}`.
 */
export class SupabaseQueryBuilder implements PromiseLike<unknown> {
  private readonly baseUrl: string;
  private readonly table: string;
  private readonly getHeaders: () => Record<string, string>;
  private method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET';
  private bodyValue: unknown = undefined;
  private readonly filters: Array<[string, string]> = [];
  private selectColumns: string | undefined;
  private orderClause: string | undefined;
  private limitCount: number | undefined;

  public constructor(
    baseUrl: string,
    table: string,
    getHeaders: () => Record<string, string>,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.table = table;
    this.getHeaders = getHeaders;
  }

  public select(columns = '*'): this {
    this.selectColumns = columns;
    return this;
  }

  public insert(values: unknown): this {
    this.method = 'POST';
    this.bodyValue = values;
    return this;
  }

  public update(values: unknown): this {
    this.method = 'PATCH';
    this.bodyValue = values;
    return this;
  }

  public delete(): this {
    this.method = 'DELETE';
    return this;
  }

  public eq(column: string, value: unknown): this {
    this.filters.push([column, `eq.${String(value)}`]);
    return this;
  }

  public order(column: string, options: SupabaseOrderOptions = {}): this {
    const direction = options.ascending === false ? 'desc' : 'asc';
    this.orderClause = `${column}.${direction}`;
    return this;
  }

  public limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  private buildUrl(): string {
    const params = new URLSearchParams();
    if (this.selectColumns !== undefined) params.set('select', this.selectColumns);
    for (const [col, expr] of this.filters) params.append(col, expr);
    if (this.orderClause !== undefined) params.set('order', this.orderClause);
    if (this.limitCount !== undefined) params.set('limit', String(this.limitCount));
    const qs = params.toString();
    return `${this.baseUrl}/rest/v1/${encodeURIComponent(this.table)}${qs === '' ? '' : `?${qs}`}`;
  }

  public async execute(): Promise<unknown> {
    const headers: Record<string, string> = {
      ...this.getHeaders(),
      ...(this.bodyValue === undefined ? {} : { 'content-type': 'application/json' }),
      ...(this.method !== 'GET' && this.selectColumns !== undefined
        ? { prefer: 'return=representation' }
        : {}),
    };
    const res = await fetch(this.buildUrl(), {
      method: this.method,
      headers,
      ...(this.bodyValue === undefined ? {} : { body: JSON.stringify(this.bodyValue) }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new SupabaseError(res.status, `Supabase ${this.method} ${this.table} failed (${res.status})`, text);
    }
    if (text === '') return null;
    return JSON.parse(text) as unknown;
  }

  public then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

/** GoTrue authentication client backed by Supabase's `/auth/v1/*` endpoints. */
export class GoTrueClient {
  private readonly baseUrl: string;
  private readonly anonKey: string;
  private session: SupabaseSession | null = null;
  private readonly listeners = new Set<(event: string, session: SupabaseSession | null) => void>();

  public constructor(baseUrl: string, anonKey: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.anonKey = anonKey;
  }

  public get currentSession(): SupabaseSession | null {
    return this.session;
  }

  public get currentUser(): SupabaseUser | null {
    return this.session?.user ?? null;
  }

  public onAuthStateChange(
    listener: (event: string, session: SupabaseSession | null) => void,
  ): { subscription: { unsubscribe(): void } } {
    this.listeners.add(listener);
    return {
      subscription: {
        unsubscribe: () => {
          this.listeners.delete(listener);
        },
      },
    };
  }

  private notify(event: string): void {
    for (const listener of this.listeners) listener(event, this.session);
  }

  private authHeaders(): Record<string, string> {
    const token = this.session?.access_token ?? this.anonKey;
    return {
      apikey: this.anonKey,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };
  }

  public async signInWithPassword(credentials: SupabaseAuthCredentials): Promise<AuthResponse> {
    const res = await fetch(`${this.baseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: this.anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new SupabaseError(res.status, `Supabase signInWithPassword failed (${res.status})`, text);
    }
    const data = JSON.parse(text) as SupabaseSession;
    this.session = data;
    this.notify('SIGNED_IN');
    return new AuthResponse({ session: data, user: data.user });
  }

  public async signUp(credentials: SupabaseAuthCredentials): Promise<AuthResponse> {
    const res = await fetch(`${this.baseUrl}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: this.anonKey, 'content-type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new SupabaseError(res.status, `Supabase signUp failed (${res.status})`, text);
    }
    const data = JSON.parse(text) as { session?: SupabaseSession | null; user?: SupabaseUser | null };
    const session = data.session ?? null;
    const user = data.user ?? session?.user ?? null;
    if (session !== null) {
      this.session = session;
      this.notify('SIGNED_IN');
    }
    return new AuthResponse({ session, user });
  }

  public async signOut(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/auth/v1/logout`, {
      method: 'POST',
      headers: this.authHeaders(),
    });
    if (!res.ok && res.status !== 401) {
      const text = await res.text();
      throw new SupabaseError(res.status, `Supabase signOut failed (${res.status})`, text);
    }
    this.session = null;
    this.notify('SIGNED_OUT');
  }
}

/** `package:supabase_flutter`'s `SupabaseClient` backed by `fetch`. */
export class SupabaseClient {
  public readonly url: string;
  public readonly anonKey: string;
  public readonly auth: GoTrueClient;

  public constructor(url: string, anonKey: string) {
    this.url = url.replace(/\/+$/, '');
    this.anonKey = anonKey;
    this.auth = new GoTrueClient(this.url, this.anonKey);
  }

  public from(table: string): SupabaseQueryBuilder {
    return new SupabaseQueryBuilder(this.url, table, () => ({
      apikey: this.anonKey,
      authorization: `Bearer ${this.auth.currentSession?.access_token ?? this.anonKey}`,
    }));
  }
}

/** `package:supabase_flutter`'s `Supabase` singleton facade. */
export class Supabase {
  private static _instance: Supabase | null = null;
  public readonly client: SupabaseClient;

  private constructor(client: SupabaseClient) {
    this.client = client;
  }

  public static async initialize(options: SupabaseInitializeOptions): Promise<Supabase> {
    Supabase._instance = new Supabase(new SupabaseClient(options.url, options.anonKey));
    return Supabase._instance;
  }

  public static get instance(): Supabase {
    if (Supabase._instance === null) {
      throw new Error('Supabase.initialize() must be called before reading Supabase.instance.');
    }
    return Supabase._instance;
  }

  public static resetForTesting(): void {
    Supabase._instance = null;
  }
}
