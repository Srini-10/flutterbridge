// The routing emitter — `app.Route` → a `RouterDescriptor`.
//
// ## Spec v2.4 §A17.6 is this file's whole boundary
//
// > **How an inline destination becomes a URL on a path-based target is out of scope**, and deliberately so.
// > A `component` destination says only what the Flutter program does: it renders that component, with those
// > arguments, on a new stack entry. Whether the React/Next.js generator gives it a synthetic route, a modal,
// > or a client-side stack is a legalization decision, to be made in the layer that knows the target — with
// > the evidence in front of it, not guessed at here.
//
// This *is* that layer, and M3-B declined to decide, on the grounds that there was no evidence: at the time,
// `hello_bridge` had one `Navigator.push` and the applications that would show the pattern at scale were not
// in this repository.
//
// **That reasoning has expired, and the diagnostic below no longer repeats it.** M6-D measured 62 pushes and
// 93 `MaterialPageRoute`s across two production applications, and ADR-0025 re-diagnosed the blocker: the
// generator is not waiting for evidence about URL policy, it is waiting for a UIR node that says *perform
// this transition here*. What a `component` destination becomes on a path-based target is still a
// legalization decision this layer owns — but it is no longer the thing standing in the way.
//
// The lesson is worth keeping where the mistake was made: **a diagnostic must describe a capability, not the
// state of the evidence when it was written.** "One push, in one fixture" was true for one milestone, shipped
// to users for three more, and was wrong by more than an order of magnitude by the time anybody re-measured.
// A sentence that has to be re-measured to stay true does not belong in a message.
//
// So a `component` destination reports `BRG3008` and is not emitted. That is a stated hole, which is the one
// kind this project accepts. The router descriptor carries the declared routes; the state machine that would
// push a component already exists in the kit (`createRouter`'s `Destination` union mirrors §A17 exactly).

import { GeneratorDiagnosticCode } from '../diagnostics/codes.js';
import { stringLiteral, type EmitScope } from './expression.js';
import { identifierOf, type ModuleBuilder } from './module.js';

const RUNTIME = '@flutterbridge/runtime-react';

type Node = Record<string, unknown>;

const idOf = (node: Node): string | undefined => (typeof node['id'] === 'string' ? node['id'] : undefined);

/** The route table, and what each route renders. */
export interface RouteTable {
  /** The exported descriptor's name. */
  readonly descriptor: string;
  /** Route name → the `ui.Component` node id it renders. */
  readonly components: ReadonlyMap<string, string>;
}

/**
 * Emits the router descriptor.
 *
 * @param routes - every `app.Route` in the program.
 * @param transitions - every `app.RouteTransition`, for the destinations this generator cannot route.
 * @param module - the file to write into.
 * @param scope - resolution and reporting.
 * @returns the descriptor's name and the route→component map.
 */
export function emitRoutes(
  routes: readonly Node[],
  transitions: readonly Node[],
  module: ModuleBuilder,
  scope: EmitScope,
  performed: ReadonlySet<string> = new Set<string>(),
): RouteTable {
  const typeName = module.use(RUNTIME, 'RouterDescriptor', { typeOnly: true });
  const exported = module.declare('routes', 'routes');
  const components = new Map<string, string>();

  // Sorted by path. Program order is hash order; a route table that reorders when a path's text changes is a
  // diff nobody can read.
  const sorted = [...routes].sort((a, b) => (String(a['path']) < String(b['path']) ? -1 : 1));

  for (const transition of transitions) {
    // A transition a `logic.Navigate` performs is **no longer unroutable**. M7-C found BRG3008's stated
    // blocker — the missing URL — was never the real one: the kit's `Destination` has always modelled a
    // path-less component push and §A17.6 says none is invented. What was missing was a node saying
    // *perform this here* (ADR-0025 D2) and something that renders the stack (`RouterOutlet`). With both,
    // an inline push compiles and shows a screen.
    //
    // So this now fires for exactly what it was always about: an edge nothing performs, because the
    // analyzer could not lower the call that would have.
    const performedId = idOf(transition);
    if (performedId !== undefined && performed.has(performedId)) {
      continue;
    }
    if (typeof transition['component'] === 'string' && transition['target'] === undefined) {
      scope.report(
        GeneratorDiagnosticCode.UnroutableDestination,
        'error',
        'this navigation constructs its destination inline (`Navigator.push(MaterialPageRoute(...))`), so it ' +
          'names no route and has no path (Spec v2.4 §A17). The edge is in the nav graph and **nothing ' +
          'performs it** — no `logic.Navigate` names this transition, which means the analyzer could not ' +
          'lower the call that would have. An inline push whose call *is* lowered renders through the ' +
          'runtime stack and needs no URL (§A17.6). That is a compiler gap, not a defect in your program.',
        idOf(transition),
      );
    }
  }

  const names = new Map<Node, string>();
  for (const route of sorted) {
    const component = route['component'];
    const name = routeNameOf(route);
    names.set(route, name);
    if (typeof component === 'string') components.set(name, component);
  }

  module.line('/** The route table, projected from the program\'s `app.Route` nodes (ADR-19). */');
  module.line(`export const ${exported}: ${typeName} = {`);
  module.block(() => {
    module.line('routes: [');
    module.block(() => {
      for (const route of sorted) {
        module.line(
          `{ name: ${stringLiteral(names.get(route) ?? '')}, path: ${stringLiteral(String(route['path'] ?? '/'))} },`,
        );
      }
    });
    module.line('],');
    const initial = sorted.find((route) => route['path'] === '/') ?? sorted[0];
    if (initial !== undefined) {
      module.line(`initial: ${stringLiteral(names.get(initial) ?? '')},`);
    }
  });
  module.line('};');
  module.line();

  if (sorted.length === 0) {
    scope.report(
      GeneratorDiagnosticCode.UnsupportedExpression,
      'warning',
      'the program declares no routes, so the generated router has none. `app.RouteTransition` call sites ' +
        'are what would populate the nav graph, and the analyzer emits none for this program.',
    );
  }

  return { descriptor: exported, components };
}

