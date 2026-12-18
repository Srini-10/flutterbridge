import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-4 FutureBuilder in @flutterbridge/gen-react', () => {
  it('lowers ui.Async with ui.Cond snapshot branches to FutureBuilder and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-fb',
        span: span('lib/main.dart', 1),
        name: 'FutureScreen',
        anchor: 'package:demo/main.dart#FutureScreen',
        params: [
          {
            name: 'loadData',
            type: { name: 'Future<String>', library: 'dart:async' },
            required: true,
          },
        ],
        render: {
          kind: 'ui.Async',
          id: 'async-1',
          span: span('lib/main.dart', 2),
          source: {
            kind: 'bind.Param',
            id: 'b-src',
            span: span('lib/main.dart', 2),
            param: 'loadData',
          },
          dataParam: 'snapshot',
          data: {
            kind: 'ui.Cond',
            id: 'cond-err',
            span: span('lib/main.dart', 3),
            test: {
              kind: 'bind.Expr',
              expr: {
                kind: 'logic.PropertyAccess',
                receiver: {
                  kind: 'logic.Ref',
                  name: 'snapshot',
                  type: { name: 'AsyncSnapshot<String>', library: 'package:flutter/src/widgets/async.dart' },
                },
                property: 'hasError',
                type: { name: 'bool', library: 'dart:core' },
              },
            },
            then: {
              kind: 'ui.Text',
              id: 'txt-err',
              span: span('lib/main.dart', 4),
              value: { kind: 'bind.Const', id: 'c-err', span: span(), value: 'Failed' },
            },
            otherwise: {
              kind: 'ui.Cond',
              id: 'cond-data',
              span: span('lib/main.dart', 5),
              test: {
                kind: 'bind.Expr',
                expr: {
                  kind: 'logic.PropertyAccess',
                  receiver: {
                    kind: 'logic.Ref',
                    name: 'snapshot',
                    type: { name: 'AsyncSnapshot<String>', library: 'package:flutter/src/widgets/async.dart' },
                  },
                  property: 'hasData',
                  type: { name: 'bool', library: 'dart:core' },
                },
              },
              then: {
                kind: 'ui.Text',
                id: 'txt-data',
                span: span('lib/main.dart', 6),
                value: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.Binary',
                    operator: '??',
                    left: {
                      kind: 'logic.PropertyAccess',
                      receiver: {
                        kind: 'logic.Ref',
                        name: 'snapshot',
                        type: { name: 'AsyncSnapshot<String>', library: 'package:flutter/src/widgets/async.dart' },
                      },
                      property: 'data',
                      type: { name: 'String?', library: 'dart:core' },
                    },
                    right: { kind: 'logic.Lit', value: '' },
                    type: { name: 'String', library: 'dart:core' },
                  },
                },
              },
              otherwise: {
                kind: 'ui.Text',
                id: 'txt-load',
                span: span('lib/main.dart', 7),
                value: { kind: 'bind.Const', id: 'c-load', span: span(), value: 'Loading' },
              },
            },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const component = fileAt(files, 'src/components/future-screen.tsx') ?? '';
    expect(component).toContain('<FutureBuilder');
    expect(component).toContain('snapshot.hasError');
    expect(component).toContain('snapshot.hasData');
    expect(component).toContain('snapshot.data');

    typecheckEmitted(files);
  }, 20_000);
});
