// @vitest-environment jsdom

import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Clipboard,
  ClipboardData,
  FractionalTranslation,
  Offset,
  Radio,
  RadioGroup,
  RadioListTile,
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
    'primary',
    'onPrimary',
    'onSurface',
    'onSurfaceVariant',
    'surface',
  ].map((name) => ({ name, group: 'color' as const, role: name, light: '#FF1D1B20' })),
};

const app = (element: ReactElement): HTMLElement =>
  render(createElement(ThemeProvider, { descriptor: theme }, element));

describe('RadioGroup, Radio, and RadioListTile', () => {
  it('coordinates checked state and onChanged through RadioGroup context and respects enabled=false', () => {
    const onChanged = vi.fn();
    const container = app(
      createElement(RadioGroup<string>, {
        groupValue: 'a',
        onChanged,
        child: createElement(
          'div',
          null,
          createElement(RadioListTile<string>, {
            value: 'a',
            title: createElement('span', null, 'Option A'),
          }),
          createElement(RadioListTile<string>, {
            value: 'b',
            title: createElement('span', null, 'Option B'),
          }),
          createElement(RadioListTile<string>, {
            value: 'c',
            enabled: false,
            title: createElement('span', null, 'Option C'),
          }),
          createElement(Radio<string>, { value: 'd' }),
        ),
      }),
    );

    const radios = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    expect(radios).toHaveLength(4);
    expect(radios[0]!.checked).toBe(true);
    expect(radios[1]!.checked).toBe(false);
    expect(radios[2]!.disabled).toBe(true);
    expect(radios[3]!.disabled).toBe(false);

    act(() => {
      radios[1]!.click();
    });
    expect(onChanged).toHaveBeenCalledWith('b');

    act(() => {
      radios[2]!.click();
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});

describe('FractionalTranslation', () => {
  it('translates its child using CSS percentage transform from Offset', () => {
    const container = render(
      createElement(FractionalTranslation, {
        translation: new Offset(0.5, -0.25),
        child: createElement('span', null, 'Shifted'),
      }),
    );
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.transform).toBe('translate(50%, -25%)');
    expect(wrapper.textContent).toBe('Shifted');
  });
});

describe('Clipboard and ClipboardData', () => {
  it('writes ClipboardData.text to navigator.clipboard.writeText when present', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    await Clipboard.setData(new ClipboardData({ text: '#6750a4' }));
    expect(writeText).toHaveBeenCalledWith('#6750a4');
  });
});
