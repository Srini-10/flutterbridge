import { describe, expect, it } from 'vitest';

import { AsyncValue } from '../src/internal/riverpod/async_value.js';
import {
  Provider,
  ProviderContainer,
  StateNotifier,
  defineFamily,
  defineStateFamily,
  defineStateNotifierFamily,
} from '../src/internal/riverpod/container.js';

// Family-member overrides (`p(1).overrideWithValue(v)` / `p(1).overrideWith(create)` in
// `ProviderScope(overrides: [...])`), recorded from the real `riverpod` 2.6.1 on 2026-12-30 and replayed
// here scenario for scenario: the overridden member is replaced, its siblings are not; a nested scope
// shadows the outer override for that member only; a non-overridden dependent still resolves its watch in
// the container that owns the dependent (so it does not see a nested scope's member override, while a
// direct read in that scope does); an equal-but-not-identical family argument matches its override;
// duplicate overrides for one member keep the last; `exists` is false before the member is first read;
// invalidate/refresh rebuild from the override, never the original create; an `autoDispose` member's
// override is disposed and recreated like any other element.
//
// In Dart, member overrides exist for `Provider` (`overrideWithValue`/`overrideWith`), `StateProvider`,
// `StateNotifierProvider`, `FutureProvider` and `StreamProvider` families (`overrideWith(create)`); the
// notifier families override whole-family only (`family.overrideWith(factory)`), which remains unsupported
// here and is not approximated by these tests.

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('family-member overrides', () => {
  it('overrideWithValue replaces one member only; invalidate/refresh rebuild from the override', () => {
    const log: string[] = [];
    const p = defineFamily<number, number>('provider', (_ref, arg) => {
      log.push(`create p(${arg})`);
      return arg * 10;
    });
    const c = new ProviderContainer({ overrides: [p(1).overrideWithValue(111)] });
    expect(c.read(p(1))).toBe(111);
    expect(c.read(p(2))).toBe(20);
    c.invalidate(p(1));
    expect(c.read(p(1))).toBe(111);
    expect(c.refresh(p(1))).toBe(111);
    // The original create ran for the sibling only — never for the overridden member.
    expect(log).toEqual(['create p(2)']);
    c.dispose();
  });

  it('overrideWith(create) replaces one member; a dependent in the same container sees the override', () => {
    const log: string[] = [];
    const p = defineFamily<number, number>('provider', (_ref, arg) => {
      log.push(`create p(${arg})`);
      return arg * 10;
    });
    const q = new Provider<number>((ref) => ref.watch(p(1)) + 1);
    const c = new ProviderContainer({
      overrides: [
        p(1).overrideWith(() => {
          log.push('override create p(1)');
          return 200;
        }),
      ],
    });
    expect(c.read(q)).toBe(201);
    expect(c.read(p(1))).toBe(200);
    expect(c.read(p(3))).toBe(30);
    expect(log).toEqual(['override create p(1)', 'create p(3)']);
    c.dispose();
  });

  it('a nested scope shadows the outer override for that member only; the parent is unaffected', () => {
    const p = defineFamily<number, number>('provider', (_ref, arg) => arg * 10);
    const q = new Provider<number>((ref) => ref.watch(p(1)) + 1);
    const parent = new ProviderContainer({ overrides: [p(1).overrideWithValue(111)] });
    const child = new ProviderContainer({ parent, overrides: [p(1).overrideWithValue(222)] });
    expect(parent.read(p(1))).toBe(111);
    expect(parent.read(q)).toBe(112);
    expect(child.read(p(1))).toBe(222);
    expect(child.read(p(2))).toBe(20);
    // q is not overridden in the child, so its element — and its watch of p(1) — stays in the parent.
    expect(child.read(q)).toBe(112);
    expect(parent.read(p(1))).toBe(111);
    child.dispose();
    parent.dispose();
  });

  it('a nested member override does not leak into a non-overridden dependent, even read first in the child', () => {
    const p = defineFamily<number, number>('provider', (_ref, arg) => arg * 10);
    const q = new Provider<number>((ref) => ref.watch(p(1)) + 1);
    const parent = new ProviderContainer();
    const child = new ProviderContainer({ parent, overrides: [p(1).overrideWithValue(222)] });
    expect(child.read(q)).toBe(11);
    expect(child.read(p(1))).toBe(222);
    expect(parent.read(p(1))).toBe(10);
    expect(parent.read(q)).toBe(11);
    expect(child.read(q)).toBe(11);
    child.dispose();
    parent.dispose();
  });

  it('a dependent itself overridden in the child resolves its watch in the child', () => {
    const p = defineFamily<number, number>('provider', (_ref, arg) => arg * 10);
    const q = new Provider<number>((ref) => ref.watch(p(1)) + 1);
    const parent = new ProviderContainer();
    const child = new ProviderContainer({
      parent,
      overrides: [p(1).overrideWithValue(222), q.overrideWith((ref) => ref.watch(p(1)) + 1000)],
    });
    expect(child.read(q)).toBe(1222);
    expect(child.read(p(1))).toBe(222);
    expect(parent.read(q)).toBe(11);
    expect(parent.read(p(1))).toBe(10);
    child.dispose();
    parent.dispose();
  });

  it('an equal-but-not-identical family argument matches its override', () => {
    class Key {
      constructor(readonly n: number) {}
      $eq(other: unknown): boolean {
        return other instanceof Key && other.n === this.n;
      }
      get hashCode(): number {
        return this.n;
      }
    }
    const p = defineFamily<number, Key>('provider', (_ref, arg) => arg.n * 10);
    const c = new ProviderContainer({ overrides: [p(new Key(1)).overrideWithValue(999)] });
    expect(c.read(p(new Key(1)))).toBe(999);
    expect(c.read(p(new Key(2)))).toBe(20);
    c.dispose();
  });

  it('duplicate overrides for one member keep the last; different members coexist', () => {
    const p = defineFamily<number, number>('provider', (_ref, arg) => arg * 10);
    const c = new ProviderContainer({
      overrides: [p(1).overrideWithValue(1), p(2).overrideWithValue(22), p(1).overrideWithValue(2)],
    });
    expect(c.read(p(1))).toBe(2);
    expect(c.read(p(2))).toBe(22);
    expect(c.read(p(3))).toBe(30);
    c.dispose();
  });

  it('exists is false for an overridden member before it is read; listen fires with the override value', () => {
    const p = defineFamily<number, number>('provider', (_ref, arg) => arg * 10);
    const c = new ProviderContainer({ overrides: [p(1).overrideWithValue(111)] });
    expect(c.exists(p(1))).toBe(false);
    expect(c.exists(p(2))).toBe(false);
    const seen: string[] = [];
    const sub = c.listen(p(1), (prev, next) => seen.push(`${prev} -> ${next}`), { fireImmediately: true });
    expect(seen).toEqual(['null -> 111']);
    expect(c.exists(p(1))).toBe(true);
    sub.close();
    c.dispose();
  });

  it('an autoDispose member override is disposed after the last listener and recreated on re-read', async () => {
    const log: string[] = [];
    const ad = defineFamily<number, number>(
      'provider',
      (ref, arg) => {
        ref.onDispose(() => log.push(`dispose ad(${arg}) orig`));
        return arg;
      },
      { autoDispose: true },
    );
    const c = new ProviderContainer({
      overrides: [
        ad(1).overrideWith((ref) => {
          ref.onDispose(() => log.push('dispose ad(1) override'));
          log.push('create ad(1) override');
          return 77;
        }),
      ],
    });
    expect(c.read(ad(1))).toBe(77);
    expect(c.read(ad(2))).toBe(2);
    await flush();
    expect(log).toEqual(['create ad(1) override', 'dispose ad(1) override', 'dispose ad(2) orig']);
    expect(c.read(ad(1))).toBe(77);
    await flush();
    expect(log).toEqual([
      'create ad(1) override',
      'dispose ad(1) override',
      'dispose ad(2) orig',
      'create ad(1) override',
      'dispose ad(1) override',
    ]);
    c.dispose();
  });

  it('a StateProvider family member override supplies the initial state; mutation and invalidate stay per-member', () => {
    const sp = defineStateFamily<number, number>((_ref, arg) => arg * 10);
    const c = new ProviderContainer({ overrides: [sp(1).overrideWith(() => 5)] });
    expect(c.read(sp(1))).toBe(5);
    expect(c.read(sp(2))).toBe(20);
    c.read(sp(1).notifier).state = 6;
    expect(c.read(sp(1))).toBe(6);
    expect(c.read(sp(2))).toBe(20);
    c.invalidate(sp(1));
    expect(c.read(sp(1))).toBe(5);
    c.dispose();
  });

  it('a StateNotifierProvider family member override supplies that member\u2019s notifier only', () => {
    class Counter extends StateNotifier<number> {
      constructor(seed: number) {
        super(seed);
      }
      bump(): void {
        (this as unknown as { state: number }).state = this.state + 1;
      }
    }
    const np = defineStateNotifierFamily<Counter, number>((_ref, arg) => new Counter(arg * 10));
    const c = new ProviderContainer({ overrides: [np(1).overrideWith(() => new Counter(5))] });
    expect(c.read(np(1))).toBe(5);
    expect(c.read(np(2))).toBe(20);
    c.read(np(1).notifier).bump();
    expect(c.read(np(1))).toBe(6);
    expect(c.read(np(2))).toBe(20);
    c.dispose();
  });

  it('a FutureProvider family member override replaces that member\u2019s future only', async () => {
    const fp = defineFamily<AsyncValue<number>, number>('future', async (_ref, arg) => arg * 10);
    const c = new ProviderContainer({ overrides: [fp(1).overrideWith(async () => 42)] });
    expect(c.read(fp(1)).isLoading).toBe(true);
    expect(c.read(fp(2)).isLoading).toBe(true);
    await flush();
    expect(c.read(fp(1)).valueOrNull).toBe(42);
    expect(c.read(fp(2)).valueOrNull).toBe(20);
    c.dispose();
  });
});
