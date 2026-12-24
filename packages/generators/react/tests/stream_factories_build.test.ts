import { describe, expect, it } from 'vitest';

import { emitExpression } from '../src/internal/emit/expression.js';
import { ModuleBuilder } from '../src/internal/emit/module.js';

const makeScope = () => {
  const module = new ModuleBuilder('src/test.ts');
  const diagnostics: { code: string; message: string }[] = [];
  return {
    module,
    scope: {
      module,
      report: (code: string, message: string) => {
        diagnostics.push({ code, message });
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
      declaresClass: () => false,
    },
    diagnostics,
  };
};

describe('Phase 4B-3: dart:async Stream factory lowering', () => {
  it('lowers Stream.empty(), Stream.value(), Stream.fromIterable(), and Stream.error()', () => {
    const cases: { ctor: string; args: unknown[]; expected: string }[] = [
      { ctor: 'empty', args: [], expected: 'DartStream.empty()' },
      { ctor: 'value', args: [{ kind: 'logic.Lit', value: 'hi' }], expected: "DartStream.value('hi')" },
      {
        ctor: 'fromIterable',
        args: [
          {
            kind: 'logic.ListLit',
            elements: [
              { kind: 'logic.Lit', value: 1 },
              { kind: 'logic.Lit', value: 2 },
              { kind: 'logic.Lit', value: 3 },
            ],
          },
        ],
        expected: 'DartStream.fromIterable([1, 2, 3])',
      },
      { ctor: 'error', args: [{ kind: 'logic.Lit', value: 'boom' }], expected: "DartStream.error('boom')" },
    ];
    for (const c of cases) {
      const { scope, diagnostics } = makeScope();
      const out = emitExpression(
        {
          kind: 'logic.New',
          typeName: 'Stream',
          type: { library: 'dart:async', name: 'Stream<String>' },
          constructorName: c.ctor,
          args: c.args as never,
        },
        scope as never,
      );
      expect(out, c.ctor).toBe(c.expected);
      expect(diagnostics, c.ctor).toEqual([]);
    }
  });

  it('continues to refuse Stream.periodic and StreamController', () => {
    const periodic = makeScope();
    emitExpression(
      {
        kind: 'logic.New',
        typeName: 'Stream',
        type: { library: 'dart:async', name: 'Stream<int>' },
        constructorName: 'periodic',
        args: [],
      },
      periodic.scope as never,
    );
    expect(periodic.diagnostics.length).toBeGreaterThan(0);

    const controller = makeScope();
    emitExpression(
      {
        kind: 'logic.New',
        typeName: 'StreamController',
        type: { library: 'dart:async', name: 'StreamController<int>' },
        args: [],
      },
      controller.scope as never,
    );
    expect(controller.diagnostics.length).toBeGreaterThan(0);
  });
});
