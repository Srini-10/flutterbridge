import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('Phase 3D: core TextStyle properties in @flutterbridge/gen-react', () => {
  it('lowers core TextStyle properties, handles null and negative unary values, and reports BRG3001 for unsupported values', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'app.Token',
        id: 'tok-blue',
        span: span('lib/main.dart', 2),
        name: 'colorFF1E88E5',
        group: 'color',
        light: '#FF1E88E5',
      } as unknown as AnyUirNode,
      {
        kind: 'ui.Component',
        id: 'comp-core-text',
        span: span('lib/main.dart', 1),
        name: 'CoreTextDemo',
        anchor: 'package:demo/main.dart#CoreTextDemo',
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
              id: 'txt-nulls',
              span: span('lib/main.dart', 4),
              value: { kind: 'bind.Const', value: 'Nulls' },
              style: {
                style: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'TextStyle',
                    namedArgs: {
                      fontSize: { kind: 'logic.Lit', value: null },
                      color: { kind: 'logic.Lit', value: null },
                      fontStyle: { kind: 'logic.Lit', value: null },
                      letterSpacing: { kind: 'logic.Lit', value: null },
                      height: { kind: 'logic.Lit', value: null },
                      decoration: { kind: 'logic.Lit', value: null },
                    },
                  },
                },
              },
            },
            {
              kind: 'ui.Text',
              id: 'txt-combined',
              span: span('lib/main.dart', 5),
              value: { kind: 'bind.Const', value: 'Combined' },
              style: {
                style: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.New',
                    typeName: 'TextStyle',
                    namedArgs: {
                      fontFamily: { kind: 'logic.Lit', value: 'DemoFont' },
                      fontWeight: { kind: 'logic.Ref', library: 'dart:ui', name: 'FontWeight.w700' },
                      fontSize: { kind: 'logic.Lit', value: 18 },
                      color: { kind: 'logic.Lit', value: 'colorFF1E88E5' },
                      fontStyle: { kind: 'logic.Ref', library: 'dart:ui', name: 'FontStyle.italic' },
                      letterSpacing: {
                        kind: 'logic.Unary',
                        operator: '-',
                        operand: { kind: 'logic.Lit', value: 0.5 },
                      },
                      height: { kind: 'logic.Lit', value: 1.4 },
                      decoration: {
                        kind: 'logic.Ref',
                        library: 'dart:ui',
                        name: 'TextDecoration.underline',
                      },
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
                      color: {
                        kind: 'logic.Ref',
                        library: 'package:flutter/src/material/colors.dart',
                        name: 'Colors.red',
                      },
                      fontSize: { kind: 'logic.Unary', operator: '-', operand: { kind: 'logic.Lit', value: 4 } },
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
    expect(warnings.map((w) => w.message)).toHaveLength(3);
    expect(warnings.some((w) => w.message.includes('TextStyle.color'))).toBe(true);
    expect(warnings.some((w) => w.message.includes('TextStyle.fontSize'))).toBe(true);
    expect(warnings.some((w) => w.message.includes('TextStyle.wordSpacing'))).toBe(true);

    const source = fileAt(files, 'src/components/core-text-demo.tsx') ?? '';
    expect(source).toContain(`<Text>{'Plain'}</Text>`);
    expect(source).toContain(`<Text>{'Nulls'}</Text>`);
    expect(source).toContain(
      `<Text colorRole={"colorFF1E88E5"} textDecoration={"underline"} fontFamily={"DemoFont"} fontSize={18} fontStyle={"italic"} fontWeight={700} lineHeight={1.4} letterSpacing={-0.5}>{'Combined'}</Text>`,
    );
    expect(source).toContain(`<Text>{'Unsupported'}</Text>`);

    typecheckEmitted(files);
  }, 30_000);
});
