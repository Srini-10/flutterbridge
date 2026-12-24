import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DartStream } from '../src/internal/core/dart_stream.js';

describe('Phase 4B-23: DartStream.handleError(onError, { test })', () => {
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

  it('handles every upstream error when test is omitted and preserves data and completion', async () => {
    const data: number[] = [];
    const handled: unknown[] = [];
    const forwarded: unknown[] = [];
    let done = false;

    DartStream.fromIterable([0, 1, 2, 3])
      .map((x) => {
        if (x === 1 || x === 3) throw new Error(`bad-${x}`);
        return x * 10;
      })
      .handleError((err) => {
        handled.push((err as Error).message);
      })
      .listen(
        (v) => data.push(v),
        (err) => forwarded.push(err),
        () => {
          done = true;
        },
      );

    await vi.runAllTimersAsync();

    expect(data).toEqual([0, 20]);
    expect(handled).toEqual(['bad-1', 'bad-3']);
    expect(forwarded).toEqual([]);
    expect(done).toBe(true);
  });

  it('filters errors with test predicate and forwards unmatched errors unchanged', async () => {
    const handled: string[] = [];
    const forwarded: Error[] = [];
    const fatal = new Error('fatal');

    DartStream.fromIterable([1, 2, 3])
      .map((x) => {
        if (x === 1) throw new Error('ignore-me');
        if (x === 2) throw fatal;
        return x;
      })
      .handleError(
        (err) => {
          handled.push((err as Error).message);
        },
        { test: (err) => err instanceof Error && err.message.startsWith('ignore-') },
      )
      .listen(
        () => undefined,
        (err) => forwarded.push(err as Error),
      );

    await vi.runAllTimersAsync();

    expect(handled).toEqual(['ignore-me']);
    expect(forwarded).toEqual([fatal]);
  });

  it('supports one-argument and two-argument onError callbacks including stack trace', async () => {
    const err = new Error('with-stack');
    const oneArg = vi.fn((e: unknown) => {
      void e;
    });
    const twoArg = vi.fn((e: unknown, st: unknown) => {
      void e;
      void st;
    });

    DartStream.error(err).handleError(oneArg).listen(() => undefined);
    DartStream.error(err).handleError(twoArg).listen(() => undefined);

    await vi.runAllTimersAsync();

    expect(oneArg).toHaveBeenCalledTimes(1);
    expect(oneArg).toHaveBeenCalledWith(err);

    expect(twoArg).toHaveBeenCalledTimes(1);
    expect(twoArg.mock.calls[0]?.[0]).toBe(err);
    expect(typeof twoArg.mock.calls[0]?.[1]).toBe('string');
    expect(twoArg.mock.calls[0]?.[1]).toBe(err.stack);
  });

  it('passes null stackTrace for non-Error thrown values to two-argument onError', async () => {
    const twoArg = vi.fn((e: unknown, st: unknown) => {
      void e;
      void st;
    });

    DartStream.error('plain-error').handleError(twoArg).listen(() => undefined);
    await vi.runAllTimersAsync();

    expect(twoArg).toHaveBeenCalledWith('plain-error', null);
  });

  it('forwards exceptions thrown by test or onError (and preserves rethrown identical error)', async () => {
    const testThrown = new Error('test-boom');
    const onErrorThrown = new Error('handler-boom');
    const original = new Error('orig');

    const forwardedTest: unknown[] = [];
    DartStream.error(original)
      .handleError(() => undefined, {
        test: () => {
          throw testThrown;
        },
      })
      .listen(
        () => undefined,
        (err) => forwardedTest.push(err),
      );

    const forwardedHandler: unknown[] = [];
    DartStream.error(original)
      .handleError(() => {
        throw onErrorThrown;
      })
      .listen(
        () => undefined,
        (err) => forwardedHandler.push(err),
      );

    const forwardedRethrow: unknown[] = [];
    DartStream.error(original)
      .handleError((e) => {
        throw e;
      })
      .listen(
        () => undefined,
        (err) => forwardedRethrow.push(err),
      );

    await vi.runAllTimersAsync();

    expect(forwardedTest).toEqual([testThrown]);
    expect(forwardedHandler).toEqual([onErrorThrown]);
    expect(forwardedRethrow).toEqual([original]);
  });

  it('propagates cancellation before and during error handling and clears periodic timers', async () => {
    const handled: string[] = [];
    const data: number[] = [];

    const sub = DartStream.periodic({ inMilliseconds: 50 }, (i) => i)
      .map((i) => {
        if (i === 1) throw new Error('err-1');
        return i;
      })
      .handleError((err) => {
        handled.push((err as Error).message);
        sub.cancel();
      })
      .listen((v) => data.push(v));

    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(200);

    expect(data).toEqual([0]);
    expect(handled).toEqual(['err-1']);
    expect(vi.getTimerCount()).toBe(0);

    // Cancel before any event arrives.
    const beforeHandled = vi.fn();
    const earlySub = DartStream.periodic({ inMilliseconds: 50 }, (i) => {
      throw new Error(`early-${i}`);
    })
      .handleError(beforeHandled)
      .listen(() => undefined);
    earlySub.cancel();
    await vi.advanceTimersByTimeAsync(200);
    expect(beforeHandled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues async iteration across handled errors and throws unmatched errors', async () => {
    const handled: string[] = [];
    const out: number[] = [];
    for await (const v of DartStream.fromIterable([0, 1, 2, 3])
      .map((x) => {
        if (x % 2 === 1) throw new Error(`odd-${x}`);
        return x;
      })
      .handleError((e) => {
        handled.push((e as Error).message);
      })) {
      out.push(v);
    }
    expect(out).toEqual([0, 2]);
    expect(handled).toEqual(['odd-1', 'odd-3']);

    const fatal = new Error('unmatched');
    const iter = DartStream.error(fatal)
      .handleError(() => undefined, { test: () => false })
      [Symbol.asyncIterator]();
    await expect(iter.next()).rejects.toBe(fatal);
  });

  it('composes with take, where, map, and terminal operations', async () => {
    const handled: string[] = [];
    const listPromise = DartStream.periodic({ inMilliseconds: 50 }, (i) => i)
      .map((i) => {
        if (i === 1) throw new Error('skip-1');
        return i;
      })
      .handleError((err) => {
        handled.push((err as Error).message);
      })
      .where((i) => i % 2 === 0)
      .map((i) => i * 10)
      .take(3)
      .toList();

    await vi.advanceTimersByTimeAsync(400);
    expect(vi.getTimerCount()).toBe(0);
    await expect(listPromise).resolves.toEqual([0, 20, 40]);
    expect(handled).toEqual(['skip-1']);
  });
});
