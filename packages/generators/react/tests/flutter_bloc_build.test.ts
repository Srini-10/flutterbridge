import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('P2-3: flutter_bloc in @flutterbridge/gen-react', () => {
  it('compiles BlocProvider, BlocListener, and BlocBuilder and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'ui.Component',
        id: 'comp-bloc',
        span: span('lib/main.dart', 1),
        name: 'BlocScreen',
        anchor: 'package:demo/main.dart#BlocScreen',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-bp',
          span: span('lib/main.dart', 2),
          component: {
            name: 'BlocProvider',
            library: 'package:flutter_bloc/flutter_bloc.dart',
            userDefined: false,
          },
          props: {
            create: {
              kind: 'bind.Expr',
              expr: {
                kind: 'logic.Lambda',
                params: [{ name: 'context' }],
                isAsync: false,
                body: {
                  kind: 'logic.New',
                  typeName: 'Cubit',
                  type: { name: 'Cubit<number>', library: 'package:bloc/bloc.dart', nullable: false },
                  args: [{ kind: 'logic.Lit', value: 0 }],
                  namedArgs: {},
                },
              },
            },
          },
          slots: {
            child: {
              kind: 'ui.Element',
              id: 'el-bl',
              span: span('lib/main.dart', 3),
              component: {
                name: 'BlocListener',
                library: 'package:flutter_bloc/flutter_bloc.dart',
                userDefined: false,
              },
              props: {
                listener: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.Lambda',
                    params: [{ name: 'context' }, { name: 'state' }],
                    isAsync: false,
                    body: [],
                  },
                },
              },
              slots: {
                child: {
                  kind: 'ui.Element',
                  id: 'el-bb',
                  span: span('lib/main.dart', 4),
                  component: {
                    name: 'BlocBuilder',
                    library: 'package:flutter_bloc/flutter_bloc.dart',
                    userDefined: false,
                  },
                  props: {
                    builder: {
                      kind: 'bind.Expr',
                      expr: {
                        kind: 'logic.Lambda',
                        params: [{ name: 'context' }, { name: 'state' }],
                        isAsync: false,
                        body: {
                          kind: 'logic.Lit',
                          value: 'ready',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/bloc-screen.tsx') ?? '';
    expect(source).toContain('BlocProvider');
    expect(source).toContain('BlocListener');
    expect(source).toContain('BlocBuilder');
    expect(source).not.toContain('UNSUPPORTED');

    typecheckEmitted(files);
  }, 20_000);
});
