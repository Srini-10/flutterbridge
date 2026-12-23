# FlutterBridge — completion & launch plan (2026-12-17; status reconciled 2026-12-23)

> **Current status update (2026-12-23, local `main` at `0d8c573`, not yet pushed past `6f9d242`):**
> The baseline table in §0 below is the **historical 2026-12-17 snapshot** kept for context. Since then:
>
> - **Release & CI:** `@flutterbridge/*@0.1.5` is published on npm (via tag `v0.1.6`, `b4161ff`). `just ci` passes locally (exit `0`: **707** Dart tests, **998** `@flutterbridge/gen-react` tests, codegen-check, lint, negative depcruise, `hello_bridge` `flutter analyze`).
> - **Implemented and verified (Phases 0–3D, on local `main` at `0d8c573`):**
>   - Explicit `env` / `--dart-define` handling and secret-leak refusal (`BRG3030`/`BRG3031`, Phase 1).
>   - Interactive/CI unsupported-package approval workflow with symbol-scope enforcement and truthful manual-plan wording (`BRG3032`–`BRG3034`, Phase 2).
>   - Package-qualified reference refusal guard and Firebase catalog entries (`cd1aed4`).
>   - Deterministic corpus runner (`just corpus`, Phase 3A) with `tools/corpus/expectations.json` and relative local `path:` dependency preservation. Both repeated UIR runs (`UIR_DETERMINISTIC_OK`) and the full 126-app live run (`LIVE_EXIT=0`) report: **126** discovered/eligible/processed, **105/106** positive passed (**99.1%**), **20/20** expected refusals verified, **1** unexpected failure, **0** unexpected successes (**99.2%** contract pass rate).
>   - Assets, nested directories, `1x`/`2x`/`3x` density variants (`srcSet`), `flutter.fonts` → `app/fonts.css`, package-provided assets, and supported `flutter_gen` mappings (`BRG3040`–`BRG3046`, Phase 3B; verified in Next.js production build + Chromium across DPR 1/2/3).
>   - `TextStyle.fontFamily`, `fontWeight` (Phase 3C), `fontSize`, hoisted token `color` (`colorRole`), `fontStyle`, `letterSpacing` (including negative unary literals), unitless `height` (`lineHeight`), and `decoration` (`textDecorationLine`) on `Text` (Phase 3D; verified in Next.js production build + Chromium computed styles).
> - **Implemented with limited verification:** **146** Flutter/Material widgets render (**66.8%** of instantiations in the real-app corpus) plus subset adapters for `provider`, `flutter_bloc`/`bloc`, `http`, `shared_preferences`, `url_launcher`, `intl`, `dio` (fetch core), `go_router`, `gap`, `cached_network_image`, `flutter_svg`, `google_fonts`, and `supabase_flutter` (PostgREST/GoTrue subset). `ui.OverrideRef` and `bridge overrides scaffold` are implemented.
> - **Unsupported with explicit refusal diagnostics:** `firebase_core`, `firebase_auth`, `cloud_firestore` (listed for refusal; modular JS SDK adapter not yet built); extended `dio` (`FormData`, `CancelToken`, interceptors) and `supabase_flutter` (realtime, storage, functions, OAuth); audio/file/media pickers; unhoisted `Colors.*` text colors and remaining `TextStyle` properties (`TextDecoration.combine`, `wordSpacing`, `shadows`, etc.); native-only packages (`path_provider`, `sqflite`/`drift`/`isar`/`hive`, `permission_handler`, `geolocator`, `local_auth`, `flutter_local_notifications`, `firebase_messaging`).
> - **Known corpus failure:** `hello_bridge` fails normalization (`BRG2103`×1, `BRG2104`×1, `BRG2305`×2 — pre-existing ADR-11 multi-hop route-argument promotion limitation).
> - **Remaining roadmap before 1.0:** `ThemeExtension` and theme helper functions (`AppTheme.light()`), remaining Riverpod (`AsyncNotifier`, `StreamNotifier`, `ConsumerStatefulWidget`), Firebase + extended `dio`/`supabase_flutter` adapters, explicit animations (`AnimationController`, `AnimatedBuilder`, `*Transition`, `Hero`, `AnimatedSwitcher`), `FittedBox`/`Baseline`, automated visual verification (`@flutterbridge/verification`), RSC split, Dart-to-TSX source maps, and bumping publishable packages from `0.1.5` when releasing Phases 0–3D (e.g. `0.2.0`).

