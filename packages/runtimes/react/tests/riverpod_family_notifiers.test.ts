import { describe, expect, expectTypeOf, it } from 'vitest';

import { AsyncValue } from '../src/internal/riverpod/async_value.js';
import {
  AutoDisposeFamilyAsyncNotifier,
  AutoDisposeFamilyNotifier,
  AutoDisposeFamilyStreamNotifier,
  FamilyAsyncNotifier,
  FamilyNotifier,
  FamilyStreamNotifier,
  ProviderContainer,
  defineAsyncNotifierFamily,
  defineNotifierFamily,
  defineStreamNotifierFamily,
  type StreamLike,
} from '../src/internal/riverpod/container.js';

// Family notifiers: `NotifierProvider.family<N, S, A>(N.new)` and its async/stream siblings, where
// `N extends FamilyNotifier<S, A>` (or the `AutoDispose…` flavour) and `build(arg)` receives the
// family argument. The container machinery underneath (family-key equality, autoDispose timing,
// AsyncValue construction) is the identical, already-oracle-verified machinery the other family
// kinds use; this file proves the family-notifier surface reaches it: the argument is attached
// before `build(arg)`, readable as `arg` afterwards, and each member's state is its own.

class Counter extends FamilyNotifier<number, string> {
  override build(id: string): number {
    return id.length;
  }
  bump(): void {
    this.state = this.state + 1;
  }
  label(): string {
    return `${this.arg}:${this.state}`;
  }
}

describe('defineNotifierFamily', () => {
  it('build(arg) receives the family argument; different arguments are independent members', () => {
    const family = defineNotifierFamily(() => new Counter());
    // `A` comes from `Counter`'s own `FamilyNotifier<number, string>` base — `create` never mentions it.
    expectTypeOf(family).parameter(0).toEqualTypeOf<string>();
    const container = new ProviderContainer();
    expect(container.read(family('ab'))).toBe(2);
    expect(container.read(family('abcd'))).toBe(4);
    container.read(family('ab').notifier).bump();
    expect(container.read(family('ab'))).toBe(3);
    expect(container.read(family('abcd'))).toBe(4);
    container.dispose();
  });

  it('the same argument (by ==, not identity) reads the same member', () => {
    const family = defineNotifierFamily(() => new Counter());
    const container = new ProviderContainer();
    container.read(family('abc').notifier).bump();
    expect(container.read(family(`${'ab'}c`))).toBe(4);
    container.dispose();
  });

  it('arg is readable from an ordinary method after build(arg), and names this member', () => {
    const family = defineNotifierFamily(() => new Counter());
    const container = new ProviderContainer();
    expect(container.read(family('xy').notifier).label()).toBe('xy:2');
    expect(container.read(family('z').notifier).arg).toBe('z');
    container.dispose();
  });

  it('arg throws before build(arg) runs — the Dart late-field read-before-initialisation error', () => {
    const bare = new Counter();
    expect(() => bare.arg).toThrow(/not available before `build\(arg\)`/);
  });

  it('invalidate and refresh rebuild only the named member, with its own argument again', () => {
    const family = defineNotifierFamily(() => new Counter());
    const container = new ProviderContainer();
    container.read(family('ab').notifier).bump();
    container.read(family('abcd').notifier).bump();
    expect(container.refresh(family('ab'))).toBe(2);
    expect(container.read(family('abcd'))).toBe(5);
    container.invalidate(family('abcd'));
    expect(container.read(family('abcd'))).toBe(4);
    expect(container.read(family('ab'))).toBe(2);
    container.dispose();
  });

  it('autoDispose disposes a member when its last listener leaves; a later read rebuilds it fresh', async () => {
    let constructions = 0;
    class Fresh extends AutoDisposeFamilyNotifier<number, string> {
      override build(id: string): number {
        constructions += 1;
        return constructions * 10 + id.length;
      }
    }
    const family = defineNotifierFamily(() => new Fresh(), { autoDispose: true });
    const container = new ProviderContainer();
    const sub = container.listen(family('ab'), () => {});
    expect(container.read(family('ab'))).toBe(12);
    sub.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.read(family('ab'))).toBe(22);
    container.dispose();
  });
});

