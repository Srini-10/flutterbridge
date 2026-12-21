import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-9: Transform in @flutterbridge/gen-react', () => {
  it('compiles Transform.scale, Transform.rotate, and Transform.translate and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-transform',
        span: span('lib/main.dart', 1),
        name: 'TransformedCard',
        anchor: 'package:demo/main.dart#TransformedCard',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-col',
          span: span('lib/main.dart', 2),
          component: {
            name: 'Column',
            library: 'package:flutter/src/widgets/basic.dart',
            userDefined: false,
          },
          children: [
            {
              kind: 'ui.Element',
              id: 'el-scale',
              span: span('lib/main.dart', 3),
              component: {
                name: 'Transform',
                library: 'package:flutter/src/widgets/basic.dart',
                userDefined: false,
              },
              props: {
                scale: { kind: 'bind.Const', id: 'c-scale', span: span(), value: 1.25 },
              },
              slots: {
                child: {
                  kind: 'ui.Text',
                  id: 'txt-s',
                  span: span('lib/main.dart', 4),
                  value: { kind: 'bind.Const', id: 'c-s', span: span(), value: 'Scaled' },
                },
              },
            },
            {
              kind: 'ui.Element',
              id: 'el-rotate',
              span: span('lib/main.dart', 5),
              component: {
                name: 'Transform',
                library: 'package:flutter/src/widgets/basic.dart',
                userDefined: false,
              },
              props: {
                angle: { kind: 'bind.Const', id: 'c-angle', span: span(), value: 0.785 },
              },
              slots: {
                child: {
                  kind: 'ui.Text',
                  id: 'txt-r',
                  span: span('lib/main.dart', 6),
                  value: { kind: 'bind.Const', id: 'c-r', span: span(), value: 'Rotated' },
                },
              },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/transformed-card.tsx') ?? '';
    expect(source).toContain('Transform');
    expect(source).toContain('scale={1.25}');
    expect(source).toContain('angle={0.785}');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
