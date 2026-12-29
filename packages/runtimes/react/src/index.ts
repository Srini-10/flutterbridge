// @flutterbridge/runtime-react — Runtime compatibility kit: theme, nav and state engines.
//
// ## What this package is
//
// The execution environment generated applications target (ADR-6). Generators emit code *against* it; they
// do not inline its behaviour. A kit upgrade fixes every converted application without regenerating any of
// them, and generated code stays small enough to review — which is what makes the override workflow viable.
//
// ## What it consumes
//
// **Descriptors, not UIR** (ADR-19). Structure — a store's shape, a token set, a route table — is plain data
// the generator emits. Behaviour — action bodies, derivations, effects — is real TypeScript closures the
// generator lowers. The kit never parses `logic.*`, because interpreting it would mean shipping Dart's
// evaluation semantics to the browser and re-implementing them in every future kit.
//
// It follows that everything here is hand-writable, and M3-A's tests hand-write all of it: the kit was built
// and validated before its generator exists, which was the point of building it first.
//
// ## Dependencies
//
// None from the workspace. `.dependency-cruiser.cjs` permits `@flutterbridge/uir` ("types (tokens) and nothing
// else"); ADR-19 §"Why not even uir" explains why the kit declines it — `packages/uir` opens with a
// top-level `import { createHash } from 'node:crypto'`, and ADR-6 requires kits to version independently of
// the compiler's schema hash. React is a peer, pinned to the major Next 15.5.x carries (ADR-16).
//
// ## The layers, bottom-up
//
// 1. `internal/state/graph.ts` — the signal graph, under ADR-20's semantics. Zero dependencies, no React.
// 2. `internal/state/store.ts` — `app.Store`, scoped per ADR-15.
// 3. `internal/theme/` — token resolution and the composition half of ADR-13.
// 4. `internal/nav/` — routing state, under Spec v2.4 §A17.
// 5. `internal/react/` — the state facade (ADR-4) and the theme surface hook. The only React in the package.
// 6. `internal/layout/` — Flutter's alignment vocabularies and box protocol, mapped to CSS once (M4-B).
// 7. `internal/widgets/` — the components, built on 3 and 6 and holding no CSS keywords of their own.
//
// BRIDGE-STUB(M4): the *measuring* half of Flutter's constraint model (Blueprint §3 M2-T12) — intrinsic
// sizing, `FittedBox` over arbitrary content, `Align`'s `widthFactor`/`heightFactor`, and the unbounded main
// axis where Flutter throws and a `MainAxisSize.max` flex degrades to shrink-wrap instead. `internal/layout/
// constraints.ts` maps everything CSS can express from props alone and its header names each divergence at
// the helper that causes it; what is left needs a child's *measured* size, which is a layout read rather than
// a style. A component sees its props and cannot see whether its ancestor is bounded, so solving that is a
// layer rather than a patch, and a kit that guessed would be wrong silently — the failure ADR-12 exists to
// catch.
// BRIDGE-STUB(M4): the Material *appearance* of the interactive components — ElevatedButton's container and
// its state layers. Everything they need now exists: colours resolve through `internal/theme/surface.ts` and
// the opacities come from `internal/generated/material_metadata.ts`, which the catalog generates from values
// transcribed out of the Flutter SDK. What is missing is the wiring, not the architecture.
// BRIDGE-STUB(M4): shadows. M3 renders elevation as a surface *tint*, which `ThemeSurface.elevation`
// composes exactly; Flutter also casts a shadow, and its penumbra needs `shadow`-group tokens no compiler
// pass emits. A guessed shadow differs from the reference in a way a pixel diff reports and nobody can
// explain, so `Card` paints the tint and no shadow.
// BRIDGE-STUB(M4): every widget outside `internal/widgets/` — 146 Flutter/Material widgets currently render
// (`docs/guide/supported-widgets.md`); unmapped widgets are refused with `BRG3001`.
// BRIDGE-STUB(M4): undeclared icon fonts. Phase 3B migrates `pubspec.yaml` `flutter.fonts` into
// `app/fonts.css` (imported by `app/layout.tsx`) and Phase 3C/3D apply core `TextStyle` properties on
// `Text` (`fontFamily`, `fontWeight`, `fontSize`, hoisted `colorRole`, `fontStyle`, `letterSpacing`,
// `lineHeight`, `textDecoration`). `Icon` font binaries not declared in `pubspec.yaml` remain the
// application's responsibility (BRG3013 when none is declared).
// BRIDGE-STUB(M3): the /layout, /theme, /nav, /state sub-path entrypoints. Everything is reachable from
// this barrel; the sub-paths are a packaging decision, not a missing capability.
// BRIDGE-STUB(M3): the next/navigation shim over the router (ADR-16), deferred to the M3-T6 Next version
// freeze rather than pinning a Next surface before the decision that sequences it.
// BRIDGE-STUB(M5): the animation engine, post-MVP per this package's description and Spec v2.0 §5.

