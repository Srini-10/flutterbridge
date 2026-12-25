// @vitest-environment jsdom
import { StrictMode, act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  FutureProvider,
  Provider,
  ProviderContainer,
  ProviderScope,
  StateProvider,
  useListen,
  useProviderContainer,
  type AsyncValue,
} from '../src/index.js';

(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

let host: HTMLDivElement | undefined;
let root: Root | undefined;

const mount = (element: ReturnType<typeof createElement>): void => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(element);
  });
};

afterEach(() => {
  if (root !== undefined) {
    act(() => root!.unmount());
    root = undefined;
  }
  if (host !== undefined) {
    host.remove();
    host = undefined;
  }
});

describe('Phase 4B-27: widget-side useListen onError support', () => {
  it('invokes onError for synchronous provider computation errors and NOT for AsyncError', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw new Error(`sync-boom-${n}`);
      return n;
    });
    const asyncErr = new FutureProvider<number>(async () => {
      throw new Error('async-boom');
    });

    const syncErrors: string[] = [];
    const syncData: number[] = [];
    const asyncErrors: unknown[] = [];
    const asyncValues: AsyncValue<number>[] = [];
    let container: ProviderContainer | undefined;

    function Panel() {
      container = useProviderContainer();
      useListen(derived, (_prev, next) => syncData.push(next), {
        onError: (err) => syncErrors.push((err as Error).message),
      });
      useListen(asyncErr, (_prev, next) => asyncValues.push(next), {
        onError: (err) => asyncErrors.push(err),
      });
      return createElement('div', null, 'panel');
    }

    mount(createElement(ProviderScope, null, createElement(Panel)));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(asyncErrors).toEqual([]);
    expect(asyncValues.length).toBe(1);
    expect(asyncValues[0]!.hasError).toBe(true);

    await act(async () => {
      container!.read(trigger.notifier).state = 1;
      await Promise.resolve();
    });

    expect(syncData).toEqual([]);
    expect(syncErrors).toEqual(['sync-boom-1']);
  });

  it('invokes the replacement onError callback after rerender without re-subscribing', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw new Error(`err-${n}`);
      return n;
    });

    const firstLog: string[] = [];
    const secondLog: string[] = [];
    let container: ProviderContainer | undefined;
    let switchHandler: ((useSecond: boolean) => void) | undefined;

    function Panel() {
      container = useProviderContainer();
      const [useSecond, setUseSecond] = useState(false);
      switchHandler = setUseSecond;
      useListen(derived, () => undefined, {
        onError: useSecond
          ? (err) => secondLog.push((err as Error).message)
          : (err) => firstLog.push((err as Error).message),
      });
      return createElement('div', null, useSecond ? 'second' : 'first');
    }

    mount(createElement(ProviderScope, null, createElement(Panel)));

    await act(async () => {
      container!.read(trigger.notifier).state = 1;
      await Promise.resolve();
    });
    expect(firstLog).toEqual(['err-1']);
    expect(secondLog).toEqual([]);

    act(() => {
      switchHandler!(true);
    });

    await act(async () => {
      container!.read(trigger.notifier).state = 2;
      await Promise.resolve();
    });
    // Replacement invoked once — no stale callback, no duplicate subscription.
    expect(firstLog).toEqual(['err-1']);
    expect(secondLog).toEqual(['err-2']);
  });

  it('cleans up on unmount and does not duplicate callbacks under React StrictMode', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw new Error(`strict-${n}`);
      return n;
    });

    const errors: string[] = [];
    let container: ProviderContainer | undefined;
    let setShow: ((v: boolean) => void) | undefined;

    function Panel() {
      container = useProviderContainer();
      useListen(derived, () => undefined, {
        onError: (err) => errors.push((err as Error).message),
      });
      return createElement('div', null, 'strict-panel');
    }

    function Host() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? createElement(Panel) : null;
    }

    mount(createElement(StrictMode, null, createElement(ProviderScope, null, createElement(Host))));

    await act(async () => {
      container!.read(trigger.notifier).state = 1;
      await Promise.resolve();
    });
    expect(errors).toEqual(['strict-1']);

    act(() => {
      setShow!(false);
    });
    await act(async () => {
      container!.read(trigger.notifier).state = 2;
      await Promise.resolve();
    });
    expect(errors).toEqual(['strict-1']);
  });

  it('preserves existing behavior when onError is omitted', async () => {
    const trigger = new StateProvider(() => 0);
    const seen: number[] = [];
    let container: ProviderContainer | undefined;

    function Panel() {
      container = useProviderContainer();
      useListen(trigger, (_prev, next) => seen.push(next));
      return createElement('div', null, 'plain');
    }

    mount(createElement(ProviderScope, null, createElement(Panel)));

    act(() => {
      container!.read(trigger.notifier).state = 1;
      container!.read(trigger.notifier).state = 2;
    });
    expect(seen).toEqual([1, 2]);
  });
});
