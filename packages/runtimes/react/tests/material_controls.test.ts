// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ButtonSegment,
  InputChip,
  SegmentedButton,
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

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

const theme: ThemeDescriptor = {
  tokens: [
    ['onSurface', '#FF1D1B20'],
    ['onSurfaceVariant', '#FF49454F'],
    ['outline', '#FF79747E'],
    ['outlineVariant', '#FFCAC4D0'],
    ['secondaryContainer', '#FFE8DEF8'],
    ['onSecondaryContainer', '#FF1D192B'],
  ].map(([name, light]) => ({ name: name!, group: 'color' as const, role: name!, light: light! })),
};

function app(element: ReactElement): HTMLElement {
  return render(createElement(ThemeProvider, { descriptor: theme }, element));
}

describe('InputChip', () => {
  it('invokes onSelected with negated selection and onDeleted independently', () => {
    const onSelected = vi.fn();
    const onDeleted = vi.fn();
    const container = app(
      createElement(InputChip, {
        label: createElement('span', null, 'Filter'),
        selected: false,
        onSelected,
        onDeleted,
      }),
    );
    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    act(() => buttons[0]!.click());
    expect(onSelected).toHaveBeenCalledWith(true);
    expect(onDeleted).not.toHaveBeenCalled();

    act(() => buttons[1]!.click());
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onSelected).toHaveBeenCalledTimes(1);
  });

  it('invokes onPressed and disables both buttons when isEnabled is false', () => {
    const onPressed = vi.fn();
    const onDeleted = vi.fn();
    const container = app(
      createElement(InputChip, {
        label: createElement('span', null, 'Disabled'),
        isEnabled: false,
        onPressed,
        onDeleted,
      }),
    );
    const buttons = container.querySelectorAll('button');
    expect(buttons[0]!.disabled).toBe(true);
    expect(buttons[1]!.disabled).toBe(true);
    act(() => {
      buttons[0]!.click();
      buttons[1]!.click();
    });
    expect(onPressed).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});

describe('SegmentedButton', () => {
  it('single-choice selects a new segment and refuses to deselect the sole selected segment by default', () => {
    const onSelectionChanged = vi.fn();
    const container = app(
      createElement(
        SegmentedButton<string>,
        {
          selected: new Set(['day']),
          onSelectionChanged,
        },
        createElement(ButtonSegment<string>, { value: 'day', label: 'Day' }),
        createElement(ButtonSegment<string>, { value: 'week', label: 'Week' }),
      ),
    );
    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.getAttribute('aria-checked')).toBe('true');
    expect(buttons[1]!.getAttribute('aria-checked')).toBe('false');

    // Tapping the already-selected sole segment is a no-op when emptySelectionAllowed is false.
    act(() => buttons[0]!.click());
    expect(onSelectionChanged).not.toHaveBeenCalled();

    // Tapping an unselected segment emits a single-element Set with that segment.
    act(() => buttons[1]!.click());
    expect(onSelectionChanged).toHaveBeenCalledTimes(1);
    expect([...onSelectionChanged.mock.calls[0]![0]]).toEqual(['week']);
  });

  it('emptySelectionAllowed lets the sole selected segment be deselected', () => {
    const onSelectionChanged = vi.fn();
    const container = app(
      createElement(
        SegmentedButton<string>,
        {
          selected: new Set(['day']),
          emptySelectionAllowed: true,
          onSelectionChanged,
        },
        createElement(ButtonSegment<string>, { value: 'day', label: 'Day' }),
        createElement(ButtonSegment<string>, { value: 'week', label: 'Week' }),
      ),
    );
    act(() => container.querySelectorAll('button')[0]!.click());
    expect(onSelectionChanged).toHaveBeenCalledTimes(1);
    expect([...onSelectionChanged.mock.calls[0]![0]]).toEqual([]);
  });

  it('multiSelectionEnabled toggles individual segments while preserving others and respects segment.enabled', () => {
    const onSelectionChanged = vi.fn();
    const container = app(
      createElement(
        SegmentedButton<string>,
        {
          selected: new Set(['s', 'm']),
          multiSelectionEnabled: true,
          onSelectionChanged,
        },
        createElement(ButtonSegment<string>, { value: 's', label: 'S' }),
        createElement(ButtonSegment<string>, { value: 'm', label: 'M' }),
        createElement(ButtonSegment<string>, { value: 'l', label: 'L', enabled: false }),
      ),
    );
    const buttons = container.querySelectorAll('button');
    expect(buttons[2]!.disabled).toBe(true);
    act(() => buttons[2]!.click());
    expect(onSelectionChanged).not.toHaveBeenCalled();

    act(() => buttons[0]!.click());
    expect([...onSelectionChanged.mock.calls[0]![0]]).toEqual(['m']);
  });
});
