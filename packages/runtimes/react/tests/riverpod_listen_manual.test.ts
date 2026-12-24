// @vitest-environment jsdom
import { StrictMode, act, createElement, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  Provider,
  ProviderContainer,
  ProviderScope,
  StateProvider,
  useWidgetRef,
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

describe('Phase 4B-7: Subscription.closed and useWidgetRef().listenManual()', () => {
  it('tracks closed state and idempotent close() on ProviderContainer.listen', () => {
    const count = new StateProvider(() => 0);
    const container = new ProviderContainer();
    const seen: number[] = [];
    const sub = container.listen(count, (_prev, next) => seen.push(next));

    expect(sub.closed).toBe(false);
    expect(sub.read()).toBe(0);

    container.read(count.notifier).state = 1;
    expect(seen).toEqual([1]);
    expect(sub.read()).toBe(1);

    sub.close();
    expect(sub.closed).toBe(true);
    sub.close(); // idempotent double close
    expect(sub.closed).toBe(true);

    container.read(count.notifier).state = 2;
    expect(seen).toEqual([1]);
  });

  it('supports lifecycle registration, fireImmediately, multiple subscriptions, read(), explicit close(), and unmount cleanup', () => {
    const count = new StateProvider(() => 10);
    const label = new Provider(() => 'hello');
    const aEvents: Array<[number | null, number]> = [];
    const bEvents: Array<[number | null, number]> = [];
    let refHandle: WidgetRef | undefined;
    let subA: ProviderSubscription | undefined;
    let subB: ProviderSubscription | undefined;

    function Panel() {
      const ref = useWidgetRef();
      refHandle = ref;
      useEffect(() => {
        subA = ref.listenManual(count, (prev, next) => aEvents.push([prev, next]), { fireImmediately: true });
        subB = ref.listenManual(count, (prev, next) => bEvents.push([prev, next]), { fireImmediately: false });
      }, [ref]);
      return createElement('div', null, ref.read(label));
    }

    let setShow: ((v: boolean) => void) | undefined;
    function Host() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? createElement(Panel) : null;
    }

    mount(createElement(ProviderScope, null, createElement(Host)));

    expect(aEvents).toEqual([[null, 10]]);
    expect(bEvents).toEqual([]);
    expect(subA!.closed).toBe(false);
    expect(subB!.closed).toBe(false);
    expect(subA!.read()).toBe(10);

    act(() => {
      refHandle!.read(count.notifier).state = 11;
    });
    expect(aEvents).toEqual([[null, 10], [10, 11]]);
    expect(bEvents).toEqual([[10, 11]]);

    // Explicit close on subA stops only subA.
    subA!.close();
    expect(subA!.closed).toBe(true);
    subA!.close(); // double close is a safe no-op
    expect(subB!.closed).toBe(false);

    act(() => {
      refHandle!.read(count.notifier).state = 12;
    });
    expect(aEvents).toEqual([[null, 10], [10, 11]]);
    expect(bEvents).toEqual([[10, 11], [11, 12]]);

    // Unmount closes remaining subB automatically and guards post-disposal use.
    act(() => {
      setShow!(false);
    });
    expect(subB!.closed).toBe(true);
    expect(() => refHandle!.listenManual(count, () => undefined)).toThrow(/disposed/i);
  });

  it('survives React StrictMode mount -> unmount -> remount with exactly one active subscription', () => {
    const count = new StateProvider(() => 0);
    const events: number[] = [];
    const createdSubs: ProviderSubscription[] = [];
    let refHandle: WidgetRef | undefined;

    function Panel() {
      const ref = useWidgetRef();
      refHandle = ref;
      useEffect(() => {
        const sub = ref.listenManual(count, (_prev, next) => events.push(next));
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

    // StrictMode ran mount -> cleanup -> mount: first sub closed, second sub active.
    expect(createdSubs.length).toBe(2);
    expect(createdSubs[0]!.closed).toBe(true);
    expect(createdSubs[1]!.closed).toBe(false);

    act(() => {
      refHandle!.read(count.notifier).state = 1;
    });
    // Exactly one delivery — no duplicate active subscriptions.
    expect(events).toEqual([1]);

    // Real unmount closes the surviving subscription.
    act(() => {
      setShow!(false);
    });
    expect(createdSubs[1]!.closed).toBe(true);
    act(() => {
      refHandle!.read(count.notifier).state = 2;
    });
    expect(events).toEqual([1]);
  });

  it('respects ProviderScope overrides, invalidate, and refresh', () => {
    const base = new StateProvider(() => 5);
    const events: number[] = [];
    let refHandle: WidgetRef | undefined;
    let sub: ProviderSubscription | undefined;

    function Panel() {
      const ref = useWidgetRef();
      refHandle = ref;
      useEffect(() => {
        sub = ref.listenManual(base, (_prev, next) => events.push(next));
      }, [ref]);
      return createElement('div', null, String(ref.read(base)));
    }

    mount(createElement(ProviderScope, { overrides: [base.overrideWith(() => 50)] }, createElement(Panel)));
    expect(sub!.read()).toBe(50);

    act(() => {
      refHandle!.read(base.notifier).state = 51;
    });
    expect(events).toEqual([51]);

    act(() => {
      refHandle!.invalidate(base);
    });
    expect(refHandle!.refresh(base)).toBe(50);
  });
});
