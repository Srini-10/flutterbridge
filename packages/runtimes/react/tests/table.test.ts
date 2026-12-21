import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Table, TableRow, Text } from '../src/index.js';

describe('P2-9: Table and TableRow in @flutterbridge/runtime-react', () => {
  it('renders semantic HTML table, tbody, tr, and td elements', () => {
    const html = renderToStaticMarkup(
      createElement(
        Table,
        null,
        createElement(
          TableRow,
          { key: 'r1' },
          createElement(Text, { key: 'a', children: 'Key' }),
          createElement(Text, { key: 'b', children: 'Value' }),
        ),
        createElement(
          TableRow,
          { key: 'r2' },
          createElement(Text, { key: 'c', children: 'Version' }),
          createElement(Text, { key: 'd', children: '1.0' }),
        ),
      ),
    );

    expect(html).toContain('<table');
    expect(html).toContain('<tbody>');
    expect(html).toContain('<tr>');
    expect(html).toContain('<td>');
    expect(html).toContain('Key');
    expect(html).toContain('Value');
    expect(html).toContain('Version');
    expect(html).toContain('1.0');
  });
});
