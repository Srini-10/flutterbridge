# Contributing to FlutterBridge

Thank you for helping make FlutterBridge more useful! Every contribution — bug reports, widget mappings, package adapters, or documentation — is welcome.

## Prerequisites

- **Node.js** `>= 20` and **pnpm** `11.11.0`
- **Flutter SDK** `>= 3.47.0` (includes Dart `3.13.0`)
- **just** (optional, runs the recipes in `justfile`)

## Local Setup

```bash
git clone https://github.com/Srini-10/flutterbridge.git
cd flutterbridge
pnpm install --frozen-lockfile
just ci
```

If you change the analyzer, compiler, generator, or runtime, also run the Playwright browser suite:

```bash
pnpm --filter @flutterbridge/e2e exec playwright install chromium
just e2e
```

## Core Rules

1. **Never invent behaviour.** Check how real Flutter behaves in a scratch project and add a test.
2. **One source of truth for widget metadata.** Add widget slots, children props, and transparency rules to `catalog/widgets/material.json`, then run `pnpm run codegen`.
3. **Never silently drop unsupported features.** Unmapped widgets/APIs must report a clear diagnostic rather than emitting a broken fallback.

## How to Add a Widget Mapping

1. If the widget has child slots (`child`, `body`, `sliver`, etc.) or an ordered children list (`children`, `slivers`, `actions`), declare it in `catalog/widgets/material.json` and run `pnpm run codegen`.
2. Add the React component in `packages/runtimes/react/src/internal/widgets/` and export it from `packages/runtimes/react/src/index.ts`.
3. Map the Flutter widget to that runtime component in `packages/generators/react/src/internal/emit/widgets.ts` and remove it from `packages/generators/react/src/internal/emit/unsupported.ts` if present.
4. Add a runtime unit test (`packages/runtimes/react/tests/`) and a build-proof test (`packages/generators/react/tests/`).

## How to Add a Package Adapter

Look at `packages/runtimes/react/src/internal/packages/http.ts` and `packages/generators/react/src/internal/emit/package_kit.ts` as worked examples:

1. Implement the browser-backed runtime API in `packages/runtimes/react/src/internal/packages/<pkg>.ts` and export it from `packages/runtimes/react/src/index.ts`.
2. Register package classes in `KIT_PACKAGE_CLASSES` (`package_kit.ts`), lowercase runtime exports in `GENERATED_NAMES` (`module.ts`), and top-level calls in `expression.ts`.
3. Remove the package from `UNSUPPORTED_PACKAGES` (`packages/generators/react/src/internal/emit/packages.ts`) if listed.
4. Add unit and `tsc` build-proof tests, then run `just ci && just e2e`.
