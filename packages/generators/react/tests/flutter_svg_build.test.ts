import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3: SvgPicture in @flutterbridge/gen-react', () => {
  it('compiles SvgPicture.network and SvgPicture.asset and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-svg',
        span: span('lib/main.dart', 1),
        name: 'VectorIcons',
        anchor: 'package:demo/main.dart#VectorIcons',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-row',
          span: span('lib/main.dart', 2),
          component: {
            name: 'Row',
            library: 'package:flutter/src/widgets/basic.dart',
            userDefined: false,
          },
          children: [
            {
              kind: 'ui.Element',
              id: 'el-svg-net',
              span: span('lib/main.dart', 3),
              component: {
                name: 'SvgPicture',
                library: 'package:flutter_svg/svg.dart',
                userDefined: false,
              },
              props: {
                src: {
                  kind: 'bind.Const',
                  id: 'c-src',
                  span: span(),
                  value: 'https://example.com/logo.svg',
                },
                width: { kind: 'bind.Const', id: 'c-w', span: span(), value: 48 },
                height: { kind: 'bind.Const', id: 'c-h', span: span(), value: 48 },
                fit: { kind: 'bind.Const', id: 'c-fit', span: span(), value: 'contain' },
                semanticsLabel: { kind: 'bind.Const', id: 'c-lbl', span: span(), value: 'Logo' },
              },
            },
            {
              kind: 'ui.Element',
              id: 'el-svg-asset',
              span: span('lib/main.dart', 4),
              component: {
                name: 'SvgPicture',
                library: 'package:flutter_svg/svg.dart',
                userDefined: false,
              },
              props: {
                name: {
                  kind: 'bind.Const',
                  id: 'c-asset',
                  span: span(),
                  value: 'assets/icon.svg',
                },
                width: { kind: 'bind.Const', id: 'c-w2', span: span(), value: 24 },
                height: { kind: 'bind.Const', id: 'c-h2', span: span(), value: 24 },
              },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/vector-icons.tsx') ?? '';
    expect(source).toContain('SvgPicture');
    expect(source).toContain('https://example.com/logo.svg');
    expect(source).toContain('assets/icon.svg');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
