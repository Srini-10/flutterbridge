// `TypeRef` → TypeScript.
//
// Shared by the component emitter (constructor params) and the store emitter (action params, Spec v2.5
// §A18). It was private to the component emitter until actions gained parameters and needed the same answer —
// and two functions answering "what is `int` in TypeScript" would eventually answer differently.

import type { NodeId } from '@flutterbridge/uir';

import { GeneratorDiagnosticCode } from '../diagnostics/codes.js';
import { typeArgumentsOf } from './collections.js';
import { kitPackageClass } from './package_kit.js';
import { isFrameworkLibrary } from './runtime.js';

/** A `TypeRef`, loosely typed: nested values are not `AnyUirNode`. */
type Node = Record<string, unknown>;

/**
 * Dart's primitives, and nothing else.
 *
 * A user type maps to `unknown` rather than to an invented interface. Emitting `Item` would reference a type
 * this generator has not produced — M3-B does not emit `logic.ClassDecl` — and the file would not compile.
 * `unknown` compiles, and is true: the generator genuinely does not know what an `Item` is.
 *
 * `dynamic` and `Object` are `unknown` rather than `any` deliberately. `any` would let the emitted code do
 * anything with a value whose type the program declined to state, and the first thing it would do is compile
 * a mistake.
 */
const PRIMITIVES: Readonly<Record<string, string>> = {
  int: 'number',
  double: 'number',
  num: 'number',
  String: 'string',
  bool: 'boolean',
  void: 'void',
  dynamic: 'unknown',
  Object: 'unknown',
};

/**
 * `dart:core`/`dart:async` value types the runtime kit provides, usable as a **type position** — the
 * sibling of `runtime.ts`'s own `SDK_VALUE_TYPES` (M4-H), which answers the identical question for a
 * *construction* (`logic.New`). Kept separate rather than imported, so this file does not need to import
 * `runtime.ts` for one constant; both are keyed `library#name` by the identical convention.
 *
 * M8-V: `Duration` is the one member — the kit already exports the class (M7-L, `Future.delayed`), and
 * `logic.New{typeName:'Duration'}` already resolves through it; only *reading* a `Duration`-typed
 * parameter/property was still `unknown`, since nothing before this called `typeTextOf` with a way to
 * register the import a resolved reference needs.
 */
const SDK_VALUE_TYPE_NAMES: ReadonlyMap<string, string> = new Map([
  ['dart:core#Duration', 'Duration'],
  // Runtime classes with Dart's member names (M12, ADR-0066).
  ['dart:core#DateTime', 'DartDateTime'],
  ['dart:async#Timer', 'DartTimer'],
  ['dart:core#StringBuffer', 'DartStringBuffer'],
  // The tap details a gesture callback receives, and the `Offset` they carry (ADR-0070): read as `d.localPosition.dx`.
  ['package:flutter/src/gestures/tap.dart#TapDownDetails', 'TapDownDetails'],
  ['package:flutter/src/gestures/tap.dart#TapUpDetails', 'TapUpDetails'],
  ['dart:ui#Offset', 'Offset'],
  ['dart:ui#Color', 'Color'],
  // Imperative field/focus controllers whose classes are exported by `@flutterbridge/runtime-react` (`input.ts`).
  ['package:flutter/src/widgets/editable_text.dart#TextEditingController', 'TextEditingController'],
  ['package:flutter/material.dart#TextEditingController', 'TextEditingController'],
  ['package:flutter/src/widgets/focus_manager.dart#FocusNode', 'FocusNode'],
  ['package:flutter/material.dart#FocusNode', 'FocusNode'],
  ['package:flutter/src/widgets/raw_menu_anchor.dart#MenuController', 'MenuController'],
  ['package:flutter/src/material/menu_anchor.dart#MenuController', 'MenuController'],
  ['package:flutter/material.dart#MenuController', 'MenuController'],
  ['package:flutter/src/material/search_anchor.dart#SearchController', 'SearchController'],
  ['package:flutter/material.dart#SearchController', 'SearchController'],
  ['package:flutter/src/services/text_input.dart#TextEditingValue', 'TextEditingValue'],
  ['package:flutter/material.dart#TextEditingValue', 'TextEditingValue'],
  ['package:flutter/src/services/text_editing.dart#TextSelection', 'TextSelection'],
  ['package:flutter/material.dart#TextSelection', 'TextSelection'],
  ['dart:ui#Brightness', 'Brightness'],
  ['package:flutter/src/material/app.dart#ThemeMode', 'ThemeMode'],
  ['package:flutter/material.dart#ThemeMode', 'ThemeMode'],
  ['package:flutter/src/material/theme_data.dart#ThemeData', 'ThemeData'],
  ['package:flutter/material.dart#ThemeData', 'ThemeData'],
  ['package:flutter/src/material/color_scheme.dart#ColorScheme', 'ColorScheme'],
  ['package:flutter/material.dart#ColorScheme', 'ColorScheme'],
  ['package:flutter/src/material/text_theme.dart#TextTheme', 'TextTheme'],
  ['package:flutter/material.dart#TextTheme', 'TextTheme'],
  ['package:flutter/src/painting/text_style.dart#TextStyle', 'TextStyle'],
  ['package:flutter/material.dart#TextStyle', 'TextStyle'],
]);

