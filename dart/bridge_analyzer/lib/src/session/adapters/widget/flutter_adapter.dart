/// The Flutter framework.
///
/// Layer: `session` (adapters).
///
/// **Recognition only.** This adapter says *what a thing is* — a widget, a text widget, a component
/// base, a lifecycle method, a store. It says nothing about what the compiler should *do* about that.
/// No transformation, no rewriting, no mapping to a target: those are N-pass and generator concerns,
/// and an adapter that reached into them would be a place a target's assumptions could leak into the
/// target-neutral IR (ADR-2).
///
/// Everything here was, until M1-T9, a `const Set<String>` sitting in the middle of an extractor. That
/// was the defect ISSUE-16 named: an extractor with a `flutter` branch in it grows a `go_router` branch,
/// then a `bloc` branch, until nobody can say what the compiler believes. The knowledge has not changed;
/// it has moved to the one place it is allowed to live.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/constant/value.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:bridge_analyzer/src/diagnostics/codes.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_context.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_result.dart';
import 'package:bridge_analyzer/src/session/adapters/widget/generated/material_catalog.dart';
import 'package:bridge_analyzer/src/session/colour_constants.dart';

/// Understands Flutter's widget model and its theme.
final class FlutterWidgetAdapter implements WidgetAdapter, ThemeAdapter {
  /// Creates the adapter.
  const FlutterWidgetAdapter();

  @override
  String get name => 'flutter';

  @override
  int get priority => 20;

  @override
  Set<String> get packages => const <String>{'package:flutter/'};

  @override
  Set<String> get symbols => const <String>{'Widget', 'StatelessWidget', 'StatefulWidget', 'State'};

  @override
  Set<String> get annotations => const <String>{};

  static const String _package = MaterialCatalog.library;

  @override
  Map<String, String> get lifecycleMethods => MaterialCatalog.lifecycle;

  @override
  WidgetRecognition recognise(AdapterContext context, DartType? type) {
    if (!AdapterContext.isA(type, 'Widget', package: _package)) {
      return WidgetRecognition.none;
    }

    // The name of the type *itself*, not of a supertype: `Text` is a text widget; a user's
    // `HeadlineText extends StatelessWidget` is not, whatever it is called.
    final String? name = type is InterfaceType ? type.element.name : null;
    final WidgetRole? role = name == null ? null : MaterialCatalog.widgets[name]?.role;

    return WidgetRecognition(
      isWidget: true,
      isTextWidget: role == WidgetRole.text,
      isAsyncWidget: role == WidgetRole.async,
      isComponentBase: _extendsAny(type, MaterialCatalog.componentBases),
      isStateBase: _extendsAny(type, <String>{MaterialCatalog.stateBase}),
    );
  }

  @override
  bool isSlot(String widget, String parameter) =>
      // Per widget, not a flat set. `body` is a slot on a `Scaffold`; on some other widget it is a
      // parameter that happens to share the name, and treating it as a slot there was a coarse guess
      // the old hand-written catalog made because it did not know which widget it was looking at.
      MaterialCatalog.widgets[widget]?.slots.contains(parameter) ?? false;

  @override
  String? childrenPropOf(String widget) => MaterialCatalog.widgets[widget]?.childrenProp;

  @override
  String? positionalPropOf(String widget, String? constructorName, int index) {
    // `''` keys the unnamed constructor, which is how the catalog spells it too — a constructor with no
    // name has no name to key by, and inventing one would make the JSON say something Dart does not.
    final List<String>? names =
        MaterialCatalog.widgets[widget]?.positionalProps[constructorName ?? ''];
    if (names == null || index >= names.length) {
      return null;
    }
    return names[index];
  }

  @override
  (String builderProp, String? valueProp)? rebuildBuilderOf(String widget) {
    final RebuildBuilder? entry = MaterialCatalog.rebuildBuilders[widget];
    return entry == null ? null : (entry.builderProp, entry.valueProp);
  }

  @override
  (String builderProp, String countProp)? lazyBuilderOf(String widget, String? constructorName) {
    // Keyed by `Widget.constructor`, because it is the constructor that differs: `ListView(children:)`
    // writes its children out and `ListView.builder(itemBuilder:)` does not, and they are the same class.
    final LazyBuilder? entry =
        MaterialCatalog.lazyBuilders['$widget.${constructorName ?? ''}'];
    return entry == null ? null : (entry.builderProp, entry.countProp);
  }

  @override
  List<String>? constValueFieldsOf(String typeName) => MaterialCatalog.constValues[typeName];

