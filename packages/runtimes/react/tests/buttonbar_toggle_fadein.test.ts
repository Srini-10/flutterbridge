import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  ButtonBar,
  FadeInImage,
  NetworkImage,
  Text,
  ThemeProvider,
  ToggleButtons,
} from '../src/index.js';

describe('P2-9 batch 2: ButtonBar, ToggleButtons, FadeInImage in @flutterbridge/runtime-react', () => {
  it('renders ButtonBar via OverflowBar with spacing and alignment', () => {
    const html = renderToStaticMarkup(
      createElement(
        ButtonBar,
        { alignment: 'end' },
        createElement(Text, { key: 'a', children: 'Cancel' }),
        createElement(Text, { key: 'b', children: 'Save' }),
      ),
    );

    expect(html).toContain('Cancel');
    expect(html).toContain('Save');
    expect(html).toContain('justify-content:flex-end');
    expect(html).toContain('gap:8px');
  });

  it('renders ToggleButtons with aria-pressed states and M3 catalog theme roles', () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, {
        descriptor: {
          tokens: [
            { name: 'outline', role: 'outline', group: 'color', light: '#79747E' },
            { name: 'onSurface', role: 'onSurface', group: 'color', light: '#1D1B20' },
            { name: 'secondaryContainer', role: 'secondaryContainer', group: 'color', light: '#E8DEF8' },
            { name: 'onSecondaryContainer', role: 'onSecondaryContainer', group: 'color', light: '#1D192B' },
          ],
        },
        children: createElement(
          ToggleButtons,
          { isSelected: [true, false], onPressed: () => {} },
          createElement(Text, { key: 'bold', children: 'B' }),
          createElement(Text, { key: 'italic', children: 'I' }),
        ),
      }),
    );

    expect(html).toContain('role="group"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('B');
    expect(html).toContain('I');
    expect(html).not.toContain('disabled=""');
  });

  it('disables ToggleButtons when onPressed is omitted', () => {
    const html = renderToStaticMarkup(
      createElement(ThemeProvider, {
        descriptor: {
          tokens: [
            { name: 'outline', role: 'outline', group: 'color', light: '#79747E' },
            { name: 'onSurface', role: 'onSurface', group: 'color', light: '#1D1B20' },
            { name: 'secondaryContainer', role: 'secondaryContainer', group: 'color', light: '#E8DEF8' },
            { name: 'onSecondaryContainer', role: 'onSecondaryContainer', group: 'color', light: '#1D192B' },
          ],
        },
        children: createElement(
          ToggleButtons,
          { isSelected: [false] },
          createElement(Text, { key: 'only', children: 'A' }),
        ),
      }),
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('A');
  });

  it('renders FadeInImage with stacked placeholder and target images', () => {
    const html = renderToStaticMarkup(
      createElement(FadeInImage, {
        placeholder: new NetworkImage('https://example.com/placeholder.png'),
        image: new NetworkImage('https://example.com/full.png'),
        width: 120,
        height: 80,
        fit: 'cover',
      }),
    );

    expect(html).toContain('src="https://example.com/placeholder.png"');
    expect(html).toContain('src="https://example.com/full.png"');
    expect(html).toContain('width:120px');
    expect(html).toContain('height:80px');
    expect(html).toContain('object-fit:cover');
    expect(html).toContain('opacity:1');
    expect(html).toContain('opacity:0');
  });
});