// ── The signal graph (ADR-4, ADR-20) ──────────────────────────────────────────────────────────────
export {
  batch,
  derived,
  effect,
  inheritOwners,
  notifyMutation,
  signal,
  subscribe,
  untracked,
  versionOf,
  type Dispose,
  type ReadableSignal,
  type WritableSignal,
} from './internal/state/graph.js';

// ── Stores (ADR-4, scoped per ADR-15) ─────────────────────────────────────────────────────────────
export {
  defineStore,
  instantiateStore,
  type StoreContext,
  type StoreDefinition,
  type StoreInstance,
  type StoreOptions,
} from './internal/state/store.js';

// ── Theme (ADR-13) ────────────────────────────────────────────────────────────────────────────────
export {
  Brightness,
  createTheme,
  ThemeMode,
  type ThemeDescriptor,
  type ThemeInstance,
  type ThemeOptions,
  type TokenDescriptor,
  type TokenGroup,
} from './internal/theme/theme.js';

export {
  alphaBlend,
  cssColor,
  elevationOverlay,
  formatColor,
  parseColor,
  stateLayer,
  withOpacity,
  Color,
  type Rgba,
} from './internal/theme/color.js';

// The theme-in-component surface: what a Material component is allowed to know about theming, and all of it.
// A component names a *role* and gets a CSS value; INV-20 holds by construction because there is no other way
// for a colour to reach a component.
export {
  createThemeSurface,
  type InteractionState,
  type ThemeSurface,
  type TypographyToken,
  typographyIfDefined,
} from './internal/theme/surface.js';

export { useThemeSurface } from './internal/react/theme.js';
export {
  ColorScheme,
  TextStyle,
  TextTheme,
  Theme,
  ThemeData,
  type TextStyleOptions,
} from './internal/theme/theme_data.js';

// ── The layout model (M4-B) ───────────────────────────────────────────────────────────────────────
//
// Flutter's alignment vocabularies and its box protocol, each mapped to CSS exactly once. Widgets import
// from here rather than writing keywords, so `Row`, `Wrap`, `Align` and `Stack` cannot disagree about what
// `start` means, and `SizedBox` and `Container` cannot disagree about what `double.infinity` becomes.
export {
  Alignment,
  AlignmentDirectional,
  CrossAxisAlignment,
  Directionality,
  MainAxisAlignment,
  MainAxisSize,
  TextAlign,
  TextDirection,
  VerticalDirection,
  WrapAlignment,
  WrapCrossAlignment,
  alignItems,
  alignmentStyle,
  flexDirection,
  isRepresentableAlignment,
  justifyContent,
  mainAxisExtent,
  textAlign,
  wrapAlignItems,
  type AlignmentGeometry,
  type DirectionalityProps,
} from './internal/layout/alignment.js';

export {
  Border,
  BorderRadius,
  BorderSide,
  BoxDecoration,
  BoxShadow,
  BoxShape,
  Clip,
  LinearGradient,
  Offset,
  borderRadiusStyle,
  boxShapeStyle,
  clipStyle,
  decorationStyle,
  shadowStyle,
  type BorderRadiusGeometry,
  type BorderSideOptions,
  type BoxShadowOptions,
  type ColorToken,
  type LinearGradientOptions,
  type BoxDecorationOptions,
} from './internal/layout/decoration.js';

