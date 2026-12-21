/// Lexical scopes.
///
/// Layer: `session` (extraction).
///
/// A scope answers one question — *what does this name mean here?* — and it answers it the way Dart
/// does: innermost first, walking outward. Shadowing is not an edge case to be handled; it is the
/// rule, and it falls out of the chain for free.
///
/// **No module-scope mutable state** (ADR-15). A scope is a value: entering one returns a new scope
/// whose parent is the old one, and leaving one is simply letting it go out of the caller's hands.
/// Two files, or two isolates, extracting at once cannot see each other, because there is nothing to
/// see.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:meta/meta.dart';

/// What a name in scope refers to.
enum Binds {
  /// A local variable or a `for`/`catch` binding.
  local,

  /// A parameter of the enclosing function, method, or widget constructor.
  parameter,

  /// An instance field of the enclosing class.
  field,

  /// A reactive field — a signal. Reads of it are reactive reads.
  signal,

  /// A top-level declaration: a class, function, enum, or variable.
  topLevel,

  /// A method of the enclosing class that writes state, and is therefore a `sig.Action`.
  ///
  /// Distinct from [Binds.field] because a reference to it is a reference to a *node* — the action carries a
  /// symbol, and `logic.Ref.target` resolves to it. That is what makes the tear-off
  /// `onDestinationSelected: _select` reach the generator as something it can call, rather than as a bare
  /// name it reports `BRG3006` for.
  action,

  /// A field whose type is a declared store (ADR-27) — `final FavoritesStore _favorites =
  /// FavoritesStore();`. Distinct from [Binds.signal]: the field's *value* is a live store handle, not a
  /// plain reactive value, and its declaration is an `app.StoreInstance`, not a `sig.Signal`.
  storeInstance,
}

/// One binding in a scope.
@immutable
final class Binding {
  /// Creates a binding of [name].
  const Binding({
    required this.name,
    required this.binds,
    this.symbol,
    this.inlineValue,
    this.inlineScope,
    this.localFunction,
  });

  /// The name as written.
  final String name;

  /// What it is.
  final Binds binds;

  /// The symbol it resolves to, when it is something another record can refer to.
  ///
  /// An ordinary local (ADR-28), a `catch` clause's own exception binding (M8-S), and a `for`-loop's own
  /// declared variable (M9-A) all have one, despite nothing outside its own function ever naming it — it
  /// is needed *within* the function, by a later reference to the same declaration, and `Symbols.local`'s
  /// owner+ordinal scheme is what keeps two lexically distinct locals from colliding merely because they
  /// look alike. A `catch` clause's stack-trace binding does not yet — a real, narrower, separately-
  /// evidenced gap left unimplemented by design.
  final String? symbol;

  /// A build-method local's own initializer, substituted at every reference instead of named
  /// (M8-B, "structured build-method extraction").
  ///
  /// `ui.Component.render` has no statement sequence to declare a local in — it is a `ui.*` tree, not a
  /// `logic.Block` — so a reference cannot resolve to a sibling `logic.VarDecl` the way one does inside
  /// an action body. Re-extracting the declaration's own initializer at each use site is what carries the
  /// value into the tree instead, relying on the same invariant Flutter's own framework contract already
  /// requires of `build()`: it is free of externally observable side effects, so evaluating its
  /// expressions more than once (or reordering them relative to a later branch) does not change what the
  /// program renders. `null` for every other binding kind — nothing else needs this.
  final Expression? inlineValue;

  /// The scope [inlineValue] is evaluated in, when it is not the scope the name is read in: an argument inlined into a widget-returning
  /// helper (M12) is written in the *caller*, so its own names must not resolve against the helper's parameters.
  final Scope? inlineScope;

  /// A local widget-returning helper function declared inside `build()`, inlined at call sites.
  final FunctionDeclaration? localFunction;
}

