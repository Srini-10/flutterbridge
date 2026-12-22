import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3: supabase_flutter in @flutterbridge/gen-react', () => {
  it('lowers Supabase.initialize() and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-sb',
        span: span('lib/main.dart', 1),
        name: 'SupabaseDemo',
        anchor: 'package:demo/main.dart#SupabaseDemo',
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
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.Call',
                      callee: {
                        kind: 'logic.Ref',
                        name: 'Supabase.initialize',
                        library: 'package:supabase_flutter/supabase_flutter.dart',
                      },
                      args: [],
                      namedArgs: {
                        url: { kind: 'logic.Lit', value: 'https://example.supabase.co' },
                        anonKey: { kind: 'logic.Lit', value: 'public-anon-key' },
                      },
                    },
                  },
                ],
              },
            },
          },
          slots: {
            child: {
              kind: 'ui.Text',
              id: 'txt-1',
              span: span('lib/main.dart', 3),
              value: { kind: 'bind.Const', value: 'Init' },
            },
          },
          children: [],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/supabase-demo.tsx') ?? '';
    expect(source).toContain('Supabase.initialize');
    expect(source).toContain('https://example.supabase.co');
    expect(source).toContain('public-anon-key');

    typecheckEmitted(files);
  }, 20_000);
});
