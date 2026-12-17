// N6 — const-fold (M2-T8).
//
// The interesting tests here are the ones about what it *refuses* to fold. Folding `1 + 2` is easy.
// Knowing not to fold `1 % -2` is the pass.

import { UIR_SCHEMA_HASH, UIR_VERSION, type AnyUirNode } from '@flutterbridge/uir';
import { describe, expect, it } from 'vitest';

import { N6ConstFold, PassManager, Program } from '../src/index.js';

const span = { file: 'lib/a.dart', line: 1, column: 1 } as const;
const options = { uirVersion: UIR_VERSION, schemaHash: UIR_SCHEMA_HASH };

function lit(id: string, value: unknown, type = 'int'): Record<string, unknown> {
  return { id, kind: 'logic.Lit', span, value, type: { name: type } };
}

function binary(
  id: string,
  operator: string,
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  type = 'int',
): Record<string, unknown> {
  return { id, kind: 'logic.Binary', span, operator, left, right, type: { name: type } };
}

function ref(id: string, name: string, target?: string): Record<string, unknown> {
  return { id, kind: 'logic.Ref', span, name, type: { name: 'int' }, ...(target ? { target } : {}) };
}

/** A widget with one prop bound to [expr]. */
function widget(expr: Record<string, unknown>): AnyUirNode {
  return {
    id: 'w',
    kind: 'ui.Element',
    span,
    component: { name: 'Padding', userDefined: false },
    props: { padding: { id: 'b', kind: 'bind.Expr', span, expr } },
  } as unknown as AnyUirNode;
}

function fold(program: Program) {
  return new PassManager([new N6ConstFold()]).run(program, options);
}

/** The binding of the folded widget's only prop. */
function binding(program: Program): Record<string, unknown> {
  const element = program.ofKind('ui.Element')[0]! as unknown as Record<string, unknown>;
  return (element['props'] as Record<string, Record<string, unknown>>)['padding']!;
}

describe('N6 folds what it is certain of', () => {
  it('arithmetic over literals', () => {
    const result = fold(Program.of([widget(binary('e', '+', lit('l', 8), lit('r', 4)))]));
    const bound = binding(result.program);

    expect(bound['kind']).toBe('bind.Const');
    expect(bound['value']).toBe(12);
  });

  it('folds depth first, so a nested expression collapses completely', () => {
    // `(1 + 2) * 3` — the product cannot fold until the sum has.
    const inner = binary('i', '+', lit('a', 1), lit('b', 2));
    const outer = binary('o', '*', inner, lit('c', 3));

    expect(binding(fold(Program.of([widget(outer)])).program)['value']).toBe(9);
  });

  it('string concatenation and comparison', () => {
    const concat = binary('e', '+', lit('l', 'ab', 'String'), lit('r', 'cd', 'String'), 'String');
    expect(binding(fold(Program.of([widget(concat)])).program)['value']).toBe('abcd');

    const compare = binary('e', '<', lit('l', 1), lit('r', 2), 'bool');
    expect(binding(fold(Program.of([widget(compare)])).program)['value']).toBe(true);
  });

  it('a bind.Expr around a bare literal becomes a bind.Const', () => {
    // The fold that matters most: it takes the value *out of the reactive graph*. A bind.Const is
    // emitted inline and never subscribed to, so nothing re-renders for it — ever.
    const result = fold(Program.of([widget(lit('l', 16))]));

    expect(binding(result.program)['kind']).toBe('bind.Const');
    expect(binding(result.program)['value']).toBe(16);
  });

  it('the folded node gets a NEW id — it is new content', () => {
    // `8 + 4` and `12` are different content, and content is what an id is a hash of (§A16). Keeping
    // the old id would give one id two meanings.
    const result = fold(Program.of([widget(binary('e', '+', lit('l', 8), lit('r', 4)))]));
    const bound = binding(result.program);

    // The *binding* keeps its id — it is the same binding.
    expect(bound['id']).toBe('b');
    expect(bound['kind']).toBe('bind.Const');
  });
});

