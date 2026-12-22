# FlutterBridge — handoff to the next coding agent (2026-12-17)

Read this, then `CLAUDE.md` (project rules; they apply to any agent), then
`docs/plan/completion-and-launch-plan.md` (root causes, task list, decisions).

## 1. The maintainer
- Not a programmer. Explain in plain words, give one recommendation, ask only for decisions that are theirs.
- Wants: a working Flutter → React/Next.js compiler and a popular open-source repo.
- Has other projects running on this machine. Stop only processes you started.

## 2. What the project is
Dart analyzer frontend (`dart/bridge_analyzer`) → UIR (`packages/uir`, schema-generated) → 11 normalizer
passes (`packages/compiler`) → React/Next.js generator (`packages/generators/react`) + runtime
(`packages/runtimes/react`). Widget metadata: `catalog/widgets/*.json` (single source; run `just codegen`).
Contract: **never invent**. What cannot be translated faithfully is refused by name, and a build with any
error writes nothing. Also deterministic output and a normalizer fixed point.

## 3. Hard rules (summary of CLAUDE.md)
- Architecture is frozen at Spec v2.0 + amendments. Interface changes need an ADR proving a contradiction.
- Deferred work is tagged `BRIDGE-STUB(M<n>): …`. Generated source is committed, never hand-edited.
- Never force-push or squash. Do not push unless the maintainer asks. Branch, then fast-forward `main`.
- Never depend on any particular application; fixes are general.
- Every semantic claim is checked against real Dart/Flutter (an "oracle"), with a test.

## 4. Commands
    just ci      # full local gate (installs, fetches Dart packages, builds, tests, lints)
    just e2e     # 109 browser tests; once: pnpm --filter @bridge/e2e exec playwright install chromium
    node packages/cli/bin/bridge.mjs build      # run inside a Flutter project
    node tools/taxonomy/taxonomy.mjs <app copy> --label X --out <path>   # errors by root cause
Toolchain: Node ≥20, pnpm 11.11.0, Flutter 3.47.0 (pinned in both workflows).

## 5. State
Done, on `main` (local only, not pushed):
- `just ci` passes from a clean clone. pnpm settings moved to `pnpm-workspace.yaml` (pnpm 11 ignores `.npmrc`).
- CI workflows moved to Flutter 3.47.0 (not yet run on GitHub); fixture lockfiles committed.
- ADR-0078: constant `colorSchemeSeed`/`fromSeed` derive the palette; separate dark seed honoured; roles
  written beside `fromSeed` win; unsupported variants are refused. Checked against Flutter (36 colour values).
- Branch `fix/task1-controls-and-wrappers` (local only, not pushed): fixed N7 single-slot wrapper flattening
  (`RepaintBoundary`, `Container`, `SizedBox`, `DecoratedBox`), added `IconButton.isSelected`/`selectedIcon`,
  `CheckboxListTile`, `SegmentedButton`/`ButtonSegment` (with `Set` `.first`/`.last`/`.single`/`.firstOrNull`/`.lastOrNull`
  and plain-enum `string` type resolution), and `InputChip` (plus `chipStyle` catalog-key fix). Checked against
- Branch `fix/task1-dialogs-focus-controllers` (local only, built atop `fix/task1-controls-and-wrappers`, not pushed):
  added `TextEditingController` (`text`, `clear`, `dispose`) and `FocusNode` (`hasFocus`, `requestFocus`, `unfocus`,
  `dispose`) SDK value types with strict member guards, fixed component prop interface type emission (`component.ts`),
  and implemented `Dialog`/`Dialog.fullscreen`, `Focus`, `FocusTraversalGroup`, and `MouseRegion` (refusing unmodeled
  `Focus.onKeyEvent`/`onKey`/`parentNode`, `FocusTraversalGroup.policy`/`onFocusNodeCreated`/`parentNode`, and
  `MouseRegion.cursor`/`hitTestBehavior`). Checked against real Flutter (`fixtures/apps/dialog_focus_controls`).