/// Every ordinary local declaration's ordinal, within one owning body (ADR-28).
///
/// Computed once, by a single pre-order pass over the *whole* body — including nested closures, which
/// share their enclosing body's own numbering (ADR-28 §3) — **before** the main extraction walk begins,
/// and never touched again. This is why it is a plain, immutable `Map`, not a running counter: a local's
/// own `logic.VarDecl` (built once, from `_variable`) and the `Binding` a later reference resolves
/// against (built separately, from `_declaring`, at a different point in the same walk) both need the
/// *same* ordinal for the *same* declaration — a live counter incremented from two different call sites
/// would hand them different answers depending on which one asked first. A pre-computed lookup, keyed by
/// the analyzer's own resolved `Element` (stable and comparable within one compilation, never by name or
/// span), is unambiguous no matter how many times or in what order it is asked.
///
/// Scoped deliberately narrow: an ordinary `VariableDeclarationStatement`'s own declaration, a `catch`
/// clause's own exception binding, a `for-in` loop's own declared variable, and a C-style `for` loop's
/// own declared variable(s) all get one (ADR-28 §17, amended M8-S and M9-A — see
/// `docs/adr/0028-amendment-catch-clause-parameter-identity.md` and
/// `docs/adr/0028-amendment-for-loop-variable-identity.md`). A `catch` clause's *stack-trace* binding
/// remains unnumbered — a real, narrower, separately-evidenced gap, not yet given the same treatment.
Map<Element, int> _ordinalsOf(AstNode body) {
  final _OrdinalVisitor visitor = _OrdinalVisitor();
  body.accept(visitor);
  return visitor.ordinals;
}

final class _OrdinalVisitor extends RecursiveAstVisitor<void> {
  final Map<Element, int> ordinals = <Element, int>{};

  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    // `node.parent` is the `VariableDeclarationList`; its own parent distinguishes an ordinary
    // `final x = 1;` (a `VariableDeclarationStatement`) from a `for (var i = 0; ...)` declaration (a
    // `ForPartsWithDeclarations`) — ADR-28 originally numbered only the former; M9-A extends the same
    // shared sequence to the latter, on the identical reasoning M8-S already applied to a catch clause's
    // own exception binding (§3 of that amendment): a structural pre-pass numbers every declaration by
    // AST shape alone, regardless of which of them extraction currently gives a real node to.
    if (node.parent?.parent is VariableDeclarationStatement ||
        node.parent?.parent is ForPartsWithDeclarations) {
      if (node.declaredFragment?.element case final Element element) {
        ordinals[element] = ordinals.length;
      }
    }
    super.visitVariableDeclaration(node);
  }

  @override
  void visitCatchClause(CatchClause node) {
    // The exception binding (`catch (e)`) is, architecturally, just another local declared within this
    // owning body — numbered in the *same* monotonic sequence as ordinary locals, so an ordinary local
    // and a catch binding can never collide on (owner, ordinal) regardless of name (M8-S). The
    // stack-trace binding (`catch (e, s)`'s own `s`) is deliberately left unnumbered — a real, narrower,
    // separately-evidenced gap (M8-S's own doc), not yet given the same treatment.
    if (node.exceptionParameter?.declaredFragment?.element case final Element element) {
      ordinals[element] = ordinals.length;
    }
    super.visitCatchClause(node);
  }

  @override
  void visitDeclaredIdentifier(DeclaredIdentifier node) {
    // A `for (final item in items)`'s own loop variable — a `DeclaredIdentifier`, not a
    // `VariableDeclaration` (Dart's own grammar gives it a distinct AST node), but architecturally the
    // same kind of binding: a value bound once per owning body's declaration-tier scheme, numbered in
    // the *same* shared sequence for the identical collision-freedom reason M8-S already proved for catch
    // bindings (M9-A). `DeclaredIdentifier` is used exclusively for a for-in loop's own declared
    // variable — nothing else in Dart's grammar constructs one — so no parent-shape guard is needed here,
    // unlike `visitVariableDeclaration` above.
    if (node.declaredFragment?.element case final Element element) {
      ordinals[element] = ordinals.length;
    }
    super.visitDeclaredIdentifier(node);
  }
}

