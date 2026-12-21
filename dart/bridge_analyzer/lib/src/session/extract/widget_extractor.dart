/// The widget tree.
///
/// Layer: `session` (extraction).
///
/// A Dart expression that produces a `Widget` → a `ui.*` node. This is the part of the compiler that
/// makes the whole thing a *UI* compiler rather than a Dart-to-JS transpiler.
///
/// ## What it does not do
///
/// It does not normalize, and it does not map. `Container` is extracted as `ui.Element{component:
/// Container}` — not as a `<div>` with CSS, not merged with its padding, not simplified. Which CSS a
/// `Container` becomes is N-pass and generator work, and doing it here would bake one target's answer
/// into the IR every target has to share (ADR-2).
///
/// It also does not guess. A widget it has no structural rule for becomes `ui.Opaque` carrying its own
/// Dart source and a `BRG1301` — never a plausible-looking `ui.Element` with invented children. C1's
/// evidence is the reason: **not one** unknown construct in two real applications was genuinely
/// unconvertible, so an unknown widget is a gap in the catalog, not a dead end — and it must stay
/// visible until someone fills it.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:bridge_analyzer/src/diagnostics/codes.dart';
import 'package:bridge_analyzer/src/model/raw_node.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_context.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_registry.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_result.dart';
import 'package:bridge_analyzer/src/session/extract/annotation_extractor.dart';
import 'package:bridge_analyzer/src/session/extract/binding_extractor.dart';
import 'package:bridge_analyzer/src/session/extract/expression_extractor.dart';
import 'package:bridge_analyzer/src/session/extract/raw_node_emitter.dart';
import 'package:bridge_analyzer/src/session/extract/scope.dart';

/// Extracts widget trees.
final class WidgetExtractor {
  /// Creates an extractor.
  const WidgetExtractor(
    this.out,
    this.expressions,
    this.bindings,
    this.annotations,
    this.registry,
    this.context,
  );

  /// The record factory.
  final RawNodeEmitter out;

  /// For props and callbacks.
  final ExpressionExtractor expressions;

  /// For classifying prop values.
  final BindingExtractor bindings;

  /// For the accessibility a widget states.
  final AnnotationExtractor annotations;

  /// The compiler's package knowledge. **This file has none of its own** (ISSUE-16).
  final AdapterRegistry registry;

  /// What the adapters run in.
  final AdapterContext context;

  /// Whether [type] is a widget — asked of the registry, never of the name.
  bool isWidget(DartType? type) => registry.recogniseWidget(context, type).isWidget;

  /// An anchor segment: the widget's name, plus whatever makes it unique among its siblings.
  ///
  /// A child of a `children:` list is identified by its position; a child of a named slot is
  /// identified by the slot. Two `ListenableBuilder`s in a `Scaffold`'s `body` and `bottomSheet` are
  /// two places on the screen, and an anchor that cannot tell them apart cannot address either
  /// (BRG1205 — found on compass_app).
  static String _segment(String name, int? index, [String? slot]) {
    if (slot != null) {
      return '$slot:$name';
    }
    return index == null ? name : '$name[$index]';
  }

  /// [loopVariable]'s own declaration-tier symbol (ADR-28, amended M9-F for a widget-tree collection-
  /// for's own declared item) — `null` on the same terms as `statement_extractor.dart`'s own
  /// `_forEachLoopVariableSymbol`: no enclosing widget-tree owner (this scope was never entered via
  /// `Scope.forWidgetTree`), no resolved element, or no ordinal. Called from both the `ui.List.itemDecl`
  /// node built above and the template's own child scope, on the *same* `DeclaredIdentifier`, for the
  /// identical reason `_forEachLoopVariableSymbol`'s own doc gives: a pure lookup cannot disagree with
  /// itself regardless of call order.
  String? _itemSymbol(DeclaredIdentifier loopVariable, Scope scope) {
    final String? owner = scope.widgetOwner;
    final Element? element = loopVariable.declaredFragment?.element;
    if (owner == null || element == null) return null;
    final int? ordinal = scope.ordinalOfInWidgetTree(element);
    if (ordinal == null) return null;
    return out.symbols.local(loopVariable.name.lexeme, owner: owner, ordinal: ordinal);
  }

  /// Extracts the widget [node] produces.
  RawNode extract(Expression node, Scope scope, {int? index, String? slot}) {
    switch (node) {
      case ParenthesizedExpression():
        return extract(node.expression, scope);

      // `cond ? A() : B()` — a conditional subtree, not an opaque expression. The generator emits a
      // branch; it does not evaluate a Dart ternary.
      case ConditionalExpression():
        return RawNode(
          kind: 'ui.Cond',
          span: out.span(node),
          anchorSegment: _segment('if', index, slot),
          fields: <String, RawValue>{
            'test': RawChild(bindings.extract(node.condition, scope)),
            // The two branches are two places on the screen, and an override addresses one of them.
            // Without distinct segments they claim the same anchor (BRG1205).
            'then': RawChild(extract(node.thenExpression, scope, slot: 'then')),
            'otherwise': RawChild(extract(node.elseExpression, scope, slot: 'otherwise')),
          },
        );

      case InstanceCreationExpression():
        // A route's page is usually a widget in a widget tree — `MaterialApp(home: LoginScreen(…))` —
        // and a widget construction is reached *here*, never by the expression extractor. This is the
        // scope its arguments bind against, and the route extractor needs it (see `route_extractor.dart`
        // on why routes cannot be emitted from this walk).
        expressions.noteConstruction(node, scope);
        final String? variant = variantComponentName(node);
        return _element(
          node,
          name: variant ?? node.constructorName.type.name.lexeme,
          constructorName: variant != null ? null : node.constructorName.name?.name,
          arguments: node.argumentList,
          scope: scope,
          index: index,
          slot: slot,
        );

      // `items.map((i) => Tile(i)).toList()` — a list, and its template. Extracting it as an opaque
      // expression would hide the one thing the generator needs: that there is a repeat here.
      case MethodInvocation() when _mapToList(node) != null:
        return _list(node, _mapToList(node)!, scope, index: index, slot: slot);

      case MethodInvocation():
        // `asyncValue.when(loading: ..., error: ..., data: ...)` placed directly as widget-tree content —
        // `body: async.when(...)`, `child: async.when(...)` — real App B's own dominant `ui.Opaque('widget
        // returned by a call')` shape (M14). See `_asyncValueWhen`'s own doc for the recognition and why it
        // reuses `ui.Async` rather than inventing a new node kind.
        if (_asyncValueWhen(node, scope, index: index, slot: slot) case final RawNode async) {
          return async;
        }
        // A call that returns a widget — a `_buildHeader()` helper, or a widget-returning method. A helper declared in this file whose
        // body is an expression (or locals and a return) is inlined at the call (M12, ADR-0062); anything else has no `ui.*` node and
        // is opaque *at the UI level* while remaining fully modelled as an expression inside.
        if (_inlineHelper(node, scope, index: index, slot: slot) case final RawNode inlined) {
          return inlined;
        }
        return out.opaqueUi(node, 'widget returned by a call', type: node.staticType);

      // A build-method local holding a widget (M8-B) — `final child = Text('A'); return child;`. The
      // render tree has nowhere to declare `child`, so its own initializer is extracted again here,
      // in its place, rather than the reference being left opaque.
      case SimpleIdentifier() when scope.lookup(node.name)?.inlineValue != null:
        final Binding inlined = scope.lookup(node.name)!;
        return extract(inlined.inlineValue!, inlined.inlineScope ?? scope, index: index, slot: slot);

      // A widget or a list of widgets held in a value — a `Widget` parameter, a `List<Widget>` local,
      // or an indexed element `widgets[index]` (M12, ADR-0062).
      case SimpleIdentifier() || PrefixedIdentifier() || PropertyAccess() || IndexExpression():
        return _nodes(node, scope, index: index, slot: slot);

      // `title!` — a nullable widget held in a value, asserted non-null: still a widget value rendered where it is.
      case PostfixExpression() when node.operator.type == TokenType.BANG:
        return _nodes(node, scope, index: index, slot: slot);

      // A `switch` expression of widgets: a value whose arms are widget values, rendered where it is (ADR-0065).
      case SwitchExpression():
        return _switchNodes(node, scope, index: index, slot: slot);

      case Expression():
        out.report(
          Codes.unknownWidget,
          'This expression produces a widget in a way extraction has no rule for. It is preserved '
          'verbatim as ui.Opaque rather than guessed at.',
          node,
        );
        return out.opaqueUi(node, 'unrecognised widget expression', type: node.staticType);
    }
  }

