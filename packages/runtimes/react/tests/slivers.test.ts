import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  Axis,
  CustomScrollView,
  EdgeInsets,
  MultiSliver,
  SliverAppBar,
  SliverFillRemaining,
  SliverGap,
  SliverGrid,
  SliverList,
  SliverPadding,
  SliverToBoxAdapter,
  Text,
  ThemeProvider,
} from '../src/index.js';

describe('Slivers in @flutterbridge/runtime-react', () => {
  it('renders CustomScrollView with SliverAppBar, SliverPadding, SliverToBoxAdapter, SliverList, and SliverGrid', () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        {
          descriptor: {
            tokens: [
              { name: 'surface', role: 'surface', group: 'color', light: '#FEF7FF' },
              { name: 'onSurface', role: 'onSurface', group: 'color', light: '#1D1B20' },
              { name: 'onSurfaceVariant', role: 'onSurfaceVariant', group: 'color', light: '#49454F' },
            ],
          },
          children: createElement(
            CustomScrollView,
            { scrollDirection: Axis.vertical, shrinkWrap: true },
            createElement(SliverAppBar, {
              key: 'appbar',
              pinned: true,
              title: createElement(Text, { children: 'Sliver Title' }),
            }),
            createElement(SliverPadding, {
              key: 'pad',
              padding: EdgeInsets.all(12),
              sliver: createElement(SliverToBoxAdapter, {
                child: createElement(Text, { children: 'Header' }),
              }),
            }),
            createElement(
              SliverList,
              { key: 'list' },
              createElement(Text, { key: 'a', children: 'Row 1' }),
              createElement(Text, { key: 'b', children: 'Row 2' }),
            ),
            createElement(
              SliverGrid,
              { key: 'grid', crossAxisCount: 2, mainAxisSpacing: 8, crossAxisSpacing: 8 },
              createElement(Text, { key: 'g1', children: 'Tile 1' }),
              createElement(Text, { key: 'g2', children: 'Tile 2' }),
            ),
            createElement(SliverGap, { key: 'sgap', mainAxisExtent: 24 }),
            createElement(
              MultiSliver,
              { key: 'multi' },
              createElement(SliverToBoxAdapter, {
                key: 'm1',
                child: createElement(Text, { children: 'Grouped 1' }),
              }),
              createElement(SliverToBoxAdapter, {
                key: 'm2',
                child: createElement(Text, { children: 'Grouped 2' }),
              }),
            ),
            createElement(SliverFillRemaining, {
              key: 'fill',
              hasScrollBody: false,
              child: createElement(Text, { children: 'Footer Fill' }),
            }),
          ),
        },
      ),
    );

    expect(html).toContain('overflow-y:auto');
    expect(html).toContain('position:sticky');
    expect(html).toContain('Sliver Title');
    expect(html).toContain('padding-top:12px');
    expect(html).toContain('Header');
    expect(html).toContain('Row 1');
    expect(html).toContain('Row 2');
    expect(html).toContain('repeat(2, 1fr)');
    expect(html).toContain('Tile 1');
    expect(html).toContain('Tile 2');
    expect(html).toContain('flex-basis:24px');
    expect(html).toContain('Grouped 1');
    expect(html).toContain('Grouped 2');
    expect(html).toContain('flex-grow:1');
    expect(html).toContain('Footer Fill');
  });
});