export {
  BoxConstraints,
  BoxFit,
  FILL,
  aspectRatioStyle,
  constraintStyle,
  edgeInsetsStyle,
  extent,
  fractionStyle,
  mergeStyles,
  objectFit,
  safeAreaStyle,
  sizeStyle,
  type BoxConstraintsOptions,
} from './internal/layout/constraints.js';

// M4-G. `intrinsicStyle` is the mapping that let `IntrinsicWidth`/`IntrinsicHeight` be implemented after
// M4-D refused them: CSS's `max-content` *is* Flutter's maximum intrinsic dimension, standardised twice.
export { intrinsicStyle, overflowBoxStyle } from './internal/layout/constraints.js';

// One name, both meanings, as `EdgeInsets` is: the size type *and* the constructors that build it, so the
// emitted `Size.fromHeight(48)` resolves.
export { Size } from './internal/layout/constraints.js';

// ── Assets (M4-C) ─────────────────────────────────────────────────────────────────────────────────
//
// Flutter names an image's bytes with an `ImageProvider`, and the two named constructors are sugar over one.
// `resolveImage` is a pure function of the provider and the generated manifest — no fetch, no cache, no
// `document` — which is what lets an `<img>` server-render to the markup it hydrates into.
export {
  AssetImage,
  EMPTY_ASSET_MANIFEST,
  ExactAssetImage,
  MemoryImage,
  NetworkImage,
  resolveImage,
  type AssetManifest,
  type ImageSource,
  type ResolvedImage,
} from './internal/assets/image_provider.js';

export {
  Clipboard,
  ClipboardData,
  type ClipboardDataOptions,
} from './internal/core/clipboard.js';

export { AssetProvider, useAssetManifest, type AssetProviderProps } from './internal/react/assets.js';

// Material's own constants, generated from the catalog (ADR-18). Exported so a host can read the same numbers
// the components do rather than restating them.
export {
  COMPONENT_DEFAULTS,
  DISABLED_OPACITY,
  ELEVATION_STOPS,
  ICON_DEFAULTS,
  STATE_LAYER_OPACITY,
  componentDefault,
  surfaceTintOpacity,
  type ElevationStop,
} from './internal/generated/material_metadata.js';

// ── Forms and input (M4-F) ────────────────────────────────────────────────────────────────────────
//
// A controller is a signal, a callback is a closure and disposal is an unmount effect — all three were
// already modelled before this milestone, which is why the input layer is components rather than machinery.
export {
  DropdownMenu,
  DropdownMenuEntry,
  Focus,
  FocusNode,
  FocusTraversalGroup,
  Form,
  InputDecoration,
  InputDecorator,
  TextCapitalization,
  TextEditingController,
  TextEditingValue,
  TextField,
  TextFormField,
  TextInputAction,
  TextInputType,
  TextSelection,
  controlStyle,
  type DropdownMenuEntryOptions,
  type DropdownMenuProps,
  type FocusProps,
  type FocusTraversalGroupProps,
  type FormProps,
  type InputDecorationOptions,
  type InputDecoratorProps,
  type TextFieldProps,
  type TextFormFieldProps,
  type TextSelectionOptions,
  ValueNotifier,
} from './internal/widgets/input.js';
export {
  SearchAnchor,
  SearchController,
  type SearchAnchorProps,
} from './internal/widgets/search.js';

export {
  Checkbox,
  CheckboxListTile,
  Radio,
  RadioGroup,
  RadioListTile,
  Slider,
  Switch,
  ToggleButtons,
  type CheckboxListTileProps,
  type CheckboxProps,
  type ListTileControlAffinity,
  type RadioGroupProps,
  type RadioListTileProps,
  type RadioProps,
  type SliderProps,
  type SwitchProps,
  type ToggleButtonsProps,
} from './internal/widgets/selection.js';

