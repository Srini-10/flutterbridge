import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Diagnostic, GeneratorContext, ProgramView, WidgetCatalog } from '@flutterbridge/plugin-sdk';
import { parseUirNode, type AnyUirNode, type NodeId } from '@flutterbridge/uir';

// Test support.
//
// ## Why this builds its own ProgramView instead of importing the compiler's Program
//
// It could not import it if it wanted to — `.dependency-cruiser.cjs` forbids the plugin realm from reaching
// `@flutterbridge/compiler`, and while `tests/` is excluded from the cruise, a devDependency on the compiler would
// invert the layering the rule exists to protect and would make this package unbuildable without it.
//
// So the tests do what the SPI says a host does: hand the generator a `ProgramView` over `AnyUirNode[]`. That
// this is possible *at all* using only `@flutterbridge/uir` is itself the point ADR-22 was arguing — and it is the
// cheapest available check that the SPI does not secretly depend on the compiler.

/** A `ProgramView` over nodes in hand. The compiler's `Program` satisfies the same interface (ADR-22). */
export function programOf(nodes: readonly AnyUirNode[]): ProgramView {
  const byId = new Map<NodeId, AnyUirNode>();
  for (const node of nodes) byId.set(node.id, node);
  // Canonical order — kind, then id — which is what the compiler guarantees and every emitter relies on.
  const ordered = [...nodes].sort((a, b) => (a.kind === b.kind ? (a.id < b.id ? -1 : 1) : a.kind < b.kind ? -1 : 1));
  return {
    nodes: ordered,
    get: (id) => byId.get(id),
    has: (id) => byId.has(id),
    ofKind: <K extends AnyUirNode['kind']>(kind: K) =>
      ordered.filter((node): node is Extract<AnyUirNode, { kind: K }> => node.kind === kind),
  };
}

/** Parses an NDJSON document the way the loader does: validating every line, never casting. */
export function parseNdjson(document: string): AnyUirNode[] {
  return document
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, index) => parseUirNode(JSON.parse(line), `line ${index + 1}`));
}

/** The empty catalog. Widget facts only matter where a test exercises slots. */
export const NO_WIDGETS: WidgetCatalog = { name: 'test', priority: 0, widgets: [] };

/** A context, and the diagnostics it collected. */
export interface Harness {
  readonly context: GeneratorContext;
  readonly reported: Diagnostic[];
}

/** Builds a `GeneratorContext` over `nodes`. */
export function harness(
  nodes: readonly AnyUirNode[],
  inherited: readonly Diagnostic[] = [],
): Harness {
  const reported: Diagnostic[] = [];
  return {
    reported,
    context: {
      program: programOf(nodes),
      widgets: NO_WIDGETS,
      diagnostics: inherited,
      report: (diagnostic) => reported.push(diagnostic),
    },
  };
}

/** The real hello_bridge document, normalized — minted by `bridge_analyzer` from `fixtures/apps/hello_bridge`. */
export function helloBridge(): AnyUirNode[] {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/hello_bridge.normalized.ndjson', import.meta.url));
  return parseNdjson(readFileSync(path, 'utf8'));
}

/**
 * The real `examples/counter` document, normalized — minted by `bridge_analyzer` from the example app.
 *
 * The subject of the browser suite, and therefore the right fixture for the defects that suite found: a
 * hand-authored node graph would assert about a program shape the compiler does not actually produce, and
 * both M5-D defects were in the gap between "the emitter handles this node" and "the app it produces runs".
 */
export function counter(): AnyUirNode[] {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/counter.normalized.ndjson', import.meta.url));
  return parseNdjson(readFileSync(path, 'utf8'));
}

/** The file at `path` in an emitted project, or `undefined`. */
export function fileAt(files: readonly { path: string; contents: string }[], path: string): string | undefined {
  return files.find((file) => file.path === path)?.contents;
}

// ── the real build-proof pipeline (M3-D, extended M7-F) ─────────────────────────────────────────────
//
// Shared by every test that needs the whole chain — Flutter source → analyzer → `bridge normalize` →
// generator → `tsc` — over a committed, analyzer-produced golden. One copy, so a fixture beyond
// `layout_proof.ndjson` (M7-F's `promoted_counter.normalized.ndjson`) does not re-derive the tricky half
// of this: the check-only tsconfig that resolves the kit's real source and `tsc.js` directly, not the
// shell-script shim that fails silently on Windows (see `build.test.ts`'s own comment on that, kept
// there rather than duplicated here).

