import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

function token(name: string, value: string): AnyUirNode {
  return {
    kind: 'app.Token',
    id: `tok-${name}`,
    span: span(),
    name,
    value,
    role: name,
    group: 'color',
    dark: false,
  } as unknown as AnyUirNode;
}

describe('P2-9 batch 2: ButtonBar, ToggleButtons, FadeInImage in @flutterbridge/gen-react', () => {
  it('compiles ButtonBar, ToggleButtons, and FadeInImage and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      token('outline', '#79747E'),
      token('onSurface', '#1D1B20'),
      token('secondaryContainer', '#E8DEF8'),
      token('onSecondaryContainer', '#1D1B20'),
      {
        kind: 'ui.Component',
        id: 'comp-batch2',
        span: span('lib/main.dart', 1),
        name: 'BatchTwoScreen',
        anchor: 'package:demo/main.dart#BatchTwoScreen',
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
              id: 'el-btnbar',
              span: span('lib/main.dart', 3),
              component: {
                name: 'ButtonBar',
                library: 'package:flutter/src/material/button_bar.dart',
                userDefined: false,
              },
              props: {
                alignment: { kind: 'bind.Const', id: 'c-align', span: span(), value: 'end' },
              },
              children: [
                {
                  kind: 'ui.Text',
                  id: 'txt-cancel',
                  span: span('lib/main.dart', 4),
                  value: { kind: 'bind.Const', id: 'c-cancel', span: span(), value: 'Cancel' },
                },
                {
                  kind: 'ui.Text',
                  id: 'txt-save',
                  span: span('lib/main.dart', 5),
                  value: { kind: 'bind.Const', id: 'c-save', span: span(), value: 'Save' },
                },
              ],
            },
            {
              kind: 'ui.Element',
              id: 'el-toggle',
              span: span('lib/main.dart', 6),
              component: {
                name: 'ToggleButtons',
                library: 'package:flutter/src/material/toggle_buttons.dart',
                userDefined: false,
              },
              props: {
                isSelected: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.ListLit',
                    elements: [
                      { kind: 'logic.Lit', value: true },
                      { kind: 'logic.Lit', value: false },
                    ],
                  },
                },
              },
              children: [
                {
                  kind: 'ui.Text',
                  id: 'txt-b',
                  span: span('lib/main.dart', 7),
                  value: { kind: 'bind.Const', id: 'c-b', span: span(), value: 'B' },
                },
                {
                  kind: 'ui.Text',
                  id: 'txt-i',
                  span: span('lib/main.dart', 8),
                  value: { kind: 'bind.Const', id: 'c-i', span: span(), value: 'I' },
                },
              ],
            },
            {
              kind: 'ui.Element',
              id: 'el-fadein',
              span: span('lib/main.dart', 9),
              component: {
                name: 'FadeInImage',
                library: 'package:flutter/src/widgets/fade_in_image.dart',
                userDefined: false,
              },
              props: {
                placeholder: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'NetworkImage',
                    type: { name: 'NetworkImage', library: 'package:flutter/src/painting/image_provider.dart' },
                    args: [{ kind: 'logic.Lit', value: 'https://example.com/placeholder.png' }],
                    namedArgs: {},
                  },
                },
                image: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'NetworkImage',
                    type: { name: 'NetworkImage', library: 'package:flutter/src/painting/image_provider.dart' },
                    args: [{ kind: 'logic.Lit', value: 'https://example.com/full.png' }],
                    namedArgs: {},
                  },
                },
                width: { kind: 'bind.Const', id: 'c-w', span: span(), value: 120 },
                height: { kind: 'bind.Const', id: 'c-h', span: span(), value: 80 },
                fit: { kind: 'bind.Const', id: 'c-fit', span: span(), value: 'cover' },
              },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/batch-two-screen.tsx') ?? '';
    expect(source).toContain('ButtonBar');
    expect(source).toContain('ToggleButtons');
    expect(source).toContain('FadeInImage');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