- Branch `fix/task1-menus-back-textstyle` (local only, built atop `fix/task1-dialogs-focus-controllers`, not pushed):
  added `DefaultTextStyle`, `BackButton` (calling custom `onPressed` or `router.pop()` when `canPop` via
  `useRouterOptional`), `DropdownMenu` + `DropdownMenuEntry` (with `enableFilter` and `TextEditingController`/
  `onSelected` wiring, refusing custom `filterCallback`/`searchCallback`/`decorationBuilder`), `dart:ui#TextAlign`
  in `SDK_VALUE_TYPES`, component `generalClasses` type resolution (fixing enhanced-enum signal/action types), and
  explicit list annotations on empty `logic.VarDecl` `[]` initializers (`TS7034`). Checked against real Flutter
  (`fixtures/apps/menus_back_textstyle`).
- Branch `fix/task1-radio-translation-clipboard` (local only, built atop `fix/task1-menus-back-textstyle`, not pushed):
  added `RadioGroup` + `RadioListTile` (updating `Radio` to read `RadioGroupContext` and support `enabled`/`T?`),
  `FractionalTranslation` (and `Offset.zero` + `dart:ui#Offset` in `SDK_VALUE_TYPES`), `Clipboard.setData` +
  `ClipboardData`, nullable plain-enum `.name` lowering, and fixed `widget_extractor.dart` so non-widget-typed
  parameters (such as `DropdownMenu.inputDecorationTheme`) stay in `props` instead of becoming slots. Checked
  against real Flutter (`fixtures/apps/radio_translation_clipboard`).
- Branch `fix/task1-popup-menu-anchor` (local only, built atop `fix/task1-radio-translation-clipboard`, not pushed):
  added `PopupMenuButton`, `PopupMenuItem`, `PopupMenuDivider`, `MenuAnchor`, `MenuItemButton`, `SubmenuButton`,
  and `MenuController` (`isOpen`, `open()`, `close()`), updated `_isWidgetBuilder` in `widget_extractor.dart` so
  widget-list builders like `PopupMenuButton.itemBuilder` extract item widgets as `logic.WidgetExpr`, and removed
  `PopupMenuButton` from `MISSING_CAPABILITIES`. Checked against real Flutter (`fixtures/apps/popup_menu_anchor`).
- Branch `fix/task1-search-anchor-controller` (local only, built atop `fix/task1-popup-menu-anchor`, not pushed):
  added `SearchAnchor`/`SearchAnchor.bar` (`isBar`), `SearchController` (`text`, `selection`, `value`, `isOpen`,
  `openView()`, `closeView([selectedText])`, `clear()`, `dispose()`), `TextSelection` + `TextEditingValue`,
  `ListTile.onTap`/`enabled`, `Iterable<Widget>`/`FutureOr` builder recognition in `widget_extractor.dart`, and
  `bind.Param` fallback to `scope.paramInScope(name)` in `component.ts`. Checked against real Flutter
  (`fixtures/apps/search_anchor_controller`).
- Branch `fix/task1-carousel-view` (local only, built atop `fix/task1-search-anchor-controller`, not pushed):
  added `CarouselView` (`itemExtent`, `shrinkExtent`, `itemSnapping`, `scrollDirection`, `reverse`, `onTap`,
  `padding`) and `BoxConstraints.tightFor`. Checked against real Flutter (`fixtures/apps/carousel_view`).
- Branch `fix/task2-override-system` (local only, built atop `fix/task1-carousel-view`, not pushed):
  implemented Task 2 (P1-1 through P1-4, Decision D2): `bridge/overrides/*.{ts,tsx}` discovery with
  `// @bridge-override <anchor>`, `GeneratorContext.overrides` in `@bridge/plugin-sdk`, component/element/
  declaration/`ui.OverrideRef`/`ui.Opaque`/`logic.OpaqueExpr` override resolution in `@bridge/gen-react`
  (stopping cascades by skipping overridden declarations), `bridge build --report`, and
  `bridge overrides scaffold`. Verified with generator build-proof (`override_system.test.ts`), CLI tests
  (`overrides.test.ts`), and `bridge generate --report` on `material_3_demo`.
