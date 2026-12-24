import { describe, expect, it } from 'vitest';

import {
  DartStream,
  ProviderContainer,
  StreamNotifier,
  StreamNotifierProvider,
  StreamProvider,
} from '../src/index.js';

const flushMicrotasks = async (turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

describe('DartStream factories', () => {
  it('empty() completes asynchronously with zero data events', async () => {
    const events: string[] = [];
    let done = false;
    DartStream.empty<string>().listen(
      (v) => events.push(v),
      () => events.push('ERROR'),
      () => {
        done = true;
      },
    );
    expect(done).toBe(false);
    await flushMicrotasks(2);
    expect(events).toEqual([]);
    expect(done).toBe(true);

    const collected: string[] = [];
    for await (const v of DartStream.empty<string>()) collected.push(v);
    expect(collected).toEqual([]);
  });

  it('value() emits exactly one value asynchronously and then completes', async () => {
    const events: string[] = [];
    let done = false;
    DartStream.value('hello').listen(
      (v) => events.push(v),
      () => events.push('ERROR'),
      () => {
        done = true;
      },
    );
    expect(events).toEqual([]);
    await flushMicrotasks(2);
    expect(events).toEqual(['hello']);
    expect(done).toBe(true);

    const collected: number[] = [];
    for await (const v of DartStream.value(42)) collected.push(v);
    expect(collected).toEqual([42]);
  });

  it('fromIterable() emits every item in order and then completes', async () => {
    const events: number[] = [];
    let done = false;
    DartStream.fromIterable([1, 2, 3]).listen(
      (v) => events.push(v),
      () => events.push(-1),
      () => {
        done = true;
      },
    );
    expect(events).toEqual([]);
    await flushMicrotasks(6);
    expect(events).toEqual([1, 2, 3]);
    expect(done).toBe(true);

    const collected: string[] = [];
    for await (const v of DartStream.fromIterable(['a', 'b', 'c'])) collected.push(v);
    expect(collected).toEqual(['a', 'b', 'c']);
  });

  it('error() delivers the error asynchronously and then completes', async () => {
    const boom = new Error('stream failed');
    const data: unknown[] = [];
    const errors: unknown[] = [];
    let done = false;
    DartStream.error(boom).listen(
      (v) => data.push(v),
      (e) => errors.push(e),
      () => {
        done = true;
      },
    );
    expect(errors).toEqual([]);
    await flushMicrotasks(2);
    expect(data).toEqual([]);
    expect(errors).toEqual([boom]);
    expect(done).toBe(true);

    await expect(async () => {
      for await (const _ of DartStream.error(boom)) {
        // unreachable
      }
    }).rejects.toBe(boom);
  });

  it('cancel() stops delivery before the first event and mid-stream', async () => {
    const beforeFirst: number[] = [];
    let doneFirst = false;
    const sub1 = DartStream.value(1).listen(
      (v) => beforeFirst.push(v),
      undefined,
      () => {
        doneFirst = true;
      },
    );
    sub1.cancel();
    await flushMicrotasks(4);
    expect(beforeFirst).toEqual([]);
    expect(doneFirst).toBe(false);

    const mid: string[] = [];
    let doneMid = false;
    const sub2 = DartStream.fromIterable(['first', 'second', 'third']).listen(
      (v) => {
        mid.push(v);
        if (v === 'first') sub2.cancel();
      },
      undefined,
      () => {
        doneMid = true;
      },
    );
    await flushMicrotasks(8);
    expect(mid).toEqual(['first']);
    expect(doneMid).toBe(false);
  });

  it('propagates events and errors into StreamNotifier and StreamProvider', async () => {
    class WordsNotifier extends StreamNotifier<string> {
      override build(): AsyncIterable<string> {
        return DartStream.fromIterable(['one', 'two', 'three']);
      }
    }
    const wordsProvider = new StreamNotifierProvider(() => new WordsNotifier());
    const errProvider = new StreamProvider<string>(() => DartStream.error(new Error('boom')));

    const container = new ProviderContainer();
    const seen: string[] = [];
    container.listen(wordsProvider, (_prev, next) => {
      if (next.hasValue && next.valueOrNull !== null) seen.push(next.valueOrNull);
    });

    expect(container.read(wordsProvider).isLoading).toBe(true);
    await flushMicrotasks(8);
    expect(seen).toEqual(['one', 'two', 'three']);
    expect(container.read(wordsProvider).valueOrNull).toBe('three');

    expect(container.read(errProvider).isLoading).toBe(true);
    await flushMicrotasks(4);
    expect(container.read(errProvider).hasError).toBe(true);
    expect((container.read(errProvider).error as Error).message).toBe('boom');
  });

  it('cancels the previous stream on invalidate/rebuild so stale events cannot overwrite newer state', async () => {
    let run = 0;
    class GenerationNotifier extends StreamNotifier<string> {
      override build(): AsyncIterable<string> {
        run += 1;
        return DartStream.fromIterable([`g${run}-a`, `g${run}-b`, `g${run}-c`]);
      }
    }
    const genProvider = new StreamNotifierProvider(() => new GenerationNotifier());
    const container = new ProviderContainer();
    const values: string[] = [];
    let invalidated = false;
    container.listen(genProvider, (_prev, next) => {
      if (next.hasValue && !next.isLoading && next.valueOrNull !== null) {
        values.push(next.valueOrNull);
        if (!invalidated && next.valueOrNull === 'g1-a') {
          invalidated = true;
          container.invalidate(genProvider);
        }
      }
    });

    expect(container.read(genProvider).isLoading).toBe(true);
    await flushMicrotasks(12);

    expect(values.filter((v) => v.startsWith('g1-'))).toEqual(['g1-a']);
    expect(values.filter((v) => v.startsWith('g2-'))).toEqual(['g2-a', 'g2-b', 'g2-c']);
    expect(container.read(genProvider).valueOrNull).toBe('g2-c');
  });
});
