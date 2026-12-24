import { describe, expect, it } from 'vitest';

import { emitExpression } from '../src/internal/emit/expression.js';
import { ModuleBuilder } from '../src/internal/emit/module.js';
import { kitPackageClass } from '../src/internal/emit/package_kit.js';

const refType = {
  library: 'package:riverpod/src/framework.dart',
  name: 'Ref',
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
      locals: new Map<string, string>([['ref', 'ref'], ['itemProvider', 'itemProvider']]),
      fields: new Map<string, string>(),
      methods: new Map<string, string>(),
      functions: new Map<string, string>(),
      classes: new Set<string>(),
      enums: new Set<string>(),
      topLevelValues: new Set<string>(),
      widgetContext: false,
      declaresClass: () => false,
      paramInScope: (name: string) => (name === 'ref' || name === 'itemProvider' ? name : undefined),
    },
    diagnostics,
  };
};

describe('Phase 4B-9: KeepAliveLink mapping and ref.keepAlive() / ref.exists() lowering', () => {
  it('maps KeepAliveLink in package_kit for riverpod', () => {
    expect(kitPackageClass('package:riverpod/src/framework.dart', 'KeepAliveLink')).toBe('KeepAliveLink');
    expect(kitPackageClass('package:riverpod/src/framework.dart', 'KeepAliveLink?')).toBe('KeepAliveLink');
  });

  it('lowers ref.keepAlive() and ref.exists(provider) cleanly', () => {
    const ka = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: { kind: 'logic.Ref', name: 'ref', type: refType },
          method: 'keepAlive',
          args: [],
        } as never,
        ka.scope as never,
      ),
    ).toBe('ref.keepAlive()');
    expect(ka.diagnostics).toEqual([]);

    const ex = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: { kind: 'logic.Ref', name: 'ref', type: refType },
          method: 'exists',
          args: [{ kind: 'logic.Ref', name: 'itemProvider' }],
        } as never,
        ex.scope as never,
      ),
    ).toBe('ref.exists(itemProvider)');
    expect(ex.diagnostics).toEqual([]);
  });

  it('still refuses unsupported named arguments on ref.exists()', () => {
    const ex = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: { kind: 'logic.Ref', name: 'ref', type: refType },
        method: 'exists',
        args: [{ kind: 'logic.Ref', name: 'itemProvider' }],
        namedArgs: { invalid: { kind: 'logic.Lit', value: true } },
      } as never,
      ex.scope as never,
    );
    expect(ex.diagnostics.length).toBeGreaterThan(0);
    expect(ex.diagnostics[0]!.severity).toBe('error');
  });
});
