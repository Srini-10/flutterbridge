// The expression emitter — `logic.*` Expr → TypeScript.
//
// ## This is where Dart stops being Dart
//
// ADR-19 draws the line the whole platform rests on: **structure is data, behaviour is closures**. The
// runtime kit never interprets `logic.*`, because interpreting it would mean shipping Dart's evaluation
// semantics to the browser and re-implementing them in every future kit. So the semantics get resolved
// exactly once — here, at compile time, into real TypeScript.
//
// That makes this file the one place in the React target where Dart and JavaScript disagree about what an
// operator *means*, and where getting it wrong is silent. The schema's own doc comments record the traps, and
// they are not hypothetical: `logic.Assign`'s documentation says `truncatingDivideAssign` needs
// `Math.trunc(a / b)`, and that *"Dart's modulo is always non-negative for a positive divisor; JavaScript's
// `%` is not"*. `-7 % 3` is `2` in Dart and `-1` in JavaScript. A generator that emits `%` for `%` produces
// an application that computes the wrong number, on some inputs, forever.
//
// ## Why a visitor and not a switch on `kind` scattered about
//
// Every `Expr` variant is handled in one place, so "did we handle `logic.Cast`?" is answerable by reading one
// function. The default branch reports `BRG3002` rather than falling through to something plausible: an
// expression the generator cannot lower is an expression whose value it would have to invent.

import type { AnyUirNode, Expr, NodeId } from '@flutterbridge/uir';

import { GeneratorDiagnosticCode } from '../diagnostics/codes.js';
import { identifierOf, type ModuleBuilder } from './module.js';
import { importSpecifierFor, type OverrideTable } from './overrides.js';
import { RUNTIME_MODULE as RUNTIME, isFrameworkLibrary, isKitProvided } from './runtime.js';
import {
  collectionKindOf,
  lowerCollectionMethod,
  lowerCollectionProperty,
  lowerIndexWrite,
  typeArgumentsOf,
  unsupportedCollectionMethod,
  type CollectionDeps,
} from './collections.js';
import {
  callArguments,
  constructorOf,
  ctorFactoryName,
  findMember,
  OPERATOR_NAMES,
  targetOfType,
} from './dart_classes.js';
import {
  lowerNumericProperty,
  lowerStringMethod,
  lowerStringProperty,
  unsupportedNumericProperty,
  unsupportedStringMember,
  type SdkDeps,
} from './sdk_members.js';
import { functionFailures } from './failures.js';
import { packageRefusal, unsupportedPackageOf, type PackageModel } from './packages.js';
import { kitPackageClass, kitSuperclassMembers } from './package_kit.js';
import { RIVERPOD_VALUE_CLASS, isRiverpodFamilyValue, riverpodBuilderShapeOf, type RiverpodBuilderShape } from './riverpod_family.js';
import { typeTextOf } from './types.js';
import { OWNER_LABEL, missingCapabilityOf, opaqueDetailOf, opaqueReasonSuffix } from './unsupported.js';


/** What an expression needs in order to be lowered. */
export interface EmitScope {
  /** The file being written. */
  readonly module: ModuleBuilder;
  /** Component parameter types, keyed by parameter name (e.g. to tell `Stream<T>` from `Future<T>`). */
  readonly paramTypes?: ReadonlyMap<string, Node>;
  /** The identifier the enclosing `catch` clause binds — what `rethrow` throws again. Set by the statement emitter while it lowers a catch body. */
  catchBinding?: string | undefined;
  /** Inside an extension member: what `this` is called (`$this`) — a real parameter, so a `null`/primitive receiver is not coerced (ADR-0068). */
  thisAs?: string | undefined;
  /** Reports a finding. */
  report(code: string, severity: 'error' | 'warning' | 'info', message: string, nodeId?: string): void;
  /**
   * The identifier of the component's router, when its tree performs a navigation (ADR-0025 D2).
   *
   * `useRouter()` is a **hook**, so it cannot be called at the navigation site — the corpus writes
   * navigation as `onPressed: () => Navigator.pop(context)`, and a hook inside a callback is a
   * rules-of-hooks violation React throws on at runtime rather than one `tsc` catches. It is hoisted to
   * the component body exactly as `useSignal` is, and the call site reads this name.
   *
   * Absent when the component navigates nowhere, so such a component declares no router and imports
   * nothing for one — the emitted file says what the component actually does.
   */
  readonly routerLocal?: string;
  /**
   * The identifier of this component's `useSnackbarHost()`, when its tree (or an action it references)
   * calls a recognized `ScaffoldMessenger`-family method (ADR-0030) — hoisted for the same rules-of-hooks
   * reason {@link routerLocal} is: the call is almost always inside a callback (`onPressed: () {
   * ScaffoldMessenger.of(context).showSnackBar(...); }`), and `useSnackbarHost()` is a hook.
   *
   * Absent when the component presents no snack bar, so such a component declares no hook and imports
   * nothing for one.
   */
  readonly snackbarHostLocal?: string;
  /** Local `final bar = SnackBar(...)` initializers in scope for `showSnackBar(bar)` (ADR-0030 extension). */
  readonly localSnackBars?: ReadonlyMap<string, Node>;
  /**
   * Whether this program constructs a `ScaffoldMessenger` widget anywhere (ADR-0030 §10) — computed once,
   * program-wide, in `pipeline.ts`'s `rootScope`. `true` makes every recognized `ScaffoldMessenger`-family
   * call refuse: a nested messenger is an observably distinct Flutter scope this decision does not model,
   * and the analyzer has no structural way to tell which particular call site it affects (reduction-ladder
   * rung G14), so the refusal is whole-program rather than an unsound guess at which calls are "near" it.
   */
  readonly hasNestedScaffoldMessenger?: boolean;
  /**
   * The identifier of the component's `useMounted()` ref, when its tree reads `logic.Intrinsic`
   * (ADR-0026) — `mounted` or `context.mounted`, however many times.
   *
   * `useMounted()` is a hook, hoisted to the component body for the same rules-of-hooks reason
   * {@link routerLocal} is: the read is often inside a callback (`onPressed: () async { if (!mounted)
   * return; ... }`), and a hook at that call site would be a runtime violation `tsc` does not catch.
   *
   * Absent when the component reads no intrinsic, so such a component imports nothing for one.
   */
  readonly mountedLocal?: string;
  /**
   * The `DialogHostHandle` ref local for the `app.RouteTransition` (an inline route-overlay destination,
   * M9-D) named by `id`, if the component reaches one.
   *
   * A lookup by transition id, not a bare local like {@link routerLocal} — a component may reach more
   * than one inline destination (two different `showDialog` calls), and each needs its own ref. Declared
   * and rendered together in `component.ts`'s own `declareDialogHosts`, for the identical
   * rules-of-hooks/one-name-answers-every-read reason `routerLocal` is.
   */
  dialogRefFor?(id: NodeId): string | undefined;
  /** Hoisted `useTheme()` local in a component body for `Theme.of(context)` (Task 4). */
  readonly themeLocal?: string;
  /**
   * Renders [node] — a `ui.Element` — as JSX, for a widget reached *outside* the ordinary component
   * render tree (ADR-0030): a `SnackBar`'s own `content:` argument, extracted through the real
   * widget-tree extractor the same way M9-D's inline dialog destinations already are (`component.ts`'s
   * own `emitUiNode`, which this forwards to).
   *
   * A method taking the *caller's own* `scope` back as an explicit argument, rather than a closure that
   * captures one at wiring time, because `module` is replaced per component/file (`{ ...scope, module
   * }`, `pipeline.ts`) — a closure fixed at root-scope construction would forward stale imports to the
   * wrong file. `expression.ts` cannot import `emitUiNode` directly (`component.ts` imports
   * `expression.ts`, not the reverse), so this is wired once, in `pipeline.ts`'s `rootScope`, as a bare
   * forwarding call — the same import-direction reason {@link dialogRefFor}'s own sibling hooks on the
   * Dart side of this decision are functions rather than fields.
   *
   * Absent when the hook is unwired (a unit test of this emitter alone).
   */
  renderWidget?(node: Node, depth: number, scope: EmitScope): string;
  /**
   * The hoisted `useWatch(...)` local for a `ref.watch(...)` `logic.MethodCall`, by that call's own id — the
   * Riverpod sibling of {@link signalRead}, populated by `component.ts`'s `declareRiverpodWatches` (ADR-0048,
   * extended to Riverpod's own `ref`). `undefined` for a call that was not (or could not be) hoisted.
   */
  riverpodWatchLocal?(id: NodeId): string | undefined;
  /**
   * Whether a `ref.listen(...)` `logic.MethodCall`, by its own id, was hoisted to a `useListen(...)` at the
   * top of the component (`declareRiverpodListens`) — its own occurrence then reads as `undefined` (its
   * subscription already runs as the hoisted hook), and `statement.ts`'s `logic.ExprStmt` case uses this to
   * skip emitting its bare-statement position entirely.
   */
  isHoistedRiverpodListen?(id: NodeId): boolean;
  /**
   * Whether a `ref.watch`/`ref.listen` `logic.MethodCall`, by its own id, was already reported as
   * unhoistable by `declareRiverpodWatches`/`declareRiverpodListens` — so `expression.ts`'s own fallback
   * refusal does not report the identical call a second time.
   */
  isRiverpodHoistRefused?(id: NodeId): boolean;
  /** User-authored overrides discovered in `bridge/overrides/`. */
  readonly overrides?: OverrideTable;
  /** Opt-in preview mode (Decision D3, ADR-0079): emit placeholders instead of failing the build. */
  readonly preview?: boolean;
  /**
   * The local expression that reads a signal declared by `id`, if one is in scope.
   *
   * A `logic.Ref` whose target is a `sig.Signal` must become `count.get()`, not `count` — the signal is an
   * object, and emitting the object where its value belongs produces `[object Object]` on screen. The
   * component and store emitters populate this; the expression emitter only asks.
   */
  signalRead(id: NodeId): string | undefined;
  /**
   * The identifier of the signal *object* declared by `id`, if one is in scope.
   *
   * Distinct from {@link signalRead}, which is the expression that reads its **value** — and in render
   * position that is a subscribed local rather than anything derived from this name. Writing needs the
   * object (`count.set(…)`, `count.peek()`); rendering needs the value.
   *
   * This exists because the two were previously recovered from one string: `signalName` took
   * `signalRead(id)` and stripped a trailing `.get()`. That worked only while every read had that exact
   * shape, and it silently produced the wrong identifier the moment one did not.
   */
  signalLocal(id: NodeId): string | undefined;
  /** The local name a declaration was bound to, if it is in scope (a param, a local, a lifted action). */
  localName(id: NodeId): string | undefined;
  /**
   * Whether `id` is a member (`signals`/`derived`/`actions`) of some `app.Store` in the program.
   *
   * A component's own emitter has no working path to consume a store member it was not already
   * wired to — `useStore(...)` is not yet established for an arbitrary component (M7-E3 finding).
   * This exists so a caller can refuse an unreachable store reference explicitly, through the same
   * "not declared in this program" diagnostic an ordinary unresolved reference already gets, rather
   * than silently emitting a bare identifier no import ever declares.
   */
  isStoreOwned(id: NodeId): boolean;
  /**
   * The parameter of this name, if one is in scope.
   *
   * A `ParamDecl` has no `id` — it is a value, not a node — so a `logic.Ref` to a parameter carries a `name`
   * and no `target`, and resolution is **by name, within the action's scope** (Spec v2.5 §A18.3). That is
   * ordinary lexical scoping and not an inference: the parameter is declared, on the action, by the source.
   *
   * It is asked *after* `target`, so a signal named `id` and a parameter named `id` resolve the way Dart
   * would — the parameter shadows nothing it should not, because a signal read carries a target and a
   * parameter read does not.
   */
  paramInScope(name: string): string | undefined;
  /**
   * The names bound to the component's **previous props** — `didUpdateWidget(oldWidget)`'s parameter (ADR-0052). A read
   * of a field off one (`oldWidget.tag`) is a read of a prop, which the emitted props object has, not of a class this
   * generator has no member model for.
   */
  readonly previousWidgets?: ReadonlySet<string>;
  /**
   * The name the *program* gives a declaration, recovered from the references to it.
   *
   * `sig.Signal` and `sig.Action` carry no `name`: they are symbol-addressed declarations (ADR-17) and the
   * symbol never reaches the document. But every `logic.Ref` that reads one carries both `target` and the
   * `name` the author wrote, so the program does state it — just not on the declaration. Without this a store
   * emits `value_d18f644e` where the source said `_favoriteIds`, which compiles and is unreviewable.
   */
  declaredName(id: NodeId): string | undefined;

  /**
   * Whether the program declares a class by this name that the generator emits.
   *
   * Always `false` today: M3-B emits no `logic.ClassDecl`, which is why a user type in a parameter position
   * lowers to `unknown`. It is a question rather than a constant so that the day class emission exists, the
   * refusal in `logic.New` lifts by itself instead of having to be found.
   */
  declaresClass(name: string): boolean;
  /** Looks a node up by id. */
  node(id: NodeId): AnyUirNode | undefined;
  /**
   * Every Material role the program's `app.Token` set resolves — by `role`, and by `name` for the tokens N10
   * derives (which set both to the same string).
   *
   * The build-time half of INV-20. A `WidgetMapping` declares the roles its component paints, and
   * `checkCapabilities` asks this set whether the program can supply them; a widget that paints a role no
   * token defines is refused (`BRG3010`) rather than emitted to throw `BRG4006` in a browser.
   *
   * Program-wide and computed once, because the token set is the same for every file.
   */
  readonly themeRoles: ReadonlySet<string>;
  /**
   * Every `app.Token` name emitted for `ThemeExtension<T>` fields (`ext.<Class>.<field>`), used to
   * lower `Theme.of(context).extension<T>()!.field` to CSS custom properties (Phase 4A-3).
   */
  readonly themeExtensionTokens?: ReadonlySet<string> | undefined;
  /**
   * Every `app.Store` member (signal, derived value, or action) reachable in the program, by id — the
   * ownership a component needs to consume one through `useStore` (M7-F).
   *
   * Built once, from exactly the name each member was actually given when its owning store was emitted
   * (`store.ts`'s `emitStore` returns these maps; nothing here recomputes a name independently, which
   * would risk a second naming rule drifting from the first). Ownership is `target`/id-derived — this
   * map is keyed by the member's own `NodeId` — never inferred from a signal's or action's human name,
   * a store name coincidence, or declaration order.
   */
  readonly storeMembers: ReadonlyMap<NodeId, StoreMemberInfo>;
  /**
   * Every `app.Store`'s own module and export name, by the store's own id — what a locally-owned
   * instance (`app.StoreInstance`, ADR-27) needs to import to call `useLocalStore(...)`, independent of
   * any particular member. Built alongside {@link storeMembers}, from the same `emitStore` call.
   */
  readonly storeExports: ReadonlyMap<NodeId, { readonly module: string; readonly export: string }>;
  /**
   * Every project-declared `ui.Component`'s own module and export name, keyed by its anchor
   * (`` `${file}#${name}` `` — the same string a `ui.Element.component`'s `library`+`name` pair
   * reconstructs) — what a reference to a *sibling* component, anywhere in an ordinary render tree,
   * needs to import and render (M8-F).
   *
   * `file` is a project-relative path for the project's own component, or a `package:<name>/…` URI for
   * one declared in a local dependency (`ProjectInfo.dependencyLibraryFiles`'s own shape, unchanged
   * all the way through) — the two can never collide, so this map needs no separate notion of package
   * ownership: the anchor string already carries it. Built once, before any component is emitted, so
   * a component processed early in the program's fixed order can still reference one processed later.
   */
  readonly componentModules: ReadonlyMap<string, { readonly module: string; readonly name: string }>;
  /**
   * The sibling of {@link componentModules}, keyed by the component's own declaration id rather than its
   * anchor string (ADR-0047) — what `WidgetRef.target` resolves against. `WidgetRef.component`'s own
   * `library`+`name` pair reconstructs an anchor that only ever matched by coincidence (a cross-package
   * reference's own anchor happens to already be library-URI-shaped; a same-project one is not — ADR-0047
   * §2) — `target` is a resolved fact, not a reconstruction, so a composed reference checks this map
   * first and falls back to the anchor lookup only for a document a pre-ADR-0047 analyzer produced.
   */
  readonly componentModulesById: ReadonlyMap<NodeId, { readonly module: string; readonly name: string }>;
  /**
   * Every reachable, self-contained project-defined top-level `logic.FunctionDecl` this program actually
   * emits, keyed by its own declaration id (ADR-29, M8-U) — what a targeted `logic.Ref` to one needs to
   * resolve to: the file it lives in (`path`, for telling a same-file call from a cross-file one), the
   * `@/`-aliased specifier a *different* file imports it by (`module`), and its own reserved local name.
   * Absent for a function this generator does not (yet) lower — async, no body, or a body that itself
   * references something unsupported — which is not a failure of this lookup; it is the honest fact that
   * lets the existing `logic.Ref` case fall through to its own, unchanged `BRG3013` refusal. Built once,
   * before any component or function is finally committed, the same way `componentModules` already is.
   */
  readonly functionModules: ReadonlyMap<NodeId, { readonly path: string; readonly module: string; readonly name: string }>;
  /**
   * Every project-class `logic.ClassDecl` this program actually emits a TypeScript type for, keyed by its
   * own declaration id (ADR-0034) — the sibling of {@link functionModules}, for `TypeRef.target` rather
   * than `Ref.target`. Absent for a class this milestone excludes from the emittable subset (private,
   * inherited, or never itself referenced as a type) — the honest fact that lets `typeTextOf` fall through
   * to `unknown`, exactly as it did before ADR-0034. Built once, before any component or function is
   * finally committed, the same way {@link functionModules} already is.
   */
  readonly classModules: ReadonlyMap<NodeId, { readonly path: string; readonly module: string; readonly name: string }>;
  /**
   * Every reachable, self-contained project-class explicit instance getter this program actually emits a
   * helper function for, keyed by the getter's own embedded `logic.FunctionDecl` id within its owning
   * `ClassDecl.methods` (ADR-0038, M9-Q) — the sibling of {@link functionModules}, for a
   * `PropertyAccess.target` naming a getter rather than a top-level function. Absent for a getter this
   * generator excludes from the emittable subset (its own body references something unsupported, its
   * owning class fails the dispatch-safe subset, or it is simply unreachable) — the honest fact that lets
   * `PropertyAccess` fall through to the pre-existing M9-J refusal, exactly as `functionModules`'s own
   * absence already does for a top-level function. Built once, alongside {@link functionModules}.
   */
  readonly getterHelpers: ReadonlyMap<NodeId, { readonly path: string; readonly module: string; readonly name: string }>;
  /**
   * Every reachable, self-contained project-class explicit instance method this program actually emits a
   * helper function for, keyed by the method's own embedded `logic.FunctionDecl` id within its owning
   * `ClassDecl.methods` (ADR-0039, M10-A) — the method-execution sibling of {@link getterHelpers}, for a
   * `MethodCall.target` naming a method rather than a getter. Absent for a method this generator excludes
   * from the emittable subset (a named/optional parameter, an unsupported body construct, an owning class
   * that fails the dispatch-safe subset, or simple unreachability). Checked only once {@link
   * projectClassMethodIds} has already confirmed `target` names a `ClassDecl`-declared method at all — see
   * that field's own doc for why a set `target` cannot, by itself, be trusted to mean that. Built once,
   * alongside {@link getterHelpers}.
   */
  readonly methodHelpers: ReadonlyMap<NodeId, { readonly path: string; readonly module: string; readonly name: string }>;
  /**
   * Every method declared on every `logic.ClassDecl` in the program (ADR-0039, M10-A) — not only the
   * reachable, eligible ones {@link methodHelpers} tracks, but the full, unconditional scan, exactly the
   * key domain `methodOwnerOf` builds in `functions.ts`. `MethodCall.target` is not a field this capability
   * owns exclusively: `_storeMemberTarget` (M7-N, ADR-27) already attaches a `target` to a locally-owned
   * store instance's own action call (`_left.add(5)`), for entirely separate, pre-existing reasons, and a
   * store's own generated shape has a real, callable method the plain `receiver.method(args)` lowering
   * already correctly reaches — refusing it would be a regression, not a closure. So the `logic.MethodCall`
   * case must check `target` is *in this set* before ever treating it as an ADR-0039 method-helper
   * reference; a `target` present but absent from this set belongs to some other capability entirely and
   * must fall through completely unchanged, exactly as it did before this milestone existed.
   */
  readonly projectClassMethodIds: ReadonlySet<NodeId>;
  /**
   * Every getter declared on every `logic.ClassDecl` in the program (ADR-0038, M10-B) — the getter
   * sibling of {@link projectClassMethodIds}, needed for the identical reason: unlike a field (which has
   * a second, independent generator-side eligibility re-check in the class's own type-interface-building
   * code), a getter has no such second safety net — the getter-helper emission loop trusts the Dart
   * extractor's own `_externalGetterTarget` gate completely. `getterHelpers.get(target)` returning
   * `undefined` is therefore ambiguous on its own (a `target` could just as easily name a FIELD, which
   * never needs a helper and correctly falls through to `receiver.field`) — checking `target` is *in this
   * set* first is what tells "this genuinely names a getter that failed to get a helper" (refuse) apart
   * from "this names a field" (fall through unchanged), found live as a real gap: a `this`-read of a
   * private/static/late field was, before this set existed, indistinguishable at this point from an
   * eligible-but-unemitted getter.
   */
  readonly projectClassGetterIds: ReadonlySet<NodeId>;
  /**
   * The ids of every `static` field declared on a project class (M12). Like a class's methods, a static field is embedded
   * on its `ClassDecl` and is not an addressable document record, so `scope.node(target)` cannot find it; this set is how a
   * `logic.Ref` to one is told apart from an unresolved name. A reachable `const`/`final` one is emitted as a module-level
   * `const` and appears in {@link functionModules}.
   */
  readonly projectStaticFieldIds: ReadonlySet<NodeId>;
  /**
   * Every *general* project class this program emits as a real class (M12, ADR-0055), by id, with the module it lives in and the
   * name it is declared under. A class here is constructed with `Class.$new(…)`, its members are read and called as members, and
   * `x is Class` is `dartIs(x, Class)`.
   */
  readonly generalClasses: ReadonlyMap<NodeId, { readonly path: string; readonly module: string; readonly name: string }>;
  /** Names of unambiguous plain `logic.EnumDecl`s (without `library`), whose values lower to `string`. */
  readonly plainEnums?: ReadonlySet<string>;
  /**
   * Set only while emitting a project-class member helper's own body (ADR-0038, M9-Q) — the receiver
   * every implicit/`this.`-qualified instance-field read inside that body must rewrite to, and the class
   * that receiver's own fields belong to (so a field embedded on a *different* class's own `ClassDecl`,
   * which should never occur, is never matched by coincidence of id). Absent everywhere else — ordinary
   * component/action/top-level-function bodies have no receiver to rewrite to, and their own
   * implicit-`this` reads (a component's own field, a store's own signal) are already resolved by their
   * own, separate, pre-existing mechanisms, untouched by this one.
   */
  readonly memberSelf?: { readonly ownerClassId: NodeId; readonly selfName: string };
  /**
   * The resolved expression for a `logic.PropertyAccess` whose `target` names a signal/derived member of
   * a *locally-owned* store instance (ADR-27) — `favorites.favoriteCount` where `favorites` is this
   * component's own `useLocalStore(...)`.
   *
   * Keyed by the `PropertyAccess` node's **own id**, not by `target`: `target` alone cannot distinguish
   * `left.count` from `right.count` when both are the same store type's `count`, since the member they
   * name is one shared declaration — the receiver is what differs, and a `PropertyAccess` node's content
   * (receiver included) already gives it a distinct id per (instance, member) pair, by construction
   * (ADR-17). Absent for an ordinary property access, or one whose `target` names an action (a tear-off
   * needs no subscription — it is called, not read).
   *
   * @param id - the `PropertyAccess` node's own id.
   * @returns the resolved expression, or `undefined` to fall through to ordinary `receiver.property` lowering.
   */
  storeAccessRead(id: NodeId): string | undefined;
}

/**
 * Where a promoted or declared `app.Store` member lives, and what a consumer outside the store calls it
 * (M7-F).
 */
export interface StoreMemberInfo {
  /** Which kind of member — a `useSignal`-subscribable read (`signal`/`derived`) or a direct call (`action`). */
  readonly kind: 'signal' | 'derived' | 'action';
  /** The `app.Store` node id this member belongs to. */
  readonly storeId: NodeId;
  /** The store's own module, to import from — e.g. `@/stores/favorites-store`. */
  readonly storeModule: string;
  /** The store's exported `defineStore` identifier — e.g. `favoritesStoreStore`. */
  readonly storeExport: string;
  /** This member's property on what the store's setup function returned — e.g. `value_d18f644e`. */
  readonly property: string;
}

/** A `logic.*` node, loosely typed: the generated union does not expose nested nodes as `AnyUirNode`. */
type Node = Record<string, unknown>;

/**
 * Whether `holder` is the class Flutter hangs `type`'s named constants off.
 *
 * Flutter's convention is a plural or `-s` holder for a singular value type: `Curves` holds `Curve`s,
 * `Colors` holds `Color`s, `Icons` holds `IconData`. Checked rather than assumed — a bare "the prefix is
 * some Flutter class" test would rewrite any Flutter-typed reference into a member access that does not
 * exist, which is the failure the narrower `prefix === typeName` check was protecting against.
 */
function isHolderOf(holder: string, type: string): boolean {
  return holder === `${type}s` || holder === `${type}es`;
}

/**
 * What an emitter returns when it has refused an expression and reported why.
 *
 * `'undefined'` is the text, and it is deliberately the same text a genuine Dart `null` lowers to: nothing is
 * emitted from a refused program (the pipeline discards every file once an `error` is reported), so this
 * value never reaches a file. Naming it makes "did this sub-expression refuse?" a check a caller can make,
 * which is what stops one refusal becoming one diagnostic per argument.
 */
export const REFUSED = 'undefined';

/**
 * Whether `type` is `dart:core`'s own `Duration`, `int`, `double`, or `num` — checked by the type's own
 * **resolved library**, never by its bare name (M8-V). A project-defined class also named `Duration`
 * resolves to the project's own package URI, never `dart:core`; confirmed directly against real
 * Continuum evidence (no such class exists there) and against a dedicated negative-control fixture
 * (`numeric_sdk_recognition.test.ts`) — the check does not rely on either,
 * it is sound by construction, the identical test `runtime.ts`'s `isKitProvided` and `types.ts`'s
 * `typeTextOf` already use for the same reason.
 */
function sdkTypeOf(type: Node | undefined): string | undefined {
  const library = type?.['library'];
  const rawName = type?.['name'];
  if (typeof library !== 'string' || library !== 'dart:core' || typeof rawName !== 'string') return undefined;
  return rawName.endsWith('?') ? rawName.slice(0, -1) : rawName;
}

type ControllerTypeName =
  | 'TextEditingController'
  | 'SearchController'
  | 'FocusNode'
  | 'MenuController'
  | 'TextEditingValue'
  | 'TextSelection'
  | 'ThemeData'
  | 'ColorScheme'
  | 'TextTheme'
  | 'TextStyle'
  | 'AsyncSnapshot'
  | 'Color';

const CONTROLLER_MEMBERS: Readonly<
  Record<
    ControllerTypeName,
    {
      readonly props: ReadonlySet<string>;
      readonly methods: ReadonlySet<string>;
      readonly argMethods?: Readonly<Record<string, readonly number[]>>;
      readonly namedMethods?: ReadonlySet<string>;
      readonly summary: string;
    }
  >
> = {
  TextEditingController: {
    props: new Set(['text', 'selection', 'value']),
    methods: new Set(['clear', 'dispose']),
    summary: '`text`, `selection`, `value`, `clear()`, and `dispose()`',
  },
  SearchController: {
    props: new Set(['text', 'selection', 'value', 'isOpen']),
    methods: new Set(['clear', 'dispose', 'openView']),
    argMethods: { closeView: [0, 1] },
    summary: '`text`, `selection`, `value`, `isOpen`, `clear()`, `dispose()`, `openView()`, and `closeView([selectedText])`',
  },
  FocusNode: {
    props: new Set(['hasFocus']),
    methods: new Set(['requestFocus', 'unfocus', 'dispose']),
    summary: '`hasFocus`, `requestFocus()`, `unfocus()`, and `dispose()`',
  },
  MenuController: {
    props: new Set(['isOpen']),
    methods: new Set(['open', 'close']),
    summary: '`isOpen`, `open()`, and `close()`',
  },
  TextEditingValue: {
    props: new Set(['text', 'selection']),
    methods: new Set(),
    summary: '`text` and `selection`',
  },
  TextSelection: {
    props: new Set(['baseOffset', 'extentOffset']),
    methods: new Set(),
    summary: '`baseOffset` and `extentOffset`',
  },
  ThemeData: {
    props: new Set(['brightness', 'useMaterial3', 'primaryColor', 'colorScheme', 'textTheme']),
    methods: new Set(),
    summary: '`brightness`, `useMaterial3`, `primaryColor`, `colorScheme`, and `textTheme`',
  },
  ColorScheme: {
    props: new Set([
      'brightness', 'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
      'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
      'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
      'error', 'onError', 'errorContainer', 'onErrorContainer',
      'surface', 'onSurface', 'surfaceContainerLowest', 'surfaceContainerLow',
      'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest',
      'onSurfaceVariant', 'outline', 'outlineVariant', 'shadow', 'scrim',
      'inverseSurface', 'onInverseSurface', 'inversePrimary',
    ]),
    methods: new Set(),
    summary: 'Material 3 color scheme roles and `brightness`',
  },
  TextTheme: {
    props: new Set([
      'displayLarge', 'displayMedium', 'displaySmall',
      'headlineLarge', 'headlineMedium', 'headlineSmall',
      'titleLarge', 'titleMedium', 'titleSmall',
      'bodyLarge', 'bodyMedium', 'bodySmall',
      'labelLarge', 'labelMedium', 'labelSmall',
    ]),
    methods: new Set(),
    namedMethods: new Set(['apply']),
    summary: 'Material 3 text styles and `apply(bodyColor:, displayColor:)`',
  },
  TextStyle: {
    props: new Set(['color', 'fontSize', 'fontWeight', 'letterSpacing', 'height']),
    methods: new Set(),
    namedMethods: new Set(['copyWith']),
    summary: '`color`, `fontSize`, `fontWeight`, `letterSpacing`, `height`, and `copyWith(...)`',
  },
  AsyncSnapshot: {
    props: new Set(['hasData', 'hasError', 'data', 'error', 'connectionState']),
    methods: new Set(),
    summary: '`hasData`, `hasError`, `data`, `error`, and `connectionState`',
  },
  Color: {
    props: new Set(['value', 'alpha', 'red', 'green', 'blue', 'a', 'r', 'g', 'b']),
    methods: new Set(['toString']),
    argMethods: { withAlpha: [1], withOpacity: [1] },
    namedMethods: new Set(['withValues']),
    summary: '`value`, `alpha`/`red`/`green`/`blue`, `withAlpha(...)`, `withOpacity(...)`, `withValues(...)`, and `toString()`',
  },
};

/**
 * Whether `type` is a Flutter controller/focus handle or editing value mirrored by `@flutterbridge/runtime-react`
 * (`TextEditingController`, `SearchController`, `FocusNode`, `MenuController`, `TextEditingValue`, `TextSelection`).
 */