// ── Navigation (Spec v2.4 §A17) ───────────────────────────────────────────────────────────────────
export {
  createRouter,
  matchPath,
  type Destination,
  type PathMatch,
  type RouteDescriptor,
  type RouteEntry,
  type RouteParams,
  type RouterDescriptor,
  type RouterInstance,
} from './internal/nav/router.js';

// The consumer of that stack. Without it a `push` moved state nothing rendered — an application that
// compiled, ran, and did nothing visible when the button was pressed (M7-C).
export { RouterOutlet, type RouterOutletProps } from './internal/nav/outlet.js';

// ── The state facade (ADR-4) ──────────────────────────────────────────────────────────────────────
export { useDerived, useSignal, useSignalEffect } from './internal/react/hooks.js';

export {
  RouterProvider,
  StoreProvider,
  ThemeProvider,
  useLocalStore,
  useRouter,
  useStore,
  useTheme,
  type RouterProviderProps,
  type StoreProviderProps,
  type ThemeProviderProps,
} from './internal/react/context.js';

export {
  useDefaults,
  useDidUpdateWidget,
  useInitState,
  useLifecycle,
  useMountEffect,
  useMounted,
  useUnmountEffect,
  useUpdateEffect,
} from './internal/react/lifecycle.js';
export type { ResolvedProps } from './internal/react/lifecycle.js';

// ── Widgets (ADR-6) ───────────────────────────────────────────────────────────────────────────────
//
// `Row(mainAxisAlignment: spaceBetween)` becomes `<Row mainAxisAlignment="spaceBetween">` imported from
// here, and not a bespoke flexbox div at every call site. That is ADR-6's opening sentence, and these are
// it: the alignment tables live in one file, so a kit release fixes every converted application.
// One name, both meanings: `EdgeInsets` is the inset type *and* the named constructors that build it, which
// is the shape Dart has and the shape the emitted `EdgeInsets.all(16)` needs.
export { EdgeInsets } from './internal/layout/edge_insets.js';

export {
  ButtonBar,
  Column,
  Expanded,
  Flexible,
  ListBody,
  OverflowBar,
  Row,
  Spacer,
  Table,
  TableRow,
  Wrap,
  type ButtonBarProps,
  type ColumnProps,
  type ExpandedProps,
  type FlexFit,
  type FlexibleProps,
  type ListBodyProps,
  type OverflowBarProps,
  type RowProps,
  type SpacerProps,
  type TableProps,
  type TableRowProps,
  type WrapProps,
} from './internal/widgets/flex.js';

export {
  Positioned,
  Stack,
  type PositionedProps,
  type StackProps,
} from './internal/widgets/stack.js';

export {
  Align,
  AspectRatio,
  Center,
  ClipRRect,
  ClipRect,
  ColoredBox,
  ConstrainedBox,
  Container,
  DecoratedBox,
  FractionalTranslation,
  BridgePreviewPlaceholder,
  FractionallySizedBox,
  IntrinsicHeight,
  IntrinsicWidth,
  MergeSemantics,
  Opacity,
  OverflowBox,
  Padding,
  PopScope,
  RepaintBoundary,
  SafeArea,
  Semantics,
  SizedBox,
  Transform,
  type AlignProps,
  type AspectRatioProps,
  type BridgePreviewPlaceholderProps,
  type CenterProps,
  type ClipRRectProps,
  type ClipRectProps,
  type ColoredBoxProps,
  type ConstrainedBoxProps,
  type ContainerProps,
  type DecoratedBoxProps,
  type FractionalTranslationProps,
  type FractionallySizedBoxProps,
  type IntrinsicHeightProps,
  type IntrinsicWidthProps,
  type MergeSemanticsProps,
  type OpacityProps,
  type OverflowBoxProps,
  type PaddingProps,
  type PopScopeProps,
  type RepaintBoundaryProps,
  type SafeAreaProps,
  type SemanticsProps,
  type SizedBoxProps,
  type TransformProps,
} from './internal/widgets/basic.js';

export {
  CachedNetworkImage,
  FadeInImage,
  Icon,
  IconData,
  Image,
  SvgPicture,
  type CachedNetworkImageProps,
  type FadeInImageProps,
  type IconProps,
  type ImageProps,
  type SvgPictureProps,
} from './internal/widgets/image.js';