Audience: the maintainer, and a Claude Code (Sonnet) session executing it task by task.
Every task below names: **why** (root cause), **where** (files to read first), **done when** (acceptance).
Before any task, the executing agent reads `CLAUDE.md` — the hard rules (frozen spec, ADR for interface
changes, tagged stubs, committed generated code, never force-push) override anything in this plan.

---

## 0. Where the project actually stood (historical snapshot, measured 2026-12-17)

| Check | Result |
| --- | --- |
| `turbo run build` / `turbo run test` / `check-stubs` / `depcruise` | **green** (run directly) |
| `just ci` | **fails locally** before running anything — see P0-1 |
| Widgets rendered / recognised-not-rendered | 95 / 33 (`docs/guide/supported-widgets.md`) |
| Real app A (240 files) | analyzer 0, normalizer 0, **generator 346 errors** → emits nothing |
| Real app B (21-package monorepo) | analyzer 0, normalizer 0, **generator 4 489 errors** → emits nothing |
| Large production app compiling end to end | **none** |
| npm: `npm install -g @bridge/cli` (what README tells users) | **404 — never published** |
| GitHub | public, **0 stars**, no CONTRIBUTING / issue templates / docs site / demo |

Latest taxonomies: `docs/m14/taxonomy-A-sdk-lowering.md`, `docs/m14/taxonomy-B-sdk-lowering.md`.

---

## 1. Root-cause analysis — why no real app compiles

The taxonomies list ~24 buckets. They collapse to **six real root causes**:

### RC-1 — All-or-nothing output with no escape hatch (the dominant cause)
`bridge build` writes nothing if *any* generator error exists. Every refusal diagnostic says
*"It needs an override"* — but **the override system (Spec v2.0, `ui.OverrideRef`, `Opaque` + override
required, Spec v2.1 §unsupported) was never implemented**: `packages/generators/react/src/internal/emit/component.ts`
(`case 'ui.OverrideRef'`) reports *"not supported by M3-B's minimal surface"*. So one unmapped package call
anywhere in 240 files = zero output. This multiplies every other root cause; it is also why the
"cascade" buckets exist (`a name with no declaration` 70/659, `top-level function whose body contains any
construct above` 13/50, `top-level/static variable…` 112) — those are *secondary* errors of a refused
primary, not independent defects.

### RC-2 — Theme model only understands a `ThemeData` literal
`BRG3010` (50 / 487) + theme-extension `BRG3006` (38 / 310) + runtime colours `BRG3014` (2 / 26).
Real apps build themes in helpers (`AppTheme.light()`), use `ColorScheme.fromSeed`, and read
`Theme.of(context).extension<T>()` / `context.colors`. Needs: interprocedural const evaluation of theme
helpers + a `ThemeExtension` → CSS-variable model. (`docs/m14/README.md` "Not built" table.)

### RC-3 — Package adapters exist for only dio, riverpod, state_notifier, go_router
`named arguments to a package/SDK callee` (50 / 482), `construction of a class that depends on an
unsupported package` (31 / 264), `member of a package class with no runtime model` (11 / 249).
Missing high-frequency adapters: `provider`, `flutter_bloc`/`bloc`, `http`, `shared_preferences`,
`intl`, `url_launcher`, `cached_network_image`, `flutter_svg`, `google_fonts`, `supabase_flutter`,
`firebase_*`. Plus SDK-level: `showModalBottomSheet`, `Color` ops.

### RC-4 — Riverpod is partially done (B: 964 + 99 + 19)
Built: providers, family/autoDispose, watch/listen hoisting, Notifier, StateNotifier, AsyncValue,
Consumer, select, ProviderScope overrides (`docs/m14/riverpod-usage-matrix.md` §4a–§4k).
Remaining: `AsyncNotifier`, `riverpod_generator` (`@riverpod`) output, `ref.read` in callbacks beyond the
subset, `StreamProvider` shapes, `ConsumerStatefulWidget`. **Process debt:** the Riverpod slice landed
with "ADR pending" (`fc24726`) and there is still no ADR after 0077.

