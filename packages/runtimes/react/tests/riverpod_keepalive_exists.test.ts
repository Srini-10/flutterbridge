import { describe, expect, it } from 'vitest';

import {
  Provider,
  ProviderContainer,
  defineFamily,
  type KeepAliveLink,
} from '../src/index.js';

const flushMicrotasks = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

describe('Phase 4B-9: ref.keepAlive() and ref.exists()', () => {
  it('keeps an autoDispose provider alive while a KeepAliveLink is open and disposes when closed', async () => {
    let builds = 0;
    let disposes = 0;
    let link: KeepAliveLink | undefined;

    const cached = new Provider<number>(
      (ref) => {
        builds += 1;
        link = ref.keepAlive();
        ref.onDispose(() => {
          disposes += 1;
        });
        return builds * 10;
      },
      { autoDispose: true },
    );

    const container = new ProviderContainer();
    expect(container.exists(cached)).toBe(false);
    expect(container.read(cached)).toBe(10);
    expect(container.exists(cached)).toBe(true);

    await flushMicrotasks();
    // Still alive because KeepAliveLink is open.
    expect(disposes).toBe(0);
    expect(container.exists(cached)).toBe(true);
    expect(link!.closed).toBe(false);

    link!.close();
    expect(link!.closed).toBe(true);
    link!.close(); // idempotent double close
    expect(link!.closed).toBe(true);

    await flushMicrotasks();
    expect(disposes).toBe(1);
    expect(container.exists(cached)).toBe(false);

    // Next read builds a fresh value.
    expect(container.read(cached)).toBe(20);
    expect(builds).toBe(2);
  });

  it('requires all KeepAliveLinks for the current build to close before disposing', async () => {
    let disposes = 0;
    let linkA: KeepAliveLink | undefined;
    let linkB: KeepAliveLink | undefined;

    const p = new Provider<string>(
      (ref) => {
        linkA = ref.keepAlive();
        linkB = ref.keepAlive();
        ref.onDispose(() => {
          disposes += 1;
        });
        return 'held';
      },
      { autoDispose: true },
    );

    const container = new ProviderContainer();
    expect(container.read(p)).toBe('held');

    await flushMicrotasks();
    expect(disposes).toBe(0);

    linkA!.close();
    await flushMicrotasks();
    // linkB is still open.
    expect(disposes).toBe(0);
    expect(container.exists(p)).toBe(true);

    linkB!.close();
    await flushMicrotasks();
    expect(disposes).toBe(1);
    expect(container.exists(p)).toBe(false);
  });

  it('clears old build links on invalidate so old links cannot pin or dispose a newer build', async () => {
    let builds = 0;
    let disposes = 0;
    const links: KeepAliveLink[] = [];

    const p = new Provider<number>(
      (ref) => {
        builds += 1;
        links.push(ref.keepAlive());
        ref.onDispose(() => {
          disposes += 1;
        });
        return builds;
      },
      { autoDispose: true },
    );

    const container = new ProviderContainer();
    const sub = container.listen(p, () => undefined);
    expect(container.read(p)).toBe(1);

    container.invalidate(p);
    expect(container.read(p)).toBe(2);
    expect(builds).toBe(2);
    expect(disposes).toBe(1);

    // Closing old link from build 1 must not affect build 2.
    links[0]!.close();
    sub.close();
    await flushMicrotasks();
    // Build 2 is still alive because its own link (links[1]) is still open.
    expect(disposes).toBe(1);
    expect(container.exists(p)).toBe(true);

    // Closing build 2's link allows normal auto-disposal.
    links[1]!.close();
    await flushMicrotasks();
    expect(disposes).toBe(2);
    expect(container.exists(p)).toBe(false);
  });

  it('ref.exists() neither initializes an uninitialized provider nor adds a dependency edge', () => {
    let targetBuilds = 0;
    let observerBuilds = 0;

    const target = new Provider<number>(() => {
      targetBuilds += 1;
      return 42;
    });

    const observer = new Provider<boolean>((ref) => {
      observerBuilds += 1;
      return ref.exists(target);
    });

    const container = new ProviderContainer();
    expect(container.exists(target)).toBe(false);
    expect(container.read(observer)).toBe(false);
    expect(targetBuilds).toBe(0);
    expect(observerBuilds).toBe(1);

    // Reading target initializes it, but must NOT rebuild observer (no dependency edge).
    expect(container.read(target)).toBe(42);
    expect(container.exists(target)).toBe(true);
    expect(observerBuilds).toBe(1);

    // Invalidating target also must NOT rebuild observer.
    container.invalidate(target);
    expect(container.read(target)).toBe(42);
    expect(observerBuilds).toBe(1);

    // Refreshing observer explicitly now sees true.
    expect(container.refresh(observer)).toBe(true);
    expect(observerBuilds).toBe(2);
  });

  it('tracks exists() and keepAlive() independently per family member', async () => {
    const disposes: string[] = [];
    const links = new Map<string, KeepAliveLink>();

    const item = defineFamily<string, string>(
      'provider',
      (ref, id) => {
        links.set(id, ref.keepAlive());
        ref.onDispose(() => disposes.push(id));
        return `item:${id}`;
      },
      { autoDispose: true },
    );

    const container = new ProviderContainer();
    expect(container.exists(item('a'))).toBe(false);
    expect(container.exists(item('b'))).toBe(false);

    expect(container.read(item('a'))).toBe('item:a');
    expect(container.exists(item('a'))).toBe(true);
    expect(container.exists(item('b'))).toBe(false);

    expect(container.read(item('b'))).toBe('item:b');
    expect(container.exists(item('b'))).toBe(true);

    links.get('a')!.close();
    await flushMicrotasks();
    expect(disposes).toEqual(['a']);
    expect(container.exists(item('a'))).toBe(false);
    expect(container.exists(item('b'))).toBe(true);

    links.get('b')!.close();
    await flushMicrotasks();
    expect(disposes).toEqual(['a', 'b']);
    expect(container.exists(item('b'))).toBe(false);
  });
});
