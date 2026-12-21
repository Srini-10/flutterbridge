import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AssetProvider, SvgPicture } from '../src/index.js';

describe('P2-3: SvgPicture in @flutterbridge/runtime-react', () => {
  it('renders SvgPicture.network as an img with dimensions, fit, and label', () => {
    const html = renderToStaticMarkup(
      createElement(SvgPicture, {
        src: 'https://example.com/logo.svg',
        width: 48,
        height: 48,
        fit: 'contain',
        semanticLabel: 'Logo',
      }),
    );

    expect(html).toContain('src="https://example.com/logo.svg"');
    expect(html).toContain('alt="Logo"');
    expect(html).toContain('width:48px');
    expect(html).toContain('height:48px');
    expect(html).toContain('object-fit:contain');
  });

  it('resolves SvgPicture.asset through the asset manifest', () => {
    const html = renderToStaticMarkup(
      createElement(AssetProvider, {
        manifest: {
          assets: {
            'assets/icon.svg': '/assets/icon.svg',
          },
        },
        children: createElement(SvgPicture, {
          name: 'assets/icon.svg',
          width: 24,
          height: 24,
        }),
      }),
    );

    expect(html).toContain('src="/assets/icon.svg"');
    expect(html).toContain('alt=""');
    expect(html).toContain('width:24px');
    expect(html).toContain('height:24px');
  });
});
