import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('ADR-0030 extension: final SnackBar local variable in @flutterbridge/gen-react', () => {
  it('lowers final bar = SnackBar(...); ScaffoldMessenger.of(context).showSnackBar(bar); and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-snack',
        span: span('lib/main.dart', 1),
        name: 'SnackDemo',
        anchor: 'package:demo/main.dart#SnackDemo',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-btn',
          span: span('lib/main.dart', 2),
          component: {
            name: 'ElevatedButton',
            library: 'package:flutter/src/material/elevated_button.dart',
            userDefined: false,
          },
          props: {
            onPressed: {
              kind: 'bind.Expr',
              expr: {
                kind: 'logic.Lambda',
                params: [],
                isAsync: false,
                body: [
                  {
                    kind: 'logic.VarDecl',
                    id: 'var-bar',
                    name: 'bar',
                    isFinal: true,
                    initializer: {
                      kind: 'logic.New',
                      id: 'new-bar',
                      typeName: 'SnackBar',
                      type: {
                        name: 'SnackBar',
                        library: 'package:flutter/src/material/snack_bar.dart',
                        nullable: false,
                      },
                      args: [],
                      namedArgs: {},
                      presentedContent: {
                        kind: 'ui.Text',
                        id: 'txt-saved',
                        span: span('lib/main.dart', 4),
                        value: { kind: 'bind.Const', value: 'Saved!' },
                      },
                    },
                  },
                  {
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.MethodCall',
                      id: 'call-show',
                      method: 'showSnackBar',
                      receiver: {
                        kind: 'logic.Call',
                        id: 'call-of',
                        callee: {
                          kind: 'logic.Ref',
                          name: 'ScaffoldMessenger.of',
                          library: 'package:flutter/src/material/scaffold.dart',
                        },
                        args: [{ kind: 'logic.Ref', name: 'context' }],
                        namedArgs: {},
                        type: {
                          name: 'ScaffoldMessengerState',
                          library: 'package:flutter/src/material/scaffold.dart',
                        },
                      },
                      args: [{ kind: 'logic.Ref', name: 'bar' }],
                      namedArgs: {},
                    },
                  },
                ],
              },
            },
          },
          slots: {
            child: {
              kind: 'ui.Text',
              id: 'txt-btn',
              span: span('lib/main.dart', 3),
              value: { kind: 'bind.Const', value: 'Save' },
            },
          },
          children: [],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/snack-demo.tsx') ?? '';
    expect(source).toContain('snackbarHost.show(');
    expect(source).toContain('Saved!');
    expect(source).not.toContain('const bar =');

    typecheckEmitted(files);
  }, 20_000);
});