  // ── constructor variants ──────────────────────────────────────────────────────────────────────

  /// The component a *named or factory constructor* of a project widget stands for (`AppListRow.destructive` → `AppListRow_destructive`),
  /// or null for the unnamed constructor and for anything that is not a project widget (M12, ADR-0063).
  String? variantComponentName(InstanceCreationExpression node) {
    final ConstructorElement? constructor = node.constructorName.element;
    final String? ctorName = node.constructorName.name?.name;
    if (constructor == null || ctorName == null || ctorName == 'new') {
      return null;
    }
    final DartType? type = node.staticType;
    if (type == null) {
      return null;
    }
    final WidgetRecognition recognition = registry.recogniseWidget(context, type);
    if (!recognition.isWidget || registry.isFrameworkLibrary(type.element?.library?.identifier ?? '')) {
      return null;
    }
    return '${node.constructorName.type.name.lexeme}_$ctorName';
  }

  // ── widgets as values ─────────────────────────────────────────────────────────────────────────

  /// `ui.Nodes`: [node] is a value holding a widget or a list of widgets, rendered where it is.
  RawNode _nodes(Expression node, Scope scope, {int? index, String? slot}) => RawNode(
    kind: 'ui.Nodes',
    span: out.span(node),
    anchorSegment: _segment('nodes', index, slot),
    fields: <String, RawValue>{'value': RawChild(bindings.extract(node, scope))},
  );

  /// Whether [type] names a widget class the application declares (rather than a framework one).
  bool _isProjectWidget(DartType? type) {
    final String? library = type?.element?.library?.identifier;
    return library != null && !registry.isFrameworkLibrary(library);
  }

  /// Whether [value] is a closure written at the call site whose result is a widget or widget list/iterable.
  bool _isWidgetBuilder(Expression value) {
    if (value is! FunctionExpression) {
      return false;
    }
    final DartType? type = value.staticType;
    if (type is! FunctionType) {
      return false;
    }
    DartType ret = type.returnType;
    if (ret.isDartAsyncFutureOr && ret is InterfaceType && ret.typeArguments.length == 1) {
      ret = ret.typeArguments.single;
    }
    return registry.recogniseWidget(context, ret).isWidget || _isWidgetList(ret);
  }

  /// A widget-typed `switch` expression as `ui.Nodes`: each arm's value is a `logic.WidgetExpr`.
  RawNode _switchNodes(SwitchExpression node, Scope scope, {int? index, String? slot}) {
    final bool was = expressions.widgetValues;
    expressions.widgetValues = true;
    final RawNode value = expressions.extract(node, scope);
    expressions.widgetValues = was;
    return RawNode(
      kind: 'ui.Nodes',
      span: out.span(node),
      anchorSegment: _segment('nodes', index, slot),
      fields: <String, RawValue>{
        'value': RawChild(RawNode(kind: 'bind.Expr', span: out.span(node), fields: <String, RawValue>{'expr': RawChild(value)})),
      },
    );
  }

  /// A collection element the tree has no node for (a C-style `for`): evaluated as a list whose elements are widget values.
  RawNode _elementNodes(CollectionElement element, Scope scope, {int? index, String? slot}) {
    final bool was = expressions.widgetValues;
    expressions.widgetValues = true;
    final RawNode list = expressions.collectionElementList(element, scope);
    expressions.widgetValues = was;
    return RawNode(
      kind: 'ui.Nodes',
      span: out.span(element),
      anchorSegment: _segment('nodes', index, slot),
      fields: <String, RawValue>{
        'value': RawChild(
          RawNode(kind: 'bind.Expr', span: out.span(element), fields: <String, RawValue>{'expr': RawChild(list)}),
        ),
      },
    );
  }

  /// [node] as a `logic.WidgetExpr` — its `ui.*` tree, wrapped so it can sit in an expression — when it is a widget; null when it is not.
  RawNode? widgetValueOf(Expression node, Scope scope) {
    final DartType? type = node.staticType;
    if (type == null || !registry.recogniseWidget(context, type).isWidget) {
      return null;
    }
    // A widget-typed conditional (`c ? A() : B()`) stays an ordinary conditional of widget values.
    if (node is ConditionalExpression) {
      return null;
    }
    return RawNode(
      kind: 'logic.WidgetExpr',
      span: out.span(node),
      fields: <String, RawValue>{
        // Each widget value is its own place (its own anchor): two `Text`s built in one statement-bodied `build` are not the same one.
        'tree': RawChild(extract(node, scope, slot: 'value${node.offset}')),
        'type': out.typeRef(type, at: node),
      },
    );
  }

  // ── widget-returning helpers ──────────────────────────────────────────────────────────────────

  /// The declaration of the function or method [element] names, when it is written in this file.
  AstNode? _declarationOf(ExecutableElement element) {
    final Element target = element.baseElement;
    AstNode? found;
    for (final CompilationUnitMember member in context.unit.declarations) {
      if (member is FunctionDeclaration && member.declaredFragment?.element == target) {
        found = member;
      } else if (member is ClassDeclaration) {
        for (final ClassMember m in member.body.members) {
          if (m is MethodDeclaration && m.declaredFragment?.element == target) {
            found = m;
          }
        }
      }
    }
    return found;
  }