describe('N6 refuses to fold what it is not certain of', () => {
  it('an expression touching a signal is left completely alone', () => {
    const program = Program.of([widget(binary('e', '+', ref('r', '_count', 'sig1'), lit('l', 1)))]);

    expect(fold(program).program).toBe(program);
  });

  it('modulo is not folded — Dart and JavaScript disagree about its sign', () => {
    // Dart's `%` is always non-negative for a positive divisor; JavaScript's is not. Folding it would
    // bake one language's answer into a target-neutral IR.
    const program = Program.of([widget(binary('e', '%', lit('l', -7), lit('r', 3)))]);

    expect(binding(fold(program).program)['kind']).toBe('bind.Expr');
  });

  it('a result canonical JSON cannot write is not folded: -0.0 stays an expression (ADR-0054)', () => {
    // `-0.0` is `Unary('-', 0.0)`. Folded, it is JavaScript's -0, which serialises as `0`: a `double` Dart says
    // `isNegative` came out of the compiler positive. The same for a product that overflows to Infinity.
    const negativeZero = { id: 'u', kind: 'logic.Unary', span, operator: '-', operand: lit('z', 0, 'double'), type: { name: 'double' } };
    expect(binding(fold(Program.of([widget(negativeZero)])).program)['kind']).toBe('bind.Expr');

    const timesNegative = binary('e', '*', lit('l', 0, 'double'), lit('r', -1, 'double'), 'double');
    expect(binding(fold(Program.of([widget(timesNegative)])).program)['kind']).toBe('bind.Expr');

    const overflow = binary('e', '*', lit('l', 1e308, 'double'), lit('r', 10, 'double'), 'double');
    expect(binding(fold(Program.of([widget(overflow)])).program)['kind']).toBe('bind.Expr');

    // Control: an ordinary negation still folds.
    const five = { id: 'u', kind: 'logic.Unary', span, operator: '-', operand: lit('z', 5, 'double'), type: { name: 'double' } };
    expect(binding(fold(Program.of([widget(five)])).program)['value']).toBe(-5);
  });

  it('an int product JavaScript cannot represent exactly is not folded (ADR-0050)', () => {
    // 3037000499 * 3037000499 is 9223372030926249001 in Dart's 64-bit int and 9223372030926249000 as a JavaScript
    // double. Folding it baked the rounded value into the IR, upstream of any generator that could refuse it.
    const program = Program.of([widget(binary('e', '*', lit('l', 3037000499), lit('r', 3037000499)))]);

    expect(binding(fold(program).program)['kind']).toBe('bind.Expr');
  });

  it('an int sum past 2^53 is not folded, but one at the boundary still is', () => {
    const over = Program.of([widget(binary('e', '+', lit('l', 9007199254740991), lit('r', 1)))]);
    expect(binding(fold(over).program)['kind']).toBe('bind.Expr');

    const at = Program.of([widget(binary('e', '+', lit('l', 9007199254740990), lit('r', 1)))]);
    expect(binding(fold(at).program)['value']).toBe(9007199254740991);
  });

  it('a double product is folded however large — IEEE-754 is the same in both languages', () => {
    const program = Program.of([widget(binary('e', '*', lit('l', 3037000499.5, 'double'), lit('r', 3037000499.5, 'double'), 'double'))]);
    expect(binding(fold(program).program)['kind']).toBe('bind.Const');
  });

  it('division by zero is not folded, and says why', () => {
    // Dart's `1 ~/ 0` throws; JavaScript's `1 / 0` is Infinity; and §A15 prohibits Infinity from
    // canonical form outright. A compiler that picks one of those has changed the program.
    const result = fold(Program.of([widget(binary('e', '/', lit('l', 1), lit('r', 0)))]));

    expect(binding(result.program)['kind']).toBe('bind.Expr');
    expect(result.diagnostics.map((d) => d.code)).toEqual(['BRG2106']);
  });

  it('mixed types are not folded — `1 == "1"` means different things in different languages', () => {
    const program = Program.of([
      widget(binary('e', '==', lit('l', 1), lit('r', '1', 'String'), 'bool')),
    ]);

    expect(binding(fold(program).program)['kind']).toBe('bind.Expr');
  });

  it('a null literal is not folded into a bind.Const — the schema has no room for it', () => {
    // `bind.Const.value` is required, and canonical JSON omits nulls (§A15), so `value: null` and *no
    // value* are the same bytes. That is ISSUE-14, and folding here would produce a node the schema
    // rejects (BRG1204).
    const nullLit = { id: 'l', kind: 'logic.Lit', span, type: { name: 'Null' } };
    const program = Program.of([widget(nullLit)]);

    expect(fold(program).program).toBe(program);
  });
});

describe('N6 is deterministic and idempotent', () => {
  const source = () => Program.of([widget(binary('e', '+', lit('l', 8), lit('r', 4)))]);

  it('the same input folds to the same bytes, every run', () => {
    expect(fold(source()).program.toNdjson()).toBe(fold(source()).program.toNdjson());
  });

  it('running N6 twice is a fixed point', () => {
    const once = fold(source());
    const twice = fold(once.program);

    expect(twice.program.toNdjson()).toBe(once.program.toNdjson());
    expect(twice.manifest.passes[0]!.changed).toBe(false);
  });

  it('a program with nothing to fold is returned unchanged — the SAME object', () => {
    const program = Program.of([widget(ref('r', '_count', 'sig1'))]);

    expect(fold(program).program).toBe(program);
  });
});