// A string path, not `new URL('.', import.meta.url)`: under jsdom `URL` is jsdom's, which `fileURLToPath` rejects.
const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, '..');
const repoRoot = join(packageRoot, '..', '..', '..');
const runtimeSrc = join(packageRoot, '..', '..', 'runtimes', 'react', 'src', 'index.ts');
const cli = join(repoRoot, 'packages', 'cli', 'bin', 'bridge.mjs');

const temporaries: string[] = [];

/** Removes every temporary directory this module created. Call once, from the caller's own `afterAll`. */
export function cleanupBuildProofTemporaries(): void {
  for (const dir of temporaries) rmSync(dir, { recursive: true, force: true });
  temporaries.length = 0;
}

/**
 * Runs `golden` — a raw, analyzer-produced NDJSON document — through the real compiler (N1–N11), via the
 * `bridge` CLI. Shelled, not imported: the generator does not depend on the compiler and must not start
 * now, even in a test — `bridge normalize` is the same entry point an author uses.
 */
export function compiledFrom(golden: string): AnyUirNode[] {
  const dir = mkdtempSync(join(tmpdir(), 'bridge-compile-'));
  temporaries.push(dir);
  const raw = join(dir, 'raw.ndjson');
  const out = join(dir, 'normalized.ndjson');
  writeFileSync(raw, golden);
  execFileSync('node', [cli, 'normalize', raw, '--out', out], { stdio: 'pipe' });
  return parseNdjson(readFileSync(out, 'utf8'));
}

/** Writes the emitted project to a temp directory and returns its root. */
export function materialise(files: readonly { path: string; contents: string }[]): string {
  const root = mkdtempSync(join(tmpdir(), 'bridge-emit-'));
  temporaries.push(root);
  for (const file of files) {
    const full = join(root, file.path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, file.contents);
  }
  return root;
}

/**
 * A tsconfig for the check — not the one the app ships with.
 *
 * It maps the workspace packages by path so `tsc` resolves the *real* kit source rather than a stub, and
 * drops the `next` plugin, which is a language-server concern `tsc` ignores anyway.
 */