- Branch `fix/task3-preview-mode` (local only, built atop `fix/task2-override-system`, not pushed):
  implemented Task 3 (Preview mode, Decision D3, `docs/adr/0079-preview-mode.md`): added `--preview` to
  `bridge build` and `bridge generate`, writing preview projects to `bridge-preview/` with striped
  `BridgePreviewPlaceholder` boxes (`"Not translated: <name> (BRG3xxx)"`) for refused UI nodes plus the
  override gap report, while keeping normal `bridge build` strict ("writes nothing on error"). Verified with
  `preview_placeholder.test.ts`, `preview_mode.test.ts`, and `bridge generate --preview` on `material_3_demo`.
- Branch `fix/task4-runtime-theme` (local only, built atop `fix/task3-preview-mode`, not pushed):
  implemented Task 4 (Run-time theme choice & theme helpers): added `Brightness`, `ThemeMode`, `Theme.of`,
  `ThemeData`, `ColorScheme`, `TextTheme`, `TextStyle` (`copyWith`, `TextTheme.apply(bodyColor:, displayColor:)`)
  in `@bridge/runtime-react`, hoisted `useTheme()` + `useSignal(_theme.brightness)` in `component.ts`,
  added `dart:ui#Brightness` to `SDK_VALUE_TYPES`, and removed `MaterialApp.themeMode` from
  `UNSUPPORTED_APP_ROOT_PARAMETERS`. Checked against real Flutter (`fixtures/apps/runtime_theme`).
- Branch `fix/task5-package-adapters` (local only, built atop `fix/task4-runtime-theme`, not pushed):
  implemented Task 5 (P2-3 package adapters): added browser-backed runtime adapters and generator mappings for
  `package:http` (`httpGet`/`httpPost`/`httpPut`/`httpPatch`/`httpDelete`, `HttpClient`, `HttpResponse`),
  `package:shared_preferences` (`SharedPreferences`), `package:url_launcher` (`launchUrl`, `canLaunchUrl`),
  `package:intl` (`DateFormat`, `NumberFormat`), and `package:provider` (`ChangeNotifier`,
  `ChangeNotifierProvider`, `Consumer`), and removed `http`, `shared_preferences`, and `url_launcher` from
  `UNSUPPORTED_PACKAGES`. Verified with `package_adapters.test.ts` and `package_adapters_build.test.ts`.
  117 widgets compile now.
- Branch `fix/task6-material-ui` (local only, built atop `fix/task5-package-adapters`, not pushed):
  implemented Task 6 (`package:material_ui` support, P0-5): added `extraLibraries: ["package:material_ui/"]`
  to `catalog/widgets/material.json`, extended `catalog-codegen`, `@bridge/plugin-sdk` (`WidgetSpec.libraries`),
  and `WidgetRegistry` to match both `package:flutter/` and `package:material_ui/`, updated `FlutterWidgetAdapter`,
  `MaterialRouteAdapter`, and `ExpressionExtractor` to use `MaterialCatalog.libraries`, and centralized
  `isFrameworkLibrary` in `@bridge/gen-react`. Verified against real `material_ui` `1.14.0` on Flutter `3.47.0`
  and with `catalog.test.ts`, `plugins.test.ts`, and `material_ui_build.test.ts`.
- Branch `fix/task1-slivers` (local only, built atop `fix/task6-material-ui`, not pushed):
  implemented Task 1 remainder (Slivers): added `SliverPadding` (`sliver` slot) and `SliverToBoxAdapter`
  (`child` slot) to `catalog/widgets/material.json`, added `CustomScrollView`, `SliverPadding`,
  `SliverToBoxAdapter`, and `SliverList` to `@bridge/runtime-react` and `WIDGET_MAP`, and removed them from
  `unsupported.ts`. Verified with `slivers.test.ts`, `slivers_build.test.ts`, and a real Flutter sliver probe.
  123 widgets compile now.
- Branch `fix/task1-sliver-grid-appbar` (local only, built atop `fix/task1-slivers`, not pushed):
  implemented `SliverGrid` and `SliverAppBar`: added `SliverGrid` (`childrenProp: "children"`) to
  `catalog/widgets/material.json`, added `SliverGrid` (`scroll.ts`) and `SliverAppBar` (`shell.ts`) to
  `@bridge/runtime-react`, mapped both in `WIDGET_MAP`, and removed them from `unsupported.ts`. Verified
  with `slivers.test.ts`, `slivers_build.test.ts`, and a real Flutter probe. 125 widgets compile now.
