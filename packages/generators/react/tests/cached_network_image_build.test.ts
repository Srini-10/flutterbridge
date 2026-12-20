import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3: CachedNetworkImage in @flutterbridge/gen-react', () => {
  it('compiles CachedNetworkImage and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-cni',
        span: span('lib/main.dart', 1),
        name: 'PhotoCard',
        anchor: 'package:demo/main.dart#PhotoCard',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-cni',
          span: span('lib/main.dart', 2),
          component: {
            name: 'CachedNetworkImage',
            library: 'package:cached_network_image/cached_network_image.dart',
            userDefined: false,
          },
          props: {
            imageUrl: {
              kind: 'bind.Const',
              id: 'c-url',
              span: span(),
              value: 'https://example.com/photo.jpg',
            },
            width: { kind: 'bind.Const', id: 'c-w', span: span(), value: 240 },
            height: { kind: 'bind.Const', id: 'c-h', span: span(), value: 160 },
            fit: { kind: 'bind.Const', id: 'c-fit', span: span(), value: 'cover' },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/photo-card.tsx') ?? '';
    expect(source).toContain('CachedNetworkImage');
    expect(source).toContain('https://example.com/photo.jpg');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