### RC-5 — Widget & runtime gaps that every real app hits
- `FutureBuilder`, `StreamBuilder`, `SliverAppBar`/`CustomScrollView`/`SliverList`, `Dismissible`,
  `FittedBox`, `Transform`, `Hero`, `SegmentedButton`, `DataTable`, `PopScope`, `AnimatedSwitcher`
  are catalogued but **not rendered** (BRG3001: 3 / 115).
- Runtime stubs (`packages/runtimes/react/src/index.ts`): no animation engine (`AnimationController`,
  implicit animations beyond CSS), no measured layout (intrinsics, `FittedBox`), no shadows, no Material
  state layers, fonts not shipped.
- Generator stubs (`packages/generators/react/src/index.ts`): **no asset emitter** (`Image.asset`,
  `AssetImage` with computed keys), no source maps, every file is `"use client"` (no RSC split).
- Navigation: `state.pathParameters`/`queryParameters`/`extra`, `go(runtimePath)`, `await push<T>` result
  (`BRG3008` 20), `GlobalKey` (25), monorepo same-name widgets (`BRG3009` 57).
- Expression/language long tail: opaque expressions `BRG3004` (14 / 216), unlowered forms (23 / 44),
  interpolation of non-reproducible values (22 / 1), typed catch on untestable types (2 / 36).

### RC-6 — Verification & tooling debt
- `@bridge/verification` is `export {}` (BRIDGE-STUB(M2)); the visual verifier of ADR-12 does not exist.
- `just corpus` is a stub that exits 1 (M4).
- Stub tags are **stale**: 15 tags reference M1–M5 while the project is at M14, and several texts are
  wrong (e.g. "supported surface is Text, Column, Row…" — 95 widgets render now; "catalog lists 61" — 128).
- `@bridge/uir` M1 stub (nodeId/anchor/NDJSON reader), `@bridge/core` M2 stub (VFS + hash-guard, logger).
- ADR-9's AI gap analyzer / suggester (`@bridge/ai`) does not exist.

### Environment / hygiene defects found during this audit
- **`just ci` fails locally**: `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`. Root cause: `node_modules`
  was installed by an older pnpm (store v3, layout 5); `packageManager` pins `pnpm@11.11.0`, which wants
  to purge and reinstall, and cannot without a TTY.
- `.npmrc` carries `hoist=false` and `strict-peer-dependencies=false`. pnpm 10+/11 read pnpm settings from
  `pnpm-workspace.yaml`; **verify `hoist=false` is still honoured** — it is what makes the Spec §1.2
  dependency rules meaningful (no phantom hoisted imports).
- Uncommitted: `fixtures/apps/hello_bridge/analysis_options.yaml` (an `exclude:` block) and 9 untracked
  `pubspec.lock` files in new Riverpod fixtures (the other 96 fixtures commit theirs).
- README/CHANGELOG instruct `npm install -g @bridge/cli`, which does not exist on npm. The `@bridge`
  scope is very likely not ownable.

---

## 2. Competitive landscape (researched 2026-12-17)

| Option | What it is | Gap FlutterBridge fills |
| --- | --- | --- |
| **Flutter Web** (CanvasKit / skwasm) | Official. HTML renderer removed in 3.29/3.32; draws to canvas | Poor SEO (canvas text not crawlable), large initial download, no real DOM for extensions/agents, non-native text selection/a11y feel |
| **Jaspr** (schultek/jaspr) | Dart web framework, Flutter-*like* API, real HTML, SSR/SSG; Google rebuilt dart.dev/flutter.dev with it | A **rewrite** — Jaspr is not Flutter; existing widget code doesn't run |
| **Flutter-Web-Compiler** (ThoreKoritzius) | Experimental Dart CLI: subset of Flutter UI → HTML/CSS, complex parts as lazy Flutter-web islands | Research prototype, HTML not React, no state/logic model |
| **AI agent rewrite** (the common advice) | Rewrite by hand/LLM using the running app as reference | Non-deterministic, unverified, no regression guarantee |
| FigmaToCode, Locofy, Anima, DhiWise | Design → code | Start from Figma, not from an existing Flutter codebase |
| flutterwind etc. | React libraries that mimic Flutter widgets | Libraries, not converters |

