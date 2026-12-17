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

describe('Task 6 package:material_ui support in @flutterbridge/gen-react', () => {
  it('compiles material_ui widgets, ThemeData, SearchController and passes real tsc', () => {
    const nodes: AnyUirNode[] = [
      token('surface', '#FEF7FF'),
      token('onSurface', '#1D1B20'),
      token('onSurfaceVariant', '#49454F'),
      token('primary', '#6750A4'),
      token('onPrimary', '#FFFFFF'),
      token('surfaceContainerLow', '#F7F2FA'),
      {
        kind: 'ui.Component',
        id: 'comp-mui',
        span: span('lib/main.dart', 1),
        name: 'MaterialUiScreen',
        anchor: 'package:demo/main.dart#MaterialUiScreen',
        params: [
          {
            name: 'theme',
            type: { name: 'ThemeData', library: 'package:material_ui/src/theme_data.dart' },
            required: false,
          },
          {
            name: 'controller',
            type: { name: 'SearchController', library: 'package:material_ui/src/search_anchor.dart' },
            required: false,
          },
          {
            name: 'extra',
            type: { name: 'Widget', library: 'package:flutter/src/widgets/framework.dart' },
            required: false,
          },
        ],
        render: {
          kind: 'ui.Element',
          id: 'el-scaffold',
          span: span('lib/main.dart', 2),
          component: { name: 'Scaffold', library: 'package:material_ui/src/scaffold.dart', userDefined: false },
          slots: {
            appBar: {
              kind: 'ui.Element',
              id: 'el-appbar',
              span: span('lib/main.dart', 3),
              component: { name: 'AppBar', library: 'package:material_ui/src/app_bar.dart', userDefined: false },
              slots: {
                title: {
                  kind: 'ui.Text',
                  id: 'txt-title',
                  span: span('lib/main.dart', 4),
                  value: { kind: 'bind.Const', id: 'c-title', span: span(), value: 'Material UI' },
                },
              },
            },
            body: {
              kind: 'ui.Element',
              id: 'el-btn',
              span: span('lib/main.dart', 5),
              component: {
                name: 'ElevatedButton',
                library: 'package:material_ui/src/elevated_button.dart',
                userDefined: false,
              },
              props: {
                onPressed: {
                  kind: 'bind.Expr',
                  expr: {
                    kind: 'logic.Lambda',
                    params: [],
                    body: [],
                  },
                },
              },
              slots: {
                child: {
                  kind: 'ui.Text',
                  id: 'txt-btn',
                  span: span('lib/main.dart', 6),
                  value: { kind: 'bind.Const', id: 'c-btn', span: span(), value: 'Click' },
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

    const component = fileAt(files, 'src/components/material-ui-screen.tsx') ?? '';
    expect(component).toContain('Scaffold');
    expect(component).toContain('AppBar');
    expect(component).toContain('ElevatedButton');
    expect(component).toContain('ThemeData');
    expect(component).toContain('SearchController');

    typecheckEmitted(files);
  }, 20_000);
});
