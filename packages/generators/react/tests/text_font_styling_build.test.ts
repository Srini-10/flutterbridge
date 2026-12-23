import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('Phase 3C: TextStyle.fontFamily and TextStyle.fontWeight in @flutterbridge/gen-react', () => {
  it('lowers fontFamily and fontWeight onto <Text> and warns BRG3001 only for unsupported properties', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-text-fonts',
        span: span('lib/main.dart', 1),
        name: 'TextFontsDemo',
        anchor: 'package:demo/main.dart#TextFontsDemo',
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
          props: {},
          slots: {},
          children: [
            {
              kind: 'ui.Text',
              id: 'txt-plain',
              span: span('lib/main.dart', 3),
              value: { kind: 'bind.Const', value: 'Plain' },
            },
            {
              kind: 'ui.Text',
              id: 'txt-regular',
              span: span('lib/main.dart', 4),
              value: { kind: 'bind.Const', value: 'Regular' },
              style: {
                style: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'TextStyle',
                    namedArgs: {
                      fontFamily: { kind: 'logic.Lit', value: 'DemoFont' },
                      fontWeight: { kind: 'logic.Ref', library: 'dart:ui', name: 'FontWeight.w400' },
                    },
                  },
                },
              },
            },
            {
              kind: 'ui.Text',
              id: 'txt-bold',
              span: span('lib/main.dart', 5),
              value: { kind: 'bind.Const', value: 'Bold' },
              style: {
                style: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'TextStyle',
                    namedArgs: {
                      fontFamily: { kind: 'logic.Lit', value: 'DemoFont' },
                      fontWeight: { kind: 'logic.Ref', library: 'dart:ui', name: 'FontWeight.bold' },
                    },
                  },
                },
              },
            },
            {
              kind: 'ui.Text',
              id: 'txt-unsupported',
              span: span('lib/main.dart', 6),
              value: { kind: 'bind.Const', value: 'Unsupported' },
              style: {
                style: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'TextStyle',
                    namedArgs: {
                      fontFamily: { kind: 'logic.Lit', value: 'DemoFont' },
                      wordSpacing: { kind: 'logic.Lit', value: 2 },
                    },
                  },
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
    const warnings = reported.filter((d) => d.code === 'BRG3001');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('TextStyle.wordSpacing');

    const source = fileAt(files, 'src/components/text-fonts-demo.tsx') ?? '';
    expect(source).toContain(`<Text>{'Plain'}</Text>`);
    expect(source).toContain(`<Text fontFamily={"DemoFont"} fontWeight={400}>{'Regular'}</Text>`);
    expect(source).toContain(`<Text fontFamily={"DemoFont"} fontWeight={700}>{'Bold'}</Text>`);
    expect(source).toContain(`<Text fontFamily={"DemoFont"}>{'Unsupported'}</Text>`);

    typecheckEmitted(files);
  }, 30_000);
});