- Branch `feat/task7-rename-flutterbridge` (local only, built atop `fix/task1-sliver-grid-appbar`, not pushed):
  prepared Task 7 (`P0-3`, ADR-0080): renamed all `@bridge/*` packages to `@flutterbridge/*` across 364+
  tracked files, `pnpm-lock.yaml`, `release/` tarball references (`e2e/src/build-fixtures.mjs`), and docs.
  Verified with `just release-check && just e2e` (all 8 `@flutterbridge/*` tarballs packed and installed,
  Playwright E2E `109 passed`).
- Branch `feat/p2-3-modal-bottom-sheet-and-color` (local only, built atop `feat/p2-4-future-builder`, not pushed):
  implemented `P2-3` SDK gaps (`BottomSheet` / `showModalBottomSheet` and runtime `Color` operations):
  added `BottomSheet` (`child` slot) to `catalog/widgets/material.json`, `BottomSheet` (`dialog.ts`) and
  `Color` (`color.ts`, with `fromARGB`, `fromRGBO`, `alpha`/`red`/`green`/`blue`/`a`/`r`/`g`/`b`/`value`,
  `withAlpha`, `withOpacity`, `withValues`, `toCss`, `toString`) to `@flutterbridge/runtime-react`, mapped
  `BottomSheet` in `WIDGET_MAP`, removed `BottomSheet` from `unsupported.ts`, and added `dart:ui#Color`
  member lowering + `Object.hasOwn(spec.argMethods, method)` guard in `expression.ts`. Verified with
  `bottom_sheet_and_color.test.ts`, `bottom_sheet_and_color_build.test.ts`, a real Flutter probe, and
  `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-5-assets-copy` (local only, built atop `feat/p2-4-stream-builder`, not pushed):
  implemented `P2-5` (Flutter asset copying): added `parsePubspecAssets` and `copyFlutterAssets` in
  `packages/cli/src/internal/assets.ts` and called it from `generate()` (`project.ts`) to copy declared
  `flutter.assets` files and directories from `pubspec.yaml` into `<outDir>/public/assets/`. Verified with
  `packages/cli/tests/assets.test.ts` (`2 passed`) and `just ci`. 126 widgets compile now.
- Branch `feat/p2-9-layout-and-a11y-wrappers` (local only, built atop `feat/p2-5-assets-copy`, not pushed):
  implemented `P2-9` layout and accessibility wrappers: added `RepaintBoundary`, `MergeSemantics`,
  `Semantics`, `PopScope` (`basic.ts`, using `globalThis.window` so `@flutterbridge/runtime-react` stays free
  of DOM lib types), `ListBody`, and `OverflowBar` (`flex.ts`), mapped all six in `WIDGET_MAP`, and removed
  `RepaintBoundary` from `unsupported.ts`. Verified with `layout_and_a11y_wrappers.test.ts` (`2 passed`),
  `layout_and_a11y_wrappers_build.test.ts` (`1 passed`), and `just ci && just e2e` (`109 passed`).
  132 widgets compile now.
- **Published to npm (`v0.1.4` workflow, run `51080020016`)**:
  fixed the job-level `secrets.NPM_TOKEN` condition in `.github/workflows/release.yml` (`f548586`), fixed
  deeply nested JSON string construction in `packages/compiler/tests/identity_and_malformed.test.ts`
  (`cd6c3c0`), and aligned `repository.url` in all publishable `package.json` files to
  `https://github.com/Srini-10/flutterbridge.git` for Sigstore provenance (`1607678`). All 9 jobs in
  `release.yml` passed (Linux, macOS, Windows pipelines, byte-identical check, packaged install on all
  3 OSes, browser validation, and npm publish with provenance): `@flutterbridge/{cli,compiler,core,
  gen-react,plugin-sdk,runtime-react,uir,widgets-material}@0.1.0`.