  /// Inlines a call to a widget-returning helper: `_buildHeader(title, onTap: f)` extracts the helper's returned tree with each
  /// parameter bound to the argument written at the call. An argument is substituted where the parameter is read, evaluated in
  /// the *caller's* scope (hygiene), which is exactly what `build` may do: Flutter requires it to be free of observable effects.
  ///
  /// Refused (null — the caller keeps it opaque) for anything that is not that simple: a helper in another file or class, `async`, a
  /// generic one, a recursive one, an omitted parameter with no default, a body with statements beyond `final` locals and one return, a
  /// helper whose free names would be captured by a build local of the same name.
  RawNode? _inlineHelper(MethodInvocation node, Scope scope, {int? index, String? slot}) {
    final Element? element = node.methodName.element;
    if (element is! ExecutableElement) {
      return null;
    }
    final Binding? localBinding =
        node.realTarget == null ? scope.lookup(node.methodName.name) : null;
    final FunctionDeclaration? localFn = localBinding?.localFunction;
    final bool isLocal = localFn != null && element is LocalFunctionElement;
    if (!isLocal && element is! MethodElement && element is! TopLevelFunctionElement) {
      return null;
    }
    if (!isLocal &&
        element is MethodElement &&
        (element.isStatic || node.realTarget != null && node.realTarget is! ThisExpression)) {
      return null;
    }
    final AstNode? declaration = isLocal ? localFn : _declarationOf(element);
    final FormalParameterList? parameters = switch (declaration) {
      final MethodDeclaration d => d.parameters,
      final FunctionDeclaration d => d.functionExpression.parameters,
      _ => null,
    };
    final FunctionBody? body = switch (declaration) {
      final MethodDeclaration d => d.body,
      final FunctionDeclaration d => d.functionExpression.body,
      _ => null,
    };
    if (declaration == null || body == null || body.isAsynchronous || body.isGenerator) {
      return null;
    }
    final bool generic = switch (declaration) {
      final MethodDeclaration d => d.typeParameters != null,
      final FunctionDeclaration d => d.functionExpression.typeParameters != null,
      _ => true,
    };
    if (generic || out.inlining.contains(element.baseElement)) {
      return null;
    }

    // Bind each parameter to its argument (or its default), in the caller's scope.
    final Map<String, Expression> named = <String, Expression>{
      for (final Argument a in node.argumentList.arguments)
        if (a is NamedArgument) a.name.lexeme: a.argumentExpression,
    };
    final List<Expression> positional = <Expression>[
      for (final Argument a in node.argumentList.arguments)
        if (a is Expression) a,
    ];
    final List<Binding> bindings = <Binding>[];
    int next = 0;
    for (final FormalParameter parameter in parameters?.parameters ?? const <FormalParameter>[]) {
      final String? name = parameter.name?.lexeme;
      if (name == null || parameter is FieldFormalParameter || parameter is SuperFormalParameter) {
        return null;
      }
      final Expression? argument = parameter.isNamed
          ? named[name]
          : (next < positional.length ? positional[next++] : null);
      final Expression? value = argument ?? parameter.defaultClause?.value;
      if (value == null) {
        return null;
      }
      bindings.add(Binding(name: name, binds: Binds.local, inlineValue: value, inlineScope: scope));
    }

    if (!isLocal) {
      // The helper's own free names must not be captured by a build local of the same name.
      final Set<String> buildLocals = <String>{
        for (final String candidate in _identifiersIn(body))
          if (scope.lookup(candidate)?.inlineValue != null && !bindings.any((Binding b) => b.name == candidate)) candidate,
      };
      if (buildLocals.isNotEmpty) {
        return null;
      }
    }

    Scope inner = (isLocal ? (localBinding?.inlineScope ?? scope) : scope).child(bindings);
    Expression returned;
    switch (body) {
      case ExpressionFunctionBody():
        returned = body.expression;
      case BlockFunctionBody():
        final (Scope, Expression)? bound = _bindLeadingLocalsAndReturn(body.block.statements, inner);
        if (bound == null) {
          return null;
        }
        (inner, returned) = bound;
      default:
        return null;
    }
    out.inlining.add(element.baseElement);
    try {
      return extract(returned, inner, index: index, slot: slot);
    } finally {
      out.inlining.remove(element.baseElement);
    }
  }

  /// Every simple identifier written in [node].
  static Set<String> _identifiersIn(AstNode node) {
    final Set<String> names = <String>{};
    node.accept(_IdentifierCollector(names));
    return names;
  }

  /// `{ final x = e1; final y = e2; ...; return finalExpr; }` — every leading statement a single-variable
  /// declaration with an initializer (`final`, `const`, or a plain `var`; see the check's own doc for why
  /// that distinction does not matter here), each bound as [Binding.inlineValue] (re-extracted at its own
  /// read site, never eagerly substituted — the identical, already-shipped M8-B render-tree-local pattern
  /// `_reference`'s own `binding?.inlineValue` handling and this file's own build-method-local
  /// `SimpleIdentifier` case both already rely on), followed by exactly one trailing `return`.
  ///
  /// Shared by [_inlineHelper] (a helper's own body) and [_widgetOfBody] (a builder callback's own body) —
  /// the identical shape, the identical reason it is sound: Flutter requires a `build`-time value to be
  /// free of observable effects, so re-extracting a local's own initializer at each of its own read sites,
  /// rather than declaring it once, computes the identical value every time.
  ///
  /// `null` for anything else — a statement that is not this shape (an `if`, a local function declaration,
  /// a multi-variable declaration, a declaration with no initializer, or a body with no trailing `return`
  /// at all) — the caller keeps its own construct opaque, honestly, rather than guessing at control flow
  /// this does not attempt to model.
  static (Scope, Expression)? _bindLeadingLocalsAndReturn(List<Statement> statements, Scope scope) {
    Scope inner = scope;
    Expression? returned;
    for (int i = 0; i < statements.length; i++) {
      final Statement statement = statements[i];
      if (i == statements.length - 1 && statement is ReturnStatement) {
        returned = statement.expression;
      } else if (statement is VariableDeclarationStatement &&
          statement.variables.variables.length == 1 &&
          statement.variables.variables.single.initializer != null) {
        // Not restricted to `final`/`const`: the shape itself (every statement here is either one more
        // declaration or the one trailing `return`) has no slot for a later assignment to reach, so a
        // plain `var x = …;` is exactly as safe to inline as a `final` one would be — the identical
        // reasoning `_inlineHelper`'s own, already-shipped version of this check already relied on.
        final VariableDeclaration variable = statement.variables.variables.single;
        inner = inner.withBinding(
          Binding(name: variable.name.lexeme, binds: Binds.local, inlineValue: variable.initializer, inlineScope: inner),
        );
      } else {
        return null;
      }
    }
    if (returned == null) {
      return null;
    }
    // Every local must be *read* — by resolved element, not by name — somewhere after its own declaration
    // (a later local's initializer, or the returned expression). A local nothing reads is never extracted
    // (this is re-extraction at a read site, not a declaration), so its initializer would be silently
    // dropped: `final unused = ref.watch(p); return Text('x');` would lose a provider subscription with no
    // diagnostic at all — confirmed directly, not assumed. Refused instead, exactly as any other shape this
    // does not model is.
    for (int i = 0; i < statements.length - 1; i++) {
      final VariableDeclaration variable = (statements[i] as VariableDeclarationStatement).variables.variables.single;
      final Element? declared = variable.declaredFragment?.element;
      if (declared == null) {
        return null;
      }
      final Set<Element> read = <Element>{};
      for (int j = i + 1; j < statements.length; j++) {
        final Statement later = statements[j];
        final AstNode? scanned = later is VariableDeclarationStatement
            ? later.variables.variables.single.initializer
            : (later as ReturnStatement).expression;
        scanned?.accept(_ElementCollector(read));
      }
      if (!read.contains(declared)) {
        return null;
      }
    }
    return (inner, returned);
  }

  // ── elements ──────────────────────────────────────────────────────────────────────────────────

  /// The name of the [index]th positional parameter of the constructor [node] invokes, if it is resolved.
  static String? _positionalParameterName(Expression node, int index) {
    if (node is! InstanceCreationExpression) {
      return null;
    }
    final List<FormalParameterElement> positional = <FormalParameterElement>[
      for (final FormalParameterElement parameter
          in node.constructorName.element?.formalParameters ?? const <FormalParameterElement>[])
        if (parameter.isPositional) parameter,
    ];
    return index < positional.length ? positional[index].name : null;
  }

