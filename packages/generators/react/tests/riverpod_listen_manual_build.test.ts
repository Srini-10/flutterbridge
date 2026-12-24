import { describe, expect, it } from 'vitest';

import { emitExpression } from '../src/internal/emit/expression.js';
import { ModuleBuilder, isGeneratedName } from '../src/internal/emit/module.js';

const widgetRefType = {
  library: 'package:flutter_riverpod/src/consumer.dart',
  name: 'WidgetRef',
};

const makeScope = () => {
  const module = new ModuleBuilder('src/components/demo.tsx');
  const diagnostics: { code: string; severity: string; message: string }[] = [];
  return {
    module,
    scope: {
      module,
      report: (code: string, severity: string, message: string) => {
        diagnostics.push({ code, severity, message });
      },
      params: new Map<string, string>(),
      locals: new Map<string, string>([['ref', 'ref'], ['countProvider', 'countProvider']]),
      fields: new Map<string, string>(),
      methods: new Map<string, string>(),
      functions: new Map<string, string>(),
      classes: new Set<string>(),
      enums: new Set<string>(),
      topLevelValues: new Set<string>(),
      widgetContext: false,
      declaresClass: () => false,
      paramInScope: (name: string) => (name === 'ref' || name === 'countProvider' || name === 'onCount' ? name : undefined),
    },
    diagnostics,
  };
};

describe('Phase 4B-7: ref.listenManual() generator lowering', () => {
  it('registers useWidgetRef in GENERATED_NAMES', () => {
    expect(isGeneratedName('useWidgetRef')).toBe(true);
  });

  it('lowers positional arguments cleanly', () => {
    const { scope, diagnostics } = makeScope();
    const out = emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: { kind: 'logic.Ref', name: 'ref', type: widgetRefType },
        method: 'listenManual',
        args: [
          { kind: 'logic.Ref', name: 'countProvider' },
          { kind: 'logic.Ref', name: 'onCount' },
        ],
      } as never,
      scope as never,
    );
    expect(out).toBe('ref.listenManual(countProvider, onCount)');
    expect(diagnostics).toEqual([]);
  });

  it('lowers named fireImmediately into options object', () => {
    const { scope, diagnostics } = makeScope();
    const out = emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: { kind: 'logic.Ref', name: 'ref', type: widgetRefType },
        method: 'listenManual',
        args: [
          { kind: 'logic.Ref', name: 'countProvider' },
          { kind: 'logic.Ref', name: 'onCount' },
        ],
        namedArgs: {
          fireImmediately: { kind: 'logic.Lit', value: true },
        },
      } as never,
      scope as never,
    );
    expect(out).toBe('ref.listenManual(countProvider, onCount, { fireImmediately: true })');
    expect(diagnostics).toEqual([]);
  });

  it('explicitly refuses onError: with an actionable diagnostic', () => {
    const { scope, diagnostics } = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: { kind: 'logic.Ref', name: 'ref', type: widgetRefType },
        method: 'listenManual',
        args: [
          { kind: 'logic.Ref', name: 'countProvider' },
          { kind: 'logic.Ref', name: 'onCount' },
        ],
        namedArgs: {
          onError: { kind: 'logic.Ref', name: 'handleErr' },
        },
      } as never,
      scope as never,
    );
    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0]!.severity).toBe('error');
    expect(diagnostics[0]!.message).toContain('onError');
  });

  it('preserves existing ref.listen() refusal when not hoisted', () => {
    const { scope, diagnostics } = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: { kind: 'logic.Ref', name: 'ref', type: widgetRefType },
        method: 'listen',
        args: [
          { kind: 'logic.Ref', name: 'countProvider' },
          { kind: 'logic.Ref', name: 'onCount' },
        ],
      } as never,
      scope as never,
    );
    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0]!.severity).toBe('error');
    expect(diagnostics[0]!.message).toContain('ref.listen');
  });
});