const FRAMEWORK_CONTROLLER_AND_THEME_TYPES: ReadonlySet<ControllerTypeName> = new Set([
  'TextEditingController',
  'SearchController',
  'FocusNode',
  'MenuController',
  'TextEditingValue',
  'TextSelection',
  'ThemeData',
  'ColorScheme',
  'TextTheme',
  'TextStyle',
  'AsyncSnapshot',
]);

function controllerTypeOf(type: Node | undefined): ControllerTypeName | undefined {
  const library = type?.['library'];
  const rawName = type?.['name'];
  if (typeof rawName !== 'string') return undefined;
  const noNull = rawName.endsWith('?') ? rawName.slice(0, -1) : rawName;
  const baseName = noNull.split('<')[0] ?? noNull;
  if (baseName === 'Color' && library === 'dart:ui') {
    return 'Color';
  }
  if (!isFrameworkLibrary(library)) return undefined;
  return FRAMEWORK_CONTROLLER_AND_THEME_TYPES.has(baseName as ControllerTypeName)
    ? (baseName as ControllerTypeName)
    : undefined;
}

/** What `sdk_members.ts` needs from this emitter (ADR-0054). */
function sdkDeps(scope: EmitScope): SdkDeps {
  return {
    use: (name) => scope.module.use(RUNTIME, name),
    typeOf: (node) => sdkTypeOf(node?.['type'] as Node | undefined),
  };
}

/**
 * The Dart text of `argument` — what `"$argument"` is, which is what `StringBuffer`'s constructor and `write`/`writeln` append (`write(Object? obj)`
 * writes `"$obj"`) — as a TypeScript expression of type `string`, or `REFUSED` (after reporting) when Dart's text for this type cannot be reproduced.
 *
 * What Dart prints depends on the *static type*, so this reuses string interpolation's rules for the types they are right for and refuses the rest,
 * rather than emitting `${x}` for a value whose JavaScript text differs from Dart's without a word:
 *
 * - a non-nullable `String` is its own text; `dynamic`/`Object` are whatever the value prints (`dartToStringDynamic`);
 * - `int`, `bool`, `double` (through `doubleToString`), their nullable forms and the `null` literal (`null` prints `null`), `StringBuffer` and a
 *   printable collection: the interpolation of the value; a `num` (an int or a double, which a JavaScript number cannot tell apart) and an unprintable
 *   collection are refused with interpolation's own message;
 * - a *plain* enum constant (`Kind.b`) is its bare name in the target, and Dart prints `Kind.b`, so the enum's name is written in front (the analyzer
 *   does the same for `'$k'`, ADR-0054); a plain enum *variable* is not recognised — its type carries no declaration — and is refused; an *enhanced*
 *   enum is a class whose `toString` is `Kind.constant`;
 * - an instance of a project class is its `toString()` if the class or a superclass declares one; without one Dart prints `Instance of 'Foo'`, which
 *   this generator has no default for, so it is refused;
 * - anything else (`Duration`, `DateTime`, a `Uri`, a package class, a function): refused, because nothing here checks that its JavaScript text is Dart's.
 */
function writtenText(argument: Node, scope: EmitScope): string {
  const type = argument['type'] as Node | undefined;
  const name = String(type?.['name'] ?? '').replace(/\?$/, '');
  const nullable = type?.['nullable'] === true || String(type?.['name'] ?? '').endsWith('?');
  const base = sdkBaseTypeOf(type);
  if (base === 'String' && !nullable) return emitExpression(argument, scope);
  if (name === 'dynamic' || name === 'Object') {
    const inner = emitExpression(argument, scope);
    return inner === REFUSED ? REFUSED : `${scope.module.use(RUNTIME, 'dartToStringDynamic')}(${inner})`;
  }
  const interpolated = (): string => {
    const interpolation: Node = { kind: 'logic.StringInterp', parts: [argument], type: { library: 'dart:core', name: 'String' } };
    return emitExpression(interpolation, scope);
  };
  if (
    base === 'String' || base === 'int' || base === 'bool' || base === 'double' || base === 'num' || base === 'Null' || base === 'StringBuffer' ||
    (base !== undefined && SDK_COLLECTIONS.has(base))
  ) {
    return interpolated();
  }
  const target = targetOfType(type);
  // A *plain* enum's type carries no `target`, so the value is recognised where it is named: a reference whose own `target` is an `EnumDecl` that is not a
  // general class (an enhanced enum is one). It is a constant, so it cannot be null. An enum-typed variable is not recognised, and is refused below.
  const referencedId = typeof argument['target'] === 'string' ? (argument['target'] as NodeId) : undefined;
  const referenced = referencedId === undefined ? undefined : (scope.node(referencedId) as unknown as Node | undefined);
  if (referencedId !== undefined && referenced !== undefined && kindOf(referenced) === 'logic.EnumDecl' && !scope.generalClasses.has(referencedId) && !nullable) {
    const inner = emitExpression(argument, scope);
    return inner === REFUSED ? REFUSED : `\`${name.replace(/[\\`$]/g, '\\$&')}.\${${inner}}\``;
  }
  const declaration = target === undefined ? undefined : (scope.node(target) as unknown as Node | undefined);
  if (target !== undefined && declaration !== undefined && kindOf(declaration) === 'logic.EnumDecl' && scope.generalClasses.has(target)) return interpolated();
  if (target !== undefined && scope.generalClasses.has(target) && findMember(target, 'toString', generalView(scope)) !== undefined) return interpolated();
  const declaresNone = target !== undefined && scope.generalClasses.has(target);
  const isPackageType = type?.['library'] !== undefined && String(type['library']).startsWith('package:') && target === undefined;
  scope.report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `\`write\` of a \`${name}\` has no lowering: Dart writes its \`toString()\`, and ` +
      (declaresNone
        ? `this class declares none, so Dart prints \`Instance of '${name}'\`, which this generator has no default for. Declare a \`toString\`, or write its fields.`
        : 'this generator cannot check that its JavaScript text is Dart\'s. Write the parts you mean (`x.toString()` on a `String`, `int`, `bool` or `double`)' +
          (nullable ? '; for a nullable value, test for null first' : '') +
          (isPackageType ? ' (a plain enum variable is not recognised: write `k.name`, or use `\'$k\'`).' : '.')),
    idOf(argument),
  );
  return REFUSED;
}

/** The members of `StringBuffer` this generator lowers, with the argument counts each accepts. */
const STRING_BUFFER_METHODS: Readonly<Record<string, readonly number[]>> = { write: [1], writeln: [0, 1], toString: [0] };

/** The refusal text for a `StringBuffer` member with no lowering. */
function unsupportedStringBufferMember(member: string): string {
  return (
    `\`StringBuffer.${member}\` has no lowering. This generator lowers the constructor (with or without initial content) and ` +
    '`write`, `writeln` and `toString` — the members real evidence has needed so far. `length`, `isEmpty`, `writeAll`, ' +
    '`writeCharCode` and `clear` each need their own evidence before they can be added; emitting the Dart member name on the ' +
    'runtime\'s buffer would be a `TypeError`, silently.'
  );
}

/** Lowers a call on a `StringBuffer` receiver — the runtime's `DartStringBuffer` — or reports why it cannot. */
function lowerStringBufferCall(node: Node, method: string, receiver: string, args: readonly Node[], scope: EmitScope): string {
  const accepted = Object.hasOwn(STRING_BUFFER_METHODS, method) ? STRING_BUFFER_METHODS[method] : undefined;
  if (accepted === undefined || !accepted.includes(args.length)) {
    scope.report(GeneratorDiagnosticCode.UnsupportedExpression, 'error', unsupportedStringBufferMember(method), idOf(node));
    return REFUSED;
  }
  if (method === 'toString') return `${receiver}.toString()`;
  const text = args[0] === undefined ? undefined : writtenText(args[0], scope);
  if (text === REFUSED) return REFUSED;
  return `${receiver}.${method}(${text ?? ''})`;
}

/** Whether `type` is a function type — `void Function()`, `ValueChanged<int>` displays as `void Function(int)`. */
function isFunctionType(type: Node | undefined): boolean {
  const name = type?.['name'];
  return typeof name === 'string' && name.includes(' Function(');
}

/** Whether `type` is a `dart:async` `Future` (a JavaScript `Promise` here). */
function isFutureType(type: Node | undefined): boolean {
  const name = type?.['name'];
  return type?.['library'] === 'dart:async' && typeof name === 'string' && name.replace(/\?$/, '').startsWith('Future');
}

/** What `collections.ts` needs from this emitter (ADR-0051). */
function collectionDeps(scope: EmitScope): CollectionDeps {
  return {
    emit: (node) => emitExpression(node, scope),
    refused: REFUSED,
    baseType: sdkBaseTypeOf,
    fullType: sdkTypeOf,
    use: (name) => scope.module.use(RUNTIME, name),
  };
}

/** Whether evaluating `node` twice is the same as once: a literal, a reference, or an index/property chain of them. */
function isPureChain(node: Node | undefined): boolean {
  if (node === undefined) return false;
  const kind = kindOf(node);
  if (kind === 'logic.Lit' || kind === 'logic.Ref') return true;
  if (kind === 'logic.PropertyAccess') return isPureChain(node['receiver'] as Node | undefined);
  if (kind === 'logic.MethodCall' && node['method'] === '[]') {
    const args = Array.isArray(node['args']) ? (node['args'] as Node[]) : [];
    return isPureChain(node['receiver'] as Node | undefined) && args.every((a) => isPureChain(a));
  }
  return false;
}

/** The generic-free name of a `dart:core` type: `Set<int>` → `Set`, `double?` → `double`. */
function sdkBaseTypeOf(type: Node | undefined): string | undefined {
  return sdkTypeOf(type)?.split('<')[0];
}

/**
 * The runtime `PrintShape` (as source text) for a `dart:core` type name — `List<double>` → `['list', 'double']` — or `undefined`
 * when Dart's text for one of its elements cannot be reproduced from the static type.
 */
function printShapeOf(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const bare = name.endsWith('?') ? name.slice(0, -1) : name;
  const base = bare.split('<')[0] as string;
  if (base === 'String' || base === 'int' || base === 'bool') return `'raw'`;
  if (base === 'double') return `'double'`;
  const args = typeArgumentsOf(bare).map((argument) => printShapeOf(argument));
  if (args.some((shape) => shape === undefined)) return undefined;
  if ((base === 'List' || base === 'Set') && args.length === 1) return `['${base.toLowerCase()}', ${args[0] as string}]`;
  if (base === 'Map' && args.length === 2) return `['map', ${args[0] as string}, ${args[1] as string}]`;
  return undefined;
}

/** The `dart:core` collection types whose methods are *not* a JavaScript collection's methods. */
const SDK_COLLECTIONS: ReadonlySet<string> = new Set(['List', 'Set', 'Map', 'Iterable']);


/**
 * Whether `receiver` is a **parameter** read — a bare `logic.Ref` with no `target` that resolves through
 * `scope.paramInScope` (a component prop, or an action/function parameter) — the *only* UIR shape whose
 * emitted TypeScript type is actually `typeTextOf(type)` (M9-J). A `target`-bearing `Ref` is a local
 * variable, a signal, a store instance, an enum constant, or a top-level declaration — every one of those
 * is excluded here (`target !== undefined` returns `false` immediately) because none of them carry an
 * explicit type annotation in the generated output: `statement.ts`'s own `logic.VarDecl` emission never
 * writes one (`const/let ${name} = ${initializer};`, confirmed directly — no type text anywhere), so a
 * local's real TypeScript type is whatever `tsc` infers from its initializer, which is very often *not*
 * `unknown` even when the identical `TypeRef` would be, in a parameter position. A real build-proof fixture
 * found this the hard way: `const List<String> units = [...]; ... units.length` — `List<String>` maps to
 * `unknown` via `typeTextOf` exactly like a project-defined class does, but `units` is a local initialized
 * from an array literal, so `tsc` infers `string[]` for it and `.length` is genuinely, already safe. Only a
 * receiver whose type annotation this generator itself wrote — a parameter — is the shape this milestone
 * closes; a project-class value that has passed through a local variable is a real, separate, narrower gap
 * this milestone does not close (see the milestone doc's own remaining-blocker graph).
 */
function isParameterReceiver(receiver: Node | undefined, scope: EmitScope): boolean {
  if (receiver === undefined || kindOf(receiver) !== 'logic.Ref') return false;
  if (receiver['target'] !== undefined) return false;
  const name = receiver['name'];
  return typeof name === 'string' && scope.paramInScope(name) !== undefined;
}

/**
 * Whether `type` is a project-defined class this generator itself resolved a declaration for
 * (`TypeRef.target`, ADR-0034) — closing the one narrow corner {@link isParameterReceiver}'s own
 * "a local's real TypeScript type is whatever `tsc` infers, and that is often safe" argument does not
 * cover (M9-R closure finding).
 *
 * That argument holds for a local initialized from an array/collection literal (`tsc` infers a real,
 * useful type `typeTextOf` alone would have called `unknown`) — but it does not hold for a local
 * initialized from a bounded structural construction (M9-O), because the object literal that
 * construction lowers to has an inferred TypeScript shape *exactly* as narrow as the source Dart class's
 * own eligible field set, by construction (ADR-0036 §10/§17). There is no way for `tsc` to infer a
 * *broader* shape than that for such a value the way it can for `[...]`/array literals — so an unsupported
 * member call on it is not a case this generator merely fails to prove safe; it is a case already proven
 * unsafe, by the identical evidence `TypeRef.target`'s own presence already gives an external prop's field
 * read (ADR-0035) or a getter read (ADR-0038). A receiver in this shape is therefore refused honestly here,
 * regardless of whether it is a bare parameter or has passed through a local variable — the receiver-shape
 * restriction {@link isParameterReceiver} still needs for an *un*targeted, unresolved type stays exactly as
 * narrow as it always was.
 */
function isKnownProjectClassReceiver(type: Node | undefined): boolean {
  return typeof type?.['target'] === 'string';
}

/**
 * Whether `receiver` is genuinely `this` (M10-B, a real, pre-existing bug found while designing member
 * composition) — `this` is a reserved word, so `_instanceRef(node, 'this')` (`expression_extractor.dart`)
 * is the only way a `logic.Ref` node can ever carry `name: 'this'`, with no `target` of its own (a `this`
 * reference names no declaration as a value; `receiver.type.target`, the receiver's own resolved TYPE, is
 * a wholly separate field this check never inspects).
 *
 * **Why this check exists at all**: `PropertyAccess.target`/`Ref.target` is pure declaration provenance
 * (ADR-0033) — `other.count` and `this.count`/bare `count`, inside the identical class, resolve to the
 * IDENTICAL `FieldDecl` id, because `_externalFieldTarget`/`_externalGetterTarget`/`_externalMethodTarget`
 * all delegate to the same `_instanceMemberTarget` for their own final symbol (confirmed directly: a
 * method `int combine(Model other) => other.count;` produces the exact same `target` a bare `count` read
 * inside the identical class would). The member-`self`-rewrite blocks below matched on `target` ALONE,
 * with no receiver-shape check — so `other.count`, inside ANOTHER member helper's own body (e.g. `combine`
 * itself, which IS a member helper), was silently rewritten to `self.count`, a real value bug no `tsc`
 * check could ever catch (both are typed `Model`). This function is the fix: the field/getter/method
 * `self`-rewrite may only ever fire when the receiver is PROVABLY `this`, never merely "some receiver of
 * the same eligible type."
 */
function isSelfReceiver(receiver: Node | undefined): boolean {
  return receiver?.['kind'] === 'logic.Ref' && receiver['name'] === 'this' && receiver['target'] === undefined;
}

/**
 * Whether `field` is part of the bounded, immutable field SHAPE (ADR-0035) — the ONE filter both
 * `functions.ts`'s own type-interface-building code and (M10-C) its own transitive class-type-
 * reachability walk import and call, rather than each keeping an independently-drifting copy (M10-B: the
 * Dart extractor's own internal-field identity resolution is DELIBERATELY eligibility-agnostic — M9-L, a
 * `static` field read inside a `static` method still resolves a `target`, since `target` there is pure
 * declaration provenance — so a private/static/late field's OWN read can carry a `target` that matches an
 * entry in the owning class's own embedded `fields` array). Found live, as a real bug: the member-`self`-
 * rewrite matched on that array alone, with no eligibility check of its own, so `this._secret`/a `static`
 * field read inside a getter/method helper was silently emitted as `self._secret` — a real property the
 * structural interface never declares, reaching `tsc` as `Property '_secret' does not exist on type
 * 'Model'` instead of this compiler's own honest `BRG3013`.
 */
export function isEligibleStructuralField(field: Node): boolean {
  const fieldName = typeof field['name'] === 'string' ? field['name'] : undefined;
  return (
    fieldName !== undefined &&
    !fieldName.startsWith('_') &&
    field['isFinal'] === true &&
    field['isStatic'] !== true &&
    field['isLate'] !== true
  );
}

/**
 * Whether `type` names a member-bearing type this generator has no model for (M9-J) — a project-defined or
 * external-package class or enum, or an unrecognized SDK collection type. Reusing `typeTextOf` (`types.ts`)
 * rather than a second classification table is deliberate: `unknown` in a generated prop type and "this
 * generator cannot answer a member read on it" are the same fact, stated once. Only meaningful for a
 * receiver `isParameterReceiver` already confirmed is actually typed this way in the generated output — see
 * that function's own comment for why a local variable's identical `TypeRef` does not imply the same thing.
 *
 * Two exclusions, both named directly by `type.name` rather than derived from `typeTextOf`'s own output,
 * because `typeTextOf` maps both to `unknown` too and this is precisely the distinction that matters here:
 *
 *   * **`dynamic`** — the source program itself declined to state a type. `value.foo()` on a `dynamic`
 *     receiver is what the author asked for, and refusing it would refuse ordinary, valid Dart this
 *     generator has always run (M9-J §6 of the milestone brief). `dynamic`'s own `TypeRef` carries no
 *     `library` at all (confirmed directly: a real `dynamic`-typed parameter's raw UIR is `{name:
 *     'dynamic'}`, no `library` key — the one structural fact that distinguishes it from every resolved
 *     `InterfaceType`, which always carries one), so `type?.['library'] === undefined` already excludes it
 *     without needing to name `'dynamic'` specially — but naming it here documents why, rather than relying
 *     on a coincidence of the analyzer's own output shape.
 *   * **`Object`/`Object?`** — Dart's own root type. Every value already satisfies it; refusing
 *     `.hashCode`/`.toString()`/`.runtimeType` on an `Object`-typed receiver would refuse code this
 *     generator already silently passed through before M9-J, and the milestone's own scope is a project-
 *     class-shaped gap, not a general audit of every `dart:core` root member (out of scope, milestone
 *     brief §1/§28-equivalent restraint).
 *
 * A receiver with no resolved `type` at all is left alone (returns `false`) — this function only ever
 * *adds* a refusal to a shape that would otherwise silently pass through; it never invents a new refusal
 * for a shape this milestone did not reproduce and prove.
 */
/**
 * Whether `type` is a **provider-create** `ref` — the parameter of `Provider<T>((ref) => …)` and friends (`Ref`,
 * `ProviderRef<T>`, `StateNotifierProviderRef<N, S>`, `AutoDisposeFutureProviderRef<T>`, …), resolved to
 * `package:riverpod/…`. **Not** `WidgetRef` (`package:flutter_riverpod/src/consumer.dart`) — a `ConsumerWidget`/
 * `ConsumerState`'s own `ref` is a live subscription inside a render, which needs hook-hoisting this generator does
 * not yet do (ADR-0048), so it is left refused by the ordinary M9-J check this function guards, with that check's
 * own (accurate) message.
 *
 * Checked by **library**, never by the parameter's spelling — the identical discipline every other kit/package
 * recognition in this file already uses (`isKitProvided`, `kitPackageClass`).
 */
function isRiverpodProviderRef(type: Node | undefined): boolean {
  const library = type?.['library'];
  return typeof library === 'string' && library.startsWith('package:riverpod/');
}

/**
 * Whether `type` is a `ConsumerWidget`/`ConsumerState`'s own `ref` (`WidgetRef`) — the live-subscription `ref`, as opposed to
 * a provider's own create-closure parameter (`isRiverpodProviderRef`). Exported for `component.ts`'s `declareRiverpodRef`,
 * which uses the identical test to decide whether a component needs `useProviderContainer()` declared at all.
 */
export function isWidgetRefType(type: Node | undefined): boolean {
  return type?.['library'] === 'package:flutter_riverpod/src/consumer.dart' && type['name'] === 'WidgetRef';
}

/**
 * `this.ref` (or any other explicitly-`this.`-qualified read) of a member [property] a project class
 * inherits from a **kit-provided superclass** with no member model of its own
 * (`KIT_SUPERCLASS_MEMBERS`, `package_kit.ts`) — the `PropertyAccess` sibling of `functions.ts`'s own
 * `kitSuperMembers`/`paramInScope`, which resolves the identical fact for a *bare* read (`state`, never
 * `this.state` — real evidence for `StateNotifier`). A `Notifier`/`AutoDisposeNotifier` subclass's own
 * `ref` reaches this generator already `this.`-qualified instead (confirmed directly against real
 * analyzer output: the bridge analyzer's own "is this a bare read of a known state-holding base's own
 * member" recognition is keyed to bases it already knows by name, and does not yet include `Notifier`, so
 * Dart's own ordinary instance-member resolution reaches here unchanged, as an explicit `PropertyAccess`
 * whose own `receiver` is `this`) — checked before the M9-J "unmodelled member" refusal, which would
 * otherwise refuse it precisely because it has no `target`: the kit superclass has no `logic.ClassDecl` of
 * its own for a real declaration to point at.
 *
 * `undefined` for anything that is not this shape — every existing caller of `target === undefined` still
 * reaches its own, unchanged refusal for a genuinely unmodelled member.
 */
function kitSuperclassMemberText(receiverNode: Node | undefined, property: string, scope: EmitScope): string | undefined {
  const target = (receiverNode?.['type'] as Node | undefined)?.['target'];
  if (typeof target !== 'string') return undefined;
  const classDecl = scope.node(target as NodeId) as unknown as Node | undefined;
  const superType = classDecl?.['superclass'] as Node | undefined;
  if (superType === undefined) return undefined;
  const runtimeName = kitPackageClass(superType['library'], superType['name']);
  if (runtimeName === undefined || !kitSuperclassMembers(runtimeName).includes(property)) return undefined;
  const receiverText = emitExpression(receiverNode as Node, scope);
  return receiverText === REFUSED ? undefined : `${receiverText}.${identifierOf(property)}`;
}

function isUnmodelledMemberReceiver(type: Node | undefined): boolean {
  if (type === undefined) return false;
  const rawName = type['name'];
  if (typeof rawName !== 'string') return false;
  const name = rawName.endsWith('?') ? rawName.slice(0, -1) : rawName;
  if (name === 'dynamic' || name === 'Object') return false;
  // A provider's own `Ref` (`Provider<T>((ref) => …)`, never the widget-side `WidgetRef` — see `isRiverpodProviderRef`):
  // `watch`/`read`/`listen`/`invalidate`/`refresh`/`onDispose`, and a provider's own `.notifier`/`.future`/`.select`, are
  // the runtime's own `Ref`/`Listenable` API, under the identical names (`docs/m14/riverpod-usage-matrix.md` §3) — the
  // generic `receiver.member(args)` lowering below is already correct for them, and this is what lets it run.
  if (isRiverpodProviderRef(type)) return false;
  // A `target` (ADR-0034) means this receiver resolved to a real `logic.ClassDecl` this compiler
  // extracted — a project-defined or already-extracted-dependency class, regardless of whether
  // `typeTextOf` renders it as a real name or still falls back to `unknown` (private/inherited classes
  // keep a `target` even though they are excluded from the emittable subset, ADR-0034 §9/§11). No class,
  // of any shape, has member execution support yet, so `target`'s mere presence is sufficient grounds
  // for refusal on its own — checked independently of, and in addition to, the `typeTextOf` text check
  // below, which still catches every other still-`unknown` type (external, unresolved, or a generic
  // instantiation ADR-0034 never attaches a `target` to at all).
  if (typeof type['target'] === 'string') return true;
  // A kit-provided value class (`Duration`, `DateTime`, `Timer`) is modelled: its text is its own name, not `unknown`.
  const text = typeTextOf(type, (kitName) => kitName);
  return text === 'unknown' || text === 'unknown | null';
}

/** The `BoxConstraints` members a `LayoutBuilder` builder can read (the runtime's `LayoutConstraints`). */
const BOX_CONSTRAINT_MEMBERS: ReadonlySet<string> = new Set(['maxWidth', 'maxHeight', 'hasBoundedWidth', 'hasBoundedHeight']);

/**
 * `dart:core Duration`'s own getters this generator lowers (M8-V), and how — arithmetic on the runtime
 * kit's own `Duration.inMilliseconds` (M7-L, the one field the kit's own `Duration` class exposes).
 * `Math.trunc` matches Dart's own truncating-toward-zero division exactly (`Duration` stores whole
 * microseconds internally and every getter divides, truncating — Dart's own SDK source states this).
 * Scoped to exactly the four getters real Continuum evidence uses (`formatUptime`,
 * `clipboard_staging.dart`, `clipboard_module.dart`) — not `inDays`/`inMicroseconds`/others, which no
 * real site needs and which this milestone does not claim to have proven.
 */
const DURATION_GETTERS: Readonly<Record<string, (millis: string) => string>> = {
  inMilliseconds: (millis) => millis,
  inSeconds: (millis) => `Math.trunc(${millis} / 1000)`,
  inMinutes: (millis) => `Math.trunc(${millis} / 60000)`,
  inHours: (millis) => `Math.trunc(${millis} / 3600000)`,
};

/**
 * Lowers a statement list. Assigned by `statement.ts` at import.
 *
 * A lambda may have a **statement** body — `validator: (value) { if (value == null) return 'required'; … }`
 * is ordinary Dart and the shape every form validator has — so the expression emitter needs the statement
 * emitter. But `statement.ts` already imports *this* module for its expressions, and a mutual import is a
 * cycle, which `.dependency-cruiser.cjs` rejects at error severity.
 *
 * So the dependency goes one way and the function is handed back, which is the same wiring the analyzer's
 * own extractor pair uses and for the same reason. It is a hook set once at module load, not per-request
 * state: nothing here is shipped to a server, and nothing about it varies between programs.
 */
let lowerStatements:
  | ((body: unknown, scope: EmitScope, reservedNames?: ReadonlySet<string>) => string[])
  | undefined;

/** Wires the statement emitter in. Called once, by `statement.ts`. */
export function setStatementLowering(
  lower: (body: unknown, scope: EmitScope, reservedNames?: ReadonlySet<string>) => string[],
): void {
  lowerStatements = lower;
}

/**
 * Lowers a `bind.*` binding to an expression. Assigned by `component.ts` at import, for the same reason
 * {@link setStatementLowering} is: `statement.ts` needs it — a push carries its arguments as values — and
 * `component.ts` imports `statement.ts`.
 */
let lowerBinding: ((binding: Record<string, unknown>, scope: EmitScope) => string) | undefined;

/** Wires the binding emitter in. Called once, by `component.ts`. */
export function setBindingLowering(lower: (binding: Record<string, unknown>, scope: EmitScope) => string): void {
  lowerBinding = lower;
}

/** A binding as a value, in the scope it is read from. */
export function emitBindingValue(binding: Record<string, unknown>, scope: EmitScope): string {
  if (lowerBinding === undefined) throw new Error('the binding emitter was not wired in (component.ts is imported first)');
  return lowerBinding(binding, scope);
}

const kindOf = (node: Node): string => (typeof node['kind'] === 'string' ? node['kind'] : '<unknown>');
const idOf = (node: Node): string | undefined => (typeof node['id'] === 'string' ? node['id'] : undefined);

/**
 * The identifier every ordinary local variable [body] declares gets, by its own (declaration-tier,
 * ADR-28) id.
 *
 * A `logic.VarDecl` is never a top-level document node — it sits inside the statement body that
 * declares it — so `scope.node(id)` (the program's own top-level index) cannot resolve one; this walks
 * the body directly instead, the same shape `component.ts`'s own `referencedActions` already walks a
 * render tree with. `identifierOf` is a pure function of the declaration's own `name`, so two shadowed
 * locals with the same spelling correctly get the same emitted text — two `const x` in two nested JS
 * blocks shadow exactly the way the two Dart declarations did, and nothing here needs to invent a
 * disambiguating suffix for that to be correct (ADR-28 §12).
 */
export function localBindingsIn(body: unknown): Map<NodeId, string> {
  const found = new Map<NodeId, string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const node = value as Node;
    if (kindOf(node) === 'logic.VarDecl' && typeof node['id'] === 'string') {
      found.set(node['id'] as NodeId, identifierOf(String(node['name'] ?? '_')));
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(body);
  return found;
}

/**
 * Binary operators that mean the same thing in both languages.
 *
 * `Binary.operator` is deliberately a free-form `string` in the schema, and the reason is stated there: *"a
 * binary operator is pure — the worst a wrong one does is compute the wrong number. A wrong assignment
 * operator writes the wrong value to state."* That is an argument for not *validating* it in the schema; it is
 * not licence to pass it through unread. Anything not on this list is reported, not emitted.
 */
const SAFE_BINARY = new Set(['+', '-', '*', '<', '>', '<=', '>=', '&&', '||']);

/**
 * `& | ^ << >>` — the operators that look identical and are not (M11-I, each observed against real Dart).
 *
 *   - On a Dart `int` (64-bit two's complement) JavaScript's are **32-bit**: `1 << 40` is `256` (Dart
 *     `1099511627776`), `1 << 31` is negative, `0xFFFFFFFF & 0xFFFF0000` is `-65536` (Dart `4294901760`),
 *     `4294967296 | 1` is `1`. They were on this list as "the same in both languages"; they are the same only
 *     when every operand and result fits 32 bits, which the generator cannot know.
 *   - On a Dart `bool`, `&`, `|` and `^` are non-short-circuit logic returning a `bool`; JavaScript's return a
 *     `number` (`true & false` is `0`). Lowered as `Boolean(Number(a) & Number(b))`, which evaluates both operands as Dart does and is valid strict TypeScript.
 *
 * A 64-bit lowering (`BigInt.asIntN(64, …)`) would be exact only while results stay within 2^53, and would need a
 * decision about what to do beyond it — the same undecided question as ADR-5 D2 — so `int` is refused, by name.
 */
const BIT_OPERATORS: ReadonlySet<string> = new Set(['&', '|', '^', '<<', '>>']);

/** The runtime helper (ADR-0050) for a Dart `int` `operator int`. */
const INT_HELPERS: Readonly<Record<string, string>> = {
  '+': 'intAdd', '-': 'intSub', '*': 'intMul', '~/': 'intTruncDiv', '%': 'intMod',
  '&': 'intAnd', '|': 'intOr', '^': 'intXor', '<<': 'intShl', '>>': 'intShr', '>>>': 'intUshr',
};

/** Each compound-assignment operator and the binary operator it applies. */
const COMPOUND_OPERATORS: Readonly<Record<string, string>> = {
  addAssign: '+', subtractAssign: '-', multiplyAssign: '*', truncatingDivideAssign: '~/', moduloAssign: '%',
  bitAndAssign: '&', bitOrAssign: '|', bitXorAssign: '^', shiftLeftAssign: '<<', shiftRightAssign: '>>',
  unsignedShiftRightAssign: '>>>',
};

/** The integer a node is, when it is an `int` literal or a negated one. */
function integerLiteralOf(node: Node | undefined): bigint | undefined {
  if (node === undefined) return undefined;
  if (kindOf(node) === 'logic.Unary' && node['operator'] === '-') {
    const inner = integerLiteralOf(node['operand'] as Node | undefined);
    return inner === undefined ? undefined : -inner;
  }
  if (node['kind'] !== 'logic.Lit' || typeof node['value'] !== 'number' || !Number.isSafeInteger(node['value'])) {
    return undefined;
  }
  return sdkBaseTypeOf(node['type'] as Node | undefined) === 'int' ? BigInt(node['value']) : undefined;
}

/**
 * `a OP b` for two integer literals, computed with Dart's 64-bit two's-complement semantics (ADR-0050).
 *
 * @returns the literal text; {@link REFUSED} after reporting a *compile-time* diagnostic when the constant is a
 * division by zero, a negative shift, or leaves the safe-integer domain; `undefined` when either operand is not an
 * integer literal (so the runtime helper is used instead).
 */
function foldIntegerOperation(operator: string, node: Node, scope: EmitScope): string | undefined {
  const a = integerLiteralOf(node['left'] as Node | undefined);
  const b = integerLiteralOf(node['right'] as Node | undefined);
  if (a === undefined || b === undefined) return undefined;
  const refuse = (why: string): string => {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'error',
      `the constant \`${a} ${operator} ${b}\` ${why}. A Dart \`int\` is 64-bit and this generator's integer domain is ` +
        `the JavaScript safe range ±${Number.MAX_SAFE_INTEGER} (ADR-0050); a constant it cannot write exactly is refused ` +
        `at build time rather than becoming a rounded number.`,
      idOf(node),
    );
    return REFUSED;
  };
  let raw: bigint;
  switch (operator) {
    case '+': raw = a + b; break;
    case '-': raw = a - b; break;
    case '*': raw = a * b; break;
    case '~/':
      if (b === 0n) return refuse('divides by zero');
      raw = a / b;
      break;
    case '%': {
      if (b === 0n) return refuse('takes a remainder by zero');
      const r = a % b;
      raw = r < 0n ? r + (b < 0n ? -b : b) : r;
      break;
    }
    case '&': raw = a & b; break;
    case '|': raw = a | b; break;
    case '^': raw = a ^ b; break;
    case '<<':
      if (b < 0n) return refuse('shifts by a negative count');
      raw = b >= 64n ? 0n : a << b;
      break;
    case '>>':
      if (b < 0n) return refuse('shifts by a negative count');
      raw = b >= 64n ? (a < 0n ? -1n : 0n) : a >> b;
      break;
    case '>>>':
      if (b < 0n) return refuse('shifts by a negative count');
      raw = b >= 64n ? 0n : BigInt.asUintN(64, a) >> b;
      break;
    default:
      return undefined;
  }
  const result = BigInt.asIntN(64, raw);
  const asNumber = Number(result);
  if (!Number.isSafeInteger(asNumber) || BigInt(asNumber) !== result) return refuse('leaves the safe-integer domain');
  return result < 0n ? `(${result})` : String(result);
}

