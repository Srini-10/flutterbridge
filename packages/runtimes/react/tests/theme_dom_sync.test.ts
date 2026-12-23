// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { Brightness, ThemeProvider, useTheme, type ThemeDescriptor } from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const descriptor: ThemeDescriptor = {
  tokens: [
    { name: 'ext.BrandColors.accent', group: 'color', light: '#FF1E88E5', dark: '#FF90CAF9' },
  ],
};

afterEach(() => {
  delete document.documentElement.dataset.theme;
  document.body.innerHTML = '';
});

describe('Phase 4A-3: ThemeProvider data-theme DOM synchronization', () => {
  it('renders deterministically on the server without touching document', () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, {
        descriptor,
        children: createElement('span', null, 'SSR'),
      }),
    );
    expect(html).toBe('<span>SSR</span>');
  });

  it('syncs document.documentElement.dataset.theme on mount and when brightness flips', () => {
    let toggle: (() => void) | undefined;

    function Toggle() {
      const theme = useTheme();
      toggle = () => {
        theme.brightness.set(
          theme.brightness.peek() === Brightness.light ? Brightness.dark : Brightness.light,
        );
      };
      return createElement('span', null, 'Ready');
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(createElement(ThemeProvider, { descriptor, children: createElement(Toggle) }));
    });
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => {
      toggle?.();
    });
    expect(document.documentElement.dataset.theme).toBe('dark');

    act(() => {
      toggle?.();
    });
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => {
      root.unmount();
    });
  });
});