/// A lexical scope: a set of names, and the scope enclosing it.
@immutable
final class Scope {
  const Scope._(
    this._bindings,
    this._parent,
    this._owner,
    this._ordinals, [
    this._widgetOwner,
    this._widgetOrdinals,
  ]);

  /// The empty scope, enclosing nothing.
  factory Scope.root() => const Scope._(<String, Binding>{}, null, null, null);

  /// A fresh scope for the body of a declaration named [owner] — an action, a top-level function.
  ///
  /// Runs [_ordinalsOf] over [body] once, up front: ordinals are scoped per owning body (ADR-28 §15),
  /// not per file, so editing one method's locals never renumbers another method's. Nested closures
  /// reached from this body reuse the *same* map (they are extracted via ordinary [child]/[withBinding]
  /// calls, which carry [_owner]/[_ordinals] through unchanged) — a closure does not start its own local
  /// numbering, because it is not its own declaration-tier owner.
  factory Scope.forBody(Scope enclosing, {required String owner, required AstNode body}) => Scope._(
    const <String, Binding>{},
    enclosing,
    owner,
    _ordinalsOf(body),
    enclosing._widgetOwner,
    enclosing._widgetOrdinals,
  );

  /// A fresh scope for a `ui.Component`'s own render tree, named [owner] (M9-F, declaration-tier
  /// ordinals amended M11-D).
  ///
  /// [widgetOwner]/[ordinalOfInWidgetTree] stay a **separate** pair from [owner]/[ordinalOf] — read by
  /// exactly one call site (`widget_extractor.dart`'s own collection-for handling) — but M11-D also
  /// starts a real [_owner]/[_ordinals] pair here, the one `statement_extractor.dart`'s own
  /// `_localSymbol`-family helpers read. Before M11-D this scope inherited [_owner]/[_ordinals]
  /// unchanged from [enclosing] (`null`, all the way from `classState.scope`: nothing between a
  /// component's class scope and its render tree ever calls [Scope.forBody]), so an ordinary local
  /// declared inside an inline callback *found within this render tree* — `onPressed: () { final v =
  /// ...; ... }` — never had a declaration-tier symbol, regardless of whether the read was nested
  /// (`setState(() { ... v ... })`) or direct (right there in the same callback, M11-D's own R1
  /// rung proved this is not a nesting-specific gap). Every such read fell back to a bare, target-less
  /// `logic.Ref`, and the generator refused it honestly (`BRG3006`) — never silently wrong, but a real,
  /// live-probed missing capability, and (M11-D §11) two widgets independently declaring a
  /// structurally-identical local produced the *same* content-addressed `NodeId` for their own
  /// `logic.VarDecl` nodes, a real cross-widget collision the content-address fallback exists to make
  /// unreachable for a symbol-bearing declaration but cannot prevent for a symbol-less one.
  ///
  /// Runs [_ordinalsOf] over [body] (the component's own render tree) **once**, reusing the same "one
  /// pre-order pass, keyed by resolved `Element`" scheme [Scope.forBody] already uses, for *both* pairs —
  /// nested/sibling callbacks and collection-fors, however deep, are numbered by the identical mechanism
  /// that already proved collision-free for statement-level `for`-loops (M9-A) and, since M11-B/M11-C,
  /// for a store/component action's own locals. [owner] mints as both this render tree's collection-for
  /// owner and its declaration-tier owner — the *same* string is safe for both because it is the
  /// component's own unique symbol, never shared with any action's or method's own [Scope.forBody] call
  /// (`declaration_extractor.dart`, `signal_extractor.dart` each mint a distinct owner per declaration).
  ///
  /// This does not reach `build()`'s own leading locals (M8-B's "structured build-method extraction",
  /// `component_extractor.dart`'s `_structuredBody`): those are carried by [Binding.inlineValue], checked
  /// first in `expression_extractor.dart`'s `_reference`, and never routed through
  /// `statement_extractor.dart`'s own `_localSymbol` at all — this pair is consulted only when
  /// [Binding.inlineValue] is absent, so the two mechanisms cannot disagree about the same declaration.
  factory Scope.forWidgetTree(Scope enclosing, {required String owner, required AstNode body}) {
    final Map<Element, int> ordinals = _ordinalsOf(body);
    return Scope._(const <String, Binding>{}, enclosing, owner, ordinals, owner, ordinals);
  }