  @override
  bool isStateHolder(DartType? type) => _isOrExtendsAny(type, MaterialCatalog.stateHolders);

  @override
  bool isStoreBase(DartType? type) => _extendsAny(type, MaterialCatalog.storeBases);

  @override
  bool isComponentBase(DartType? type) => _extendsAny(type, MaterialCatalog.componentBases);

  @override
  bool isStateBase(DartType? type) => _extendsAny(type, <String>{MaterialCatalog.stateBase});

  @override
  bool isFrameworkLibrary(String library) =>
      library.startsWith(_package) || library.startsWith('dart:');

  @override
  String? widgetOfState(DartType? type) {
    if (type is! InterfaceType) {
      return null;
    }
    for (final InterfaceType supertype in type.allSupertypes) {
      if (supertype.element.name == 'State' && supertype.typeArguments.length == 1) {
        return supertype.typeArguments.single.element?.name;
      }
    }
    return null;
  }

  @override
  Map<String, Object?> semanticsOf(String widget, Map<String, Object?> constantArguments) {
    final Map<String, Object?> info = <String, Object?>{};
    final Map<String, Object> declared =
        MaterialCatalog.semanticsWidgets[widget] ?? const <String, Object>{};

    // A widget that is *always* excluded, whatever its arguments — `ExcludeSemantics`.
    if (declared['alwaysExcluded'] == true) {
      info['excluded'] = true;
    }

    for (final MapEntry<String, Object?> argument in constantArguments.entries) {
      // A label prop that any widget may carry — `semanticLabel`.
      if (MaterialCatalog.semanticLabelProps.contains(argument.key) && argument.value is String) {
        info['label'] = argument.value;
        continue;
      }

      // A field this *particular* widget declares: `Semantics(label:)` means the label, while
      // `Text(label:)` — were there such a thing — would not.
      for (final MapEntry<String, Object> field in declared.entries) {
        if (field.value == argument.key) {
          final Object? value = argument.value;
          if ((field.key == 'excluded' && value is bool) || value is String) {
            info[field.key] = value;
          }
        }
      }
    }

    return info;
  }

  @override
  FunctionExpression? unwrapStateBatch(MethodInvocation node) {
    if (!MaterialCatalog.stateBatchCalls.contains(node.methodName.name)) {
      return null;
    }

    // Resolved, not named. A user's own `setState` on their own class is not Flutter's, and unwrapping
    // it would delete a call the program actually makes.
    final String? library = node.methodName.element?.library?.identifier;
    if (library == null || !library.startsWith(_package)) {
      return null;
    }

    // `setState(() { … })` — exactly one positional argument, and it is a closure. Anything else is a
    // shape we do not recognise, and we do not guess at it.
    final List<Argument> arguments = node.argumentList.arguments;
    if (arguments.length != 1) {
      return null;
    }
    final Argument argument = arguments.single;
    return argument is FunctionExpression ? argument : null;
  }

  @override
  bool isChangeNotification(MethodInvocation node) {
    if (!MaterialCatalog.changeNotificationCalls.contains(node.methodName.name)) {
      return false;
    }

    // **Resolved, not named** — the rule C1 established after 18 widgets were misclassified by name. A
    // user's own `notifyListeners()` on their own class is not `ChangeNotifier`'s, and erasing it would
    // delete a call the program actually makes. The element's library is the only thing that can tell
    // them apart.
    final String? library = node.methodName.element?.library?.identifier;
    if (library == null || !library.startsWith(_package)) {
      return false;
    }

    // No arguments. `ChangeNotifier.notifyListeners()` takes none, so anything that does is a different
    // method that happens to share the name, and we do not guess at it.
    return node.argumentList.arguments.isEmpty;
  }

  @override
  bool isStoreLifecycleCall(MethodInvocation node) {
    if (!MaterialCatalog.storeLifecycleCalls.contains(node.methodName.name)) {
      return false;
    }

    // Resolved, not named — the same discipline `isChangeNotification` uses. `addListener`/
    // `removeListener`/`dispose` declared on the user's own class are not `ChangeNotifier`'s.
    final String? library = node.methodName.element?.library?.identifier;
    if (library == null || !library.startsWith(_package)) {
      return false;
    }

    // The receiver's *resolved type*, not its name: a `TextEditingController`/`FocusNode`'s own
    // `dispose()` must not be erased — this project does not model either as a store, and erasing their
    // disposal would silently leak a real framework resource this compiler has no other primitive for.
    //
    // `isStoreBase` alone is not enough: `TextEditingController`/`ValueNotifier`/`FocusNode` all extend
    // `ChangeNotifier`, so they match it too. The receiver's type must additionally be declared *outside*
    // `package:flutter/` — a real user store, never one of the framework's own notifier types — which is
    // exactly the same distinction `signal_extractor.dart`'s `app.StoreInstance` field check makes.
    final DartType? receiverType = node.realTarget?.staticType;
    if (!isStoreBase(receiverType)) {
      return false;
    }
    final String? receiverLibrary = receiverType is InterfaceType ? receiverType.element.library.identifier : null;
    return receiverLibrary != null && !receiverLibrary.startsWith(_package);
  }

