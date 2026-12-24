// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DartRangeError, DartStream } from '../src/index.js';

const flushMicrotasks = async (turns = 12): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Phase 4B-15: DartStream transformations (map, where, skip, distinct)', () => {
  it('map transforms values in order and routes callback throws as stream errors', async () => {
    const data: number[] = [];
    const errors: string[] = [];
    let done = false;
    DartStream.fromIterable([1, 2, 3])
      .map((x) => {
        if (x === 2) throw new Error('map-boom');
        return x * 10;
      })
      .listen(
        (v) => data.push(v),
        (e) => errors.push((e as Error).message),
        () => {
          done = true;
        },
      );
    await flushMicrotasks();
    expect(data).toEqual([10, 30]);
    expect(errors).toEqual(['map-boom']);
    expect(done).toBe(true);
  });

  it('where filters events and routes predicate throws as stream errors', async () => {
    const data: number[] = [];
    const errors: string[] = [];
    DartStream.fromIterable([1, 2, 3, 4])
      .where((x) => {
        if (x === 3) throw new Error('where-boom');
        return x % 2 === 0;
      })
      .listen(
        (v) => data.push(v),
        (e) => errors.push((e as Error).message),
      );
    await flushMicrotasks();
    expect(data).toEqual([2, 4]);
    expect(errors).toEqual(['where-boom']);
  });

  it('skip(0), skip(n), and negative counts match Dart _SkipStream semantics', async () => {
    expect(() => DartStream.fromIterable([1, 2]).skip(-1)).toThrow(DartRangeError);

    const s0: number[] = [];
    DartStream.fromIterable([1, 2, 3]).skip(0).listen((v) => s0.push(v));
    await flushMicrotasks();
    expect(s0).toEqual([1, 2, 3]);

    const s2: number[] = [];
    DartStream.fromIterable([1, 2, 3, 4]).skip(2).listen((v) => s2.push(v));
    await flushMicrotasks();
    expect(s2).toEqual([3, 4]);

    // Errors pass through and do NOT count toward skip().
    const errData: string[] = [];
    const errMsgs: string[] = [];
    DartStream.periodic({ inMilliseconds: 50 }, (i) => {
      if (i === 0) throw new Error('err-before-data');
      return `v${i}`;
    })
      .skip(1)
      .take(1)
      .listen(
        (v) => errData.push(v),
        (e) => errMsgs.push((e as Error).message),
      );
    vi.advanceTimersByTime(150);
    expect(errMsgs).toEqual(['err-before-data']);
    expect(errData).toEqual(['v2']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('distinct suppresses consecutive equal values using dartEquals and optional comparator', async () => {
    const nums: number[] = [];
    DartStream.fromIterable([1, 1, 2, 2, 1, 3, 3]).distinct().listen((v) => nums.push(v));
    await flushMicrotasks();
    expect(nums).toEqual([1, 2, 1, 3]);

    // Structural Dart equality for arrays/records (differs from JS ===).
    const lists: number[][] = [];
    DartStream.fromIterable([[1, 2], [1, 2], [2, 3], [2, 3]]).distinct().listen((v) => lists.push(v));
    await flushMicrotasks();
    expect(lists).toEqual([[1, 2], [2, 3]]);

    // Custom comparator + error forwarding without updating previous.
    const words: string[] = [];
    const errs: string[] = [];
    DartStream.fromIterable(['a', 'A', 'boom', 'b', 'B'])
      .distinct((prev, next) => {
        if (next === 'boom') throw new Error('cmp-boom');
        return prev.toLowerCase() === next.toLowerCase();
      })
      .listen(
        (v) => words.push(v),
        (e) => errs.push((e as Error).message),
      );
    await flushMicrotasks();
    expect(words).toEqual(['a', 'b']);
    expect(errs).toEqual(['cmp-boom']);
  });

  it('chains periodic().where().map().take(), cancels upstream timer, and emits no stale events', () => {
    const data: number[] = [];
    let done = false;
    DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .where((i) => i % 2 === 0)
      .map((i) => i * 10)
      .take(3)
      .listen(
        (v) => data.push(v),
        undefined,
        () => {
          done = true;
        },
      );

    vi.advanceTimersByTime(500);
    expect(data).toEqual([0, 20, 40]);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(1000);
    expect(data).toEqual([0, 20, 40]);
  });

  it('keeps subscribers independent and propagates early cancel through chains', () => {
    const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).where((i) => i >= 0).map((i) => i + 1);
    const a: number[] = [];
    const b: number[] = [];

    const subA = stream.listen((v) => {
      a.push(v);
      if (v === 2) subA.cancel();
    });
    vi.advanceTimersByTime(150);
    const subB = stream.listen((v) => b.push(v));
    vi.advanceTimersByTime(200);

    expect(a).toEqual([1, 2]);
    expect(b).toEqual([1, 2]);
    subB.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('supports async iteration and early return() through chained transformations', async () => {
    const iter = DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .where((i) => i % 2 === 0)
      .map((i) => i * 10)
      .take(2)[Symbol.asyncIterator]();

    const p1 = iter.next();
    vi.advanceTimersByTime(100);
    expect(await p1).toEqual({ value: 0, done: false });

    const p2 = iter.next();
    vi.advanceTimersByTime(200);
    expect(await p2).toEqual({ value: 20, done: false });

    expect(await iter.next()).toEqual({ value: undefined, done: true });
    expect(vi.getTimerCount()).toBe(0);

    const early = DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .map((i) => i + 1)[Symbol.asyncIterator]();
    const q1 = early.next();
    vi.advanceTimersByTime(100);
    expect(await q1).toEqual({ value: 1, done: false });
    await early.return?.(undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
});
