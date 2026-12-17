// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MenuAnchor,
  MenuController,
  MenuItemButton,
  PopupMenuButton,
  PopupMenuDivider,
  PopupMenuItem,
  SubmenuButton,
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
  tokens: ['surface', 'surfaceContainer', 'onSurface', 'outlineVariant'].map((name) => ({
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

describe('PopupMenuButton and MenuAnchor runtime', () => {
  it('opens PopupMenuButton, renders items + divider, selects enabled item, and ignores disabled item', () => {
    const onSelected = vi.fn();
    const onOpened = vi.fn();
    const host = render(
      createElement(
        ThemeProvider,
        { descriptor: TEST_THEME },
        createElement(PopupMenuButton<string>, {
          tooltip: 'Actions',
          initialValue: 'alpha',
          onOpened,
          onSelected,
          itemBuilder: () => [
            createElement(PopupMenuItem<string>, { key: 'a', value: 'alpha', enabled: false, child: 'Alpha' }),
            createElement(PopupMenuDivider, { key: 'd' }),
            createElement(PopupMenuItem<string>, { key: 'b', value: 'beta', child: 'Beta' }),
          ],
        }),
      ),
    );

    const trigger = host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[role="menu"]')).toBeNull();

    act(() => trigger.click());
    expect(onOpened).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[role="separator"]')).not.toBeNull();

    const items = Array.from(host.querySelectorAll('[role="menuitem"]')) as HTMLButtonElement[];
    expect(items).toHaveLength(2);
    expect(items[0]!.disabled).toBe(true);
    expect(items[0]!.getAttribute('aria-current')).toBe('true');

    act(() => items[0]!.click());
    expect(onSelected).not.toHaveBeenCalled();

    act(() => items[1]!.click());
    expect(onSelected).toHaveBeenCalledWith('beta');
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('opens MenuAnchor via MenuController, toggles SubmenuButton, and closes on MenuItemButton press', () => {
    const controller = new MenuController();
    const onItem = vi.fn();
    const host = render(
      createElement(
        ThemeProvider,
        { descriptor: TEST_THEME },
        createElement(
          MenuAnchor,
          {
            controller,
            builder: (_ctx, ctrl) =>
              createElement(
                'button',
                {
                  type: 'button',
                  onClick: () => (ctrl.isOpen ? ctrl.close() : ctrl.open()),
                },
                ctrl.isOpen ? 'Close menu' : 'Open menu',
              ),
          },
          createElement(MenuItemButton, { key: 'i1', onPressed: onItem, child: 'Item 1' }),
          createElement(
            SubmenuButton,
            { key: 'sub', child: 'More' },
            createElement(MenuItemButton, { key: 's1', onPressed: onItem, child: 'Sub 1' }),
          ),
        ),
      ),
    );

    const anchorBtn = host.querySelector('button') as HTMLButtonElement;
    expect(anchorBtn.textContent).toBe('Open menu');
    expect(controller.isOpen).toBe(false);

    act(() => anchorBtn.click());
    expect(controller.isOpen).toBe(true);
    expect(anchorBtn.textContent).toBe('Close menu');

    const moreBtn = Array.from(host.querySelectorAll('[role="menuitem"]')).find((el) =>
      el.textContent?.includes('More'),
    ) as HTMLButtonElement;
    act(() => moreBtn.click());
    expect(host.textContent).toContain('Sub 1');

    const item1Btn = Array.from(host.querySelectorAll('[role="menuitem"]')).find(
      (el) => el.textContent === 'Item 1',
    ) as HTMLButtonElement;
    act(() => item1Btn.click());
    expect(onItem).toHaveBeenCalledTimes(1);
    expect(controller.isOpen).toBe(false);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });
});
