// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SearchAnchor,
  SearchController,
  TextSelection,
  ThemeProvider,
  type ThemeDescriptor,
} from '../src/index.js';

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

const TEST_THEME: ThemeDescriptor = {
  tokens: ['surface', 'surfaceContainerHigh', 'onSurface', 'onSurfaceVariant', 'outlineVariant'].map((name) => ({
    name,
    group: 'color' as const,
    role: name,
    light: '#FFF3EDF7',
  })),
};

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe('SearchController and SearchAnchor runtime', () => {
  it('opens SearchAnchor.bar view, filters suggestions via controller.value.text, and closes via closeView', () => {
    const controller = new SearchController();
    const items = ['Red', 'Green', 'Blue'];

    const host = render(
      createElement(
        ThemeProvider,
        { descriptor: TEST_THEME },
        createElement(SearchAnchor, {
          isBar: true,
          searchController: controller,
          barHintText: 'Search colors',
          suggestionsBuilder: (_ctx, ctrl) =>
            items
              .filter((item) => item.toLowerCase().includes(ctrl.value.text.toLowerCase()))
              .map((item) =>
                createElement(
                  'button',
                  {
                    key: item,
                    type: 'button',
                    onClick: () => {
                      ctrl.selection = TextSelection.collapsed({ offset: item.length });
                      ctrl.closeView(item);
                    },
                  },
                  item,
                ),
              ),
        }),
      ),
    );

    const barBtn = host.querySelector('button') as HTMLButtonElement;
    expect(barBtn.textContent).toBe('Search colors');
    expect(controller.isOpen).toBe(false);

    act(() => barBtn.click());
    expect(controller.isOpen).toBe(true);
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();

    const blueBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Blue') as HTMLButtonElement;
    act(() => blueBtn.click());
    expect(controller.isOpen).toBe(false);
    expect(controller.text).toBe('Blue');
    expect(controller.selection.baseOffset).toBe(4);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });
});
