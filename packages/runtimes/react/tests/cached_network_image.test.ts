import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CachedNetworkImage } from '../src/index.js';

describe('P2-3: CachedNetworkImage in @flutterbridge/runtime-react', () => {
  it('renders an img with imageUrl, dimensions, fit, and accessible label', () => {
    const html = renderToStaticMarkup(
      createElement(CachedNetworkImage, {
        imageUrl: 'https://example.com/photo.jpg',
        width: 240,
        height: 160,
        fit: 'cover',
        semanticLabel: 'Sample photo',
      }),
    );

    expect(html).toContain('src="https://example.com/photo.jpg"');
    expect(html).toContain('alt="Sample photo"');
    expect(html).toContain('width:240px');
    expect(html).toContain('height:160px');
    expect(html).toContain('object-fit:cover');
  });

  it('defaults alt to empty string when semanticLabel is omitted', () => {
    const html = renderToStaticMarkup(
      createElement(CachedNetworkImage, {
        imageUrl: 'https://example.com/decor.png',
      }),
    );

    expect(html).toContain('src="https://example.com/decor.png"');
    expect(html).toContain('alt=""');
  });
});
