// @vitest-environment jsdom
import { StrictMode, act, createElement, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  FutureProvider,
  Provider,
  ProviderContainer,
  ProviderScope,
  StateProvider,
  useWidgetRef,
  type AsyncValue,
  type ProviderSubscription,
  type WidgetRef,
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

describe('Phase 4B-25: ProviderContainer.listen and listenManual onError support', () => {
  it('invokes onError for synchronous provider computation failures without calling data callback', async () => {
    const trigger = new StateProvider(() => 0);
    const boom = new Error('compute-boom');
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw boom;
      return n * 10;
    });

    const container = new ProviderContainer();
    const values: Array<[number | null, number]> = [];
    const errors: Array<[unknown, unknown]> = [];
    const sub = container.listen(derived, (prev, next) => values.push([prev, next]), {
      onError: (err, st) => errors.push([err, st]),
    });

    expect(sub.closed).toBe(false);
    expect(sub.read()).toBe(0);

    container.read(trigger.notifier).state = 1;
    await Promise.resolve();

    expect(values).toEqual([]);
    expect(errors.length).toBe(1);
    expect(errors[0]![0]).toBe(boom);
    expect(typeof errors[0]![1]).toBe('string');
    expect(() => sub.read()).toThrow(boom);
    expect(() => container.read(derived)).toThrow(boom);

    // Recovering back to healthy state does not fire onError again.
    container.read(trigger.notifier).state = 0;
    await Promise.resolve();
    expect(errors.length).toBe(1);
    expect(sub.read()).toBe(0);
  });

  it('does NOT invoke onError for ordinary AsyncError state transitions in FutureProvider', async () => {
    const asyncErr = new Error('future-rejected');
    const futureProvider = new FutureProvider<number>(async () => {
      throw asyncErr;
    });

    const container = new ProviderContainer();
    const states: AsyncValue<number>[] = [];
    const errors: unknown[] = [];

    container.listen(futureProvider, (_prev, next) => states.push(next), {
      onError: (err) => errors.push(err),
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(errors).toEqual([]);
    expect(states.length).toBe(1);
    expect(states[0]!.hasError).toBe(true);
    expect(states[0]!.error).toBe(asyncErr);
  });

  it('supports fireImmediately for both healthy and initially failing providers', () => {
    const boom = new Error('initial-fail');
    const failing = new Provider<number>(() => {
      throw boom;
    });
    const healthy = new Provider(() => 7);
    const container = new ProviderContainer();

    const failValues: number[] = [];
    const failErrors: Array<[unknown, unknown]> = [];
    container.listen(failing, (_p, n) => failValues.push(n), {
      fireImmediately: true,
      onError: (e, st) => failErrors.push([e, st]),
    });
    expect(failValues).toEqual([]);
    expect(failErrors.length).toBe(1);
    expect(failErrors[0]![0]).toBe(boom);
    expect(typeof failErrors[0]![1]).toBe('string');

    // Without fireImmediately, initial error is not delivered on subscribe.
    const silentErrors: unknown[] = [];
    container.listen(failing, () => undefined, {
      fireImmediately: false,
      onError: (e) => silentErrors.push(e),
    });
    expect(silentErrors).toEqual([]);

    const okValues: Array<[number | null, number]> = [];
    const okErrors: unknown[] = [];
    container.listen(healthy, (p, n) => okValues.push([p, n]), {
      fireImmediately: true,
      onError: (e) => okErrors.push(e),
    });
    expect(okValues).toEqual([[null, 7]]);
    expect(okErrors).toEqual([]);
  });

  it('stops error delivery on sub.close(), container.dispose(), and guards throwing onError callbacks', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw new Error(`err-${n}`);
      return 0;
    });
    const container = new ProviderContainer();

    const firstErrors: unknown[] = [];
    const secondErrors: unknown[] = [];
    const subA = container.listen(derived, () => undefined, {
      onError: (e) => {
        firstErrors.push((e as Error).message);
        throw new Error('listener-throw');
      },
    });
    const subB = container.listen(derived, () => undefined, {
      onError: (e) => secondErrors.push((e as Error).message),
    });

    // Throwing onError in subA must not prevent subB from receiving the error.
    container.read(trigger.notifier).state = 1;
    await Promise.resolve();
    expect(firstErrors).toEqual(['err-1']);
    expect(secondErrors).toEqual(['err-1']);

    // Closing subA prevents subsequent callbacks on subA only.
    subA.close();
    expect(subA.closed).toBe(true);
    container.read(trigger.notifier).state = 2;
    await Promise.resolve();
    expect(firstErrors).toEqual(['err-1']);
    expect(secondErrors).toEqual(['err-1', 'err-2']);

    // Disposing container prevents any subsequent callbacks.
    container.dispose();
    container.read(trigger.notifier).state = 3;
    await Promise.resolve();
    expect(secondErrors).toEqual(['err-1', 'err-2']);
    expect(subB.closed).toBe(false);
  });

  it('preserves existing listeners when onError is omitted', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n === 1) throw new Error('boom');
      return n;
    });
    const container = new ProviderContainer();
    const seen: number[] = [];
    container.listen(derived, (_p, n) => seen.push(n));

    container.read(trigger.notifier).state = 1;
    await Promise.resolve();
    expect(seen).toEqual([]);

    container.read(trigger.notifier).state = 2;
    await Promise.resolve();
    expect(seen).toEqual([2]);
  });

  it('handles listenManual(onError:) under unmount, explicit close, and React StrictMode remount', async () => {
    const trigger = new StateProvider(() => 0);
    const derived = new Provider((ref) => {
      const n = ref.watch(trigger);
      if (n > 0) throw new Error(`ui-err-${n}`);
      return n;
    });

    const errors: string[] = [];
    const createdSubs: ProviderSubscription[] = [];
    let refHandle: WidgetRef | undefined;

    function Panel() {
      const ref = useWidgetRef();
      refHandle = ref;
      useEffect(() => {
        const sub = ref.listenManual(derived, () => undefined, {
          onError: (e) => errors.push((e as Error).message),
        });
        createdSubs.push(sub);
      }, [ref]);
      return createElement('div', null, 'panel');
    }

    let setShow: ((v: boolean) => void) | undefined;
    function Host() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? createElement(Panel) : null;
    }

    mount(createElement(StrictMode, null, createElement(ProviderScope, null, createElement(Host))));

    expect(createdSubs.length).toBe(2);
    expect(createdSubs[0]!.closed).toBe(true);
    expect(createdSubs[1]!.closed).toBe(false);

    await act(async () => {
      refHandle!.read(trigger.notifier).state = 1;
      await Promise.resolve();
    });
    // StrictMode remount leaves exactly one active subscription — no duplicate error callback.
    expect(errors).toEqual(['ui-err-1']);

    // Unmount closes the surviving subscription and suppresses further error callbacks.
    act(() => {
      setShow!(false);
    });
    expect(createdSubs[1]!.closed).toBe(true);
    await act(async () => {
      refHandle!.read(trigger.notifier).state = 2;
      await Promise.resolve();
    });
    expect(errors).toEqual(['ui-err-1']);
  });
});
