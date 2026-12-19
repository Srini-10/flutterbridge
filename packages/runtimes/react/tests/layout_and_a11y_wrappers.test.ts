import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  Axis,
  ListBody,
  MainAxisAlignment,
  MergeSemantics,
  OverflowBar,
  PopScope,
  RepaintBoundary,
  Semantics,
  Text,
} from '../src/index.js';

describe('P2-9 layout and accessibility wrappers in @flutterbridge/runtime-react', () => {
  it('renders RepaintBoundary, MergeSemantics, Semantics, and PopScope', () => {
    const html = renderToStaticMarkup(
      createElement(RepaintBoundary, {
        child: createElement(PopScope, {
          canPop: false,
          child: createElement(MergeSemantics, {
            child: createElement(Semantics, {
              label: 'Save action',
              button: true,
              enabled: false,
              child: createElement(Text, { children: 'Save' }),
            }),
          }),
        }),
      }),
    );

    expect(html).toContain('aria-label="Save action"');
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('Save');
  });

  it('renders ListBody and OverflowBar', () => {
    const html = renderToStaticMarkup(
      createElement(
        ListBody,
        { mainAxis: Axis.horizontal, reverse: true },
        createElement(
          OverflowBar,
          { key: 'bar', spacing: 8, overflowSpacing: 4, alignment: MainAxisAlignment.end },
          createElement(Text, { key: 'a', children: 'Cancel' }),
          createElement(Text, { key: 'b', children: 'OK' }),
        ),
      ),
    );

    expect(html).toContain('flex-direction:row-reverse');
    expect(html).toContain('flex-wrap:wrap');
    expect(html).toContain('column-gap:8px');
    expect(html).toContain('row-gap:4px');
    expect(html).toContain('justify-content:flex-end');
    expect(html).toContain('Cancel');
    expect(html).toContain('OK');
  });
});
