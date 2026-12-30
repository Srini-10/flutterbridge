import { describe, expect, it } from 'vitest';

import { DartStream } from '../src/internal/core/dart_stream.js';

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Let queued microtasks (upstream pumps, promise reactions) run to quiescence. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('DartStream.asyncMap(convert)', () => {
  it('waits for each Future before converting the next event, preserving order and completion', async () => {
    const gates = new Map<number, Deferred<string>>();
    const converted: number[] = [];
    const data: string[] = [];
    let done = false;

    DartStream.fromIterable([1, 2, 3])
      .asyncMap((x) => {
        converted.push(x);
        const gate = deferred<string>();
        gates.set(x, gate);
        return gate.promise;
      })
      .listen(
        (v) => data.push(v),
        undefined,
        () => {
          done = true;
        },
      );

    await flush();
    // Upstream has emitted (and finished) behind the pending Future, but Dart
    // pauses the subscription: convert must not run for 2 or 3 yet, and the
    // queued done must not fire before the pending result.
    expect(converted).toEqual([1]);
    expect(data).toEqual([]);
    expect(done).toBe(false);

    gates.get(1)!.resolve('one');
    await flush();
    expect(data).toEqual(['one']);
    expect(converted).toEqual([1, 2]);
    expect(done).toBe(false);

    gates.get(2)!.resolve('two');
    await flush();
    expect(converted).toEqual([1, 2, 3]);

    gates.get(3)!.resolve('three');
    await flush();
    expect(data).toEqual(['one', 'two', 'three']);
    expect(done).toBe(true);
  });

  it('forwards synchronous values without waiting, mixed with Futures', async () => {
    const gate = deferred<number>();
    const data: number[] = [];
    let done = false;

    DartStream.fromIterable([1, 2, 3])
      .asyncMap((x) => (x === 2 ? gate.promise : x * 10))
      .listen(
        (v) => data.push(v),
        undefined,
        () => {
          done = true;
        },
      );

    await flush();
    expect(data).toEqual([10]);
    expect(done).toBe(false);

    gate.resolve(20);
    await flush();
    expect(data).toEqual([10, 20, 30]);
    expect(done).toBe(true);
  });

  it('turns synchronous throws and rejected Futures into error events and keeps going', async () => {
    const events: string[] = [];

    DartStream.fromIterable([1, 2, 3, 4])
      .asyncMap((x) => {
        if (x === 2) throw new Error('sync-bad');
        if (x === 3) return Promise.reject(new Error('async-bad'));
        return Promise.resolve(x * 10);
      })
      .listen(
        (v) => events.push(`data:${v}`),
        (err) => events.push(`error:${(err as Error).message}`),
        () => events.push('done'),
      );

    await flush();
    expect(events).toEqual(['data:10', 'error:sync-bad', 'error:async-bad', 'data:40', 'done']);
  });

  it('queues upstream errors behind a pending Future instead of overtaking it', async () => {
    const gate = deferred<number>();
    const events: string[] = [];

    DartStream.fromIterable([1, 2, 3])
      .map((x) => {
        if (x === 2) throw new Error('upstream-bad');
        return x;
      })
      .asyncMap((x) => (x === 1 ? gate.promise : x * 10))
      .listen(
        (v) => events.push(`data:${v}`),
        (err) => events.push(`error:${(err as Error).message}`),
        () => events.push('done'),
      );

    await flush();
    expect(events).toEqual([]);

    gate.resolve(10);
    await flush();
    expect(events).toEqual(['data:10', 'error:upstream-bad', 'data:30', 'done']);
  });

  it('cancelling while a Future is pending drops its result, stops upstream, and swallows a late rejection', async () => {
    const gate = deferred<number>();
    const converted: number[] = [];
    const events: string[] = [];

    const sub = DartStream.fromIterable([1, 2, 3])
      .asyncMap((x) => {
        converted.push(x);
        return x === 1 ? gate.promise : x * 10;
      })
      .listen(
        (v) => events.push(`data:${v}`),
        (err) => events.push(`error:${(err as Error).message}`),
        () => events.push('done'),
      );

    await flush();
    expect(converted).toEqual([1]);

    sub.cancel();
    gate.reject(new Error('late-bad'));
    await flush();
    expect(events).toEqual([]);
    expect(converted).toEqual([1]);
  });

  it('composes with downstream take/toList', async () => {
    const result = await DartStream.fromIterable([1, 2, 3, 4])
      .asyncMap(async (x) => x * x)
      .take(3)
      .toList();
    expect(result).toEqual([1, 4, 9]);
  });

  it('async iteration is sequential and a rejected conversion throws like Dart await for', async () => {
    const order: string[] = [];
    const values: number[] = [];
    for await (const v of DartStream.fromIterable([1, 2]).asyncMap(async (x) => {
      order.push(`convert:${x}`);
      return x * 10;
    })) {
      order.push(`yield:${v}`);
      values.push(v);
    }
    expect(values).toEqual([10, 20]);
    expect(order).toEqual(['convert:1', 'yield:10', 'convert:2', 'yield:20']);

    const seen: number[] = [];
    await expect(async () => {
      for await (const v of DartStream.fromIterable([1, 2, 3]).asyncMap((x) =>
        x === 2 ? Promise.reject(new Error('async-bad')) : x,
      )) {
        seen.push(v);
      }
    }).rejects.toThrow('async-bad');
    expect(seen).toEqual([1]);
  });
});
