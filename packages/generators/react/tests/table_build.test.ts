import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-9: Table and TableRow in @flutterbridge/gen-react', () => {
  it('compiles Table with TableRow children and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-table',
        span: span('lib/main.dart', 1),
        name: 'SpecsTable',
        anchor: 'package:demo/main.dart#SpecsTable',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-table',
          span: span('lib/main.dart', 2),
          component: {
            name: 'Table',
            library: 'package:flutter/src/widgets/table.dart',
            userDefined: false,
          },
          children: [
            {
              kind: 'ui.Element',
              id: 'el-row-1',
              span: span('lib/main.dart', 3),
              component: {
                name: 'TableRow',
                library: 'package:flutter/src/widgets/table.dart',
                userDefined: false,
              },
              children: [
                {
                  kind: 'ui.Text',
                  id: 'txt-k',
                  span: span('lib/main.dart', 4),
                  value: { kind: 'bind.Const', id: 'c-k', span: span(), value: 'Name' },
                },
                {
                  kind: 'ui.Text',
                  id: 'txt-v',
                  span: span('lib/main.dart', 5),
                  value: { kind: 'bind.Const', id: 'c-v', span: span(), value: 'FlutterBridge' },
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

    const source = fileAt(files, 'src/components/specs-table.tsx') ?? '';
    expect(source).toContain('Table');
    expect(source).toContain('TableRow');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