/**
 * A numeric binary operation whose JavaScript spelling is not Dart's, lowered — or `undefined` when the plain
 * operator is already right (comparison, logic, `double` arithmetic, string `+`).
 *
 * By the operands' *resolved* types (never the operator alone): two `int`s use the checked helpers of ADR-0050,
 * `%` and `~/` on any other numeric pair use `numMod`/`numTruncDiv` (the old `((a % b) + b) % b` was wrong for a
 * negative divisor), and `bool` `& | ^` is `Boolean(Number(a) op Number(b))`. An operand type that is not known
 * cannot be judged and is refused for the operators that differ, rather than emitted as a JavaScript one.
 */
function lowerNumericOperation(
  operator: string,
  leftNode: Node | undefined,
  rightNode: Node | undefined,
  left: string,
  right: string,
  scope: EmitScope,
  at: Node,
): string | undefined {
  const leftKind = sdkBaseTypeOf(leftNode?.['type'] as Node | undefined);
  const rightKind = sdkBaseTypeOf(rightNode?.['type'] as Node | undefined);
  const use = (name: string): string => scope.module.use(RUNTIME, name);

  if (leftKind === 'bool' && (operator === '&' || operator === '|' || operator === '^')) {
    // `Number(…)` because strict TypeScript rejects `boolean & boolean` (TS2447); left to right, both operands
    // evaluated, exactly as Dart's non-short-circuit `&`/`|`/`^`.
    return `Boolean(Number(${left}) ${operator} Number(${right}))`;
  }
  if (leftKind === 'int' && rightKind === 'int' && INT_HELPERS[operator] !== undefined) {
    return `${use(INT_HELPERS[operator]!)}(${left}, ${right})`;
  }
  if (operator === '%') return `${use('numMod')}(${left}, ${right})`;
  if (operator === '~/') return `${use('numTruncDiv')}(${left}, ${right})`;
  if (BIT_OPERATORS.has(operator) || operator === '>>>') {
    if (left !== REFUSED && right !== REFUSED) {
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `\`${operator}\` on ${leftKind === undefined ? 'an operand of unknown type' : `a \`${leftKind}\``} has no ` +
          `lowering: it is defined on \`int\` (exact, 64-bit — ADR-0050) and, for \`& | ^\`, \`bool\`.`,
        idOf(at),
      );
    }
    return REFUSED;
  }
  return undefined;
}

/** Dart's `==` is value equality for primitives and identity for objects — `===` is the honest lowering. */
const EQUALITY: Readonly<Record<string, string>> = { '==': '===', '!=': '!==' };

/** Wraps in parentheses. Applied structurally rather than by precedence analysis — see `emitExpression`. */
const paren = (text: string): string => `(${text})`;

/**
 * Emits a string literal.
 *
 * `JSON.stringify` handles the escaping, then the quotes are converted to the repo's single-quote
 * convention. Doing it by hand is how a generator eventually meets a string containing a backslash.
 */
export function stringLiteral(value: string): string {
  const json = JSON.stringify(value);
  const inner = json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
  return `'${inner}'`;
}

/** Emits a `logic.Lit`'s value. */
function literal(node: Node, scope: EmitScope): string {
  const value = node['value'];
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return stringLiteral(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    // Dart's `100.0` and JavaScript's `100` are the same number and print differently — the divergence
    // §A15/§A16 fixed for node identity. Here it is only cosmetic: the emitted `100` is the same value.
    return Object.is(value, -0) ? '-0' : String(value);
  }
  scope.report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `a literal of type ${typeof value} has no lowering`,
    idOf(node),
  );
  return 'null';
}



/** `x is T` for the `dart:core` types a JavaScript value can be told apart by. */
function sdkTypeTest(name: string, library: unknown, operand: string, scope: EmitScope): string | undefined {
  if (library !== 'dart:core') return undefined;
  const base = name.replace(/\?$/, '').split('<')[0];
  const nullable = name.endsWith('?');
  const orNull = (test: string): string => (nullable ? `(${operand} === null || ${test})` : test);
  switch (base) {
    case 'int':
      return orNull(`Number.isInteger(${operand})`);
    case 'double':
    case 'num':
      return orNull(`(typeof ${operand} === 'number')`);
    case 'String':
      return orNull(`(typeof ${operand} === 'string')`);
    case 'bool':
      return orNull(`(typeof ${operand} === 'boolean')`);
    case 'List':
      return orNull(`Array.isArray(${operand})`);
    case 'Map':
      return orNull(`(${operand} instanceof Map)`);
    case 'Set':
      return orNull(`(${operand} instanceof Set)`);
    case 'Object':
      return nullable ? 'true' : `(${operand} !== null && ${operand} !== undefined)`;
    default:
      void scope;
      return undefined;
  }
}


/** The runtime class of each `dart:core`/`dart:async` exception (M12), keyed by Dart type name. */
const SDK_EXCEPTIONS: Readonly<Record<string, string>> = {
  FormatException: 'DartFormatException',
  StateError: 'DartStateError',
  ArgumentError: 'DartArgumentError',
  RangeError: 'DartRangeError',
  UnsupportedError: 'DartUnsupportedError',
  UnimplementedError: 'DartUnimplementedError',
  TimeoutException: 'DartTimeoutException',
};

/**
 * `operand is T` as runtime text, for the types a `catch` clause can name: a project class, an SDK exception, `Exception`, `Error`,
 * and what `sdkTypeTest` covers. `catchAll` for `Object`/`dynamic` (no test); `undefined` when the type cannot be told at runtime.
 */
export function catchTypeTest(
  type: Node | undefined,
  operand: string,
  scope: EmitScope,
): { readonly test: string; readonly typeText: string } | 'catchAll' | undefined {
  const name = String(type?.['name'] ?? '').replace(/\?$/, '');
  const library = type?.['library'];
  if (type === undefined || name === 'Object' || name === 'dynamic' || name === '') return 'catchAll';
  const classId = generalClassOf(type, scope);
  if (classId !== undefined) {
    const className = generalClassName(classId, scope);
    return { test: `${scope.module.use(RUNTIME, 'dartIs')}(${operand}, ${className})`, typeText: className };
  }
  if ((library === 'dart:core' || library === 'dart:async') && Object.hasOwn(SDK_EXCEPTIONS, name) && SDK_EXCEPTIONS[name] !== undefined) {
    const cls = scope.module.use(RUNTIME, SDK_EXCEPTIONS[name]!);
    return { test: `(${operand} instanceof ${cls})`, typeText: cls };
  }
  // A class of a package the kit mirrors (`on DioException catch`): an instance test against the runtime's class (ADR-0075).
  const kitCatch = kitPackageClass(library, name);
  if (kitCatch !== undefined) {
    const cls = scope.module.use(RUNTIME, kitCatch);
    return { test: `(${operand} instanceof ${cls})`, typeText: cls };
  }
  if (library === 'dart:core' && name === 'Exception') return { test: `${scope.module.use(RUNTIME, 'isDartException')}(${operand})`, typeText: scope.module.use(RUNTIME, 'DartException') };
  if (library === 'dart:core' && name === 'Error') return { test: `${scope.module.use(RUNTIME, 'isDartError')}(${operand})`, typeText: 'unknown' };
  const test = sdkTypeTest(name + (type['nullable'] === true ? '?' : ''), library, operand, scope);
  if (test !== undefined) {
    return { test, typeText: typeTextOf(type, (rt) => scope.module.use(RUNTIME, rt)) };
  }
  return undefined;
}

/**
 * The signal a general-class object lives in, when `node` is rooted at one and we are in a callback (M12): `_c.tick()` and
 * `_c.value = 1` change what `_c` holds without assigning it, so the signal must be told (`touch`). In the render tree the read is
 * the subscribed snapshot (`_c$`) and nothing is told — a call there is a read.
 */
function objectSignalOf(node: Node | undefined, scope: EmitScope): string | undefined {
  let current = node;
  while (current !== undefined) {
    const kind = kindOf(current);
    if (kind === 'logic.PropertyAccess') current = current['receiver'] as Node | undefined;
    else if (kind === 'logic.MethodCall' && current['method'] === '[]') current = current['receiver'] as Node | undefined;
    else break;
  }
  if (current === undefined || kindOf(current) !== 'logic.Ref') return undefined;
  const id = signalTargetOf(current, scope);
  if (id === undefined) return undefined;
  const read = scope.signalRead(id as NodeId);
  if (read === undefined || !read.endsWith('.get()')) return undefined;
  return scope.signalLocal(id as NodeId);
}

/** A read-only view of the general classes (M12) — what `dart_classes.ts`'s lookups take. */
function generalView(scope: EmitScope): ReadonlyMap<NodeId, Node> {
  return {
    get: (id: NodeId) => (scope.generalClasses.has(id) ? (scope.node(id) as unknown as Node | undefined) : undefined),
    has: (id: NodeId) => scope.generalClasses.has(id),
  } as unknown as ReadonlyMap<NodeId, Node>;
}

/** The general class a type (or a receiver expression's type) names, if any. */
function generalClassOf(type: unknown, scope: EmitScope): NodeId | undefined {
  const id = targetOfType(type);
  return id !== undefined && scope.generalClasses.has(id) ? id : undefined;
}

/** The emitted name of a general class, imported into the current module when it lives elsewhere. */
function generalClassName(id: NodeId, scope: EmitScope): string {
  const info = scope.generalClasses.get(id) as { readonly path: string; readonly module: string; readonly name: string };
  return info.path === scope.module.path ? info.name : scope.module.use(info.module, info.name);
}

/**
 * The call-site argument texts for `callable` (a `ConstructorDecl` or `FunctionDecl`), ordered by ITS signature.
 * Returns `undefined` — after reporting — when a named argument has no parameter to go to.
 */
function generalCallArguments(params: readonly Node[], node: Node, scope: EmitScope, what: string): string[] | undefined {
  const positional = asArray(node['args']).map((a) => emitExpression(a as Node, scope));
  const named: Record<string, string> = {};
  for (const [key, value] of Object.entries((node['namedArgs'] ?? {}) as Record<string, Node>)) named[key] = emitExpression(value, scope);
  if (positional.includes(REFUSED) || Object.values(named).includes(REFUSED)) return undefined;
  const ordered = callArguments(params, positional, named);
  if (Array.isArray(ordered)) return ordered;
  scope.report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `${what} is passed the named argument \`${ordered.unknown}\`, which its declaration has no parameter for.`,
    idOf(node),
  );
  return undefined;
}

/**
 * Lowers one expression to TypeScript.
 *
 * @param expr - the `logic.*` expression node.
 * @param scope - what is in scope, and where to report.
 * @returns the TypeScript text. Parenthesised where its own structure requires it.
 */
/**
 * The TypeScript type of an *empty* collection literal, when it is fully known: `[]` alone is `never[]` (or an implicit
 * `any[]` in a local), so `<String>[]` has to say what it holds or a later `add` is a type error. `undefined` when the literal
 * has elements (inference has them) or the type is not fully known.
 */
function emptyCollectionType(node: Node, isEmpty: boolean, scope: EmitScope): string | undefined {
  if (!isEmpty) return undefined;
  const type = node['type'] as Node | undefined;
  if (type === undefined || sdkBaseTypeOf(type) === undefined) return undefined;
  const text = typeTextOf(
    type,
    (rt) => scope.module.use(RUNTIME, rt),
    (target) => (scope.generalClasses.has(target) ? generalClassName(target, scope) : undefined),
  );
  return text.includes('unknown') || text === 'unknown' ? undefined : text;
}

/**
 * `new Map<K, V>` when a map literal's declared type has a `dynamic`/`Object?` part: `{'id': 1, 'name': 'a'}` typed
 * `Map<String, Object?>` would otherwise infer `Map<string, number>` from its first entry and reject the rest. Empty otherwise,
 * so a fully-typed literal is emitted as before.
 */
function mapTypeArguments(node: Node, scope: EmitScope): string {
  const text = typeTextOf(
    node['type'] as Node | undefined,
    (rt) => scope.module.use(RUNTIME, rt),
    (target) => (scope.generalClasses.has(target) ? generalClassName(target, scope) : undefined),
  );
  const match = /^Map<(.*)>$/.exec(text);
  return match !== null && match[1]!.includes('unknown') ? `<${match[1]}>` : '';
}

/** A pattern lowered to a runtime test on a subject, and the variables it binds (each: a name and the expression that reads it). */
export interface CompiledPattern {
  readonly test: string;
  readonly binds: readonly { readonly name: string; readonly expr: string }[];
}

/**
 * A `logic.Pattern` as `{ test, binds }` over `subject` (ADR-0065): a constant is `===`, an object pattern is a type test and its field
 * patterns over `subject.field`, `|` is `||` (it binds nothing), `&` is `&&`, `x?` is `!== null`. `undefined` (reported) when a type
 * cannot be told at runtime.
 */
export function compilePattern(pattern: Node, subject: string, scope: EmitScope): CompiledPattern | undefined {
  const variant = String(pattern['variant']);
  const typeTest = (type: Node | undefined, operand: string): { test: string; typeText: string } | undefined => {
    if (type === undefined) return { test: 'true', typeText: 'unknown' };
    const compiled = catchTypeTest(type, operand, scope);
    if (compiled === undefined) {
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `a pattern tests \`${String(type['name'] ?? 'this type')}\`, which cannot be told at runtime here (only a project class, an SDK exception, ` +
          '`int`, `double`, `num`, `String`, `bool`, `List`, `Map`, `Set` or `Object` can).',
        idOf(pattern),
      );
      return undefined;
    }
    return compiled === 'catchAll' ? { test: 'true', typeText: 'unknown' } : compiled;
  };
  switch (variant) {
    case 'const': {
      const value = emitExpression(pattern['value'] as Node, scope);
      return value === REFUSED ? undefined : { test: `${subject} === ${value}`, binds: [] };
    }
    case 'wildcard': {
      const t = typeTest(pattern['matchType'] as Node | undefined, subject);
      return t === undefined ? undefined : { test: t.test, binds: [] };
    }
    case 'bind': {
      const t = typeTest(pattern['matchType'] as Node | undefined, subject);
      if (t === undefined) return undefined;
      const name = String((pattern['decl'] as Node)['name']);
      return { test: t.test, binds: [{ name, expr: t.typeText === 'unknown' ? subject : `${subject} as ${t.typeText}` }] };
    }
    case 'object': {
      // A record pattern (no type to test): the value must be a record with exactly these fields, read through `any`.
      if (pattern['matchType'] === undefined) {
        const fields = asArray(pattern['fields']);
        const names = fields.map((f) => String(f['name']));
        const tests = [`${scope.module.use(RUNTIME, 'dartIsRecord')}(${subject}, ${JSON.stringify(names)})`];
        const binds: { name: string; expr: string }[] = [];
        for (const field of fields) {
          const inner = compilePattern(field['pattern'] as Node, `(${subject} as any).${identifierOf(String(field['name']))}`, scope);
          if (inner === undefined) return undefined;
          if (inner.test !== 'true') tests.push(inner.test);
          binds.push(...inner.binds);
        }
        return { test: tests.join(' && '), binds };
      }
      const t = typeTest(pattern['matchType'] as Node | undefined, subject);
      if (t === undefined) return undefined;
      const typed = t.typeText === 'unknown' ? subject : `(${subject} as ${t.typeText})`;
      const tests = [t.test];
      const binds: { name: string; expr: string }[] = [];
      for (const field of asArray(pattern['fields'])) {
        const inner = compilePattern(field['pattern'] as Node, `${typed}.${identifierOf(String(field['name']))}`, scope);
        if (inner === undefined) return undefined;
        tests.push(inner.test);
        binds.push(...inner.binds);
      }
      return { test: tests.filter((x) => x !== 'true').join(' && ') || 'true', binds };
    }
    case 'or':
    case 'and': {
      const parts = asArray(pattern['patterns']).map((p) => compilePattern(p, subject, scope));
      if (parts.some((p) => p === undefined)) return undefined;
      const done = parts as CompiledPattern[];
      const joiner = variant === 'or' ? ' || ' : ' && ';
      return { test: `(${done.map((p) => p.test).join(joiner)})`, binds: done.flatMap((p) => p.binds) };
    }
    case 'relational': {
      const value = emitExpression(pattern['value'] as Node, scope);
      return value === REFUSED ? undefined : { test: `${subject} ${String(pattern['operator'])} ${value}`, binds: [] };
    }
    case 'nullCheck': {
      const inner = compilePattern(pattern['pattern'] as Node, subject, scope);
      return inner === undefined ? undefined : { test: `${subject} !== null && ${inner.test}`, binds: inner.binds };
    }
    case 'list': {
      const items = asArray(pattern['patterns']);
      const restAt = items.findIndex((p) => p['variant'] === 'rest');
      const fixedBefore = restAt === -1 ? items.length : restAt;
      const fixedAfter = restAt === -1 ? 0 : items.length - restAt - 1;
      const list = `(${subject} as any[])`;
      const tests = [`Array.isArray(${subject})`, `${list}.length ${restAt === -1 ? '===' : '>='} ${fixedBefore + fixedAfter}`];
      const binds: { name: string; expr: string }[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i] as Node;
        if (i === restAt) {
          if (item['pattern'] !== undefined) {
            const inner = compilePattern(item['pattern'] as Node, `${list}.slice(${fixedBefore}, ${list}.length - ${fixedAfter})`, scope);
            if (inner === undefined) return undefined;
            binds.push(...inner.binds);
          }
          continue;
        }
        const index = restAt !== -1 && i > restAt ? `${list}.length - ${items.length - i}` : String(i);
        const inner = compilePattern(item, `${list}[${index}]`, scope);
        if (inner === undefined) return undefined;
        if (inner.test !== 'true') tests.push(inner.test);
        binds.push(...inner.binds);
      }
      return { test: tests.join(' && '), binds };
    }
    case 'map': {
      const map = `(${subject} as Map<any, any>)`;
      const tests = [`${subject} instanceof Map`];
      const binds: { name: string; expr: string }[] = [];
      for (const entry of asArray(pattern['entries'])) {
        const key = emitExpression(entry['key'] as Node, scope);
        if (key === REFUSED) return undefined;
        tests.push(`${map}.has(${key})`);
        const inner = compilePattern(entry['pattern'] as Node, `${map}.get(${key})`, scope);
        if (inner === undefined) return undefined;
        if (inner.test !== 'true') tests.push(inner.test);
        binds.push(...inner.binds);
      }
      return { test: tests.join(' && '), binds };
    }
    case 'nullAssert':
    case 'cast':
      return compilePattern(pattern['pattern'] as Node, subject, scope);
    default:
      scope.report(GeneratorDiagnosticCode.UnsupportedExpression, 'error', `the pattern \`${variant}\` has no lowering.`, idOf(pattern));
      return undefined;
  }
}

/**
 * A call of, or access through, an extension member (ADR-0068): the member is a module-level function taking the receiver as `this`, so
 * `x.foo(a)` is `Ext_foo(x, a)` and `x.prop` is `Ext_prop(x)` (a setter: `Ext_set_prop(x, value)`).
 */
function emitExtensionUse(node: Node, scope: EmitScope, args: readonly string[] | undefined, value?: string): string | undefined {
  const target = node['extensionTarget'];
  if (typeof target !== 'string') return undefined;
  const receiver = emitExpression(node['receiver'] as Node, scope);
  if (receiver === REFUSED) return REFUSED;
  const emitted = scope.functionModules.get(target as NodeId);
  if (emitted === undefined) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      `\`${String(node['method'] ?? node['property'] ?? 'this member')}\` is an extension member this generator could not lower (its body reports its own diagnostics).`,
      idOf(node),
    );
    return REFUSED;
  }
  const name = emitted.path === scope.module.path ? emitted.name : scope.module.use(emitted.module, emitted.name);
  const declaration = scope.node(target as NodeId) as unknown as Node | undefined;
  let ordered: readonly string[] = args ?? [];
  if (args !== undefined && declaration !== undefined && Array.isArray(declaration['params'])) {
    const arranged = generalCallArguments(declaration['params'] as Node[], node, scope, `\`${String(declaration['name'])}\``);
    if (arranged === undefined) return REFUSED;
    ordered = arranged;
  }
  return `${name}(${[receiver, ...ordered, ...(value === undefined ? [] : [value])].join(', ')})`;
}

/** Whether `node` evaluates an `await` of its own — not one inside a nested lambda, which has its own function. */
function containsAwait(node: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => containsAwait(child));
  if (node === null || typeof node !== 'object') return false;
  const record = node as Node;
  if (record['kind'] === 'logic.Await') return true;
  if (record['kind'] === 'logic.Lambda') return false;
  return Object.values(record).some((child) => containsAwait(child));
}

/** `scope`, with `names` also in scope as bare identifiers: a `logic.Let` binding and a collection-`for` variable (name-only refs). */
export function scopeWithNames(scope: EmitScope, names: readonly string[]): EmitScope {
  const declared = new Set(names);
  return {
    ...scope,
    report: scope.report.bind(scope),
    node: scope.node.bind(scope),
    signalLocal: scope.signalLocal.bind(scope),
    localName: scope.localName.bind(scope),
    declaredName: scope.declaredName.bind(scope),
    paramInScope: (name) => (declared.has(name) ? identifierOf(name) : scope.paramInScope(name)),
  };
}

/**
 * The elements of a collection literal as array-literal pieces: an expression, or a spread of an array. `if`/`for` elements
 * become spreads of an array built from their own elements, so `[a, if (c) b, for (x in xs) f(x)]` is
 * `[a, ...(c ? [b] : []), ...Array.from(xs).flatMap((x) => [f(x)])]`.
 *
 * @param entry - lowers a leaf element (a list element, or a map's `key: value` pair).
 */
function collectionPieces(elements: readonly Node[], scope: EmitScope, entry: (node: Node, scope: EmitScope) => string): string[] {
  const out: string[] = [];
  for (const element of elements) {
    switch (kindOf(element)) {
      case 'logic.Spread': {
        const value = emitExpression(element['value'] as Node, scope);
        out.push(element['nullAware'] === true ? `...(${value} ?? [])` : `...(${value})`);
        break;
      }
      case 'logic.IfElement': {
        const test = emitExpression(element['test'] as Node, scope);
        const then = collectionPieces([element['then'] as Node], scope, entry).join(', ');
        const otherwise = element['otherwise'] === undefined ? '' : collectionPieces([element['otherwise'] as Node], scope, entry).join(', ');
        out.push(`...(${test} ? [${then}] : [${otherwise}])`);
        break;
      }
      case 'logic.ForElement': {
        const decl = element['loopDecl'] as Node | undefined;
        if (decl !== undefined) {
          const name = String(decl['name']);
          const inner = scopeWithNames(scope, [name]);
          const body = collectionPieces([element['body'] as Node], inner, entry).join(', ');
          const iterable = emitExpression(element['iterable'] as Node, scope);
          const isAsync = containsAwait(element['body']);
          out.push(
            isAsync
              ? `...(await Promise.all(Array.from(${iterable}).map(async (${identifierOf(name)}) => [${body}]))).flat()`
              : `...Array.from(${iterable}).flatMap((${identifierOf(name)}) => [${body}])`,
          );
          break;
        }
        // C-style: `for (var i = 0; i < n; i++) element`. Each iteration has its own `i`, as `let` gives it.
        const init = element['init'] as Node | undefined;
        const name = String(init?.['name'] ?? '_');
        const inner = scopeWithNames(scope, [name]);
        const initValue = init?.['initializer'] === undefined ? '' : ` = ${emitExpression(init['initializer'] as Node, inner)}`;
        const test = element['test'] === undefined ? '' : emitExpression(element['test'] as Node, inner);
        const update = asArray(element['update']).map((u) => emitExpression(u, inner)).join(', ');
        const body = collectionPieces([element['body'] as Node], inner, entry).join(', ');
        const isAsync = containsAwait(element);
        const run = `${isAsync ? 'async ' : ''}() => { const $r: any[] = []; for (let ${identifierOf(name)}${initValue}; ${test}; ${update}) { $r.push(${body}); } return $r; }`;
        out.push(isAsync ? `...(await (${run})())` : `...(${run})()`);
        break;
      }
      default:
        out.push(entry(element, scope));
    }
  }
  return out;
}

/**
 * SDK and package classes constructed as runtime values, keyed `Type.constructor` (the unnamed constructor is `Type.`): the runtime's
 * `DateTime`, `Timer`, `Future` factories and `package:collection`'s `DeepCollectionEquality`. `libraryPrefix` says whose class it is — a
 * project class called `Timer` is not this one.
 */
const SDK_VALUE_CONSTRUCTIONS: Readonly<
  Record<string, { readonly library: string; readonly build: (args: string[], named: Record<string, string>, use: (name: string) => string) => string | undefined }>
> = {
  'DateTime.': { library: 'dart:core', build: (a, _n, use) => `${use('DartDateTime')}.local(${a.join(', ')})` },
  'DateTime.utc': { library: 'dart:core', build: (a, _n, use) => `${use('DartDateTime')}.utc(${a.join(', ')})` },
  'DateTime.now': { library: 'dart:core', build: (_a, _n, use) => `${use('DartDateTime')}.now()` },
  'DateTime.parse': { library: 'dart:core', build: (a, _n, use) => `${use('DartDateTime')}.parse(${a.join(', ')})` },
  'DateTime.tryParse': { library: 'dart:core', build: (a, _n, use) => `${use('DartDateTime')}.tryParse(${a.join(', ')})` },
  'DateTime.fromMillisecondsSinceEpoch': {
    library: 'dart:core',
    build: (a, n, use) => `${use('DartDateTime')}.fromMillisecondsSinceEpoch(${[...a, ...(n['isUtc'] === undefined ? [] : [n['isUtc']])].join(', ')})`,
  },
  'Timer.': { library: 'dart:async', build: (a, _n, use) => `${use('DartTimer')}.once(${a.join(', ')})` },
  'Timer.periodic': { library: 'dart:async', build: (a, _n, use) => `${use('DartTimer')}.periodic(${a.join(', ')})` },
  'Future.value': { library: 'dart:async', build: (a) => `Promise.resolve(${a.join(', ')})` },
  'Future.microtask': { library: 'dart:async', build: (a) => `Promise.resolve().then(${a[0] ?? '() => undefined'})` },
  'Future.error': { library: 'dart:async', build: (a) => `Promise.reject(${a.join(', ')})` },
  'Stream.value': { library: 'dart:async', build: (a, _n, use) => `${use('DartStream')}.value(${a.join(', ')})` },
  'Stream.empty': { library: 'dart:async', build: (_a, _n, use) => `${use('DartStream')}.empty()` },
  'Stream.fromIterable': { library: 'dart:async', build: (a, _n, use) => `${use('DartStream')}.fromIterable(${a.join(', ')})` },
  'Stream.error': { library: 'dart:async', build: (a, _n, use) => `${use('DartStream')}.error(${a.join(', ')})` },
  'Stream.periodic': {
    library: 'dart:async',
    build: (a, n, use) => {
      if (Object.keys(n).length > 0 || a.length < 1 || a.length > 2) return undefined;
      return `${use('DartStream')}.periodic(${a.join(', ')})`;
    },
  },
  'DeepCollectionEquality.': { library: 'package:collection/', build: (_a, _n, use) => `new ${use('DartDeepCollectionEquality')}()` },
  'EqualUnmodifiableListView.': { library: 'package:freezed_annotation/', build: (a, _n, use) => `${use('listFrom')}(${a.join(', ')})` },
  'EqualUnmodifiableMapView.': { library: 'package:freezed_annotation/', build: (a, _n, use) => `${use('mapFrom')}(${a.join(', ')})` },
  'EqualUnmodifiableSetView.': { library: 'package:freezed_annotation/', build: (a, _n, use) => `${use('setFrom')}(${a.join(', ')})` },
};

/**
 * Constructors of the `dart:core` collection types and `MapEntry`, keyed `Type.constructor` (the unnamed one is `Type.`): each is a
 * runtime helper with Dart's meaning. `growable:` is accepted and ignored — a fixed-length list is a growable one here, which only
 * differs where Dart would throw.
 */
const SDK_COLLECTION_CONSTRUCTORS: Readonly<Record<string, { readonly helper: string; readonly arity: number }>> = {
  'List.from': { helper: 'listFrom', arity: 1 },
  'List.of': { helper: 'listFrom', arity: 1 },
  'List.unmodifiable': { helper: 'listFrom', arity: 1 },
  'List.generate': { helper: 'listGenerate', arity: 2 },
  'List.filled': { helper: 'listFilled', arity: 2 },
  'Set.from': { helper: 'setFrom', arity: 1 },
  'Set.of': { helper: 'setFrom', arity: 1 },
  'Map.from': { helper: 'mapFrom', arity: 1 },
  'Map.of': { helper: 'mapFrom', arity: 1 },
  'Map.fromEntries': { helper: 'mapFromEntries', arity: 1 },
  'MapEntry.': { helper: 'mapEntry', arity: 2 },
};

