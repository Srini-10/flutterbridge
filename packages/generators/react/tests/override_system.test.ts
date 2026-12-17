import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';
import { type AnyUirNode } from '@flutterbridge/uir';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('override system in @flutterbridge/gen-react (P1-2 & P1-3)', () => {
  it('emits overridden component, skips its body to stop cascades, and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
        {
          kind: 'ui.Component',
          id: 'comp-home',
          span: span('lib/main.dart', 1),
          name: 'HomePage',
          anchor: 'package:demo/main.dart#HomePage',
          params: [],
          render: {
            kind: 'ui.Element',
            id: 'el-broken-child',
            span: span('lib/main.dart', 5),
            component: {
              name: 'BrokenWidget',
              library: 'package:demo/broken.dart',
              userDefined: true,
              target: 'comp-broken',
            },
            props: {},
            slots: {},
            children: [],
          },
        } as unknown as AnyUirNode,
        {
          kind: 'ui.Component',
          id: 'comp-broken',
          span: span('lib/broken.dart', 1),
          name: 'BrokenWidget',
          anchor: 'package:demo/broken.dart#BrokenWidget',
          params: [],
          render: {
            kind: 'ui.Opaque',
            id: 'opaque-inside-broken',
            span: span('lib/broken.dart', 3),
            source: 'PlatformViewLink(...)',
            reason: 'platform view',
          },
        } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const withOverrides = {
      ...context,
      overrides: [
        {
          anchor: 'package:demo/broken.dart#BrokenWidget',
          path: 'src/overrides/broken_widget.tsx',
          exportName: 'BrokenWidget',
          contents: [
            '// @bridge-override package:demo/broken.dart#BrokenWidget',
            "import type { ReactElement } from 'react';",
            'export function BrokenWidget(): ReactElement {',
            '  return <div>Overridden</div>;',
            '}',
            '',
          ].join('\n'),
        },
      ],
    };

    const { files } = reactGenerator.generate(withOverrides);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const home = fileAt(files, 'src/components/home-page.tsx') ?? '';
    expect(home).toContain("import { BrokenWidget } from '@/overrides/broken_widget'");
    expect(home).toContain('<BrokenWidget />');
    expect(fileAt(files, 'src/overrides/broken_widget.tsx')).toContain('export function BrokenWidget');
    expect(fileAt(files, 'src/components/broken-widget.tsx')).toBeUndefined();

    typecheckEmitted(files);
  }, 20_000);

  it('resolves ui.OverrideRef and opaque function calls when overrides are provided', () => {
    const nodes: AnyUirNode[] = [
        {
          kind: 'ui.Component',
          id: 'comp-app',
          span: span('lib/main.dart', 1),
          name: 'OverrideApp',
          anchor: 'package:demo/main.dart#OverrideApp',
          params: [],
          render: {
            kind: 'ui.Element',
            id: 'el-col',
            span: span('lib/main.dart', 2),
            component: { name: 'Column', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
            props: {},
            slots: {},
            children: [
              {
                kind: 'ui.OverrideRef',
                id: 'ovr-1',
                span: span('lib/main.dart', 3),
                anchor: 'package:demo/custom.dart#CustomBanner',
              },
              {
                kind: 'ui.Opaque',
                id: 'op-1',
                span: span('lib/main.dart', 4),
                dartSource: 'renderNotice()',
                reason: 'local function',
              },
            ],
          },
        } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const withOverrides = {
      ...context,
      overrides: [
        {
          anchor: 'package:demo/custom.dart#CustomBanner',
          path: 'src/overrides/custom_banner.tsx',
          exportName: 'CustomBanner',
          contents: [
            '// @bridge-override package:demo/custom.dart#CustomBanner',
            'export function CustomBanner() { return <div>Banner</div>; }',
            '',
          ].join('\n'),
        },
        {
          anchor: 'package:demo/main.dart#renderNotice',
          path: 'src/overrides/render_notice.tsx',
          exportName: 'renderNotice',
          contents: [
            '// @bridge-override package:demo/main.dart#renderNotice',
            'export function renderNotice() { return <span>Notice</span>; }',
            '',
          ].join('\n'),
        },
      ],
    };

    const { files } = reactGenerator.generate(withOverrides);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const app = fileAt(files, 'src/components/override-app.tsx') ?? '';
    expect(app).toContain('<CustomBanner />');
    expect(app).toContain('{renderNotice()}');

    typecheckEmitted(files);
  }, 20_000);
});