// ── Scrolling (M4-D) ──────────────────────────────────────────────────────────────────────────────
export {
  Axis,
  Flex,
  GridView,
  ListView,
  SingleChildScrollView,
  SliverGridDelegateWithFixedCrossAxisCount,
  type FlexProps,
  type GridViewProps,
  type ListViewProps,
  type SingleChildScrollViewProps,
  PageView,
  type PageViewProps,
  CarouselView,
  type CarouselViewProps,
  CustomScrollView,
  type CustomScrollViewProps,
  SliverPadding,
  type SliverPaddingProps,
  SliverToBoxAdapter,
  type SliverToBoxAdapterProps,
  SliverList,
  type SliverListProps,
  SliverFillRemaining,
  type SliverFillRemainingProps,
  MultiSliver,
  type MultiSliverProps,
  SliverGrid,
  type SliverGridProps,
} from './internal/widgets/scroll.js';

// ── Material components (M4-D) ────────────────────────────────────────────────────────────────────
//
// Every number these use comes from `internal/generated/material_metadata.ts`, which the catalog generates
// from values transcribed out of the Flutter SDK with a citation each.
export {
  Badge,
  Chip,
  CircleAvatar,
  CircularProgressIndicator,
  LinearProgressIndicator,
  ListTile,
  Tooltip,
  type BadgeProps,
  type ChipProps,
  type CircleAvatarProps,
  type CircularProgressIndicatorProps,
  type LinearProgressIndicatorProps,
  type ListTileProps,
  type TooltipProps,
} from './internal/widgets/material_components.js';

export {
  Card,
  Divider,
  Ink,
  Material,
  VerticalDivider,
  type CardProps,
  type DividerProps,
  type InkProps,
  type MaterialProps,
  type VerticalDividerProps,
} from './internal/widgets/material.js';

export {
  DefaultTextStyle,
  RichText,
  SelectableText,
  Text,
  TextSpan,
  type DefaultTextStyleProps,
  type RichTextProps,
  type SelectableTextProps,
  type TextProps,
  type TextSpanOptions,
} from './internal/widgets/text.js';

export { ElevatedButton, type ElevatedButtonProps } from './internal/widgets/button.js';
export {
  FilteringTextInputFormatter,
  LengthLimitingTextInputFormatter,
  TextInputFormatter,
  applyFormatters,
} from './internal/widgets/formatters.js';
export {
  BaseOptions,
  Dio,
  DioException,
  DioExceptionType,
  LogInterceptor,
  Options,
  Response,
  dioFromJson,
  dioToJson,
  type CallInit,
  type DioExceptionTypeName,
} from './internal/net/dio.js';
export { widgetNodes } from './internal/widgets/keyed.js';
export { LayoutBuilder, type LayoutBuilderProps, type LayoutConstraints } from './internal/widgets/layout_builder.js';
export {
  GestureDetector,
  InkWell,
  MouseRegion,
  TapDownDetails,
  TapRecognizer,
  TapUpDetails,
  type GestureCallbacks,
  type GestureDetectorProps,
  type InkWellProps,
  type MouseRegionProps,
} from './internal/widgets/gesture.js';

// ── M4-I: the `gap` package ───────────────────────────────────────────────────────────────────────
//
// Not a framework widget. `Gap` is the most-used widget the compiler could not render — 115 uses in the M0
// corpus, more than `Container` — and it went unseen through six milestones because every triage list was a
// list of *Flutter* widgets. ADR-18's package-catalog path is what carries it.
export {
  Gap,
  MaxGap,
  SliverGap,
  type GapProps,
  type MaxGapProps,
  type SliverGapProps,
} from './internal/widgets/gap.js';