  RawNode _element(
    Expression node, {
    required String name,
    required String? constructorName,
    required ArgumentList arguments,
    required Scope scope,
    int? index,
    String? slot,
  }) {
    // A rebuild-scoping wrapper is not part of the UI, and INV-22 says it must not survive. See
    // [_inlineRebuildBuilder].
    final (String, String?)? rebuild = registry.rebuildBuilderOf(name);
    if (rebuild != null) {
      final RawNode? inlined = _inlineRebuildBuilder(
        arguments: arguments,
        scope: scope,
        builderProp: rebuild.$1,
        valueProp: rebuild.$2,
        // The inlined body takes the *wrapper's* place in the tree, so it must take its anchor position
        // too. Without this two `ListenableBuilder`s in one `Column` both inlined to a `Text` and claimed
        // the anchor `…/Column/Text` — which is BRG1205, and it fired on the first run of this code. It is
        // also the semantically right answer: an override attached to that position still addresses it.
        index: index,
        slot: slot,
      );
      if (inlined != null) {
        return inlined;
      }
    }

    // A lazy builder — `ListView.builder(itemCount:, itemBuilder:)` — has a `ui.List` for its items, when
    // that can be *proved*. See [_lazyList].
    //
    // The `ui.List` is the widget's **child**, not a replacement for the widget: the `ListView` itself — its
    // `scrollDirection`, `padding`, `shrinkWrap`, `reverse`, its scroll container — is still there, and is
    // extracted below like any other element. Until M11-I it returned the bare `ui.List` in the widget's
    // place, so every one of those was discarded, with no diagnostic anywhere, and a horizontal list
    // rendered as a stack of items that did not scroll. Once the builder is expanded the widget is an
    // ordinary `ListView(children: [...])`, which is why it carries no constructor name below.
    final (String, String)? lazy = registry.lazyBuilderOf(name, constructorName);
    final RawNode? lazyItems = lazy == null
        ? null
        : _lazyList(
            node,
            arguments: arguments,
            scope: scope,
            builderProp: lazy.$1,
            countProp: lazy.$2,
          );

    final WidgetRecognition recognition = registry.recogniseWidget(context, node.staticType);
    if (recognition.isTextWidget) {
      return _text(node, name, arguments, scope, index: index, slot: slot);
    }
    if (recognition.isAsyncWidget) {
      return _async(node, name, arguments, scope, index: index, slot: slot);
    }

    final Map<String, RawValue> props = <String, RawValue>{};
    final Map<String, RawValue> slots = <String, RawValue>{};
    final List<RawValue> children = <RawValue>[];
    RawValue? key;

    // The parameter that holds this widget's ordered children.
    //
    // **Asked of the catalog first, and inferred from the type second.** It is *usually* `children`, and
    // the fact that it is not always was expensive: `CustomScrollView` uses `slivers` and `AppBar` uses
    // `actions`, and a hardcoded `case 'children':` sent both into `props`, where the list was extracted
    // as an opaque expression. The UI structure was gone — no pass and no generator could see those were
    // children — and it could not be recovered downstream, because rebuilding elements from expressions
    // loses the bind.Const/bind.Signal classification that only this pass, with a live scope, can make.
    //
    // The catalog covers the framework. It cannot cover the *application's own* widgets — `SeparatedRow`
    // is not in anybody's Material catalog — so for a widget the catalog has never heard of, the type
    // answers: a named parameter whose type is a **list of widgets** holds children. That is not a guess
    // about a name; it is what the element model says the parameter *is*.
    //
    // Only when there is exactly one such parameter. Two would be ambiguous, and `ui.Element` has one
    // `children` list — so rather than pick, extraction leaves them and says so.
    //
    // **Not for a widget the application declares.** A project widget's `List<Widget> actions` is a parameter of *that* widget, by name; lifting
    // it to `children` erased the name and the generator, which passes a project widget's props by name, dropped the whole list —
    // `Bar(actions: [Text('a')])` emitted `<Bar />` (found by a probe, ADR-0074). Its widget-typed arguments stay named props, extracted
    // as widget values.
    final bool project = _isProjectWidget(node.staticType);
    final String? childrenProp = project ? null : registry.childrenPropOf(name) ?? _soleWidgetListParameter(arguments);

    // Positional arguments are counted separately from `props`, because the index a name is keyed by is
    // the argument's position in the *call*, not its position among whatever has been extracted so far.
    // Keying by `props.length` — as this did before ADR-0023 — made `_positional0` mean "the first
    // positional argument" only when no named argument preceded it.
    int positional = 0;
    final Map<String, DartType> paramTypes = <String, DartType>{
      if (node is InstanceCreationExpression)
        for (final FormalParameterElement p
            in node.constructorName.element?.formalParameters ?? const <FormalParameterElement>[])
          if (p.name != null) p.name!: p.type,
    };

    for (final Argument argument in arguments.arguments) {
      if (argument is! NamedArgument) {
        // A positional argument. The catalog names it (ADR-0023): `Image.asset`'s path is `name`,
        // `Icon`'s is `icon`. Where it does not, the old synthetic key stands — the argument is still
        // present and still correctly typed, and a generator that cannot interpret it refuses the widget
        // rather than rendering it wrong.
        if (argument is Expression) {
          final int index = positional++;
          // The catalog names a framework widget's positional parameter (ADR-0023); a widget the application declares
          // is named by its own constructor — `const Tag(this.id, …)` passes `id`, which is the prop the component
          // declares. Before ADR-0053 it fell through to `_positional0`, a prop no component has.
          final String label = registry.positionalPropOf(name, constructorName, index) ??
              _positionalParameterName(node, index) ??
              '_positional$index';
          props[label] = RawChild(bindings.extract(argument, scope));
        }
        continue;
      }

      final String label = argument.name.lexeme;
      final Expression value = argument.argumentExpression;

      // The builder and its count are what `lazyItems` was built from; extracting them again as props
      // would put a closure back on an element whose items are already a `ui.List`.
      if (lazyItems != null && (label == lazy!.$1 || label == lazy.$2)) {
        continue;
      }

      switch (label) {
        case _ when label == childrenProp:
          children.addAll(_childList(value, scope));
        case 'key':
          key = RawChild(bindings.extract(value, scope));
        // `child` is a **slot**, not React children — a single child at a named place. The catalog says
        // so (`Center/Padding/SizedBox: slots:{child}`), and it is the single source of truth: the runtime
        // deliberately takes `child` as a prop, not `children`, and a hardcoded `case 'child'` here that
        // routed it into the `children` list emitted `<Center><X/></Center>` against a `Center` that reads
        // `props.child` — the subtree dropped, and the code did not typecheck (validation B1). So `child`
        // falls through to the slot resolution below like every other slot, named by the catalog.
        // A widget-typed argument that is not the children, a slot or a project widget's parameter — `TabBar(tabs: [...])`, a second list — is still a
        // subtree: extracted as widget values, so it is UI a generator can see (a list of constructions in `props` is what `BRG2110` exists to refuse).
        case _ when _isWidgetList(value.staticType) || (project && isWidget(value.staticType)):
          final bool was = expressions.widgetValues;
          expressions.widgetValues = true;
          props[label] = RawChild(bindings.extract(value, scope));
          expressions.widgetValues = was;
        case _ when registry.isSlot(name, label) && isWidget(value.staticType):
          slots[label] = RawChild(extract(value, scope, slot: label));
        case _ when isWidget(value.staticType) && (paramTypes[label] == null || isWidget(paramTypes[label])):
          // A widget in a parameter we have no slot name for — `separator`, `background`. It is still
          // a subtree, and it still belongs in `slots`: putting it in `props` as an expression would
          // hide a whole branch of the UI from every later pass. Parameters typed non-Widget (e.g.
          // `Object? inputDecorationTheme` receiving an `InheritedTheme`) stay in `props`.
          slots[label] = RawChild(extract(value, scope, slot: label));
        case _ when _isWidgetBuilder(value):
          // A closure that returns a widget — `LayoutBuilder(builder: (context, constraints) => …)` — is code that yields UI,
          // so the widgets in its body are values (`logic.WidgetExpr`), not constructions of classes with no emitted form
          // (ADR-0071). The generator decides whether the receiving widget can run such a closure; one that cannot refuses it
          // by name.
          final bool was = expressions.widgetValues;
          expressions.widgetValues = true;
          props[label] = RawChild(bindings.extract(value, scope));
          expressions.widgetValues = was;
        case _:
          props[label] = RawChild(bindings.extract(value, scope));
      }
    }

    if (lazyItems != null) {
      children.add(RawChild(lazyItems));
    }

    // Accessibility the author stated explicitly. Losing it generates HTML that fails an audit the
    // Flutter app passed — a regression nobody asked for and nobody can see.
    final RawValue? semantics = annotations.semanticsOf(name, arguments);

    return RawNode(
      kind: 'ui.Element',
      span: out.span(node),
      // The anchor segment is what makes an override survive a reformat (Spec §2.4). It must be
      // unique among its siblings — two `SizedBox`es in one `Column` are two different places on the
      // screen — so a child carries its position: `SizedBox[2]`.
      anchorSegment: _segment(name, index, slot),
      fields: <String, RawValue>{
        'component': out.widgetRef(
          name,
          // An expanded builder is an ordinary `ListView(children: [...])`; `.builder` no longer describes it.
          constructorName: lazyItems != null ? null : constructorName,
          type: node.staticType,
        ),
        if (semantics case final RawValue value) 'semantics': value,
        if (props.isNotEmpty) 'props': RawMap(props),
        // Children keep source order. It is the order they appear on screen.
        if (children.isNotEmpty) 'children': RawList(children),
        if (slots.isNotEmpty) 'slots': RawMap(slots),
        if (key case final RawValue value) 'key': value,
      },
    );
  }

