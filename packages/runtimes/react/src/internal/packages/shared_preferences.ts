// `package:shared_preferences` adapter backed by `localStorage` with in-memory SSR fallback (Task 5).

const PREFIX = 'flutter.';

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  readonly length: number;
  key(index: number): string | null;
}

const memoryFallback = new Map<string, string>();

function storage(): StorageLike {
  const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
  if (ls !== undefined) return ls;
  return {
    getItem: (k) => memoryFallback.get(k) ?? null,
    setItem: (k, v) => void memoryFallback.set(k, v),
    removeItem: (k) => void memoryFallback.delete(k),
    clear: () => memoryFallback.clear(),
    get length() {
      return memoryFallback.size;
    },
    key: (i) => [...memoryFallback.keys()][i] ?? null,
  };
}

/** Flutter's `SharedPreferences` backed by `localStorage`. */
export class SharedPreferences {
  private static instance: SharedPreferences | null = null;

  public static async getInstance(): Promise<SharedPreferences> {
    if (SharedPreferences.instance === null) {
      SharedPreferences.instance = new SharedPreferences();
    }
    return SharedPreferences.instance;
  }

  public getString(key: string): string | null {
    return storage().getItem(`${PREFIX}${key}`);
  }

  public async setString(key: string, value: string): Promise<boolean> {
    storage().setItem(`${PREFIX}${key}`, value);
    return true;
  }

  public getInt(key: string): number | null {
    const raw = storage().getItem(`${PREFIX}${key}`);
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }

  public async setInt(key: string, value: number): Promise<boolean> {
    storage().setItem(`${PREFIX}${key}`, String(Math.trunc(value)));
    return true;
  }

  public getDouble(key: string): number | null {
    const raw = storage().getItem(`${PREFIX}${key}`);
    if (raw === null) return null;
    const parsed = Number.parseFloat(raw);
    return Number.isNaN(parsed) ? null : parsed;
  }

  public async setDouble(key: string, value: number): Promise<boolean> {
    storage().setItem(`${PREFIX}${key}`, String(value));
    return true;
  }

  public getBool(key: string): boolean | null {
    const raw = storage().getItem(`${PREFIX}${key}`);
    if (raw === null) return null;
    return raw === 'true';
  }

  public async setBool(key: string, value: boolean): Promise<boolean> {
    storage().setItem(`${PREFIX}${key}`, value ? 'true' : 'false');
    return true;
  }

  public getStringList(key: string): string[] | null {
    const raw = storage().getItem(`${PREFIX}${key}`);
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : null;
    } catch {
      return null;
    }
  }

  public async setStringList(key: string, value: readonly string[]): Promise<boolean> {
    storage().setItem(`${PREFIX}${key}`, JSON.stringify(value));
    return true;
  }

  public containsKey(key: string): boolean {
    return storage().getItem(`${PREFIX}${key}`) !== null;
  }

  public async remove(key: string): Promise<boolean> {
    storage().removeItem(`${PREFIX}${key}`);
    return true;
  }

  public async clear(): Promise<boolean> {
    for (const key of this.getKeys()) {
      storage().removeItem(`${PREFIX}${key}`);
    }
    return true;
  }

  public getKeys(): Set<string> {
    const s = storage();
    const keys = new Set<string>();
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k !== null && k.startsWith(PREFIX)) {
        keys.add(k.slice(PREFIX.length));
      }
    }
    return keys;
  }
}