  @override
  bool isComponentPropsGetter(Expression node) {
    if (MaterialCatalog.componentPropsGetter.isEmpty) {
      return false;
    }

    final SimpleIdentifier? identifier = switch (node) {
      SimpleIdentifier() => node,
      // `this.widget.isDark` — the same getter, written explicitly.
      PropertyAccess(propertyName: final SimpleIdentifier name) => name,
      _ => null,
    };
    if (identifier == null || identifier.name != MaterialCatalog.componentPropsGetter) {
      return false;
    }

    // **Resolved, not named** (C1). A user's own field called `widget` is their data, and rewriting a read
    // of it into a prop reference would silently change what the program means. The getter must be the one
    // Flutter declares on `State`.
    // The same shape `route/material_adapter.dart` uses: the declaring class and its library are what
    // identify a framework member, and asking for those needs no element-subtype test.
    final String? library = identifier.element?.library?.identifier;
    if (library == null || !library.startsWith(_package)) {
      return false;
    }
    return identifier.element?.enclosingElement?.name == MaterialCatalog.stateBase;
  }

  @override
  MountedKind? mountedIntrinsicOf(Expression node) {
    if (MaterialCatalog.mountedGetter.isEmpty) {
      return null;
    }

    // Bare `mounted` — a SimpleIdentifier, resolving to State's own getter, read the same way `widget`
    // is above. `this.mounted` is the same read spelled explicitly.
    final SimpleIdentifier? bare = switch (node) {
      SimpleIdentifier() => node,
      PropertyAccess(target: ThisExpression(), propertyName: final SimpleIdentifier name) => name,
      _ => null,
    };
    if (bare != null && bare.name == MaterialCatalog.mountedGetter) {
      final String? library = bare.element?.library?.identifier;
      if (library != null &&
          library.startsWith(_package) &&
          bare.element?.enclosingElement?.name == MaterialCatalog.stateBase) {
        return MountedKind.componentMounted;
      }
      return null;
    }

    // `<value>.mounted` — a PropertyAccess (or the equivalent PrefixedIdentifier form) whose receiver is
    // an ordinary value, not `this`. Resolved the same way: the getter's declaring class must be
    // Flutter's `BuildContext`, never a program-declared class of the same name.
    final SimpleIdentifier? property = switch (node) {
      PropertyAccess(propertyName: final SimpleIdentifier name) => name,
      PrefixedIdentifier(:final SimpleIdentifier identifier) => identifier,
      _ => null,
    };
    if (property == null || property.name != MaterialCatalog.mountedGetter) {
      return null;
    }
    final String? library = property.element?.library?.identifier;
    if (library == null || !library.startsWith(_package)) {
      return null;
    }
    if (property.element?.enclosingElement?.name != MaterialCatalog.mountedContextClass) {
      return null;
    }
    return MountedKind.contextMounted;
  }

  // ── theme ─────────────────────────────────────────────────────────────────────────────────────

  @override
  bool claimsTheme(AdapterContext context, InstanceCreationExpression node) {
    final String type = node.constructorName.type.name.lexeme;
    return MaterialCatalog.themeTypes.contains(type) &&
        AdapterContext.isA(node.staticType, type, package: _package);
  }