  /// The single named parameter of [arguments] whose type is a list of widgets, if there is exactly one.
  ///
  /// The body of a rebuild-scoping builder, extracted as UI — or `null` when it cannot be.
  ///
  /// ## Why the wrapper does not survive
  ///
  /// `ListenableBuilder`, `ValueListenableBuilder` and `Builder` exist because Flutter's `setState` rebuilds
  /// a whole `State`: a program that wants a narrower rebuild has to draw the boundary by hand. INV-22 names
  /// exactly this class of thing —
  ///
  /// > `setState`, `context.watch`, a `Consumer` wrapper, a hook's lifecycle helper — these are framework
  /// > *machinery*, not program semantics. Their meaning is already carried by UIR constructs.
  ///
  /// — and here it is carried by the signal graph. ADR-4 and ADR-20 make a signal read *be* the
  /// subscription, so the rebuild scope is computed rather than declared, and a `BuildContext` has no UIR
  /// meaning at all. Keeping the wrapper would leave every downstream pass and every generator a Flutter
  /// fact to learn to ignore.
  ///
  /// ## What binds to what
  ///
  /// The builder's parameters are `(BuildContext context, [T value,] Widget? child)`. Only `value` means
  /// anything, and it means *the listenable's current value* — so it is bound to the listenable's own
  /// binding, which for a `ValueNotifier` is a signal (the catalog lists it among its `stateHolders`).
  /// Reading `value` in the body then produces exactly the `bind.Signal` that reading the notifier would.
  ///
  /// ## When it declines
  ///
  /// - the builder is not a closure written at the call site — there is no body to inline;
  /// - the widget passes `child:`, whose whole point is a subtree the builder receives *without*
  ///   rebuilding. Inlining would drop that argument, so the wrapper stays and is refused by name instead;
  /// - the listenable is not a plain name, so there is no binding to bind `value` to.
  ///
  /// Each case falls through to ordinary element extraction, where the generator refuses it with a reason.
  RawNode? _inlineRebuildBuilder({
    required ArgumentList arguments,
    required Scope scope,
    required String builderProp,
    required String? valueProp,
    int? index,
    String? slot,
  }) {
    Expression? builder;
    Expression? listenable;
    bool hasChild = false;
    for (final Argument argument in arguments.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      final String label = argument.name.lexeme;
      if (label == builderProp) {
        builder = argument.argumentExpression;
      } else if (valueProp != null && label == valueProp) {
        listenable = argument.argumentExpression;
      } else if (label == 'child') {
        hasChild = true;
      }
    }
    if (builder is! FunctionExpression || hasChild) {
      return null;
    }

    Scope inner = scope;
    if (valueProp != null) {
      // `(context, value, child)` — the value is the second parameter, which is Flutter's fixed signature.
      final List<FormalParameter> params =
          builder.parameters?.parameters ?? const <FormalParameter>[];
      if (params.length < 2 || listenable is! SimpleIdentifier) {
        return null;
      }
      final String? valueName = params[1].name?.lexeme;
      final Binding? source = scope.lookup(listenable.name);
      if (valueName == null || source == null) {
        return null;
      }
      // Bound to the *listenable's own binding*, symbol included. A `ValueNotifier` is a signal, so reading
      // `value` in the body yields the same `bind.Signal` that reading the notifier directly would — which
      // is the whole reason the wrapper carries no information.
      inner = scope.withBinding(
        Binding(name: valueName, binds: source.binds, symbol: source.symbol),
      );
    }

    return _widgetOfBody(builder.body, inner, index: index, slot: slot);
  }

  /// A lazy builder as a `ui.List`, or `null` when it cannot be proved to be one.
  ///
  /// ## What is proved, and why nothing less will do
  ///
  /// `ListView.builder(itemCount: n, itemBuilder: (context, i) => W)` is a for-each over a collection
  /// **only when** the builder does nothing with `i` except index one collection, and `n` is that
  /// collection's length. Then the loop visits every element of it exactly once, in order — which is what
  /// `ui.List` means. Anything else is a builder over an index range, which `ui.List` cannot express, and
  /// guessing would emit a loop over the wrong thing.
  ///
  /// So three conditions are checked, and all three must hold:
  ///
  ///   1. the builder is a closure taking `(BuildContext, int)`;
  ///   2. every use of its index parameter is `C[i]`, for **one** collection expression `C`;
  ///   3. the count is `C.length`, for the same `C`.
  ///
  /// When they do not, this returns `null` and the widget extracts as an ordinary element — whose
  /// `itemBuilder` prop is then a closure the generator refuses by name, which is the honest outcome.
  /// (It only did from M11-I on: the generator's constructor-qualified refusal was never consulted for a
  /// widget that has a mapping, so until then the closure was dropped as an unmapped prop, with a warning.)
  ///
  /// ## Why this is here and not in N3
  ///
  /// N3 is called `expand-builders` and its header named this exact gap. It still cannot close it: the
  /// template is a *widget subtree*, and building one from the expression the closure returns means redoing
  /// the const/signal/param classification of every prop — which needs the resolved scope, and the resolved
  /// scope exists only here. It is the same reason N8 refuses to rebuild elements from expressions
  /// (`BRG2110`). N3 keeps verifying, and reports any builder that still arrives un-expanded.
  ///
  /// M4-H is where this became possible at all: until then `C[i]` reached UIR as an opaque expression, so
  /// condition 2 could not even be tested. N3's header blamed the shape of `ListView.builder` — *"the
  /// collection is not named there — only indexed"* — when the collection was named, and extraction was
  /// discarding it.
  RawNode? _lazyList(
    Expression node, {
    required ArgumentList arguments,
    required Scope scope,
    required String builderProp,
    required String countProp,
  }) {
    Expression? builderArg;
    Expression? countArg;
    for (final Argument argument in arguments.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      final String label = argument.name.lexeme;
      if (label == builderProp) {
        builderArg = argument.argumentExpression;
      } else if (label == countProp) {
        countArg = argument.argumentExpression;
      }
    }
    if (builderArg is! FunctionExpression || countArg == null) {
      return null;
    }

    // (1) `(BuildContext context, int i)`. The index is the second parameter; Flutter's signature is fixed.
    final List<FormalParameter> params =
        builderArg.parameters?.parameters ?? const <FormalParameter>[];
    if (params.length != 2) {
      return null;
    }
    final String? indexName = params[1].name?.lexeme;
    if (indexName == null) {
      return null;
    }

    // (2) every use of the index is `C[i]`, for one C.
    final _IndexedCollections indexed = _IndexedCollections(indexName);
    builderArg.body.accept(indexed);
    if (!indexed.everyUseIsAnIndex || indexed.sources.length != 1) {
      return null;
    }
    final Expression source = indexed.sources.values.single;

    // (3) the count is `C.length`, for the same C.
    if (countArg is! PropertyAccess && countArg is! PrefixedIdentifier) {
      return null;
    }
    final String countText = countArg.toSource();
    if (countText != '${source.toSource()}.length') {
      return null;
    }

    // Proved. The item parameter is synthetic — Flutter's builder never names the item, only the index —
    // and the template keeps saying `C[i]`, which is what the author wrote and what lowers correctly with
    // the index in scope. Naming it after the widget keeps two lists in one parent from colliding.
    const String itemParam = 'item';
    final Scope inner = scope.withBinding(
      Binding(name: indexName, binds: Binds.parameter),
    ).withBinding(const Binding(name: itemParam, binds: Binds.parameter));

    return RawNode(
      kind: 'ui.List',
      span: out.span(node),
      // A child of the widget it belongs to, so its anchor is the widget's plus `builder` — not the widget's
      // own segment, which it used to borrow when it *was* the widget.
      anchorSegment: 'builder',
      fields: <String, RawValue>{
        'source': RawChild(bindings.extract(source, scope)),
        'itemParam': const RawLiteral(itemParam),
        'indexParam': RawLiteral(indexName),
        'template': RawChild(_widgetOfBody(builderArg.body, inner)),
      },
    );
  }