/**
 * The `dart:` top-level functions and static members this generator lowers, by `library#name` — what the analyzer resolved,
 * not a spelling. Each entry is exact Dart semantics (or, for a hash, the Dart contract — see `dartHashAll`); anything else the
 * SDK declares stays `BRG3006`.
 */
/** The named parameters (in order, after the positional ones) of the SDK functions above that have any. */
const SDK_NAMED_PARAMS: Readonly<Record<string, readonly string[]>> = {
  'dart:core#int.parse': ['radix'],
  'dart:core#int.tryParse': ['radix'],
  'package:flutter/src/foundation/print.dart#debugPrint': ['wrapWidth'],
};

const SDK_STATICS: Readonly<Record<string, (scope: EmitScope) => string>> = {
  'dart:core#int.parse': (scope) => scope.module.use(RUNTIME, 'dartIntParse'),
  'dart:core#int.tryParse': (scope) => scope.module.use(RUNTIME, 'dartIntTryParse'),
  'dart:core#double.parse': (scope) => scope.module.use(RUNTIME, 'dartDoubleParse'),
  'dart:core#double.tryParse': (scope) => scope.module.use(RUNTIME, 'dartDoubleTryParse'),
  'dart:core#DateTime.parse': (scope) => `${scope.module.use(RUNTIME, 'DartDateTime')}.parse`,
  'dart:core#DateTime.tryParse': (scope) => `${scope.module.use(RUNTIME, 'DartDateTime')}.tryParse`,
  'dart:async#Future.wait': () => 'Promise.all',
  // The one `FilteringTextInputFormatter` that needs no `RegExp` (ADR-0074).
  'package:flutter/src/services/text_formatter.dart#FilteringTextInputFormatter.digitsOnly': (scope) =>
    `${scope.module.use(RUNTIME, 'FilteringTextInputFormatter')}.digitsOnly`,
  // `debugPrint` writes a line to the developer console (`wrapWidth` is a terminal wrapping hint and means nothing to one).
  'package:flutter/src/foundation/print.dart#debugPrint': (scope) => scope.module.use(RUNTIME, 'dartDebugPrint'),
  'package:flutter/src/services/clipboard.dart#Clipboard.setData': (scope) => `${scope.module.use(RUNTIME, 'Clipboard')}.setData`,
  'package:flutter/material.dart#Clipboard.setData': (scope) => `${scope.module.use(RUNTIME, 'Clipboard')}.setData`,
  // `identical(a, b)` is reference identity for objects and value identity for numbers, `NaN` identical to itself and `0.0` not
  // to `-0.0` — exactly `Object.is`.
  'dart:core#identical': () => 'Object.is',
  'dart:core#Object.hash': (scope) => scope.module.use(RUNTIME, 'dartHash'),
  'dart:core#Object.hashAll': (scope) => scope.module.use(RUNTIME, 'dartHashAll'),
  'dart:async#unawaited': (scope) => scope.module.use(RUNTIME, 'unawaited'),
  'dart:core#double.infinity': () => 'Infinity',
  'dart:core#double.negativeInfinity': () => '(-Infinity)',
  'dart:core#double.nan': () => 'NaN',
  'dart:core#double.maxFinite': () => 'Number.MAX_VALUE',
  'dart:core#double.minPositive': () => 'Number.MIN_VALUE',
};

