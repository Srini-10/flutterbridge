import type { AnyUirNode } from '@flutterbridge/uir';
import { describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { harness } from './support.js';

const span = { file: 'lib/a.dart', line: 1, column: 1 } as const;

describe('Set iterable getters lower via Array.from + list helpers', () => {
  it.each([
    ['first', 'listFirst'],
    ['last', 'listLast'],
    ['single', 'listSingle'],
    ['firstOrNull', 'listFirstOrNull'],
    ['lastOrNull', 'listLastOrNull'],
  ])('Set.%s emits %s(Array.from(...))', (property, helper) => {
    const doc: AnyUirNode[] = [
      {
        id: 'fn1',
        kind: 'logic.FunctionDecl',
        span,
        name: 'pick',
        params: [{ name: 's', required: true, type: { library: 'dart:core', name: 'Set<String>' } }],
        returnType: { library: 'dart:core', name: 'String?' },
        body: [
          {
            id: 'ret1',
            kind: 'logic.Return',
            span,
            value: {
              id: 'pa1',
              kind: 'logic.PropertyAccess',
              span,
              property,
              receiver: { id: 'r1', kind: 'logic.Ref', span, name: 's', type: { library: 'dart:core', name: 'Set<String>' } },
              type: { library: 'dart:core', name: 'String?' },
            },
          },
        ],
      } as unknown as AnyUirNode,
      {
        id: 'c1',
        kind: 'ui.Component',
        span,
        name: 'Screen',
        render: {
          id: 't1',
          kind: 'ui.Text',
          span,
          value: {
            id: 'b1',
            kind: 'bind.Expr',
            span,
            expr: {
              id: 'call1',
              kind: 'logic.Call',
              span,
              callee: { id: 'fnref', kind: 'logic.Ref', span, name: 'pick', target: 'fn1', type: { name: 'String? Function(Set<String>)' } },
              args: [
                {
                  id: 'sl1',
                  kind: 'logic.ListLit',
                  span,
                  type: { library: 'dart:core', name: 'Set<String>' },
                  elements: [{ id: 'lit1', kind: 'logic.Lit', span, type: { library: 'dart:core', name: 'String' }, value: 'a' }],
                },
              ],
              type: { library: 'dart:core', name: 'String?' },
            },
          },
        },
      } as unknown as AnyUirNode,
      { id: 'rt1', kind: 'app.Route', span, path: '/', component: 'c1' } as unknown as AnyUirNode,
    ];
    const { context, reported } = harness(doc);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    const fnFile = files.find((f) => f.path.includes('pick') || f.contents.includes('function pick'));
    expect(fnFile?.contents).toContain(`${helper}(Array.from(s))`);
  });
});
