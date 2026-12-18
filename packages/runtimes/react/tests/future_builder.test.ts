import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ConnectionState, FutureBuilder, Text } from '../src/index.js';

describe('FutureBuilder in @flutterbridge/runtime-react', () => {
  it('renders waiting state when future is pending without initialData', () => {
    const pending = new Promise<string>(() => {});
    const html = renderToStaticMarkup(
      createElement(FutureBuilder<string>, {
        future: pending,
        builder: (snapshot) =>
          snapshot.hasData
            ? createElement(Text, { children: snapshot.data ?? '' })
            : createElement(Text, {
                children: snapshot.connectionState === ConnectionState.waiting ? 'Loading...' : 'None',
              }),
      }),
    );

    expect(html).toContain('Loading...');
  });

  it('renders initialData immediately when provided', () => {
    const pending = new Promise<string>(() => {});
    const html = renderToStaticMarkup(
      createElement(FutureBuilder<string>, {
        future: pending,
        initialData: 'Cached',
        builder: (snapshot) =>
          snapshot.hasData
            ? createElement(Text, { children: snapshot.data ?? '' })
            : createElement(Text, { children: 'Loading...' }),
      }),
    );

    expect(html).toContain('Cached');
  });
});
