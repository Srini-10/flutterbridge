import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  Axis,
  CustomScrollView,
  EdgeInsets,
  SliverList,
  SliverPadding,
  SliverToBoxAdapter,
  Text,
} from '../src/index.js';

describe('Slivers in @bridge/runtime-react', () => {
  it('renders CustomScrollView with SliverPadding, SliverToBoxAdapter, and SliverList', () => {
    const html = renderToStaticMarkup(
      createElement(
        CustomScrollView,
        { scrollDirection: Axis.vertical, shrinkWrap: true },
        createElement(SliverPadding, {
          key: 'pad',
          padding: EdgeInsets.all(12),
          sliver: createElement(SliverToBoxAdapter, {
            child: createElement(Text, null, 'Header'),
          }),
        }),
        createElement(
          SliverList,
          { key: 'list' },
          createElement(Text, { key: 'a', children: 'Row 1' }),
          createElement(Text, { key: 'b', children: 'Row 2' }),
        ),
      ),
    );

    expect(html).toContain('overflow-y:auto');
    expect(html).toContain('padding-top:12px');
    expect(html).toContain('Header');
    expect(html).toContain('Row 1');
    expect(html).toContain('Row 2');
  });
});