  /// `null` for none — and for *several*, because `ui.Element` holds one ordered `children` list and
  /// choosing between two candidates would be a guess. The caller leaves them in props, where they are
  /// visible as expressions rather than silently merged.
  String? _soleWidgetListParameter(ArgumentList arguments) {
    String? found;

    for (final Argument argument in arguments.arguments) {
      if (argument is! NamedArgument || !_isWidgetList(argument.argumentExpression.staticType)) {
        continue;
      }
      if (found != null) {
        return null;
      }
      found = argument.name.lexeme;
    }
    return found;
  }

  /// Whether [type] is a list or iterable whose elements are widgets.
  bool _isWidgetList(DartType? type) {
    if (type is! InterfaceType || (type.element.name != 'List' && type.element.name != 'Iterable')) {
      return false;
    }
    final List<DartType> arguments = type.typeArguments;
    return arguments.length == 1 && isWidget(arguments.single);
  }

  RawNode _text(
    Expression node,
    String name,
    ArgumentList arguments,
    Scope scope, {
    int? index,
    String? slot,
  }) {
    Expression? value;
    final Map<String, RawValue> style = <String, RawValue>{};

    for (final Argument argument in arguments.arguments) {
      if (argument is NamedArgument) {
        style[argument.name.lexeme] = RawChild(
          bindings.extract(argument.argumentExpression, scope),
        );
      } else if (argument is Expression && value == null) {
        value = argument;
      }
    }

    if (value == null) {
      return out.opaqueUi(node, '$name with no value', widget: name, type: node.staticType);
    }

    return RawNode(
      kind: 'ui.Text',
      span: out.span(node),
      anchorSegment: _segment(name, index, slot),
      fields: <String, RawValue>{
        // The binding is what carries reactivity: `Text(_name)` is a signal read and must re-render;
        // `Text('Sign in')` is a constant and must not.
        'value': RawChild(bindings.extract(value, scope)),
        if (style.isNotEmpty) 'style': RawMap(style),
      },
    );
  }

  /// `FutureBuilder` / `StreamBuilder`.
  ///
  /// Partial by design, and honestly so. `ui.Async` has `loading`, `error` and `data` slots, but a
  /// Flutter builder expresses those as `if (snapshot.hasData)` *inside* one closure — recovering the
  /// three branches from the one body is a **normalization** (an N-pass over `ui.Cond`), not an
  /// extraction. So extraction records what is written: the source, the data parameter, and the body.
  RawNode _async(
    Expression node,
    String name,
    ArgumentList arguments,
    Scope scope, {
    int? index,
    String? slot,
  }) {
    Expression? source;
    FunctionExpression? builder;

    for (final Argument argument in arguments.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      switch (argument.name.lexeme) {
        case 'future' || 'stream':
          source = argument.argumentExpression;
        case 'builder':
          final Expression value = argument.argumentExpression;
          if (value is FunctionExpression) {
            builder = value;
          }
      }
    }

    if (source == null || builder == null) {
      return out.opaqueUi(node, '$name without a source or builder', widget: name);
    }

    final List<FormalParameter> params =
        builder.parameters?.parameters ?? const <FormalParameter>[];
    final String dataParam = params.length > 1 ? (params[1].name?.lexeme ?? 'snapshot') : 'snapshot';

    final Scope inner = scope.child(<Binding>[
      for (final FormalParameter parameter in params)
        if (parameter.name != null)
          Binding(name: parameter.name!.lexeme, binds: Binds.parameter),
    ]);

    return RawNode(
      kind: 'ui.Async',
      span: out.span(node),
      anchorSegment: _segment(name, index, slot),
      fields: <String, RawValue>{
        'source': RawChild(bindings.extract(source, inner)),
        'dataParam': RawLiteral(dataParam),
        'data': RawChild(_widgetBodyOfAsync(builder.body, inner)),
      },
    );
  }

