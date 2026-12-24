// @vitest-environment jsdom
import { StrictMode, act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DartStream,
  ProviderContainer,
  ProviderScope,
  StreamProvider,
  useWatch,
} from '../src/index.js';

(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

const flushMicrotasks = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

let host: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  if (root !== undefined) {
    act(() => root!.unmount());
    root = undefined;
  }
  if (host !== undefined) {
    host.remove();
    host = undefined;
  }
  vi.useRealTimers();
});

describe('Phase 4B-11: DartStream.periodic', () => {
  it('does not start a timer on construction, starts on listen, and skips t = 0', () => {
    const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i * 2);
    expect(vi.getTimerCount()).toBe(0);

    const events: number[] = [];
    const sub = stream.listen((v) => events.push(v));
    expect(vi.getTimerCount()).toBe(1);
    expect(events).toEqual([]);

    vi.advanceTimersByTime(99);
    expect(events).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(events).toEqual([0]);

    vi.advanceTimersByTime(200);
    expect(events).toEqual([0, 2, 4]);

    sub.cancel();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(500);
    expect(events).toEqual([0, 2, 4]);
  });

  it('emits null when computation is omitted', () => {
    const events: unknown[] = [];
    const sub = DartStream.periodic({ inMilliseconds: 50 }).listen((v) => events.push(v));
    vi.advanceTimersByTime(150);
    expect(events).toEqual([null, null, null]);
    sub.cancel();
  });

  it('delivers computation errors, keeps incrementing count, and continues ticking', () => {
    const events: string[] = [];
    const errors: unknown[] = [];
    const sub = DartStream.periodic({ inMilliseconds: 100 }, (i) => {
      if (i === 1) throw new Error('tick-1-boom');
      return `ok:${i}`;
    }).listen(
      (v) => events.push(v),
      (err) => errors.push(err),
    );

    vi.advanceTimersByTime(300);
    expect(events).toEqual(['ok:0', 'ok:2']);
    expect(errors.length).toBe(1);
    expect((errors[0] as Error).message).toBe('tick-1-boom');
    sub.cancel();
  });

  it('gives each subscription an independent timer and computation counter', () => {
    const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i);
    const a: number[] = [];
    const b: number[] = [];

    const subA = stream.listen((v) => a.push(v));
    vi.advanceTimersByTime(150);
    const subB = stream.listen((v) => b.push(v));
    vi.advanceTimersByTime(200);

    expect(a).toEqual([0, 1, 2]);
    expect(b).toEqual([0, 1]);

    subA.cancel();
    vi.advanceTimersByTime(100);
    expect(a).toEqual([0, 1, 2]);
    expect(b).toEqual([0, 1, 2]);
    subB.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clamps zero and negative durations cleanly', () => {
    const zeroEvents: number[] = [];
    const subZero = DartStream.periodic({ inMilliseconds: 0 }, (i) => i).listen((v) => zeroEvents.push(v));
    vi.advanceTimersToNextTimer();
    expect(zeroEvents).toEqual([0]);
    subZero.cancel();

    const negEvents: number[] = [];
    const subNeg = DartStream.periodic({ inMilliseconds: -50 }, (i) => i).listen((v) => negEvents.push(v));
    vi.advanceTimersToNextTimer();
    expect(negEvents).toEqual([0]);
    subNeg.cancel();
  });

  it('clears the timer when async iteration returns early', async () => {
    const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i);
    const iter = stream[Symbol.asyncIterator]();
    const firstPromise = iter.next();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(100);
    const first = await firstPromise;
    expect(first).toEqual({ value: 0, done: false });

    await iter.return?.(undefined);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not create a live timer during SSR (when document is undefined)', () => {
    const originalDoc = globalThis.document;
    try {
      Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true });
      const stream = DartStream.periodic({ inMilliseconds: 100 }, (i) => i);
      const events: number[] = [];
      const sub = stream.listen((v) => events.push(v));
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(500);
      expect(events).toEqual([]);
      sub.cancel();
    } finally {
      Object.defineProperty(globalThis, 'document', { value: originalDoc, configurable: true });
    }
  });

  it('cancels the old timer on Riverpod invalidate/rebuild and autoDispose', async () => {
    let run = 0;
    const ticker = new StreamProvider<string>(
      () => {
        const id = ++run;
        return DartStream.periodic({ inMilliseconds: 100 }, (i) => `r${id}:${i}`);
      },
      { autoDispose: true },
    );

    const container = new ProviderContainer();
    const seen: string[] = [];
    const sub = container.listen(ticker, (_prev, next) => {
      if (next.hasValue && !next.isLoading && next.valueOrNull !== null) seen.push(next.valueOrNull);
    });

    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(seen).toEqual(['r1:0']);

    container.invalidate(ticker);
    container.read(ticker);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(100);
    expect(seen.filter((v) => v.startsWith('r1:')).length).toBe(1);
    expect(seen.filter((v) => v.startsWith('r2:'))).toEqual(['r2:0']);

    sub.close();
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no duplicate timer behind under React StrictMode and cleans up on unmount', async () => {
    const ticker = new StreamProvider<number>(
      () => DartStream.periodic({ inMilliseconds: 100 }, (i) => i),
      { autoDispose: true },
    );

    function TickView() {
      const value = useWatch(ticker);
      return createElement('div', null, value.when({ data: (v) => String(v), loading: () => 'loading', error: (e) => String(e) }));
    }

    let setShow: ((v: boolean) => void) | undefined;
    function Host() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? createElement(TickView) : null;
    }

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(createElement(StrictMode, null, createElement(ProviderScope, null, createElement(Host))));
    });

    expect(host.textContent).toBe('loading');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(host.textContent).toBe('0');

    act(() => {
      setShow!(false);
    });
    await flushMicrotasks();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
  });
});