  @override
  List<TokenDeclaration> tokensOf(AdapterContext context, InstanceCreationExpression node) {
    final String type = node.constructorName.type.name.lexeme;
    final String? constructor = node.constructorName.name?.name;
    final bool dark = _isDark(node);

    // `ColorScheme.fromSeed(seedColor: …)` — the seed, plus any role written beside it. N10 derives every
    // role the author did not write, using Material Color Utilities; a written one wins, as in Flutter.
    if (type == 'ColorScheme' && constructor == MaterialCatalog.seedConstructor) {
      return _seededScheme(context, node, dark: dark);
    }

    final List<TokenDeclaration> tokens = <TokenDeclaration>[];
    for (final Argument argument in node.argumentList.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      final String name = argument.name.lexeme;
      if (type == 'ColorScheme' && MaterialCatalog.nonRoleProps.contains(name)) {
        continue;
      }
      final int? colour = _colourOf(argument.argumentExpression);
      if (colour == null) {
        continue;
      }
      tokens.add(
        TokenDeclaration(
          group: 'color',
          // `ThemeData(colorSchemeSeed: x)` is `ColorScheme.fromSeed(seedColor: x)` spelled shorter, so it
          // declares the same token — under its own name N10 would never derive a palette from it.
          name: type == 'ThemeData' && name == MaterialCatalog.colorSchemeSeedProp ? 'seed' : name,
          value: argbHex(colour),
          at: argument,
          isDark: dark,
          // On a `ColorScheme`, the argument name *is* the Material role. That is not inference — it
          // is the constructor's own parameter list.
          role: type == 'ColorScheme' ? name : null,
        ),
      );
    }

    // `ThemeData(...)` with neither `colorScheme:` nor `colorSchemeSeed:` — Flutter does not leave
    // `ColorScheme` unset. `ThemeData`'s own factory constructor falls back to its hardcoded Material 3
    // baseline scheme (`_colorSchemeLightM3`/`_colorSchemeDarkM3`), unconditionally, whenever
    // `useMaterial3` is not explicitly `false`. That fallback is SDK behaviour, not a colour this
    // adapter invents (INV-20): every value below is read verbatim from the installed Flutter SDK
    // (ADR-13/M7-K), and an explicit `colorScheme:`/`colorSchemeSeed:` argument — checked above via
    // `_argument`, which returns `null` only when the argument is textually absent — always wins.
    if (type == 'ThemeData' &&
        _argument(node, MaterialCatalog.colorSchemeProp) == null &&
        _argument(node, MaterialCatalog.colorSchemeSeedProp) == null &&
        _usesMaterial3(node)) {
      final Map<String, String> baseline =
          dark ? MaterialCatalog.material3BaselineDark : MaterialCatalog.material3BaselineLight;
      for (final MapEntry<String, String> role in baseline.entries) {
        tokens.add(
          TokenDeclaration(
            group: 'color',
            name: role.key,
            value: role.value,
            at: node,
            isDark: dark,
            role: role.key,
          ),
        );
      }
    }
    return tokens;
  }

  /// The tokens of `ColorScheme.fromSeed(...)`.
  ///
  /// All or nothing. A palette derived from the seed alone, when the author also asked for a different
  /// variant or contrast, or wrote a role this adapter cannot evaluate, is a set of **wrong colours with
  /// no error**. Declaring no seed leaves the roles undefined, so the generator refuses the widgets that
  /// paint them (BRG3010), and the finding says why.
  static List<TokenDeclaration> _seededScheme(
    AdapterContext context,
    InstanceCreationExpression node, {
    required bool dark,
  }) {
    final List<TokenDeclaration> tokens = <TokenDeclaration>[];
    for (final Argument argument in node.argumentList.arguments) {
      if (argument is! NamedArgument) {
        continue;
      }
      final String name = argument.name.lexeme;
      final Expression expression = argument.argumentExpression;
      if (name == MaterialCatalog.brightnessProp) {
        continue;
      }
      final bool isSeed = name == MaterialCatalog.seedProp;
      final int? colour = _colourOf(expression);
      if (isSeed && colour == null) {
        return const <TokenDeclaration>[];
      }
      // `background` and the other deprecated M2 names are not roles this compiler paints.
      if (!isSeed && MaterialCatalog.material3BaselineLight.containsKey(name) && colour == null) {
        return _refuseScheme(context, argument, '`$name:` is not a compile-time colour');
      }
      if (name == 'dynamicSchemeVariant' && !expression.toSource().endsWith('.tonalSpot')) {
        return _refuseScheme(context, argument, 'only the default `tonalSpot` scheme variant is derived');
      }
      if (name == 'contrastLevel') {
        final DartObject? level = expression.computeConstantValue()?.value;
        if ((level?.toDoubleValue() ?? level?.toIntValue()) != 0) {
          return _refuseScheme(context, argument, 'only the default contrast level is derived');
        }
      }
      if (colour == null || (!isSeed && !MaterialCatalog.material3BaselineLight.containsKey(name))) {
        continue;
      }
      tokens.add(
        TokenDeclaration(
          group: 'color',
          name: isSeed ? 'seed' : name,
          value: argbHex(colour),
          at: isSeed ? expression : argument,
          isDark: dark,
          role: isSeed ? null : name,
        ),
      );
    }
    return tokens.any((TokenDeclaration t) => t.name == 'seed') ? tokens : const <TokenDeclaration>[];
  }