- Branch `feat/snackbar-local-var` (merged to `main` `6b7e92f`):
  extended ADR-0030 so `final bar = SnackBar(...); ScaffoldMessenger.of(context).showSnackBar(bar);` works:
  added `recognizeSnackbarVariable` in `expression_extractor.dart` called from `_variable` in
  `statement_extractor.dart`, tracked `localSnackBars` across statements in `statement.ts` (omitting the
  unused `const bar = ...;` line), and resolved `logic.Ref` in `lowerShowSnackBar` (`expression.ts`).
  Updated the superseded G17 negative test in `extraction_test.dart` and verified with
  `snackbar_local_var_test.dart` (`1 passed`), `snackbar_local_var_build.test.ts` (`1 passed`), and
  `just ci && just e2e` (`707` Dart tests, `109` Playwright E2E tests passed).
- Branch `feat/p2-3-flutter-bloc` (local only, built atop `main` `f5729a6`, not pushed):
  implemented `P2-3` `flutter_bloc` / `bloc` package adapter: added `Cubit<State>`,
  `Bloc<Event, State>`, `BlocProvider`, `BlocBuilder`, and `BlocListener` in
  `packages/runtimes/react/src/internal/packages/flutter_bloc.ts` (backed by reactive signals),
  exported all five from `@flutterbridge/runtime-react`, registered `bloc`/`flutter_bloc` and
  `KIT_SUPERCLASS_MEMBERS` in `package_kit.ts`, mapped `BlocProvider`/`BlocBuilder`/`BlocListener`
  in `WIDGET_MAP`, and regenerated `docs/guide/supported-widgets.md` (`146 supported, 15
  recognised-only`). Verified with `flutter_bloc.test.ts` (`4 passed`), `flutter_bloc_build.test.ts`
  (`1 passed`), and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-3-google-fonts` (local only, built atop `main` `e819072`, not pushed):
  implemented `P2-3` `google_fonts` package adapter: added `fontFamily?: string` on `TextStyleOptions`
  and `TextStyle` (`theme_data.ts`, preserved in `copyWith`), added `GoogleFonts` (`google_fonts.ts`,
  `getFont` + `Proxy` converting camelCase font names to CSS families without injecting network requests),
  exported it from `@flutterbridge/runtime-react`, registered `google_fonts` in `package_kit.ts`, and
  lowered `GoogleFonts.<member>` refs in `expression.ts`. Verified with `google_fonts.test.ts`
  (`3 passed`), `google_fonts_build.test.ts` (`1 passed`), and `just ci && just e2e` (`109 passed`).
- Branch `fix/indexed-widget-expression` (local only, built atop `main` `4715bd7`, not pushed):
  allowed `IndexExpression` (`list[index]`) in `widget_extractor.dart` to extract via `_nodes` as `ui.Nodes`.
  Verified with `indexed_widget_expression_test.dart` (`1 passed`), `just ci && just e2e` (`109 passed`),
  and re-ran the `material_3_demo` viability test (**49 → 47 generator errors**, `0` normalizer errors,
  `1` analyzer warning left, `BRG3004`: **3 → 1**).
- Branch `fix/local-widget-helpers` (local only, built atop `main` `4f3ead8`, not pushed):
  supported local widget-returning helper functions inside `build()` by adding optional `localFunction`
  on `Binding` (`scope.dart`), letting non-async/non-generator/non-generic `FunctionDeclarationStatement`s
  pass through `_preludeShape` into `_structuredBody` (`component_extractor.dart`), and extending
  `_inlineHelper` (`widget_extractor.dart`) to inline `LocalFunctionElement` calls in their lexical
  declaration scope. Verified with `local_widget_helpers_test.dart` (`1 passed`), `just ci && just e2e`
  (`109 passed`), and re-ran the `material_3_demo` viability test (**52 → 49 generator errors**, `0`
  normalizer errors, `13` root causes; `BRG3004` dropped **11 → 3**).
- Branch `fix/sliver-fill-remaining` (local only, built atop `main` `a0da63a`, not pushed):
  added `SliverFillRemaining` (`child` slot in `catalog/widgets/material.json`, runtime component in
  `packages/runtimes/react/src/internal/widgets/scroll.ts`, export in `index.ts`, mapping in `WIDGET_MAP`),
  and regenerated catalogs and `docs/guide/supported-widgets.md` (`143 supported, 15 recognised-only`).
  Verified with `slivers.test.ts` (`1 passed`), `slivers_build.test.ts` (`1 passed`), `just ci && just e2e`
  (`109 passed`), and re-ran the `material_3_demo` viability test (**54 → 52 generator errors**, `0`
  normalizer errors, `13` root causes).
- Branch `feat/p2-9-table` (local only, built atop `feat/p2-9-transform`, not pushed):
  implemented `P2-9` `Table` and `TableRow` widgets: added `TableRow` (`childrenProp: "children"`) to
  `catalog/widgets/material.json`, added `Table` (`<table><tbody>`) and `TableRow` (`<tr><td>`) in
  `packages/runtimes/react/src/internal/widgets/flex.ts`, exported both from `@flutterbridge/runtime-react`,
  mapped both in `WIDGET_MAP`, and regenerated catalogs and `docs/guide/supported-widgets.md` (`142
  supported, 15 recognised-only`). Verified with `table.test.ts` (`1 passed`), `table_build.test.ts`
  (`1 passed`), and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-9-transform` (local only, built atop `feat/p2-3-flutter-svg`, not pushed):
  implemented `P2-9` `Transform` widget (`translate` / `rotate` / `scale`): added `Transform` and
  `TransformProps` in `packages/runtimes/react/src/internal/widgets/basic.ts` (mapping `offset`, `angle`,
  `scale`, `scaleX`, `scaleY` onto CSS `transform`), exported both from `@flutterbridge/runtime-react`,
  mapped `Transform` in `WIDGET_MAP`, removed `Transform` from `unsupported.ts`, and regenerated
  `docs/guide/supported-widgets.md` (`140 supported, 16 recognised-only`). Verified with
  `transform.test.ts` (`3 passed`), `transform_build.test.ts` (`1 passed`), and `just ci && just e2e`
  (`109 passed`).
