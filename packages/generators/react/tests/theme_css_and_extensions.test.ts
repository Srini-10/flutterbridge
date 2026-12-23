import { afterAll, describe, expect, it } from 'vitest';

import { type AnyUirNode } from '@flutterbridge/uir';
import { reactGenerator } from '../src/index.js';
import { cssTokenValue, cssVarName, emitThemeCss } from '../src/internal/emit/theme.js';
import { cleanupBuildProofTemporaries, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const span = (file = 'lib/main.dart', line = 1) => ({ file, line, column: 1 });

describe('Phase 4A-3: CSS custom-property generation', () => {
  it('generates stable, collision-resistant CSS variable names preserving case', () => {
    expect(cssVarName('primary')).toBe('--fb-primary');
    expect(cssVarName('ext.BrandColors.accent')).toBe('--fb-ext-BrandColors-accent');
    expect(cssVarName('ext.brandColors.accent')).toBe('--fb-ext-brandColors-accent');
    expect(cssVarName('ext.BrandColors.accent')).not.toBe(cssVarName('ext.brandColors.accent'));
  });

  it('converts colors (including Dart ARGB alpha), bare numbers, and quoted strings safely', () => {
    expect(cssTokenValue('color', '#FF1E88E5')).toBe('#1e88e5');
    expect(cssTokenValue('color', '#80FF0000')).toBe('rgb(255 0 0 / 0.502)');
    expect(cssTokenValue('color', '#123ABC')).toBe('#123abc');
    expect(cssTokenValue('color', '#0F0')).toBe('#0f0');
    expect(cssTokenValue('color', 'not-a-color')).toBeUndefined();

    // Unitless/numeric tokens stay bare numbers (no guessed px unit).
    expect(cssTokenValue('space', 12.5)).toBe('12.5');
    expect(cssTokenValue('space', 4)).toBe('4');
    expect(cssTokenValue('radius', 8)).toBe('8');
    expect(cssTokenValue('space', Number.NaN)).toBeUndefined();

    // Strings are safely JSON-quoted.
    expect(cssTokenValue('typography', 'compact')).toBe('"compact"');
    expect(cssTokenValue('typography', 'a; } .x {')).toBe('"a; } .x {"');

    // Unsupported groups/values return undefined.
    expect(cssTokenValue('shadow', { blur: 4 })).toBeUndefined();
    expect(cssTokenValue('motion', 250)).toBeUndefined();
  });

  it('emits light/dark selectors, deduplicates canonically, warns on unsupported values, and is deterministic', () => {
    const reported: { code: string; severity: string; message: string }[] = [];
    const tokens = [
      { kind: 'app.Token', group: 'color', name: 'ext.BrandColors.accent', light: '#FF1E88E5', dark: '#FF90CAF9' },
      { kind: 'app.Token', group: 'color', name: 'ext.BrandColors.accent', light: '#FF999999' }, // duplicate
      { kind: 'app.Token', group: 'space', name: 'ext.SpacingTokens.gap', light: 12.5 },
      { kind: 'app.Token', group: 'space', name: 'ext.SpacingTokens.columns', light: 4 },
      { kind: 'app.Token', group: 'typography', name: 'ext.SpacingTokens.label', light: 'compact' },
      { kind: 'app.Token', group: 'shadow', name: 'ext.Bad.elev', light: { blur: 4 } },
    ];

    const scope = { report: (code: string, severity: string, message: string) => reported.push({ code, severity, message }) };
    const css1 = emitThemeCss(tokens, scope);
    const css2 = emitThemeCss([...tokens].reverse(), scope);

    expect(css1).toBeDefined();
    expect(css1).toBe(css2);
    expect(css1).toContain(':root,\n[data-theme="light"] {');
    expect(css1).toContain('  --fb-ext-BrandColors-accent: #1e88e5;');
    expect(css1).toContain('  --fb-ext-SpacingTokens-columns: 4;');
    expect(css1).toContain('  --fb-ext-SpacingTokens-gap: 12.5;');
    expect(css1).toContain('  --fb-ext-SpacingTokens-label: "compact";');
    expect(css1).toContain('[data-theme="dark"] {\n  --fb-ext-BrandColors-accent: #90caf9;\n}');
    expect(css1!.match(/--fb-ext-BrandColors-accent:/g)).toHaveLength(2); // 1 light + 1 dark
    expect(css1).not.toContain('--fb-ext-Bad-elev');
    expect(reported.some((d) => d.message.includes('ext.Bad.elev'))).toBe(true);
  });

  it('emits app/theme.css and imports it from app/layout.tsx', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'app.Token',
        id: 'tok-accent',
        span: span('lib/main.dart', 2),
        group: 'color',
        name: 'ext.BrandColors.accent',
        light: '#FF1E88E5',
        dark: '#FF90CAF9',
      } as unknown as AnyUirNode,
      {
        kind: 'ui.Component',
        id: 'comp-ext',
        span: span('lib/main.dart', 1),
        name: 'ExtDemo',
        anchor: 'package:demo/main.dart#ExtDemo',
        params: [],
        render: {
          kind: 'ui.Text',
          id: 'txt-1',
          span: span('lib/main.dart', 3),
          value: { kind: 'bind.Const', value: 'Hello' },
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const themeCss = fileAt(files, 'app/theme.css') ?? '';
    expect(themeCss).toContain('--fb-ext-BrandColors-accent: #1e88e5;');
    expect(themeCss).toContain('--fb-ext-BrandColors-accent: #90caf9;');

    const layout = fileAt(files, 'app/layout.tsx') ?? '';
    expect(layout).toContain("import './theme.css';");

    typecheckEmitted(files);
  }, 30_000);
});

describe('Phase 4A-3: Theme.of(context).extension<T>() expression lowering', () => {
  const extLookupExpr = (className: string, fieldName: string, assertNonNull: boolean) => {
    const call = {
      kind: 'logic.MethodCall',
      id: `call-ext-${className}-${fieldName}`,
      span: span(),
      method: 'extension',
      typeArgs: [{ name: className }],
      receiver: {
        kind: 'logic.MethodCall',
        id: `call-of-${className}-${fieldName}`,
        span: span(),
        method: 'of',
        receiver: { kind: 'logic.Ref', id: 'ref-theme', span: span(), name: 'Theme' },
        args: [],
      },
      args: [],
    };
    return {
      kind: 'logic.PropertyAccess',
      id: `prop-${className}-${fieldName}`,
      span: span(),
      property: fieldName,
      receiver: assertNonNull
        ? { kind: 'logic.NullCheck', id: `nn-${className}-${fieldName}`, span: span(), operand: call }
        : call,
    };
  };

  it('lowers null-asserted (!) and nullable extension lookups to CSS variable references', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'app.Token',
        id: 'tok-accent',
        span: span(),
        group: 'color',
        name: 'ext.BrandColors.accent',
        light: '#FF1E88E5',
        dark: '#FF90CAF9',
      } as unknown as AnyUirNode,
      {
        kind: 'app.Token',
        id: 'tok-muted',
        span: span(),
        group: 'color',
        name: 'ext.BrandColors.muted',
        light: '#FF607D8B',
      } as unknown as AnyUirNode,
      {
        kind: 'ui.Component',
        id: 'comp-ext-read',
        span: span(),
        name: 'ExtRead',
        anchor: 'package:demo/main.dart#ExtRead',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-col',
          span: span(),
          component: { name: 'Column', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
          props: {},
          slots: {},
          children: [
            {
              kind: 'ui.Text',
              id: 'txt-nn',
              span: span(),
              value: { kind: 'bind.Expr', expr: extLookupExpr('BrandColors', 'accent', true) },
            },
            {
              kind: 'ui.Text',
              id: 'txt-null',
              span: span(),
              value: { kind: 'bind.Expr', expr: extLookupExpr('BrandColors', 'muted', false) },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const source = fileAt(files, 'src/components/ext-read.tsx') ?? '';
    expect(source).toContain('{"var(--fb-ext-BrandColors-accent)"}');
    expect(source).toContain('{"var(--fb-ext-BrandColors-muted)"}');
    expect(source).not.toContain('Theme.of');

    typecheckEmitted(files);
  }, 30_000);

  it('refuses unregistered extension classes and unknown fields with BRG3010', () => {
    const nodes: AnyUirNode[] = [
      {
        kind: 'app.Token',
        id: 'tok-accent',
        span: span(),
        group: 'color',
        name: 'ext.BrandColors.accent',
        light: '#FF1E88E5',
      } as unknown as AnyUirNode,
      {
        kind: 'ui.Component',
        id: 'comp-ext-bad',
        span: span(),
        name: 'ExtBad',
        anchor: 'package:demo/main.dart#ExtBad',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-col',
          span: span(),
          component: { name: 'Column', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
          props: {},
          slots: {},
          children: [
            {
              kind: 'ui.Text',
              id: 'txt-unreg',
              span: span(),
              value: { kind: 'bind.Expr', expr: extLookupExpr('OtherColors', 'accent', true) },
            },
            {
              kind: 'ui.Text',
              id: 'txt-unknown-field',
              span: span(),
              value: { kind: 'bind.Expr', expr: extLookupExpr('BrandColors', 'missing', true) },
            },
          ],
        },
      } as unknown as AnyUirNode,
    ];

    const { context, reported } = harness(nodes);
    reactGenerator.generate(context);

    const errs = reported.filter((d) => d.code === 'BRG3010');
    expect(errs).toHaveLength(2);
    expect(errs.some((d) => d.message.includes('unregistered'))).toBe(true);
    expect(errs.some((d) => d.message.includes('unknown field'))).toBe(true);
  });

  it('handles real-analyzer shapes: Theme.of logic.Call, ?. logic.Let + ??, and skips ThemeExtension/AppTheme classes', () => {
    const extCall = {
      kind: 'logic.MethodCall',
      id: 'call-real-ext',
      span: span(),
      method: 'extension',
      type: { name: 'BrandColors?', nullable: true },
      receiver: {
        kind: 'logic.Call',
        id: 'call-theme-of',
        span: span(),
        callee: { kind: 'logic.Ref', id: 'ref-theme-of', span: span(), name: 'Theme.of' },
        args: [{ kind: 'logic.Ref', id: 'ref-ctx', span: span(), name: 'context' }],
      },
      args: [],
    };
    const letExpr = {
      kind: 'logic.Let',
      id: 'let-ext-label',
      span: span(),
      binding: { kind: 'logic.VarDecl', id: 'var-n', span: span(), name: '$n1', initializer: extCall },
      body: {
        kind: 'logic.Conditional',
        id: 'cond-n',
        span: span(),
        test: {
          kind: 'logic.Binary',
          id: 'bin-nn',
          span: span(),
          operator: '!=',
          left: { kind: 'logic.Ref', id: 'ref-n1', span: span(), name: '$n1' },
          right: { kind: 'logic.Lit', id: 'lit-null', span: span() },
        },
        then: {
          kind: 'logic.PropertyAccess',
          id: 'prop-label',
          span: span(),
          property: 'label',
          receiver: { kind: 'logic.Ref', id: 'ref-n2', span: span(), name: '$n1' },
        },
        otherwise: { kind: 'logic.Lit', id: 'lit-null2', span: span() },
      },
    };
    const nodes: AnyUirNode[] = [
      {
        kind: 'app.Token',
        id: 'tok-ext-accent',
        span: span(),
        group: 'color',
        name: 'ext.BrandColors.accent',
        light: '#FF1E88E5',
        dark: '#FF90CAF9',
      } as unknown as AnyUirNode,
      {
        kind: 'app.Token',
        id: 'tok-ext-label',
        span: span(),
        group: 'typography',
        name: 'ext.BrandColors.label',
        light: 'day',
        dark: 'night',
      } as unknown as AnyUirNode,
      {
        kind: 'logic.ClassDecl',
        id: 'cls-brand',
        span: span(),
        name: 'BrandColors',
        superclass: { name: 'ThemeExtension<BrandColors>', library: 'package:flutter/src/material/theme_data.dart' },
        fields: [],
        methods: [],
      } as unknown as AnyUirNode,
      {
        kind: 'logic.ClassDecl',
        id: 'cls-apptheme',
        span: span(),
        name: 'AppTheme',
        fields: [],
        methods: [
          {
            kind: 'logic.FunctionDecl',
            id: 'fn-light',
            span: span(),
            name: 'light',
            isStatic: true,
            params: [],
            returnType: { name: 'ThemeData', library: 'package:flutter/src/material/theme_data.dart' },
            body: [],
          },
        ],
      } as unknown as AnyUirNode,
      {
        kind: 'ui.Component',
        id: 'comp-real',
        span: span(),
        name: 'RealExtDemo',
        anchor: 'package:demo/main.dart#RealExtDemo',
        params: [],
        render: {
          kind: 'ui.Element',
          id: 'el-col',
          span: span(),
          component: { name: 'Column', library: 'package:flutter/src/widgets/basic.dart', userDefined: false },
          props: {},
          slots: {},
          children: [
            {
              kind: 'ui.Text',
              id: 'txt-real-nn',
              span: span(),
              value: {
                kind: 'bind.Expr',
                expr: {
                  kind: 'logic.PropertyAccess',
                  id: 'prop-real-accent',
                  span: span(),
                  property: 'accent',
                  receiver: { kind: 'logic.NullCheck', id: 'nn-real', span: span(), operand: extCall },
                },
              },
            },
            {
              kind: 'ui.Text',
              id: 'txt-real-let',
              span: span(),
              value: {
                kind: 'bind.Expr',
                expr: {
                  kind: 'logic.Binary',
                  id: 'bin-coalesce',
                  span: span(),
                  operator: '??',
                  left: letExpr,
                  right: { kind: 'logic.Lit', id: 'lit-fb', span: span(), value: 'fallback' },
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

    const source = fileAt(files, 'src/components/real-ext-demo.tsx') ?? '';
    expect(source).toContain('{"var(--fb-ext-BrandColors-accent)"}');
    expect(source).toContain('{"var(--fb-ext-BrandColors-label)"}');
    expect(source).not.toContain('??');
    expect(source).not.toContain('fallback');
    typecheckEmitted(files);
  }, 30_000);
});