export function writeCheckTsconfig(root: string): string {
  const path = join(root, 'tsconfig.check.json');
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          lib: ['ES2023', 'DOM', 'DOM.Iterable'],
          jsx: 'react-jsx',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          esModuleInterop: true,
          baseUrl: '.',
          paths: {
            '@/*': ['./src/*'],
            '@flutterbridge/runtime-react': [runtimeSrc.replace(/\.ts$/, '')],
            react: [join(packageRoot, 'node_modules', '@types', 'react', 'index.d.ts').replace(/\.d\.ts$/, '')],
            'react/jsx-runtime': [
              join(packageRoot, 'node_modules', '@types', 'react', 'jsx-runtime.d.ts').replace(/\.d\.ts$/, ''),
            ],
          },
        },
        include: ['app/**/*.ts', 'app/**/*.tsx', 'src/**/*.ts', 'src/**/*.tsx'],
      },
      null,
      2,
    )}\n`,
  );
  return path;
}

/**
 * Type-checks the emitted `files` against the real runtime kit. Throws (via `expect.unreachable`,
 * imported by the caller) with the compiler's own output and a dump of every file, on failure.
 *
 * **`node typescript/lib/tsc.js`, not the `.bin/tsc` shim.** The shim is a shell script on Windows, and
 * the executable npm writes beside it is `tsc.cmd` — which `execFileSync` also refuses, because Node
 * blocks `.bat`/`.cmd` without `shell: true` (the CVE-2024-27980 mitigation). `tsc.js` is a plain
 * JavaScript entry point; running it with the Node already executing the test needs no shim, no shell
 * and no quoting, and behaves identically on every platform.
 */
export function typecheckEmitted(files: readonly { path: string; contents: string }[]): void {
  const root = materialise(files);
  const tsconfig = writeCheckTsconfig(root);
  const tsc = join(packageRoot, 'node_modules', 'typescript', 'lib', 'tsc.js');
  try {
    execFileSync(process.execPath, [tsc, '-p', tsconfig], { stdio: 'pipe', cwd: root });
  } catch (error) {
    const failure = error as { stdout?: Buffer; stderr?: Buffer };
    const output = `${failure.stdout?.toString() ?? ''}${failure.stderr?.toString() ?? ''}`;
    const dump = files.map((file) => `\n──── ${file.path}\n${file.contents}`).join('');
    throw new Error(`the emitted project does not typecheck:\n${output}\n${dump}`);
  }
}

/** The real `fixtures/apps/promoted_counter` document, raw analyzer output (M7-F) — not yet normalized. */
export function promotedCounterRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/promoted_counter.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/inline_push_props` document, raw analyzer output (M7-G) — not yet normalized. */
export function inlinePushPropsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/inline_push_props.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/inline_push_dynamic` document, raw analyzer output (M14) — not yet normalized. */
export function inlinePushDynamicRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/inline_push_dynamic.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_basic` document, raw analyzer output (M14) — not yet normalized. */
export function riverpodBasicRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_basic.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_state_notifier` document, raw analyzer output (M14) — not yet normalized. */
export function riverpodStateNotifierRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_state_notifier.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_family` document, raw analyzer output (M14) — not yet normalized. */
export function riverpodFamilyRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_family.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_watch` document, raw analyzer output (M14) — not yet normalized. */
export function riverpodWatchRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_watch.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/top_level_closure_locals` document, raw analyzer output (M14) — not yet normalized. */
export function topLevelClosureLocalsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/top_level_closure_locals.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/void_expression_bodies` document, raw analyzer output — not yet normalized. */
export function voidExpressionBodiesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/void_expression_bodies.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_async_value` document, raw analyzer output — not yet normalized. */
export function riverpodAsyncValueRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_async_value.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_async_value_widget_position` document, raw analyzer output — not yet normalized. */
export function riverpodAsyncValueWidgetPositionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_async_value_widget_position.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_notifier` document, raw analyzer output — not yet normalized. */
export function riverpodNotifierRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_notifier.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_consumer` document, raw analyzer output — not yet normalized. */
export function riverpodConsumerRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_consumer.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_consumer_unsupported_body` document, raw analyzer output — not yet normalized. */
export function riverpodConsumerUnsupportedBodyRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_consumer_unsupported_body.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_select` document, raw analyzer output — not yet normalized. */
export function riverpodSelectRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_select.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_provider_scope_overrides` document, raw analyzer output — not yet normalized. */
export function riverpodProviderScopeOverridesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_provider_scope_overrides.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_family_member_overrides` document, raw analyzer output — not yet normalized. */
export function riverpodFamilyMemberOverridesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_family_member_overrides.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_provider_scope_overrides_unsupported` document, raw analyzer output — not yet normalized. */
export function riverpodProviderScopeOverridesUnsupportedRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_provider_scope_overrides_unsupported.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_nullable_project_type` document, raw analyzer output — not yet normalized. */
export function riverpodNullableProjectTypeRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_nullable_project_type.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/string_buffer_semantics` document, raw analyzer output — not yet normalized. */
export function stringBufferSemanticsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/string_buffer_semantics.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/string_buffer_refusal` document, raw analyzer output — not yet normalized. */
export function stringBufferRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/string_buffer_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/int_to_string_semantics` document, raw analyzer output — not yet normalized. */
export function intToStringSemanticsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/int_to_string_semantics.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/int_to_string_refusal` document, raw analyzer output — not yet normalized. */
export function intToStringRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/int_to_string_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/numeric_methods_semantics` document, raw analyzer output — not yet normalized. */
export function numericMethodsSemanticsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/numeric_methods_semantics.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/builder_body_locals` document, raw analyzer output — not yet normalized. */
export function builderBodyLocalsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/builder_body_locals.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/builder_body_locals_unsupported` document, raw analyzer output — not yet normalized. */
export function builderBodyLocalsUnsupportedRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/builder_body_locals_unsupported.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_builder_body_locals` document, raw analyzer output — not yet normalized. */
export function riverpodBuilderBodyLocalsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_builder_body_locals.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/riverpod_async_value_widget_when_unsupported` document, raw analyzer output — not yet normalized. */
export function riverpodAsyncValueWidgetWhenUnsupportedRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/riverpod_async_value_widget_when_unsupported.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/async_push_guard` document, raw analyzer output (M7-H) — not yet normalized. */
export function asyncPushGuardRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/async_push_guard.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/local_store` document, raw analyzer output (M7-N) — not yet normalized. */
export function localStoreRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/local_store.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/structured_build` document, raw analyzer output (M8-B) — not yet normalized. */
export function structuredBuildRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/structured_build.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/cross_package_app` document, raw analyzer output (M8-F) — not yet normalized. */
export function crossPackageAppRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/cross_package_app.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/local_variables` document, raw analyzer output (M8-N) — not yet normalized. */
export function localVariablesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/local_variables.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/catch_clause` document, raw analyzer output (M8-S) — not yet normalized. */
export function catchClauseRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/catch_clause.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/module_emission` document, raw analyzer output (ADR-29, M8-U) — not yet normalized. */
export function moduleEmissionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/module_emission.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/numeric_sdk` document, raw analyzer output (M8-V) — not yet normalized. */
export function numericSdkRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/numeric_sdk.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/transitive_actions` document, raw analyzer output (M8-O) — not yet normalized. */
export function transitiveActionsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/transitive_actions.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/switch_expression` document, raw analyzer output (M8-Y) — not yet normalized. */
export function switchExpressionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/switch_expression.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/enum_values` document, raw analyzer output (M8-Z) — not yet normalized. */
export function enumValuesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/enum_values.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/loop_variables` document, raw analyzer output (M9-A) — not yet normalized. */
export function loopVariablesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/loop_variables.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/multi_loop_variables` document, raw analyzer output (M9-B) — not yet normalized. */
export function multiLoopVariablesRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/multi_loop_variables.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/growing_scope` document, raw analyzer output (M9-C) — not yet normalized. */
export function growingScopeRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/growing_scope.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/dialog_destinations` document, raw analyzer output (M9-D) — not yet normalized. */
export function dialogDestinationsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/dialog_destinations.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/widget_collection_for_identity` document, raw analyzer output (M9-F) — not yet normalized. */
export function widgetCollectionForIdentityRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/widget_collection_for_identity.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/snackbar_presentation` document, raw analyzer output (M9-G, ADR-0030) — not yet normalized. */
export function snackbarPresentationRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/snackbar_presentation.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/unmodelled_class_member` document, raw analyzer output (M9-J) — not yet normalized. */
export function unmodelledClassMemberRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/unmodelled_class_member.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/class_type_emission` document, raw analyzer output (ADR-0034, M9-M) — not yet normalized. */
export function classTypeEmissionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/class_type_emission.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/immutable_field_reads` document, raw analyzer output (ADR-0035, M9-N) — not yet normalized. */
export function immutableFieldReadsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/immutable_field_reads.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/structural_class_construction` document, raw analyzer output (ADR-0036, M9-O) — not yet normalized. */
export function structuralClassConstructionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/structural_class_construction.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/named_structural_construction` document, raw analyzer output (ADR-0037, M9-P) — not yet normalized. */
export function namedStructuralConstructionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/named_structural_construction.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/bounded_getter_execution` document, raw analyzer output (ADR-0038, M9-Q) — not yet normalized. */
export function boundedGetterExecutionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/bounded_getter_execution.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/m9_class_closure` document, raw analyzer output (M9-R final closure) — not yet normalized. */
export function m9ClassClosureRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/m9_class_closure.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/method_call_refusal` document, raw analyzer output — not yet normalized.
 * Originally captured for the M9-R closure fix; its own method now carries an optional parameter (ADR-0039
 * excludes it from the M10-A subset) so it keeps proving the identical refusal for a method that stays
 * genuinely unsupported even after M10-A ships bounded method execution.
 */
export function methodCallRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/method_call_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/instance_method_execution` document, raw analyzer output (ADR-0039, M10-A) — not yet normalized. */
export function instanceMethodExecutionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/instance_method_execution.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/member_helper_composition` document, raw analyzer output (ADR-0040, M10-B) — not yet normalized. */
export function memberHelperCompositionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/member_helper_composition.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/method_argument_semantics` document, raw analyzer output (ADR-0041, M10-C) — not yet normalized. */
export function methodArgumentSemanticsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/method_argument_semantics.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/method_return_semantics` document, raw analyzer output (ADR-0042, M10-D) — not yet normalized. */
export function methodReturnSemanticsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/method_return_semantics.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/optional_method_parameters` document, raw analyzer output (ADR-0043, M10-E) — not yet normalized. */
export function optionalMethodParametersRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/optional_method_parameters.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/safe_navigation_member_access` document, raw analyzer output (ADR-0044, M10-F) — not yet normalized. */
export function safeNavigationMemberAccessRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/safe_navigation_member_access.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/static_method_access` document, raw analyzer output (ADR-0045, M11-A) — not yet normalized. */
export function staticMethodAccessRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/static_method_access.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/async_method_await` document, raw analyzer output (ADR-0046, M11-B) — not yet normalized. */
export function asyncMethodAwaitRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/async_method_await.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/action_scope` document, raw analyzer output (M11-C) — not yet normalized. */
export function actionScopeRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/action_scope.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/render_tree_callback_identity` document, raw analyzer output (M11-D) — not yet
 * normalized.
 */
export function renderTreeCallbackIdentityRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/render_tree_callback_identity.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/render_tree_callback_shadow_refusal` document, raw analyzer output (M11-D) —
 * not yet normalized.
 */
export function renderTreeCallbackShadowRefusalRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/render_tree_callback_shadow_refusal.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/m11e_project_widget_composition` document, raw analyzer output (M11-E,
 * ADR-0047) — not yet normalized.
 */
export function projectWidgetCompositionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/m11e_project_widget_composition.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/m11e_project_widget_name_collision` document, raw analyzer output (M11-E,
 * ADR-0047) — not yet normalized.
 */
export function projectWidgetNameCollisionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/m11e_project_widget_name_collision.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/m11f_callback_parameter_identity` document, raw analyzer output (M11-F) — not
 * yet normalized.
 */
export function callbackParameterIdentityRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/m11f_callback_parameter_identity.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/**
 * The real `fixtures/apps/m11f_callback_parameter_collision` document, raw analyzer output (M11-F) —
 * not yet normalized.
 */
export function callbackParameterCollisionRaw(): string {
  const path = fileURLToPath(
    new URL('../../../../fixtures/uir/m11f_callback_parameter_collision.ndjson', import.meta.url),
  );
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/mutable_capture` document, raw analyzer output (M11-G) — not yet normalized. */
export function mutableCaptureRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/mutable_capture.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/opaque_refusal` document, raw analyzer output (M11-I, plan Phase C) — not yet normalized. */
export function opaqueRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/opaque_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/builder_refusal` document, raw analyzer output (M11-I) — not yet normalized. */
export function builderRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/builder_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/builder_expansion` document, raw analyzer output (M11-I) — not yet normalized. */
export function builderExpansionRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/builder_expansion.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/jsx_child_positions` document, raw analyzer output (M11-I) — not yet normalized. */
export function jsxChildPositionsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/jsx_child_positions.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/sdk_lowering` document, raw analyzer output (M11-I) — not yet normalized. */
export function sdkLoweringRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/sdk_lowering.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/sdk_collection_refusal` document, raw analyzer output (M11-I) — not yet normalized. */
export function sdkCollectionRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/sdk_collection_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/lifecycle_refusal` document, raw analyzer output (M11-I) — not yet normalized. */
export function lifecycleRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/lifecycle_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/lifecycle_erasable` document, raw analyzer output (M11-I) — not yet normalized. */
export function lifecycleErasableRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/lifecycle_erasable.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/reserved_identifiers` document, raw analyzer output (M11-I) — not yet normalized. */
export function reservedIdentifiersRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/reserved_identifiers.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/subclass_construction_refusal` document, raw analyzer output (M11-I) — not yet normalized. */
export function subclassConstructionRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/subclass_construction_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/int_bit_operators` document, raw analyzer output (M11-I) — not yet normalized. */
export function intBitOperatorsRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/int_bit_operators.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/int_bit_refusal` document, raw analyzer output (M11-I) — not yet normalized. */
export function intBitRefusalRaw(): string {
  const path = fileURLToPath(new URL('../../../../fixtures/uir/int_bit_refusal.ndjson', import.meta.url));
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/collection_mutation` document, raw analyzer output (M11, ADR-0051) — not yet normalized. */
export function collectionMutationRaw(): string {
  const path = join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'collection_mutation.ndjson');
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/lifecycle_lowering` document, raw analyzer output (M11, ADR-0052) — not yet normalized. */
export function lifecycleLoweringRaw(): string {
  const path = join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'lifecycle_lowering.ndjson');
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/widget_param_defaults` document, raw analyzer output (M11, ADR-0053) — not yet normalized. */
export function widgetParamDefaultsRaw(): string {
  const path = join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'widget_param_defaults.ndjson');
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/sdk_semantics` document, raw analyzer output (M11, ADR-0054) — not yet normalized. */
export function sdkSemanticsRaw(): string {
  const path = join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'sdk_semantics.ndjson');
  return readFileSync(path, 'utf8');
}

/** The real `fixtures/apps/project_statics_refusal` document, raw analyzer output (M12) — not yet normalized. */
export function projectStaticsRefusalRaw(): string {
  return readFileSync(join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'project_statics_refusal.ndjson'), 'utf8');
}