  final Map<String, Binding> _bindings;
  final Scope? _parent;

  /// The symbol of the nearest enclosing action/function this scope's locals belong to, or `null`
  /// outside any body (file/class scope, where no local can be declared).
  final String? _owner;
  final Map<Element, int>? _ordinals;

  /// The symbol of the nearest enclosing `ui.Component` this scope's collection-for items belong to
  /// (M9-F) — a deliberately separate pair from [_owner]/[_ordinals]; see [Scope.forWidgetTree].
  final String? _widgetOwner;
  final Map<Element, int>? _widgetOrdinals;

  /// A new scope enclosed by this one, containing [bindings].
  ///
  /// A name in [bindings] shadows the same name outside, which is what `lookup` walking innermost-out
  /// already means. [_owner]/[_ordinals]/[_widgetOwner]/[_widgetOrdinals] carry through unchanged — only
  /// [Scope.forBody]/[Scope.forWidgetTree] ever start a new one of their own pair.
  Scope child(Iterable<Binding> bindings) => Scope._(
    <String, Binding>{for (final Binding binding in bindings) binding.name: binding},
    this,
    _owner,
    _ordinals,
    _widgetOwner,
    _widgetOrdinals,
  );

  /// A new scope enclosed by this one, containing one more name.
  Scope withBinding(Binding binding) => child(<Binding>[binding]);

  /// The symbol of the enclosing body, for minting a local's own symbol — `null` if this scope was
  /// never entered via [Scope.forBody] (there is no enclosing action/function, so no local can be
  /// declared here; a caller that reaches this outside such a body has a bug elsewhere).
  String? get owner => _owner;

  /// The symbol of the enclosing `ui.Component`, for minting a collection-for item's own symbol (M9-F)
  /// — `null` if this scope was never entered via [Scope.forWidgetTree].
  String? get widgetOwner => _widgetOwner;

  /// [element]'s own ordinal within the enclosing render tree, precomputed by [Scope.forWidgetTree]
  /// (M9-F) — `null` if this scope carries no such map, or if [element] is not a collection-for's own
  /// declared item. The [widgetOwner]/[ordinalOfInWidgetTree] sibling of [owner]/[ordinalOf].
  int? ordinalOfInWidgetTree(Element element) => _widgetOrdinals?[element];

  /// [element]'s own ordinal within the enclosing body, precomputed by [Scope.forBody] — `null` if this
  /// scope carries no ordinal map, or if [element] is not one [_ordinalsOf] numbered (a `catch` clause's
  /// own stack-trace binding — a catch clause's *exception* binding is numbered, M8-S, and a `for`-loop's
  /// own declared variable(s) are numbered, M9-A).
  int? ordinalOf(Element element) => _ordinals?[element];

  /// What [name] means here, or `null` if it means nothing in scope.
  ///
  /// A `null` is not a failure to be repaired. It means the name is not lexical — it is a type, an
  /// import prefix, a static, an extension member — and the caller decides what to do about it. What
  /// it must not do is guess (INV-4).
  Binding? lookup(String name) {
    for (Scope? scope = this; scope != null; scope = scope._parent) {
      final Binding? found = scope._bindings[name];
      if (found != null) {
        return found;
      }
    }
    return null;
  }
}