**Conclusion: there is no mature Flutter → React/Next.js compiler.** FlutterBridge's honest positioning:
*"The only deterministic, verified Flutter → Next.js compiler. Real DOM, SSR, SEO, small bundles — and it
tells you exactly what it couldn't translate."* The empty niche is real; the risk is shipping before a
compelling demo exists.

---

## 3. The plan

Ordering principle: **unblock install → make partial output possible → burn down the top root causes →
prove it on public apps → launch.** Phases P0–P2 are prerequisites for launch (P4); P3 continues after.

### P0 — Make it installable and the gate trustworthy (2–4 days; includes P0-5 in §4)

**P0-1 Fix local `just ci`.** Reinstall with pnpm 11 (`CI=true pnpm install --frozen-lockfile`, or
`rm -rf node_modules` then `just install`), move `hoist: false` and `strictPeerDependencies: false` into
`pnpm-workspace.yaml`, and prove the phantom-dependency guarantee still holds with `just lint-negative`
plus one deliberate undeclared import. *Done when* `just ci` passes from a clean clone with pnpm 11.

**P0-2 Hygiene commit.** Commit the 9 fixture `pubspec.lock` files (consistent with the other 96). Ask the
maintainer whether the `hello_bridge` `analysis_options.yaml` `exclude:` change is intended; commit or drop.

**P0-3 npm name decision (maintainer decides).** Check `npm view`/`npm org` availability for
`@flutterbridge/*` and unscoped `flutterbridge`. Recommended: `@flutterbridge/cli` etc., plus an unscoped
`flutterbridge` bin package so `npx flutterbridge build` works. Renaming touches every `package.json`,
imports, `.dependency-cruiser.cjs`, docs, release tooling — do it in one commit, `just ci` + `just package`
+ `just release-check` green. Spec text that names `@bridge/*` is a packaging name, not an interface;
record it in a short ADR anyway (rule 1).

**P0-4 Publish 0.1.x for real.** `release.yml` already qualifies all three OSes; wire it to npm with
provenance (`npm publish --provenance`), changesets for versioning. *Done when* `npx <name> doctor` works
on a machine with only Node + Flutter.

### P1 — The override system: partial output without inventing (RC-1) — highest leverage

The spec already mandates it; implementing it is not a redesign. Read first: Spec v2.0 override sections,
`docs/spec/v2.1-amendments.md` (BRG2303, "Unsupported → Opaque + override required"),
`docs/architecture/compiler.md` (node ids as stable override anchors), ADR-0009.

**P1-1 Override file format + anchors (ADR).** A project file (e.g. `bridge/overrides/*.tsx` + a manifest
in `bridge.json`) that binds a hand-written React component / TS function to an anchor: a Dart
declaration (`package:app/widgets/foo.dart#FooCard`), a package symbol (`package:supabase_flutter#…`), or a
node id from `bridge inspect`. Deterministic; overrides are user source, never generated guesses.

**P1-2 Generator: emit `ui.OverrideRef`** (replace the `M3-B minimal surface` refusal in
`emit/component.ts`) — import the user's component, pass the props the UIR has. Fixture + e2e test.

**P1-3 Declaration-level overrides stop cascades.** An override on a top-level function, class, provider
or package symbol must make every downstream `BRG3006`/`BRG3013` cascade disappear. Measure with
`tools/taxonomy` on both apps.