// ── M4-I: expansion, tabs and the selectable chips ────────────────────────────────────────────────
//
// Each is a case where a native element already carries the semantics Flutter's widget carries — `<details>`
// owns disclosure, `role="tablist"` owns tab semantics, a button's pressed-ness is a prop — which is why
// they could be built while the gesture model still does not exist.
export {
  ActionChip,
  ButtonSegment,
  ChoiceChip,
  DefaultTabController,
  ExpansionTile,
  FilterChip,
  InputChip,
  SegmentedButton,
  Tab,
  TabBar,
  TabBarView,
  type ActionChipProps,
  type ButtonSegmentProps,
  type ChoiceChipProps,
  type DefaultTabControllerProps,
  type ExpansionTileProps,
  type FilterChipProps,
  type InputChipProps,
  type SegmentedButtonProps,
  type TabBarProps,
  type TabBarViewProps,
  type TabProps,
} from './internal/widgets/selection_surfaces.js';

// ── M4-H: the implicit-animation family ───────────────────────────────────────────────────────────
//
// Deliberately *not* "the animation engine". Flutter's own `ImplicitlyAnimatedWidget` takes a target value
// and a duration and interpolates when the value changes — which is a CSS transition, with the browser as
// the ticker. The **explicit** family (`AnimationController`, `AnimatedBuilder`, `TweenAnimationBuilder`,
// the `*Transition` widgets) hands a value to Dart code every frame and is still deferred.
export {
  AnimatedAlign,
  AnimatedContainer,
  AnimatedOpacity,
  AnimatedPadding,
  Curve,
  Curves,
  Duration,
  transitionStyle,
  type AnimatedAlignProps,
  type AnimatedContainerProps,
  type AnimatedOpacityProps,
  type AnimatedPaddingProps,
  type DurationOptions,
} from './internal/widgets/animation.js';

// ── M7-L: `Future.delayed` ────────────────────────────────────────────────────────────────────────
//
// The proven subset of Dart's `Future`: a single-argument `Future.delayed(Duration(...))`, awaited in
// statement position. Not a `Future` compatibility class — JavaScript's own `Promise` and `await` already
// carry that shape; `delay` is the one function needed to await.
export { delay } from './internal/async/delay.js';

// ── M11-I: `double.toString()` ────────────────────────────────────────────────────────────────────
//
// Dart prints `1.0` where JavaScript prints `1`. The generator calls this on a string-interpolated value whose
// static Dart type is `double`; see the file for why the runtime cannot decide that on its own.
export { dartDebugPrint, dartToString, dartToStringDynamic, doubleToString, type PrintShape } from './internal/format/dart_string.js';

// ── M11 (ADR-0050): Dart `int` semantics ──────────────────────────────────────────────────────────
//
// Checked, exact-or-loud `int` operations; see the file for the supported domain.
export {
  intAdd,
  intAnd,
  intMod,
  intMul,
  intNot,
  intOr,
  intShl,
  intShr,
  intSub,
  intTruncDiv,
  intToRadixString,
  intUshr,
  intXor,
  numCeil,
  numClamp,
  numFloor,
  numFloorToDouble,
  numMod,
  numRound,
  numRoundToDouble,
  numTruncDiv,
  numTruncate,
  numTruncateToDouble,
} from './internal/num/dart_int.js';

// ── M11 (ADR-0051): Dart `List` / `Set` / `Map` operations ────────────────────────────────────────
//
// In place and Dart-exact; each mutator announces itself to every signal that holds the collection.
export {
  defaultCompare,
  listAdd,
  listAddAll,
  listAny,
  listClear,
  listContains,
  listFirst,
  listInsert,
  listInsertAll,
  listLast,
  listMap,
  listRemove,
  listRemoveAt,
  listRemoveLast,
  listRemoveWhere,
  listRetainWhere,
  listReversed,
  listSetAt,
  listShuffle,
  listSkip,
  listSort,
  listSublist,
  listTake,
  listToList,
  listWhere,
  listFirstWhere,
  listLastWhere,
  listSingleWhere,
  listFold,
  listReduce,
  listExpand,
  listIndexWhere,
  listTakeWhile,
  listSkipWhile,
  listFollowedBy,
  listToSet,
  listElementAt,
  listEvery,
  listSingle,
  listFirstOrNull,
  listLastOrNull,
  listFrom,
  listGenerate,
  listFilled,
  setUnion,
  setIntersection,
  setDifference,
  setContainsAll,
  setFrom,
  mapForEach,
  mapUpdate,
  mapRemoveWhere,
  mapMap,
  mapFrom,
  mapFromEntries,
  mapEntry,
  mapAddAll,
  mapClear,
  mapContainsKey,
  mapContainsValue,
  mapEntries,
  mapGet,
  mapKeys,
  mapPutIfAbsent,
  mapRemove,
  mapSet,
  mapValues,
  setAdd,
  setAddAll,
  setClear,
  setContains,
  setRemove,
  setToList,
} from './internal/collections/dart_collections.js';