const FRAMEWORK_CONTROLLER_AND_THEME_TYPES: ReadonlySet<string> = new Set([
  'TapDownDetails',
  'TapUpDetails',
  'TextEditingController',
  'FocusNode',
  'MenuController',
  'SearchController',
  'TextEditingValue',
  'TextSelection',
  'ThemeMode',
  'ThemeData',
  'ColorScheme',
  'TextTheme',
  'TextStyle',
  'AsyncSnapshot',
  'ConnectionState',
]);

/**
 * The TypeScript type for a `TypeRef`.
 *
 * @param type - the `TypeRef`, or `undefined`.
 * @param use - registers an import for a kit-provided SDK value type (M8-V) and returns the local name to
 *   write; omitted by a caller with no module to import into, in which case a kit-provided type falls
 *   back to `unknown` exactly as before — never a bare, unimported reference.
 * @param classOf - resolves a `TypeRef.target` (ADR-0034) to the local name of a project-class type this
 *   generator already emitted (registering a type-only import if it lives in a different module),
 *   or `undefined` if that class was excluded from the emittable subset (private, inherited, or a
 *   caller with no class registry at all) — in which case this falls through to `unknown`, exactly as
 *   before ADR-0034. Checked *before* `PRIMITIVES`/kit lookup: a `target` is only ever present on a
 *   `TypeRef` this ADR itself attached (never on a primitive's), so there is no ordering hazard.
 * @returns the type text. `unknown` for anything not primitive, not kit-provided, and not an emitted
 *   project class.
 */
/** The type parameters of the generic class being emitted (`$Res`): a type naming one is that TypeScript type parameter, not `unknown`. */
export const typeParamScope = new Set<string>();