export function emitExpression(expr: Expr | Node | undefined, scope: EmitScope): string {
  if (expr === undefined || expr === null) return 'undefined';
  const node = expr as Node;

  switch (kindOf(node)) {
    case 'logic.Lit':
      return literal(node, scope);

    case 'logic.Ref': {
      const target = node['target'];

      // A static method of a general class (M12): `Point.zero` is a static member of the emitted class.
      if (typeof target === 'string') {
        for (const classId of scope.generalClasses.keys()) {
          const owner = scope.node(classId) as unknown as Node | undefined;
          const method = asArray(owner?.['methods']).find((m) => m['id'] === target && m['isStatic'] === true);
          if (method !== undefined) return `${generalClassName(classId, scope)}.${identifierOf(String(method['name']))}`;
        }
      }

      // `this` / `super` inside the body of a general class (M12): the class is emitted as a real class, so they are themselves.
      if (target === undefined && scope.thisAs !== undefined && node['name'] === 'this') return scope.thisAs;
      if (target === undefined && scope.memberSelf === undefined && (node['name'] === 'this' || node['name'] === 'super')) {
        return String(node['name']);
      }

      // A member helper's own body referencing its own receiver, `this` (M10-B) — reached here whenever
      // something ELSE (the `logic.PropertyAccess`/`logic.MethodCall` getter-helper/method-helper
      // lookups, below and in `case 'logic.MethodCall':`) emits `this` as an ordinary sub-expression via
      // `emitExpression(node['receiver'])`, e.g. `this.doubled` calling a SIBLING getter, or a bare
      // `multiply(4)`'s own synthesized `this`-receiver. Resolves to the helper's own explicit `self`
      // parameter — the one substitution every internal member-to-member call needs, and needs nowhere
      // else: `this.count` (a FIELD) never reaches this case at all, because that field-rewrite,
      // immediately below, short-circuits before its own receiver is ever emitted. `this` is a reserved
      // word, so `{kind: 'logic.Ref', name: 'this'}` (no `target` of its own — see `isSelfReceiver`'s own
      // doc) is the only shape the extractor ever produces for it.
      if (scope.memberSelf !== undefined && node['name'] === 'this' && target === undefined) {
        return scope.memberSelf.selfName;
      }

      // A bounded getter helper's own body (ADR-0038, M9-Q): an implicit instance-field read
      // (`count`, no receiver at all — extraction's own bare-identifier shape for a member read,
      // ADR-0033) rewrites to the explicit `self` receiver every helper is given. Checked first, and
      // only while `scope.memberSelf` is set — every other body (a component's render tree, a store's
      // own action, an ordinary top-level function) never has one, so this never fires outside a member
      // helper's own body. Matched by scanning `self`'s own class's embedded `fields` array — a
      // `FieldDecl` is never its own top-level document record (the identical structural fact
      // ADR-0034/0035/0036 already established) — never `scope.node()`.
      if (scope.memberSelf !== undefined && typeof target === 'string') {
        const ownerClass = scope.node(scope.memberSelf.ownerClassId) as unknown as Node | undefined;
        const fields = Array.isArray(ownerClass?.['fields']) ? (ownerClass['fields'] as Node[]) : [];
        const field = fields.find((f) => f['id'] === target);
        // `isEligibleStructuralField` (M10-B): the Dart extractor's own internal-field identity
        // resolution is deliberately eligibility-agnostic (M9-L) — a private/static/late field's own
        // bare read still carries a `target` matching this array. Refused here (`BRG3013`), never
        // rewritten to `self.<field>`: such a field is never part of the structural interface, so the
        // rewrite would reference a real TypeScript property the emitted object never has.
        if (field !== undefined && !isEligibleStructuralField(field)) {
          const fieldName = typeof field['name'] === 'string' ? field['name'] : 'this field';
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${fieldName}\` is not part of the bounded, immutable field shape (ADR-0035) — private, ` +
              `static, late, or mutable fields are not exposed on the emitted structural object. ` +
              `Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
        if (field !== undefined) {
          const fieldName = typeof field['name'] === 'string' ? field['name'] : undefined;
          if (fieldName !== undefined) {
            return `${scope.memberSelf.selfName}.${identifierOf(fieldName)}`;
          }
        }

        // A bare, implicit reference to a SIBLING getter (M10-B) — `int quadrupled() => doubled * 2;`:
        // `target` here names a getter (declared on the identical class `memberSelf` already governs),
        // never a field (the field array scan, immediately above, already ruled that out). Resolved by
        // looking the id up in `getterHelpers`, exactly like `logic.PropertyAccess`'s own explicit-`this`
        // sibling case — `Model_doubled(self)`, never `self.doubled` (there is no such property).
        if (field === undefined && scope.projectClassGetterIds.has(target as NodeId)) {
          const helper = scope.getterHelpers.get(target as NodeId);
          if (helper === undefined) {
            const memberName = typeof node['name'] === 'string' ? node['name'] : 'this getter';
            scope.report(
              GeneratorDiagnosticCode.UnsupportedCapability,
              'error',
              `\`${memberName}\` has no supported lowering for this read, even though its own declaration ` +
                `is otherwise eligible (ADR-0038). FlutterBridge does not yet lower this getter's own body.`,
              idOf(node),
            );
            return REFUSED;
          }
          const helperName = helper.path === scope.module.path ? helper.name : scope.module.use(helper.module, helper.name);
          return `${helperName}(${scope.memberSelf.selfName})`;
        }
      }

      if (typeof target === 'string') {
        const read = scope.signalRead(target);
        if (read !== undefined) return read;
        const local = scope.localName(target);
        if (local !== undefined) return local;

        // A project-defined class's own STATIC method (M11-A, ADR-0045) — `Model.compute`, `target`
        // resolved by the analyzer's own element model to the declaring class's own embedded
        // `logic.FunctionDecl`, never `scope.node()` (a static method's own declaration is not a
        // top-level document record, the identical structural fact that already keeps an instance
        // method out of this same lookup). Checked here, ahead of `scope.node(target)`, because a static
        // method's own id is never present there. `scope.projectClassMethodIds` already includes every
        // class-embedded method regardless of static-ness (`functions.ts`'s own unconditional population
        // loop), but only a STATIC one is ever reached as a bare `logic.Ref` — an instance method call
        // always extracts as `logic.MethodCall`, with an explicit or synthesized `this` receiver (M10-A/B,
        // and a method tear-off is a separate, unsupported capability the extractor never produces) — so
        // no `self` argument is ever appended here, unlike the sibling getter-helper branch above.
        if (scope.projectClassMethodIds.has(target as NodeId)) {
          const helper = scope.methodHelpers.get(target as NodeId);
          if (helper === undefined) {
            const memberName = typeof node['name'] === 'string' ? node['name'] : 'this method';
            scope.report(
              GeneratorDiagnosticCode.UnsupportedCapability,
              'error',
              `\`${memberName}\` has no supported lowering for this call, even though its own declaration ` +
                `is otherwise eligible (ADR-0045). FlutterBridge does not yet lower this method's own body.`,
              idOf(node),
            );
            return REFUSED;
          }
          return helper.path === scope.module.path ? helper.name : scope.module.use(helper.module, helper.name);
        }

        // A `static` field of a project class (`AppSpacing.xl`, M12): a module-level `const` this generator committed to
        // resolves like a top-level function does. One it could not emit (a mutable static, an initializer that itself
        // reaches something unsupported) is named, not `BRG3006`.
        if (scope.projectStaticFieldIds.has(target as NodeId)) {
          const emitted = scope.functionModules.get(target as NodeId);
          if (emitted !== undefined) {
            return emitted.path === scope.module.path ? emitted.name : scope.module.use(emitted.module, emitted.name);
          }
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${String(node['name'] ?? 'this static field')}\` is a static field this generator could not lower: only a ` +
              'final or const one with an initializer becomes a module-level constant (a mutable static would be state ' +
              'shared by every request in a server process, INV-19), and its initializer must itself be lowerable.',
            idOf(node),
          );
          return REFUSED;
        }

        // An application enum constant (M8-D) — `Stage.ready`, `target` resolved by the analyzer's own
        // element model to the declaring `logic.EnumDecl` (never by matching this string against
        // anything). No runtime kit or generated declaration models a Dart enum's *type* today — no
        // contract this milestone found says one should — so the value it carries is the one thing
        // already proven and already unique within it: the constant's own name, read from the tail of
        // this Ref's own `name` (not re-derived by search), lowered as a plain string literal. Dart's own
        // type system already refuses to compare two different enums' constants against each other, so
        // nothing downstream can conflate `Stage.ready` with an unrelated enum's own `ready`.
        const declaration = scope.node(target) as unknown as Node | undefined;
        // An enhanced enum (M12, ADR-0056) is a class: a constant is its static instance, `values` its static list.
        if (declaration !== undefined && declaration['kind'] === 'logic.EnumDecl' && scope.generalClasses.has(target as NodeId)) {
          const member = (typeof node['name'] === 'string' ? node['name'] : '').split('.').at(-1) ?? '';
          return `${generalClassName(target as NodeId, scope)}.${identifierOf(member)}`;
        }
        if (declaration !== undefined && declaration['kind'] === 'logic.EnumDecl') {
          const dotted = typeof node['name'] === 'string' ? node['name'] : '';
          const member = dotted.split('.').at(-1) ?? '';
          // `Reason.values` (M8-Z) — Dart reserves `values` as a member name for every enum, so no real
          // enum constant is ever named this; the analyzer already only resolves a Ref to this branch
          // when the resolved element structurally *is* the compiler-synthesized `values` getter
          // (`_enumValuesTarget`, never by matching this string), so checking the name's tail here is
          // safe and unambiguous, not a second, weaker recognition of the same thing. `declaration.values`
          // is this same `EnumDecl`'s own already-ordered member list — the one place declaration order
          // is recorded — so the array is built from it directly, never re-derived or re-sorted.
          if (member === 'values') {
            const values = Array.isArray(declaration['values']) ? (declaration['values'] as unknown[]) : [];
            return `[${values.map((v) => stringLiteral(String(v))).join(', ')}]`;
          }
          return stringLiteral(member);
        }

        // A project-defined top-level function or getter (M8-J gave the reference its identity;
        // M8-K found the generator has no lowering for the declaration it now correctly targets). This
        // is deliberately a check on the **resolved node's kind**, never on `name` — a table keyed by
        // function name cannot generalise to an arbitrary project's own top-level functions the way
        // `MISSING_CAPABILITIES` can for a small, enumerable set of framework APIs.
        if (declaration !== undefined && declaration['kind'] === 'logic.FunctionDecl') {
          const declOverride = scope.overrides?.forDeclaration(declaration as unknown as Node);
          if (declOverride !== undefined) {
            return scope.module.use(importSpecifierFor(declOverride), declOverride.exportName);
          }
          // ADR-29 (M8-U): a reachable, self-contained function this generator already committed to a
          // module resolves here — a same-file call needs no import at all (the two functions share one
          // `ModuleBuilder`, so the local name alone is already in scope); a cross-file call goes through
          // the same `module.use` every other cross-module reference already uses.
          const emitted = scope.functionModules.get(target);
          if (emitted !== undefined) {
            if (emitted.path === scope.module.path) return emitted.name;
            return scope.module.use(emitted.module, emitted.name);
          }

          // The declaration is real (a `logic.FunctionDecl` exists, with real params, a body, and a
          // return type); what does not exist is a supported lowering for *this* one — async, no body, or
          // a body that itself references something unsupported — so the honest diagnostic is a missing
          // capability, not an unresolved reference.
          const fnName = typeof declaration['name'] === 'string' ? declaration['name'] : String(node['name'] ?? '');
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${fnName}\` is a project-defined top-level function, and this generator does not yet lower ` +
              `a \`logic.FunctionDecl\` to a module-level TypeScript function. That work belongs to ` +
              `${OWNER_LABEL['generator']}.` +
              // The reason its own body gave (the last attempt's), so the developer sees what to fix, not only that it failed.
              (functionFailures.has(String(declaration['id'])) ? ` Its body reports: ${functionFailures.get(String(declaration['id']))}` : ''),
            idOf(node),
          );
          return REFUSED;
        }

        // A project-defined top-level `const`/`final` variable (M8-J gave the reference its identity;
        // M8-P measured whether the declaration itself could be lowered and found no real Continuum site
        // that would benefit — both of the two motivating cases fail for reasons a `FieldDecl` fix would
        // not touch: one's initializer constructs a third-party class `logic.New` already refuses on its
        // own terms, and the other's only real reference is a route-boundary argument N11 classifies
        // before this code ever runs. The identity is sound and the declaration is real; only the
        // lowering is missing, so — mirroring `logic.FunctionDecl` immediately above, the identical
        // structural check on the resolved target's own kind, never on `name` — the honest diagnostic is
        // a missing capability, not an unresolved reference.
        if (declaration !== undefined && declaration['kind'] === 'logic.FieldDecl') {
          const emittedField = scope.functionModules.get(target as NodeId);
          if (emittedField !== undefined) {
            return emittedField.path === scope.module.path ? emittedField.name : scope.module.use(emittedField.module, emittedField.name);
          }
          const fieldName = typeof declaration['name'] === 'string' ? declaration['name'] : String(node['name'] ?? '');
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            // Three distinct causes, kept apart (ADR-0073): a mutable variable (refused by design — state shared by every request in a
            // server process, INV-19), a `final`/`const` whose initializer builds something the generator cannot (usually a package
            // object: a Riverpod provider, a `Dio`), and the rest.
            declaration['isFinal'] === true || declaration['isConst'] === true
              ? `\`${fieldName}\` is a top-level \`final\`/\`const\` (a module-level constant), but its initializer could not be lowered — ` +
                'the diagnostic on the initializer says why.' +
                (unsupportedPackageOf((declaration['type'] as Node | undefined)?.['library'], (declaration['type'] as Node | undefined)?.['name']) === undefined
                  ? ''
                  : ` ${packageRefusal(unsupportedPackageOf((declaration['type'] as Node | undefined)?.['library'], (declaration['type'] as Node | undefined)?.['name']) as PackageModel)}`)
              : `\`${fieldName}\` is a mutable top-level variable, which is refused rather than emitted: it would be state shared by ` +
                'every request in a server process (INV-19). Make it `final`/`const`, or hold the state in a component or a store. ' +
                `Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
      }
      const name = node['name'];

      // A parameter. Declared on the enclosing `sig.Action` (§A18) or `ui.Component`, carrying no id because
      // a `ParamDecl` is a value rather than a node — so this is the only way it can resolve, and it is the
      // way the model intends. Before §A18 this branch could not exist: `toggle(int id)`'s `id` reached here
      // with nothing to match against, and became BRG3006.
      if (typeof name === 'string') {
        const param = scope.paramInScope(name);
        if (param !== undefined) return param;
      }

      if (scope.overrides !== undefined) {
        const override = scope.overrides.forRef(node, (id) => scope.node(id) as unknown as Node | undefined);
        if (override !== undefined) {
          return scope.module.use(importSpecifierFor(override), override.exportName);
        }
      }

      if (typeof name === 'string' && typeof node['library'] === 'string') {
        const lib = node['library'];
        if (lib.startsWith('package:http/')) {
          const httpMap: Record<string, string> = {
            get: 'httpGet',
            post: 'httpPost',
            put: 'httpPut',
            patch: 'httpPatch',
            delete: 'httpDelete',
          };
          const helper = httpMap[name];
          if (helper !== undefined) return scope.module.use(RUNTIME, helper);
        }
        if (lib.startsWith('package:url_launcher/') && (name === 'launchUrl' || name === 'canLaunchUrl')) {
          return scope.module.use(RUNTIME, name);
        }
        if (lib.startsWith('package:shared_preferences/') && name === 'SharedPreferences.getInstance') {
          return `${scope.module.use(RUNTIME, 'SharedPreferences')}.getInstance`;
        }
        if (lib.startsWith('package:google_fonts/') && name.startsWith('GoogleFonts.')) {
          const member = name.slice('GoogleFonts.'.length);
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(member)) {
            return `${scope.module.use(RUNTIME, 'GoogleFonts')}.${member}`;
          }
        }
        if (lib.startsWith('package:supabase_flutter/') && name.startsWith('Supabase.')) {
          const member = name.slice('Supabase.'.length);
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(member)) {
            return `${scope.module.use(RUNTIME, 'Supabase')}.${member}`;
          }
        }
      }

      // A `ConsumerWidget`/`ConsumerState`'s own `ref` — a build-method parameter (`build(context, ref)`) or an
      // implicit field (`ConsumerState.ref`), neither of which is a `ui.Component` parameter or a lambda's own
      // (so `paramInScope`, just above, never sees it — that binding is `ref`'s own, never this identifier's).
      // `component.ts`'s `declareRiverpodRef` declares the local this resolves to, hoisted once per component,
      // the same way `context.mounted`'s `useMounted()` ref is. A subscription (`ref.watch`/`ref.listen`) is
      // refused separately, by name, before it ever reaches a call that would read this value (see the
      // `logic.MethodCall` case) — this only says what `ref` *is*, not that every use of it is supported yet.
      if (name === 'ref' && isWidgetRefType(node['type'] as Node | undefined)) {
        return 'ref';
      }

      // A **static const of a kit value type** — `Alignment.bottomRight`, `AlignmentDirectional.topStart`.
      // Dart writes these as `Type.member` on a class the kit mirrors, and the kit mirrors them as static
      // members for exactly this reason, so the lowering is the same text with an import attached.
      //
      // Guarded on both halves: the resolved type must be one the kit provides (its library is
      // `package:flutter/…`, the same test `logic.New` uses), *and* the dotted name's prefix must be that
      // type's own name. Without the second check a `Ref` of any Flutter-typed expression would be rewritten
      // into a member access that does not exist; with it, the only thing that matches is the shape this
      // branch is for. A kit type that does not export the member is caught by `tsc` in the build proof
      // (`TS2339`), which is what that test is for.
      if (typeof name === 'string' && isKitProvided(node['type'] as Node | undefined)) {
        const typeName = String((node['type'] as Node | undefined)?.['name'] ?? '');
        const [prefix, ...rest] = name.split('.');
        if (typeName !== '' && prefix === typeName && rest.length === 1) {
          return `${scope.module.use(RUNTIME, typeName)}.${identifierOf(rest[0]!)}`;
        }

        // The same shape, where Flutter's **holder** class is not its value type. `Curves.easeInOut` has
        // type `Curve`, not `Curves`; `Colors.white` has type `Color`. The check above requires the dotted
        // prefix to *be* the type's name, so it matches neither — and M4-H's build proof is the first
        // fixture to reach one, because M4-E hoists every `Colors.*` into a token before it gets here.
        //
        // Widened to: the resolved type is kit-provided, the name is `Holder.member`, and the holder is
        // pluralisation-adjacent to the type. Requiring a relationship at all is what keeps this from
        // rewriting every Flutter-typed reference into a member access that does not exist; a holder the
        // kit does not export is caught by `tsc` in the build proof, which is what that test is for.
        if (rest.length === 1 && prefix !== undefined && typeName !== '' && isHolderOf(prefix, typeName)) {
          return `${scope.module.use(RUNTIME, prefix)}.${identifierOf(rest[0]!)}`;
        }
      }

      if (
        name === 'Clipboard.setData' &&
        (node['library'] === undefined ||
          node['library'] === 'package:flutter/src/services/clipboard.dart' ||
          node['library'] === 'package:flutter/material.dart')
      ) {
        return `${scope.module.use(RUNTIME, 'Clipboard')}.setData`;
      }

      // Something the Dart SDK declares (`identical`, `Object.hash`, `double.infinity`): looked up by the library the analyzer
      // resolved it to, never by the bare name — a package or project function may be called `identical` too.
      if (typeof name === 'string' && typeof node['library'] === 'string') {
        const lowering = SDK_STATICS[`${node['library']}#${name}`];
        if (lowering !== undefined) return lowering(scope);
        // A `const` variable of a package this program does not extract (freezed's `freezed`, used as `x == freezed` to tell
        // "argument omitted"). Dart canonicalises constants, so the value is one object: an opaque token per declaration keeps its
        // identity and equality exactly. Nothing else is modelled — a member read or call on it has no receiver model and is
        // refused where it occurs.
        if (String(node['library']).startsWith('package:')) {
          const pkgModel = unsupportedPackageOf(node['library'], node['name']);
          if (pkgModel !== undefined) {
            scope.report(
              GeneratorDiagnosticCode.UnresolvedReference,
              'error',
              `\`${name}\` is from unsupported package \`${String(node['library'])}\`, so there is nothing to emit for it. ${packageRefusal(pkgModel)}`,
              idOf(node),
            );
            return REFUSED;
          }
          return `${scope.module.use(RUNTIME, 'dartConstToken')}(${JSON.stringify(`${node['library']}#${name}`)})`;
        }
      }

      // Otherwise the `Ref` names something outside the program — `notifyListeners()`, a top-level Dart
      // function, a package API. Emitting the bare name produces a file that does not compile, and picking a
      // plausible replacement is inventing. `notifyListeners` is the instructive case: under ADR-4 a signal
      // write *is* the notification, so the call is redundant — but "redundant" is a judgement about
      // ChangeNotifier's semantics, which belongs to whatever models them, not to a name lookup here.
      // A name the generator *knows* it cannot lower gets the capability diagnostic, not the generic one.
      // `Navigator.pushNamed` is the case that forced this: reporting "not declared in this program" blamed
      // the program for a gap the compiler owns — the analyzer had already emitted the `app.RouteTransition`
      // for that very call, and the kit's router was waiting for it.
      const missing = typeof name === 'string' ? missingCapabilityOf(name, undefined) : undefined;
      if (missing !== undefined) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          `\`${name}\` needs ${missing.capability}, which is not built yet. That work belongs to ` +
            `${OWNER_LABEL[missing.owner]}.` +
            (missing.workaround === undefined ? '' : ` For now: ${missing.workaround}.`),
          idOf(node),
        );
        return REFUSED;
      }

      const packageModel = unsupportedPackageOf((node['type'] as Node | undefined)?.['library'], (node['type'] as Node | undefined)?.['name']) ?? unsupportedPackageOf(node['library'], node['name']);
      scope.report(
        GeneratorDiagnosticCode.UnresolvedReference,
        'error',
        typeof name === 'string'
          ? `\`${name}\` is not declared in this program, so there is nothing to emit for it. ` +
            (packageModel !== undefined
              ? packageRefusal(packageModel)
              : name === 'context' && String((node['type'] as Node | undefined)?.['name'] ?? '') === 'BuildContext'
                ? 'It is a `BuildContext`, which a generated component does not have: a use of `Theme.of(context)`, ' +
                  '`MediaQuery.of(context)`, an `InheritedWidget`, or a design-system extension on `BuildContext` ' +
                  '(`context.colors`, `context.palette`, built on `Theme.of(this).extension<T>()`) needs the theme-extension ' +
                  'model, which is not built (ADR-0073: not implemented yet — a browser has CSS variables for it).'
                : 'It needs an override, or a pass that models what it means.')
          : 'a reference names neither a declaration in the program nor a name',
        idOf(node),
      );
      return REFUSED;
    }

    case 'logic.Binary': {
      const operator = String(node['operator'] ?? '');
      const left = emitExpression(node['left'] as Node, scope);
      const right = emitExpression(node['right'] as Node, scope);

      // `a == b` on two records is field-wise equality (ADR-0069).
      if (
        (operator === '==' || operator === '!=') &&
        left !== REFUSED &&
        right !== REFUSED &&
        String(((node['left'] as Node | undefined)?.['type'] as Node | undefined)?.['name'] ?? '').startsWith('(') &&
        String(((node['right'] as Node | undefined)?.['type'] as Node | undefined)?.['name'] ?? '').startsWith('(')
      ) {
        const eq = `${scope.module.use(RUNTIME, 'dartRecordEquals')}(${left}, ${right})`;
        return operator === '==' ? eq : `(!${eq})`;
      }

      // `a == b` on two `DateTime`s is "the same instant", not identity (M12, ADR-0066).
      if (
        (operator === '==' || operator === '!=') &&
        left !== REFUSED &&
        right !== REFUSED &&
        String((node['left'] as Node | undefined)?.['type'] && ((node['left'] as Node)['type'] as Node)['name']).replace(/\?$/, '') === 'DateTime' &&
        ((node['left'] as Node)['type'] as Node)['library'] === 'dart:core' &&
        String(((node['right'] as Node | undefined)?.['type'] as Node | undefined)?.['name'] ?? '').startsWith('DateTime')
      ) {
        return operator === '==' ? `${left}.$eq(${right})` : `(!${left}.$eq(${right}))`;
      }

      // An operator a general class declares (`Point operator +(Point other)`, `==`): a method call (M12).
      {
        const leftNode = node['left'] as Node | undefined;
        const classId = generalClassOf(leftNode?.['type'], scope);
        if (classId !== undefined && left !== REFUSED && right !== REFUSED) {
          const lookup = operator === '!=' ? '==' : operator;
          const declared = findMember(classId, lookup, generalView(scope));
          const mapped = OPERATOR_NAMES[lookup];
          if (declared !== undefined && declared.member['isOperator'] === true && mapped !== undefined) {
            const call = `${left}.${mapped}(${right})`;
            return operator === '!=' ? `(!${call})` : call;
          }
        }
      }

      if (operator in EQUALITY) return paren(`${left} ${EQUALITY[operator]} ${right}`);

      // `String * int` repeats the string (ADR-0054); JavaScript's `*` is `NaN`.
      if (operator === '*' && sdkTypeOf((node['left'] as Node | undefined)?.['type'] as Node | undefined) === 'String') {
        return `${scope.module.use(RUNTIME, 'strRepeat')}(${left}, ${right})`;
      }

      // Numeric operators whose JavaScript spelling differs (ADR-0050): folded when both operands are integer
      // literals, otherwise the checked helper for the operand types, otherwise the plain operator below.
      const folded = foldIntegerOperation(operator, node, scope);
      if (folded !== undefined) return folded;
      const lowered = lowerNumericOperation(
        operator,
        node['left'] as Node | undefined,
        node['right'] as Node | undefined,
        left,
        right,
        scope,
        node,
      );
      if (lowered !== undefined) return lowered;

      if (SAFE_BINARY.has(operator)) return paren(`${left} ${operator} ${right}`);
      if (operator === '/') {
        // Dart's `/` on two ints is double division — `7 / 2 == 3.5` — which is what JavaScript does anyway.
        return paren(`${left} / ${right}`);
      }
      if (operator === '??') {
        if (left.startsWith('"var(--fb-')) return left;
        return paren(`${left} ?? ${right}`);
      }

      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `the binary operator \`${operator}\` has no lowering to TypeScript that is known to preserve its ` +
          `Dart meaning. Emitting it unchanged would compute a value the author did not write.`,
        idOf(node),
      );
      return 'undefined';
    }

    case 'logic.Unary': {
      const operator = String(node['operator'] ?? '');
      const operand = emitExpression(node['operand'] as Node, scope);
      if (operator === '!' || operator === '-') return paren(`${operator}${operand}`);
      if (operator === '~') {
        const constant = integerLiteralOf(node['operand'] as Node | undefined);
        if (constant !== undefined) {
          const result = -constant - 1n;
          if (result >= -BigInt(Number.MAX_SAFE_INTEGER) && result <= BigInt(Number.MAX_SAFE_INTEGER)) {
            return result < 0n ? `(${result})` : String(result);
          }
        }
        if (sdkBaseTypeOf((node['operand'] as Node | undefined)?.['type'] as Node | undefined) === 'int') {
          return `${scope.module.use(RUNTIME, 'intNot')}(${operand})`;
        }
        if (operand !== REFUSED) {
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            '`~` is defined on `int` (exact, 64-bit — ADR-0050); this operand is not known to be one.',
            idOf(node),
          );
        }
        return REFUSED;
      }
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `the unary operator \`${operator}\` has no known lowering`,
        idOf(node),
      );
      return 'undefined';
    }

    case 'logic.Conditional':
      return paren(
        `${emitExpression(node['test'] as Node, scope)} ? ` +
          `${emitExpression(node['then'] as Node, scope)} : ` +
          `${emitExpression(node['otherwise'] as Node, scope)}`,
      );

    case 'logic.NullCheck': {
      // Two Dart forms in one node, told apart by `fallback`: `a ?? b` has one, `a!` does not. `!` asserts
      // non-null in both languages and erases in both; `??` is identical in both.
      const operand = emitExpression(node['operand'] as Node, scope);
      if (node['fallback'] === undefined) return `${operand}!`;
      // Phase 4A-4: a statically resolved `ThemeExtension` lookup emits a CSS `var(...)` string literal
      // which is never nullish — emitting `?? fallback` triggers TS2869 (unreachable right operand).
      if (operand.startsWith('"var(--fb-')) return operand;
      return paren(`${operand} ?? ${emitExpression(node['fallback'] as Node, scope)}`);
    }

    case 'logic.Intrinsic': {
      // `mounted` / `context.mounted` (ADR-0026) — both lower to this component's own `useMounted()`
      // ref. There is no other "which component" a flat React tree could ask about, which is why the
      // schema keeps the two facts distinct (a future target may answer them differently) while this
      // target answers them the same way.
      const local = scope.mountedLocal;
      if (local === undefined) {
        // The component emitter declares this whenever the tree reads an intrinsic, the same way
        // `routerLocal` is declared whenever it navigates. Unreachable from a whole component; reachable
        // only if a `logic.Intrinsic` is lowered from somewhere that has none.
        scope.report(
          GeneratorDiagnosticCode.UnresolvedReference,
          'error',
          'a mounted/context.mounted read is lowered outside a component, so there is no lifecycle ref ' +
            'in scope for it. It is declared per component; this read reached the generator from ' +
            'somewhere that has none.',
          idOf(node),
        );
        return 'undefined';
      }
      // `operand` (the context value, for `contextMounted`) is never evaluated. It carries no
      // information this lowering needs — both members read the same ref — and unlike a dropped
      // constructor argument, evaluating it anyway would not protect against a silent omission; it would
      // only risk refusing an otherwise-ordinary read that happens to be unresolvable on its own, such as
      // a bare `context` parameter (never bound in `Scope` — Spec v2.5 §A18.3 resolves a parameter by
      // name, and the build method's own `context` is not a declared parameter of anything the generator
      // tracks). A refusal here would be about a value this output never uses.
      return `${local}.current`;
    }

    case 'logic.PropertyAccess': {
      // Phase 4A-3: lower `Theme.of(context).extension<T>()!.field` and `?.field` against extracted
      // `ext.<Class>.<field>` tokens into CSS custom properties (`"var(--fb-ext-<Class>-<field>)"`).
      const extAccess = tryEmitThemeExtensionAccess(node, scope);
      if (extAccess !== undefined) return extAccess;
      if (node['extensionTarget'] !== undefined) return emitExtensionUse(node, scope, undefined) ?? REFUSED;
      // `x.runtimeType`, and the implicit `this.runtimeType`: the value's class (a runtime function, so it works on an `Object`-typed value).
      if (node['property'] === 'runtimeType' && node['receiver'] !== undefined) {
        const receiver = emitExpression(node['receiver'] as Node, scope);
        return receiver === REFUSED ? REFUSED : `${scope.module.use(RUNTIME, 'dartRuntimeType')}(${receiver})`;
      }
      // A member of a general class (M12): a real property or getter. Nothing to look up — TypeScript's own member access is the
      // lowering — and the M9-J refusal below is for classes this generator has no member model for.
      {
        const receiverForGeneral = node['receiver'] as Node | undefined;
        if (generalClassOf(receiverForGeneral?.['type'], scope) !== undefined) {
          const receiverText = emitExpression(receiverForGeneral as Node, scope);
          if (receiverText === REFUSED) return REFUSED;
          return `${receiverText}.${identifierOf(String(node['property'] ?? ''))}`;
        }
      }
      // Phase 4B-19: `dart:async` `Stream` terminal getters (`first`, `last`, `isEmpty`, `length`).
      // Strictly scoped to `library === 'dart:async' && bare name === 'Stream'` so collection getters are untouched.
      {
        const prop = String(node['property'] ?? '');
        const receiverForStream = node['receiver'] as Node | undefined;
        if (
          node['target'] === undefined &&
          (prop === 'first' || prop === 'last' || prop === 'isEmpty' || prop === 'length') &&
          (receiverForStream?.['type'] as Node | undefined)?.['library'] === 'dart:async' &&
          String((receiverForStream?.['type'] as Node | undefined)?.['name'] ?? '').split('<')[0] === 'Stream'
        ) {
          const receiverText = emitExpression(receiverForStream as Node, scope);
          if (receiverText === REFUSED) return REFUSED;
          return `${receiverText}.${prop}`;
        }
      }
      // Plain enums lower to their member-name string, so `enumVal.name` is the value itself.
      {
        const receiverForEnum = node['receiver'] as Node | undefined;
        const enumTypeName = String((receiverForEnum?.['type'] as Node | undefined)?.['name'] ?? '').replace(/\?$/, '');
        if (
          node['target'] === undefined &&
          node['property'] === 'name' &&
          enumTypeName !== '' &&
          scope.plainEnums?.has(enumTypeName) === true
        ) {
          return emitExpression(receiverForEnum as Node, scope);
        }
      }
      // A bounded getter helper's own body (ADR-0038, M9-Q): `this.count` — extracted as a
      // `PropertyAccess` whose own receiver is literally `this` (ADR-0033), never a bare `logic.Ref` the
      // way an implicit `count` is. The identical `self.<field>` rewrite `case 'logic.Ref':` already
      // performs for the implicit form, applied here for the explicit one — both reach the same field
      // target, and both must lower identically. Gated on `isSelfReceiver` (M10-B) — never on `target`
      // alone: `other.count`, where `other` is some OTHER same-class value (a parameter, say), carries
      // the identical `target` a genuine `this.count`/bare `count` read would, since `target` is pure
      // declaration provenance (ADR-0033), receiver-agnostic by design. Matching on `target` alone here
      // was a real, silent bug — `other.count` was being rewritten to `self.count`, a wrong value no
      // `tsc` check could ever catch (both sides are typed identically).
      if (scope.memberSelf !== undefined && typeof node['target'] === 'string' && isSelfReceiver(node['receiver'] as Node | undefined)) {
        const ownerClass = scope.node(scope.memberSelf.ownerClassId) as unknown as Node | undefined;
        const fields = Array.isArray(ownerClass?.['fields']) ? (ownerClass['fields'] as Node[]) : [];
        const field = fields.find((f) => f['id'] === node['target']);
        // `isEligibleStructuralField` (M10-B) — see the identical check in `case 'logic.Ref':` for the
        // full rationale: `this.field`'s own identity resolution is deliberately eligibility-agnostic
        // (M9-L), so a private/static/late field must be refused here, never silently rewritten.
        if (field !== undefined && !isEligibleStructuralField(field)) {
          const fieldName = typeof field['name'] === 'string' ? field['name'] : 'this field';
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${fieldName}\` is not part of the bounded, immutable field shape (ADR-0035) — private, ` +
              `static, late, or mutable fields are not exposed on the emitted structural object. ` +
              `Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
        if (field !== undefined) {
          const fieldName = typeof field['name'] === 'string' ? field['name'] : undefined;
          if (fieldName !== undefined) {
            return `${scope.memberSelf.selfName}.${identifierOf(fieldName)}`;
          }
        }
      }

      // A locally-owned store instance's signal/derived member (ADR-27) — `favorites.favoriteCount`.
      // Resolved by the node's own id, never by `target` alone: `target` names the *member* (shared by
      // every instance of the store), and the id is what distinguishes `left.count` from `right.count`.
      // `storeAccessRead` returns undefined for an ordinary property access, or one whose `target` names
      // an action (a tear-off is called, not read, and needs no subscription) — in which case this falls
      // through to the same `receiver.property` lowering it always had.
      const id = idOf(node);
      if (id !== undefined) {
        const resolved = scope.storeAccessRead(id);
        if (resolved !== undefined) return resolved;
      }

      // A `dart:core Duration`'s own getter (M8-V) — checked by the *receiver's* own resolved type,
      // never by the property's bare name, so an unrelated `.inSeconds` on some other value (or a
      // project-defined lookalike) is untouched and falls through to the ordinary lowering below.
      const receiverNode = node['receiver'] as Node | undefined;
      if (sdkTypeOf(receiverNode?.['type'] as Node | undefined) === 'Duration') {
        const property = String(node['property'] ?? '');
        const getter = Object.hasOwn(DURATION_GETTERS, property) ? DURATION_GETTERS[property] : undefined;
        const receiver = emitExpression(receiverNode, scope);
        if (receiver === REFUSED) return REFUSED;
        if (getter !== undefined) return getter(`${receiver}.inMilliseconds`);
        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          `\`Duration.${property}\` has no lowering. This generator supports ` +
            `\`inMilliseconds\`/\`inSeconds\`/\`inMinutes\`/\`inHours\` (M8-V) — the getters real evidence has ` +
            `needed so far. A different one needs its own evidence before it can be added.`,
          idOf(node),
        );
        return REFUSED;
      }

      // Any `StringBuffer` property (`length`, `isEmpty`, …): not modelled, refused by name rather than read off a runtime class that has none.
      if (node['target'] === undefined && sdkTypeOf(receiverNode?.['type'] as Node | undefined) === 'StringBuffer') {
        scope.report(GeneratorDiagnosticCode.UnsupportedExpression, 'error', unsupportedStringBufferMember(String(node['property'] ?? '')), idOf(node));
        return REFUSED;
      }

      // A `String` or numeric getter (ADR-0054): lowered by the receiver's resolved type, else refused by name. It used to
      // be emitted as the same-named JavaScript property, which does not exist: `s.isEmpty` was `undefined`.
      if (node['target'] === undefined) {
        const sdkReceiverType = sdkTypeOf(receiverNode?.['type'] as Node | undefined);
        const propertyName = String(node['property'] ?? '');
        if (sdkReceiverType === 'String' || sdkReceiverType === 'int' || sdkReceiverType === 'double' || sdkReceiverType === 'num') {
          const receiverText = emitExpression(receiverNode, scope);
          if (receiverText === REFUSED) return REFUSED;
          const lowered =
            sdkReceiverType === 'String'
              ? lowerStringProperty(propertyName, receiverText)
              : lowerNumericProperty(sdkReceiverType, propertyName, receiverText);
          if (lowered !== undefined) return lowered;
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            sdkReceiverType === 'String'
              ? unsupportedStringMember(propertyName)
              : unsupportedNumericProperty(sdkReceiverType, propertyName),
            idOf(node),
          );
          return REFUSED;
        }
        const controllerType = controllerTypeOf(receiverNode?.['type'] as Node | undefined);
        if (controllerType !== undefined) {
          const spec = CONTROLLER_MEMBERS[controllerType];
          if (spec.props.has(propertyName)) {
            const receiverText = emitExpression(receiverNode, scope);
            return receiverText === REFUSED ? REFUSED : `${receiverText}.${propertyName}`;
          }
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${controllerType}.${propertyName}\` has no lowering. This generator supports ${spec.summary} only. Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
      }

      // `oldWidget.tag` in `didUpdateWidget(oldWidget)` (ADR-0052): the previous props object.
      if (receiverNode?.['kind'] === 'logic.Ref' && scope.previousWidgets?.has(String(receiverNode['name'])) === true) {
        return `${identifierOf(String(receiverNode['name']))}.${identifierOf(String(node['property'] ?? ''))}`;
      }

      // `constraints.maxWidth` in a `LayoutBuilder` builder (ADR-0071): the four members a browser can state are the runtime's
      // own `LayoutConstraints`; the rest have no browser equivalent and are refused by name, not read as a guess.
      if (
        receiverNode?.['type'] !== undefined &&
        (receiverNode['type'] as Node)['library'] === 'package:flutter/src/rendering/box.dart' &&
        String((receiverNode['type'] as Node)['name'] ?? '').replace(/\?$/, '') === 'BoxConstraints'
      ) {
        const property = String(node['property'] ?? '');
        if (BOX_CONSTRAINT_MEMBERS.has(property)) return `${emitExpression(receiverNode, scope)}.${property}`;
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          `\`BoxConstraints.${property}\` has no browser equivalent: a laid-out box does not say whether its parent *forced* a ` +
            'size or merely allowed one, so the minimum sizes and the tight/normalized queries cannot be recovered. ' +
            `A builder can read ${[...BOX_CONSTRAINT_MEMBERS].join(', ')}. Owner: the constraint model (ADR-0071).`,
          idOf(node),
        );
        return REFUSED;
      }

      // `this.ref`/`this.state` (or any other explicit `this.`-qualified read) of a kit-superclass member
      // with no model of its own — checked before the M9-J refusal just below, which would otherwise
      // refuse it for having no `target` (`kitSuperclassMemberText`'s own doc).
      if (node['target'] === undefined) {
        const explicit = kitSuperclassMemberText(receiverNode, String(node['property'] ?? ''), scope);
        if (explicit !== undefined) return explicit;
      }

      // M9-J: a property read with no resolved `target` (so not a recognized store member, per the check
      // above), off a receiver that is itself a bare parameter read (`isParameterReceiver` — the only
      // shape whose emitted type is actually `typeTextOf`'s own `unknown`, never a local's tsc-inferred
      // one), whose type has no TypeScript representation, is a project-defined or external-package class
      // this generator has no member model for. Checked before `receiver` is emitted here — mirroring the
      // `ScaffoldMessenger`-family check below — so a chained `model.child.name` refuses once, at the
      // first unsupported edge (`model.child`, itself a parameter read), rather than once per level.
      const receiverTypeForMember = receiverNode?.['type'] as Node | undefined;
      if (
        node['target'] === undefined &&
        (isParameterReceiver(receiverNode, scope) || isKnownProjectClassReceiver(receiverTypeForMember)) &&
        isUnmodelledMemberReceiver(receiverTypeForMember)
      ) {
        const property = String(node['property'] ?? '');
        const receiverTypeName = String(receiverTypeForMember?.['name'] ?? 'this value');
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          `\`${property}\` reads a member of \`${receiverTypeName}\`, a class this generator has no member ` +
            `model for. FlutterBridge does not yet lower a project-defined or external-package class's own ` +
            `fields, getters or methods — this refuses reading a member of \`${receiverTypeName}\`, not ` +
            `carrying a \`${receiverTypeName}\` value, which is unaffected. Owner: ${OWNER_LABEL['generator']}.` +
            (unsupportedPackageOf(receiverTypeForMember?.['library'], receiverTypeForMember?.['name']) === undefined
              ? ''
              : ` ${packageRefusal(unsupportedPackageOf(receiverTypeForMember?.['library'], receiverTypeForMember?.['name']) as PackageModel)}`),
          idOf(node),
        );
        return REFUSED;
      }

      // Bounded getter execution (ADR-0038, M9-Q): `target` names an eligible, reachable explicit getter
      // — checked by looking the id up in `getterHelpers`, never re-derived from the receiver's own
      // shape here. There is no runtime prototype `doubled` property on the plain structural object this
      // generator emits for a project class, so the property spelling itself is never emitted; the getter
      // becomes a real function call over the receiver, evaluated exactly once (the receiver expression is
      // emitted a single time, below, and passed as that one call's own single argument — never inlined a
      // second time the way re-evaluating the getter's own body at each read would risk).
      //
      // `scope.projectClassGetterIds.has(...)` (M10-B) discriminates "target genuinely names a getter"
      // from "target names a field" — `target` alone cannot: a field never needs a helper and correctly
      // falls through to `receiver.field`, below, while a getter that IS eligible but was never emitted a
      // helper for (an async getter; a body referencing something unsupported) must refuse, never fall
      // through to `receiver.doubled`, a property the emitted structural object never has — a real,
      // pre-existing gap this milestone's own investigation found, live.
      if (typeof node['target'] === 'string' && scope.projectClassGetterIds.has(node['target'] as NodeId)) {
        const helper = scope.getterHelpers.get(node['target'] as NodeId);
        if (helper === undefined) {
          const property = String(node['property'] ?? 'this getter');
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${property}\` has no supported lowering for this read, even though its own declaration is ` +
              `otherwise eligible (ADR-0038). FlutterBridge does not yet lower this getter's own body.`,
            idOf(node),
          );
          return REFUSED;
        }
        const receiver = emitExpression(node['receiver'] as Node, scope);
        if (receiver === REFUSED) return REFUSED;
        const name = helper.path === scope.module.path ? helper.name : scope.module.use(helper.module, helper.name);
        return `${name}(${receiver})`;
      }

      const collectionProperty = lowerCollectionProperty(node, collectionDeps(scope));
      if (collectionProperty !== undefined) return collectionProperty;

      const receiver = emitExpression(node['receiver'] as Node, scope);
      return `${receiver}.${identifierOf(String(node['property'] ?? ''))}`;
    }

    case 'logic.MethodCall': {
      if (node['extensionTarget'] !== undefined) return emitExtensionUse(node, scope, []) ?? REFUSED;

      // A Riverpod `.family`/`.autoDispose` static-builder chain's trailing `.call(create)` — `Provider.family<T,
      // A>((ref, arg) => …)`, `FutureProvider.autoDispose.family<T, A>(…)`, `StateNotifierProvider.family<N, S,
      // A>(…)`, `Provider.autoDispose<T>(…)` — checked, and lowered, before the receiver is emitted: the receiver
      // is a builder value (`ProviderFamilyBuilder`, …) with no runtime mirror of its own; only the whole chain,
      // read off its own resolved type, means anything (`riverpod_family.ts`). And a family *applied* to its
      // argument — `itemByIdProvider('a')` — which reaches the analyzer as the identical `method: 'call'` shape
      // Dart gives any callable-class value, and needs its own check beside the existing `isFunctionType` one
      // (that one only ever recognizes Dart's own `Function` type, never a package's callable class).
      if (node['method'] === 'call') {
        const callReceiver = node['receiver'] as Node | undefined;
        const shape = riverpodBuilderShapeOf(callReceiver?.['type'] as Node | undefined);
        if (shape !== undefined) return lowerRiverpodBuilderConstruction(node, shape, scope);
        if (callReceiver !== undefined && isRiverpodFamilyValue(callReceiver['type'] as Node | undefined)) {
          const familyText = emitExpression(callReceiver, scope);
          if (familyText === REFUSED) return REFUSED;
          return `${familyText}(${emitArguments(node['args'], scope)})`;
        }
      }

      // A call on a general class (M12): a real method call, its arguments ordered by the method's own signature.
      {
        const receiverNode = node['receiver'] as Node | undefined;
        const classId = generalClassOf(receiverNode?.['type'], scope);
        if (classId !== undefined && receiverNode !== undefined) {
          const receiverText = emitExpression(receiverNode, scope);
          if (receiverText === REFUSED) return REFUSED;
          const methodName = String(node['method'] ?? '');
          const found = findMember(classId, methodName, generalView(scope));
          if (found !== undefined) {
            const ordered = generalCallArguments(asArray(found.member['params']) as Node[], node, scope, `\`${methodName}\``);
            if (ordered === undefined) return REFUSED;
            const call = `${receiverText}.${identifierOf(methodName)}(${ordered.join(', ')})`;
            const held = objectSignalOf(receiverNode, scope);
            return held === undefined ? call : `${scope.module.use(RUNTIME, 'touchAfter')}(${held}, ${call})`;
          }
          // Not declared by a general class in the chain (`toString`, `hashCode`, an inherited framework member): only a call with
          // positional arguments can be passed through unchanged.
          if (node['namedArgs'] === undefined) {
            const args = emitArguments(node['args'], scope);
            return `${receiverText}.${identifierOf(methodName)}(${args})`;
          }
        }
      }
      // A `ScaffoldMessenger`-family call (ADR-0030) — checked, and lowered, *before* the receiver is
      // emitted: there is no runtime component for `.of(context)` itself (the messenger collapses into
      // "the one root host"), so emitting the receiver here would spuriously refuse it
      // (`missingCapabilityOf('ScaffoldMessenger.of', ...)`) even on a call this generator does support.
      if (isScaffoldMessengerCall(node)) {
        return lowerScaffoldMessengerCall(node, scope);
      }

      // `ref.watch`/`ref.listen` inside a `ConsumerWidget`/`ConsumerState` — a *subscription*, which needs to be a hook,
      // hoisted to the top of the component exactly as `declareLocalSignals` already hoists a signal read (ADR-0048,
      // extended to Riverpod's own `ref` by `component.ts`'s `declareRiverpodWatches`/`declareRiverpodListens`, which
      // run — and so populate `riverpodWatchLocal`/`isHoistedRiverpodListen` — before this node is ever reached).
      // Checked, and resolved or refused, before the receiver (`ref`) is even emitted: `ref` itself resolves fine
      // (`declareRiverpodRef` gives every other `ref.*` call somewhere to read it from), and routing through the
      // generic "not declared" fallback would blame the wrong thing. `ref.read`/`.invalidate`/`.refresh`/`.onDispose`
      // are not subscriptions and are not touched here (`docs/m14/riverpod-usage-matrix.md` §3–4).
      {
        const method = String(node['method'] ?? '');
        const refReceiver = node['receiver'] as Node | undefined;
        if ((method === 'watch' || method === 'listen') && isWidgetRefType(refReceiver?.['type'] as Node | undefined)) {
          const callId = idOf(node);
          if (method === 'watch') {
            const local = callId === undefined ? undefined : scope.riverpodWatchLocal?.(callId);
            if (local !== undefined) return local;
          } else if (callId !== undefined && scope.isHoistedRiverpodListen?.(callId) === true) {
            // Its subscription already runs as the hoisted `useListen(...)`; this occurrence's own value is never
            // read in either real corpus (`declareRiverpodListens`'s own doc) — `statement.ts` skips the common
            // bare-statement case entirely, and this is the harmless fallback for any other position.
            return 'undefined';
          }
          // Already reported, by its own span, by `declareRiverpodWatches`/`declareRiverpodListens` (a call
          // reached only from a callback or a list template was never even offered to them, and gets the
          // generic message below instead — accurate either way, just not duplicated when it was).
          if (callId !== undefined && scope.isRiverpodHoistRefused?.(callId) === true) return REFUSED;
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`ref.${method}\` subscribes this widget to a provider, which needs to become a hook, hoisted to the top ` +
              'of the component (ADR-0048\'s own rule, extended to Riverpod\'s `ref`) — but this one is reached only ' +
              'from inside a callback or a list item template, where a hook cannot run unconditionally, so it cannot ' +
              `be hoisted there either. \`ref.read\`, \`.invalidate\`, \`.refresh\` and \`.onDispose\` do not need this ` +
              `and are supported. Missing capability: hoisting \`ref.${method}\` out of that position. Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
        if (method === 'listenManual' && isWidgetRefType(refReceiver?.['type'] as Node | undefined)) {
          const namedArgs = (node['namedArgs'] ?? {}) as Record<string, Node>;
          const namedKeys = Object.keys(namedArgs).sort();
          const argsNodes = asArray(node['args']);
          if (argsNodes.length !== 2) {
            scope.report(
              GeneratorDiagnosticCode.UnsupportedCapability,
              'error',
              `\`ref.listenManual\` expects exactly 2 positional arguments (\`provider\`, \`listener\`), received ${argsNodes.length}.`,
              idOf(node),
            );
            return REFUSED;
          }
          const unknown = namedKeys.filter((k) => k !== 'fireImmediately' && k !== 'onError');
          if (unknown.length > 0) {
            scope.report(
              GeneratorDiagnosticCode.UnsupportedCapability,
              'error',
              `\`ref.listenManual\` received unsupported named argument(s): ${unknown.join(', ')}. Only \`fireImmediately\` and \`onError\` are supported.`,
              idOf(node),
            );
            return REFUSED;
          }
          const receiverText = emitExpression(refReceiver as Node, scope);
          const args = argsNodes.map((a) => emitExpression(a, scope));
          if (receiverText === REFUSED || args.includes(REFUSED)) return REFUSED;
          const optionParts: string[] = [];
          if (Object.hasOwn(namedArgs, 'fireImmediately')) {
            const fireText = emitExpression(namedArgs['fireImmediately'] as Node, scope);
            if (fireText === REFUSED) return REFUSED;
            optionParts.push(`fireImmediately: ${fireText}`);
          }
          if (Object.hasOwn(namedArgs, 'onError')) {
            const onErrorText = emitExpression(namedArgs['onError'] as Node, scope);
            if (onErrorText === REFUSED) return REFUSED;
            optionParts.push(`onError: ${onErrorText}`);
          }
          if (optionParts.length > 0) {
            return `${receiverText}.listenManual(${args.join(', ')}, { ${optionParts.join(', ')} })`;
          }
          return `${receiverText}.listenManual(${args.join(', ')})`;
        }
        if (
          (method === 'take' ||
            method === 'map' ||
            method === 'where' ||
            method === 'skip' ||
            method === 'distinct' ||
            method === 'takeWhile' ||
            method === 'skipWhile' ||
            method === 'expand' ||
            method === 'handleError' ||
            method === 'toList' ||
            method === 'any' ||
            method === 'every' ||
            method === 'contains' ||
            method === 'fold' ||
            method === 'reduce' ||
            method === 'forEach' ||
            method === 'drain') &&
          (refReceiver?.['type'] as Node | undefined)?.['library'] === 'dart:async' &&
          String((refReceiver?.['type'] as Node | undefined)?.['name'] ?? '').split('<')[0] === 'Stream'
        ) {
          const namedArgs = (node['namedArgs'] ?? {}) as Record<string, Node>;
          const args = asArray(node['args']);
          if (method === 'handleError') {
            const namedKeys = Object.keys(namedArgs);
            const invalidNamed = namedKeys.filter((k) => k !== 'test');
            if (args.length !== 1 || invalidNamed.length > 0) {
              scope.report(
                GeneratorDiagnosticCode.UnsupportedCapability,
                'error',
                invalidNamed.length > 0
                  ? `\`Stream.handleError\` received unsupported named argument(s): ${invalidNamed.join(', ')}. Only \`test\` is supported.`
                  : '`Stream.handleError` accepts exactly one positional argument (`onError`) and optional named `test`.',
                idOf(node),
              );
              return REFUSED;
            }
            const receiverText = emitExpression(refReceiver as Node, scope);
            const onErrorText = emitExpression(args[0] as Node, scope);
            if (receiverText === REFUSED || onErrorText === REFUSED) return REFUSED;
            if (Object.hasOwn(namedArgs, 'test')) {
              const testText = emitExpression(namedArgs['test'] as Node, scope);
              if (testText === REFUSED) return REFUSED;
              return `${receiverText}.handleError(${onErrorText}, { test: ${testText} })`;
            }
            return `${receiverText}.handleError(${onErrorText})`;
          }
          const validArity =
            method === 'toList'
              ? args.length === 0
              : method === 'distinct' || method === 'drain'
                ? args.length <= 1
                : method === 'fold'
                  ? args.length === 2
                  : args.length === 1;
          if (Object.keys(namedArgs).length > 0 || !validArity) {
            scope.report(
              GeneratorDiagnosticCode.UnsupportedCapability,
              'error',
              method === 'toList'
                ? '`Stream.toList` accepts zero arguments.'
                : method === 'distinct'
                  ? '`Stream.distinct` accepts zero or one positional argument (`equals`) and no named arguments.'
                  : method === 'drain'
                    ? '`Stream.drain` accepts zero or one positional argument (`futureValue`) and no named arguments.'
                    : method === 'fold'
                      ? '`Stream.fold` accepts exactly two positional arguments (`initialValue`, `combine`) and no named arguments.'
                      : `\`Stream.${method}\` accepts exactly one positional argument and no named arguments.`,
              idOf(node),
            );
            return REFUSED;
          }
          const receiverText = emitExpression(refReceiver as Node, scope);
          const emittedArgs = args.map((a) => emitExpression(a as Node, scope));
          if (receiverText === REFUSED || emittedArgs.includes(REFUSED)) return REFUSED;
          return `${receiverText}.${method}(${emittedArgs.join(', ')})`;
        }
      }

      // A `List`/`Set`/`Map`/`Iterable` receiver goes to the exact-Dart collection lowering (ADR-0051) *before*
      // anything else touches it — including the subscript fast path below, which emitted `map['a']` for a `Map` and
      // so read `undefined` where Dart reads the value.
      if (node['target'] === undefined && node['method'] === 'toString' && asArray(node['args']).length === 0) {
        // `list.toString()` / `map.toString()` print what interpolation does (ADR-0073) — for element types whose Dart text is reproducible.
        const collectionType = sdkTypeOf((node['receiver'] as Node | undefined)?.['type'] as Node | undefined);
        const shape = collectionType === undefined ? undefined : printShapeOf(collectionType);
        if (shape !== undefined && SDK_COLLECTIONS.has(collectionType!.split('<')[0] as string)) {
          const receiverText = emitExpression(node['receiver'] as Node, scope);
          return receiverText === REFUSED ? REFUSED : `${scope.module.use(RUNTIME, 'dartToString')}(${receiverText}, ${shape})`;
        }
      }
      if (node['target'] === undefined) {
        const collection = lowerCollectionMethod(node, collectionDeps(scope));
        if (collection !== undefined) return collection;
      }

      const receiver = emitExpression(node['receiver'] as Node, scope);
      // A method of a package class the kit mirrors (`dio.get(path, queryParameters: …)`): positional arguments, then the named ones as one options
      // object — the kit's convention, which its class declares (ADR-0075).
      const kitReceiver = kitPackageClass((node['receiver'] as Node | undefined)?.['type'] !== undefined ? ((node['receiver'] as Node)['type'] as Node)['library'] : undefined, ((node['receiver'] as Node | undefined)?.['type'] as Node | undefined)?.['name']);
      if (kitReceiver !== undefined && node['target'] === undefined && receiver !== REFUSED) {
        const positional = asArray(node['args']).map((argument) => emitExpression(argument, scope));
        const named = (node['namedArgs'] ?? {}) as Record<string, Node>;
        const members = Object.keys(named).sort().map((key) => `${identifierOf(key)}: ${emitExpression(named[key] as Node, scope)}`);
        if (positional.includes(REFUSED) || members.some((m) => m.endsWith(REFUSED))) return REFUSED;
        const object = members.length === 0 ? [] : [`{ ${members.join(', ')} }`];
        // The type argument Dart inferred (`get<Map<String, dynamic>>` → `Future<Response<Map<String, dynamic>>>`) is the response's data type.
        const resultName = String((node['type'] as Node | undefined)?.['name'] ?? '');
        const responseOf = /^Future<Response<(.*)>>$/s.exec(resultName);
        const typeArgument =
          responseOf === null
            ? ''
            : `<${typeTextOf({ name: responseOf[1] as string, nullable: (responseOf[1] as string).endsWith('?') }, (rt) => scope.module.use(RUNTIME, rt))}>`;
        // A property name may be a reserved word (`delete`); the runtime class spells it as Dart does.
        return `${receiver}.${String(node['method'] ?? '')}${typeArgument}(${[...positional, ...object].join(', ')})`;
      }
      const method = String(node['method'] ?? '');
      if (node['target'] === undefined && receiver !== REFUSED) {
        const controllerType = controllerTypeOf((node['receiver'] as Node | undefined)?.['type'] as Node | undefined);
        if (controllerType !== undefined) {
          const spec = CONTROLLER_MEMBERS[controllerType];
          const posArgs = asArray(node['args']);
          const namedMap = (node['namedArgs'] as Record<string, unknown> | undefined) ?? {};
          const namedKeys = Object.keys(namedMap);
          const hasNamed = namedKeys.length > 0;
          const hasArgs = posArgs.length > 0 || hasNamed;
          if (!hasArgs && spec.methods.has(method)) return `${receiver}.${method}()`;
          const arities =
            spec.argMethods !== undefined && Object.hasOwn(spec.argMethods, method)
              ? spec.argMethods[method]
              : undefined;
          if (!hasNamed && arities !== undefined && arities.includes(posArgs.length)) {
            const argTexts = posArgs.map((arg) => emitExpression(arg as Node, scope));
            return argTexts.includes(REFUSED) ? REFUSED : `${receiver}.${method}(${argTexts.join(', ')})`;
          }
          if (posArgs.length === 0 && spec.namedMethods?.has(method)) {
            if (!hasNamed) return `${receiver}.${method}()`;
            const entries: string[] = [];
            for (const key of namedKeys.sort()) {
              const val = emitExpression(namedMap[key] as Node, scope);
              if (val === REFUSED) return REFUSED;
              entries.push(`${identifierOf(key)}: ${val}`);
            }
            return `${receiver}.${method}({ ${entries.join(', ')} })`;
          }
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${controllerType}.${method}\` has no lowering${hasArgs ? ' with these arguments' : ''}. This generator supports ${spec.summary}. Owner: ${OWNER_LABEL['generator']}.`,
            idOf(node),
          );
          return REFUSED;
        }
      }
      refuseNamedArgs(node, scope);

      // Dart's subscript. `a[b]` **is** `a.operator[](b)` — the language says so, the analyzer resolves it
      // to that operator, and M4-H models it as the method call it is rather than as an opaque expression.
      // JavaScript spells the same operator the same way, so the lowering is the subscript back again.
      //
      // Without this the generic branch below emitted `a.__(b)`: `identifierOf('[]')` sanitises the brackets
      // into underscores, producing a method call on a name nothing declares. That is what the build proof
      // caught the first time a real `items[index]` reached the generator.
      if (method === '[]') {
        const args = asArray(node['args']);
        if (args.length === 1) {
          // On a `dynamic` receiver the operator is the *runtime* type's — a decoded JSON value is a `Map` or a `List` — so it is resolved at runtime.
          const receiverType = (node['receiver'] as Node | undefined)?.['type'] as Node | undefined;
          const staticName = String(receiverType?.['name'] ?? '').replace(/\?$/, '');
          if (staticName === 'dynamic') {
            return `${scope.module.use(RUNTIME, 'dartIndex')}(${receiver}, ${emitExpression(args[0] as Node, scope)})`;
          }
          return `${receiver}[${emitExpression(args[0] as Node, scope)}]`;
        }
      }

      // `x.toString()` on a `dynamic`/`Object` receiver: Dart's text for what it holds (a `Map` prints as `{a: 1}`), with `null` printing `null`.
      if (node['target'] === undefined && receiver !== REFUSED && method === 'toString' && asArray(node['args']).length === 0) {
        const staticType = String(((node['receiver'] as Node | undefined)?.['type'] as Node | undefined)?.['name'] ?? '').replace(/\?$/, '');
        if (staticType === 'dynamic' || staticType === 'Object') return `${scope.module.use(RUNTIME, 'dartToStringDynamic')}(${receiver})`;
      }

      // A `String` method (ADR-0054), by the receiver's resolved type; `f.call(x)` on a function value; and a `Future`'s
      // `catchError`/`whenComplete`, which a `Promise` spells `catch`/`finally`.
      if (node['target'] === undefined && receiver !== REFUSED) {
        const receiverNodeForSdk = node['receiver'] as Node | undefined;
        const receiverTypeForSdk = receiverNodeForSdk?.['type'] as Node | undefined;
        const argNodes = asArray(node['args']) as Node[];
        if (sdkTypeOf(receiverTypeForSdk) === 'StringBuffer') return lowerStringBufferCall(node, method, receiver, argNodes, scope);
        if (sdkTypeOf(receiverTypeForSdk) === 'String') {
          const argTexts = argNodes.map((a) => emitExpression(a, scope));
          if (argTexts.includes(REFUSED)) return REFUSED;
          const lowered = lowerStringMethod(method, receiver, argNodes, argTexts, sdkDeps(scope));
          if (lowered !== undefined) return lowered;
          scope.report(GeneratorDiagnosticCode.UnsupportedExpression, 'error', unsupportedStringMember(method), idOf(node));
          return REFUSED;
        }
        if (method === 'call' && isFunctionType(receiverTypeForSdk)) {
          return `${receiver}(${emitArguments(node['args'], scope)})`;
        }
        if (isFutureType(receiverTypeForSdk) && (method === 'catchError' || method === 'whenComplete')) {
          return `${receiver}.${method === 'catchError' ? 'catch' : 'finally'}(${emitArguments(node['args'], scope)})`;
        }
      }

      // A `dart:core int`/`double`/`num` numeric method (M8-V) — checked by the *receiver's* own
      // resolved type, never by the method's bare name, so a project-defined class's own same-named
      // method (`FakeNumber.toDouble()`) is untouched and falls through to the ordinary lowering below.
      const receiverType = sdkTypeOf((node['receiver'] as Node | undefined)?.['type'] as Node | undefined);
      if (receiverType === 'int' || receiverType === 'double' || receiverType === 'num') {
        const rawArgs = asArray(node['args']);

        // `int.toDouble()`/`num.toDouble()` — a semantic no-op. JavaScript's `number` already IS the
        // IEEE-754 double Dart's own `double` is; the value does not change representation crossing this
        // call, for the same JS-safe-integer domain this project already restricts every Dart `int` to
        // (D2/ADR-5 — an int beyond 2^53 is refused at the canonical-encoding layer, before this is ever
        // reached). No cast, no wrapper: the receiver's own already-emitted text is the whole answer.
        if (method === 'toDouble' && rawArgs.length === 0) return receiver;

        // `int.remainder(other)`/`num.remainder(other)` — Dart's own truncating remainder (same sign as
        // the dividend: `this == (this ~/ other) * other + this.remainder(other)`), which is exactly
        // JavaScript's own `%` — *not* Dart's own `%` operator, which `logic.Assign`'s own doc already
        // warns is different from JavaScript's (`-7 % 3` is `2` in Dart, `-1` in JS). `.remainder()` and
        // `%` are two different Dart operations; only `.remainder()` matches JS's `%`, and that identity
        // is what is used here, not an approximation of the other one.
        if (method === 'remainder' && rawArgs.length === 1) {
          const arg = emitExpression(rawArgs[0] as Node, scope);
          if (arg === REFUSED) return REFUSED;
          return `(${receiver} % ${arg})`;
        }

        // `double.toStringAsFixed(n)`/`num.toStringAsFixed(n)` → `.toFixed(n)`. Both Dart's `double` and
        // JavaScript's `number` are IEEE-754 binary64 — the same bits, not merely similar ones — so for
        // a finite, non-NaN value the two formatters diverge only at the same binary-representation
        // rounding boundaries either language already has (documented, not silently assumed — M8-V's own
        // milestone doc §14 records the comparison this claim rests on). `NaN`/`Infinity` are not
        // specially handled: both languages already format them as `"NaN"`/`"Infinity"`, the identical
        // text, so no extra branch is needed to keep that case honest.
        if (method === 'toStringAsFixed' && rawArgs.length === 1) {
          const arg = emitExpression(rawArgs[0] as Node, scope);
          if (arg === REFUSED) return REFUSED;
          return `${receiver}.toFixed(${arg})`;
        }

        // `round`/`floor`/`ceil`/`truncate`/`toInt` (ADR-0070): Dart's rounding is half away from zero and every one throws
        // for NaN and the infinities, which `Math.round` and friends do not; checked against real Dart's answers.
        // `roundToDouble`/`floorToDouble`/`truncateToDouble`: the same operations, but the result is a *double* — no range check, `NaN`/`±Infinity`
        // pass through, and a zero result keeps its sign — so they are their own helpers, not `numRound` and friends (checked against real Dart).
        // Whatever the receiver holds (an `int` included), the result is a double, so a `num` receiver is not ambiguous here as it is for `toString`.
        const roundingToDouble: Record<string, string> = {
          roundToDouble: 'numRoundToDouble', floorToDouble: 'numFloorToDouble', truncateToDouble: 'numTruncateToDouble',
        };
        if (Object.hasOwn(roundingToDouble, method) && rawArgs.length === 0) {
          return `${scope.module.use(RUNTIME, roundingToDouble[method] as string)}(${receiver})`;
        }

        // `int.toRadixString(radix)`: the digits in `radix`, lower-case, `-` for a negative value; a radix outside 2–36 throws, as Dart's does.
        if (method === 'toRadixString' && receiverType === 'int' && rawArgs.length === 1) {
          const radix = emitExpression(rawArgs[0] as Node, scope);
          if (radix === REFUSED) return REFUSED;
          return `${scope.module.use(RUNTIME, 'intToRadixString')}(${receiver}, ${radix})`;
        }

        const rounding: Record<string, string> = {
          round: 'numRound', floor: 'numFloor', ceil: 'numCeil', truncate: 'numTruncate', toInt: 'numTruncate',
        };
        const roundingHelper = Object.hasOwn(rounding, method) ? rounding[method] : undefined;
        if (roundingHelper !== undefined && rawArgs.length === 0) return `${scope.module.use(RUNTIME, roundingHelper)}(${receiver})`;

        // `int.toString()` and `double.toString()`: Dart's text of the value. An `int` is a JavaScript-safe integer here (see `toDouble`
        // above), and `String(n)` of one is Dart's own digits (`-5` → `-5`, `0` → `0`; JavaScript switches to exponent notation only from
        // 1e21, far past 2^53, and `String(-0)` is `0`, which is Dart's `0`). A `double` prints as interpolating it does — `doubleToString`
        // (`1.0`, not `1`). A `num` is an int or a double and a JavaScript number cannot say which, so it stays refused, exactly as
        // interpolating one is. A *nullable* `int` prints `null` for null (`dartToStringDynamic`, whose integer text is the same);
        // a nullable `double` has no such helper and is refused. `toRadixString`/`toStringAsExponential`/... are different methods.
        if (method === 'toString' && rawArgs.length === 0 && (receiverType === 'int' || receiverType === 'double')) {
          const typeOfReceiver = (node['receiver'] as Node | undefined)?.['type'] as Node | undefined;
          const nullableReceiver = typeOfReceiver?.['nullable'] === true || String(typeOfReceiver?.['name'] ?? '').endsWith('?');
          if (receiverType === 'int') {
            return nullableReceiver ? `${scope.module.use(RUNTIME, 'dartToStringDynamic')}(${receiver})` : `String(${receiver})`;
          }
          if (!nullableReceiver) return `${scope.module.use(RUNTIME, 'doubleToString')}(${receiver})`;
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            '`double?.toString()` prints `null` for a null receiver and `1.0`-style text otherwise, and no helper does both. ' +
              'Test for null first, or use `x?.toString()`.',
            idOf(node),
          );
          return REFUSED;
        }

        // `abs()` is `Math.abs` on the same IEEE-754 value; `clamp(lower, upper)` orders by `compareTo` (see `numClamp`).
        if (method === 'abs' && rawArgs.length === 0) return `Math.abs(${receiver})`;
        if (method === 'clamp' && rawArgs.length === 2) {
          const lower = emitExpression(rawArgs[0] as Node, scope);
          const upper = emitExpression(rawArgs[1] as Node, scope);
          if (lower === REFUSED || upper === REFUSED) return REFUSED;
          return `${scope.module.use(RUNTIME, 'numClamp')}(${receiver}, ${lower}, ${upper})`;
        }

        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          `\`${receiverType}.${method}\` has no lowering. This generator supports \`toDouble\`, ` +
            `\`toStringAsFixed\`, \`remainder\`, \`round\`, \`floor\`, \`ceil\`, \`truncate\`, \`toInt\`, \`abs\` and ` +
            `\`clamp\`, \`roundToDouble\`, \`floorToDouble\` and \`truncateToDouble\` on a \`dart:core\` numeric value, \`toRadixString\` on an ` +
            `\`int\`, and \`toString\` on an \`int\` or a \`double\` (not a \`num\`, which cannot say which it is) — the methods real evidence ` +
            `has needed so far. A different one ` +
            `needs its own evidence before it can be added.`,
          idOf(node),
        );
        return REFUSED;
      }

      // Bounded structural instance method execution (ADR-0039, M10-A): `target` names an eligible method
      // — checked by looking the id up in `methodHelpers`, never re-derived from the receiver's own shape
      // here, mirroring `logic.PropertyAccess`'s own getter-helper lookup above. There is no runtime
      // prototype `multiply` method on the plain structural object this generator emits for a project
      // class, so the method spelling itself is never emitted; the call becomes a real function call over
      // the receiver and its own arguments, each evaluated exactly once, in the same left-to-right order
      // Dart's own call already had (`receiver`, already emitted above, then every argument, below —
      // neither re-ordered nor duplicated).
      if (
        receiver !== REFUSED &&
        typeof node['target'] === 'string' &&
        scope.projectClassMethodIds.has(node['target'] as NodeId)
      ) {
        const helper = scope.methodHelpers.get(node['target'] as NodeId);
        if (helper === undefined) {
          // Eligible per the Dart extractor's own gate (ADR-0039) but this generator's own re-check
          // declined to emit a helper for it (an `async` method, a block body with an unsupported
          // construct) — `BRG3013`, never the naive `receiver.method(args)` lowering below, which would
          // call a method the emitted structural object never actually has. Falling through here would
          // reopen, for this narrower gate, exactly the silent-wrong-code shape the M9-R closure fix
          // exists to prevent.
          scope.report(
            GeneratorDiagnosticCode.UnsupportedCapability,
            'error',
            `\`${method}\` has no supported lowering for this call, even though its own declaration is ` +
              `otherwise eligible (ADR-0039). FlutterBridge does not yet lower this method's own body.`,
            idOf(node),
          );
          return REFUSED;
        }
        const args = emitArguments(node['args'], scope);
        const name = helper.path === scope.module.path ? helper.name : scope.module.use(helper.module, helper.name);
        return `${name}(${receiver}${args === '' ? '' : `, ${args}`})`;
      }

      // M9-J: the same unmodelled-receiver refusal `logic.PropertyAccess` reports (see its own comment),
      // for a method call rather than a property read. Guarded on `receiver !== REFUSED`: the receiver was
      // already emitted above (line-eager in this case, unlike `PropertyAccess`'s own deferred evaluation),
      // so a receiver that is itself an unmodelled member access — `model.child.compute()`, where `.child`
      // already refused — already reported its own, more specific diagnostic; this avoids a second, less
      // specific one cascading on top of it (milestone brief §16). Still guarded on `node['target'] ===
      // undefined`, exactly as before ADR-0039: a `target` naming a project-class method already returned,
      // just above; a `target` naming something else this refusal has never covered (a store instance's
      // own action call, `_storeMemberTarget`, M7-N/ADR-27) must keep skipping this check completely
      // unchanged, the same way it always has — a store's own generated shape has a real, callable method,
      // and `receiver.method(args)`, below, is the correct lowering for it.
      const methodReceiverNode = node['receiver'] as Node | undefined;
      const methodReceiverType = methodReceiverNode?.['type'] as Node | undefined;
      if (
        receiver !== REFUSED &&
        node['target'] === undefined &&
        (isParameterReceiver(methodReceiverNode, scope) || isKnownProjectClassReceiver(methodReceiverType)) &&
        isUnmodelledMemberReceiver(methodReceiverType)
      ) {
        const methodReceiverTypeName = String(methodReceiverType?.['name'] ?? 'this value');
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          `\`${method}\` calls a member of \`${methodReceiverTypeName}\`, a class this generator has no ` +
            `member model for. FlutterBridge does not yet lower a project-defined or external-package ` +
            `class's own fields, getters or methods — this refuses calling a member of ` +
            `\`${methodReceiverTypeName}\`, not carrying a \`${methodReceiverTypeName}\` value, which is ` +
            `unaffected. Owner: ${OWNER_LABEL['generator']}.`,
          idOf(node),
        );
        return REFUSED;
      }

      // A collection method with no row in `collections.ts`: refused by name, never emitted as the JavaScript method of
      // the same name (ADR-0051; `LOWERED_LIST_METHODS` of ADR-0049 is superseded by the tables there).
      const collection = collectionKindOf(methodReceiverType, collectionDeps(scope));
      if (receiver !== REFUSED && node['target'] === undefined && collection !== undefined) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          unsupportedCollectionMethod(collection, method),
          idOf(node),
        );
        return REFUSED;
      }

      const args = emitArguments(node['args'], scope);
      return `${receiver}.${identifierOf(method)}(${args})`;
    }

    case 'logic.Call': {
      // `ScaffoldMessenger.of(context)` (ADR-0030) — checked, and lowered, *before* the callee is
      // emitted, for the identical reason `logic.MethodCall`'s own check runs first: there is no kit
      // export for `ScaffoldMessengerState`, so emitting the callee would spuriously refuse a call this
      // generator does support (`final m = ScaffoldMessenger.of(context); m.showSnackBar(...)`, one
      // level of local-variable indirection, ADR-0030 §6/G13). Recognized by the call's own *resolved
      // return type* alone — `ScaffoldMessengerState` has no public constructor and no other factory in
      // real Flutter, so any expression of this type is this call, whatever its own callee's shape.
      if (isFlutterType(node['type'] as Node | undefined, 'ScaffoldMessengerState')) {
        const snackbarHost = scope.snackbarHostLocal;
        if (snackbarHost !== undefined) return snackbarHost;
        // Defensive only, mirroring `lowerScaffoldMessengerCall`'s own fallback: `declareSnackbarHost`
        // hoists this hook whenever *any* recognized call is reachable, and this expression only ever
        // reaches generated output alongside at least one (this milestone does not support acquiring a
        // messenger and never calling anything on it).
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          'this needs the snack bar host, which this component did not hoist. That is a defect in the ' +
            'generator, not in the program.',
          idOf(node),
        );
        return REFUSED;
      }

      const target = node['callee'];
      if ((target as Node | undefined)?.['kind'] === 'logic.Ref' && (target as Node)['name'] === 'Theme.of') {
        if (scope.themeLocal !== undefined) {
          return `${scope.module.use(RUNTIME, 'Theme')}.of(${scope.themeLocal})`;
        }
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          '`Theme.of(context)` requires an enclosing component scope (`useTheme()`).',
          idOf(node),
        );
        return REFUSED;
      }
      const callee = emitExpression(target as Node, scope);
      // A refused callee stops the call. Emitting the arguments anyway produced one diagnostic per argument
      // for a call that was already refused — `Navigator.pushNamed(context, '/details')` reported three, two
      // of them naming `context`, a framework primitive nobody can act on. One refusal, at the callee, is the
      // whole fact; the rest was noise that buried it.
      //
      // Guarded on the callee *existing*, because {@link REFUSED} is also what an absent expression emits. A
      // call with no callee is a malformed document rather than a refusal, and it must keep falling through
      // to a `tsc` failure instead of vanishing with no diagnostic at all.
      if (target !== undefined && target !== null && callee === REFUSED) return REFUSED;

      // The named-argument refusal belongs **after** the callee, for the reason stated directly above: it is
      // part of "the rest", and it was the one piece still escaping the rule. M6-E measured what that cost:
      // `showDialog(context: …, builder: …)` reported `BRG3013` naming the missing capability *and* a
      // `BRG3002` saying the call "passes Dart named arguments", as though naming them differently might
      // help. The second reads as a defect in valid Flutter code and points at work no author can do.
      //
      // A call the generator *can* lower still gets `BRG3002`, which is the case that diagnostic is for.
      // A project function's own signature orders the arguments (positional first, then named in declaration order, `undefined` for an
      // omitted one — the callee's defaults apply), as a class member's does.
      {
        const calleeTarget = (target as Node | undefined)?.['target'];
        const declaration = typeof calleeTarget === 'string' ? (scope.node(calleeTarget as NodeId) as unknown as Node | undefined) : undefined;
        if (declaration !== undefined && kindOf(declaration) === 'logic.FunctionDecl' && Array.isArray(declaration['params'])) {
          const ordered = generalCallArguments(declaration['params'] as Node[], node, scope, `\`${String(declaration['name'])}\``);
          return ordered === undefined ? REFUSED : `${callee}(${ordered.join(', ')})`;
        }
      }
      // An SDK function with named parameters we know (`int.parse(s, radix: 16)`).
      {
        const library = (target as Node | undefined)?.['library'];
        const name = (target as Node | undefined)?.['name'];
        const named = typeof library === 'string' && typeof name === 'string' ? SDK_NAMED_PARAMS[`${library}#${name}`] : undefined;
        if (named !== undefined) {
          const given = (node['namedArgs'] ?? {}) as Record<string, Node>;
          const extra = Object.keys(given).filter((key) => !named.includes(key));
          if (extra.length === 0) {
            const positional = asArray(node['args']).map((a) => emitExpression(a, scope));
            const values = named.map((key) => (given[key] === undefined ? 'undefined' : emitExpression(given[key] as Node, scope)));
            while (values.length > 0 && values[values.length - 1] === 'undefined') values.pop();
            if (positional.includes(REFUSED) || values.includes(REFUSED)) return REFUSED;
            return `${callee}(${[...positional, ...values].join(', ')})`;
          }
        }
      }
      // A kit static call accepting an options object (`Supabase.initialize(url: ..., anonKey: ...)`).
      {
        const library = (target as Node | undefined)?.['library'];
        const name = (target as Node | undefined)?.['name'];
        if (typeof library === 'string' && library.startsWith('package:supabase_flutter/') && name === 'Supabase.initialize') {
          const positional = asArray(node['args']).map((a) => emitExpression(a, scope));
          const given = (node['namedArgs'] ?? {}) as Record<string, Node>;
          const members = Object.keys(given).sort().map((key) => `${identifierOf(key)}: ${emitExpression(given[key] as Node, scope)}`);
          if (positional.includes(REFUSED) || members.some((m) => m.endsWith(REFUSED))) return REFUSED;
          const object = members.length === 0 ? [] : [`{ ${members.join(', ')} }`];
          return `${callee}(${[...positional, ...object].join(', ')})`;
        }
      }
      refuseNamedArgs(node, scope);
      return `${callee}(${emitArguments(node['args'], scope)})`;
    }

    case 'logic.New': {
      const typeName = String(node['typeName'] ?? '');

      // A `GlobalKey` is a handle on a live widget's `State`. UIR carries values, signals, routes and
      // components; it has nothing that denotes "the mounted element over there", so a key cannot be lowered
      // to anything that would work. Refused at its construction — the root of the whole pattern — rather
      // than at the `currentState!.validate()` call, so the diagnostic names the cause instead of a symptom.
      if (typeName === 'GlobalKey' || typeName.startsWith('GlobalKey<')) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedGlobalKey,
          'error',
          'a `GlobalKey` is a handle on a live widget\'s State, and UIR has no construct that denotes one — ' +
            'it is not a value, a signal, a route or a component. That gap belongs to the schema. A `Form` ' +
            'in this kit validates every registered field when it is submitted, which needs no key; ' +
            '`_formKey.currentState!.validate()` has no equivalent and is not emitted, because a button ' +
            'that compiles and does nothing is worse than one that is refused.',
          idOf(node),
        );
        return 'undefined';
      }

      // `Future.delayed(Duration(...))` — M7-L. Not a `Future` compatibility class: JavaScript already has
      // the value this needs, `Promise<void>`, and `logic.Await` already lowers to plain `await`. `delay`
      // is the one function the kit needed to add. Recognized by the resolved type (`dart:async`'s
      // `Future`) and constructor name, never by matching the source text `Future.delayed`.
      const constructedType = node['type'] as Node | undefined;
      if (typeName === 'Future' && constructedType?.['library'] === 'dart:async' && node['constructorName'] === 'delayed' && asArray(node['args']).length <= 1) {
        const delayedArgs = asArray(node['args']);
        // The two-argument overload — `Future.delayed(duration, computation)` — runs `computation` after
        // the delay and resolves to *its* result. `delay` is `Promise<void>`: there is nothing in it to
        // resolve a callback's result into, so a computation is refused by name rather than silently
        // dropped — the single-argument shape is asserted by length, not by ignoring a second argument.
        if (delayedArgs.length !== 1) {
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            '`Future.delayed` with a computation callback resolves to whatever that callback returns, ' +
              "once the delay elapses. This kit's `delay` is `Promise<void>` — nothing to resolve a " +
              'callback\'s result into. Missing capability: an asynchronous computation, not just a wait. ' +
              'Owner: the runtime kit.',
            idOf(node),
          );
          return REFUSED;
        }
        const durationArg = emitExpression(delayedArgs[0] as Node, scope);
        if (durationArg === REFUSED) return REFUSED;
        return `${scope.module.use(RUNTIME, 'delay')}(${durationArg})`;
      }

      const constructorName = node['constructorName'];
      const kitProvided = isKitProvided(node['type'] as Node | undefined);

      // `StringBuffer()` / `StringBuffer(content)`: the runtime's mutable buffer. The initial content is `"$content"`, like `write`'s argument.
      if (typeName === 'StringBuffer' && constructedType?.['library'] === 'dart:core' && (constructorName === undefined || constructorName === '' || constructorName === null)) {
        const bufferArgs = asArray(node['args']) as Node[];
        if (bufferArgs.length <= 1 && Object.keys((node['namedArgs'] ?? {}) as Record<string, unknown>).length === 0) {
          const initial = bufferArgs[0] === undefined ? '' : writtenText(bufferArgs[0], scope);
          if (initial === REFUSED) return REFUSED;
          return `new ${scope.module.use(RUNTIME, 'DartStringBuffer')}(${initial})`;
        }
        scope.report(GeneratorDiagnosticCode.UnsupportedExpression, 'error', unsupportedStringBufferMember('StringBuffer'), idOf(node));
        return REFUSED;
      }

      // `FormatException('x')`, `StateError('x')`, `Exception('x')`: the runtime's exception classes, which print as Dart's do.
      if (
        (constructedType?.['library'] === 'dart:core' || constructedType?.['library'] === 'dart:async') &&
        (constructorName === undefined || constructorName === '' || constructorName === null)
      ) {
        const cls = typeName === 'Exception' ? 'DartException' : Object.hasOwn(SDK_EXCEPTIONS, typeName) ? SDK_EXCEPTIONS[typeName] : undefined;
        if (cls !== undefined && Object.keys((node['namedArgs'] ?? {}) as Record<string, unknown>).length === 0) {
          const emitted = asArray(node['args']).map((a) => emitExpression(a, scope));
          if (emitted.includes(REFUSED)) return REFUSED;
          return `new ${scope.module.use(RUNTIME, cls)}(${emitted.join(', ')})`;
        }
      }

      // `DateTime.now()`, `Timer.periodic(d, f)`, `Future.value(x)`, `DeepCollectionEquality()`: a runtime value class.
      {
        const key = `${typeName.split('<')[0]}.${typeof constructorName === 'string' ? constructorName : ''}`;
        const row = Object.hasOwn(SDK_VALUE_CONSTRUCTIONS, key) ? SDK_VALUE_CONSTRUCTIONS[key] : undefined;
        const library = String(constructedType?.['library'] ?? '');
        // `Future.delayed(d, computation)`: the delay, then the computation's result.
        if (typeName.startsWith('Future') && constructorName === 'delayed' && library === 'dart:async' && asArray(node['args']).length === 2) {
          const [duration, computation] = asArray(node['args']).map((a) => emitExpression(a, scope));
          if (duration === REFUSED || computation === REFUSED) return REFUSED;
          return `${scope.module.use(RUNTIME, 'delay')}(${duration}).then(${computation})`;
        }
        if (row !== undefined && library.startsWith(row.library)) {
          const args = asArray(node['args']).map((a) => emitExpression(a, scope));
          const named = Object.fromEntries(
            Object.entries((node['namedArgs'] ?? {}) as Record<string, Node>).map(([k, v]) => [k, emitExpression(v, scope)]),
          );
          if (args.includes(REFUSED) || Object.values(named).includes(REFUSED)) return REFUSED;
          const built = row.build(args, named, (name) => scope.module.use(RUNTIME, name));
          if (built !== undefined) return built;
        }
      }

      // `List.from(xs)`, `List.generate(n, f)`, `Map.fromEntries(es)`, `MapEntry(k, v)` …: a `dart:core` collection constructor.
      if (constructedType?.['library'] === 'dart:core' || typeName === 'MapEntry') {
        const key = `${typeName.split('<')[0]}.${typeof constructorName === 'string' ? constructorName : ''}`;
        const row = Object.hasOwn(SDK_COLLECTION_CONSTRUCTORS, key) ? SDK_COLLECTION_CONSTRUCTORS[key] : undefined;
        if (row !== undefined) {
          const named = Object.keys((node['namedArgs'] ?? {}) as Record<string, unknown>).filter((n) => n !== 'growable');
          const positional = asArray(node['args']);
          if (named.length === 0 && positional.length === row.arity) {
            const emitted = positional.map((a) => emitExpression(a, scope));
            if (emitted.includes(REFUSED)) return REFUSED;
            return `${scope.module.use(RUNTIME, row.helper)}(${emitted.join(', ')})`;
          }
        }
      }

      // A general project class (M12): `Class.$new(…)`, or `Class.$named(…)`, arguments ordered by the constructor's signature.
      {
        const classId = generalClassOf(node['type'], scope);
        if (classId !== undefined) {
          const decl = scope.node(classId) as unknown as Node;
          const name = typeof constructorName === 'string' && constructorName !== '' ? constructorName : undefined;
          const ctor = constructorOf(decl, name);
          if (ctor === undefined) {
            scope.report(
              GeneratorDiagnosticCode.UnsupportedExpression,
              'error',
              `\`${String(decl['name'])}${name === undefined ? '' : `.${name}`}\` is not a constructor this class declares.`,
              idOf(node),
            );
            return REFUSED;
          }
          const ordered = generalCallArguments(asArray(ctor['params']) as Node[], node, scope, `\`${String(decl['name'])}\``);
          if (ordered === undefined) return REFUSED;
          // The type arguments the construction names (`_$DtoCopyWithImpl<Dto>(…)`), so the value is the right instantiation.
          const typeArguments = Array.isArray((node['type'] as Node | undefined)?.['typeArguments'])
            ? (((node['type'] as Node)['typeArguments']) as Node[])
            : [];
          const applied =
            typeArguments.length === 0
              ? ''
              : `<${typeArguments
                  .map((a) => typeTextOf(a, (rt) => scope.module.use(RUNTIME, rt), (t) => (scope.generalClasses.has(t) ? generalClassName(t, scope) : undefined)))
                  .join(', ')}>`;
          return `${generalClassName(classId, scope)}.${ctorFactoryName(name, String(decl['name']))}${applied}(${ordered.join(', ')})`;
        }
      }

      // Bounded structural project-class construction (ADR-0036, generalized to a constructor-keyed
      // mapping by ADR-0037) — checked before every other path below, and only for a non-`const`
      // invocation: a `const` invocation of the identical constructor still reaches the ordinary refusal
      // further down, unchanged. `constructibleConstructors`' own presence on the constructed class's
      // `ClassDecl` (resolved via the class's own `TypeRef.target` — already attached, unconditionally,
      // since ADR-0034) is the one truth this check consults; it is never re-derived from the class's own
      // shape here, and never treated as an instruction to invoke the constructor it describes — the
      // emitted value is a plain object literal, never a call.
      if (node['isConst'] !== true) {
        const constructedClass = (node['type'] as Node | undefined)?.['target'];
        if (typeof constructedClass === 'string') {
          const classDecl = scope.node(constructedClass as NodeId) as unknown as Node | undefined;
          const constructors = classDecl?.['constructibleConstructors'];
          // Constructor identity is `(this ClassDecl, this entry's own name)` (ADR-0037 §6) — already
          // unique, since Dart forbids two constructors sharing one name on one class. `undefined`
          // matches the unnamed constructor, exactly like `constructorName`'s own absence at a call site.
          const entry = Array.isArray(constructors)
            ? (constructors as Node[]).find((c) => (typeof c['name'] === 'string' ? c['name'] : undefined) === constructorName)
            : undefined;
          // `FieldDecl` is embedded on `ClassDecl.fields`, never its own top-level document record — the
          // identical structural fact ADR-0034/ADR-0035 already established — so each id in the matched
          // entry's own `fields` is resolved by scanning that same embedded array, never via `scope.node()`.
          const embeddedFields = Array.isArray(classDecl?.['fields']) ? (classDecl['fields'] as Node[]) : [];
          const fieldIds = Array.isArray(entry?.['fields']) ? (entry['fields'] as string[]) : undefined;
          const fieldNameOf = (id: string): string | undefined => {
            const fieldDecl = embeddedFields.find((f) => f['id'] === id);
            return typeof fieldDecl?.['name'] === 'string' ? (fieldDecl['name'] as string) : undefined;
          };

          if (fieldIds !== undefined && entry?.['kind'] === 'positional') {
            const constructorArgs = asArray(node['args']);
            if (fieldIds.length === constructorArgs.length) {
              const properties: string[] = [];
              let ok = true;
              for (let i = 0; i < fieldIds.length; i++) {
                const fieldName = fieldNameOf(fieldIds[i] as string);
                if (fieldName === undefined) {
                  ok = false;
                  break;
                }
                // Property value expressions evaluate in the literal's own written order (ECMAScript),
                // which is `fields`/`args`' own shared index order — the constructor's own
                // parameter/invocation argument order, never the class's own field-declaration order
                // (ADR-0036 §11/§12/§13/§14).
                const value = emitExpression(constructorArgs[i] as Node, scope);
                if (value === REFUSED) return REFUSED;
                properties.push(`${identifierOf(fieldName)}: ${value}`);
              }
              if (ok) {
                return properties.length === 0 ? '{}' : `{ ${properties.join(', ')} }`;
              }
            }
          } else if (fieldIds !== undefined && entry?.['kind'] === 'named') {
            // Each required named field-formal parameter's own external label is, by Dart's own grammar,
            // exactly the field's own name (`{required this.count}` can only ever be called as
            // `count: ...`) — already proven once, at extraction time, via `FieldFormalParameterElement
            // .field` (ADR-0036 §7/§24). So matching a call's own `namedArgs` key against a field's own
            // name here is the correct closure of that already-proven chain, never a fresh text-equality
            // guess (ADR-0037 §13).
            const namedArgs = node['namedArgs'];
            const order = node['namedArgOrder'];
            const fieldNames = fieldIds.map((id) => fieldNameOf(id));
            if (
              Array.isArray(order) &&
              typeof namedArgs === 'object' &&
              namedArgs !== null &&
              order.length === fieldIds.length &&
              fieldNames.every((name) => name !== undefined) &&
              // Every label this call actually wrote must be exactly the field-name set this constructor
              // requires — a mismatch (extra/missing/misspelled label) is invalid Dart, never reached
              // here (BRG1310), but this is checked defensively rather than assumed.
              new Set(order as string[]).size === fieldNames.length &&
              fieldNames.every((name) => (order as string[]).includes(name as string))
            ) {
              const properties: string[] = [];
              let ok = true;
              // Property value expressions evaluate in the literal's own written order (ECMAScript),
              // which here is `namedArgOrder`'s own order — this call's real source (left-to-right)
              // argument evaluation order (ADR-0037 §11/§14) — never the constructor's own field
              // declaration order, and never sorted.
              for (const label of order as string[]) {
                const argExpr = (namedArgs as Record<string, Node>)[label];
                if (argExpr === undefined) {
                  ok = false;
                  break;
                }
                const value = emitExpression(argExpr, scope);
                if (value === REFUSED) return REFUSED;
                properties.push(`${identifierOf(label)}: ${value}`);
              }
              if (ok) {
                return properties.length === 0 ? '{}' : `{ ${properties.join(', ')} }`;
              }
            }
          }
        }
      }

      // Dart's named arguments have no positional equivalent in TypeScript, and lowering them needs the
      // callee's signature — which the program does not carry for an arbitrary user class, so `refuseNamedArgs`
      // refuses rather than guessing which parameter a value belongs to.
      //
      // For a **kit-provided** type the signature *is* known, because the kit authors it to a fixed
      // convention: Dart's named parameters become one options object, positional stay positional. That is
      // how `EdgeInsets.symmetric({ vertical: 8 })` and `new BoxConstraints({ maxWidth: 400 })` are already
      // written, and applying the convention here is what makes them reachable — before M4-B, every named-arg
      // construction of a framework value type was a hard `BRG3002`, including `EdgeInsets.symmetric`, whose
      // kit signature had been waiting for it since M3-A.
      if (!kitProvided) refuseNamedArgs(node, scope);

      const positional = emitArguments(node['args'], scope);
      const named = node['namedArgs'];
      const options =
        kitProvided && typeof named === 'object' && named !== null && Object.keys(named).length > 0
          ? // Sorted, so the emitted bytes do not depend on the order the analyzer happened to walk the
            // argument list — the same rule the element emitter applies to props.
            `{ ${Object.keys(named as Record<string, Node>)
              .sort()
              .map((key) => `${identifierOf(key)}: ${emitExpression((named as Record<string, Node>)[key]!, scope)}`)
              .join(', ')} }`
          : undefined;
      const args = [positional, options].filter((part) => part !== undefined && part !== '').join(', ');

      // ## A construction of the application's own class has nothing to construct
      //
      // M3-B does not emit `logic.ClassDecl` — `types.ts` records that, which is why a user type in a
      // parameter position lowers to `unknown` rather than to an invented interface. The *value* side had no
      // such check: `const Wonder('Petra', …)` emitted `new Wonder('Petra', …)` referring to a class the
      // generator had not written, and nothing said so. It compiled through every stage and failed at `tsc`
      // with `TS2552: Cannot find name 'Wonder'`, which is the emitted project's problem to explain rather
      // than the compiler's — precisely the "compiles around the hole" outcome the severity rule forbids.
      //
      // Refused here, with the class named. Not for a *framework* type: those are the kit's, and the kit
      // exports them.
      if (!kitProvided && !scope.declaresClass(typeName)) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          `\`${typeName}\` is one of this application's own classes, and this generator does not emit ` +
            `class declarations — so \`new ${typeName}(…)\` would name a type the project does not ` +
            `contain. Missing capability: lowering a \`logic.ClassDecl\` to a TypeScript class. Owner: ` +
            `this generator.`,
          idOf(node),
        );
        return REFUSED;
      }

      // A kit-provided type must be imported, or the reference dangles at `tsc` (D2). The import is registered
      // here, automatically, from the type's own library; `module.use` returns the local name and folds a
      // repeat into one import. A user type is written as-is, with no kit import invented.
      const name = kitProvided ? scope.module.use(RUNTIME, typeName) : identifierOf(typeName);
      // A named constructor — `EdgeInsets.all(16)` — is a static method in TypeScript, which is the shape the
      // kit's own `EdgeInsets` has, so it lowers without a `new`.
      if (typeof constructorName === 'string' && constructorName !== '') {
        return `${name}.${identifierOf(constructorName)}(${args})`;
      }
      return `new ${name}(${args})`;
    }

    case 'logic.ListLit': {
      const elements = collectionPieces(asArray(node['elements']), scope, (e, sc) => emitExpression(e, sc));
      const typed = emptyCollectionType(node, elements.length === 0, scope);
      // A Dart set literal is a `ListLit` whose *type* is a `Set` (the schema has no set node, and the analyzer used
      // to drop the elements of `{1, 2}`): `new Set([1, 2])`, since an array has none of a `Set`'s operations.
      if (sdkBaseTypeOf(node['type'] as Node | undefined) === 'Set') {
        return typed === undefined ? `new Set([${elements.join(', ')}])` : `(new Set([]) as ${typed})`;
      }
      return typed === undefined ? `[${elements.join(', ')}]` : `([] as ${typed})`;
    }

    case 'logic.MapLit': {
      // Dart's `{}` is a Map *or* a Set — `<int>{}` is a Set — and UIR has no `SetLit`, so both arrive as
      // `logic.MapLit` and the resolved type is what tells them apart. Emitting `new Map()` for a Set gives
      // it `.add`, `.has` and `.delete` that all mean something else, and the mistake compiles.
      const typeName = String((node['type'] as Node | undefined)?.['name'] ?? '');
      // A map with a spread or a collection-if/for carries `entries`: each is a one-entry map literal, a spread, or an `if`/`for`.
      if (node['entries'] !== undefined) {
        const pairs = collectionPieces(asArray(node['entries']), scope, (entry, sc) => {
          const key = emitExpression(asArray(entry['keys'])[0] as Node, sc);
          const value = emitExpression(asArray(entry['values'])[0] as Node, sc);
          return `${sc.module.use(RUNTIME, 'dartEntry')}(${key}, ${value})`;
        });
        return `new Map${mapTypeArguments(node, scope)}([${pairs.join(', ')}])`;
      }
      const keys = asArray(node['keys']).map((key) => emitExpression(key, scope));
      const emptyType = emptyCollectionType(node, keys.length === 0, scope);
      if (emptyType !== undefined) return `(new ${typeName.startsWith('Set') ? 'Set' : 'Map'}([]) as ${emptyType})`;
      if (typeName.startsWith('Set<') || typeName === 'Set') {
        return `new Set([${keys.join(', ')}])`;
      }
      const values = asArray(node['values']).map((value) => emitExpression(value, scope));
      // A Dart `Map` is not a JS object literal: its keys are not coerced to strings. `new Map` preserves that.
      const entries = keys.map((key, index) => `[${key}, ${values[index] ?? 'undefined'}]`);
      return `new Map${mapTypeArguments(node, scope)}([${entries.join(', ')}])`;
    }

    case 'logic.StringInterp': {
      const parts = asArray(node['parts']).map((part) => {
        const item = part as Node;
        if (kindOf(item) === 'logic.Lit' && typeof item['value'] === 'string') {
          return (item['value'] as string).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
        }
        // What Dart prints for a value depends on its *static type*, and JavaScript has one `number` and one
        // array-to-string that are not Dart's (M11-I, each observed by running both):
        //   `double` `1.0` → Dart `1.0`, JavaScript `1`           → `doubleToString`
        //   `List`   `[1, 2]` → Dart `[1, 2]`, JavaScript `1,2`    → refused
        //   `Map`/`Set`      → Dart `{a: 1}`, JavaScript `[object Map]` → refused
        //   `num`    an int or a double at runtime, and JavaScript cannot tell → refused
        //
        // The inner expression is emitted first, and only a value that was *not* already refused is judged
        // here: a `List` returned by a method the generator refused (`BRG3013`) has one refusal already, at its
        // source, and a second one on top would only bury it.
        const base = sdkBaseTypeOf(item['type'] as Node | undefined);
        const inner = emitExpression(item, scope);
        if (inner !== REFUSED && base === 'double') {
          return `\${${scope.module.use(RUNTIME, 'doubleToString')}(${inner})}`;
        }
        // A `List`/`Set`/`Map` whose element types are all `String`/`int`/`bool`/`double` (or such collections) prints exactly
        // as Dart does, from the static type (ADR-0073); anything else — a `num`, an enum, a class, `dynamic` — has no shape.
        const shape = base !== undefined && SDK_COLLECTIONS.has(base) ? printShapeOf(sdkTypeOf(item['type'] as Node | undefined)) : undefined;
        if (inner !== REFUSED && shape !== undefined) {
          return `\${${scope.module.use(RUNTIME, 'dartToString')}(${inner}, ${shape})}`;
        }
        if (inner !== REFUSED && (base === 'num' || (base !== undefined && SDK_COLLECTIONS.has(base)))) {
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            `Interpolating a \`${base}\` has no lowering: ` +
              (base === 'num'
                ? `Dart prints an int as \`1\` and a double as \`1.0\`, and a JavaScript number cannot say which it is. ` +
                  `Give the value a \`double\` or \`int\` type.`
                : `Dart prints \`[1, 2]\` or \`{a: 1}\` where JavaScript prints \`1,2\` or \`[object Map]\`. ` +
                  `Build the text from the elements instead.`),
            idOf(item),
          );
        }
        return `\${${inner}}`;
      });
      return `\`${parts.join('')}\``;
    }

    case 'logic.Lambda': {
      const declared = asArray(node['params']).map((p) => String((p as Node)['name'] ?? '_'));
      const params = declared.map((name) => identifierOf(name)).join(', ');

      // A lambda's parameters are in scope *inside* it, and were not before M4-F: `validator: (value) { … }`
      // lowered a body in which `value` resolved to nothing and became `BRG3006`. It had never come up
      // because no earlier fixture put a lambda with a *body* in the widget tree — a store's action carries
      // its parameters on the `sig.Action`, which `childScope` already handled.
      //
      // Resolution is by name and innermost-first, which is ordinary lexical scoping: a parameter shadows an
      // outer name of the same spelling, exactly as it does in Dart.
      const names = new Set(declared);
      // The emitted-identifier form of `names` (M11-F) — what a `logic.VarDecl`'s own emitted name is
      // actually compared against in `emitStatements`, which reads `identifierOf(...)` on each
      // declaration; `names` itself stays the raw Dart spelling, which is what `paramInScope` below
      // compares a `logic.Ref`'s own (also raw) name against.
      const reservedNames = new Set(declared.map((name) => identifierOf(name)));
      // A local this lambda itself declares (ADR-28) — reached here rather than through N5's lift path
      // because this lambda was never lifted (it writes no signal state, e.g. a form validator), so its
      // body is lowered inline instead of becoming a standalone `sig.Action`.
      const locals = localBindingsIn(node['body']);
      const inner: EmitScope = {
        ...scope,
        report: scope.report.bind(scope),
        node: scope.node.bind(scope),
        // A callback runs *later* — on a click, after an `await` — and must read a signal as it is **then**. The render
        // scope's read is the subscribed snapshot (`_n$`), fixed at the render that created the closure: in
        // `_n = _n + 1; _n = _n + 1;` the second statement read the first's stale value, so a handler that stayed inline
        // (it captures a prop, or is not lifted for another reason) added 1 where Dart adds 2, and `_b = _a * 2` after
        // `_a = _a + 1` used the old `_a`. A lifted action already reads `.get()` (`actionScope`); an inline callback now
        // does too. At render time `.get()` is the same value as the snapshot, so a callback the render itself calls
        // (`children.map((x) => …)`) is unchanged.
        signalRead: (id) => {
          const local = scope.signalLocal(id);
          return local === undefined || local === '' ? scope.signalRead(id) : `${local}.get()`;
        },
        signalLocal: scope.signalLocal.bind(scope),
        localName: (id) => locals.get(id) ?? scope.localName(id),
        declaredName: scope.declaredName.bind(scope),
        paramInScope: (name) => (names.has(name) ? identifierOf(name) : scope.paramInScope(name)),
      };

      const body = node['body'];

      // A **statement** body — `(value) { if (value == null) return 'required'; return null; }`, which is
      // what every form validator is. It lowers to a block-bodied arrow, which is the same shape in both
      // languages. Before M4-F this warned and then handed the statement *array* to the expression emitter,
      // which reported it as `<unknown>`: a warning followed by an error, and no working output.
      if (Array.isArray(body)) {
        if (lowerStatements === undefined) {
          scope.report(
            GeneratorDiagnosticCode.UnsupportedExpression,
            'error',
            'a lambda with a statement body reached the expression emitter before the statement emitter ' +
              'was wired in. That is a build defect in this package, not a defect in the program.',
            idOf(node),
          );
          return 'undefined';
        }
        // `names` (this lambda's own parameters) is passed as `reservedNames` (ADR-0047-adjacent, M11-F)
        // — a local declared anywhere in this SAME flat top-level body (whether the lambda's own, or one
        // spliced open from a nested state-batch call, INV-22) that shares a parameter's own name would
        // land in the identical emitted function scope as that parameter, with no block boundary between
        // them (`(value) => { const value = ...; ... }`), which is `SyntaxError`/`TS2300`, not merely a
        // different program from the one Dart described — the same failure class M11-D's own `BRG3019`
        // catches for two sibling declarations, extended here to a declaration-vs-parameter collision.
        const lines = lowerStatements(body, inner, reservedNames);
        // `() async { … }` is an async function (a closure whose body awaits was emitted as a plain arrow — a syntax error at best).
        return `${node['isAsync'] === true ? 'async ' : ''}(${params}) => {\n${lines.map((line) => `  ${line}`).join('\n')}\n}`;
      }

      return `${node['isAsync'] === true ? 'async ' : ''}(${params}) => ${emitExpression(node['body'] as Node, inner)}`;
    }

    // A `switch` expression (ADR-0065): an immediately-invoked function testing each arm in order; no arm matching throws, as Dart's
    // exhaustiveness guarantees it cannot happen.
    case 'logic.SwitchExpr': {
      const subject = emitExpression(node['subject'] as Node, scope);
      if (subject === REFUSED) return REFUSED;
      const arms: string[] = [];
      for (const arm of asArray(node['cases'])) {
        const compiled = compilePattern(arm['pattern'] as Node, '$s', scope);
        if (compiled === undefined) return REFUSED;
        const inner = scopeWithNames(scope, compiled.binds.map((b) => b.name));
        const guard = arm['guard'] === undefined ? undefined : emitExpression(arm['guard'] as Node, inner);
        const value = emitExpression(arm['value'] as Node, inner);
        if (guard === REFUSED || value === REFUSED) return REFUSED;
        const declared = compiled.binds.map((b) => `const ${identifierOf(b.name)} = ${b.expr};`).join(' ');
        const body = guard === undefined ? `return ${value};` : `if (${guard}) return ${value};`;
        arms.push(`if (${compiled.test}) { ${declared} ${body} }`);
      }
      const isAsync = containsAwait(node);
      const fail = `return ${scope.module.use(RUNTIME, 'dartThrow')}(new ${scope.module.use(RUNTIME, 'DartStateError')}('No switch case matched'));`;
      const fn = `${isAsync ? 'async ' : ''}($s) => { ${arms.join(' ')} ${fail} }`;
      return isAsync ? paren(`await (${fn})(${subject})`) : `(${fn})(${subject})`;
    }

    // A widget as a value (M12, ADR-0062): its tree, rendered where the expression is.
    case 'logic.WidgetExpr': {
      if (scope.renderWidget === undefined) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          'a widget used as a value reached the expression emitter before the widget emitter was wired in. That is a defect in this ' +
            'package, not in the program.',
          idOf(node),
        );
        return REFUSED;
      }
      return scope.renderWidget(node['tree'] as Node, 0, scope);
    }

    // A record: an object of `$1`, `$2`, … and its named fields (ADR-0069).
    case 'logic.RecordLit': {
      const parts: string[] = [];
      asArray(node['positional']).forEach((field, i) => parts.push(`$${i + 1}: ${emitExpression(field, scope)}`));
      const named = (node['named'] ?? {}) as Record<string, Node>;
      const order = Array.isArray(node['namedOrder']) ? (node['namedOrder'] as string[]) : Object.keys(named);
      for (const name of order) parts.push(`${identifierOf(name)}: ${emitExpression(named[name] as Node, scope)}`);
      return parts.length === 0 ? '{}' : `{ ${parts.join(', ')} }`;
    }

    case 'logic.PatternMatch':
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        '`value case pattern` is lowered as the condition of an `if` statement; used as an expression it has no lowering.',
        idOf(node),
      );
      return REFUSED;

    // `throw` in expression position (`x ?? throw E()`, `=> throw E()`, a switch arm): a call whose type is `never`.
    case 'logic.ThrowExpr':
      return `${scope.module.use(RUNTIME, 'dartThrow')}(${emitExpression(node['value'] as Node, scope)})`;

    // `rethrow`: the catch clause's own binding, thrown again.
    case 'logic.Rethrow': {
      if (scope.catchBinding === undefined) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedExpression,
          'error',
          '`rethrow` outside a catch clause has nothing to throw again.',
          idOf(node),
        );
        return REFUSED;
      }
      return `${scope.module.use(RUNTIME, 'dartThrow')}(${scope.catchBinding})`;
    }

    // `(a, b, c)`: evaluated in order, the last is the value.
    case 'logic.Sequence':
      return paren(asArray(node['exprs']).map((e) => emitExpression(e, scope)).join(', '));

    // A value bound once: a cascade's target, a null-aware receiver. `((n) => body)(value)`; async when the body awaits.
    case 'logic.Let': {
      // Phase 4A-4: real Dart analyzer desugars `Theme.of(context).extension<T>()?.field` into
      // `Let($n = Theme.of(context).extension<T>(), $n != null ? $n.field : null)`.
      const extLet = tryEmitThemeExtensionLet(node, scope);
      if (extLet !== undefined) return extLet;
      const binding = node['binding'] as Node;
      const name = String(binding['name']);
      const value = emitExpression(binding['initializer'] as Node, scope);
      const body = emitExpression(node['body'] as Node, scopeWithNames(scope, [name]));
      if (value === REFUSED || body === REFUSED) return REFUSED;
      return containsAwait(node['body'])
        ? paren(`await (async (${identifierOf(name)}) => ${body})(${value})`)
        : `((${identifierOf(name)}) => ${body})(${value})`;
    }

    case 'logic.Await':
      // Self-wrapped (M11-B, ADR-0046) — the identical `paren(...)` discipline `logic.Binary`/
      // `logic.Unary`/`logic.Conditional`/`logic.NullCheck` already apply to themselves, extended here for
      // the identical reason: `await` binds looser than member access, so an un-parenthesized `await
      // Model_createOther(self).count` would read the property off the CALL, not the awaited value — a
      // real bug, found live (M10-D return-value chaining composed with `await` for the first time here;
      // no prior milestone could reach this shape, since an async call never resolved a target before
      // this one). `paren(...)` unconditionally, matching every sibling low-precedence node, rather than
      // asking every future consumer to remember to wrap an `Await` receiver specifically.
      return paren(`await ${emitExpression(node['operand'] as Node, scope)}`);

    case 'logic.TypeCheck': {
      const operand = emitExpression(node['operand'] as Node, scope);
      if (operand === REFUSED) return REFUSED;
      const type = node['type'] as Node | undefined;
      const negate = node['negated'] === true ? '!' : '';
      const classId = generalClassOf(type, scope);
      if (classId !== undefined) return `${negate}${scope.module.use(RUNTIME, 'dartIs')}(${operand}, ${generalClassName(classId, scope)})`;
      const test = sdkTypeTest(String(type?.['name'] ?? ''), type?.['library'], operand, scope);
      if (test !== undefined) return negate === '' ? test : `(!${test})`;
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `\`is ${String(type?.['name'] ?? 'this type')}\` has no lowering: only a test against a project class, or \`int\`, \`double\`, ` +
          '`num`, `String`, `bool`, `List`, `Map`, `Set` or `Object`, can be told at runtime here (ADR-0055).',
        idOf(node),
      );
      return REFUSED;
    }

    case 'logic.Cast': {
      // Dart's `as` is a *checked* downcast that throws; TypeScript's is erased, and a bare `as` would turn a runtime
      // guarantee into a compile-time assertion. So a cast to a type this generator can test at runtime (the same set
      // `is` can: `int`, `double`, `num`, `String`, `bool`, `List`, `Map`, `Set`, `Object`, a project class — nullable or
      // not) is `dartAs<T>(value, test, name)`, which throws a `TypeError` where Dart does, and types the result. A cast
      // to any other type (a function type, a type parameter) has no runtime test: the value passes through unchanged.
      const operand = emitExpression(node['operand'] as Node, scope);
      if (operand === REFUSED) return REFUSED;
      const type = node['type'] as Node | undefined;
      const name = String(type?.['name'] ?? '');
      const classId = generalClassOf(type, scope);
      const test =
        classId !== undefined
          ? `${type?.['nullable'] === true ? '$v == null || ' : ''}${scope.module.use(RUNTIME, 'dartIs')}($v, ${generalClassName(classId, scope)})`
          : sdkTypeTest(name, type?.['library'], '$v', scope);
      if (test === undefined) return operand;
      const text = typeTextOf(
        type,
        (rt) => scope.module.use(RUNTIME, rt),
        (target) => (scope.generalClasses.has(target) ? generalClassName(target, scope) : undefined),
        scope.plainEnums,
      );
      if (text.includes('unknown')) return operand;
      return `${scope.module.use(RUNTIME, 'dartAs')}<${text}>(${operand}, ($v) => ${test}, ${JSON.stringify(name)})`;
    }

    case 'logic.Assign':
      return emitAssignment(node, scope);

    case 'logic.OpaqueExpr': {
      const { source, reason } = opaqueDetailOf(node);
      const opaqueHit = scope.overrides?.forOpaqueSource(source);
      if (opaqueHit !== undefined) {
        const local = scope.module.use(importSpecifierFor(opaqueHit.entry), opaqueHit.entry.exportName);
        return opaqueHit.argsText === null ? local : `${local}(${opaqueHit.argsText})`;
      }
      scope.report(
        GeneratorDiagnosticCode.OpaqueConstruct,
        'error',
        `\`${source}\` has no UIR representation, so it reached the generator as opaque source (INV-4). ` +
          `It cannot be lowered without guessing what it means; it needs an override.${opaqueReasonSuffix(reason)}`,
        idOf(node),
      );
      return 'undefined';
    }

    default:
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `\`${kindOf(node)}\` has no lowering in this generator`,
        idOf(node),
      );
      return 'undefined';
  }
}

