// @flutterbridge/gen-react — Target #1 — Next.js generator.
//
// ## What this package is
//
// Normalized UIR in, React source out. It is a **plugin** (ADR-8, ADR-22): the compiler never imports it, the
// host loads it by specifier, and `.dependency-cruiser.cjs` enforces that it can reach only `@flutterbridge/uir` and
// `@flutterbridge/plugin-sdk`. It cannot see the compiler, and it cannot see `@flutterbridge/core`'s VFS — so it does not
// write files. It returns them, and the host decides where bytes land (ADR-22).
//
// ## What it emits against
//
// `@flutterbridge/runtime-react`, and only its public entrypoint (INV-12/INV-13, declared as `runtimeRange` below).
// ADR-6 fixes the shape: `Row(mainAxisAlignment: spaceBetween)` becomes `<Row mainAxisAlignment="spaceBetween">`
// imported from the kit, never a bespoke flexbox `<div>` inlined here. The layout edge cases are fixed once,
// in the kit, not re-litigated in ten thousand generated files.
//
// ADR-19 fixes the division: **structure is data, behaviour is closures.** A store's shape is an object
// literal; its action bodies are real TypeScript, lowered by `internal/emit/expression.ts` and
// `statement.ts`. The kit never interprets `logic.*`, so Dart's semantics are resolved here, at compile time
// — which is why the expression emitter is the file to read first.
//
// ## What it does not do
//
// It never invents. A widget with no mapping, an operator with no faithful lowering, a `ui.Opaque`, an inline
// route destination — each is a `BRG3xxx` diagnostic and an absence in the output, not a plausible guess.
// `docs/architecture/compiler.md`: *"**error** — the program is not fit to generate from. Something would
// have to be invented."*
//
// ## Supported surface
//
// 146 Flutter/Material widgets render today (`docs/guide/supported-widgets.md`), including `ui.Element`,
// `ui.Text` (with Phase 3C/3D core `TextStyle` properties), `ui.Cond`, `ui.List`, `ui.Nodes`,
// `ui.OverrideRef`, `logic.ClassDecl` emission, `bind.*`, and `app.Store`/`Token`/`Route`. Remaining
// unmapped widgets, packages, and constructs are diagnosed with `BRG3xxx` rather than guessed at.
//
// BRIDGE-STUB(M3): rsc-split. Every emitted component carries "use client" until the rsc-safety analysis
// (Spec §3.3, ADR-15) exists to say which subtree may be server-rendered; erring client-side costs bundle
// size, erring server-side is ADR-15's privacy defect.
// BRIDGE-STUB(M4): source maps. Declared Flutter assets, density variants (`1x`/`2x`/`3x`), fonts
// (`app/fonts.css`), package assets, and supported `flutter_gen` references are migrated by the CLI host
// (`packages/cli/src/internal/assets.ts`, Phase 3B). Only Dart-to-TSX source maps remain unbuilt.

import type { BridgePlugin, GeneratorContext, GeneratorOutput, TargetGenerator } from '@flutterbridge/plugin-sdk';

import { generateProject } from './internal/pipeline.js';
import { RUNTIME_KIT_RANGE } from './internal/emit/project.js';

export { GeneratorDiagnosticCode } from './internal/diagnostics/codes.js';
export { WIDGET_MAP, mappingOf, type WidgetMapping } from './internal/emit/widgets.js';

/**
 * The React/Next.js generator.
 *
 * Pure and synchronous, as the SPI requires: a function from a program to files, with no clock, no
 * filesystem and no randomness. That is what makes determinism testable by calling it twice (ADR-22).
 */
export const reactGenerator: TargetGenerator = {
  target: 'react',

  /**
   * The kit this generator's output is written against (INV-12/INV-13, ADR-6).
   *
   * Was `0.0.x` with the note "it becomes a real range when the kit ships" — M5-C is when it ships, so
   * it is now the same constant the emitted `package.json` installs. One compatibility claim, declared
   * once: the range this generator's output is written against *is* the range a generated app depends
   * on, and two independently-maintained copies of that would eventually disagree.
   *
   * ADR-16 pins the *Next* version in the scaffolder separately, and re-decides it at the M3-T6 freeze.
   */
  runtimeRange: RUNTIME_KIT_RANGE,

  generate(context: GeneratorContext): GeneratorOutput {
    return generateProject(context);
  },
};

/**
 * The plugin the compiler's host loads at runtime.
 *
 * Shaped exactly like `@flutterbridge/widgets-material`'s: a default export with `name` and `version`, which is what
 * `PluginHost.load`'s duck-type gate accepts. It describes no widgets and generates one target; the adapter
 * does the reverse. One plugin kind, one loading path (ADR-22).
 */
export const reactPlugin: BridgePlugin = {
  name: '@flutterbridge/gen-react',
  version: '0.0.0',
  generator: reactGenerator,
};

export default reactPlugin;
