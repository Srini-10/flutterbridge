/// Design tokens.
///
/// Layer: `session` (extraction).
///
/// **This file contains no package knowledge.** It does not know what a `ThemeData` is; it asks the
/// registry, and turns the answer into records (ISSUE-16).
///
/// What it *does* own is the one thing an adapter must not: **a token is one node with two values.** A
/// Flutter app states the same token twice — in `theme:` and in `darkTheme:` — and emitting on sight
/// would declare `color.primary` twice with different content, which is a duplicate symbol (BRG1202)
/// and rightly fatal. So tokens are accumulated across the file and merged before anything is emitted.
///
/// Phase 4A-1 adds bounded, deterministic resolution for theme helper patterns passed to
/// `theme:` / `darkTheme:` (`AppTheme.light()`, `AppTheme.dark()`, `createTheme()`, `copyWith(...)`,
/// and simple `final`/`const` locals). It performs **no** general-purpose Dart execution and refuses
/// runtime-dependent branches, loops, recursion/cycles, depth overflow, async helpers, and unresolved
/// external calls with `Codes.unsupportedSyntax`.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/constant/value.dart';
import 'package:bridge_analyzer/src/diagnostics/codes.dart';
import 'package:bridge_analyzer/src/model/raw_node.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_context.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_registry.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_result.dart';
import 'package:bridge_analyzer/src/session/adapters/widget/generated/material_catalog.dart';
import 'package:bridge_analyzer/src/session/colour_constants.dart';
import 'package:bridge_analyzer/src/session/extract/raw_node_emitter.dart';
import 'package:bridge_analyzer/src/session/extract/symbol_table.dart';

/// Maximum helper call nesting depth allowed when resolving theme expressions.
const int maxThemeHelperDepth = 4;

/// One token, accumulated across the light and the dark theme.
final class _Token {
  _Token(this.declaration);
  final TokenDeclaration declaration;
  Object? light;
  Object? dark;
}

/// A resolved token entry produced by bounded theme helper evaluation before merging into the table.
final class _ResolvedToken {
  _ResolvedToken({
    required this.name,
    required this.group,
    required this.value,
    required this.at,
    this.role,
    this.fromScheme = false,
    this.fromExtension = false,
  });

  final String name;
  final String group;
  final Object value;
  final AstNode at;
  final String? role;
  final bool fromScheme;
  final bool fromExtension;
}

/// A statically resolved `ThemeData` or `ColorScheme` value.
final class _ResolvedTheme {
  _ResolvedTheme({
    required this.type,
    required this.isDark,
    required this.hasExplicitBrightness,
    required this.useMaterial3,
    required this.hasExplicitColorScheme,
    required this.hasExplicitColorSchemeSeed,
    required this.tokens,
  });

  final String type; // 'ThemeData' or 'ColorScheme'
  final bool isDark;
  final bool hasExplicitBrightness;
  final bool useMaterial3;
  final bool hasExplicitColorScheme;
  final bool hasExplicitColorSchemeSeed;
  final Map<String, _ResolvedToken> tokens;

  _ResolvedTheme copy() => _ResolvedTheme(
    type: type,
    isDark: isDark,
    hasExplicitBrightness: hasExplicitBrightness,
    useMaterial3: useMaterial3,
    hasExplicitColorScheme: hasExplicitColorScheme,
    hasExplicitColorSchemeSeed: hasExplicitColorSchemeSeed,
    tokens: Map<String, _ResolvedToken>.of(tokens),
  );
}

/// Turns the tokens adapters find into records.
final class TokenExtractor {
  /// Creates an extractor.
  TokenExtractor(this.out, this.registry, this.context, {this.unit});

  /// The record factory.
  final RawNodeEmitter out;

  /// The compiler's package knowledge.
  final AdapterRegistry registry;

  /// What the adapters run in.
  final AdapterContext context;

  /// The compilation unit being extracted, used to locate local theme helper declarations.
  final CompilationUnit? unit;

  final Map<String, _Token> _tokens = <String, _Token>{};

  /// Tracks `ThemeExtension` class names registered in `ThemeData.extensions` (light or dark).
  final Set<String> _registeredExtensions = <String>{};

  /// Pending `Theme.of(context).extension<T>()` lookups verified during [flush] after all themes walk.
  final List<({String typeName, AstNode at})> _extensionLookups = <({String typeName, AstNode at})>[];

  late final Map<String, ClassDeclaration> _classes = _indexClasses();
  late final Map<String, FunctionDeclaration> _topLevelFunctions = _indexTopLevelFunctions();
  late final Map<String, MethodDeclaration> _staticMethods = _indexStaticMethods();
  late final Map<String, Expression> _topLevelVars = _indexTopLevelVars();

  Map<String, ClassDeclaration> _indexClasses() {
    final Map<String, ClassDeclaration> outMap = <String, ClassDeclaration>{};
    final CompilationUnit? u = unit;
    if (u == null) return outMap;
    for (final CompilationUnitMember member in u.declarations) {
      if (member is ClassDeclaration) {
        outMap[member.namePart.typeName.lexeme] = member;
      }
    }
    return outMap;
  }

  Map<String, FunctionDeclaration> _indexTopLevelFunctions() {
    final Map<String, FunctionDeclaration> outMap = <String, FunctionDeclaration>{};
    final CompilationUnit? u = unit;
    if (u == null) return outMap;
    for (final CompilationUnitMember member in u.declarations) {
      if (member is FunctionDeclaration) {
        outMap[member.name.lexeme] = member;
      }
    }
    return outMap;
  }

