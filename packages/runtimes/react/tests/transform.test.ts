import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Offset, Text, Transform } from '../src/index.js';

describe('P2-9: Transform in @flutterbridge/runtime-react', () => {
  it('renders translate, rotate, and scale CSS transforms', () => {
    const html = renderToStaticMarkup(
      createElement(Transform, {
        offset: new Offset(12, -8),
        angle: 0.5,
        scale: 1.5,
        child: createElement(Text, { children: 'Moved' }),
      }),
    );

    expect(html).toContain('transform:translate(12px, -8px) rotate(0.5rad) scale(1.5)');
    expect(html).toContain('Moved');
  });

  it('supports distinct scaleX and scaleY factors', () => {
    const html = renderToStaticMarkup(
      createElement(Transform, {
        scaleX: 2,
        scaleY: 0.5,
        child: createElement(Text, { children: 'Stretched' }),
      }),
    );

    expect(html).toContain('transform:scale(2, 0.5)');
    expect(html).toContain('Stretched');
  });

  it('omits transform style when no transform props are provided', () => {
    const html = renderToStaticMarkup(
      createElement(Transform, {
        child: createElement(Text, { children: 'Plain' }),
      }),
    );

    expect(html).not.toContain('transform:');
    expect(html).toContain('Plain');
  });
});
