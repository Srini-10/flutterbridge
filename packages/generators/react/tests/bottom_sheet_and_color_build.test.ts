import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3 BottomSheet and Color in @flutterbridge/gen-react', () => {
  it('compiles BottomSheet and runtime Color operations and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-sheet',
        span: span('lib/main.dart', 1),
        name: 'SheetScreen',
        anchor: 'package:demo/main.dart#SheetScreen',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-sheet',
          span: span('lib/main.dart', 2),
          component: { name: 'BottomSheet', library: 'package:flutter/src/material/bottom_sheet.dart', userDefined: false },
          props: {
            showDragHandle: { kind: 'bind.Const', id: 'c-drag', span: span(), value: true },
          },
          slots: {
            child: {
              kind: 'ui.Element',
              id: 'el-btn',
              span: span('lib/main.dart', 3),
              component: { name: 'ElevatedButton', library: 'package:flutter/src/material/elevated_button.dart', userDefined: false },
              props: {
                onPressed: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.Lambda',
                    params: [],
                    body: [
                      {
                        kind: 'logic.VarDecl',
                        id: 'v-c',
                        name: 'c',
                        mutable: false,
                        initializer: {
                          kind: 'logic.New',
                          typeName: 'Color',
                          type: { name: 'Color', library: 'dart:ui' },
                          args: [{ kind: 'logic.Lit', value: 0xff6750a4 }],
                          namedArgs: {},
                        },
                      },
                      {
                        kind: 'logic.VarDecl',
                        id: 'v-c2',
                        name: 'c2',
                        mutable: false,
                        initializer: {
                          kind: 'logic.MethodCall',
                          receiver: { kind: 'logic.Ref', name: 'c', target: 'v-c', type: { name: 'Color', library: 'dart:ui' } },
                          method: 'withOpacity',
                          args: [{ kind: 'logic.Lit', value: 0.5 }],
                          namedArgs: {},
                          type: { name: 'Color', library: 'dart:ui' },
                        },
                      },
                    ],
                  },
                },
              },
              slots: {
                child: {
                  kind: 'ui.Text',
                  id: 'txt-ok',
                  span: span('lib/main.dart', 4),
                  value: { kind: 'bind.Const', id: 'c-ok', span: span(), value: 'Close' },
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

    const component = fileAt(files, 'src/components/sheet-screen.tsx') ?? '';
    expect(component).toContain('BottomSheet');
    expect(component).toContain('new Color(');
    expect(component).toContain('.withOpacity(0.5)');

    typecheckEmitted(files);
  }, 20_000);
});
