/// The `flutter_svg` package.
///
/// Layer: `session` (adapters).
///
/// Follows the ADR-18 `gap`/`cached_network_image` precedent: a single catalog JSON, this adapter, and one
/// line in `AdapterRegistry.production()`. Recognises `SvgPicture` by resolved library prefix
/// (`package:flutter_svg/`) rather than by bare class name.
library;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_context.dart';
import 'package:bridge_analyzer/src/session/adapters/adapter_result.dart';
import 'package:bridge_analyzer/src/session/adapters/widget/generated/flutter_svg_catalog.dart';

/// Understands the `flutter_svg` package's widgets.
final class FlutterSvgWidgetAdapter implements WidgetAdapter {
  /// Creates the adapter.
  const FlutterSvgWidgetAdapter();

  @override
  String get name => 'flutter_svg';

  @override
  int get priority => 32;

  @override
  Set<String> get packages => const <String>{FlutterSvgCatalog.library};

  @override
  Set<String> get symbols => const <String>{'SvgPicture'};

  @override
  Set<String> get annotations => const <String>{};

  @override
  WidgetRecognition recognise(AdapterContext context, DartType? type) {
    if (type is! InterfaceType) {
      return WidgetRecognition.none;
    }
    final String? name = type.element.name;
    if (name == null || !FlutterSvgCatalog.widgets.containsKey(name)) {
      return WidgetRecognition.none;
    }
    final String library = type.element.library.identifier;
    return library.startsWith(FlutterSvgCatalog.library)
        ? const WidgetRecognition(isWidget: true)
        : WidgetRecognition.none;
  }

  @override
  bool isSlot(String widget, String parameter) =>
      FlutterSvgCatalog.widgets[widget]?.slots.contains(parameter) ?? false;

  @override
  String? childrenPropOf(String widget) => FlutterSvgCatalog.widgets[widget]?.childrenProp;

  @override
  String? positionalPropOf(String widget, String? constructorName, int index) {
    final List<String>? names =
        FlutterSvgCatalog.widgets[widget]?.positionalProps[constructorName ?? ''];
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
  bool isFrameworkLibrary(String library) => library.startsWith(FlutterSvgCatalog.library);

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
