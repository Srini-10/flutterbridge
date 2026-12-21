import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3: google_fonts in @flutterbridge/gen-react', () => {
  it('lowers GoogleFonts.openSans() and GoogleFonts.getFont() and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-gf',
        span: span('lib/main.dart', 1),
        name: 'FontDemo',
        anchor: 'package:demo/main.dart#FontDemo',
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
                        name: 'GoogleFonts.getFont',
                        library: 'package:google_fonts/google_fonts.dart',
                      },
                      args: [{ kind: 'logic.Lit', value: 'Inter' }],
                      namedArgs: {},
                    },
                  },
                  {
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.Call',
                      callee: {
                        kind: 'logic.Ref',
                        name: 'GoogleFonts.openSans',
                        library: 'package:google_fonts/google_fonts.dart',
                      },
                      args: [],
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
              id: 'txt-1',
              span: span('lib/main.dart', 3),
              value: { kind: 'bind.Const', value: 'Font' },
            },
          },
          children: [],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/font-demo.tsx') ?? '';
    expect(source).toContain('GoogleFonts.getFont');
    expect(source).toContain('GoogleFonts.openSans');
    expect(source).toContain("'Inter'");

    typecheckEmitted(files);
  }, 20_000);
});