// ── M4-G: the application shell ───────────────────────────────────────────────────────────────────
//
// There is deliberately no `MaterialApp`. Everything it carries has already been consumed by the time a
// generator runs — `home:`/`routes:` are `app.Route` nodes, `theme:` is the token set N10 expands — and the
// emitted App Router project's `layout.tsx`/`providers.tsx`/`page.tsx` *are* its lowering. A `MaterialApp`
// component would mount the application a second time.
export {
  AppBar,
  SliverAppBar,
  BackButton,
  BottomAppBar,
  Drawer,
  DrawerHeader,
  FloatingActionButton,
  IconButton,
  MaterialBanner,
  PreferredSize,
  Scaffold,
  type AppBarProps,
  type SliverAppBarProps,
  type BackButtonProps,
  type BottomAppBarProps,
  type DrawerHeaderProps,
  type DrawerProps,
  type FloatingActionButtonProps,
  type IconButtonProps,
  type MaterialBannerProps,
  type PreferredSizeProps,
  type ScaffoldProps,
} from './internal/widgets/shell.js';

// ── M9-D: a route overlay's own inline destination ──────────────────────────────────────────────────
export {
  AlertDialog,
  BottomSheet,
  Dialog,
  DialogHost,
  type AlertDialogProps,
  type BottomSheetProps,
  type DialogHostHandle,
  type DialogHostProps,
  type DialogProps,
} from './internal/widgets/dialog.js';

// ── ADR-0030: ScaffoldMessenger / SnackBar presentation ─────────────────────────────────────────────
export {
  SnackbarHostProvider,
  useSnackbarHost,
  type SnackbarAction,
  type SnackbarHostHandle,
  type SnackbarHostProviderProps,
  type ShowSnackbarOptions,
} from './internal/widgets/snackbar.js';

export {
  BottomNavigationBar,
  BottomNavigationBarItem,
  NavigationBar,
  NavigationDestination,
  NavigationDrawer,
  NavigationDrawerDestination,
  NavigationRail,
  NavigationRailDestination,
  type BottomNavigationBarItemProps,
  type BottomNavigationBarProps,
  type NavigationBarProps,
  type NavigationDestinationProps,
  type NavigationDrawerDestinationProps,
  type NavigationDrawerProps,
  type NavigationRailDestinationProps,
  type NavigationRailProps,
} from './internal/widgets/navigation.js';

export {
  ConnectionState,
  FutureBuilder,
  StreamBuilder,
  type AsyncSnapshot,
  type FutureBuilderProps,
  type StreamBuilderProps,
} from './internal/widgets/async.js';

// ── Diagnostics (ADR-20) ──────────────────────────────────────────────────────────────────────────
export { RuntimeDiagnosticCode, RuntimeError } from './internal/diagnostics/codes.js';

export {
  strCodeUnitAt,
  strPadLeft,
  strPadRight,
  strRepeat,
  strReplaceAll,
  strReplaceFirst,
  strSubstring,
} from './internal/core/dart_string.js';

