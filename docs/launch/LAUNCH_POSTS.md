# FlutterBridge — Launch & Validation Drafts (P4)

Every number below is measured on `origin/main` (`d1c4737`) and `v0.1.0` published on npm.
Review, adjust tone if needed, and post from your own accounts.

---

## 1. Show HN

**Title:** Show HN: FlutterBridge – A deterministic Flutter → Next.js compiler (v0.1.0)

**Text:**
I built FlutterBridge, an open-source compiler that reads a Flutter project's resolved Dart element model and emits a real React/Next.js project — real DOM, SSR, SEO, and code you own.

It is **not** a rewrite tool and **not** an LLM wrapper. The analyzer produces a target-neutral intermediate representation (UIR), runs 11 normalization passes, and lowers it to React/Next.js. Two properties are tested across Linux, macOS, and Windows:

- **Deterministic:** same source → byte-identical output.
- **Fixed point:** `normalize(normalize(x)) == normalize(x)`.

What makes it different from typical converters: **it refuses to guess.** If a construct has no faithful lowering, `bridge build` stops and prints a diagnostic naming the missing capability and owning layer (or `--preview` writes `bridge-preview/` with visible placeholder boxes, and `bridge overrides scaffold` generates typed override stubs).

Try it (requires Flutter SDK + Node):
```bash
npm install -g @flutterbridge/cli
cd your-flutter-app
bridge init && bridge doctor && bridge build
```

Honest v0.1.0 status:
- 146 Flutter/Material widgets supported (15 recognised-only)
- Adapters for `provider`, `flutter_bloc`/`bloc`, `http`, `shared_preferences`, `url_launcher`, `intl`, `dio`, `go_router`, `gap`, `cached_network_image`, `flutter_svg`, `google_fonts`, and a Riverpod subset
- Verified on Chromium with 109 Playwright E2E tests, 707 Dart tests, and 986 `@flutterbridge/gen-react` tests
- `examples/counter` compiles with zero diagnostics
- Large production apps do **not** compile end to end yet (`material_3_demo` stops at 47 generator errors across 13 root causes, down from 321 raw / 149 seeded)

Repo: https://github.com/Srini-10/flutterbridge
npm: https://www.npmjs.com/package/@flutterbridge/cli

I'd love feedback from Flutter teams who have struggled with Flutter Web SEO, bundle size, or DOM accessibility: which missing widgets, packages, or Dart patterns block your apps most?

---

## 2. r/FlutterDev (Feedback & Validation Post)

**Title:** I built an open-source Flutter → Next.js compiler (v0.1.0 on npm) — honest status & looking for real-world blockers

**Body:**
Flutter Web is great for app-like canvases, but teams still hit real pain with SEO, initial download size, text selection, and native DOM/a11y integration.

I've been building **FlutterBridge**, a deterministic compiler that reads Dart's resolved analyzer model and emits a real Next.js app (no canvas, no LLM guessing). When it hits something it can't translate faithfully, it tells you by name instead of silently faking it.

It's now installable via npm:
```bash
npm install -g @flutterbridge/cli
cd my-flutter-app && bridge doctor
```

Where v0.1.0 actually stands (no hype):
- **146** Flutter/Material widgets supported (`15` recognised-only)
- Package adapters: `provider`, `flutter_bloc`/`bloc`, `http`, `shared_preferences`, `url_launcher`, `intl`, `dio`, `go_router`, `gap`, `cached_network_image`, `flutter_svg`, `google_fonts`, and a Riverpod subset
- **Byte-identical** output verified across Linux, macOS, and Windows in CI
- **109** Playwright browser E2E tests
- Not ready for full production apps yet: `examples/counter` compiles cleanly, and Flutter's `material_3_demo` is down to **47** generator errors (from 321 raw / 149 seeded)

Two quick questions for anyone willing to reply:
1. Would a tool like this actually solve a problem you have, or is Flutter Web good enough for your use case?
2. Which packages or widgets would matter most to you first?

GitHub: https://github.com/Srini-10/flutterbridge

---

## 3. X / Bluesky Thread (3 short posts)

**Post 1/3:**
FlutterBridge v0.1.0 is live on npm!

A deterministic Flutter → Next.js compiler: real DOM, SSR, SEO, and code you own. No canvas, no LLM guesswork — anything it can't lower faithfully is refused by name.

`npm install -g @flutterbridge/cli`
https://github.com/Srini-10/flutterbridge

**Post 2/3:**
What's in v0.1.0 (honest numbers):
- 146 supported widgets (15 recognised-only)
- Adapters: provider, flutter_bloc, http, shared_preferences, url_launcher, intl, dio, go_router, gap, cached_network_image, flutter_svg, google_fonts, Riverpod subset
- Byte-identical across Linux/macOS/Windows CI
- 109 Playwright E2E tests

**Post 3/3:**
Early honest caveat: large real apps don't compile end-to-end yet (`material_3_demo` is down from 321 raw / 149 seeded errors to 47 generator errors).

If you're a Flutter dev hitting Flutter Web SEO or bundle-size limits, reply with the packages/widgets blocking you most — I'm prioritizing real-world blockers next!

---

## 4. Technical Blog Post Outline — "Why Flutter Web isn't the web, and a compiler that fixes it"

1. **The problem:** Flutter Web draws to CanvasKit/skwasm — great for app UI fidelity, hard for SEO, crawlability, bundle weight, browser extensions, and native DOM ergonomics.
2. **Why not another rewrite or LLM prompt?** Non-deterministic output, unverified semantics, silent bugs when code diverges from Flutter.
3. **Architecture:** Dart resolved element model → layered UIR → 11 normalization passes → target generators (React/Next.js today).
4. **Determinism & Fixed Point:** Why `normalize(normalize(x)) == normalize(x)` and cross-OS byte identity matter.
5. **Refusal as a feature:** Why stopping with a named diagnostic beats emitting broken code — plus `--preview` and `bridge overrides scaffold` as escape hatches.
6. **Current honest numbers (v0.1.0):** 146 widgets, 13 adapters, 707 Dart tests, 986 gen-react tests, 109 Playwright tests, `material_3_demo` 321 → 149 → 47 errors.
7. **What's next & how to contribute:** Real-world showcase apps, cloud adapters (`supabase_flutter`, `firebase_*`), and the remaining 15 recognised-only widgets.
