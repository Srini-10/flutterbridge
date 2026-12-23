import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Text } from '../src/index.js';

describe('Phase 3C: runtime Text fontFamily and fontWeight', () => {
  it('renders plain Text with no style attribute', () => {
    expect(renderToStaticMarkup(createElement(Text, null, 'Plain'))).toBe('<span>Plain</span>');
  });

  it('applies custom fontFamily and numeric fontWeight', () => {
    const regular = renderToStaticMarkup(
      createElement(Text, { fontFamily: 'DemoFont', fontWeight: 400, children: 'Regular' }),
    );
    expect(regular).toBe('<span style="font-family:DemoFont;font-weight:400">Regular</span>');

    const bold = renderToStaticMarkup(
      createElement(Text, { fontFamily: 'DemoFont', fontWeight: 700, children: 'Bold' }),
    );
    expect(bold).toBe('<span style="font-family:DemoFont;font-weight:700">Bold</span>');
  });

  it('applies fontFamily or fontWeight independently', () => {
    expect(renderToStaticMarkup(createElement(Text, { fontFamily: 'Inter', children: 'Family' }))).toBe(
      '<span style="font-family:Inter">Family</span>',
    );
    expect(renderToStaticMarkup(createElement(Text, { fontWeight: 600, children: 'Weight' }))).toBe(
      '<span style="font-weight:600">Weight</span>',
    );
  });
});