/**
 * The non-subscribing (`.get()`) read for a `logic.PropertyAccess` naming a store instance's signal/
 * derived member (ADR-27) — the default `EmitScope.storeAccessRead`, used everywhere a component's own
 * render-position subscription (`declareStoreInstanceReads`, `component.ts`) does not override it: inside
 * an action body, exactly the "handler reads `.get()`, never a stale subscribed local" rule `actionScope`
 * already applies to a component's own signals.
 *
 * Computed on demand rather than hoisted: `.get()` is a plain method call, not a hook, so it carries none
 * of the Rules-of-Hooks constraints a `useSignal(...)` call would.
 *
 * @param id - a `logic.PropertyAccess` node's own id.
 * @param scope - resolution, to look the node and its target's kind back up.
 * @returns the resolved read, or `undefined` if `id` does not name this shape.
 */
export function defaultStoreAccessRead(id: NodeId, scope: EmitScope): string | undefined {
  const node = scope.node(id) as unknown as Node | undefined;
  if (node === undefined || node['kind'] !== 'logic.PropertyAccess') return undefined;
  const target = node['target'];
  if (typeof target !== 'string') return undefined;
  const info = scope.storeMembers.get(target);
  if (info === undefined || info.kind === 'action') return undefined;
  const receiver = emitExpression(node['receiver'] as Node, scope);
  return `${receiver}.${identifierOf(String(node['property'] ?? ''))}.get()`;
}