  Map<String, MethodDeclaration> _indexStaticMethods() {
    final Map<String, MethodDeclaration> outMap = <String, MethodDeclaration>{};
    final CompilationUnit? u = unit;
    if (u == null) return outMap;
    for (final CompilationUnitMember member in u.declarations) {
      if (member is ClassDeclaration) {
        final String className = member.namePart.typeName.lexeme;
        for (final ClassMember bodyMember in member.body.childEntities.whereType<ClassMember>()) {
          if (bodyMember is MethodDeclaration && bodyMember.isStatic) {
            outMap['$className.${bodyMember.name.lexeme}'] = bodyMember;
          }
        }
      }
    }
    return outMap;
  }

  Map<String, Expression> _indexTopLevelVars() {
    final Map<String, Expression> outMap = <String, Expression>{};
    final CompilationUnit? u = unit;
    if (u == null) return outMap;
    for (final CompilationUnitMember member in u.declarations) {
      if (member is TopLevelVariableDeclaration) {
        for (final VariableDeclaration variable in member.variables.variables) {
          if ((variable.isConst || variable.isFinal) && variable.initializer != null) {
            outMap[variable.name.lexeme] = variable.initializer!;
          }
        }
      } else if (member is ClassDeclaration) {
        final String className = member.namePart.typeName.lexeme;
        for (final ClassMember bodyMember in member.body.childEntities.whereType<ClassMember>()) {
          if (bodyMember is FieldDeclaration && bodyMember.isStatic) {
            for (final VariableDeclaration variable in bodyMember.fields.variables) {
              if ((variable.isConst || variable.isFinal) && variable.initializer != null) {
                outMap['$className.${variable.name.lexeme}'] = variable.initializer!;
              }
            }
          }
        }
      }
    }
    return outMap;
  }

  /// Collects the tokens the construction [node] declares.
  void extract(InstanceCreationExpression node) {
    registry.tokensOf(context, node).forEach(_record);

    // If this is a MaterialApp/CupertinoApp construction, also inspect `theme:` and `darkTheme:` slots
    // for bounded theme helper expressions (`AppTheme.light()`, `dark()`, `copyWith(...)`, locals).
    final String ctorType = node.constructorName.type.name.lexeme;
    if (ctorType == 'MaterialApp' || ctorType == 'CupertinoApp') {
      for (final Argument arg in node.argumentList.arguments) {
        if (arg is! NamedArgument) continue;
        final String name = arg.name.lexeme;
        if (name == 'theme') {
          extractThemeSlot(arg.argumentExpression, isDark: false);
        } else if (name == 'darkTheme') {
          extractThemeSlot(arg.argumentExpression, isDark: true);
        }
      }
    }
  }

  /// Resolves a theme expression passed to `MaterialApp.theme:` or `MaterialApp.darkTheme:` using
  /// bounded static evaluation (no general Dart execution).
  ///
  /// Direct `ThemeData(...)` / `ColorScheme(...)` constructions are already extracted by [extract];
  /// this method handles helper calls, `.copyWith(...)` chains, and local/static variable references,
  /// plus ensures `darkTheme:` propagates `isDark: true` even when the helper omits `brightness:`.
  void extractThemeSlot(Expression rawExpr, {required bool isDark}) {
    final Expression expr = _unwrap(rawExpr);
    // Direct inline `theme:` is already handled by `registry.tokensOf` — unless it carries `extensions:`.
    if (expr is InstanceCreationExpression) {
      final String type = expr.constructorName.type.name.lexeme;
      final bool hasExtensions = _hasNamedArg(expr, 'extensions');
      if (!hasExtensions && type == 'ThemeData' && !isDark) {
        return;
      }
      if (!hasExtensions && type == 'ThemeData' && isDark && _hasNamedArg(expr, MaterialCatalog.brightnessProp)) {
        return;
      }
    }

    final _ResolvedTheme? resolved = _resolveThemeExpr(
      expr,
      defaultIsDark: isDark,
      depth: 0,
      active: <String>{},
      locals: <String, Object?>{},
      enclosingClass: null,
    );
    if (resolved == null) return;

    final bool effectiveDark = resolved.hasExplicitBrightness ? resolved.isDark : isDark;
    for (final _ResolvedToken token in resolved.tokens.values) {
      if (token.fromExtension && token.name.startsWith('ext.')) {
        final List<String> parts = token.name.split('.');
        if (parts.length >= 3) {
          _registeredExtensions.add(parts[1]);
        }
      }
      _record(
        TokenDeclaration(
          group: token.group,
          name: token.name,
          value: token.value,
          at: token.at,
          isDark: effectiveDark,
          role: token.role,
        ),
      );
    }
  }

  /// Inspects method invocations for `Theme.of(context).extension<T>()` lookups and `lerp(...)` calls.
  void inspectMethodInvocation(MethodInvocation node) {
    final String methodName = node.methodName.name;
    if (methodName == 'extension') {
      final Expression? target = node.target;
      if (target is MethodInvocation &&
          target.methodName.name == 'of' &&
          target.target is SimpleIdentifier &&
          (target.target! as SimpleIdentifier).name == 'Theme') {
        final TypeArgumentList? typeArgs = node.typeArguments;
        if (typeArgs != null && typeArgs.arguments.length == 1) {
          final String typeName = typeArgs.arguments.first.type?.getDisplayString() ??
              typeArgs.arguments.first.toSource();
          final String bare = typeName.replaceAll('?', '');
          _extensionLookups.add((typeName: bare, at: node));
        }
      }
      return;
    }

    if (methodName == 'lerp' && node.target != null) {
      final String targetSrc = node.target!.toSource();
      if (_registeredExtensions.contains(targetSrc)) {
        out.report(
          Codes.unsupportedSyntax,
          '`ThemeExtension.lerp(...)` on `$targetSrc` requires runtime interpolation and is not supported.',
          node,
        );
        return;
      }
      final String? targetType = node.target!.staticType?.getDisplayString().replaceAll('?', '');
      if (targetType != null && _isThemeExtensionClass(targetType)) {
        out.report(
          Codes.unsupportedSyntax,
          '`ThemeExtension.lerp(...)` on `$targetType` requires runtime interpolation and is not supported.',
          node,
        );
      }
    }
  }