- Branch `feat/p2-3-flutter-svg` (local only, built atop `feat/p2-3-cached-network-image`, not pushed):
  implemented `P2-3` `flutter_svg` package adapter following ADR-18 (`gap`/`cached_network_image` precedent):
  added `catalog/widgets/flutter_svg.json` (`asset` → `name`, `network` → `src`), generated
  `flutter_svg_catalog.dart` and `flutter_svg_catalog.ts`, added `FlutterSvgWidgetAdapter` and registered
  it in `AdapterRegistry.production()`, added `SvgPicture` (`image.ts`, delegating to `Image`), exported it
  from `@flutterbridge/runtime-react`, mapped it in `WIDGET_MAP` (`assetProps: ['name']`), removed it from
  `unsupported.ts`, and regenerated `docs/guide/supported-widgets.md` (`139 supported, 17 recognised-only`).
  Verified with `flutter_svg.test.ts` (`2 passed`), `flutter_svg_build.test.ts` (`1 passed`),
  `dart analyze --fatal-infos` (`No issues found!`), and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-3-cached-network-image` (local only, built atop `feat/p2-9-slivergap-multisliver`, not pushed):
  implemented `P2-3` `cached_network_image` package adapter following ADR-18 (`gap` precedent): added
  `catalog/widgets/cached_network_image.json`, fixed `snake_case` → `UpperCamelCase` in
  `tools/catalog-codegen/src/dart.ts` (`title()`), generated `cached_network_image_catalog.dart` and
  `cached_network_image_catalog.ts`, added `CachedNetworkImageWidgetAdapter` and registered it in
  `AdapterRegistry.production()`, added `CachedNetworkImage` (`image.ts`) backed by a native `<img>`,
  exported it from `@flutterbridge/runtime-react`, mapped it in `WIDGET_MAP`, removed it from
  `unsupported.ts`, and regenerated `docs/guide/supported-widgets.md` (`138 supported, 17 recognised-only`).
  Verified with `cached_network_image.test.ts` (`2 passed`), `cached_network_image_build.test.ts`
  (`1 passed`), `dart analyze --fatal-infos` (`No issues found!`), and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-9-slivergap-multisliver` (local only, built atop `feat/p2-9-buttonbar-toggle-fadein`, not pushed):
  implemented `P2-9` batch 3 widgets: added `SliverGap` (`gap.ts`, delegating to `Gap`) and
  `MultiSliver` (`scroll.ts`, vertical stretch flex group), exported both from `@flutterbridge/runtime-react`,
  mapped both in `WIDGET_MAP`, and regenerated `docs/guide/supported-widgets.md` (`137 supported, 17
  recognised-only`). Verified with `slivers.test.ts` (`1 passed`), `slivers_build.test.ts` (`1 passed`),
  and `just ci && just e2e` (`704` Dart tests, `109` Playwright E2E tests passed).
