import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-4 StreamBuilder in @flutterbridge/gen-react', () => {
  it('lowers ui.Async with Stream<String> source to StreamBuilder and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-sb',
        span: span('lib/main.dart', 1),
        name: 'StreamScreen',
        anchor: 'package:demo/main.dart#StreamScreen',
        params: [
          {
            name: 'messages',
            type: { name: 'Stream<String>', library: 'dart:async' },
            required: true,
          },
        ],
        render: {
          kind: 'ui.Async',
          id: 'async-stream',
          span: span('lib/main.dart', 2),
          source: {
            kind: 'bind.Param',
            id: 'b-src',
            span: span('lib/main.dart', 2),
            param: 'messages',
          },
          dataParam: 'snapshot',
          data: {
            kind: 'ui.Cond',
            id: 'cond-data',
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
                property: 'hasData',
                type: { name: 'bool', library: 'dart:core' },
              },
            },
            then: {
              kind: 'ui.Text',
              id: 'txt-data',
              span: span('lib/main.dart', 4),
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
              id: 'txt-wait',
              span: span('lib/main.dart', 5),
              value: { kind: 'bind.Const', id: 'c-wait', span: span(), value: 'Waiting' },
            },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const component = fileAt(files, 'src/components/stream-screen.tsx') ?? '';
    expect(component).toContain('<StreamBuilder');
    expect(component).toContain('AsyncIterable<string>');
    expect(component).toContain('snapshot.hasData');

    typecheckEmitted(files);
  }, 20_000);
});
