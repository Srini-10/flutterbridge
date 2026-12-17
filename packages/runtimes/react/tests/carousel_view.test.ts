// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CarouselView } from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

function render(element: ReactElement): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  mounted.push({ root, container });
  return container;
}

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe('CarouselView runtime', () => {
  it('renders items with itemExtent, scroll-snap when itemSnapping is true, and invokes onTap with index', () => {
    const onTap = vi.fn();
    const host = render(
      createElement(
        CarouselView,
        {
          itemExtent: 180,
          shrinkExtent: 100,
          itemSnapping: true,
          onTap,
        },
        createElement('span', { key: '0' }, 'Item 0'),
        createElement('span', { key: '1' }, 'Item 1'),
      ),
    );

    const container = host.firstElementChild as HTMLElement;
    expect(container.style.display).toBe('flex');
    expect(container.style.flexDirection).toBe('row');
    expect(container.style.scrollSnapType).toBe('x mandatory');

    const firstItem = container.children[0] as HTMLElement;
    const secondItem = container.children[1] as HTMLElement;
    expect(firstItem.style.width).toBe('180px');
    expect(firstItem.style.minWidth).toBe('100px');
    expect(firstItem.style.scrollSnapAlign).toBe('start');

    act(() => secondItem.click());
    expect(onTap).toHaveBeenCalledWith(1);
  });
});
