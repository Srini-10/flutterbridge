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

  it('lowers Stream.periodic(period) and Stream.periodic(period, computation)', () => {
    const oneArg = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.New',
          typeName: 'Stream',
          type: { library: 'dart:async', name: 'Stream<int?>' },
          constructorName: 'periodic',
          args: [{ kind: 'logic.Lit', value: 100 }],
        } as never,
        oneArg.scope as never,
      ),
    ).toBe('DartStream.periodic(100)');
    expect(oneArg.diagnostics).toEqual([]);

    const twoArg = makeScope();
    const out = emitExpression(
      {
        kind: 'logic.New',
        typeName: 'Stream',
        type: { library: 'dart:async', name: 'Stream<int>' },
        constructorName: 'periodic',
        args: [
          { kind: 'logic.Lit', value: 100 },
          { kind: 'logic.Lit', value: 2 },
        ],
      } as never,
      twoArg.scope as never,
    );
    expect(out).toBe('DartStream.periodic(100, 2)');
    expect(twoArg.diagnostics).toEqual([]);
  });

  it('continues to refuse unsupported Stream.periodic shapes and StreamController', () => {
    const zeroArgs = makeScope();
    emitExpression(
      {
        kind: 'logic.New',
        typeName: 'Stream',
        type: { library: 'dart:async', name: 'Stream<int>' },
        constructorName: 'periodic',
        args: [],
      },
      zeroArgs.scope as never,
    );
    expect(zeroArgs.diagnostics.length).toBeGreaterThan(0);

    const namedArg = makeScope();
    emitExpression(
      {
        kind: 'logic.New',
        typeName: 'Stream',
        type: { library: 'dart:async', name: 'Stream<int>' },
        constructorName: 'periodic',
        args: [{ kind: 'logic.Lit', value: 100 }],
        namedArgs: { extra: { kind: 'logic.Lit', value: true } },
      } as never,
      namedArg.scope as never,
    );
    expect(namedArg.diagnostics.length).toBeGreaterThan(0);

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

  it('lowers dart:async Stream.take(count) and refuses invalid argument shapes', () => {
    const ok = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: {
            kind: 'logic.New',
            typeName: 'Stream',
            type: { library: 'dart:async', name: 'Stream<int>' },
            constructorName: 'periodic',
            args: [{ kind: 'logic.Lit', value: 100 }],
          },
          method: 'take',
          args: [{ kind: 'logic.Lit', value: 3 }],
        } as never,
        ok.scope as never,
      ),
    ).toBe('DartStream.periodic(100).take(3)');
    expect(ok.diagnostics).toEqual([]);

    const missingArg = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: {
          kind: 'logic.New',
          typeName: 'Stream',
          type: { library: 'dart:async', name: 'Stream<int>' },
          constructorName: 'empty',
          args: [],
        },
        method: 'take',
        args: [],
      } as never,
      missingArg.scope as never,
    );
    expect(missingArg.diagnostics.length).toBeGreaterThan(0);

    const namedArg = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: {
          kind: 'logic.New',
          typeName: 'Stream',
          type: { library: 'dart:async', name: 'Stream<int>' },
          constructorName: 'empty',
          args: [],
        },
        method: 'take',
        args: [{ kind: 'logic.Lit', value: 1 }],
        namedArgs: { extra: { kind: 'logic.Lit', value: true } },
      } as never,
      namedArg.scope as never,
    );
    expect(namedArg.diagnostics.length).toBeGreaterThan(0);
  });

  it('lowers dart:async Stream map, where, skip, and distinct and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    for (const [method, args, expected] of [
      ['map', [{ kind: 'logic.Lit', value: 1 }], 'DartStream.empty().map(1)'],
      ['where', [{ kind: 'logic.Lit', value: true }], 'DartStream.empty().where(true)'],
      ['skip', [{ kind: 'logic.Lit', value: 2 }], 'DartStream.empty().skip(2)'],
      ['distinct', [], 'DartStream.empty().distinct()'],
      ['distinct', [{ kind: 'logic.Lit', value: true }], 'DartStream.empty().distinct(true)'],
    ] as const) {
      const s = makeScope();
      expect(
        emitExpression(
          { kind: 'logic.MethodCall', receiver: streamReceiver, method, args } as never,
          s.scope as never,
        ),
        method,
      ).toBe(expected);
      expect(s.diagnostics, method).toEqual([]);
    }

    // Bad arity / named arg refusals.
    for (const [method, args, namedArgs] of [
      ['map', [], undefined],
      ['where', [], undefined],
      ['skip', [], undefined],
      ['distinct', [{ kind: 'logic.Lit', value: 1 }, { kind: 'logic.Lit', value: 2 }], undefined],
      ['distinct', [], { extra: { kind: 'logic.Lit', value: true } }],
    ] as const) {
      const s = makeScope();
      emitExpression(
        { kind: 'logic.MethodCall', receiver: streamReceiver, method, args, ...(namedArgs ? { namedArgs } : {}) } as never,
        s.scope as never,
      );
      expect(s.diagnostics.length, `${method} refusal`).toBeGreaterThan(0);
    }
  });

  it('lowers dart:async Stream takeWhile, skipWhile, and expand and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    for (const [method, args, expected] of [
      ['takeWhile', [{ kind: 'logic.Lit', value: true }], 'DartStream.empty().takeWhile(true)'],
      ['skipWhile', [{ kind: 'logic.Lit', value: false }], 'DartStream.empty().skipWhile(false)'],
      ['expand', [{ kind: 'logic.Lit', value: 1 }], 'DartStream.empty().expand(1)'],
    ] as const) {
      const s = makeScope();
      expect(
        emitExpression(
          { kind: 'logic.MethodCall', receiver: streamReceiver, method, args } as never,
          s.scope as never,
        ),
        method,
      ).toBe(expected);
      expect(s.diagnostics, method).toEqual([]);
    }

    for (const [method, args, namedArgs] of [
      ['takeWhile', [], undefined],
      ['skipWhile', [], undefined],
      ['expand', [], undefined],
      ['takeWhile', [{ kind: 'logic.Lit', value: true }, { kind: 'logic.Lit', value: false }], undefined],
      ['expand', [{ kind: 'logic.Lit', value: 1 }], { extra: { kind: 'logic.Lit', value: true } }],
    ] as const) {
      const s = makeScope();
      emitExpression(
        { kind: 'logic.MethodCall', receiver: streamReceiver, method, args, ...(namedArgs ? { namedArgs } : {}) } as never,
        s.scope as never,
      );
      expect(s.diagnostics.length, `${method} refusal`).toBeGreaterThan(0);
    }
  });

  it('lowers dart:async Stream terminal ops (toList, first, last, isEmpty, length) and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    const okList = makeScope();
    expect(
      emitExpression(
        { kind: 'logic.MethodCall', receiver: streamReceiver, method: 'toList', args: [] } as never,
        okList.scope as never,
      ),
    ).toBe('DartStream.empty().toList()');
    expect(okList.diagnostics).toEqual([]);

    const badListArg = makeScope();
    emitExpression(
      { kind: 'logic.MethodCall', receiver: streamReceiver, method: 'toList', args: [{ kind: 'logic.Lit', value: 1 }] } as never,
      badListArg.scope as never,
    );
    expect(badListArg.diagnostics.length).toBeGreaterThan(0);

    const badListNamed = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: streamReceiver,
        method: 'toList',
        args: [],
        namedArgs: { growable: { kind: 'logic.Lit', value: false } },
      } as never,
      badListNamed.scope as never,
    );
    expect(badListNamed.diagnostics.length).toBeGreaterThan(0);

    for (const prop of ['first', 'last', 'isEmpty', 'length'] as const) {
      const s = makeScope();
      expect(
        emitExpression(
          { kind: 'logic.PropertyAccess', receiver: streamReceiver, property: prop } as never,
          s.scope as never,
        ),
        prop,
      ).toBe(`DartStream.empty().${prop}`);
      expect(s.diagnostics, prop).toEqual([]);
    }
  });

  it('lowers dart:async Stream terminal ops (any, every, contains, fold, reduce, forEach, drain) and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    const validCases: ReadonlyArray<readonly [string, readonly unknown[], string]> = [
      ['any', [{ kind: 'logic.Lit', value: true }], 'DartStream.empty().any(true)'],
      ['every', [{ kind: 'logic.Lit', value: false }], 'DartStream.empty().every(false)'],
      ['contains', [{ kind: 'logic.Lit', value: 3 }], 'DartStream.empty().contains(3)'],
      ['fold', [{ kind: 'logic.Lit', value: 0 }, { kind: 'logic.Lit', value: 1 }], 'DartStream.empty().fold(0, 1)'],
      ['reduce', [{ kind: 'logic.Lit', value: 1 }], 'DartStream.empty().reduce(1)'],
      ['forEach', [{ kind: 'logic.Lit', value: 1 }], 'DartStream.empty().forEach(1)'],
      ['drain', [], 'DartStream.empty().drain()'],
      ['drain', [{ kind: 'logic.Lit', value: null }], 'DartStream.empty().drain(null)'],
      ['drain', [{ kind: 'logic.Lit', value: 'ok' }], "DartStream.empty().drain('ok')"],
    ];

    for (const [method, args, expected] of validCases) {
      const s = makeScope();
      expect(
        emitExpression(
          { kind: 'logic.MethodCall', receiver: streamReceiver, method, args } as never,
          s.scope as never,
        ),
        `${method}(${args.length})`,
      ).toBe(expected);
      expect(s.diagnostics, `${method}(${args.length})`).toEqual([]);
    }

    const invalidCases: ReadonlyArray<readonly [string, readonly unknown[], Record<string, unknown> | undefined]> = [
      ['any', [], undefined],
      ['every', [{ kind: 'logic.Lit', value: true }, { kind: 'logic.Lit', value: false }], undefined],
      ['contains', [], undefined],
      ['fold', [{ kind: 'logic.Lit', value: 0 }], undefined],
      ['fold', [{ kind: 'logic.Lit', value: 0 }, { kind: 'logic.Lit', value: 1 }, { kind: 'logic.Lit', value: 2 }], undefined],
      ['reduce', [], undefined],
      ['forEach', [], undefined],
      ['drain', [{ kind: 'logic.Lit', value: 1 }, { kind: 'logic.Lit', value: 2 }], undefined],
      ['any', [{ kind: 'logic.Lit', value: true }], { extra: { kind: 'logic.Lit', value: true } }],
      ['drain', [], { value: { kind: 'logic.Lit', value: 1 } }],
    ];

    for (const [method, args, namedArgs] of invalidCases) {
      const s = makeScope();
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method,
          args,
          ...(namedArgs ? { namedArgs } : {}),
        } as never,
        s.scope as never,
      );
      expect(s.diagnostics.length, `${method} refusal`).toBeGreaterThan(0);
    }

    // List methods must not be intercepted by the Stream-scoped lowering.
    const listScope = makeScope();
    const listReceiver = {
      kind: 'logic.ListLit',
      type: { library: 'dart:core', name: 'List<int>' },
      elements: [{ kind: 'logic.Lit', value: 1 }],
    };
    const listOut = emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: listReceiver,
        method: 'contains',
        args: [{ kind: 'logic.Lit', value: 1 }],
      } as never,
      listScope.scope as never,
    );
    expect(listOut).toBe('listContains([1], 1)');
    expect(listScope.diagnostics).toEqual([]);
  });

  it('lowers dart:async Stream.handleError(onError, { test }) and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    const oneArg = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method: 'handleError',
          args: [{ kind: 'logic.Lit', value: 1 }],
        } as never,
        oneArg.scope as never,
      ),
    ).toBe('DartStream.empty().handleError(1)');
    expect(oneArg.diagnostics).toEqual([]);

    const withTest = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method: 'handleError',
          args: [{ kind: 'logic.Lit', value: 1 }],
          namedArgs: { test: { kind: 'logic.Lit', value: true } },
        } as never,
        withTest.scope as never,
      ),
    ).toBe('DartStream.empty().handleError(1, { test: true })');
    expect(withTest.diagnostics).toEqual([]);

    for (const [args, namedArgs] of [
      [[], undefined],
      [[{ kind: 'logic.Lit', value: 1 }, { kind: 'logic.Lit', value: 2 }], undefined],
      [[{ kind: 'logic.Lit', value: 1 }], { extra: { kind: 'logic.Lit', value: true } }],
    ] as const) {
      const s = makeScope();
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method: 'handleError',
          args,
          ...(namedArgs ? { namedArgs } : {}),
        } as never,
        s.scope as never,
      );
      expect(s.diagnostics.length).toBeGreaterThan(0);
    }

    // Non-Stream receiver must not be treated as dart:async Stream.handleError.
    const nonStream = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: {
          kind: 'logic.ListLit',
          type: { library: 'dart:core', name: 'List<int>' },
          elements: [{ kind: 'logic.Lit', value: 1 }],
        },
        method: 'handleError',
        args: [{ kind: 'logic.Lit', value: 1 }],
      } as never,
      nonStream.scope as never,
    );
    expect(nonStream.diagnostics.length).toBeGreaterThan(0);
  });

  it('lowers dart:async Stream.asyncMap(convert) and refuses bad shapes', () => {
    const streamReceiver = {
      kind: 'logic.New',
      typeName: 'Stream',
      type: { library: 'dart:async', name: 'Stream<int>' },
      constructorName: 'empty',
      args: [],
    };

    const ok = makeScope();
    expect(
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method: 'asyncMap',
          args: [{ kind: 'logic.Lit', value: 1 }],
        } as never,
        ok.scope as never,
      ),
    ).toBe('DartStream.empty().asyncMap(1)');
    expect(ok.diagnostics).toEqual([]);

    for (const [args, namedArgs] of [
      [[], undefined],
      [[{ kind: 'logic.Lit', value: 1 }, { kind: 'logic.Lit', value: 2 }], undefined],
      [[{ kind: 'logic.Lit', value: 1 }], { extra: { kind: 'logic.Lit', value: true } }],
    ] as const) {
      const s = makeScope();
      emitExpression(
        {
          kind: 'logic.MethodCall',
          receiver: streamReceiver,
          method: 'asyncMap',
          args,
          ...(namedArgs ? { namedArgs } : {}),
        } as never,
        s.scope as never,
      );
      expect(s.diagnostics.length).toBeGreaterThan(0);
    }

    // Non-Stream receiver must not be treated as dart:async Stream.asyncMap.
    const nonStream = makeScope();
    emitExpression(
      {
        kind: 'logic.MethodCall',
        receiver: {
          kind: 'logic.ListLit',
          type: { library: 'dart:core', name: 'List<int>' },
          elements: [{ kind: 'logic.Lit', value: 1 }],
        },
        method: 'asyncMap',
        args: [{ kind: 'logic.Lit', value: 1 }],
      } as never,
      nonStream.scope as never,
    );
    expect(nonStream.diagnostics.length).toBeGreaterThan(0);
  });
});
