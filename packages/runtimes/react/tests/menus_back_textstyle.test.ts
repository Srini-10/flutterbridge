// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BackButton,
  DefaultTextStyle,
  DropdownMenu,
  DropdownMenuEntry,
  RouterProvider,
  TextEditingController,
  ThemeProvider,
  useRouter,
  useSignal,
  type RouterDescriptor,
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
    'onSurface',
    'onSurfaceVariant',
    'outline',
    'primary',
    'error',
  ].map((name) => ({ name, group: 'color' as const, role: name, light: '#FF1D1B20' })),
};

const app = (element: ReactElement): HTMLElement =>
  render(createElement(ThemeProvider, { descriptor: theme }, element));

describe('DefaultTextStyle', () => {
  it('applies textAlign, softWrap=false, and maxLines CSS inheritance', () => {
    const container = render(
      createElement(DefaultTextStyle, {
        textAlign: 'center',
        softWrap: false,
        maxLines: 2,
        child: createElement('span', null, 'Sample'),
      }),
    );
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.textAlign).toBe('center');
    expect(wrapper.style.whiteSpace).toBe('nowrap');
    expect(wrapper.style.overflow).toBe('hidden');
    expect(wrapper.textContent).toBe('Sample');
  });
});

describe('BackButton', () => {
  it('calls custom onPressed when provided and does not throw outside RouterProvider', () => {
    const onPressed = vi.fn();
    const container = app(createElement(BackButton, { onPressed }));
    const button = container.querySelector('button[aria-label="Back"]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    act(() => button.click());
    expect(onPressed).toHaveBeenCalledTimes(1);

    const noRouter = app(createElement(BackButton, {}));
    const bare = noRouter.querySelector('button[aria-label="Back"]') as HTMLButtonElement;
    expect(() => act(() => bare.click())).not.toThrow();
  });

  it('pops the enclosing RouterProvider when canPop is true', () => {
    const descriptor: RouterDescriptor = {
      routes: [
        { name: 'home', path: '/' },
        { name: 'detail', path: '/detail' },
      ],
      initial: 'home',
    };
    function Harness(): ReactElement {
      const router = useRouter();
      const current = useSignal(router.current);
      return createElement(
        'div',
        null,
        createElement('span', { id: 'loc' }, current.path),
        createElement(
          'button',
          { type: 'button', onClick: () => router.push({ kind: 'route', route: 'detail' }) },
          'Go',
        ),
        createElement(BackButton, {}),
      );
    }
    const container = app(createElement(RouterProvider, { descriptor }, createElement(Harness)));
    expect(container.querySelector('#loc')!.textContent).toBe('/');
    const go = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Go')!;
    act(() => go.click());
    expect(container.querySelector('#loc')!.textContent).toBe('/detail');

    const back = container.querySelector('button[aria-label="Back"]') as HTMLButtonElement;
    act(() => back.click());
    expect(container.querySelector('#loc')!.textContent).toBe('/');
  });
});

describe('DropdownMenu and DropdownMenuEntry', () => {
  it('initializes controller from initialSelection, filters when enableFilter=true, respects disabled entries, and calls onSelected', () => {
    const controller = new TextEditingController();
    const onSelected = vi.fn();
    const entries = [
      new DropdownMenuEntry({ value: 'blue', label: 'Blue' }),
      new DropdownMenuEntry({ value: 'green', label: 'Green' }),
      new DropdownMenuEntry({ value: 'grey', label: 'Grey', enabled: false }),
    ];

    const container = app(
      createElement(DropdownMenu<string>, {
        controller,
        initialSelection: 'blue',
        enableFilter: true,
        dropdownMenuEntries: entries,
        onSelected,
      }),
    );

    const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(input.value).toBe('Blue');
    expect(controller.text).toBe('Blue');

    const toggle = container.querySelector('button[aria-label="Toggle menu"]') as HTMLButtonElement;
    act(() => toggle.click());

    const options = Array.from(container.querySelectorAll('button[role="option"]')) as HTMLButtonElement[];
    expect(options.map((o) => o.textContent)).toEqual(['Blue', 'Green', 'Grey']);
    expect(options[2]!.disabled).toBe(true);

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'gr');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const filtered = Array.from(container.querySelectorAll('button[role="option"]')) as HTMLButtonElement[];
    expect(filtered.map((o) => o.textContent)).toEqual(['Green', 'Grey']);

    act(() => filtered[0]!.click());
    expect(onSelected).toHaveBeenCalledWith('green');
    expect(controller.text).toBe('Green');
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });
});