export { dartIs, dartRuntimeType, touchAfter } from './internal/core/dart_is.js';
export { DartDateTime, DartDeepCollectionEquality, DartTimer } from './internal/core/dart_time.js';
export { DartStream, type DartStreamSubscription, type DartStreamValue } from './internal/core/dart_stream.js';
export { HttpClient, HttpResponse, httpDelete, httpGet, httpPatch, httpPost, httpPut, type HttpRequestOptions } from './internal/packages/http.js';
export { SharedPreferences } from './internal/packages/shared_preferences.js';
export { canLaunchUrl, launchUrl } from './internal/packages/url_launcher.js';
export { DateFormat, NumberFormat } from './internal/packages/intl.js';
export { GoogleFonts } from './internal/packages/google_fonts.js';
export {
  AuthResponse,
  GoTrueClient,
  Supabase,
  SupabaseClient,
  SupabaseError,
  SupabaseQueryBuilder,
  type SupabaseAuthCredentials,
  type SupabaseInitializeOptions,
  type SupabaseOrderOptions,
  type SupabaseSession,
  type SupabaseUser,
} from './internal/packages/supabase_flutter.js';
export {
  Bloc,
  BlocBuilder,
  BlocListener,
  BlocProvider,
  Cubit,
  type BlocBuilderProps,
  type BlocListenerProps,
  type BlocProviderProps,
  type EventHandler,
} from './internal/packages/flutter_bloc.js';
export {
  ChangeNotifier,
  ChangeNotifierProvider,
  Consumer,
  useProviderWatch,
  type ChangeNotifierProviderProps,
  type ConsumerProps,
} from './internal/packages/provider.js';
export {
  MenuAnchor,
  MenuController,
  MenuItemButton,
  PopupMenuButton,
  PopupMenuDivider,
  PopupMenuItem,
  SubmenuButton,
  type MenuAnchorProps,
  type MenuItemButtonProps,
  type PopupMenuButtonProps,
  type PopupMenuDividerProps,
  type PopupMenuItemProps,
  type SubmenuButtonProps,
} from './internal/widgets/menu.js';
export { DartStringBuffer } from './internal/core/dart_string_buffer.js';
export {
  DartArgumentError,
  DartError,
  DartException,
  DartFormatException,
  DartRangeError,
  DartStateError,
  DartTimeoutException,
  DartUnimplementedError,
  DartUnsupportedError,
  isDartError,
  isDartException,
} from './internal/core/dart_exceptions.js';
export { dartAs, dartConstToken, dartIndex, dartIsRecord, dartRecordEquals, dartDoubleParse, dartDoubleTryParse, dartIntParse, dartIntTryParse, dartEntry, dartHash, dartHashAll, dartThrow, unawaited } from './internal/core/dart_core.js';

// Riverpod: the provider container, `AsyncValue`, and the React binding (`ProviderScope` and the hooks a `ref.watch` lowers to).
// Every rule in the container is recorded from the real `riverpod` 2.6.1 — see `fixtures/riverpod_oracle`.
export { AsyncValue, type WhenOptions } from './internal/riverpod/async_value.js';
export {
  AsyncNotifier,
  AsyncNotifierProvider,
  AutoDisposeAsyncNotifier,
  AutoDisposeFamilyAsyncNotifier,
  AutoDisposeFamilyNotifier,
  AutoDisposeFamilyStreamNotifier,
  AutoDisposeNotifier,
  AutoDisposeStreamNotifier,
  FamilyAsyncNotifier,
  FamilyNotifier,
  FamilyStreamNotifier,
  FutureProvider,
  Notifier,
  NotifierProvider,
  Provider,
  ProviderContainer,
  ProviderInstance,
  StateController,
  StateNotifier,
  StateNotifierProvider,
  StateProvider,
  StreamNotifier,
  StreamNotifierProvider,
  StreamProvider,
  defineAsyncNotifierFamily,
  defineFamily,
  defineNotifierFamily,
  defineProvider,
  defineStreamNotifierFamily,
  defineStateFamily,
  defineStateNotifierFamily,
  type ContainerOptions,
  type Family,
  type KeepAliveLink,
  type ListenOptions,
  type Listenable,
  type Override,
  type ProviderKind,
  type ProviderOptions,
  type Ref as ProviderRef,
  type StreamLike,
  type Subscription as ProviderSubscription,
} from './internal/riverpod/container.js';
export { ProviderScope, useListen, useProviderContainer, useRead, useWatch, useWidgetRef, type ProviderScopeProps, type WidgetRef } from './internal/riverpod/react.js';