  static List<TokenDeclaration> _refuseScheme(AdapterContext context, AstNode at, String why) {
    context.report(
      Codes.unsupportedSyntax,
      'No palette is derived from this `ColorScheme.fromSeed`: $why. Deriving it anyway would paint '
      'colours the app does not have.',
      at,
    );
    return const <TokenDeclaration>[];
  }

  /// Whether [node] — a `ThemeData(...)` — uses Material 3.
  ///
  /// `useMaterial3` defaults to `true` (`ThemeData`'s factory constructor: `useMaterial3 ??= true;`).
  /// Only a literal `false` disables it; anything else — absent, a literal `true`, or a non-literal
  /// expression this adapter cannot evaluate — is treated as Material 3, matching the SDK default.
  static bool _usesMaterial3(InstanceCreationExpression node) {
    final Expression? value = _argument(node, MaterialCatalog.useMaterial3Prop);
    return value == null || value.toSource() != 'false';
  }

  /// Whether a theme is the dark one.
  ///
  /// Read from `brightness:` — the theme's own, or the **enclosing theme's**. A `ColorScheme` nested
  /// inside `ThemeData(brightness: Brightness.dark, colorScheme: ColorScheme(...))` does not restate the
  /// brightness, and it does not have to: it inherits it. Reading only the node's own `brightness:`
  /// makes every dark colour scheme look light, and its roles then overwrite the light ones under the
  /// same token name — silently, and with the wrong colours.
  ///
  /// Walked up the AST rather than remembered in a field: an adapter with state is an adapter whose
  /// answer depends on what it was asked before (ADR-15).
  static bool _isDark(InstanceCreationExpression node) {
    for (AstNode? current = node; current != null; current = current.parent) {
      if (current is! InstanceCreationExpression) {
        continue;
      }
      final Expression? brightness = _argument(current, MaterialCatalog.brightnessProp);
      if (brightness != null) {
        return brightness.toSource().endsWith('dark');
      }
    }
    return false;
  }

  static Expression? _argument(InstanceCreationExpression node, String name) {
    for (final Argument argument in node.argumentList.arguments) {
      if (argument is NamedArgument && argument.name.lexeme == name) {
        return argument.argumentExpression;
      }
    }
    return null;
  }

  /// The colour [node] evaluates to, or `null` if it is not a compile-time colour.
  ///
  /// Uses the analyzer's own constant evaluator, so `Colors.blue`, `Color(0xFF2196F3)` and a `const`
  /// three files away all work — and a *runtime* colour yields nothing rather than a guess. A runtime
  /// colour is not a design token; it is a value, and it stays in the widget tree where it was written.
  static int? _colourOf(Expression node) {
    final DartObject? value = node.computeConstantValue()?.value;
    // **By supertype, not by name.** `Colors.deepPurple` is a `MaterialColor`, which extends
    // `ColorSwatch<int>` (material/colors.dart:104), which extends `Color`
    // (painting/colors.dart:410) — so an exact `name != 'Color'` test rejected it, and with it every
    // swatch in Flutter's palette: `Colors.blue`, `Colors.red`, `Colors.teal`, and the rest.
    //
    // M5-A found this on the first real application it was pointed at. `ColorScheme.fromSeed(seedColor:
    // Colors.deepPurple)` yielded **no token at all**, so N10 derived no palette, and nineteen widgets —
    // 45% of that application's total failures — reported `BRG3010` for roles the program had in fact
    // asked for. The build proof never caught it because its seed is a `Color(0xFF6750A4)` and its named
    // colours are `Colors.white` and `Colors.black12`, which genuinely *are* `Color`s rather than swatches.
    //
    // This was the last name-based type test in the adapter, and C1's evidence is exactly about the cost of
    // one: recognition is by resolved supertype, because a name answers a question about spelling and the
    // compiler needs an answer about types.
    if (value == null || !isColourType(value.type)) {
      return null;
    }
    return packedArgbOf(value);
  }

  /// Whether [type] has any of [names] among its **supertypes** — i.e. a class of this type is one of
  /// those things, rather than being one of those things itself.
  static bool _extendsAny(DartType? type, Set<String> names) {
    if (type is! InterfaceType) {
      return false;
    }
    return type.allSupertypes.any(
      (InterfaceType supertype) => names.contains(supertype.element.name),
    );
  }

  static bool _isOrExtendsAny(DartType? type, Set<String> names) {
    if (type is! InterfaceType) {
      return false;
    }
    return names.contains(type.element.name) || _extendsAny(type, names);
  }
}