class Loader extends FamilyAsyncNotifier<number, string> {
  override async build(id: string): Promise<number> {
    if (id === 'bad') throw new Error('load-boom');
    return id.length;
  }
  describe(): string {
    return `loader:${this.arg}`;
  }
}

describe('defineAsyncNotifierFamily', () => {
  it('each member loads independently: loading, then its own data or error', async () => {
    const family = defineAsyncNotifierFamily(() => new Loader());
    expectTypeOf(family).parameter(0).toEqualTypeOf<string>();
    const container = new ProviderContainer();
    const good = container.listen(family('abc'), () => {});
    const bad = container.listen(family('bad'), () => {});
    expect(container.read(family('abc')).isLoading).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.read(family('abc')).valueOrNull).toBe(3);
    expect(container.read(family('bad')).hasError).toBe(true);
    expect(String(container.read(family('bad')).error)).toContain('load-boom');
    expect(container.read(family('abc').notifier).describe()).toBe('loader:abc');
    good.close();
    bad.close();
    container.dispose();
  });

  it('autoDispose family async notifier rebuilds fresh per member after disposal', async () => {
    let constructions = 0;
    class Fresh extends AutoDisposeFamilyAsyncNotifier<number, number> {
      override build(seed: number): number {
        constructions += 1;
        return constructions * 100 + seed;
      }
    }
    const family = defineAsyncNotifierFamily(() => new Fresh(), { autoDispose: true });
    const container = new ProviderContainer();
    const sub = container.listen(family(7), () => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.read(family(7)).valueOrNull).toBe(107);
    sub.close();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const sub2 = container.listen(family(7), () => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.read(family(7)).valueOrNull).toBe(207);
    sub2.close();
    container.dispose();
  });
});

interface ControlledStream<T> {
  readonly stream: StreamLike<T>;
  emit(value: T): void;
  fail(error: unknown): void;
}

function controlled<T>(): ControlledStream<T> {
  let onData: ((value: T) => void) | undefined;
  let onError: ((error: unknown) => void) | undefined;
  return {
    stream: {
      listen(data, error) {
        onData = data;
        onError = error;
        return { cancel: () => undefined };
      },
    },
    emit: (value) => onData?.(value),
    fail: (error) => onError?.(error),
  };
}

describe('defineStreamNotifierFamily', () => {
  it('each member is fed by its own stream, built from its own argument', () => {
    const streams = new Map<string, ControlledStream<number>>();
    class Ticker extends FamilyStreamNotifier<number, string> {
      override build(id: string): StreamLike<number> {
        const ctrl = controlled<number>();
        streams.set(id, ctrl);
        return ctrl.stream;
      }
      who(): string {
        return this.arg;
      }
    }
    const family = defineStreamNotifierFamily(() => new Ticker());
    const container = new ProviderContainer();
    const a = container.listen(family('a'), () => {});
    const b = container.listen(family('b'), () => {});
    expect(container.read(family('a')).isLoading).toBe(true);
    streams.get('a')?.emit(1);
    streams.get('b')?.emit(2);
    expect(container.read(family('a')).valueOrNull).toBe(1);
    expect(container.read(family('b')).valueOrNull).toBe(2);
    streams.get('a')?.fail(new Error('tick-boom'));
    expect(container.read(family('a')).hasError).toBe(true);
    expect(container.read(family('b')).valueOrNull).toBe(2);
    expect(container.read(family('b').notifier).who()).toBe('b');
    a.close();
    b.close();
    container.dispose();
  });

  it('autoDispose family stream notifier: direct state assignment reaches only its member', () => {
    class Manual extends AutoDisposeFamilyStreamNotifier<number, string> {
      override build(id: string): StreamLike<number> {
        void id;
        return controlled<number>().stream;
      }
      set(next: number): void {
        this.state = AsyncValue.data(next);
      }
    }
    const family = defineStreamNotifierFamily(() => new Manual(), { autoDispose: true });
    const container = new ProviderContainer();
    const a = container.listen(family('a'), () => {});
    const b = container.listen(family('b'), () => {});
    container.read(family('a').notifier).set(9);
    expect(container.read(family('a')).valueOrNull).toBe(9);
    expect(container.read(family('b')).isLoading).toBe(true);
    a.close();
    b.close();
    container.dispose();
  });
});
