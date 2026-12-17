// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { BridgePreviewPlaceholder } from '../src/index.js';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; container: HTMLElement }> = [];

afterEach(() => {
  while (mounted.length > 0) {
    const entry = mounted.pop()!;
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe('BridgePreviewPlaceholder (ADR-0079)', () => {
  it('renders the striped placeholder label and diagnostic code', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() =>
      root.render(createElement(BridgePreviewPlaceholder, { label: 'MapView', code: 'BRG3001' })),
    );
    mounted.push({ root, container });

    const el = container.querySelector('[data-bridge-preview-placeholder="BRG3001"]') as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.textContent).toBe('Not translated: MapView (BRG3001)');
  });
});
