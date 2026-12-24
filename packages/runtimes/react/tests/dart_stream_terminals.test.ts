// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DartStateError, DartStream } from '../src/index.js';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Phase 4B-19: DartStream terminal operations (toList, first, last, isEmpty, length)', () => {
  it('handles empty streams per Dart SDK semantics', async () => {
    expect(await DartStream.empty<number>().toList()).toEqual([]);
    expect(await DartStream.empty<number>().isEmpty).toBe(true);
    expect(await DartStream.empty<number>().length).toBe(0);
    await expect(DartStream.empty<number>().first).rejects.toBeInstanceOf(DartStateError);
    await expect(DartStream.empty<number>().first).rejects.toThrow('No element');
    await expect(DartStream.empty<number>().last).rejects.toBeInstanceOf(DartStateError);
    await expect(DartStream.empty<number>().last).rejects.toThrow('No element');
  });

  it('handles single-event and multi-event streams', async () => {
    expect(await DartStream.value(42).toList()).toEqual([42]);
    expect(await DartStream.value(42).first).toBe(42);
    expect(await DartStream.value(42).last).toBe(42);
    expect(await DartStream.value(42).isEmpty).toBe(false);
    expect(await DartStream.value(42).length).toBe(1);

    const multi = DartStream.fromIterable([10, 20, 30]);
    expect(await multi.toList()).toEqual([10, 20, 30]);
    expect(await multi.first).toBe(10);
    expect(await multi.last).toBe(30);
    expect(await multi.isEmpty).toBe(false);
    expect(await multi.length).toBe(3);
  });

  it('cancels upstream immediately on first and isEmpty for periodic streams', async () => {
    const firstP = DartStream.periodic({ inMilliseconds: 100 }, (i) => i + 5).first;
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(await firstP).toBe(5);
    expect(vi.getTimerCount()).toBe(0);

    const emptyP = DartStream.periodic({ inMilliseconds: 100 }, (i) => i).isEmpty;
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(await emptyP).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for completion on toList, last, and length with periodic streams', async () => {
    const pipeline = DartStream.periodic({ inMilliseconds: 100 }, (i) => i)
      .where((i) => i % 2 === 0)
      .map((i) => i * 10)
      .take(3);

    const listP = pipeline.toList();
    const lastP = pipeline.last;
    const lenP = pipeline.length;
    expect(vi.getTimerCount()).toBe(3);

    vi.advanceTimersByTime(500);
    expect(await listP).toEqual([0, 20, 40]);
    expect(await lastP).toBe(40);
    expect(await lenP).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels upstream immediately when an error arrives (cancelOnError: true)', async () => {
    const failing = () =>
      DartStream.periodic({ inMilliseconds: 100 }, (i) => {
        if (i === 1) throw new Error('boom-at-1');
        return i;
      });

    const listP = failing().toList();
    const lastP = failing().last;
    const lenP = failing().length;
    const emptyP = DartStream.periodic({ inMilliseconds: 100 }, () => {
      throw new Error('empty-boom');
    }).isEmpty;
    const firstP = DartStream.periodic({ inMilliseconds: 100 }, () => {
      throw new Error('first-boom');
    }).first;

    vi.advanceTimersByTime(200);
    await expect(listP).rejects.toThrow('boom-at-1');
    await expect(lastP).rejects.toThrow('boom-at-1');
    await expect(lenP).rejects.toThrow('boom-at-1');
    await expect(emptyP).rejects.toThrow('empty-boom');
    await expect(firstP).rejects.toThrow('first-boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not create a live timer during SSR for periodic terminal ops', () => {
    const originalDoc = globalThis.document;
    try {
      Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });
      void DartStream.periodic({ inMilliseconds: 100 }, (i) => i).take(3).toList();
      void DartStream.periodic({ inMilliseconds: 100 }, (i) => i).first;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      Object.defineProperty(globalThis, 'document', { value: originalDoc, configurable: true });
    }
  });
});