/**
 * The identity a construction site's destination is keyed by (M7-G).
 *
 * A component with no declared parameters renders identically no matter which transition reached it —
 * `<X />` is `<X />` — so its bare id is enough, and sharing one entry across every push to it is
 * correct, not a shortcut. A component that declares any parameter may be constructed differently by
 * different transitions (two pushes with different constant arguments are the ordinary case this exists
 * for, not an edge one it merely tolerates), so it is keyed by *that transition's own id* instead — the
 * one identity the analyzer already mints per push, deliberately never a name, a span, or whichever
 * caller happened to be found first.
 *
 * `pipeline.ts`'s `componentScreens` and `statement.ts`'s `destinationOf` both call this, so the map a
 * push looks itself up in at runtime and the map the page registers a screen under are provably the same
 * key — computed once, here, rather than agreed on by two independent implementations.
 */
export function screenKeyFor(componentId: string, transition: Node, scope: EmitScope): string {
  const destination = scope.node(componentId) as unknown as Node | undefined;
  const params = Array.isArray(destination?.['params']) ? (destination['params'] as unknown[]) : [];
  if (params.length === 0) return componentId;
  return idOf(transition) ?? componentId;
}

/**
 * Whether an argument's value can only be computed **where the navigation happens** — it reads something the
 * call site has and the page module does not.
 *
 * An inline destination (`Navigator.push`, `showDialog`, `showModalBottomSheet` constructing a component) is an entry
 * on the runtime's stack, not a URL, so nothing forces its arguments to be constants. The page module emits a wrapper
 * for the ones that *are* — `title: 'Details'` — and the push itself carries the rest as `props`, evaluated in the
 * component that pushes: its own constructor parameters, its locals, a closure over both.
 *
 * The test is structural, on the binding, because **two emitters must agree on it** — `pipeline.ts` decides what
 * the wrapper omits and `statement.ts` decides what the push carries — and they run against different scopes, so a
 * probe of "does this lower cleanly here" would give each a different answer. Per-invocation state is:
 *
 * - a `bind.Param` — the caller's own constructor parameter;
 * - a `logic.Ref` with no `target` (a parameter has no id, ADR-17) or whose `target` no top-level node answers to (a
 *   local variable, which lives in a statement body and never in the program's index);
 * - a `logic.Lambda` — a closure, which captures whatever surrounds it;
 * - a signal or an action a component still owns — N11 moves what a boundary shares into a store, and what it did not
 *   move is read where its component is.
 *
 * A `logic.Ref` that resolves — a store signal, a lifted action, a function — is module-level and stays static.
 */