  /// `asyncValue.when(loading: () => W1, error: (e, st) => W2, data: (v) => W3)` placed directly as
  /// widget-tree content (M14, real App B's own dominant `ui.Opaque('widget returned by a call')` shape,
  /// docs/m14/riverpod-usage-matrix.md §4j).
  ///
  /// Reuses `ui.Async` — "the normalized form of `FutureBuilder`" — rather than a new node kind. Both are
  /// the *identical* fact: a subtree whose content is one of three branches, chosen by the state of an
  /// asynchronous value. `_async` (above) only ever populates `source`/`data`, because a `FutureBuilder`
  /// writes all three branches as one `if (snapshot.hasData)` chain inside *one* closure, and recovering
  /// three branches from one body is normalization's job (N4), not extraction's. `.when(...)` needs no such
  /// recovery: Dart's own syntax already separates the three as three distinct, named closures, so
  /// extraction populates `loading`/`error`/`data` directly, the same way it already populates `data` alone
  /// for `FutureBuilder`.
  ///
  /// Recognized structurally, never by the receiver's own name: the receiver's own resolved type must be
  /// `AsyncValue<T>` (`package:riverpod/src/common.dart` — the identical library `package_kit.ts`'s own
  /// `AsyncValue` registration already uses for the non-widget-position case, confirmed directly against
  /// real analyzer output, never assumed). `.maybeWhen`/`.whenData` are not recognized here: real App B has
  /// exactly one `.maybeWhen(...)` in widget position and no `.whenData(...)`, and `.maybeWhen`'s own
  /// `orElse` fallback is a materially different shape (an optional branch standing in for whichever of
  /// `loading`/`error`/`data` was omitted) this extraction does not attempt to model from one real site.
  ///
  /// Refused (`null` — the caller keeps it opaque, the honest outcome) when any of `loading`/`error`/`data`
  /// is missing (a genuine Dart compile error for `.when`'s own required parameters, so never reached from
  /// real code) or is not a closure written at the call site (a variable holding a function, say) — the
  /// identical discipline `_inlineHelper`'s own doc states for the same reason.
  RawNode? _asyncValueWhen(MethodInvocation node, Scope scope, {int? index, String? slot}) {
    if (node.methodName.name != 'when') {
      return null;
    }
    final Expression? receiver = node.realTarget;
    final DartType? receiverType = receiver?.staticType;
    final Element? receiverElement = receiverType?.element;
    if (receiver == null ||
        receiverElement?.name != 'AsyncValue' ||
        receiverElement?.library?.identifier != 'package:riverpod/src/common.dart') {
      return null;
    }

    Expression? loading;
    Expression? error;
    Expression? data;
    for (final Argument argument in node.argumentList.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      switch (argument.name.lexeme) {
        case 'loading':
          loading = argument.argumentExpression;
        case 'error':
          error = argument.argumentExpression;
        case 'data':
          data = argument.argumentExpression;
      }
    }
    if (loading is! FunctionExpression || error is! FunctionExpression || data is! FunctionExpression) {
      return null;
    }

    // `error: R Function(Object error, StackTrace stackTrace)` is a *required*, exactly-two-positional-
    // parameter function type — real Dart code assigning a closure to it always names both (`_` for
    // "unused" is still a name), so `errorParam`/`stackTraceParam` are populated together or not at all.
    final List<FormalParameter> errorParams = error.parameters?.parameters ?? const <FormalParameter>[];
    final String? errorParam = errorParams.isNotEmpty ? errorParams[0].name?.lexeme : null;
    final String? stackTraceParam = errorParams.length > 1 ? errorParams[1].name?.lexeme : null;
    final Scope errorScope = scope.child(<Binding>[
      for (final FormalParameter parameter in errorParams)
        if (parameter.name != null) Binding(name: parameter.name!.lexeme, binds: Binds.parameter),
    ]);

    final List<FormalParameter> dataParams = data.parameters?.parameters ?? const <FormalParameter>[];
    final String dataParam = dataParams.isNotEmpty ? (dataParams.first.name?.lexeme ?? 'value') : 'value';
    final Scope dataScope = scope.child(<Binding>[
      for (final FormalParameter parameter in dataParams)
        if (parameter.name != null) Binding(name: parameter.name!.lexeme, binds: Binds.parameter),
    ]);

    return RawNode(
      kind: 'ui.Async',
      span: out.span(node),
      anchorSegment: _segment('when', index, slot),
      fields: <String, RawValue>{
        'source': RawChild(bindings.extract(receiver, scope)),
        'dataParam': RawLiteral(dataParam),
        if (errorParam != null) 'errorParam': RawLiteral(errorParam),
        if (stackTraceParam != null) 'stackTraceParam': RawLiteral(stackTraceParam),
        // Each branch needs its own anchor slot — without one, two branches whose own bodies happen to
        // produce structurally identical widgets (both a bare `Text(...)`, say) collide on the same
        // anchor and the whole document is rejected (BRG1205), the identical failure mode
        // `_inlineRebuildBuilder`'s own doc already names for the same underlying reason.
        'loading': RawChild(_widgetOfBody(loading.body, scope, slot: 'loading')),
        'error': RawChild(_widgetOfBody(error.body, errorScope, slot: 'error')),
        'data': RawChild(_widgetOfBody(data.body, dataScope, slot: 'data')),
      },
    );
  }

  // ── lists and conditions inside children ──────────────────────────────────────────────────────

  /// The children of a `children:` argument.
  ///
  /// A children list is where Dart's collection syntax and the UI meet, and it is the one place where
  /// `if` and `for` inside a literal *do* have UIR nodes — `ui.Cond` and `ui.List`. Everywhere else
  /// they are opaque. That asymmetry is not an inconsistency: in a widget list they are UI structure,
  /// and everywhere else they are just Dart.
  List<RawValue> _childList(Expression node, Scope scope) {
    // `children: items.map((i) => Tile(i)).toList()` — a repeat, spelled as a method chain. It is the
    // single most common way real Flutter code builds a children list, and it is a `ui.List`, not an
    // opaque blob.
    final _MapToList? mapped = _mapToList(node);
    if (mapped != null) {
      return <RawValue>[RawChild(_list(node, mapped, scope, index: 0))];
    }

    if (node is! ListLiteral) {
      // `children: someList` — a whole list from elsewhere. No `ui.*` node holds "the children are
      // whatever that is", so it is one opaque child rather than an invented list.
      return <RawValue>[RawChild(_nodes(node, scope, index: 0))];
    }

    final List<RawValue> children = <RawValue>[];
    for (int i = 0; i < node.elements.length; i++) {
      children.add(RawChild(_childElement(node.elements[i], scope, index: i)));
    }
    return children;
  }

  RawNode _childElement(CollectionElement element, Scope scope, {int? index, String? slot}) {
    switch (element) {
      case Expression():
        return extract(element, scope, index: index, slot: slot);

      // `if (isLoggedIn) Profile()` — the same thing a ternary means, spelled the way Flutter code
      // actually spells it. C1 counted 37 of these in wonderous alone.
      case IfElement():
        final CollectionElement? otherwise = element.elseElement;
        return RawNode(
          kind: 'ui.Cond',
          span: out.span(element),
          // A condition is a place in the tree, and it needs a name of its own. Without one its
          // branches hang directly off the parent, and two `if (x) Text(…)`s in one `Column` claim the
          // same anchor (BRG1205 — found on wonderous, which has 37 collection-ifs).
          anchorSegment: _segment('if', index),
          fields: <String, RawValue>{
            'test': RawChild(bindings.extract(element.expression, scope)),
            'then': RawChild(_childElement(element.thenElement, scope, slot: 'then')),
            if (otherwise != null)
              'otherwise': RawChild(_childElement(otherwise, scope, slot: 'otherwise')),
          },
        );

      // `for (final item in items) Tile(item)`
      case ForElement():
        final ForLoopParts parts = element.forLoopParts;
        if (parts is ForEachPartsWithDeclaration) {
          final DeclaredIdentifier loopVariable = parts.loopVariable;
          final String name = loopVariable.name.lexeme;
          final String? symbol = _itemSymbol(loopVariable, scope);
          return RawNode(
            kind: 'ui.List',
            span: out.span(element),
            anchorSegment: _segment('for', index),
            fields: <String, RawValue>{
              'source': RawChild(bindings.extract(parts.iterable, scope)),
              'itemParam': RawLiteral(name),
              // A real declaration-tier node (ADR-28, amended M9-F) — `itemParam` above stays, unchanged,
              // as the plain descriptive string it always was; this is the identity a `bind.Param` inside
              // the template now resolves against, the same way `logic.For.loopDecl` already lets a
              // statement-level for-in loop's own body resolve a `logic.Ref` (M9-A).
              if (symbol != null)
                'itemDecl': RawChild(
                  RawNode(
                    kind: 'logic.VarDecl',
                    span: out.span(loopVariable),
                    symbol: symbol,
                    fields: <String, RawValue>{
                      'name': RawLiteral(name),
                      'type': out.typeRef(
                        loopVariable.declaredFragment?.element.type ?? loopVariable.type?.type,
                        at: loopVariable,
                      ),
                      if (loopVariable.isFinal || loopVariable.isConst) 'isFinal': const RawLiteral(true),
                    },
                  ),
                ),
              'template': RawChild(
                _childElement(
                  element.body,
                  scope.withBinding(Binding(name: name, binds: Binds.parameter, symbol: symbol)),
                ),
              ),
            },
          );
        }
        return _elementNodes(element, scope, index: index, slot: slot);

      // `...items.map((i) => Tile(i))`
      case SpreadElement():
        final _MapToList? mapped = _mapToList(element.expression);
        if (mapped != null) {
          return _list(element.expression, mapped, scope, index: index);
        }
        return _nodes(element.expression, scope, index: index, slot: slot);

      case CollectionElement():
        return out.opaqueUi(element, 'collection element');
    }
  }