**P1-4 `bridge build --report` / `bridge overrides scaffold`.** Group remaining errors by *override-able
declaration* (ADR-9's deterministic gap analyzer — no LLM), and scaffold typed stub override files with
`// TODO` bodies that **fail `tsc`/build until filled** (so nothing invented ever ships silently).

*Done when:* app A builds after N user-written overrides, N is reported, and `next build` passes. This is
the moment "a real application compiles end to end" becomes true and `0.x` can say so.

### P2 — Burn down the top root causes (ordered by measured occurrences)

Re-run `node tools/taxonomy/taxonomy.mjs <copy> --label … --out docs/m14/taxonomy-…` after each task;
commit the snapshot. Each feature follows the existing pattern: fixture app, Dart/Flutter oracle,
mutants, ADR, docs row in `language-support.md`/`supported-widgets.md`.

1. **P2-1 Theme model (RC-2).** (a) interprocedural const evaluation of theme helper functions returning
   `ThemeData`; (b) `ColorScheme.fromSeed` (port Material's tonal palette algorithm, oracle against Flutter);
   (c) `ThemeExtension<T>` + `Theme.of(context).extension<T>()` → CSS variables; (d) `BuildContext`
   extension getters returning theme values. Largest single B bucket after Riverpod.
2. **P2-2 Riverpod completion (RC-4).** Write the missing Riverpod ADR first (records §4a–§4k decisions).
   Then `AsyncNotifier`/`AsyncNotifierProvider`, `ConsumerStatefulWidget`, `riverpod_generator` output
   shapes, remaining `ref.read` positions. Oracle against real `flutter_riverpod`.
3. **P2-3 Adapters, in this order** (each = runtime file + `package_kit.ts` row + oracle, sized like
   ADR-0075 dio): `provider` → `http` → `shared_preferences` (localStorage) → `url_launcher` →
   `intl` (`DateFormat`/`NumberFormat` → `Intl.*`) → `flutter_bloc` → `cached_network_image` →
   `flutter_svg` → `google_fonts` → `supabase_flutter` (supabase-js) → `firebase_core/auth/firestore`
   (Firebase JS SDK). Also SDK: `showModalBottomSheet`, `Color` operations.
4. **P2-4 Async widgets.** `FutureBuilder`, `StreamBuilder` (`ui.Async` emission — listed as a later-M3
   item in the generator stub), then `AnimatedSwitcher`.
5. **P2-5 Assets & fonts.** Asset emitter (`pubspec.yaml` assets → `public/`, `Image.asset`,
   `AssetImage`, font families → `next/font/local`), resolve the generator M4 stub.
6. **P2-6 Slivers & scrolling.** `CustomScrollView`, `SliverAppBar`, `SliverList`, `SliverGrid`.
7. **P2-7 Routing completion.** go_router `pathParameters`/`queryParameters`/`extra`, runtime-built
   `go(path)` (runtime path matcher), push results (`await push<T>`/`pop(value)` as `logic.Navigate`
   expression, clears `BRG3008`).
8. **P2-8 Monorepo naming (`BRG3009`).** Unique component file/export names across packages.
9. **P2-9 Remaining catalogued widgets** — `FittedBox`, `Transform`, `Dismissible`, `SegmentedButton`,
   `DataTable`, `PopScope`, `Hero`, `ReorderableListView`… Each is a good-first-issue (see P4).

### P3 — Runtime fidelity & platform (after launch is fine)

- Animation engine (`AnimationController`, `Tween`, `CurvedAnimation`) — runtime M5 stub.
- Measured layout layer (intrinsics, `FittedBox`, unbounded flex) — runtime M4 stub.
- Shadows/elevation tokens, Material state layers, fonts — runtime M4 stubs.
- RSC split (server components where safe) for real SSR/SEO wins — generator M3 stub.
- Source maps Dart → TSX; `@bridge/verification` visual verifier (ADR-12) and `just corpus`.
- **Stub tag refresh:** re-target all 15 stale `BRIDGE-STUB(M1–M5)` tags to real milestones and correct
  their text. (`tools/check-stubs.mjs` could additionally fail on a tag older than the current milestone.)
- `@bridge/uir` M1 and `@bridge/core` M2 stubs: implement or re-scope with an ADR.

### P4 — Open-source launch (start in parallel with P2; launch after P1 + a demo)

**Repo front door**
- README rewrite: one-line pitch, a **side-by-side GIF** (Flutter app ↔ generated Next.js), the install
  one-liner that actually works, a "Flutter Web vs FlutterBridge" table (bundle size, Lighthouse
  performance/SEO/a11y, time-to-first-paint, crawlable text — *measured*, `just measure` exists), and the
  honest "what it refuses" section kept (it is a differentiator). Move milestone history below the fold.
- `CONTRIBUTING.md` (how to add a widget mapping / adapter, with the dio adapter as the worked example),
  `CODE_OF_CONDUCT.md`, `SECURITY.md`, issue templates ("compile failure: paste `bridge build --json` /
  taxonomy output"), PR template, GitHub Discussions, labels `good first issue` / `adapter` / `widget`.
- Seed **30+ good-first-issues**: one per not-rendered widget (33 listed) and per adapter in P2-3.
- Docs site (Starlight or Docusaurus on GitHub Pages) from `docs/guide/`; a generated
  **compatibility dashboard** (widgets, adapters, language features, taxonomy of showcase apps).
- Repo description, topics (`flutter-web`, `nextjs`, `transpiler`, `migration`, `seo`), social preview image.

**Proof people can see**
- **Showcase gallery:** compile permissively-licensed public Flutter sample apps (e.g. from
  `flutter/samples`, BSD-3; credit them) and deploy each generated app to Vercel/Cloudflare Pages with a
  link to source + generated code. Start with whatever compiles with zero/few overrides; this is the
  test that matters (keep the project boundary rule: general fixes only, no app-specific names).
- A short video: `bridge build` on a real app → `next build` → Lighthouse.
- Optional: hosted playground (Dart snippet → TSX) on a small server (the analyzer needs the Flutter SDK,
  so not in-browser).

**Launch sequence** (once P0 + P1 + 3 showcase apps are live)
1. Blog post: "Why Flutter Web isn't the web, and a compiler that fixes it" — technical, honest numbers.
2. Same day: Show HN, r/FlutterDev, r/reactjs, r/nextjs, X/Bluesky Flutter & React communities, dev.to.
3. Week after: Product Hunt; submit to Awesome Flutter / awesome-nextjs; Flutter community newsletters.
4. Talks: Flutter & Friends, FlutterCon, Fluttercon India, React conf CFPs — the compiler architecture
   (UIR, determinism, refusal-by-name) is talk material.
5. Respond to every issue within 24h for the first month; turn each "my app fails" into a taxonomy run.

---

## 4. Decisions — recommended answers (accepted by the maintainer on 2026-12-17 unless changed)

The maintainer is not a programmer and asked for recommended answers. Sonnet sessions should treat these
as the decisions, and come back to the maintainer only if a decision turns out to be impossible.

**D1 — npm name (P0-3).** Checked 2026-12-17: unscoped `flutterbridge` is **taken** by an unrelated
project (a WebView CLI); `@flutterbridge/cli` and `flutter-bridge` are free. The `@bridge` org is not ours.
→ Create the free npm organisation **`flutterbridge`** and publish every package as `@flutterbridge/*`
(`@flutterbridge/cli`, `@flutterbridge/compiler`, …). Keep the terminal command `bridge`. Users install
with `npm install -g @flutterbridge/cli` or run `npx @flutterbridge/cli build`. Fallback if the org name is
refused: `@flutter-bridge/*`. Do not publish an unscoped package (avoids confusion with the existing one).
Maintainer action: create the npm account/org and an npm access token, add it as a GitHub secret.

**D2 — Override file format (P1-1).** → Overrides live in the Flutter project in a `bridge/overrides/`
folder as ordinary `.tsx`/`.ts` files. Each file starts with one line saying what it replaces, e.g.
`// @bridge-override package:app/widgets/map_view.dart#MapView`, and exports a component/function with
the same name. `bridge.json` gets nothing new (the folder is discovered). Anchors are Dart declarations
(stable, readable) — never raw node ids in the file, though `bridge inspect` may print them. Record in an ADR.

**D3 — `--partial` preview mode.** → **Yes, but only as an opt-in preview, never as a normal build.**
`bridge build --preview` emits the app with each refused piece shown as a clearly striped box saying
"Not translated: <name> (BRG3xxx)", writes it to a separate `bridge-preview/` folder, and prints the
override list. A normal `bridge build` keeps "writes nothing on error". This keeps the "never invents"
promise (the box is labelled, not a guess) while letting people *see* their app on day one — the single
most important thing for adoption. Needs an ADR amending the "writes nothing" rule for the preview path only.

**D4 — `hello_bridge` local changes (revised).** The `exclude:` block in `analysis_options.yaml` is not
accidental drift: Flutter 3.47's own tooling adds it, so discarding it does not last. → Move the project to
Flutter 3.47.0 (both workflows) and commit the block and the updated `pubspec.lock`. Done in P0-2.

**D5 — Showcase apps.** Source: `github.com/flutter/samples` (BSD-3 licence — allowed; keep its licence
and credit it). In order:
1. `material_3_demo` — pure Material 3 + theming; needs only `url_launcher`. Best first showcase.
2. `testing_app` — `provider` + `go_router`; needs the provider adapter (P2-3).
3. `form_app` — forms, `http`, `intl`, `go_router`.
4. `navigation_and_routing` — routing showcase.
Avoid until P3: `animations`, `animation_gallery`, `veggieseasons`/`cupertino_gallery` (Cupertino),
`google_maps`, shader and platform-channel samples.

**D6 — `.vscode/` open question in CLAUDE.md.** → Keep ignoring `.vscode/settings.json` (personal), and
commit `launch.json`/`tasks.json` only if they exist and contain nothing machine-specific. Low priority.

### New P0 task found while answering D5

**P0-5 Support `package:material_ui`.** The current Flutter samples import
`package:material_ui/material_ui.dart` instead of `package:flutter/material.dart` (Material is being moved
out of the framework into its own package). The catalog identifies widgets by `"library": "package:flutter/"`
(`catalog/widgets/material.json`) and nothing in the repo mentions `material_ui`. If the widgets' declaring
library is now `package:material_ui/…`, **every new-style app would be refused**. Steps: upgrade the local
Flutter SDK to the version the samples need; run `bridge build` on a copy of `testing_app`; if widgets are
not recognised, make the catalog accept both libraries (a catalog/metadata change — check ADR-18, write an
ADR if the catalog schema changes). Do this before the showcase work. Highest risk item in the plan.

## 5. How to run this with Sonnet

One task per session. Prompt template:

> Read CLAUDE.md and `docs/plan/completion-and-launch-plan.md`. Do task **P?-?** only. Read the files it
> names first. Follow the hard rules (ADR for interface changes, tagged stubs, oracle + mutants + fixture for
> every semantic claim). Run `just ci` (and `just e2e` if the generator/runtime changed) before committing.
> For compiler work, re-run the taxonomy on both app copies and report the before/after counts. Do not push.

Re-measure after each P2 task; re-order P2 by the new counts if they shift.

## 6. Viability test 1 (2026-12-17): `material_3_demo`

Source: `flutter/samples` at `0c5ca75d` (the Flutter 3.47 release, before the `material_ui` move), on a
throwaway copy.

- Setup edits: removed `resolution: workspace`, copied the `analysis_defaults` sibling package.
- Analyzer: passes (3 warnings).
- Normalizer: **1 error** (`BRG2305`, `useLightMode` forwarded across a route boundary).
- Generator, after replacing that one value with `true`: **321 errors, 15 root causes** (one bucket is 11
  unclassified `BRG3001`). Theme tokens (`BRG3010`) are 172 of them. The rest includes unsupported
  widgets/parameters, `SearchController`, slivers, popup menus and `MaterialApp.themeMode`.
- **Verdict: not passed yet, not failed.** The theme model is the single largest item, but the remainder is
  spread across many features. This sample exercises nearly every Material widget, so it is a *hard* target:
  D5's "best first showcase" was wrong. Errors hidden behind the current ones are unknown.

Next viability step: do P2-1 (theme), re-measure, and continue only if the count falls without a
comparably large set of new causes appearing. Demand test (ask Flutter developers) is still open.

### After ADR-0078 (theme seeds)

- Sample unchanged (its seed is chosen at run time): still **321** generator errors.
- Sample with its two themes given a constant seed: **149** errors, 14 root causes. All 172 theme errors are gone
  and no new cause appeared. 38 of the rest are "name with no declaration", usually knock-on effects.
- P2-1 status: (b) constant seeds done. Open: (a) theme helper functions, (c) `ThemeExtension`,
  (d) `BuildContext` theme getters, and run-time seed choice (needs an ADR-13 amendment).