/** Emits a call's positional arguments. */
function emitArguments(value: unknown, scope: EmitScope): string {
  return asArray(value)
    .map((argument) => emitExpression(argument, scope))
    .join(', ');
}

/**
 * Refuses a call that passes Dart named arguments.
 *
 * `foo(bar: 1)` has no positional equivalent: JavaScript would need an options object, and which parameter
 * that object corresponds to is a fact about the callee's signature, which the generator does not have. A
 * guess here silently passes an argument to the wrong parameter.
 */
function refuseNamedArgs(node: Node, scope: EmitScope): void {
  const named = node['namedArgs'];
  if (named === undefined || (typeof named === 'object' && named !== null && Object.keys(named).length === 0)) {
    return;
  }
  scope.report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `this call passes Dart named arguments (${Object.keys(named as object).join(', ')}). Lowering them ` +
      `needs the callee's signature, which the program does not carry, and guessing would pass a value to ` +
      `the wrong parameter.`,
    idOf(node),
  );
}

function asArray(value: unknown): Node[] {
  return Array.isArray(value) ? (value as Node[]) : [];
}

// ── Riverpod `.family`/`.autoDispose` (docs/m14/riverpod-usage-matrix.md §"Family and autoDispose") ────────────────────────

/**
 * Lowers a `<Kind>[.autoDispose][.family](create)` static-builder chain, once `riverpodBuilderShapeOf` has
 * recognized `node`'s own receiver as one (checked by the caller, in `case 'logic.MethodCall'`, before the
 * receiver itself is emitted — the receiver is a builder value with no runtime mirror, and the *chain*, not
 * the receiver, is what this lowers).
 *
 * Every non-family shape reuses the identical runtime **value class** a plain `Provider(create)` already
 * uses (`package_kit.ts`'s `logic.New` path) — `Provider.autoDispose<T>(create)` is `new Provider(create, {
 * autoDispose: true })`, the same class, just constructed from a different Dart source shape. A family
 * shape needs a value each `family(arg)` call produces, so it is a runtime **function** instead
 * (`defineFamily`/`defineStateFamily`/`defineStateNotifierFamily`, `container.ts`) — `state` and
 * `stateNotifier` get their own (`.notifier` needs a concrete type, exactly as their non-family classes
 * already do); `provider`/`future`/`stream` share the generic `defineFamily<T, A>('kind', create, options)`,
 * with `T` and `A` read off the field's own declared type (`ProviderFamily<T, A>`,
 * `AutoDisposeFutureProviderFamily<T, A>`) — never off `create`'s own signature, which `defineFamily` only
 * ever types as `unknown` (so that one function can serve every kind, whose actual create-to-value
 * relationship differs — a `future`/`stream` value is `AsyncValue<T>`, not `create`'s own return).
 */
