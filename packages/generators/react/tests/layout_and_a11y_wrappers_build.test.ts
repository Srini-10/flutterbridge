import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-9 layout and accessibility wrappers in @flutterbridge/gen-react', () => {
  it('compiles RepaintBoundary, MergeSemantics, Semantics, PopScope, ListBody, and OverflowBar and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-p29',
        span: span('lib/main.dart', 1),
        name: 'WrappersScreen',
        anchor: 'package:demo/main.dart#WrappersScreen',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-rb',
          span: span('lib/main.dart', 2),
          component: { name: 'RepaintBoundary', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
          slots: {
            child: {
              kind: 'ui.Element',
              id: 'el-pop',
              span: span('lib/main.dart', 3),
              component: { name: 'PopScope', library: 'package:flutter/src/widgets/pop_scope.dart', userDefined: false },
              props: {
                canPop: { kind: 'bind.Const', id: 'c-pop', span: span(), value: false },
              },
              slots: {
                child: {
                  kind: 'ui.Element',
                  id: 'el-ms',
                  span: span('lib/main.dart', 4),
                  component: { name: 'MergeSemantics', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
                  slots: {
                    child: {
                      kind: 'ui.Element',
                      id: 'el-sem',
                      span: span('lib/main.dart', 5),
                      component: { name: 'Semantics', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
                      props: {
                        label: { kind: 'bind.Const', id: 'c-lbl', span: span(), value: 'Actions' },
                        button: { kind: 'bind.Const', id: 'c-btn', span: span(), value: true },
                      },
                      slots: {
                        child: {
                          kind: 'ui.Element',
                          id: 'el-body',
                          span: span('lib/main.dart', 6),
                          component: { name: 'ListBody', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
                          children: [
                            {
                              kind: 'ui.Element',
                              id: 'el-bar',
                              span: span('lib/main.dart', 7),
                              component: { name: 'OverflowBar', library: 'package:flutter/src/widgets/overflow_bar.dart', userDefined: false },
                              props: {
                                spacing: { kind: 'bind.Const', id: 'c-sp', span: span(), value: 8 },
                              },
                              children: [
                                {
                                  kind: 'ui.Text',
                                  id: 'txt-ok',
                                  span: span('lib/main.dart', 8),
                                  value: { kind: 'bind.Const', id: 'c-ok', span: span(), value: 'OK' },
                                },
                              ],
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const component = fileAt(files, 'src/components/wrappers-screen.tsx') ?? '';
    expect(component).toContain('RepaintBoundary');
    expect(component).toContain('PopScope');
    expect(component).toContain('MergeSemantics');
    expect(component).toContain('Semantics');
    expect(component).toContain('ListBody');
    expect(component).toContain('OverflowBar');

    typecheckEmitted(files);
  }, 20_000);
});