  bool _isThemeExtensionClass(String className) {
    final ClassDeclaration? decl = _classes[className];
    if (decl == null) return false;
    final ExtendsClause? ext = decl.extendsClause;
    if (ext == null) return false;
    return ext.superclass.name.lexeme == 'ThemeExtension';
  }

  bool _extractExtensionsList(
    Expression rawExpr, {
    required Map<String, _ResolvedToken> into,
    required Map<String, Object?> locals,
  }) {
    final Expression expr = _unwrap(rawExpr);
    if (expr is! ListLiteral) {
      out.report(
        Codes.unsupportedSyntax,
        '`ThemeData.extensions` must be a static list literal of `ThemeExtension` instances; '
        'got `${expr.toSource()}`.',
        expr,
      );
      return false;
    }

    final Set<String> seenTypes = <String>{};
    for (final CollectionElement element in expr.elements) {
      if (element is! Expression) {
        out.report(
          Codes.unsupportedSyntax,
          'Unsupported collection element `${element.toSource()}` in `ThemeData.extensions`.',
          element,
        );
        return false;
      }
      final Expression item = _unwrap(element);
      if (item is! InstanceCreationExpression) {
        out.report(
          Codes.unsupportedSyntax,
          'Each entry in `ThemeData.extensions` must be a direct `ThemeExtension` construction; '
          'got `${item.toSource()}`.',
          item,
        );
        return false;
      }

      final String className = item.constructorName.type.name.lexeme;
      if (!_isThemeExtensionClass(className)) {
        out.report(
          Codes.unsupportedSyntax,
          '`$className` in `ThemeData.extensions` is not a concrete local `ThemeExtension<T>` subclass.',
          item,
        );
        return false;
      }

      if (!seenTypes.add(className)) {
        out.report(
          Codes.unsupportedSyntax,
          'Duplicate `ThemeExtension` registration for `$className` in `ThemeData.extensions`.',
          item,
        );
        return false;
      }

      for (final Argument arg in item.argumentList.arguments) {
        if (arg is! NamedArgument) {
          out.report(
            Codes.unsupportedSyntax,
            'Positional arguments are not supported for `ThemeExtension` `$className`. Use named fields.',
            arg,
          );
          return false;
        }
        final String fieldName = arg.name.lexeme;
        final ({String group, Object value})? fieldVal = _evalExtensionField(arg.argumentExpression, locals);
        if (fieldVal == null) {
          out.report(
            Codes.unsupportedSyntax,
            'Unsupported or non-constant field `$className.$fieldName` (`${arg.argumentExpression.toSource()}`) '
            'in `ThemeExtension`. Supported field types: `Color`, `double`, `int`, `String`.',
            arg,
          );
          return false;
        }
        final String tokenName = 'ext.$className.$fieldName';
        into['${fieldVal.group}.$tokenName'] = _ResolvedToken(
          group: fieldVal.group,
          name: tokenName,
          value: fieldVal.value,
          at: arg,
          fromExtension: true,
        );
      }
    }
    return true;
  }

  ({String group, Object value})? _evalExtensionField(
    Expression rawExpr,
    Map<String, Object?> locals,
  ) {
    final Expression expr = _unwrap(rawExpr);
    final int? colour = _colourOf(expr, locals);
    if (colour != null) return (group: 'color', value: argbHex(colour));

    if (expr is SimpleIdentifier && locals.containsKey(expr.name)) {
      final Object? bound = locals[expr.name];
      if (bound is double) return (group: 'space', value: bound);
      if (bound is int) return (group: 'space', value: bound);
      if (bound is String) return (group: 'typography', value: bound);
    }

    if (expr is DoubleLiteral) return (group: 'space', value: expr.value);
    if (expr is IntegerLiteral) {
      final int? intVal = expr.value;
      if (intVal != null) return (group: 'space', value: intVal);
    }
    if (expr is StringLiteral && expr.stringValue != null) {
      return (group: 'typography', value: expr.stringValue!);
    }

    final DartObject? constVal = expr.computeConstantValue()?.value;
    if (constVal != null) {
      if (constVal.toDoubleValue() != null) return (group: 'space', value: constVal.toDoubleValue()!);
      if (constVal.toIntValue() != null) return (group: 'space', value: constVal.toIntValue()!);
      if (constVal.toStringValue() != null) return (group: 'typography', value: constVal.toStringValue()!);
    }

    return null;
  }

  void _record(TokenDeclaration token) {
    final _Token merged = _tokens.putIfAbsent(
      '${token.group}.${token.name}',
      () => _Token(token),
    );
    if (token.isDark) {
      merged.dark = token.value;
    } else {
      merged.light = token.value;
    }
  }

  Expression _unwrap(Expression expr) {
    Expression current = expr;
    while (current is ParenthesizedExpression) {
      current = current.expression;
    }
    return current;
  }

  bool _hasNamedArg(InstanceCreationExpression node, String name) {
    for (final Argument arg in node.argumentList.arguments) {
      if (arg is NamedArgument && arg.name.lexeme == name) return true;
    }
    return false;
  }