export function readsCallSiteState(binding: unknown, scope: EmitScope): boolean {
  let found = false;
  const visit = (value: unknown): void => {
    if (found) return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const node = value as Node;
    const kind = node['kind'];
    if (kind === 'bind.Param' || kind === 'logic.Lambda') {
      found = true;
      return;
    }
    if (kind === 'logic.Ref' || kind === 'bind.Signal') {
      const target = kind === 'bind.Signal' ? node['signal'] : node['target'];
      const declared = typeof target === 'string' ? (scope.node(target) as unknown as Node | undefined) : undefined;
      // A component's own signal or action is its instance's — until N11 promotes it into a store, which is what
      // makes it module-level. Anything unpromoted is read where the component is.
      const componentOwned =
        declared !== undefined &&
        ((declared['kind'] === 'sig.Signal' && declared['scope'] !== 'store') || declared['kind'] === 'sig.Action') &&
        declared['store'] === undefined;
      if (declared === undefined || componentOwned) {
        found = true;
        return;
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(binding);
  return found;
}

/**
 * The names a route supplies to its component, from `app.Route.arguments` (ADR-0025 D1).
 *
 * An argument with no `name` is not a name that can satisfy anything, so it is not counted — the check
 * below reports a parameter as unsatisfied unless something *nameable* covers it.
 */
export function suppliedArgumentNames(route: Node): ReadonlySet<string> {
  const args = Array.isArray(route['arguments']) ? (route['arguments'] as Node[]) : [];
  const names = new Set<string>();
  for (const argument of args) {
    const name = argument['name'];
    if (typeof name === 'string' && name !== '') names.add(name);
  }
  return names;
}

/**
 * The arguments a route passes to its component, in the document's order.
 *
 * Order is the construction site's order, which is the author's. Sorting would be a second opinion about
 * a list the program already stated.
 */
export function routeArguments(route: Node): readonly Node[] {
  return Array.isArray(route['arguments']) ? (route['arguments'] as Node[]) : [];
}

/**
 * Reports every route whose component cannot be constructed from what the route records.
 *
 * A route renders its component with the arguments `app.Route.arguments` carries. If the component
 * declares a **required** parameter that no argument supplies, the emitted project cannot typecheck —
 * and M6-C measured that this used to be silent: `bridge build` reported success and the failure appeared
 * in `tsc`, one layer below the source the developer wrote.
 *
 * Until M7-D the field did not exist, so every required parameter was unsatisfiable and this fired for
 * all of them. It exists now and the analyzer populates it, so the question narrowed to the one it was
 * always about: **is there a value for this parameter?** A parameter the construction site passes is no
 * longer reported, because there is nothing missing about it.
 *
 * What still reaches here is a required parameter with no argument at all. In valid Dart that is not a
 * program the author wrote wrong — `Panel()` against `required this.label` does not compile — so it means
 * the compiler could not record the value: a **positional** argument, whose parameter name is not stated
 * at the call site; an argument whose expression has no UIR node, dropped rather than serialized as Dart
 * source; or a construction no scoped walk reached, whose arguments cannot be bound without inventing a
 * scope. Each is a compiler gap, and the message says so rather than blaming the program.
 *
 * @param routes - every `app.Route` in the program.
 * @param components - every `ui.Component`, to resolve `route.component` to its parameters.
 * @param scope - reporting.
 */
export function reportUnsatisfiableConstructions(
  constructions: readonly Node[],
  components: readonly Node[],
  scope: EmitScope,
): void {
  const byId = new Map<string, Node>();
  for (const component of components) {
    const id = idOf(component);
    if (id !== undefined) byId.set(id, component);
  }

  for (const construction of constructions) {
    const component = construction['component'];
    if (typeof component !== 'string') continue;
    const target = byId.get(component);
    if (target === undefined) continue;

    const params = Array.isArray(target['params']) ? (target['params'] as Node[]) : [];
    // Only *required* parameters. An optional one is satisfied by its own default, so a construction that
    // omits it renders exactly what the Flutter program renders.
    const required = params.filter((param) => param['required'] === true).map((param) => String(param['name']));
    if (required.length === 0) continue;

    const supplied = suppliedArgumentNames(construction);
    const missing = required.filter((name) => !supplied.has(name));
    if (missing.length === 0) continue;

    const describe =
      construction['kind'] === 'app.Route'
        ? `the route \`${String(construction['path'] ?? '/')}\``
        : `the push at ${spanOf(construction)}`;

    scope.report(
      GeneratorDiagnosticCode.RouteComponentArguments,
      'error',
      `${describe} renders \`${String(target['name'] ?? component)}\`, whose constructor requires ` +
        `${missing.map((name) => `\`${name}\``).join(', ')}, and it supplies ` +
        `${supplied.size === 0 ? 'no arguments at all' : `only ${[...supplied].sort().map((name) => `\`${name}\``).join(', ')}`}. ` +
        "Missing capability: recording that argument. Owner: the analyzer's extractor. An argument is " +
        'recorded only when its parameter is named at the construction site and its value has a UIR node ' +
        '— a positional argument states no name, and an expression with no node is dropped rather than ' +
        'carried as Dart source. Emitting the component without it would produce a call that cannot ' +
        'typecheck, so nothing is emitted instead.',
      idOf(construction),
    );
  }
}

function spanOf(node: Node): string {
  const span = node['span'] as Node | undefined;
  if (span === undefined) return 'an unknown location';
  return `${String(span['file'])}:${String(span['line'])}`;
}

/**
 * A route's name in the descriptor.
 *
 * `app.Route` has a `path`, not a name — the kit's `RouteDescriptor.name` is its own identity for the route,
 * and the path is what the program actually stated. Deriving the name from the path keeps the two consistent
 * and is deterministic: `/product/:id` → `product-id`.
 */
export function routeNameOf(route: Node): string {
  const path = String(route['path'] ?? '/');
  const segments = path.split('/').filter(Boolean).map((segment) => segment.replace(/^:/, ''));
  return segments.length === 0 ? 'root' : identifierOf(segments.join('-')).replace(/_/g, '-');
}
