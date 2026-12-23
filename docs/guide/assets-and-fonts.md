# Flutter assets & fonts

FlutterBridge preserves declared Flutter resources from `pubspec.yaml` into the generated Next.js project under `public/assets/`.

## Supported features

- **`flutter.assets`**: individual files, directories, and nested directories resolved from the Flutter project root. Duplicate declarations resolving to the same file are copied once.
- **Image density variants**: Flutter density folders (`2.0x/`, `3.0x/`, etc.) are grouped under their logical base asset key (e.g. `images/logo.png`). The runtime `Image` widget emits an HTML `srcSet` (`/assets/images/logo.png 1x, /assets/images/2.0x/logo.png 2x, /assets/images/3.0x/logo.png 3x`).
- **`flutter.fonts`**: family names, asset file paths (`.woff2`, `.woff`, `.ttf`, `.otf`), explicit `weight` (`100`–`900`), and `style` (`normal` / `italic`). Copies font files into `public/assets/`, emits `app/fonts.css` with exact `@font-face` rules, and imports it in `app/layout.tsx`. Undeclared weights/styles are never invented.
- **Package-provided assets**: `packages/<pkg>/<path>` entries resolved strictly through `.dart_tool/package_config.json` inside that package's root (never escaping the package root).
- **`flutter_gen` (partial)**: parses unambiguous `AssetGenImage` and `FontFamily` declarations in `lib/gen/assets.gen.dart` and `lib/gen/fonts.gen.dart` **only** when backed by a copied/declared asset or font.

## Diagnostics

| Code | Severity | Meaning |
| --- | --- | --- |
| `BRG3040` | error | Declared asset file or directory does not exist |
| `BRG3041` | warning | Density variant present without a base `1.0x` asset |
| `BRG3042` | error | Asset or font path escapes the allowed project/package root |
| `BRG3043` | error | Declared font file does not exist |
| `BRG3044` | warning | Duplicate or conflicting font `(family, weight, style)` declaration |
| `BRG3045` | error | Invalid font weight, style, or unsupported font file extension |
| `BRG3046` | error/warning | Unresolved package-provided asset or unbacked `flutter_gen` reference |

## Current limitations

- Dynamic/computed asset paths remain refused at compile time (`BRG3012`).
- Ambiguous `flutter_gen` expressions or custom font subsets are not inferred automatically.
- Browser visual verification of font rendering is only performed for E2E fixtures — not automatically across all 126 corpus apps.
