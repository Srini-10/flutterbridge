// GENERATED CODE — DO NOT EDIT.
//
// Generated from catalog/widgets/cached_network_image.json by tools/catalog-codegen.
//
// Framework metadata is authored **once** and generated into both language domains (ADR-18). To change
// what the compiler knows about a widget, change the JSON.

import type { BridgePlugin, WidgetCatalog, WidgetSpec } from '@flutterbridge/plugin-sdk';

const LIBRARY = "package:cached_network_image/";

const WIDGETS: readonly WidgetSpec[] = [
  { name: "CachedNetworkImage", library: LIBRARY },
];

/** The cached_network_image widget catalog. */
export const cached_network_imageCatalog: WidgetCatalog = {
  name: "cached_network_image",
  priority: 31,
  widgets: WIDGETS,
};

/** The plugin the compiler's host loads at runtime. */
export const cached_network_imageWidgets: BridgePlugin = {
  name: '@flutterbridge/widgets-cached_network_image',
  version: '0.0.0',
  widgets: cached_network_imageCatalog,
};

export default cached_network_imageWidgets;
