// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AsyncNotifier,
  AsyncNotifierProvider,
  AsyncValue,
  AutoDisposeAsyncNotifier,
  ProviderContainer,
  ProviderScope,
  useProviderContainer,
  useWatch,
} from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Phase 4B-1: AsyncNotifier & AsyncNotifierProvider runtime', () => {
  it('transitions loading -> data, syncs notifier.state, and handles direct state assignment', async () => {
    let resolveFn!: (v: string) => void;
    class GreetingNotifier extends AsyncNotifier<string> {
      override build(): Promise<string> {
        return new Promise<string>((resolve) => {
          resolveFn = resolve;
        });
      }
      setGreeting(next: string): void {
        this.state = AsyncValue.data(next);
      }
    }

    const greetingProvider = new AsyncNotifierProvider(() => new GreetingNotifier());
    const container = new ProviderContainer();
    const seen: string[] = [];
    const sub = container.listen(greetingProvider, (_prev, next) => {
      seen.push(next.when({ loading: () => 'loading', data: (v) => `data:${v}`, error: (e) => `err:${String(e)}` }));
    });

    expect(container.read(greetingProvider).isLoading).toBe(true);
    expect(container.read(greetingProvider.notifier).state.isLoading).toBe(true);

    resolveFn('hello');
    await Promise.resolve();
    await Promise.resolve();

    expect(container.read(greetingProvider).valueOrNull).toBe('hello');
    expect(container.read(greetingProvider.notifier).state.valueOrNull).toBe('hello');

    container.read(greetingProvider.notifier).setGreeting('updated');
    expect(container.read(greetingProvider).valueOrNull).toBe('updated');
    expect(seen).toContain('data:hello');
    expect(seen).toContain('data:updated');

    sub.close();
    container.dispose();
  });

  it('supports synchronous FutureOr build() return and future rejection error state', async () => {
    class SyncBuild extends AsyncNotifier<number> {
      override build(): number {
        return 42;
      }
    }
    class FailBuild extends AsyncNotifier<string> {
      override build(): Promise<string> {
        return Promise.reject(new Error('boom'));
      }
    }

    const syncProvider = new AsyncNotifierProvider(() => new SyncBuild());
    const failProvider = new AsyncNotifierProvider(() => new FailBuild());
    const container = new ProviderContainer();

    expect(container.read(syncProvider).isLoading).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(container.read(syncProvider).valueOrNull).toBe(42);

    container.read(failProvider);
    await Promise.resolve();
    await Promise.resolve();
    expect(container.read(failProvider).hasError).toBe(true);
    expect(String(container.read(failProvider).error)).toContain('boom');
    container.dispose();
  });

  it('ignores stale resolution after invalidation / rebuild and disposes AutoDisposeAsyncNotifier', async () => {
    const resolvers: Array<(v: string) => void> = [];
    let disposedCount = 0;

    class SlowNotifier extends AutoDisposeAsyncNotifier<string> {
      override build(): Promise<string> {
        return new Promise<string>((resolve) => {
          resolvers.push(resolve);
        });
      }
      override dispose(): void {
        disposedCount += 1;
        super.dispose();
      }
    }

    const slowProvider = new AsyncNotifierProvider(() => new SlowNotifier(), { autoDispose: true });
    const container = new ProviderContainer();
    const sub = container.listen(slowProvider, () => {});

    expect(resolvers).toHaveLength(1);
    container.invalidate(slowProvider);
    await Promise.resolve();
    expect(resolvers).toHaveLength(2);
    expect(disposedCount).toBe(1);

    // Resolve the stale first build AFTER rebuild — must be ignored!
    resolvers[0]?.('stale');
    await Promise.resolve();
    await Promise.resolve();
    expect(container.read(slowProvider).isLoading).toBe(true);

    // Resolve the current second build — must win!
    resolvers[1]?.('fresh');
    await Promise.resolve();
    await Promise.resolve();
    expect(container.read(slowProvider).valueOrNull).toBe('fresh');

    sub.close();
    await Promise.resolve();
    expect(disposedCount).toBe(2);
    container.dispose();
  });

  it('notifies React subscribers through ProviderScope + useWatch + useProviderContainer', async () => {
    let resolveFn!: (v: string) => void;
    class LabelNotifier extends AsyncNotifier<string> {
      override build(): Promise<string> {
        return new Promise<string>((resolve) => {
          resolveFn = resolve;
        });
      }
      overrideLabel(next: string): void {
        this.state = AsyncValue.data(next);
      }
    }
    const labelProvider = new AsyncNotifierProvider(() => new LabelNotifier());
    let update: ((v: string) => void) | undefined;

    function View() {
      const value = useWatch(labelProvider);
      const ref = useProviderContainer();
      update = (v: string) => ref.read(labelProvider.notifier).overrideLabel(v);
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

    await act(async () => {
      resolveFn('ready');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).toBe('DATA:ready');

    act(() => {
      update?.('changed');
    });
    expect(host.textContent).toBe('DATA:changed');

    act(() => {
      root.unmount();
    });
  });
});