- Branch `feat/p2-9-buttonbar-toggle-fadein` (local only, built atop `main`, not pushed):
  implemented `P2-9` batch 2 widgets: added `ButtonBar` (`flex.ts`, delegating to `OverflowBar`),
  `ToggleButtons` (`selection.ts`, styled with catalog M3 roles), and `FadeInImage` (`image.ts`, stacked
  placeholder and image with CSS opacity fade via `resolveImage(...).src`), exported all three from
  `@flutterbridge/runtime-react`, mapped them in `WIDGET_MAP`, removed `ToggleButtons` and `FadeInImage`
  from `unsupported.ts`, and regenerated `docs/guide/supported-widgets.md` (`135 supported, 19
  recognised-only`). Verified with `buttonbar_toggle_fadein.test.ts` (`4 passed`),
  `buttonbar_toggle_fadein_build.test.ts` (`1 passed`), and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-7-router-matching-and-params` (local only, built atop `main`, not pushed):
  implemented `P2-7` runtime routing primitives: added `query` and `extra` fields on `Destination` and
  `RouteEntry`, `matchPath` (`PathMatch`), `goLocation`, `pushLocation`, `pushForResult<T>`, and
  `pop(result?)` in `packages/runtimes/react/src/internal/nav/router.ts`, exported `matchPath` from
  `@flutterbridge/runtime-react`, and registered `'matchPath'` in `GENERATED_NAMES` (`module.ts`). Verified
  with `packages/runtimes/react/tests/nav.test.ts` (`23 passed`) and `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-4-stream-builder` (local only, built atop `feat/p2-3-modal-bottom-sheet-and-color`, not pushed):
  implemented `P2-4` remainder (`StreamBuilder` & `Stream<T>`): added `StreamBuilder<T>` (`async.ts`)
  subscribing to `AsyncIterable<T>` via `for await`, mapped `dart:async` `Stream<T>` → `AsyncIterable<T>` in
  `types.ts`, added `paramTypes` to `EmitScope` (`childScope` in `component.ts`) and `isStreamAsyncSource`, and
  emitted `<StreamBuilder stream={...} builder={(snapshot) => ...} />` when `ui.Async`'s source is a `Stream`.
  Verified with `future_builder.test.ts` (`3 passed`), `stream_builder_build.test.ts` (`1 passed`), and
  `just ci && just e2e` (`109 passed`).
- Branch `feat/p2-4-future-builder` (local only, built atop `main`, not pushed):
  implemented `P2-4` (`FutureBuilder` support): added `_widgetBodyOfAsync` in `widget_extractor.dart` to extract
  `if (...) return ...; ... return ...;` builder chains into `ui.Cond`, updated `N4NormalizeAsyncUi` to accept
  conditional snapshot builders without `BRG2104`, added `ConnectionState`, `AsyncSnapshot<T>`, and
  `FutureBuilder<T>` in `@flutterbridge/runtime-react` (`async.ts`), added `AsyncSnapshot` member support in
  `expression.ts`, and emitted `<FutureBuilder future={...} builder={(snapshot) => ...} />` in `component.ts`.
  Verified with `future_builder.test.ts`, `future_builder_build.test.ts`, a real Flutter `FutureBuilder` probe,
  and `just ci && just e2e` (`109 passed`).

Not true yet, whatever the README implies:
- No large real app compiles. Two real apps: 346 and 4,489 generator errors (measured before ADR-0078).
- Nobody has confirmed that they want this tool.

## 6. Viability test (repeat after each task)
Sample: `material_3_demo` from github.com/flutter/samples at commit `0c5ca75d`, on a throwaway copy
outside this repo. Copy the sibling folder `analysis_defaults` too, delete the `resolution: workspace`
line from both `pubspec.yaml` files, `flutter pub get`, then run the taxonomy tool.
- The raw sample stops at one normalizer error (`BRG2305`, `useLightMode`). To see past it, pass `true`
  in place of `_useLightMode` in `lib/main.dart` → 321 generator errors.
- Also give both themes `colorSchemeSeed: const Color(0xFF6750A4)` → 149 errors (baseline) → 131 errors
  (`fix/task1-controls-and-wrappers`) → 128 errors (`fix/task1-dialogs-focus-controllers`) → 125 errors
  (`fix/task1-menus-back-textstyle`) → 117 errors (`fix/task1-radio-translation-clipboard`) → 113 errors
  (`fix/task1-popup-menu-anchor`) → 103 errors (`fix/task1-search-anchor-controller`) → 101 errors
  (`fix/task1-carousel-view`) → 57 errors, 13 root causes (`fix/task4-runtime-theme`: `Theme.of`,
  `Brightness`, `displayColor`, `MaterialApp.themeMode` cleared — 44 errors dropped) → 54 errors, 13 root
  causes (`feat/task7-rename-flutterbridge`, normalizer `0`, after `url_launcher` + slivers) → 52 errors,
  13 root causes (`fix/sliver-fill-remaining`, normalizer `0`, cleared 2 `SliverFillRemaining` `BRG3001`s)
  → 49 errors, 13 root causes (`fix/local-widget-helpers`, normalizer `0`, cleared all 8 local-helper
  `BRG3004`s) → **47 errors, 13 root causes** (`fix/indexed-widget-expression`, normalizer `0`, cleared
  both `buttonList[index]` and `labelList[index]` `BRG3004`s; `1` analyzer warning left).
  Continue only if counts fall without a similarly large set of new causes appearing.

## 7. Next tasks, in this order
1. **The rest of the 57** (ADR/schema-gated items): `CustomScrollView`/`SliverPadding`/`SliverToBoxAdapter`/`SliverList`
   (done on `fix/task1-slivers`), `SliverGrid`/`SliverAppBar` (done on `fix/task1-sliver-grid-appbar`),
   `SnackBar` (already supported via ADR-0030), `AnimatedBuilder` (and `NestedScrollView`).
2. **Override system** (done on `fix/task2-override-system`, P1 / decision D2).
3. **Preview mode** (done on `fix/task3-preview-mode`, decision D3, ADR-0079).
4. **Run-time theme choice and theme helpers** (done on `fix/task4-runtime-theme`).
5. **Adapters: provider, http, shared_preferences, url_launcher, intl** (done on `fix/task5-package-adapters`, P2-3). Riverpod remainder next if needed.
6. `package:material_ui` support (done on `fix/task6-material-ui`, P0-5).
7. Publish as `@flutterbridge/*` (**done** — all 8 `@flutterbridge/*@0.1.0` packages published with signed Sigstore provenance via `v0.1.4`, run `51080020016`), then launch (P4).

Also open: ask Flutter developers whether they need this (maintainer posts; agent can draft).

## 8. Gotchas
- `dart/bridge_analyzer` tests use a **stand-in Flutter** (`test/support/temp_project.dart`); add any
  parameter your test needs there. Compare real behaviour with a real `flutter test` in a scratch project.
- The compiler writes colours as `#RRGGBB` when opaque; Dart prints `#FFRRGGBB`.
- `bridge build` stops at the first failing stage, so a normalizer error hides generator errors.
- The CLI entry point is `packages/cli/bin/bridge.mjs` (`dist/index.js` prints nothing).
- Rebuild TypeScript (`./node_modules/.bin/turbo run build`) before running the CLI after a change.
- Known edge, not fixed: a `darkTheme:` without `brightness:` is treated as light.

## 9. Prompt to start a session
    Read docs/handoff/HANDOFF.md, CLAUDE.md and docs/plan/completion-and-launch-plan.md completely.
    You are continuing FlutterBridge. I am not a programmer: explain in plain words.
    Work on ONE task at a time from HANDOFF section 7, starting with the first unfinished one.
    Before changing code, read the files involved and tell me the root cause in two or three sentences.
    Never invent behaviour: check it against real Flutter and add a test.
    Run `just ci`, and `just e2e` if the analyzer, compiler, generator or runtime changed.
    Never say something works unless you ran it; show me the failing output if it does not.
    Commit on a new branch. Do not push, force-push, publish or delete anything without asking me.
    When done: update HANDOFF.md (state and next tasks), re-run the viability test, report before and after.
