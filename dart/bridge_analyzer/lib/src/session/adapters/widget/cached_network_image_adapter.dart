/// The `cached_network_image` package.
///
/// Layer: `session` (adapters).
///
/// Follows the ADR-18 `gap` precedent: a single catalog JSON, this adapter, and one line in
/// `AdapterRegistry.production()`. Recognises `CachedNetworkImage` by resolved library prefix
/// (`package:cached_network_image/`) rather than by bare class name.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_context.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_result.dart';
import 'package:bridge_analyzer/src/session/adapters/widget/generated/cached_network_image_catalog.dart';

/// Understands the `cached_network_image` package's widgets.
final class CachedNetworkImageWidgetAdapter implements WidgetAdapter {
  /// Creates the adapter.
  const CachedNetworkImageWidgetAdapter();

  @override
  String get name => 'cached_network_image';

  @override
  int get priority => 31;

  @override
  Set<String> get packages => const <String>{CachedNetworkImageCatalog.library};

  @override
  Set<String> get symbols => const <String>{'CachedNetworkImage'};

  @override
  Set<String> get annotations => const <String>{};

  @override
  WidgetRecognition recognise(AdapterContext context, DartType? type) {
    if (type is! InterfaceType) {
      return WidgetRecognition.none;
    }
    final String? name = type.element.name;
    if (name == null || !CachedNetworkImageCatalog.widgets.containsKey(name)) {
      return WidgetRecognition.none;
    }
    final String library = type.element.library.identifier;
    return library.startsWith(CachedNetworkImageCatalog.library)
        ? const WidgetRecognition(isWidget: true)
        : WidgetRecognition.none;
  }

  @override
  bool isSlot(String widget, String parameter) =>
      CachedNetworkImageCatalog.widgets[widget]?.slots.contains(parameter) ?? false;

  @override
  String? childrenPropOf(String widget) => CachedNetworkImageCatalog.widgets[widget]?.childrenProp;

  @override
  String? positionalPropOf(String widget, String? constructorName, int index) {
    final List<String>? names =
        CachedNetworkImageCatalog.widgets[widget]?.positionalProps[constructorName ?? ''];
    if (names == null || index >= names.length) {
      return null;
    }
    return names[index];
  }

  @override
  (String builderProp, String? valueProp)? rebuildBuilderOf(String widget) => null;

  @override
  (String builderProp, String countProp)? lazyBuilderOf(String widget, String? constructorName) => null;

  @override
  List<String>? constValueFieldsOf(String typeName) => null;

  @override
  Map<String, String> get lifecycleMethods => const <String, String>{};

  @override
  bool isStateHolder(DartType? type) => false;

  @override
  bool isStoreBase(DartType? type) => false;

  @override
  bool isComponentBase(DartType? type) => false;

  @override
  bool isStateBase(DartType? type) => false;

  @override
  bool isFrameworkLibrary(String library) => library.startsWith(CachedNetworkImageCatalog.library);

  @override
  String? widgetOfState(DartType? type) => null;

  @override
  Map<String, Object?> semanticsOf(String widget, Map<String, Object?> constantArguments) =>
      const <String, Object?>{};

  @override
  FunctionExpression? unwrapStateBatch(MethodInvocation node) => null;

  @override
  bool isChangeNotification(MethodInvocation node) => false;

  @override
  bool isStoreLifecycleCall(MethodInvocation node) => false;

  @override
  bool isComponentPropsGetter(Expression node) => false;

  @override
  MountedKind? mountedIntrinsicOf(Expression node) => null;
}
