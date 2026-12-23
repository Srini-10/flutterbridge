import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Text, ThemeProvider, type ThemeDescriptor } from '../src/index.js';

const theme: ThemeDescriptor = {
  tokens: [
    {
      name: 'colorFF1E88E5',
      group: 'color',
      light: '#FF1E88E5',
      dark: '#FF90CAF9',
    },
    {
      name: 'colorFF2E7D32',
      group: 'color',
      light: '#FF2E7D32',
      dark: '#FFA5D6A7',
    },
  ],
};

describe('Phase 3D: runtime Text core TextStyle properties', () => {
  it('renders plain Text without style attribute and without ThemeProvider', () => {
    expect(renderToStaticMarkup(createElement(Text, { children: 'Plain' }))).toBe(
      '<span>Plain</span>',
    );
  });

  it('renders individual core TextStyle properties with exact CSS semantics', () => {
    expect(renderToStaticMarkup(createElement(Text, { fontSize: 20, children: 'Size' }))).toBe(
      '<span style="font-size:20px">Size</span>',
    );
    expect(
      renderToStaticMarkup(createElement(Text, { fontStyle: 'italic', children: 'Italic' })),
    ).toBe('<span style="font-style:italic">Italic</span>');
    expect(
      renderToStaticMarkup(createElement(Text, { fontStyle: 'normal', children: 'Normal' })),
    ).toBe('<span style="font-style:normal">Normal</span>');
    expect(
      renderToStaticMarkup(createElement(Text, { letterSpacing: 1.5, children: 'Wide' })),
    ).toBe('<span style="letter-spacing:1.5px">Wide</span>');
    expect(
      renderToStaticMarkup(createElement(Text, { letterSpacing: -0.5, children: 'Tight' })),
    ).toBe('<span style="letter-spacing:-0.5px">Tight</span>');
    expect(renderToStaticMarkup(createElement(Text, { lineHeight: 1.5, children: 'Line' }))).toBe(
      '<span style="line-height:1.5">Line</span>',
    );
    expect(
      renderToStaticMarkup(
        createElement(Text, { textDecoration: 'underline', children: 'Underline' }),
      ),
    ).toBe('<span style="text-decoration-line:underline">Underline</span>');
    expect(
      renderToStaticMarkup(
        createElement(Text, { textDecoration: 'line-through', children: 'Strike' }),
      ),
    ).toBe('<span style="text-decoration-line:line-through">Strike</span>');
    expect(
      renderToStaticMarkup(
        createElement(Text, { textDecoration: 'overline', children: 'Overline' }),
      ),
    ).toBe('<span style="text-decoration-line:overline">Overline</span>');
    expect(
      renderToStaticMarkup(createElement(Text, { textDecoration: 'none', children: 'None' })),
    ).toBe('<span style="text-decoration-line:none">None</span>');
  });

  it('resolves colorRole through ThemeProvider without breaking non-color Text', () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, {
        descriptor: theme,
        children: createElement(Text, { colorRole: 'colorFF1E88E5', children: 'Blue' }),
      }),
    );
    expect(html).toBe('<span style="color:rgb(30 136 229)">Blue</span>');
  });

  it('combines Phase 3C and Phase 3D properties on the same Text element', () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, {
        descriptor: theme,
        children: createElement(Text, {
          fontFamily: 'DemoFont',
          fontWeight: 700,
          fontSize: 18,
          colorRole: 'colorFF2E7D32',
          fontStyle: 'italic',
          letterSpacing: 0.75,
          lineHeight: 1.4,
          textDecoration: 'underline',
          children: 'Combined',
        }),
      }),
    );
    expect(html).toBe(
      '<span style="font-family:DemoFont;font-weight:700;font-size:18px;color:rgb(46 125 50);font-style:italic;letter-spacing:0.75px;line-height:1.4;text-decoration-line:underline">Combined</span>',
    );
  });
});
