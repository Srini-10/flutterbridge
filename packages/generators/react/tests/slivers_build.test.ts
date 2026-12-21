import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

function token(name: string, value: string): AnyUirNode {
  return {
    kind: 'app.Token',
    id: `tok-${name}`,
    span: span(),
    name,
    value,
    role: name,
    group: 'color',
    dark: false,
  } as unknown as AnyUirNode;
}

describe('Task 1 remainder: Slivers in @flutterbridge/gen-react', () => {
  it('compiles CustomScrollView, SliverAppBar, SliverPadding, SliverToBoxAdapter, SliverList, and SliverGrid and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      token('surface', '#FEF7FF'),
      token('onSurface', '#1D1B20'),
      token('onSurfaceVariant', '#49454F'),
      {
        kind: 'ui.Component',
        id: 'comp-slivers',
        span: span('lib/main.dart', 1),
        name: 'SliversScreen',
        anchor: 'package:demo/main.dart#SliversScreen',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-csv',
          span: span('lib/main.dart', 2),
          component: {
            name: 'CustomScrollView',
            library: 'package:flutter/src/widgets/scroll_view.dart',
            userDefined: false,
          },
          children: [
            {
              kind: 'ui.Element',
              id: 'el-sab',
              span: span('lib/main.dart', 2),
              component: {
                name: 'SliverAppBar',
                library: 'package:flutter/src/material/app_bar.dart',
                userDefined: false,
              },
              props: {
                pinned: { kind: 'bind.Const', id: 'c-pin', span: span(), value: true },
              },
              slots: {
                title: {
                  kind: 'ui.Text',
                  id: 'txt-sab',
                  span: span('lib/main.dart', 2),
                  value: { kind: 'bind.Const', id: 'c-sab', span: span(), value: 'Title' },
                },
              },
            },
            {
              kind: 'ui.Element',
              id: 'el-pad',
              span: span('lib/main.dart', 3),
              component: {
                name: 'SliverPadding',
                library: 'package:flutter/src/widgets/sliver.dart',
                userDefined: false,
              },
              props: {
                padding: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'EdgeInsets',
                    constructorName: 'all',
                    type: { name: 'EdgeInsets', library: 'package:flutter/src/painting/edge_insets.dart' },
                    args: [{ kind: 'logic.Lit', value: 16 }],
                    namedArgs: {},
                  },
                },
              },
              slots: {
                sliver: {
                  kind: 'ui.Element',
                  id: 'el-box',
                  span: span('lib/main.dart', 4),
                  component: {
                    name: 'SliverToBoxAdapter',
                    library: 'package:flutter/src/widgets/basic.dart',
                    userDefined: false,
                  },
                  slots: {
                    child: {
                      kind: 'ui.Text',
                      id: 'txt-header',
                      span: span('lib/main.dart', 5),
                      value: { kind: 'bind.Const', id: 'c-hdr', span: span(), value: 'Header' },
                    },
                  },
                },
              },
            },
            {
              kind: 'ui.Element',
              id: 'el-list',
              span: span('lib/main.dart', 6),
              component: {
                name: 'SliverList',
                library: 'package:flutter/src/widgets/sliver.dart',
                userDefined: false,
              },
              children: [
                {
                  kind: 'ui.Text',
                  id: 'txt-item',
                  span: span('lib/main.dart', 7),
                  value: { kind: 'bind.Const', id: 'c-item', span: span(), value: 'Item' },
                },
              ],
            },
            {
              kind: 'ui.Element',
              id: 'el-grid',
              span: span('lib/main.dart', 8),
              component: {
                name: 'SliverGrid',
                constructorName: 'count',
                library: 'package:flutter/src/widgets/sliver.dart',
                userDefined: false,
              },
              props: {
                crossAxisCount: { kind: 'bind.Const', id: 'c-cols', span: span(), value: 2 },
              },
              children: [
                {
                  kind: 'ui.Text',
                  id: 'txt-tile',
                  span: span('lib/main.dart', 9),
                  value: { kind: 'bind.Const', id: 'c-tile', span: span(), value: 'Tile' },
                },
              ],
            },
            {
              kind: 'ui.Element',
              id: 'el-sgap',
              span: span('lib/main.dart', 10),
              component: {
                name: 'SliverGap',
                library: 'package:gap/gap.dart',
                userDefined: false,
              },
              props: {
                mainAxisExtent: { kind: 'bind.Const', id: 'c-gap', span: span(), value: 24 },
              },
            },
            {
              kind: 'ui.Element',
              id: 'el-multi',
              span: span('lib/main.dart', 11),
              component: {
                name: 'MultiSliver',
                library: 'package:flutter/src/widgets/sliver.dart',
                userDefined: false,
              },
              children: [
                {
                  kind: 'ui.Element',
                  id: 'el-m1',
                  span: span('lib/main.dart', 12),
                  component: {
                    name: 'SliverToBoxAdapter',
                    library: 'package:flutter/src/widgets/basic.dart',
                    userDefined: false,
                  },
                  slots: {
                    child: {
                      kind: 'ui.Text',
                      id: 'txt-m1',
                      span: span('lib/main.dart', 13),
                      value: { kind: 'bind.Const', id: 'c-m1', span: span(), value: 'Grouped' },
                    },
                  },
                },
              ],
            },
            {
              kind: 'ui.Element',
              id: 'el-sfr',
              span: span('lib/main.dart', 14),
              component: {
                name: 'SliverFillRemaining',
                library: 'package:flutter/src/widgets/sliver_fill.dart',
                userDefined: false,
              },
              props: {
                hasScrollBody: { kind: 'bind.Const', id: 'c-hsb', span: span(), value: false },
              },
              slots: {
                child: {
                  kind: 'ui.Text',
                  id: 'txt-sfr',
                  span: span('lib/main.dart', 15),
                  value: { kind: 'bind.Const', id: 'c-sfr', span: span(), value: 'Remaining' },
                },
              },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const component = fileAt(files, 'src/components/slivers-screen.tsx') ?? '';
    expect(component).toContain('CustomScrollView');
    expect(component).toContain('SliverAppBar');
    expect(component).toContain('SliverPadding');
    expect(component).toContain('SliverToBoxAdapter');
    expect(component).toContain('SliverList');
    expect(component).toContain('SliverGrid');
    expect(component).toContain('SliverGap');
    expect(component).toContain('MultiSliver');
    expect(component).toContain('SliverFillRemaining');

    typecheckEmitted(files);
  }, 20_000);
});
