import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BottomSheet, Color, Text } from '../src/index.js';

describe('BottomSheet and Color in @flutterbridge/runtime-react', () => {
  it('renders BottomSheet with drag handle and child', () => {
    const html = renderToStaticMarkup(
      createElement(BottomSheet, {
        showDragHandle: true,
        child: createElement(Text, { children: 'Sheet Body' }),
      }),
    );

    expect(html).toContain('bridge-bottom-sheet');
    expect(html).toContain('bridge-bottom-sheet-handle');
    expect(html).toContain('Sheet Body');
  });

  it('constructs Color and supports withAlpha, withOpacity, withValues, and toCss', () => {
    const base = new Color(0xff6750a4);
    expect(base.alpha).toBe(255);
    expect(base.red).toBe(0x67);
    expect(base.green).toBe(0x50);
    expect(base.blue).toBe(0xa4);
    expect(base.toCss()).toBe('#6750A4');

    const half = base.withOpacity(0.5);
    expect(half.alpha).toBe(128);
    expect(half.red).toBe(0x67);

    const alphaSet = base.withAlpha(64);
    expect(alphaSet.alpha).toBe(64);

    const valuesSet = base.withValues({ alpha: 0.25 });
    expect(valuesSet.alpha).toBe(64);

    const argb = Color.fromARGB(255, 10, 20, 30);
    expect(argb.toCss()).toBe('#0A141E');
  });
});
