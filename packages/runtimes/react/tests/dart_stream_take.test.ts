// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DartStream } from '../src/index.js';

const flushMicrotasks = async (turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Phase 4B-13: DartStream.take(count)', () => {
  it('take(0) cancels upstream immediately and completes asynchronously with zero data events', async () => {
    const events: number[] = [];
    let done = false;
    DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .take(0)
      .listen(
        (v) => events.push(v),
        undefined,
        () => {
          done = true;
        },
      );

    expect(vi.getTimerCount()).toBe(0);
    expect(done).toBe(false);
    await flushMicrotasks(2);
    expect(events).toEqual([]);
    expect(done).toBe(true);
    vi.advanceTimersByTime(500);
    expect(events).toEqual([]);

    // Closing Phase 4B-13 gap #1: cancelling take(0) before microtask flush suppresses onDone.
    let suppressedDone = false;
    const subEarly = DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .take(0)
      .listen(
        () => undefined,
        undefined,
        () => {
          suppressedDone = true;
        },
      );
    expect(vi.getTimerCount()).toBe(0);
    subEarly.cancel();
    await flushMicrotasks(2);
    expect(suppressedDone).toBe(false);

    // Closing Phase 4B-13 gap #2: async iteration of periodic().take(0) completes immediately with 0 timers.
    const iter = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).take(0)[Symbol.asyncIterator]();
    expect(await iter.next()).toEqual({ value: undefined, done: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('take(1) and take(3) on Stream.periodic emit exact events, cancel timer, and complete', () => {
    const one: number[] = [];
    let doneOne = false;
    DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .take(1)
      .listen(
        (v) => one.push(v),
        undefined,
        () => {
          doneOne = true;
        },
      );

    vi.advanceTimersByTime(100);
    expect(one).toEqual([0]);
    expect(doneOne).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const three: number[] = [];
    let doneThree = false;
    DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .take(3)
      .listen(
        (v) => three.push(v),
        undefined,
        () => {
          doneThree = true;
        },
      );

    vi.advanceTimersByTime(200);
    expect(three).toEqual([0, 1]);
    expect(doneThree).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(100);
    expect(three).toEqual([0, 1, 2]);
    expect(doneThree).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(500);
    expect(three).toEqual([0, 1, 2]);
  });

  it('matches Dart _TakeStream for negative counts (drops data, forwards errors and done)', async () => {
    const data: number[] = [];
    let done = false;
    DartStream.fromIterable([1, 2, 3])
      .take(-2)
      .listen(
        (v) => data.push(v),
        undefined,
        () => {
          done = true;
        },
      );
    await flushMicrotasks(10);
    expect(data).toEqual([]);
    expect(done).toBe(true);

    const errors: unknown[] = [];
    DartStream.error(new Error('neg-err'))
      .take(-1)
      .listen(() => undefined, (e) => errors.push(e));
    await flushMicrotasks(4);
    expect((errors[0] as Error).message).toBe('neg-err');
  });

  it('forwards errors without counting them toward the take limit', () => {
    const data: string[] = [];
    const errors: string[] = [];
    let done = false;
    DartStream.periodic({ inMilliseconds: 100 }, (i) => {
      if (i === 1) throw new Error('err-1');
      return `ok:${i}`;
    })
      .take(2)
      .listen(
        (v) => data.push(v),
        (e) => errors.push((e as Error).message),
        () => {
          done = true;
        },
      );

    vi.advanceTimersByTime(300);
    expect(data).toEqual(['ok:0', 'ok:2']);
    expect(errors).toEqual(['err-1']);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels upstream immediately on early downstream cancel', () => {
    const data: number[] = [];
    let done = false;
    const sub = DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .take(5)
      .listen(
        (v) => {
          data.push(v);
          if (v === 1) sub.cancel();
        },
        undefined,
        () => {
          done = true;
        },
      );

    vi.advanceTimersByTime(500);
    expect(data).toEqual([0, 1]);
    expect(done).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps multiple subscribers completely independent', () => {
    const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).take(3);
    const a: number[] = [];
    const b: number[] = [];
    stream.listen((v) => a.push(v));
    vi.advanceTimersByTime(150);
    stream.listen((v) => b.push(v));
    vi.advanceTimersByTime(300);

    expect(a).toEqual([0, 1, 2]);
    expect(b).toEqual([0, 1, 2]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('works with fromIterable, value, empty, and error', async () => {
    const fromIter: string[] = [];
    DartStream.fromIterable(['a', 'b', 'c']).take(2).listen((v) => fromIter.push(v));
    await flushMicrotasks(8);
    expect(fromIter).toEqual(['a', 'b']);

    const val: number[] = [];
    DartStream.value(7).take(5).listen((v) => val.push(v));
    await flushMicrotasks(4);
    expect(val).toEqual([7]);

    const empty: number[] = [];
    let emptyDone = false;
    DartStream.empty<number>().take(3).listen(
      (v) => empty.push(v),
      undefined,
      () => {
        emptyDone = true;
      },
    );
    await flushMicrotasks(4);
    expect(empty).toEqual([]);
    expect(emptyDone).toBe(true);

    const errs: string[] = [];
    DartStream.error(new Error('boom')).take(2).listen(() => undefined, (e) => errs.push((e as Error).message));
    await flushMicrotasks(4);
    expect(errs).toEqual(['boom']);
  });

  it('supports async iteration completion and early return()', async () => {
    const iter = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).take(2)[Symbol.asyncIterator]();
    const p1 = iter.next();
    vi.advanceTimersByTime(100);
    expect(await p1).toEqual({ value: 0, done: false });

    const p2 = iter.next();
    vi.advanceTimersByTime(100);
    expect(await p2).toEqual({ value: 1, done: false });

    expect(await iter.next()).toEqual({ value: undefined, done: true });
    expect(vi.getTimerCount()).toBe(0);

    const early = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).take(5)[Symbol.asyncIterator]();
    const q1 = early.next();
    vi.advanceTimersByTime(100);
    expect(await q1).toEqual({ value: 0, done: false });
    await early.return?.(undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
});
