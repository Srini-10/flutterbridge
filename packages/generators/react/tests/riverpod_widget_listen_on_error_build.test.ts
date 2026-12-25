import { describe, expect, it } from 'vitest';

import { emitComponent } from '../src/internal/emit/component.js';
import { ModuleBuilder } from '../src/internal/emit/module.js';

const widgetRefType = {
  library: 'package:flutter_riverpod/src/consumer.dart',
  name: 'WidgetRef',
};

const makeListenCall = (overrides: Record<string, unknown> = {}) => ({
  id: 'listen-1',
  kind: 'logic.MethodCall',
  receiver: { id: 'ref-1', kind: 'logic.Ref', name: 'ref', type: widgetRefType },
  method: 'listen',
  args: [
    { id: 'arg-p', kind: 'logic.Ref', name: 'countProvider' },
    { id: 'arg-cb', kind: 'logic.Ref', name: 'onCount' },
  ],
  ...overrides,
});

const runComponent = (listenCall: Record<string, unknown>) => {
  const module = new ModuleBuilder('src/components/demo.tsx');
  const diagnostics: { code: string; severity: string; message: string }[] = [];
  const component = {
    id: 'comp-1',
    kind: 'ui.Component',
    name: 'Demo',
    props: [],
    state: [],
    prelude: [{ id: 'stmt-1', kind: 'logic.ExprStmt', expr: listenCall }],
    body: { id: 'body-1', kind: 'ui.Text', text: { id: 'lit-1', kind: 'logic.Lit', value: 'ok' } },
  };
  const scope = {
    module,
    report: (code: string, severity: string, message: string) => {
      diagnostics.push({ code, severity, message });
    },
    params: new Map<string, string>(),
    locals: new Map<string, string>(),
    fields: new Map<string, string>(),
    methods: new Map<string, string>(),
    functions: new Map<string, string>(),
    classes: new Set<string>(),
    enums: new Set<string>(),
    topLevelValues: new Set<string>(),
    widgetContext: false,
    node: () => undefined,
    declaresClass: () => false,
    paramInScope: (name: string) =>
      name === 'ref' || name === 'countProvider' || name === 'onCount' || name === 'handleErr' ? name : undefined,
  };
  emitComponent(component as never, module, scope as never);
  return { code: module.toSource(), diagnostics };
};

describe('Phase 4B-27: widget-side ref.listen(onError:) generator hoisting', () => {
  it('hoists ref.listen(provider, cb, onError: handler) to useListen with options object', () => {
    const { code, diagnostics } = runComponent(
      makeListenCall({
        namedArgs: {
          onError: { id: 'arg-err', kind: 'logic.Ref', name: 'handleErr' },
        },
      }),
    );
    expect(diagnostics).toEqual([]);
    expect(code).toContain('useListen(countProvider, onCount, { onError: handleErr });');
  });

  it('keeps ref.listen(provider, cb) without options unchanged', () => {
    const { code, diagnostics } = runComponent(makeListenCall());
    expect(diagnostics).toEqual([]);
    expect(code).toContain('useListen(countProvider, onCount);');
    expect(code).not.toContain('onError');
  });

  it('refuses fireImmediately and unknown named arguments explicitly', () => {
    const fire = runComponent(
      makeListenCall({
        namedArgs: { fireImmediately: { id: 'arg-fi', kind: 'logic.Lit', value: true } },
      }),
    );
    expect(fire.diagnostics.length).toBeGreaterThan(0);
    expect(fire.diagnostics[0]!.severity).toBe('error');
    expect(fire.diagnostics[0]!.message).toContain('fireImmediately');

    const unknown = runComponent(
      makeListenCall({
        namedArgs: { bogus: { id: 'arg-b', kind: 'logic.Lit', value: true } },
      }),
    );
    expect(unknown.diagnostics.length).toBeGreaterThan(0);
    expect(unknown.diagnostics[0]!.severity).toBe('error');
    expect(unknown.diagnostics[0]!.message).toContain('bogus');
  });

  it('refuses invalid positional argument counts explicitly', () => {
    const res = runComponent(
      makeListenCall({
        args: [{ id: 'arg-p', kind: 'logic.Ref', name: 'countProvider' }],
      }),
    );
    expect(res.diagnostics.length).toBeGreaterThan(0);
    expect(res.diagnostics[0]!.severity).toBe('error');
    expect(res.diagnostics[0]!.message).toContain('2 positional arguments');
  });
});