export function typeTextOf(
  type: Node | undefined,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  plainEnums?: ReadonlySet<string>,
): string {
  const declared = typeof type?.['name'] === 'string' ? type['name'] : 'unknown';
  const nullable = type?.['nullable'] === true;
  const bare = declared.endsWith('?') ? declared.slice(0, -1) : declared;
  if (typeParamScope.has(bare)) return nullable ? `${bare} | null` : bare;

  const target = type?.['target'];
  if (classOf !== undefined && typeof target === 'string') {
    const resolved = classOf(target as NodeId);
    if (resolved !== undefined) {
      const typeArguments = Array.isArray(type?.['typeArguments']) ? (type['typeArguments'] as Node[]) : [];
      const applied = typeArguments.length === 0 ? resolved : `${resolved}<${typeArguments.map((a) => typeTextOf(a, use, classOf, plainEnums)).join(', ')}>`;
      return nullable ? `${applied} | null` : applied;
    }
  }

  // The `?` is stripped before the lookup, and that is not cosmetic. A `TypeRef.name` is the analyzer's
  // `getDisplayString()`, which spells a nullable type `bool?` — *and* the ref sets `nullable: true`
  // separately, so the suffix is a second statement of the same fact. Looking `bool?` up in a table keyed by
  // `bool` missed, so **every nullable primitive became `unknown`**: a `bool?` parameter emitted as
  // `unknown | null`, and `value ?? false` then had type `{}`, which does not assign to `boolean`.
  //
  // It went unseen until M4-F because nullable primitives only reach here as *parameters*, and no fixture had
  // a callback taking one until a form did — `onChanged: (bool? value)` is Flutter's own signature for a
  // tristate checkbox.
  const name = declared.endsWith('?') ? declared.slice(0, -1) : declared;

  // A `dart:core`/`dart:async` value type the kit exports (M8-V) — checked by the type's own resolved
  // **library**, the identical test `runtime.ts`'s `isKitProvided` already uses for a construction, never
  // by the bare name alone: a project-defined class also named `Duration` resolves to the project's own
  // package URI, never `dart:core`, confirmed directly against real Continuum evidence (no such class
  // exists there, but the check does not rely on that — it is sound regardless).
  const library = type?.['library'];
  // A class of a package the kit mirrors (`Dio`, `Response<T>`, `DioException`) or generic Flutter kit type (`DropdownMenuEntry<T>`).
  const bareName = name.split('<')[0] ?? name;
  const kitName =
    kitPackageClass(library, name) ??
    (bareName === 'DropdownMenuEntry' && (library === undefined || isFrameworkLibrary(library))
      ? 'DropdownMenuEntry'
      : undefined);
  if (use !== undefined && kitName !== undefined) {
    const base = use(kitName);
    // The structured array (a class's own `superclass` field carries one even though it, itself, is external —
    // `includeExternalTypeArguments`, `raw_node_emitter.dart`) resolves a *project*-class argument correctly, via
    // its own `target`; re-parsing the outer type's display *name* (`typeArgumentsOf`) cannot; a bare re-parsed
    // name carries no `target`/`library` of its own, so a project class used as a kit generic's own argument
    // (`StateNotifierProvider<CounterController, int>`) fell all the way through to this function's final
    // `unknown` fallback. Preferred when present; the text fallback still covers every other kit-generic site
    // (a field/parameter/return type), where the analyzer does not populate the array (by design — see that
    // parameter's own doc) and the argument is a kit/SDK type the text form already resolves correctly.
    const structuredArgs = Array.isArray(type?.['typeArguments']) ? (type?.['typeArguments'] as Node[]) : undefined;
    const arguments_ =
      structuredArgs !== undefined
        ? structuredArgs.map((argument) => typeTextOf(argument, use, classOf, plainEnums))
        : typeArgumentsOf(name).map((argument) => typeTextOf({ name: argument, nullable: argument.endsWith('?') }, use, classOf, plainEnums));
    // Composing an unresolvable argument into `StateNotifierProvider<unknown, number>` would be a type the kit
    // class's own bound (`N extends StateNotifier<S>`) rejects — not merely imprecise, wrong — so the *whole*
    // type is `unknown` instead: the field-declaration call site already omits the annotation for exactly that
    // text and lets `tsc`'s own constructor-argument inference supply the real one, which it can, from the
    // initializer this annotation would only get in the way of.
    if (arguments_.includes('unknown')) {
      if (kitName === 'DropdownMenuEntry') return nullable ? `${base} | null` : base;
      return nullable ? 'unknown | null' : 'unknown';
    }
    const applied = arguments_.length === 0 ? base : `${base}<${arguments_.join(', ')}>`;
    return nullable ? `${applied} | null` : applied;
  }
  if (
    use !== undefined &&
    typeof library === 'string' &&
    (SDK_VALUE_TYPE_NAMES.has(`${library}#${name}`) ||
      (isFrameworkLibrary(library) && FRAMEWORK_CONTROLLER_AND_THEME_TYPES.has(name)))
  ) {
    const base = use(SDK_VALUE_TYPE_NAMES.get(`${library}#${name}`) ?? name);
    return nullable ? `${base} | null` : base;
  }

  // A `dart:core` collection, spelled with its element types (ADR-0051). Until M11 every `List<T>`, `Set<T>` and
  // `Map<K, V>` was `unknown`, so a signal holding one was typed by inference alone — `signal([])` is `never[]` — and a
  // parameter of one could be read but not used.
  const record = recordTypeText(name, use, classOf, plainEnums);
  if (record !== undefined) return nullable ? `${record} | null` : record;

  const collection = collectionTypeText(type, name, use, classOf, plainEnums);
  if (collection !== undefined) return nullable ? `${collection} | null` : collection;

  // A function type — `void Function()` (what `VoidCallback` displays as), `int Function(int, String)`. Until M11 every
  // one was `unknown`, so a component that *called* a callback prop (`onChanged()`) was a `tsc` error. Positional
  // parameters only: an optional or named parameter list is left `unknown` rather than approximated.
  const fn = functionTypeText(name, use, classOf, plainEnums);
  if (fn !== undefined) return nullable ? `(${fn}) | null` : fn;

  // `Future<T>` is a `Promise<T>` and `FutureOr<T>` is `T | Promise<T>` (an async callback's result was `unknown`, and awaiting it gave `unknown`).
  const future = /^(Future|FutureOr)<(.*)>$/s.exec(name);
  if (future !== null && (library === undefined || library === 'dart:async')) {
    const inner = typeTextOf({ name: future[2] as string, nullable: (future[2] as string).endsWith('?') }, use, classOf, plainEnums);
    const text = future[1] === 'Future' ? `Promise<${inner}>` : `(${inner} | Promise<${inner}>)`;
    return nullable ? `${text} | null` : text;
  }

  // `Stream<T>` is an `AsyncIterable<T>`.
  const stream = /^Stream<(.*)>$/s.exec(name);
  if (stream !== null && (library === undefined || library === 'dart:async')) {
    const inner = typeTextOf({ name: stream[1] as string, nullable: (stream[1] as string).endsWith('?') }, use, classOf, plainEnums);
    const text = `AsyncIterable<${inner}>`;
    return nullable ? `${text} | null` : text;
  }
  if (name === 'Stream' && (library === undefined || library === 'dart:async')) {
    return nullable ? 'AsyncIterable<unknown> | null' : 'AsyncIterable<unknown>';
  }

  // A `Widget` is a React node here (ADR-0062): a widget built in a statement-bodied `build` and held in a local or a list.
  if (name === 'Widget' && (library === undefined || isFrameworkLibrary(library))) {
    return nullable ? "import('react').ReactNode | null" : "import('react').ReactNode";
  }

  // A plain `logic.EnumDecl` lowers its values to bare string literals (`'day'`), so its TypeScript type is `string`.
  const isPlainEnum =
    plainEnums?.has(name) === true &&
    (library === undefined || (!String(library).startsWith('dart:') && !isFrameworkLibrary(library)));
  const base = PRIMITIVES[name] ?? (isPlainEnum ? 'string' : 'unknown');
  // Dart's nullable `int?` is `number | null`, not `number | undefined`: Dart has one absent value and it is
  // `null`, and a Dart `null` crossing into JavaScript is still `null`.
  return nullable ? `${base} | null` : base;
}

