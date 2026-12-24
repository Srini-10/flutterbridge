import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DartStateError } from '../src/internal/core/dart_exceptions.js';
import { DartStream } from '../src/internal/core/dart_stream.js';

describe('Phase 4B-21: DartStream terminal operations (any, every, contains, fold, reduce, forEach, drain)', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;

  beforeEach(() => {
    (globalThis as { document?: unknown }).document = {};
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (prevDoc === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it('handles empty streams with Dart-compatible defaults and StateError for reduce', async () => {
    const empty = DartStream.empty<number>();

    const anyP = empty.any((x) => x > 0);
    const everyP = empty.every((x) => x > 0);
    const containsP = empty.contains(1);
    const foldP = empty.fold(42, (acc, x) => acc + x);
    const reduceP = empty.reduce((a, b) => a + b).then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    const seen: number[] = [];
    const forEachP = empty.forEach((x) => {
      seen.push(x);
    });
    const drainOmittedP = empty.drain();
    const drainNullP = empty.drain(null);
    const drainValP = empty.drain('done');

    await vi.runAllTimersAsync();

    await expect(anyP).resolves.toBe(false);
    await expect(everyP).resolves.toBe(true);
    await expect(containsP).resolves.toBe(false);
    await expect(foldP).resolves.toBe(42);
    const reduceResult = await reduceP;
    expect(reduceResult.ok).toBe(false);
    if (!reduceResult.ok) {
      expect(reduceResult.error).toBeInstanceOf(DartStateError);
      expect((reduceResult.error as Error).message).toBe('No element');
    }
    await expect(forEachP).resolves.toBeUndefined();
    expect(seen).toEqual([]);
    await expect(drainOmittedP).resolves.toBeUndefined();
    await expect(drainNullP).resolves.toBeNull();
    await expect(drainValP).resolves.toBe('done');
  });

  it('handles single-event and multi-event streams for all seven operations', async () => {
    const single = DartStream.value(7);
    const singleAny = single.any((x) => x === 7);
    const singleEvery = single.every((x) => x > 5);
    const singleContains = single.contains(7);
    const singleFold = single.fold(10, (acc, x) => acc + x);
    const singleCombine = vi.fn((a: number, b: number) => a + b);
    const singleReduce = single.reduce(singleCombine);
    const singleSeen: number[] = [];
    const singleForEach = single.forEach((x) => {
      singleSeen.push(x);
    });
    const singleDrain = single.drain(99);

    const multi = DartStream.fromIterable([1, 2, 3, 4]);
    const multiAnyTrue = multi.any((x) => x === 3);
    const multiAnyFalse = multi.any((x) => x > 9);
    const multiEveryTrue = multi.every((x) => x > 0);
    const multiEveryFalse = multi.every((x) => x < 3);
    const multiContainsTrue = multi.contains(4);
    const multiContainsFalse = multi.contains(5);
    const multiFold = multi.fold(':', (acc, x) => `${acc}${x}`);
    const multiReduce = multi.reduce((a, b) => a + b);
    const multiSeen: number[] = [];
    const multiForEach = multi.forEach((x) => {
      multiSeen.push(x);
    });
    const multiDrainOmitted = multi.drain();
    const multiDrainNull = multi.drain(null);
    const multiDrainValue = multi.drain('ok');

    await vi.runAllTimersAsync();

    await expect(singleAny).resolves.toBe(true);
    await expect(singleEvery).resolves.toBe(true);
    await expect(singleContains).resolves.toBe(true);
    await expect(singleFold).resolves.toBe(17);
    await expect(singleReduce).resolves.toBe(7);
    expect(singleCombine).not.toHaveBeenCalled();
    await expect(singleForEach).resolves.toBeUndefined();
    expect(singleSeen).toEqual([7]);
    await expect(singleDrain).resolves.toBe(99);

    await expect(multiAnyTrue).resolves.toBe(true);
    await expect(multiAnyFalse).resolves.toBe(false);
    await expect(multiEveryTrue).resolves.toBe(true);
    await expect(multiEveryFalse).resolves.toBe(false);
    await expect(multiContainsTrue).resolves.toBe(true);
    await expect(multiContainsFalse).resolves.toBe(false);
    await expect(multiFold).resolves.toBe(':1234');
    await expect(multiReduce).resolves.toBe(10);
    await expect(multiForEach).resolves.toBeUndefined();
    expect(multiSeen).toEqual([1, 2, 3, 4]);
    await expect(multiDrainOmitted).resolves.toBeUndefined();
    await expect(multiDrainNull).resolves.toBeNull();
    await expect(multiDrainValue).resolves.toBe('ok');
  });

  it('short-circuits any(), every(), and contains() and immediately cancels upstream periodic timers', async () => {
    const anyPromise = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).any((x) => x === 2);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    await expect(anyPromise).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const everyPromise = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).every((x) => x < 2);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(300);
    await expect(everyPromise).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    const containsPromise = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).contains(1);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    await expect(containsPromise).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses dartEquals for contains() including custom $eq, lists, and records', async () => {
    const makeBox = (n: number) => ({
      n,
      $eq(other: unknown) {
        return typeof other === 'object' && other !== null && (other as { n?: number }).n === this.n;
      },
    });
    const objStream = DartStream.fromIterable([makeBox(1), makeBox(2), makeBox(3)]);
    const listStream = DartStream.fromIterable([[1, 2], [3, 4]]);
    const recordStream = DartStream.fromIterable([{ a: 1, b: 'x' }, { a: 2, b: 'y' }]);

    const pObj = objStream.contains(makeBox(2));
    const pList = listStream.contains([3, 4]);
    const pRecord = recordStream.contains({ a: 2, b: 'y' });
    const pMiss = recordStream.contains({ a: 9, b: 'z' });

    await vi.runAllTimersAsync();

    await expect(pObj).resolves.toBe(true);
    await expect(pList).resolves.toBe(true);
    await expect(pRecord).resolves.toBe(true);
    await expect(pMiss).resolves.toBe(false);
  });

  it('cancels upstream timer and rejects on first upstream error for all seven operations', async () => {
    const makeErrStream = () =>
      DartStream.periodic({ inMilliseconds: 50 }, (i) => {
        if (i === 1) throw new Error('upstream-boom');
        return i;
      });

    const cases: Array<Promise<unknown>> = [
      makeErrStream().any((x) => x > 10),
      makeErrStream().every((x) => x >= 0),
      makeErrStream().contains(99),
      makeErrStream().fold(0, (a, b) => a + b),
      makeErrStream().reduce((a, b) => a + b),
      makeErrStream().forEach(() => undefined),
      makeErrStream().drain('never'),
    ];
    expect(vi.getTimerCount()).toBe(7);

    // Attach rejection handlers before advancing timers to avoid unhandled rejection notices.
    const settled = cases.map((p) =>
      p.then(
        () => 'resolved',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      ),
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(vi.getTimerCount()).toBe(0);
    await expect(Promise.all(settled)).resolves.toEqual(Array(7).fill('upstream-boom'));
  });

  it('cancels upstream timer and rejects when user callbacks throw (including $eq in contains)', async () => {
    const throwingEq = {
      $eq() {
        throw new Error('eq-boom');
      },
    };
    const cases: Array<{ promise: Promise<unknown>; expected: string }> = [
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, (i) => i).any(() => {
          throw new Error('any-boom');
        }),
        expected: 'any-boom',
      },
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, (i) => i).every(() => {
          throw new Error('every-boom');
        }),
        expected: 'every-boom',
      },
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, () => throwingEq).contains({
          $eq() {
            throw new Error('eq-boom');
          },
        }),
        expected: 'eq-boom',
      },
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, (i) => i).fold(0, () => {
          throw new Error('fold-boom');
        }),
        expected: 'fold-boom',
      },
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, (i) => i).reduce(() => {
          throw new Error('reduce-boom');
        }),
        expected: 'reduce-boom',
      },
      {
        promise: DartStream.periodic({ inMilliseconds: 50 }, (i) => i).forEach(() => {
          throw new Error('forEach-boom');
        }),
        expected: 'forEach-boom',
      },
    ];
    expect(vi.getTimerCount()).toBe(6);

    const settled = cases.map(({ promise }) =>
      promise.then(
        () => 'resolved',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      ),
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(vi.getTimerCount()).toBe(0);
    await expect(Promise.all(settled)).resolves.toEqual(cases.map((c) => c.expected));
  });

  it('distinguishes drain(), drain(null), and drain(value) on non-empty streams', async () => {
    const s = DartStream.fromIterable([10, 20, 30]);
    const omitted = s.drain();
    const explicitNull = s.drain(null);
    const nonNull = s.drain({ ok: true });

    await vi.runAllTimersAsync();

    expect(await omitted).toBeUndefined();
    expect(await explicitNull).toBeNull();
    expect(await nonNull).toEqual({ ok: true });
  });

  it('creates zero timers during SSR (document === undefined)', () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    delete (globalThis as { document?: unknown }).document;
    try {
      const s = DartStream.periodic({ inMilliseconds: 50 }, (i) => i);
      void s.any((x) => x > 1);
      void s.every((x) => x >= 0);
      void s.contains(1);
      void s.fold(0, (a, b) => a + b);
      void s.reduce((a, b) => a + b);
      void s.forEach(() => undefined);
      void s.drain('ssr');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      if (prevDoc !== undefined) {
        (globalThis as { document?: unknown }).document = prevDoc;
      }
    }
  });
});
