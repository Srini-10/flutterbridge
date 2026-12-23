import { describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { fileAt, harness } from './support.js';

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

function buttonCallingRef(name: string, library: string): AnyUirNode[] {
  return [
    {
      kind: 'ui.Component',
      id: 'comp-1',
      span: span(),
      name: 'RefDemo',
      anchor: 'package:demo/main.dart#RefDemo',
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
                      id: 'ref-1',
                      span: span('lib/main.dart', 3),
                      name,
                      library,
                      type: { name: 'dynamic' },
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
            span: span('lib/main.dart', 4),
            value: { kind: 'bind.Const', value: 'Go' },
          },
        },
        children: [],
      },
    } as unknown as AnyUirNode,
  ];
}

describe('package-qualified logic.Ref refusal guard', () => {
  it.each([
    ['FilePicker', 'package:file_picker/file_picker.dart', 'file picking'],
    ['Firebase', 'package:firebase_core/firebase_core.dart', 'Firebase'],
    ['FirebaseAuth', 'package:firebase_auth/firebase_auth.dart', 'Firebase'],
    ['FirebaseFirestore', 'package:cloud_firestore/cloud_firestore.dart', 'Firebase'],
    ['CancelToken', 'package:dio/src/cancel_token.dart', 'dio'],
    ['RealtimeChannel', 'package:realtime_client/realtime_client.dart', 'Supabase'],
  ])('refuses %s from %s instead of emitting dartConstToken', (name, library, expectedLabel) => {
    const { context, reported } = harness(buttonCallingRef(name, library));
    const { files } = reactGenerator.generate(context);

    const errors = reported.filter((d) => d.severity === 'error');
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.some((e) => e.code === 'BRG3006' && e.message.includes(expectedLabel))).toBe(true);
    // Strict no-write-on-error: zero files emitted.
    expect(files).toEqual([]);
  });

  it('preserves dartConstToken for non-unsupported package sentinel constants (e.g. freezed_annotation)', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-const',
        span: span(),
        name: 'ConstDemo',
        anchor: 'package:demo/main.dart#ConstDemo',
        params: [],
        render: {
          kind: 'ui.Text',
          id: 'txt-1',
          span: span('lib/main.dart', 2),
          value: {
            kind: 'bind.Expr',
            expr: {
              kind: 'logic.Binary',
              operator: '==',
              left: {
                kind: 'logic.Ref',
                id: 'ref-a',
                span: span('lib/main.dart', 2),
                name: 'freezed',
                library: 'package:freezed_annotation/freezed_annotation.dart',
                type: { name: 'Freezed', library: 'package:freezed_annotation/freezed_annotation.dart' },
              },
              right: { kind: 'logic.Lit', value: null },
            },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);

    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    const source = fileAt(files, 'src/components/const-demo.tsx') ?? '';
    expect(source).toContain('dartConstToken("package:freezed_annotation/freezed_annotation.dart#freezed")');
  });
});