function lowerRiverpodBuilderConstruction(node: Node, shape: RiverpodBuilderShape, scope: EmitScope): string {
  const namedArgs = node['namedArgs'];
  if (typeof namedArgs === 'object' && namedArgs !== null && Object.keys(namedArgs as object).length > 0) {
    refuseNamedArgs(node, scope);
    return REFUSED;
  }
  const args = asArray(node['args']);
  if (args.length !== 1) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'error',
      `a Riverpod provider's own \`.call(...)\` takes exactly one argument, its \`create\` callback — this one passes ${args.length}.`,
      idOf(node),
    );
    return REFUSED;
  }
  const createText = emitExpression(args[0] as Node, scope);
  if (createText === REFUSED) return REFUSED;
  const optionsText = shape.autoDispose ? ', { autoDispose: true }' : '';

  if (!shape.family) {
    const className = scope.module.use(RUNTIME, RIVERPOD_VALUE_CLASS[shape.kind]);
    return `new ${className}(${createText}${optionsText})`;
  }

  // `N`'s own `.notifier` needs a concrete type (`StateController<T>`/the notifier class itself), which a
  // generic `defineFamily<T, A>` cannot give — `state`/`stateNotifier` get their own typed family function,
  // and neither one needs explicit type arguments: both infer everything from `create`'s own signature,
  // exactly as their non-family classes (`StateProvider`, `StateNotifierProvider`) already do.
  if (shape.kind === 'stateNotifier') {
    return `${scope.module.use(RUNTIME, 'defineStateNotifierFamily')}(${createText}${optionsText})`;
  }
  if (shape.kind === 'state') {
    return `${scope.module.use(RUNTIME, 'defineStateFamily')}(${createText}${optionsText})`;
  }
  // `NotifierProvider.family` needs a *different* base class entirely (`FamilyNotifier<S, A>`, whose own
  // `build(A arg)` takes the family argument — `Notifier`'s own zero-argument `build()` does not), which
  // this generator does not recognize as a kit superclass (`package_kit.ts` has no row for it) — so a
  // family notifier's own class already refuses, precisely, on its own construction (`dart_classes.ts`'s
  // "extends a class this generator does not emit"). Refused here too, rather than falling through to the
  // generic `defineFamily` below: that path's own runtime counterpart (`ProviderContainer`'s own
  // `'notifier'` case) calls its factory with *zero* arguments unconditionally — sound for the real,
  // non-family shape this generator supports, silently wrong for a family one, which never reaches real
  // Dart in the first place (its own `N` already refuses) but should not have two different reasons to.
  if (shape.kind === 'notifier' || shape.kind === 'asyncNotifier' || shape.kind === 'streamNotifier') {
    const label =
      shape.kind === 'streamNotifier'
        ? 'StreamNotifierProvider.family'
        : shape.kind === 'asyncNotifier'
          ? 'AsyncNotifierProvider.family'
          : 'NotifierProvider.family';
    const base =
      shape.kind === 'streamNotifier'
        ? 'StreamNotifierProvider'
        : shape.kind === 'asyncNotifier'
          ? 'AsyncNotifierProvider'
          : 'NotifierProvider';
    const familyBase =
      shape.kind === 'streamNotifier'
        ? 'FamilyStreamNotifier'
        : shape.kind === 'asyncNotifier'
          ? 'FamilyAsyncNotifier'
          : 'FamilyNotifier';
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      `\`${label}\` needs a \`${familyBase}\`/\`AutoDispose${familyBase}\` base class, which this ` +
        'generator does not yet support ' +
        `(only the plain, non-family \`${base}\`/\`.autoDispose\` shape is). Owner: ${OWNER_LABEL['generator']}.`,
      idOf(node),
    );
    return REFUSED;
  }

  // `provider`/`future`/`stream`: `defineFamily<T, A>('kind', create, options)` — `T`/`A` from the field's
  // own declared type (`ProviderFamily<T, A>`); a `future`/`stream` value is `AsyncValue<T>` (what a watcher
  // actually reads — `async_value.ts`, recorded from the real package), not `create`'s own return.
  const outerType = node['type'] as Node | undefined;
  const outerName = typeof outerType?.['name'] === 'string' ? (outerType['name'] as string) : undefined;
  const generics = typeArgumentsOf(outerName);
  const fn = scope.module.use(RUNTIME, 'defineFamily');
  if (generics.length !== 2) return `${fn}('${shape.kind}', ${createText}${optionsText})`;
  const [valueName, argName] = generics as [string, string];
  const valueType = typeTextOf({ name: valueName, nullable: valueName.endsWith('?') }, (n) => scope.module.use(RUNTIME, n));
  const argType = typeTextOf({ name: argName, nullable: argName.endsWith('?') }, (n) => scope.module.use(RUNTIME, n));
  const valueTypeText = shape.kind === 'future' || shape.kind === 'stream' ? `${scope.module.use(RUNTIME, 'AsyncValue')}<${valueType}>` : valueType;
  return `${fn}<${valueTypeText}, ${argType}>('${shape.kind}', ${createText}${optionsText})`;
}

// ── ADR-0030: ScaffoldMessenger / SnackBar presentation ─────────────────────────────────────────────

/** The four `ScaffoldMessengerState` methods this decision recognizes (ADR-0030 §8). */
const SCAFFOLD_MESSENGER_METHODS: ReadonlySet<string> = new Set([
  'showSnackBar',
  'hideCurrentSnackBar',
  'removeCurrentSnackBar',
  'clearSnackBars',
]);

/** `SnackBar`'s own supported named arguments (ADR-0030 §8) — anything else is refused, not dropped (§12). */
const SNACKBAR_ALLOWED_ARGS: ReadonlySet<string> = new Set(['content', 'action', 'duration']);

/** `SnackBarAction`'s own supported named arguments (ADR-0030 §11) — anything else is refused, not dropped. */
const SNACKBAR_ACTION_ALLOWED_ARGS: ReadonlySet<string> = new Set(['label', 'onPressed']);

/**
 * Whether a resolved type is Flutter's real `name` — the type's own **library**, not a hand-kept full
 * path, the identical check `isKitProvided` already uses (`runtime.ts`). Real Flutter SDK evidence (this
 * milestone's own build-proof fixture) is what this exists for: `ScaffoldMessengerState`/`SnackBar`
 * resolve to `package:flutter/src/material/scaffold.dart`/`.../snack_bar.dart`, not the more guessable
 * `package:flutter/widgets.dart` an earlier investigation pass assumed from a hand-written test stand-in
 * — an internal-file path the real SDK is free to reorganize across versions, which a full-path match
 * would have silently broken on. `name` is still checked exactly: the prefix alone would also match an
 * unrelated Flutter class of the same generic shape.
 */
function isFlutterType(type: Node | undefined, name: string): boolean {
  const library = type?.['library'];
  return isFrameworkLibrary(library) && type?.['name'] === name;
}

/**
 * Whether `node` is a recognized `ScaffoldMessenger`-family call (ADR-0030 §6) — checked by the
 * *receiver's* own resolved type, never by the method's bare name alone (the M8-V numeric-method
 * pattern, extended past `dart:core`), so a project-defined class's own same-named method is untouched
 * and falls through to the ordinary lowering (a required negative control, ADR-0030 §6). Survives one
 * level of local-variable indirection (`final m = ScaffoldMessenger.of(context); m.showSnackBar(...)`,
 * ADR-0030 §6/G13) because the receiver's *resolved type* — not its shape — is what is checked.
 *
 * Exported so `component.ts`'s own `declareSnackbarHost` and `pipeline.ts`'s own program-wide scan can
 * ask the identical question, rather than three call sites drifting into three different definitions of
 * "recognized".
 */
export function isScaffoldMessengerCall(node: Node): boolean {
  const method = node['method'];
  if (typeof method !== 'string' || !SCAFFOLD_MESSENGER_METHODS.has(method)) return false;
  const receiver = node['receiver'] as Node | undefined;
  return isFlutterType(receiver?.['type'] as Node | undefined, 'ScaffoldMessengerState');
}

/** What a program-wide scan for `ScaffoldMessenger`-family shapes found (ADR-0030 §10). */
export interface ScaffoldMessengerSurvey {
  /** Whether the program calls a recognized `ScaffoldMessenger`-family method anywhere. */
  readonly needsHost: boolean;
  /** Whether the program constructs a `ScaffoldMessenger` widget anywhere — see {@link EmitScope.hasNestedScaffoldMessenger}. */
  readonly hasNestedMessenger: boolean;
}

/**
 * Walks the whole program once for both facts `pipeline.ts`'s `rootScope`/`generate` need before any
 * component is emitted: whether `providers.tsx` should declare a `SnackbarHostProvider` at all, and
 * whether every recognized call must refuse (ADR-0030 §10). One walk, not two — the same node can answer
 * both questions, and a document large enough for this to matter is exactly the case worth not walking
 * twice for.
 *
 * @param nodes - every node in the canonical program (`context.program.nodes` — top-level declarations;
 * this recurses into each one's own fields to reach the nested `logic.MethodCall`/`ui.Element` nodes a
 * component's render tree or an action's body actually carries).
 */
export function surveyScaffoldMessenger(nodes: readonly unknown[]): ScaffoldMessengerSurvey {
  let needsHost = false;
  let hasNestedMessenger = false;

  const visit = (value: unknown): void => {
    if (needsHost && hasNestedMessenger) return; // both already known; nothing left to learn
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const node = value as Node;
    if (node['kind'] === 'logic.MethodCall' && isScaffoldMessengerCall(node)) {
      needsHost = true;
    } else if (node['kind'] === 'ui.Element') {
      const component = node['component'] as Node | undefined;
      const library = component?.['library'];
      if (
        component?.['name'] === 'ScaffoldMessenger' &&
        isFrameworkLibrary(library)
      ) {
        hasNestedMessenger = true;
      }
    }
    for (const child of Object.values(node)) visit(child);
  };

  for (const node of nodes) visit(node);
  return { needsHost, hasNestedMessenger };
}

/**
 * Lowers a recognized `ScaffoldMessenger`-family call (ADR-0030) to the runtime kit's own snack bar
 * host — a hook the generator hoists to the top of this component's render body
 * (`component.ts`'s `declareSnackbarHost`), exactly the rules-of-hooks reason `routerLocal` is hoisted
 * rather than read at the call site. Never reaches an ordinary `MISSING_CAPABILITIES` refusal: every
 * shape this decision does not authorize is refused explicitly, here, with its own reason.
 */
function lowerScaffoldMessengerCall(node: Node, scope: EmitScope): string {
  const method = String(node['method'] ?? '');

  // §10: no nested-messenger semantics. Checked once, program-wide (`hasNestedScaffoldMessenger`,
  // `pipeline.ts`'s `rootScope`) — an explicit nested `ScaffoldMessenger` widget makes *every*
  // `.of(context)` in the program unprovable, not just the ones lexically near it (ADR-0030 §10, G14:
  // the analyzer has no structural link between a nested widget and a distant call site).
  if (scope.hasNestedScaffoldMessenger === true) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      'this program constructs a `ScaffoldMessenger` widget explicitly, somewhere. Flutter resolves ' +
        '`ScaffoldMessenger.of(context)` to whichever messenger is nearest in the widget tree, and this ' +
        "generator cannot prove which messenger any *particular* call resolves to once more than one " +
        'exists — so every `ScaffoldMessenger`-family call in this program is refused, not just the ones ' +
        'textually near the nested widget (ADR-0030). Owner: an ADR extending root-messenger-only support.',
      idOf(node),
    );
    return REFUSED;
  }

  if (scope.snackbarHostLocal === undefined) {
    // Defensive only — `declareSnackbarHost` hoists this hook in every component that reaches a
    // recognized call, so a real generated program never observes this branch.
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      'this call needs the snack bar host, which this component did not hoist. That is a defect in the ' +
        'generator, not in the program.',
      idOf(node),
    );
    return REFUSED;
  }

  // The receiver's own emitted text, not `scope.snackbarHostLocal` directly: for a direct call
  // (`ScaffoldMessenger.of(context).showSnackBar(...)`) the receiver *is* a recognized `logic.Call`
  // that already lowers to the hoisted host (this file's own `logic.Call` case, ADR-0030 §6/G13); for
  // one local-variable indirection (`final m = ScaffoldMessenger.of(context); m.showSnackBar(...)`) the
  // receiver is an ordinary `logic.Ref` to `m`, which already resolves to `m`'s own local name. Reading
  // `scope.snackbarHostLocal` here directly would bypass that local entirely, leaving `const m =
  // snackbarHost;` declared and never read — a real defect the build proof's own `tsc` step does not
  // catch (this generator's tsconfig sets no `noUnusedLocals`), so this is not a redundant precaution.
  const host = emitExpression(node['receiver'] as Node, scope);
  if (host === REFUSED) return REFUSED;

  switch (method) {
    case 'hideCurrentSnackBar':
      return `${host}.hide()`;
    case 'removeCurrentSnackBar':
      return `${host}.remove()`;
    case 'clearSnackBars':
      return `${host}.clear()`;
    case 'showSnackBar':
      return lowerShowSnackBar(node, scope, host);
    default:
      // Unreachable: `isScaffoldMessengerCall` only matches `SCAFFOLD_MESSENGER_METHODS`.
      return REFUSED;
  }
}

/**
 * `ScaffoldMessenger.of(context).showSnackBar(SnackBar(...))` — the one member of the family that
 * carries content (ADR-0030 §7/§8).
 */
function lowerShowSnackBar(node: Node, scope: EmitScope, snackbarHost: string): string {
  const args = asArray(node['args']);
  const rawArg = args[0];
  const snackBar =
    args.length === 1 && rawArg !== undefined && rawArg['kind'] === 'logic.Ref'
      ? scope.localSnackBars?.get(String(rawArg['name'] ?? ''))
      : rawArg;
  if (args.length !== 1 || snackBar === undefined || snackBar['kind'] !== 'logic.New') {
    // G17: an indirect reference (`final bar = SnackBar(...); ...showSnackBar(bar)`) — never recognized
    // (ADR-0030 §12). This generator only reaches a bare `logic.New` here in the first place because
    // extraction only ever set `presentedContent` on a *direct inline* construction (ADR-0030 §7); an
    // indirect reference is a `logic.Ref` here instead, which fails this check on its own `kind`.
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      '`showSnackBar` is only supported with a direct, inline `SnackBar(...)` argument — a stored ' +
        'reference is not (ADR-0030). Write the `SnackBar(...)` directly in the call.',
      idOf(node),
    );
    return REFUSED;
  }

  const namedArgs = (snackBar['namedArgs'] as Record<string, Node> | undefined) ?? {};
  for (const key of Object.keys(namedArgs)) {
    if (!SNACKBAR_ALLOWED_ARGS.has(key)) {
      scope.report(
        GeneratorDiagnosticCode.UnsupportedCapability,
        'error',
        `\`SnackBar.${key}\` has no lowering. This generator supports \`content\`, \`action\` and ` +
          '`duration` (ADR-0030) — the narrow subset real Flutter/Dart-SDK evidence proved safe. A ' +
          'different property needs its own evidence before it can be added.',
        idOf(node),
      );
      return REFUSED;
    }
  }

  const contentNode = snackBar['presentedContent'] as Node | undefined;
  if (contentNode === undefined || scope.renderWidget === undefined) {
    // Extraction only sets `presentedContent` on the recognized direct-literal shape (ADR-0030 §7); its
    // absence here means this `SnackBar(...)` was reached some other way this generator does not (yet)
    // support, or (a unit test of this emitter alone) the widget-render hook is simply unwired.
    scope.report(
      GeneratorDiagnosticCode.UnsupportedCapability,
      'error',
      'this `SnackBar`’s own `content:` was not extracted as a real widget subtree — a defect in the ' +
        'compiler, not in the program, unless this `SnackBar` was reached some way other than a direct ' +
        '`ScaffoldMessenger.of(context).showSnackBar(SnackBar(...))` call (ADR-0030).',
      idOf(node),
    );
    return REFUSED;
  }
  const contentJsx = scope.renderWidget(contentNode, 1, scope);

  const options: string[] = [];

  const actionNode = namedArgs['action'];
  if (actionNode !== undefined) {
    const actionArgs = (actionNode['namedArgs'] as Record<string, Node> | undefined) ?? {};
    for (const key of Object.keys(actionArgs)) {
      if (!SNACKBAR_ACTION_ALLOWED_ARGS.has(key)) {
        scope.report(
          GeneratorDiagnosticCode.UnsupportedCapability,
          'error',
          `\`SnackBarAction.${key}\` has no lowering. This generator supports \`label\` and \`onPressed\` ` +
            'only (ADR-0030).',
          idOf(node),
        );
        return REFUSED;
      }
    }
    const label = actionArgs['label'];
    const onPressed = actionArgs['onPressed'];
    if (label !== undefined && onPressed !== undefined) {
      const labelText = emitExpression(label, scope);
      const onPressedText = emitExpression(onPressed, scope);
      if (labelText === REFUSED || onPressedText === REFUSED) return REFUSED;
      options.push(`action: { label: ${labelText}, onPress: ${onPressedText} }`);
    }
  }

  const durationNode = namedArgs['duration'];
  if (durationNode !== undefined) {
    const durationText = emitExpression(durationNode, scope);
    if (durationText === REFUSED) return REFUSED;
    options.push(`duration: ${durationText}`);
  }

  const optionsArg = options.length === 0 ? '' : `, { ${options.join(', ')} }`;
  return `${snackbarHost}.show(${contentJsx}${optionsArg})`;
}

/**
 * Lowers `logic.Assign` — the node the schema singles out as the dangerous one.
 *
 * > Distinct from `sig.Action.writes`, and not replaceable by it: `writes` is a data-flow summary (*which*
 * > signals change), while this is program semantics (*what they become*). Both are required.
 *
 * `AssignmentOperator` is a **closed enum**, unlike `Binary.operator`, and this handles every member. A
 * missing one is reported rather than passed through, because — in the schema's own words — *"a wrong
 * assignment operator writes the wrong value to state."*
 */
/**
 * Expressions whose **value is discarded** — an expression statement, a `for` update clause. Registered by
 * `statement.ts`; an assignment anywhere else has its value used, and is lowered so that it has one (below).
 */
const VALUE_UNUSED = new WeakSet<object>();

/** Records that `node`'s value is discarded, so an assignment there may be lowered to its bare effect. */
export function markValueUnused(node: unknown): void {
  if (node !== null && typeof node === 'object') VALUE_UNUSED.add(node);
}

/**
 * An assignment, an increment or a compound assignment, lowered so that it means what it means in Dart wherever it is.
 *
 * As a statement it is its effect. Used as a **value** — `if (++w > 4)`, `a++ + ++b`, `x = y = 3` — it also has one, and
 * the effect alone is wrong in two ways that both compiled and ran: a signal write (`_n.set(…)`) is `undefined`, and a
 * nested `w = w + 1 > 4` assigns the comparison to `w` (JavaScript's assignment binds loosest). Dart's `x++` is the OLD
 * value, `++x` and every other assignment the new one:
 *
 *     a++   →   ((_t) => (a = intAdd(a, 1), _t))(a)
 *     ++a   →   (a = intAdd(a, 1), a)
 */
function emitAssignment(node: Node, scope: EmitScope): string {
  const effect = emitAssignmentEffect(node, scope);
  if (effect === REFUSED || VALUE_UNUSED.has(node)) return effect;

  const target = node['target'] as Node;
  if (kindOf(target) === 'logic.MethodCall' && target['method'] === '[]') {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'error',
      'the value of an index assignment (`x = a[i] = v`, `f(a[i]++)`) is used, and has no lowering: the write is ' +
        '`listSetAt`/`mapSet`, which returns nothing. Write it as its own statement.',
      idOf(node),
    );
    return REFUSED;
  }
  const targetText = emitTarget(target, scope);
  const read = readTarget(target, targetText, scope);
  if (node['isPostfix'] === true) return `((_t) => (${effect}, _t))(${read})`;
  return `(${effect}, ${read})`;
}

function emitAssignmentEffect(node: Node, scope: EmitScope): string {
  const operator = String(node['operator'] ?? '');
  const target = node['target'] as Node;

  // `items[i] = v`, `cache[k] += 1`, `counts[k]++`: an index write (ADR-0051).
  if (kindOf(target) === 'logic.MethodCall' && target['method'] === '[]') {
    return emitIndexAssignment(node, target, operator, scope);
  }
  // `x.prop = v` where `prop` is an extension setter (ADR-0068).
  if (kindOf(target) === 'logic.PropertyAccess' && target['extensionTarget'] !== undefined && operator === 'assign') {
    const written = emitExpression(node['value'] as Node, scope);
    return written === REFUSED ? REFUSED : (emitExtensionUse(target, scope, undefined, written) ?? REFUSED);
  }
  const targetText = emitTarget(target, scope);
  const valueNode = node['value'] as Node | undefined;

  if (operator === 'increment' || operator === 'decrement') {
    // `isPostfix` is only observable when the expression's *value* is used (`x++` vs `++x`). As a statement
    // they are identical, and that is how actions use them.
    const step = operator === 'increment' ? '+' : '-';
    const current = readTarget(target, targetText, scope);
    // An `int` counter is checked like any other `int` operation (ADR-0050); a `double` or `num` is plain.
    const one: Node = { kind: 'logic.Lit', value: 1, type: { library: 'dart:core', name: 'int' } };
    const stepped = lowerNumericOperation(step, target, one, current, '1', scope, node);
    return assignTo(target, targetText, stepped ?? `${current} ${step} 1`, scope);
  }

  const value = emitExpression(valueNode, scope);
  const read = (): string => readTarget(target, targetText, scope);

  // Every compound operator is its binary operator applied to the target and the value, so it takes the *same*
  // lowering — folded, checked helper, or plain — rather than a second, hand-copied spelling (ADR-0050). The old
  // copies emitted `&=`, `|=`, `^=`, `<<=`, `>>=` as raw 32-bit JavaScript and `%=` with the wrong-for-negatives formula.
  const binary = COMPOUND_OPERATORS[operator];
  if (binary !== undefined) {
    const lowered = lowerNumericOperation(binary, target, valueNode, read(), value, scope, node);
    return assignTo(target, targetText, lowered ?? `${read()} ${binary} ${value}`, scope);
  }

  switch (operator) {
    case 'assign':
      return assignTo(target, targetText, value, scope);
    case 'divideAssign':
      return assignTo(target, targetText, `${read()} / ${value}`, scope);
    case 'ifNullAssign':
      return assignTo(target, targetText, `${read()} ?? ${value}`, scope);
    default:
      scope.report(
        GeneratorDiagnosticCode.UnsupportedExpression,
        'error',
        `the assignment operator \`${operator}\` has no lowering. A wrong assignment operator writes the ` +
          `wrong value to state, so this is refused rather than approximated.`,
        idOf(node),
      );
      return 'undefined';
  }
}

/**
 * A write whose target is an index — `list[i] = v`, `map[k] += 1`, `map[k]++` — lowered by the receiver's type to the
 * runtime's `listSetAt` / `mapSet` (ADR-0051).
 *
 * A compound form reads the element and writes it back, so the receiver and index are emitted twice; that is only the
 * same as once when they are pure (a reference, a literal, or a chain of them), so anything else is refused rather
 * than evaluated twice.
 */
function emitIndexAssignment(node: Node, target: Node, operator: string, scope: EmitScope): string {
  const valueNode = node['value'] as Node | undefined;
  const binary = COMPOUND_OPERATORS[operator];
  const stepped = operator === 'increment' || operator === 'decrement';
  const compound = operator !== 'assign';

  if (compound && !isPureChain(target)) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'error',
      'a compound assignment to an index (`m[k] += v`, `l[i]++`) reads and writes the element, so its receiver and ' +
        'index are evaluated twice; that is only the same as once for a plain reference or literal, and this one is not. ' +
        'Assign to a local first.',
      idOf(node),
    );
    return REFUSED;
  }

  const value = valueNode === undefined ? '' : emitExpression(valueNode, scope);
  if (valueNode !== undefined && value === REFUSED) return REFUSED;

  const one: Node = { kind: 'logic.Lit', value: 1, type: { library: 'dart:core', name: 'int' } };
  const compute = (current: string): string => {
    if (operator === 'assign') return value;
    if (stepped) {
      const step = operator === 'increment' ? '+' : '-';
      return lowerNumericOperation(step, target, one, current, '1', scope, node) ?? `${current} ${step} 1`;
    }
    if (binary !== undefined) {
      return lowerNumericOperation(binary, target, valueNode, current, value, scope, node) ?? `${current} ${binary} ${value}`;
    }
    if (operator === 'divideAssign') return `${current} / ${value}`;
    if (operator === 'ifNullAssign') return `${current} ?? ${value}`;
    return REFUSED;
  };

  const lowered = lowerIndexWrite(target, compute, collectionDeps(scope));
  if (lowered !== undefined) return lowered;

  scope.report(
    GeneratorDiagnosticCode.UnsupportedExpression,
    'error',
    `an index write (\`[]=\`) on ${sdkTypeOf((target['receiver'] as Node | undefined)?.['type'] as Node | undefined) ?? 'this receiver'} has ` +
      'no lowering: only a `List` and a `Map` have one (ADR-0051).',
    idOf(node),
  );
  return REFUSED;
}

/** The signal a `logic.Ref` target names, if it is one. */
function signalTargetOf(target: Node, scope: EmitScope): string | undefined {
  if (kindOf(target) !== 'logic.Ref') return undefined;
  const id = target['target'];
  return typeof id === 'string' && scope.signalRead(id) !== undefined ? id : undefined;
}

/** The place being written, as text — used when the target is an ordinary lvalue. */
function emitTarget(target: Node, scope: EmitScope): string {
  if (kindOf(target) === 'logic.Ref') {
    const id = target['target'];
    if (typeof id === 'string') {
      const local = scope.localName(id);
      if (local !== undefined) return local;
    }
    const name = target['name'];
    if (typeof name === 'string') return identifierOf(name);
  }
  return emitExpression(target, scope);
}

/** Reads the current value of the place being written. */
function readTarget(target: Node, targetText: string, scope: EmitScope): string {
  const signal = signalTargetOf(target, scope);
  // `peek`, not `get`. A read-modify-write inside an action must not subscribe the enclosing computation to
  // the signal it writes — the kit's own `update` does exactly this, for exactly this reason.
  if (signal !== undefined) return `${signalName(signal, scope)}.peek()`;
  return targetText;
}

/** The identifier of a signal object in scope — asked for directly, never parsed out of a read. */
function signalName(id: string, scope: EmitScope): string {
  return scope.signalLocal(id) ?? '';
}

/**
 * Writes to the place.
 *
 * A signal is written with `.set(...)`, never `=`. This is the whole reason the generator knows which
 * `logic.Ref`s are signals: `count = count + 1` in Dart is `count.set(count.peek() + 1)` here, and emitting
 * the assignment verbatim would rebind a local and leave the state untouched — generated React state that
 * never updates, which is the defect `sig.Action`'s own schema doc warns about.
 */
function assignTo(target: Node, targetText: string, value: string, scope: EmitScope): string {
  const signal = signalTargetOf(target, scope);
  if (signal !== undefined) return `${signalName(signal, scope)}.set(${value})`;
  // `_c.value = 1` writes a property of an object a signal holds: assigned, then the signal is told (M12).
  const held = kindOf(target) === 'logic.PropertyAccess' ? objectSignalOf(target['receiver'] as Node | undefined, scope) : undefined;
  if (held !== undefined) return `(${targetText} = ${value}, ${held}.touch())`;
  return `${targetText} = ${value}`;
}

/**
 * Produces a deterministic, collision-resistant CSS custom property name for a token name.
 *
 * Case is preserved so `BrandColors` and `brandColors` never collide; dots and any non-identifier
 * characters become `-`. Exported here and re-exported by `theme.ts` to keep zero circular imports.
 */
export function cssVarName(tokenName: string): string {
  const sanitized = tokenName.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `--fb-${sanitized}`;
}

/**
 * Lowers `Theme.of(context).extension<T>()!.field` and `Theme.of(context).extension<T>()?.field`
 * into a CSS custom-property reference (`"var(--fb-ext-<Class>-<field>)"`) when the token exists,
 * or reports `BRG3010` when the extension class or field is unregistered/unknown (Phase 4A-3).
 *
 * Returns `undefined` for any `logic.PropertyAccess` that is not a `Theme.of(...).extension<T>()`
 * field read, leaving unrelated lowering untouched.
 */
function isThemeExtensionCall(expr: Node | undefined): string | undefined {
  if (expr === undefined || kindOf(expr) !== 'logic.MethodCall' || expr['method'] !== 'extension') {
    return undefined;
  }
  const themeOfCall = expr['receiver'] as Node | undefined;
  if (themeOfCall === undefined) return undefined;

  const isRealCall =
    kindOf(themeOfCall) === 'logic.Call' &&
    kindOf((themeOfCall['callee'] as Node | undefined) ?? {}) === 'logic.Ref' &&
    String((themeOfCall['callee'] as Node)['name'] ?? '') === 'Theme.of';

  const isMethodCall =
    kindOf(themeOfCall) === 'logic.MethodCall' &&
    themeOfCall['method'] === 'of' &&
    kindOf((themeOfCall['receiver'] as Node | undefined) ?? {}) === 'logic.Ref' &&
    String((themeOfCall['receiver'] as Node)['name'] ?? '') === 'Theme';

  if (!isRealCall && !isMethodCall) return undefined;

  const typeArgs = expr['typeArgs'] as readonly Node[] | undefined;
  const rawTypeName =
    typeArgs !== undefined && typeArgs.length === 1
      ? String(typeArgs[0]?.['name'] ?? '')
      : String((expr['type'] as Node | undefined)?.['name'] ?? '');
  const className = rawTypeName.replace(/\?$/, '').split('<')[0] ?? '';
  return className === '' ? undefined : className;
}

function resolveThemeExtensionField(className: string, fieldName: string, node: Node, scope: EmitScope): string {
  const tokenName = `ext.${className}.${fieldName}`;
  const registered = scope.themeExtensionTokens;
  if (registered !== undefined && registered.has(tokenName)) {
    return JSON.stringify(`var(${cssVarName(tokenName)})`);
  }

  const hasClass = registered !== undefined && [...registered].some((t) => t.startsWith(`ext.${className}.`));
  scope.report(
    GeneratorDiagnosticCode.UnresolvedThemeRole,
    'error',
    hasClass
      ? `\`Theme.of(context).extension<${className}>().${fieldName}\` references unknown field \`${fieldName}\` on \`${className}\`.`
      : `\`Theme.of(context).extension<${className}>().${fieldName}\` references unregistered \`ThemeExtension\` \`${className}\`. Register it in \`ThemeData.extensions\`.`,
    idOf(node),
  );
  return REFUSED;
}

function tryEmitThemeExtensionAccess(node: Node, scope: EmitScope): string | undefined {
  let receiver = node['receiver'] as Node | undefined;
  if (receiver === undefined) return undefined;

  // Unwrap Dart's non-null assertion (`!`), represented as `logic.NullCheck` with no `fallback`.
  if (kindOf(receiver) === 'logic.NullCheck' && receiver['fallback'] === undefined) {
    receiver = receiver['operand'] as Node | undefined;
    if (receiver === undefined) return undefined;
  }

  const className = isThemeExtensionCall(receiver);
  if (className === undefined) return undefined;
  const fieldName = String(node['property'] ?? '');
  if (fieldName === '') return undefined;

  return resolveThemeExtensionField(className, fieldName, node, scope);
}

/**
 * Matches the real Dart analyzer's desugaring of `Theme.of(context).extension<T>()?.field`:
 * `Let($n = Theme.of(context).extension<T>(), $n != null ? $n.field : null)`.
 */
function tryEmitThemeExtensionLet(node: Node, scope: EmitScope): string | undefined {
  const binding = node['binding'] as Node | undefined;
  if (binding === undefined) return undefined;
  const tempName = String(binding['name'] ?? '');
  if (tempName === '') return undefined;
  const className = isThemeExtensionCall(binding['initializer'] as Node | undefined);
  if (className === undefined) return undefined;

  const body = node['body'] as Node | undefined;
  if (body === undefined || kindOf(body) !== 'logic.Conditional') return undefined;
  const test = body['test'] as Node | undefined;
  if (
    test === undefined ||
    kindOf(test) !== 'logic.Binary' ||
    test['operator'] !== '!=' ||
    kindOf((test['left'] as Node | undefined) ?? {}) !== 'logic.Ref' ||
    String((test['left'] as Node)['name'] ?? '') !== tempName
  ) {
    return undefined;
  }
  const thenExpr = body['then'] as Node | undefined;
  if (
    thenExpr === undefined ||
    kindOf(thenExpr) !== 'logic.PropertyAccess' ||
    kindOf((thenExpr['receiver'] as Node | undefined) ?? {}) !== 'logic.Ref' ||
    String((thenExpr['receiver'] as Node)['name'] ?? '') !== tempName
  ) {
    return undefined;
  }
  const fieldName = String(thenExpr['property'] ?? '');
  if (fieldName === '') return undefined;

  return resolveThemeExtensionField(className, fieldName, node, scope);
}
