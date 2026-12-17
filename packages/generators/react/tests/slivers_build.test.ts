import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@bridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('Task 1 remainder: Slivers in @bridge/gen-react', () => {
  it('compiles CustomScrollView, SliverPadding, SliverToBoxAdapter, and SliverList and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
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
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const component = fileAt(files, 'src/components/slivers-screen.tsx') ?? '';
    expect(component).toContain('CustomScrollView');
    expect(component).toContain('SliverPadding');
    expect(component).toContain('SliverToBoxAdapter');
    expect(component).toContain('SliverList');

    typecheckEmitted(files);
  }, 20_000);
});