/** `(int, String)` → `{ readonly $1: number; readonly $2: string }`; `({int id})` → `{ readonly id: number }`; `undefined` for a non-record. */
function recordTypeText(
  name: string,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  plainEnums?: ReadonlySet<string>,
): string | undefined {
  if (!name.startsWith('(') || !name.endsWith(')')) return undefined;
  const inner = name.slice(1, -1);
  const named = /\{(.*)\}\s*$/s.exec(inner);
  const positionalText = named === null ? inner : inner.slice(0, named.index).replace(/,\s*$/, '');
  const fields: string[] = [];
  splitTopLevel(positionalText).forEach((part, i) => {
    fields.push(`readonly $${i + 1}: ${typeTextOf({ name: part, nullable: part.endsWith('?') }, use, classOf, plainEnums)}`);
  });
  if (named !== null) {
    for (const part of splitTopLevel(named[1] as string)) {
      const at = part.lastIndexOf(' ');
      const type = part.slice(0, at).trim();
      const field = part.slice(at + 1).trim();
      fields.push(`readonly ${field}: ${typeTextOf({ name: type, nullable: type.endsWith('?') }, use, classOf, plainEnums)}`);
    }
  }
  return `{ ${fields.join('; ')} }`;
}

/** Splits `text` on the commas that are not inside `<>`, `()`, `{}` or `[]`. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '<' || c === '(' || c === '{' || c === '[') depth++;
    else if (c === '>' || c === ')' || c === '}' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== '') parts.push(last);
  return parts;
}

/** `int Function(int, String)` → `(p0: number, p1: string) => number`; `undefined` when `name` is not a plain function type. */
function functionTypeText(
  name: string,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  plainEnums?: ReadonlySet<string>,
): string | undefined {
  const marker = name.indexOf(' Function(');
  if (marker <= 0 || !name.endsWith(')')) return undefined;
  const returnType = name.slice(0, marker);
  const inner = name.slice(marker + ' Function('.length, -1);
  if (returnType.includes('Function') || /[{[]/.test(inner) || inner.includes('Function')) return undefined;
  const params = splitTopLevel(inner).map((p, i) => {
    const typed = typeTextOf({ name: p, nullable: p.endsWith('?') }, use, classOf, plainEnums);
    // A parameter type this generator cannot name is `any`, not `unknown`: a callback `(x: Dto) => …` is assignable to `(p0: any) => …` and not to `(p0: unknown) => …`.
    return `p${i}: ${typed === 'unknown' ? 'any' : typed}`;
  });
  const result = typeTextOf({ name: returnType, nullable: returnType.endsWith('?') }, use, classOf, plainEnums);
  return `(${params.join(', ')}) => ${result}`;
}

/** `List<int>` → `number[]`, `Set<String>` → `Set<string>`, `Map<String, int>` → `Map<string, number>`; else `undefined`. */
function collectionTypeText(
  type: Node | undefined,
  name: string,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  plainEnums?: ReadonlySet<string>,
): string | undefined {
  const library = type?.['library'];
  if (library !== undefined && library !== 'dart:core') return undefined;
  const base = name.split('<')[0];
  if (base !== 'List' && base !== 'Set' && base !== 'Map' && base !== 'Iterable') return undefined;
  const structuredArgs = Array.isArray(type?.['typeArguments']) ? (type?.['typeArguments'] as Node[]) : undefined;
  const args =
    structuredArgs !== undefined
      ? structuredArgs.map((argument) => typeTextOf(argument, use, classOf, plainEnums))
      : typeArgumentsOf(name).map((argument) => typeTextOf({ name: argument, nullable: argument.endsWith('?') }, use, classOf, plainEnums));
  const need = base === 'Map' ? 2 : 1;
  const filled = args.length === need ? args : Array.from({ length: need }, () => 'unknown');
  const element = filled[0] as string;
  if (base === 'Set') return `Set<${element}>`;
  if (base === 'Map') return `Map<${element}, ${filled[1] as string}>`;
  return element.includes(' | ') ? `(${element})[]` : `${element}[]`;
}

/**
 * The explicit type argument a signal needs — `<number[]>`, `<number | null>` — or `undefined` when inference is right.
 *
 * A signal holding a collection, or a nullable, is where TypeScript's inference from the initial value is *wrong*:
 * `signal([])` is `never[]` (nothing can be added), and `signal(null)` is `null` (nothing can be assigned). Both were
 * loud `tsc` failures, and are why `List<int> _items = []` and `int? _n;` did not build (ADR-0051).
 *
 * @param type - the signal's `TypeRef`.
 * @param use - forwarded to {@link typeTextOf}.
 * @param classOf - forwarded to {@link typeTextOf}.
 * @returns the text to put between `<` and `>`, or `undefined`.
 */
export function signalTypeArgumentOf(
  type: Node | undefined,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  plainEnums?: ReadonlySet<string>,
): string | undefined {
  const declared = typeof type?.['name'] === 'string' ? type['name'] : '';
  const nullable = type?.['nullable'] === true || declared.endsWith('?');
  const base = declared.replace(/\?$/, '').split('<')[0];
  const collection = base === 'List' || base === 'Set' || base === 'Map' || base === 'Iterable';
  if (!nullable && !collection) return undefined;
  const text = typeTextOf(type, use, classOf, plainEnums);
  return text === 'unknown' ? undefined : text;
}

/**
 * A parameter list, as TypeScript.
 *
 * Positional order is the source's, and is the call site's contract — see the store emitter.
 *
 * @param params - the `ParamDecl`s, in order.
 * @param identifier - how to make a name safe.
 * @param use - forwarded to `typeTextOf` (M8-V) — a kit-provided parameter type (`Duration`) needs an
 *   import, and this is the one place a param list's own caller can supply one.
 * @param classOf - forwarded to `typeTextOf` (ADR-0034) — a project-class-typed parameter needs the
 *   same registry lookup a return type or a component prop already gets.
 * @param defaultValueOf - (M10-E) renders a parameter's own `defaultValue` subtree (a compile-time-constant
 *   expression, Dart's own rule) as TypeScript source text — each caller supplies its own `emitExpression`
 *   bound to its own scope, exactly as `use`/`classOf` already do for a parameter's own type. Omitted by a
 *   caller that has not (yet) opted in; such a caller's own optional-with-default parameters continue to
 *   render as a plain required parameter with no default clause, exactly as before M10-E.
 * @returns the text between the parentheses.
 */
export function paramListOf(
  params: readonly Node[],
  identifier: (raw: string) => string,
  use?: (name: string) => string,
  classOf?: (target: NodeId) => string | undefined,
  defaultValueOf?: (param: Node) => string,
  plainEnums?: ReadonlySet<string>,
): string {
  return params
    .map((param) => {
      const name = identifier(String(param['name'] ?? '_'));
      const defaultNode = param['defaultValue'] as Node | undefined;
      // A *named* parameter is not modelled: Dart's `foo({required int id})` is called `foo(id: 1)`,
      // which has no positional equivalent, and the store emitter reports it rather than quietly turning
      // it into a positional one at a position the caller would have to guess (M10-E non-goal, unchanged).
      //
      // An optional parameter with NO default (`param['required'] === false`, `defaultNode === undefined`)
      // is Dart's own `[int? bonus]` shape — TypeScript's own `?` marker (omitted becomes `undefined`).
      // An optional parameter WITH a default (`defaultNode !== undefined`) renders a genuine TypeScript
      // default clause instead (M10-E, ADR-0043 §8) — TypeScript's own native mechanism for "omit this
      // trailing argument, the parameter takes its declared value," the truthful representation of Dart's
      // own identical rule; `?` is not also needed (a default clause already makes the parameter optional
      // at every call site).
      // A *named* parameter is positional in TypeScript, in declaration order (ADR-0055's calling convention); one that may be omitted
      // and has no default is `null` — Dart's absent value.
      const namedOptional = param['named'] === true && param['required'] !== true && defaultNode === undefined;
      const optional = param['required'] === false && defaultNode === undefined ? '?' : '';
      const defaultText = defaultNode !== undefined ? defaultValueOf?.(param) : undefined;
      const defaultClause = defaultText === undefined ? '' : ` = ${defaultText}`;
      const paramType = typeTextOf(param['type'] as Node | undefined, use, classOf, plainEnums);
      if (namedOptional) return `${name}: ${paramType} = null as unknown as ${paramType}`;
      return `${name}${optional}: ${paramType}${defaultClause}`;
    })
    .join(', ');
}

/**
 * Refuses Dart named parameters — shared by the store emitter (action params) and the top-level function
 * emitter (ADR-29, M8-U), the same reason `paramListOf`/`typeTextOf` are shared.
 *
 * `toggle({required int id})` is called `toggle(id: 1)`. TypeScript has no named arguments: the honest
 * lowering is an options object, and which shape that object has is a decision — one that changes every call
 * site and that no evidence in the corpus yet supports. Emitting them as positional would compile and would
 * silently reorder arguments at any call site that passed them out of declaration order.
 *
 * @param subject - what to call the thing that has them in the diagnostic — `'action'` or `'function'`.
 * @param report - the scope's own `report`, bound; kept minimal (not the whole `EmitScope`) so this needs
 *   no import of `expression.ts`'s own type here.
 */
export function refuseNamedParams(
  params: readonly Node[],
  id: string,
  subject: string,
  report: (code: string, severity: 'error' | 'warning' | 'info', message: string, nodeId?: string) => void,
): boolean {
  const named = params.filter((param) => param['named'] === true).map((param) => String(param['name']));
  if (named.length === 0) return false;
  report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `this ${subject} takes the named parameter(s) ${named.map((n) => `\`${n}\``).join(', ')}. TypeScript has ` +
      `no named arguments, and lowering them to positional ones would silently reorder any call that passed ` +
      `them out of declaration order.`,
    id,
  );
  return true;
}