  _ResolvedTheme? _resolveThemeExpr(
    Expression rawExpr, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> locals,
    required String? enclosingClass,
  }) {
    final Expression expr = _unwrap(rawExpr);

    if (depth > maxThemeHelperDepth) {
      out.report(
        Codes.unsupportedSyntax,
        'Theme helper nesting exceeded maximum supported depth ($maxThemeHelperDepth) at '
        '`${expr.toSource()}`.',
        expr,
      );
      return null;
    }

    if (expr is ConditionalExpression) {
      out.report(
        Codes.unsupportedSyntax,
        'Conditional theme expression `${expr.toSource()}` cannot be resolved statically. '
        'Use a constant `ThemeData` / `ColorScheme` or an unconditional helper.',
        expr,
      );
      return null;
    }

    if (expr is InstanceCreationExpression) {
      return _resolveThemeCreation(
        expr,
        defaultIsDark: defaultIsDark,
        depth: depth,
        active: active,
        locals: locals,
        enclosingClass: enclosingClass,
      );
    }

    if (expr is SimpleIdentifier) {
      final String name = expr.name;
      if (locals.containsKey(name)) {
        final Object? bound = locals[name];
        if (bound is _ResolvedTheme) return bound.copy();
        out.report(
          Codes.unsupportedSyntax,
          'Theme local `$name` is not a statically resolvable `ThemeData` or `ColorScheme`.',
          expr,
        );
        return null;
      }
      final Expression? init = _topLevelVars[name];
      if (init != null) {
        if (!active.add('var:$name')) {
          out.report(
            Codes.unsupportedSyntax,
            'Cyclic theme definition detected while resolving `$name`.',
            expr,
          );
          return null;
        }
        try {
          return _resolveThemeExpr(
            init,
            defaultIsDark: defaultIsDark,
            depth: depth + 1,
            active: active,
            locals: <String, Object?>{},
            enclosingClass: enclosingClass,
          );
        } finally {
          active.remove('var:$name');
        }
      }
      out.report(
        Codes.unsupportedSyntax,
        'Theme reference `$name` could not be resolved statically.',
        expr,
      );
      return null;
    }

    if (expr is PrefixedIdentifier) {
      final String key = '${expr.prefix.name}.${expr.identifier.name}';
      final Expression? init = _topLevelVars[key];
      if (init != null) {
        if (!active.add('var:$key')) {
          out.report(
            Codes.unsupportedSyntax,
            'Cyclic theme definition detected while resolving `$key`.',
            expr,
          );
          return null;
        }
        try {
          return _resolveThemeExpr(
            init,
            defaultIsDark: defaultIsDark,
            depth: depth + 1,
            active: active,
            locals: <String, Object?>{},
            enclosingClass: expr.prefix.name,
          );
        } finally {
          active.remove('var:$key');
        }
      }
      out.report(
        Codes.unsupportedSyntax,
        'Theme reference `$key` could not be resolved statically in this compilation unit.',
        expr,
      );
      return null;
    }

    if (expr is MethodInvocation) {
      return _resolveMethodInvocation(
        expr,
        defaultIsDark: defaultIsDark,
        depth: depth,
        active: active,
        locals: locals,
        enclosingClass: enclosingClass,
      );
    }

    out.report(
      Codes.unsupportedSyntax,
      'Unsupported theme expression `${expr.toSource()}`. Only static `ThemeData`, `ColorScheme`, '
      '`ColorScheme.fromSeed`, `.copyWith(...)`, and bounded helper calls are supported.',
      expr,
    );
    return null;
  }

  _ResolvedTheme? _resolveMethodInvocation(
    MethodInvocation node, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> locals,
    required String? enclosingClass,
  }) {
    final String methodName = node.methodName.name;
    final Expression? target = node.target;

    // Case 1: `.copyWith(...)` chained on a ThemeData or ColorScheme expression.
    if (methodName == 'copyWith' && target != null) {
      final _ResolvedTheme? base = _resolveThemeExpr(
        target,
        defaultIsDark: defaultIsDark,
        depth: depth,
        active: active,
        locals: locals,
        enclosingClass: enclosingClass,
      );
      if (base == null) return null;
      return _applyCopyWith(
        base,
        node.argumentList,
        defaultIsDark: defaultIsDark,
        depth: depth,
        active: active,
        locals: locals,
        enclosingClass: enclosingClass,
      );
    }

    // Case 2: Static helper method `AppTheme.light()` / `AppTheme.dark()` / `AppTheme.createTheme()`.
    if (target is SimpleIdentifier) {
      final String key = '${target.name}.$methodName';
      final MethodDeclaration? method = _staticMethods[key];
      if (method != null) {
        return _resolveHelperBody(
          key: 'fn:$key',
          at: node,
          parameters: method.parameters,
          body: method.body,
          callArgs: node.argumentList,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          callerLocals: locals,
          enclosingClass: target.name,
        );
      }
      // Could be a method call on a local variable holding a ThemeData/ColorScheme — unsupported.
      out.report(
        Codes.unsupportedSyntax,
        'Theme helper `$key(...)` could not be resolved in this compilation unit.',
        node,
      );
      return null;
    }

    // Case 3: Unqualified sibling static method (`light()` inside `AppTheme`) or top-level function.
    if (target == null) {
      if (enclosingClass != null) {
        final String siblingKey = '$enclosingClass.$methodName';
        final MethodDeclaration? sibling = _staticMethods[siblingKey];
        if (sibling != null) {
          return _resolveHelperBody(
            key: 'fn:$siblingKey',
            at: node,
            parameters: sibling.parameters,
            body: sibling.body,
            callArgs: node.argumentList,
            defaultIsDark: defaultIsDark,
            depth: depth,
            active: active,
            callerLocals: locals,
            enclosingClass: enclosingClass,
          );
        }
      }
      final FunctionDeclaration? fn = _topLevelFunctions[methodName];
      if (fn != null) {
        return _resolveHelperBody(
          key: 'fn:$methodName',
          at: node,
          parameters: fn.functionExpression.parameters,
          body: fn.functionExpression.body,
          callArgs: node.argumentList,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          callerLocals: locals,
          enclosingClass: null,
        );
      }
      out.report(
        Codes.unsupportedSyntax,
        'Theme helper `$methodName(...)` could not be resolved in this compilation unit.',
        node,
      );
      return null;
    }

    out.report(
      Codes.unsupportedSyntax,
      'Unsupported theme method invocation `${node.toSource()}`.',
      node,
    );
    return null;
  }

  _ResolvedTheme? _resolveHelperBody({
    required String key,
    required AstNode at,
    required FormalParameterList? parameters,
    required FunctionBody body,
    required ArgumentList callArgs,
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> callerLocals,
    required String? enclosingClass,
  }) {
    if (body.isAsynchronous || body.isGenerator) {
      out.report(
        Codes.unsupportedSyntax,
        'Async or generator theme helper `${key.substring(3)}` is not supported.',
        at,
      );
      return null;
    }

    if (!active.add(key)) {
      out.report(
        Codes.unsupportedSyntax,
        'Cyclic theme helper call detected involving `${key.substring(3)}`.',
        at,
      );
      return null;
    }

    try {
      final Map<String, Object?>? fnLocals = _bindArguments(
        parameters,
        callArgs,
        callerLocals,
        defaultIsDark: defaultIsDark,
        depth: depth + 1,
        active: active,
        enclosingClass: enclosingClass,
      );
      if (fnLocals == null) return null;

      if (body is ExpressionFunctionBody) {
        return _resolveThemeExpr(
          body.expression,
          defaultIsDark: defaultIsDark,
          depth: depth + 1,
          active: active,
          locals: fnLocals,
          enclosingClass: enclosingClass,
        );
      }

      if (body is BlockFunctionBody) {
        for (final Statement stmt in body.block.statements) {
          if (stmt is VariableDeclarationStatement) {
            final VariableDeclarationList decls = stmt.variables;
            if (!decls.isConst && !decls.isFinal) {
              out.report(
                Codes.unsupportedSyntax,
                'Mutable local variable in theme helper `${key.substring(3)}` is not supported; '
                'use `final` or `const`.',
                stmt,
              );
              return null;
            }
            for (final VariableDeclaration v in decls.variables) {
              final Expression? init = v.initializer;
              if (init == null) {
                out.report(
                  Codes.unsupportedSyntax,
                  'Uninitialized local `${v.name.lexeme}` in theme helper `${key.substring(3)}` '
                  'is not supported.',
                  v,
                );
                return null;
              }
              final Object? evaluated = _evalScalarOrTheme(
                init,
                defaultIsDark: defaultIsDark,
                depth: depth + 1,
                active: active,
                locals: fnLocals,
                enclosingClass: enclosingClass,
              );
              if (evaluated == _evalFailed) return null;
              fnLocals[v.name.lexeme] = evaluated;
            }
            continue;
          }

          if (stmt is ReturnStatement) {
            final Expression? ret = stmt.expression;
            if (ret == null) {
              out.report(
                Codes.unsupportedSyntax,
                'Empty return statement in theme helper `${key.substring(3)}` is not supported.',
                stmt,
              );
              return null;
            }
            return _resolveThemeExpr(
              ret,
              defaultIsDark: defaultIsDark,
              depth: depth + 1,
              active: active,
              locals: fnLocals,
              enclosingClass: enclosingClass,
            );
          }

          out.report(
            Codes.unsupportedSyntax,
            'Unsupported statement `${stmt.toSource()}` in theme helper `${key.substring(3)}`. '
            'Only `final`/`const` locals followed by a single `return` are supported.',
            stmt,
          );
          return null;
        }
      }

      out.report(
        Codes.unsupportedSyntax,
        'Theme helper `${key.substring(3)}` has no supported return expression.',
        at,
      );
      return null;
    } finally {
      active.remove(key);
    }
  }

  Map<String, Object?>? _bindArguments(
    FormalParameterList? params,
    ArgumentList callArgs,
    Map<String, Object?> callerLocals, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required String? enclosingClass,
  }) {
    final Map<String, Object?> bound = <String, Object?>{};
    if (params == null) return bound;

    final List<FormalParameter> positional = <FormalParameter>[];
    final Map<String, FormalParameter> named = <String, FormalParameter>{};
    for (final FormalParameter p in params.parameters) {
      if (p.isNamed) {
        final String? name = p.name?.lexeme;
        if (name != null) named[name] = p;
      } else {
        positional.add(p);
      }
    }

    int posIndex = 0;
    for (final Argument arg in callArgs.arguments) {
      if (arg is NamedArgument) {
        final String name = arg.name.lexeme;
        final Object? val = _evalScalarOrTheme(
          arg.argumentExpression,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          locals: callerLocals,
          enclosingClass: enclosingClass,
        );
        if (val == _evalFailed) return null;
        bound[name] = val;
      } else {
        if (posIndex >= positional.length) return null;
        final String? name = positional[posIndex++].name?.lexeme;
        if (name == null) return null;
        final Object? val = _evalScalarOrTheme(
          arg.argumentExpression,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          locals: callerLocals,
          enclosingClass: enclosingClass,
        );
        if (val == _evalFailed) return null;
        bound[name] = val;
      }
    }

    // Populate defaults for omitted parameters where statically available.
    for (final FormalParameter p in params.parameters) {
      final String? name = p.name?.lexeme;
      if (name == null || bound.containsKey(name)) continue;
      if (p.defaultClause case final FormalParameterDefaultClause clause) {
        final Object? val = _evalScalarOrTheme(
          clause.value,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          locals: bound,
          enclosingClass: enclosingClass,
        );
        if (val == _evalFailed) return null;
        bound[name] = val;
      }
    }
    return bound;
  }

  static const Object _evalFailed = Object();

  Object? _evalScalarOrTheme(
    Expression rawExpr, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> locals,
    required String? enclosingClass,
  }) {
    final Expression expr = _unwrap(rawExpr);

    if (expr is SimpleIdentifier && locals.containsKey(expr.name)) {
      return locals[expr.name];
    }

    final int? colour = _colourOf(expr, locals);
    if (colour != null) return _ColorValue(colour);

    final bool? brightness = _brightnessOf(expr, locals);
    if (brightness != null) return _BrightnessValue(isDark: brightness);

    if (expr is BooleanLiteral) return expr.value;
    if (expr is DoubleLiteral) return expr.value;
    if (expr is IntegerLiteral) return expr.value;

    final DartObject? constVal = expr.computeConstantValue()?.value;
    if (constVal != null) {
      if (constVal.toBoolValue() != null) return constVal.toBoolValue();
      if (constVal.toDoubleValue() != null) return constVal.toDoubleValue();
      if (constVal.toIntValue() != null) return constVal.toIntValue();
    }

    if (expr is InstanceCreationExpression) {
      final String type = expr.constructorName.type.name.lexeme;
      if (type == 'ThemeData' || type == 'ColorScheme') {
        final _ResolvedTheme? theme = _resolveThemeCreation(
          expr,
          defaultIsDark: defaultIsDark,
          depth: depth,
          active: active,
          locals: locals,
          enclosingClass: enclosingClass,
        );
        return theme ?? _evalFailed;
      }
    }

    if (expr is MethodInvocation || expr is PrefixedIdentifier || expr is SimpleIdentifier) {
      final _ResolvedTheme? theme = _resolveThemeExpr(
        expr,
        defaultIsDark: defaultIsDark,
        depth: depth,
        active: active,
        locals: locals,
        enclosingClass: enclosingClass,
      );
      return theme ?? _evalFailed;
    }

    out.report(
      Codes.unsupportedSyntax,
      'Unsupported expression `${expr.toSource()}` in theme helper.',
      expr,
    );
    return _evalFailed;
  }

  _ResolvedTheme? _resolveThemeCreation(
    InstanceCreationExpression node, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> locals,
    required String? enclosingClass,
  }) {
    final String type = node.constructorName.type.name.lexeme;
    final String? ctor = node.constructorName.name?.name;
    if (type != 'ThemeData' && type != 'ColorScheme') {
      out.report(
        Codes.unsupportedSyntax,
        'Unsupported theme constructor `$type` in theme helper.',
        node,
      );
      return null;
    }

    bool isDark = defaultIsDark;
    bool hasExplicitBrightness = false;
    bool useMaterial3 = true;
    bool hasExplicitColorScheme = false;
    bool hasExplicitColorSchemeSeed = false;
    final Map<String, _ResolvedToken> tokens = <String, _ResolvedToken>{};

    // Pass 1: brightness & useMaterial3.
    for (final Argument arg in node.argumentList.arguments) {
      if (arg is! NamedArgument) continue;
      final String name = arg.name.lexeme;
      if (name == MaterialCatalog.brightnessProp) {
        final bool? b = _brightnessOf(arg.argumentExpression, locals);
        if (b != null) {
          isDark = b;
          hasExplicitBrightness = true;
        }
      } else if (name == MaterialCatalog.useMaterial3Prop) {
        final Expression e = _unwrap(arg.argumentExpression);
        if (e is BooleanLiteral) {
          useMaterial3 = e.value;
        } else if (e is SimpleIdentifier && locals[e.name] is bool) {
          useMaterial3 = locals[e.name]! as bool;
        }
      }
    }

    // `ColorScheme.fromSeed(...)`
    if (type == 'ColorScheme' && ctor == MaterialCatalog.seedConstructor) {
      for (final Argument arg in node.argumentList.arguments) {
        if (arg is! NamedArgument) continue;
        final String name = arg.name.lexeme;
        final Expression expr = arg.argumentExpression;
        if (name == MaterialCatalog.brightnessProp) continue;

        final bool isSeed = name == MaterialCatalog.seedProp;
        final int? colour = _colourOf(expr, locals);
        if (isSeed && colour == null) {
          out.report(
            Codes.unsupportedSyntax,
            'No palette is derived from this `ColorScheme.fromSeed`: `seedColor:` is not a '
            'compile-time colour.',
            arg,
          );
          return null;
        }
        if (!isSeed && MaterialCatalog.material3BaselineLight.containsKey(name) && colour == null) {
          out.report(
            Codes.unsupportedSyntax,
            'No palette is derived from this `ColorScheme.fromSeed`: `$name:` is not a '
            'compile-time colour.',
            arg,
          );
          return null;
        }
        if (name == 'dynamicSchemeVariant' && !expr.toSource().endsWith('.tonalSpot')) {
          out.report(
            Codes.unsupportedSyntax,
            'No palette is derived from this `ColorScheme.fromSeed`: only the default `tonalSpot` '
            'scheme variant is derived.',
            arg,
          );
          return null;
        }
        if (name == 'contrastLevel') {
          final DartObject? level = expr.computeConstantValue()?.value;
          if ((level?.toDoubleValue() ?? level?.toIntValue()) != 0) {
            out.report(
              Codes.unsupportedSyntax,
              'No palette is derived from this `ColorScheme.fromSeed`: only the default contrast '
              'level is derived.',
              arg,
            );
            return null;
          }
        }
        if (colour == null || (!isSeed && !MaterialCatalog.material3BaselineLight.containsKey(name))) {
          continue;
        }
        final String tokName = isSeed ? 'seed' : name;
        tokens['color.$tokName'] = _ResolvedToken(
          group: 'color',
          name: tokName,
          value: argbHex(colour),
          at: isSeed ? expr : arg,
          role: isSeed ? null : name,
          fromScheme: true,
        );
      }
      if (!tokens.containsKey('color.seed')) return null;
      return _ResolvedTheme(
        type: 'ColorScheme',
        isDark: isDark,
        hasExplicitBrightness: hasExplicitBrightness,
        useMaterial3: true,
        hasExplicitColorScheme: false,
        hasExplicitColorSchemeSeed: false,
        tokens: tokens,
      );
    }

    // Regular `ThemeData(...)` or `ColorScheme(...)`.
    for (final Argument arg in node.argumentList.arguments) {
      if (arg is! NamedArgument) continue;
      final String name = arg.name.lexeme;
      final Expression expr = arg.argumentExpression;

      if (type == 'ThemeData' && name == MaterialCatalog.colorSchemeProp) {
        hasExplicitColorScheme = true;
        final _ResolvedTheme? scheme = _resolveThemeExpr(
          expr,
          defaultIsDark: isDark,
          depth: depth + 1,
          active: active,
          locals: locals,
          enclosingClass: enclosingClass,
        );
        if (scheme == null) return null;
        for (final MapEntry<String, _ResolvedToken> e in scheme.tokens.entries) {
          tokens[e.key] = _ResolvedToken(
            group: e.value.group,
            name: e.value.name,
            value: e.value.value,
            at: e.value.at,
            role: e.value.role,
            fromScheme: true,
          );
        }
        continue;
      }

      if (type == 'ThemeData' && name == 'extensions') {
        if (!_extractExtensionsList(expr, into: tokens, locals: locals)) {
          return null;
        }
        continue;
      }

      if (type == 'ColorScheme' && MaterialCatalog.nonRoleProps.contains(name)) {
        continue;
      }

      final int? colour = _colourOf(expr, locals);
      if (colour == null) continue;

      final bool isSeed = type == 'ThemeData' && name == MaterialCatalog.colorSchemeSeedProp;
      if (isSeed) hasExplicitColorSchemeSeed = true;
      final String tokName = isSeed ? 'seed' : name;
      tokens['color.$tokName'] = _ResolvedToken(
        group: 'color',
        name: tokName,
        value: argbHex(colour),
        at: arg,
        role: type == 'ColorScheme' ? name : null,
        fromScheme: type == 'ColorScheme' || isSeed,
      );
    }

    // Apply M3 baseline scheme when `ThemeData` omits both `colorScheme:` and `colorSchemeSeed:`.
    if (type == 'ThemeData' && !hasExplicitColorScheme && !hasExplicitColorSchemeSeed && useMaterial3) {
      final Map<String, String> baseline =
          isDark ? MaterialCatalog.material3BaselineDark : MaterialCatalog.material3BaselineLight;
      for (final MapEntry<String, String> role in baseline.entries) {
        tokens['color.${role.key}'] = _ResolvedToken(
          group: 'color',
          name: role.key,
          value: role.value,
          at: node,
          role: role.key,
          fromScheme: true,
        );
      }
    }

    return _ResolvedTheme(
      type: type,
      isDark: isDark,
      hasExplicitBrightness: hasExplicitBrightness,
      useMaterial3: useMaterial3,
      hasExplicitColorScheme: hasExplicitColorScheme,
      hasExplicitColorSchemeSeed: hasExplicitColorSchemeSeed,
      tokens: tokens,
    );
  }

  _ResolvedTheme? _applyCopyWith(
    _ResolvedTheme base,
    ArgumentList args, {
    required bool defaultIsDark,
    required int depth,
    required Set<String> active,
    required Map<String, Object?> locals,
    required String? enclosingClass,
  }) {
    final Map<String, _ResolvedToken> merged = Map<String, _ResolvedToken>.of(base.tokens);
    bool isDark = base.isDark;
    bool hasExplicitBrightness = base.hasExplicitBrightness;
    bool useMaterial3 = base.useMaterial3;
    bool hasExplicitColorScheme = base.hasExplicitColorScheme;
    bool hasExplicitColorSchemeSeed = base.hasExplicitColorSchemeSeed;

    for (final Argument arg in args.arguments) {
      if (arg is! NamedArgument) continue;
      final String name = arg.name.lexeme;
      final Expression expr = arg.argumentExpression;

      if (name == MaterialCatalog.brightnessProp) {
        final bool? b = _brightnessOf(expr, locals);
        if (b != null) {
          isDark = b;
          hasExplicitBrightness = true;
        }
        continue;
      }

      if (name == MaterialCatalog.useMaterial3Prop) {
        final Expression e = _unwrap(expr);
        if (e is BooleanLiteral) {
          useMaterial3 = e.value;
        }
        continue;
      }

      if (base.type == 'ThemeData' && name == MaterialCatalog.colorSchemeProp) {
        hasExplicitColorScheme = true;
        final _ResolvedTheme? scheme = _resolveThemeExpr(
          expr,
          defaultIsDark: isDark,
          depth: depth,
          active: active,
          locals: locals,
          enclosingClass: enclosingClass,
        );
        if (scheme == null) return null;
        merged.removeWhere((_, _ResolvedToken t) => t.fromScheme);
        for (final MapEntry<String, _ResolvedToken> e in scheme.tokens.entries) {
          merged[e.key] = _ResolvedToken(
            group: e.value.group,
            name: e.value.name,
            value: e.value.value,
            at: e.value.at,
            role: e.value.role,
            fromScheme: true,
          );
        }
        continue;
      }

      if (base.type == 'ThemeData' && name == 'extensions') {
        merged.removeWhere((_, _ResolvedToken t) => t.fromExtension);
        if (!_extractExtensionsList(expr, into: merged, locals: locals)) {
          return null;
        }
        continue;
      }

      if (base.type == 'ColorScheme' && MaterialCatalog.nonRoleProps.contains(name)) {
        continue;
      }

      final int? colour = _colourOf(expr, locals);
      if (colour == null) {
        out.report(
          Codes.unsupportedSyntax,
          'Unsupported argument `$name: ${expr.toSource()}` in `${base.type}.copyWith(...)`.',
          arg,
        );
        return null;
      }

      final bool isSeed = base.type == 'ThemeData' && name == MaterialCatalog.colorSchemeSeedProp;
      if (isSeed) hasExplicitColorSchemeSeed = true;
      final String tokName = isSeed ? 'seed' : name;
      merged['color.$tokName'] = _ResolvedToken(
        group: 'color',
        name: tokName,
        value: argbHex(colour),
        at: arg,
        role: base.type == 'ColorScheme' ? name : null,
        fromScheme: base.type == 'ColorScheme' || isSeed,
      );
    }

    return _ResolvedTheme(
      type: base.type,
      isDark: isDark,
      hasExplicitBrightness: hasExplicitBrightness,
      useMaterial3: useMaterial3,
      hasExplicitColorScheme: hasExplicitColorScheme,
      hasExplicitColorSchemeSeed: hasExplicitColorSchemeSeed,
      tokens: merged,
    );
  }

  int? _colourOf(Expression rawExpr, Map<String, Object?> locals) {
    final Expression expr = _unwrap(rawExpr);
    if (expr is SimpleIdentifier) {
      final Object? local = locals[expr.name];
      if (local is _ColorValue) return local.argb;
      final Expression? top = _topLevelVars[expr.name];
      if (top != null && top != expr) {
        final DartObject? v = top.computeConstantValue()?.value;
        if (v != null && isColourType(v.type)) return packedArgbOf(v);
      }
    }
    final DartObject? value = expr.computeConstantValue()?.value;
    if (value == null || !isColourType(value.type)) return null;
    return packedArgbOf(value);
  }

  bool? _brightnessOf(Expression rawExpr, Map<String, Object?> locals) {
    final Expression expr = _unwrap(rawExpr);
    if (expr is SimpleIdentifier && locals[expr.name] is _BrightnessValue) {
      return (locals[expr.name]! as _BrightnessValue).isDark;
    }
    final String src = expr.toSource();
    if (src == 'Brightness.dark' || src.endsWith('.dark')) return true;
    if (src == 'Brightness.light' || src.endsWith('.light')) return false;
    return null;
  }

  /// Registers a **literal** colour as a token, and returns the token's name.
  ///
  /// INV-20 (ADR-13) is unambiguous: *"every colour a mapped Material widget paints must resolve to an
  /// `app.Token`. Generated code and kit components contain no literal colour values."* A `Color(0xFF2196F3)`
  /// written at a call site is a colour a mapped widget paints, so it has to become a token — and this is the
  /// only place in the pipeline that *can* make one, because only the analyzer holds Dart's constant
  /// evaluator. By the time the compiler sees `Colors.white` it is a name with no value attached.
  ///
  /// The name is derived from the value, so it is deterministic and self-deduplicating: the same colour
  /// written in ten files is one token. It is also deliberately machine-looking — `colorFF2196F3` — because
  /// a hoisted literal is *not* a designed token, and giving it a friendly name would disguise a colour the
  /// author typed as one a designer chose.
  ///
  /// The three realms ADR-13 lists all benefit: a DTCG export, a Figma sync and every ui-realm kit now see
  /// every colour the application uses, rather than only the ones that happened to be in a `ThemeData`.
  String hoistColour(String hex, AstNode at) {
    final String name = 'color${hex.substring(1)}';
    // The light value is assigned rather than passed to the constructor, because `_Token` carries a *pair*
    // and `extract` fills whichever half a `ThemeData` declared. A hoisted literal has one value and it is
    // the light one: a colour written at a call site does not vary by brightness, which is exactly why
    // hoisting it into the palette is what makes it themeable at all.
    _tokens.putIfAbsent(
      'color.$name',
      () => _Token(
        TokenDeclaration(group: 'color', name: name, value: hex, at: at, isDark: false),
      ),
    ).light = hex;
    return name;
  }

  /// Emits the tokens collected, merged. Called once, after the file has been walked.
  void flush() {
    // Verify every `Theme.of(context).extension<T>()` lookup against registered extensions.
    for (final ({String typeName, AstNode at}) lookup in _extensionLookups) {
      if (!_registeredExtensions.contains(lookup.typeName)) {
        out.report(
          Codes.unsupportedSyntax,
          '`Theme.of(context).extension<${lookup.typeName}>()` references an unregistered '
          '`ThemeExtension` (`${lookup.typeName}`). Register it in `ThemeData.extensions`.',
          lookup.at,
        );
      }
    }

    // Sorted: two runs that discovered the tokens in different orders must emit the same bytes (D2).
    final List<String> keys = _tokens.keys.toList()..sort();

    for (final String key in keys) {
      final _Token token = _tokens[key]!;
      final TokenDeclaration declaration = token.declaration;

      if (token.light == null) {
        // `app.Token.light` is required, so a token stated only in the dark theme has no home. Using
        // the dark value as the light one would invent a colour the user never wrote (INV-4).
        out.report(
          Codes.unsupportedSyntax,
          'Design token `${declaration.name}` is declared only in the dark theme. app.Token requires '
          'a light value, so it cannot be represented.',
          declaration.at,
        );
        continue;
      }

      out.emit(
        RawNode(
          kind: 'app.Token',
          span: out.span(declaration.at),
          // Not file-scoped. A token is a property of the application, and the same token declared in
          // two files is one token.
          symbol: Symbols.token(declaration.group, declaration.name),
          fields: <String, RawValue>{
            'group': RawLiteral(declaration.group),
            'name': RawLiteral(declaration.name),
            if (declaration.role case final String role) 'role': RawLiteral(role),
            'light': RawLiteral(token.light),
            if (token.dark != null) 'dark': RawLiteral(token.dark),
          },
        ),
      );
    }
  }
}

final class _ColorValue {
  const _ColorValue(this.argb);
  final int argb;
}

final class _BrightnessValue {
  const _BrightnessValue({required this.isDark});
  final bool isDark;
}
