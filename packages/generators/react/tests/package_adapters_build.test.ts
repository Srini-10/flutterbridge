import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('Task 5 package adapters in @flutterbridge/gen-react', () => {
  it('lowers http, shared_preferences, url_launcher, and intl calls and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-pkg',
        span: span('lib/main.dart', 1),
        name: 'AdapterDemo',
        anchor: 'package:demo/main.dart#AdapterDemo',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-btn',
          span: span('lib/main.dart', 2),
          component: { name: 'ElevatedButton', library: 'package:flutter/src/material/elevated_button.dart', userDefined: false },
          props: {
            onPressed: {
              kind: 'bind.Expr',
              expr: {
                kind: 'logic.Lambda',
                params: [],
                isAsync: true,
                body: [
                  {
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.Call',
                      callee: { kind: 'logic.Ref', name: 'get', library: 'package:http/http.dart' },
                      args: [{ kind: 'logic.Lit', value: 'https://example.com' }],
                      namedArgs: {},
                    },
                  },
                  {
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.Call',
                      callee: { kind: 'logic.Ref', name: 'launchUrl', library: 'package:url_launcher/url_launcher.dart' },
                      args: [{ kind: 'logic.Lit', value: 'https://flutter.dev' }],
                      namedArgs: {},
                    },
                  },
                  {
                    kind: 'logic.ExprStmt',
                    expr: {
                      kind: 'logic.Call',
                      callee: { kind: 'logic.Ref', name: 'SharedPreferences.getInstance', library: 'package:shared_preferences/shared_preferences.dart' },
                      args: [],
                      namedArgs: {},
                    },
                  },
                  {
                    kind: 'logic.VarDecl',
                    id: 'var-fmt',
                    name: 'fmt',
                    mutable: false,
                    initializer: {
                      kind: 'logic.New',
                      typeName: 'DateFormat',
                      type: { name: 'DateFormat', library: 'package:intl/intl.dart', nullable: false },
                      args: [{ kind: 'logic.Lit', value: 'yMd' }],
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
              value: { kind: 'bind.Const', value: 'Run' },
            },
          },
          children: [],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/adapter-demo.tsx') ?? '';
    expect(demo).toContain('httpGet(');
    expect(demo).toContain('launchUrl(');
    expect(demo).toContain('SharedPreferences.getInstance()');
    expect(demo).toContain('new DateFormat(');

    typecheckEmitted(files);
  }, 20_000);
});