  /// `xs.map((x) => W(x)).toList()`, or `xs.map((x) => W(x))`.
  _MapToList? _mapToList(Expression node) {
    MethodInvocation? invocation = node is MethodInvocation ? node : null;
    if (invocation == null) {
      return null;
    }

    // `.toList()` is plumbing: a list and a lazy iterable of widgets are the same children.
    if (invocation.methodName.name == 'toList') {
      final Expression? target = invocation.realTarget;
      invocation = target is MethodInvocation ? target : null;
      if (invocation == null) {
        return null;
      }
    }

    if (invocation.methodName.name != 'map') {
      return null;
    }
    final Expression? source = invocation.realTarget;
    final List<Argument> args = invocation.argumentList.arguments;
    if (source == null || args.length != 1) {
      return null;
    }
    final Argument callback = args.single;
    if (callback is! FunctionExpression) {
      return null;
    }
    final List<FormalParameter> params =
        callback.parameters?.parameters ?? const <FormalParameter>[];
    if (params.length != 1 || params.single.name == null) {
      return null;
    }
    return _MapToList(source, params.single.name!.lexeme, callback.body);
  }

  RawNode _list(Expression node, _MapToList mapped, Scope scope, {int? index, String? slot}) {
    final Scope inner = scope.withBinding(
      Binding(name: mapped.itemParam, binds: Binds.parameter),
    );
    return RawNode(
      kind: 'ui.List',
      span: out.span(node),
      anchorSegment: _segment('for', index, slot),
      fields: <String, RawValue>{
        'source': RawChild(bindings.extract(mapped.source, scope)),
        'itemParam': RawLiteral(mapped.itemParam),
        'template': RawChild(_widgetOfBody(mapped.body, inner)),
      },
    );
  }

  /// The single widget a function body returns.
  RawNode _widgetOfBody(FunctionBody body, Scope scope, {int? index, String? slot}) {
    switch (body) {
      case ExpressionFunctionBody():
        return extract(body.expression, scope, index: index, slot: slot);
      case BlockFunctionBody():
        // `{ return Widget(...); }` — no locals, the original, narrower shape this always supported.
        final Statement last = body.block.statements.isEmpty
            ? body.block
            : body.block.statements.last;
        if (body.block.statements.length == 1 &&
            last is ReturnStatement &&
            last.expression != null) {
          return extract(last.expression!, scope, index: index, slot: slot);
        }
        // `{ final x = ...; return Widget(x); }` — `_bindLeadingLocalsAndReturn`'s own doc has the full
        // account of what this covers and why it is sound. Anything outside that shape (an `if` deciding
        // the return, a local function declaration, a side effect before the return) stays opaque, exactly
        // as before — this does not guess at control flow it has no rule for.
        if (_bindLeadingLocalsAndReturn(body.block.statements, scope) case (final Scope inner, final Expression returned)) {
          return extract(returned, inner, index: index, slot: slot);
        }
        return out.opaqueUi(body, 'builder body with statements');
      case FunctionBody():
        return out.opaqueUi(body, 'builder body');
    }
  }

  /// Extracts a `FutureBuilder`/`StreamBuilder` body, including `if (...) return ...; ... return ...;`
  /// statement chains into `ui.Cond` trees.
  RawNode _widgetBodyOfAsync(FunctionBody body, Scope scope) {
    if (body is BlockFunctionBody) {
      final RawNode? cond = _condOfReturnStatements(body.block.statements, scope, slot: 'data');
      if (cond != null) {
        return cond;
      }
    }
    return _widgetOfBody(body, scope);
  }

  RawNode? _condOfReturnStatements(List<Statement> statements, Scope scope, {String? slot}) {
    if (statements.isEmpty) {
      return null;
    }
    final Statement first = statements.first;
    if (first is ReturnStatement && first.expression != null && statements.length == 1) {
      return extract(first.expression!, scope, slot: slot);
    }
    if (first is IfStatement) {
      final RawNode? thenNode = _singleReturnedWidget(first.thenStatement, scope, slot: 'then');
      if (thenNode == null) {
        return null;
      }
      final Statement? elseStmt = first.elseStatement;
      final RawNode? elseNode = elseStmt != null && statements.length == 1
          ? _singleReturnedWidget(elseStmt, scope, slot: 'otherwise')
          : elseStmt == null && statements.length > 1
              ? _condOfReturnStatements(statements.sublist(1), scope, slot: 'otherwise')
              : null;
      if (elseNode == null) {
        return null;
      }
      return RawNode(
        kind: 'ui.Cond',
        span: out.span(first),
        anchorSegment: _segment('if', null, slot),
        fields: <String, RawValue>{
          'test': RawChild(bindings.extract(first.expression, scope)),
          'then': RawChild(thenNode),
          'otherwise': RawChild(elseNode),
        },
      );
    }
    return null;
  }

  RawNode? _singleReturnedWidget(Statement statement, Scope scope, {String? slot}) {
    if (statement is ReturnStatement && statement.expression != null) {
      return extract(statement.expression!, scope, slot: slot);
    }
    if (statement is Block) {
      return _condOfReturnStatements(statement.statements, scope, slot: slot);
    }
    return null;
  }

}

/// The source and parameter of an `xs.map((x) => …)`.
final class _MapToList {
  const _MapToList(this.source, this.itemParam, this.body);
  final Expression source;
  final String itemParam;
  final FunctionBody body;
}

/// Finds every use of a builder's index parameter, and what it indexes.
///
/// The proof obligation behind [WidgetExtractor._lazyList] condition 2: a `ListView.builder` is a for-each
/// only if its index is used *for nothing but* indexing, and indexes only one collection. A builder that
/// also writes `Text('Item \$i')`, or that indexes two lists, is a builder over a range — real, common, and
/// not a `ui.List`.
///
/// Collections are keyed by source text. That is exact rather than approximate here: two occurrences of
/// `_items[i]` in one closure are the same collection precisely when they are written the same way, and a
/// closure that indexes `a.b[i]` and `a.c[i]` yields two keys and is correctly rejected.
class _IndexedCollections extends RecursiveAstVisitor<void> {
  _IndexedCollections(this.indexName);

  /// The builder's index parameter.
  final String indexName;

  /// Collection source text → the expression, for every `C[index]` seen.
  final Map<String, Expression> sources = <String, Expression>{};

  /// Whether every reference to [indexName] so far has been as an index.
  bool everyUseIsAnIndex = true;

  @override
  void visitIndexExpression(IndexExpression node) {
    final Expression subscript = node.index;
    final Expression target = node.realTarget;
    if (subscript is SimpleIdentifier && subscript.name == indexName) {
      sources[target.toSource()] = target;
      // The receiver is still walked — `a[b[i]]` must not be mistaken for a plain indexed read — but the
      // subscript is not, because this *is* its use and counting it again would fail the check it passes.
      target.accept(this);
      return;
    }
    super.visitIndexExpression(node);
  }

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) {
    if (node.name == indexName) {
      everyUseIsAnIndex = false;
    }
    super.visitSimpleIdentifier(node);
  }
}

/// Collects the simple identifiers of a subtree.
final class _IdentifierCollector extends RecursiveAstVisitor<void> {
  _IdentifierCollector(this.names);

  final Set<String> names;

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) {
    names.add(node.name);
    super.visitSimpleIdentifier(node);
  }
}

/// Every resolved [Element] a subtree reads — by identity, never by spelling, so a same-named lambda
/// parameter or an unrelated local can never be mistaken for a read of the declaration being checked.
final class _ElementCollector extends RecursiveAstVisitor<void> {
  _ElementCollector(this.elements);

  final Set<Element> elements;

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) {
    final Element? element = node.element;
    if (element != null) {
      elements.add(element);
    }
    super.visitSimpleIdentifier(node);
  }
}
