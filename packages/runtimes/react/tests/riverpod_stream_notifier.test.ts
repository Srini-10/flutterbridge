// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AsyncValue,
  AutoDisposeStreamNotifier,
  ProviderContainer,
  ProviderScope,
  StateProvider,
  StreamNotifier,
  StreamNotifierProvider,
  type StreamLike,
  useProviderContainer,
  useWatch,
} from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface ControlledStream<T> {
  readonly stream: StreamLike<T>;
  emit(value: T): void;
  fail(error: unknown): void;
  done(): void;
  readonly cancelCount: number;
}

function createControlledStream<T>(): ControlledStream<T> {
  let onDataCb: ((v: T) => void) | undefined;
  let onErrorCb: ((e: unknown) => void) | undefined;
  let onDoneCb: (() => void) | undefined;
  let cancels = 0;

  return {
    stream: {
      listen(onData, onError, onDone) {
        onDataCb = onData;
        onErrorCb = onError;
        onDoneCb = onDone;
        return {
          cancel() {
            cancels += 1;
            onDataCb = undefined;
            onErrorCb = undefined;
            onDoneCb = undefined;
          },
        };
      },
    },
    emit: (value) => onDataCb?.(value),
    fail: (error) => onErrorCb?.(error),
    done: () => onDoneCb?.(),
    get cancelCount() {
      return cancels;
    },
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Phase 4B-2: StreamNotifier & StreamNotifierProvider runtime', () => {
  it('handles loading -> multiple data events -> error -> completion -> direct state assignment', () => {
    const ctrl = createControlledStream<number>();
    class CounterStream extends StreamNotifier<number> {
      override build(): StreamLike<number> {
        return ctrl.stream;
      }
      overrideCount(next: number): void {
        this.state = AsyncValue.data(next);
      }
    }

    const counterProvider = new StreamNotifierProvider(() => new CounterStream());
    const container = new ProviderContainer();
    const seen: string[] = [];
    const sub = container.listen(counterProvider, (_prev, next) => {
      seen.push(
        next.when({
          loading: () => 'loading',
          data: (v) => `data:${v}`,
          error: (e) => `err:${String(e)}`,
        }),
      );
    });

    expect(container.read(counterProvider).isLoading).toBe(true);
    expect(container.read(counterProvider.notifier).state.isLoading).toBe(true);

    ctrl.emit(1);
    ctrl.emit(2);
    ctrl.emit(3);
    expect(container.read(counterProvider).valueOrNull).toBe(3);
    expect(container.read(counterProvider.notifier).state.valueOrNull).toBe(3);

    ctrl.fail(new Error('stream-boom'));
    expect(container.read(counterProvider).hasError).toBe(true);
    expect(String(container.read(counterProvider).error)).toContain('stream-boom');

    ctrl.emit(4);
    ctrl.done();
    expect(container.read(counterProvider).valueOrNull).toBe(4);

    container.read(counterProvider.notifier).overrideCount(99);
    expect(container.read(counterProvider).valueOrNull).toBe(99);
    expect(seen).toEqual(['data:1', 'data:2', 'data:3', 'err:Error: stream-boom', 'data:4', 'data:99']);

    sub.close();
    container.dispose();
  });

  it('cancels previous stream on dependency rebuild, ignores stale events, and disposes AutoDisposeStreamNotifier', async () => {
    const streams: ControlledStream<string>[] = [];
    let disposedCount = 0;

    const prefixProvider = new StateProvider(() => 'A');

    class PrefixedStream extends AutoDisposeStreamNotifier<string> {
      override build(): StreamLike<string> {
        const prefix = this.ref.watch(prefixProvider);
        const s = createControlledStream<string>();
        streams.push(s);
        // Capture prefix in a tiny wrapper so test assertions see which generation fired.
        const raw = s;
        return {
          listen: (onData, onError, onDone) =>
            raw.stream.listen((v) => onData(`${prefix}:${v}`), onError, onDone),
        };
      }
      override dispose(): void {
        disposedCount += 1;
        super.dispose();
      }
    }

    const prefixedProvider = new StreamNotifierProvider(() => new PrefixedStream(), { autoDispose: true });
    const container = new ProviderContainer();
    const sub = container.listen(prefixedProvider, () => {});

    expect(streams).toHaveLength(1);
    streams[0]?.emit('1');
    expect(container.read(prefixedProvider).valueOrNull).toBe('A:1');

    // Dependency change schedules rebuild on microtask -> cancels old stream and starts new one.
    container.read(prefixProvider.notifier).state = 'B';
    await Promise.resolve();
    expect(streams[0]?.cancelCount).toBe(1);
    expect(disposedCount).toBe(1);
    expect(streams).toHaveLength(2);

    // Stale emit on cancelled stream must be ignored.
    streams[0]?.emit('stale');
    expect(container.read(prefixedProvider).isLoading).toBe(true);

    streams[1]?.emit('2');
    expect(container.read(prefixedProvider).valueOrNull).toBe('B:2');

    // AutoDispose cleanup when last listener leaves.
    sub.close();
    await Promise.resolve();
    expect(streams[1]?.cancelCount).toBe(1);
    expect(disposedCount).toBe(2);
    container.dispose();
  });

  it('throws when mutating state after dispose and notifies React subscribers via ProviderScope', async () => {
    const ctrl = createControlledStream<string>();
    let capturedNotifier: StreamNotifier<string> | undefined;

    class StatusStream extends StreamNotifier<string> {
      override build(): StreamLike<string> {
        capturedNotifier = this;
        return ctrl.stream;
      }
    }

    const statusProvider = new StreamNotifierProvider(() => new StatusStream(), { autoDispose: true });

    function View() {
      const value = useWatch(statusProvider);
      useProviderContainer();
      const text = value.when({
        loading: () => 'LOADING',
        data: (v) => `DATA:${v}`,
        error: (e) => `ERR:${String(e)}`,
      });
      return createElement('span', null, text);
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(createElement(ProviderScope, { children: createElement(View) }));
    });
    expect(host.textContent).toBe('LOADING');

    act(() => {
      ctrl.emit('first');
    });
    expect(host.textContent).toBe('DATA:first');

    act(() => {
      ctrl.emit('second');
    });
    expect(host.textContent).toBe('DATA:second');

    act(() => {
      ctrl.fail(new Error('offline'));
    });
    expect(host.textContent).toBe('ERR:Error: offline');

    act(() => {
      root.unmount();
    });
    await Promise.resolve();

    expect(() => {
      if (capturedNotifier !== undefined) {
        capturedNotifier.state = AsyncValue.data('late');
      }
    }).toThrow(/after `dispose` was called/);
  });
});
