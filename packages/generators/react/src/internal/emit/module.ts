// The module builder — one emitted file, and the two resolvers every emitter goes through.
//
// ## Why imports and symbols are resolved here and not at the call site
//
// An emitter deep in a UI tree discovers it needs `useSignal` while it is halfway through a JSX attribute. It
// cannot write an import there. So it *declares* the need — `module.use('@flutterbridge/runtime-react', 'useSignal')`
// — and gets back the local name to write. The import block is rendered at the end, from the accumulated set.
//
// That indirection buys the two properties the milestone is judged on:
//
// - **Determinism.** Imports are emitted sorted by specifier, then by imported name — never in discovery
//   order, which depends on the order a tree happened to be walked. Two runs produce the same bytes; a
//   refactor of the walk order produces the same bytes.
// - **Correctness under collision.** Two Flutter classes can both be called `Item`. The symbol resolver
//   renames the second (`Item2`) rather than emitting a file that shadows one with the other. A generator
//   that let them collide would emit code that compiles and references the wrong type.
//
// ## Why not a real AST + printer (ts-morph, babel)
//
// It was considered and refused. A printer is a large dependency in the plugin realm — where ADR-8 lint-bans
// I/O and the whole point is a narrow, auditable surface — and it would make the emitted text a function of
// *its* version, so a dependency bump would rewrite every generated file in the corpus. The output here is
// small, its shape is fixed by the emitters, and formatting is settled by construction rather than by a pass
// over a tree (see `writeTo`).

import { GeneratorDiagnosticCode } from '../diagnostics/codes.js';

/** Anything an emitted file needs from another module. */
export interface ImportRequest {
  /** The module specifier, e.g. `@flutterbridge/runtime-react`. */
  readonly from: string;
  /** The exported name. */
  readonly name: string;
  /** Whether it is only a type. Type-only imports are grouped into `import type { ... }`. */
  readonly typeOnly: boolean;
  /**
   * The local identifier this import is bound to, when it differs from {@link name} — two different
   * modules can export a same-named function (M8-U: two Dart files can each declare a top-level function
   * with the identical name), and importing both into one consuming file needs `import { name as alias }`
   * for the second. Absent when no collision required one.
   */
  readonly alias?: string;
}

/** Reserved words and globals a generated identifier must never be. */
const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'as', 'implements', 'interface', 'let', 'package', 'private', 'protected', 'public',
  'static', 'yield', 'await', 'async', 'undefined', 'NaN', 'Infinity', 'globalThis', 'window', 'document',
]);

/**
 * Names the *generated code itself* binds or calls unqualified, which a user identifier must therefore never be.
 *
 * A Dart State field called `signal` (wifi strength) became `const [signal] = useState(() => signal(0))` — a
 * reference to itself before it is initialised; a local called `delay` shadowed the kit's `delay` in the handler
 * that awaited it. Both failed `tsc` (TS7022, TS2349) rather than silently, but only when `tsc` ran, and neither
 * said which of the author's names was the problem. `identifierOf` now renames such a name (`signal_`), the same
 * treatment a reserved word gets.
 *
 * Three groups, all deliberate:
 *
 *   - `arguments` and `eval`: legal Dart names, illegal binding names in a module (strict mode, TS1215);
 *   - `props`: the component function's own parameter, which a State field would shadow;
 *   - every **lowercase-initial value export of `@flutterbridge/runtime-react`**, plus the React hooks the generator uses.
 *     Capitalised exports are widgets and types, and a Dart variable is not named `Column`. This list is copied,
 *     because the generator must not import the kit (ADR-19), and a copy drifts — `runtime_names.test.ts`
 *     compares it with the kit's actual exports and fails when the kit gains one.
 */
const GENERATED_NAMES: ReadonlySet<string> = new Set([
  'arguments', 'eval', 'props',
  'useState', 'useRef', 'useEffect', 'useMemo', 'useCallback', 'useContext', 'useReducer',
  'alignItems', 'alignmentStyle', 'alphaBlend', 'aspectRatioStyle', 'batch', 'borderRadiusStyle', 'boxShapeStyle',
  'clipStyle', 'componentDefault', 'constraintStyle', 'controlStyle', 'createRouter', 'createTheme',
  'createThemeSurface', 'cssColor', 'decorationStyle', 'defineStore', 'delay', 'derived', 'dartToString', 'dartDebugPrint', 'widgetNodes', 'applyFormatters', 'dioFromJson', 'dioToJson', 'dartIndex', 'dartToStringDynamic', 'doubleToString',
  'edgeInsetsStyle', 'effect', 'elevationOverlay', 'extent', 'flexDirection', 'formatColor', 'fractionStyle',
  'instantiateStore', 'intrinsicStyle', 'isRepresentableAlignment', 'justifyContent', 'mainAxisExtent',
  'mergeStyles', 'matchPath', 'objectFit', 'overflowBoxStyle', 'parseColor', 'resolveImage', 'safeAreaStyle', 'shadowStyle',
  'signal', 'sizeStyle', 'stateLayer', 'subscribe', 'surfaceTintOpacity', 'textAlign', 'transitionStyle',
  'typographyIfDefined', 'untracked', 'useAssetManifest', 'useDerived', 'useLocalStore', 'useMountEffect',
  'useMounted', 'useRouter', 'useSignal', 'useSignalEffect', 'useSnackbarHost', 'useStore', 'useTheme',
  'useThemeSurface', 'useUnmountEffect', 'useUpdateEffect', 'withOpacity', 'wrapAlignItems',
  'httpDelete', 'httpGet', 'httpPatch', 'httpPost', 'httpPut', 'canLaunchUrl', 'launchUrl', 'useProviderWatch',
  'intAdd', 'intAnd', 'intMod', 'intMul', 'intNot', 'intOr', 'intShl', 'intShr', 'intSub', 'intTruncDiv', 'intUshr',
  'intXor', 'numMod', 'numTruncDiv', 'numRound', 'numFloor', 'numCeil', 'numTruncate', 'numClamp', 'numRoundToDouble', 'numFloorToDouble', 'numTruncateToDouble', 'intToRadixString',
  'dartIs', 'dartRecordEquals', 'dartIsRecord', 'dartRuntimeType', 'dartIntParse', 'dartIntTryParse', 'dartDoubleParse', 'dartDoubleTryParse', 'DartDateTime', 'DartDeepCollectionEquality', 'DartStringBuffer', 'DartTimer', 'DartArgumentError', 'DartError', 'DartException', 'DartFormatException', 'DartRangeError', 'DartStateError', 'DartTimeoutException', 'DartUnimplementedError', 'DartUnsupportedError', 'isDartError', 'isDartException', 'listFirstWhere', 'listLastWhere', 'listSingleWhere', 'listFold', 'listReduce', 'listExpand', 'listIndexWhere', 'listTakeWhile', 'listSkipWhile', 'listFollowedBy', 'listToSet', 'listElementAt', 'listEvery', 'listSingle', 'listFirstOrNull', 'listLastOrNull', 'listFrom', 'listGenerate', 'listFilled', 'setUnion', 'setIntersection', 'setDifference', 'setContainsAll', 'setFrom', 'mapForEach', 'mapUpdate', 'mapRemoveWhere', 'mapMap', 'mapFrom', 'mapFromEntries', 'mapEntry', 'dartHash', 'dartHashAll', 'dartConstToken', 'dartThrow', 'dartEntry', 'dartAs', 'unawaited', 'touchAfter', 'strCodeUnitAt', 'strPadLeft', 'strPadRight', 'strRepeat', 'strReplaceAll', 'strReplaceFirst', 'strSubstring', 'useDefaults', 'useDidUpdateWidget', 'useInitState', 'useLifecycle', 'versionOf', 'inheritOwners', 'notifyMutation', 'defaultCompare', 'listAdd', 'listAddAll', 'listAny', 'listClear', 'listContains',
  'listFirst', 'listInsert', 'listInsertAll', 'listLast', 'listMap', 'listRemove', 'listRemoveAt', 'listRemoveLast',
  'listRemoveWhere', 'listRetainWhere', 'listReversed', 'listSetAt', 'listShuffle', 'listSkip', 'listSort',
  'listSublist', 'listTake', 'listToList', 'listWhere', 'mapAddAll', 'mapClear', 'mapContainsKey',
  'mapContainsValue', 'mapEntries', 'mapGet', 'mapKeys', 'mapPutIfAbsent', 'mapRemove', 'mapSet', 'mapValues',
  'setAdd', 'setAddAll', 'setClear', 'setContains', 'setRemove', 'setToList',
  'defineAsyncNotifierFamily', 'defineFamily', 'defineNotifierFamily', 'defineProvider', 'defineStateFamily', 'defineStateNotifierFamily', 'defineStreamNotifierFamily', 'useListen', 'useProviderContainer', 'useRead', 'useWatch', 'useWidgetRef',
]);

/** Whether `name` is one the generated code binds or calls unqualified. Exported for the drift-guard test. */
export const isGeneratedName = (name: string): boolean => GENERATED_NAMES.has(name);

/**
 * Turns any string into a legal TypeScript identifier.
 *
 * Deterministic and total: the same input always gives the same output, and every input gives *some* output.
 * A Dart name is already close to a JS name, so this is mostly a guard against the cases that are not —
 * a leading digit, a `$`-mangled synthetic name, an empty string.
 *
 * @param raw - the name from the source program.
 * @returns a legal identifier.
 */
export function identifierOf(raw: string): string {
  let cleaned = raw.replace(/[^\p{L}\p{N}_$]/gu, '_');
  if (cleaned === '' || /^\d/.test(cleaned)) cleaned = `_${cleaned}`;
  // A private Dart field is `_favoriteIds`; the underscore carries no meaning in the output and reads as a
  // convention it does not have here. It is kept anyway — renaming it would make the generated symbol stop
  // matching the source the reviewer is diffing against, which is the property ADR-6 protects.
  return RESERVED.has(cleaned) || GENERATED_NAMES.has(cleaned) ? `${cleaned}_` : cleaned;
}

/** `favorites_store` / `FavoritesStore` → `favorites-store`, for file names. */
export function fileNameOf(raw: string): string {
  return (
    raw
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'unnamed'
  );
}

/**
 * Accumulates the text of one file, its imports, and its module-scope names.
 *
 * Not a general-purpose printer: it knows how to indent, how to render an import block, and nothing else
 * about TypeScript. Everything structural is the emitters' business.
 */
export class ModuleBuilder {
  /** Where this file goes, relative to the output root. */
  public readonly path: string;

  private readonly lines: string[] = [];
  private readonly imports: ImportRequest[] = [];
  /** Directive prologue lines — `'use client'` — rendered before the banner and imports (see toSource). */
  private readonly directives: string[] = [];
  /** Module-scope names already taken, and the node that took each — so a collision can be reported. */
  private readonly declared = new Map<string, string>();
  private indent = 0;
  private banner: string | null = null;

  public constructor(path: string) {
    this.path = path;
  }

  /**
   * Reserves a module-scope name for `owner`, renaming on collision.
   *
   * Two Flutter classes can legitimately share a name across libraries — the analyzer keeps them apart by
   * symbol, the file system cannot. The second one to ask gets `Item2`. Emitting both as `Item` would
   * produce a file that compiles and silently means the wrong thing, which is the failure this exists to
   * prevent.
   *
   * @param preferred - the name to use if it is free.
   * @param owner - the node id claiming it, for the collision report.
   * @returns the name actually reserved.
   */
  public declare(preferred: string, owner: string): string {
    const base = identifierOf(preferred);
    const existing = this.declared.get(base);
    if (existing === undefined) {
      this.declared.set(base, owner);
      return base;
    }
    if (existing === owner) return base;
    for (let suffix = 2; ; suffix++) {
      const candidate = `${base}${suffix}`;
      if (!this.declared.has(candidate)) {
        this.declared.set(candidate, owner);
        return candidate;
      }
    }
  }

  /** Whether `name` is already taken at module scope. */
  public has(name: string): boolean {
    return this.declared.has(name);
  }

  /** Every local name an import has already claimed, and which specifier claimed it — for `use`'s own collision check. */
  private readonly importedAs = new Map<string, string>();

  /**
   * Declares a dependency on `name` from `from`, and returns the local name to write.
   *
   * Idempotent: asking twice for the identical `(from, name)` adds one import. Two **different** modules
   * exporting the identical name (M8-U: two Dart source files can each declare a top-level function named
   * the same thing, and both can be imported into one consuming file — `ModuleBuilder`'s own per-source-
   * file module boundary is what makes the *declarations* collision-free; a shared *consumer* still needs
   * every import it asks for to bind to a distinct local name) is resolved the same way {@link declare}
   * already resolves a module-scope collision: the second asker gets a numbered alias,
   * `import { name as name2 } from '...'`.
   *
   * @param from - the module specifier.
   * @param name - the exported name.
   * @param options - `typeOnly` when the name is only used in type position.
   * @returns the local name to write at the call site — `name` itself, unless a collision required an alias.
   */
  public use(from: string, name: string, options: { readonly typeOnly?: boolean } = {}): string {
    const typeOnly = options.typeOnly ?? false;
    // A module never imports itself: a recursive component (`TreeNode` renders `TreeNode`) is already declared here, and
    // an `import { TreeNode } from './tree-node'` inside `tree-node.tsx` is a `TS2440` conflict with it.
    if (from === `@/${this.path.replace(/^src\//, '').replace(/\.tsx?$/, '')}` && this.declared.has(name)) return name;
    const existing = this.imports.find((i) => i.from === from && i.name === name);
    if (existing !== undefined) {
      if (existing.typeOnly && !typeOnly) {
        // Asked for as a type first and as a value later: it must be a value import, or the value is not
        // there at runtime. Widening is safe; narrowing never happens.
        this.imports.splice(this.imports.indexOf(existing), 1, { ...existing, typeOnly: false });
      }
      return existing.alias ?? existing.name;
    }

    const claimedBy = this.importedAs.get(name);
    let local = name;
    if (claimedBy !== undefined && claimedBy !== from) {
      for (let suffix = 2; ; suffix++) {
        const candidate = `${name}${suffix}`;
        if (!this.importedAs.has(candidate) && !this.declared.has(candidate)) {
          local = candidate;
          break;
        }
      }
    }
    this.importedAs.set(local, from);
    this.imports.push({ from, name, typeOnly, ...(local === name ? {} : { alias: local }) });
    return local;
  }

  /**
   * The rendered import block — the same lines {@link toSource} would emit, and in the same order.
   *
   * For the one file the scaffolder writes by hand but whose imports it cannot know in advance:
   * `app/page.tsx` constructs the root route's component *with its arguments*, and lowering an argument
   * can pull in a name the page must import. Collecting those on a builder and asking for the block keeps
   * one rule for import order (see {@link toSource}) rather than a second, hand-maintained one that would
   * drift from it.
   *
   * @returns the import statements, followed by a blank line; empty when nothing was imported.
   */
  public importLines(): readonly string[] {
    return renderImports(this.imports);
  }

  /**
   * The imports this builder has accumulated so far, as structured requests rather than rendered text.
   *
   * For a caller that stages an emission attempt on a **temporary** builder (M8-U's function emitter:
   * a function whose own body turns out to reference something unsupported must not leave the imports it
   * asked for *before* hitting that construct behind in a module a sibling, successfully-lowered function
   * shares) and, only once the attempt succeeds, replays them onto the real one via {@link use}.
   */
  public usedImports(): readonly ImportRequest[] {
    return [...this.imports];
  }

  /** Sets the file's header comment. */
  public setBanner(text: string): void {
    this.banner = text;
  }

  /**
   * Adds a **directive prologue** line — `'use client'` — rendered before the banner and every import.
   *
   * A directive is not an ordinary statement, and it cannot be emitted as one with {@link line}: React's
   * `"use client"` only counts when it is the first thing in the module, before any import (a directive
   * prologue is string-literal statements at the very top, comments aside). Emitting it into the body put it
   * *after* the imports, where Next.js reads it as an inert string and treats the file as a server component —
   * so a component that calls a hook threw at runtime (validation D1). This slot renders it where it counts.
   *
   * @param text - the directive, quotes and semicolon included, e.g. `"'use client';"`.
   */
  public directive(text: string): void {
    if (!this.directives.includes(text)) this.directives.push(text);
  }

  /** Appends a line at the current indentation. An empty string emits a blank line with no trailing spaces. */
  public line(text = ''): void {
    this.lines.push(text === '' ? '' : `${'  '.repeat(this.indent)}${text}`);
  }

  /** Appends several lines. */
  public lineAll(texts: readonly string[]): void {
    for (const text of texts) this.line(text);
  }

  /** Runs `body` one indentation level deeper. */
  public block(body: () => void): void {
    this.indent++;
    try {
      body();
    } finally {
      this.indent--;
    }
  }

  /**
   * Renders the file.
   *
   * Import order is **sorted, not discovery order**: package imports first, then relative ones, each group
   * lexicographic, and names within a statement sorted too. Type-only names fold into the same statement via
   * `import { type X, Y }`.
   *
   * Discovery order would make the bytes depend on how the tree was walked, so every refactor of a walk would
   * rewrite every file. Plain lexicographic order would be equally deterministic and would put `./providers`
   * before `react`, which is not how anything else in this repository is written — and generated code that
   * does not look like hand-written code is generated code nobody reviews (ADR-6).
   *
   * @returns the complete file contents, newline-terminated.
   */
  public toSource(): string {
    const out: string[] = [];
    // The directive prologue comes first — before the banner and every import — because that is the only
    // place React counts it (see `directive`). The scaffold files write `'use client'` the same way, by hand.
    if (this.directives.length > 0) out.push(...this.directives, '');
    if (this.banner !== null) out.push(this.banner, '');
    out.push(...renderImports(this.imports));

    out.push(...this.lines);

    // Exactly one trailing newline, and no trailing blank lines. Formatting is settled here, by
    // construction, rather than by running a formatter over the result: a formatter is a second opinion about
    // the bytes, and a second opinion is a second thing that can change them.
    while (out.length > 0 && out[out.length - 1] === '') out.pop();
    return `${out.join('\n')}\n`;
  }
}

/**
 * Whether a specifier points inside the generated project.
 *
 * `./x` and `@/x` are both local — `@/` is the tsconfig path alias the scaffolder configures, not a scope on
 * npm. Missing that is easy: `@/theme` and `@flutterbridge/runtime-react` both begin with `@`, and sorting them
 * together puts the app's own modules above the packages they depend on.
 */
const isLocal = (specifier: string): boolean => specifier.startsWith('.') || specifier.startsWith('@/');

/**
 * The canonical order for a set of import specifiers.
 *
 * Exported so the scaffolder — whose files are fixed literals rather than emitter output — can be checked
 * against the same rule, and so a test can assert the rule rather than restate it.
 */
export function sortSpecifiers(specifiers: readonly string[]): string[] {
  return [...specifiers].sort((a, b) => {
    if (isLocal(a) !== isLocal(b)) return isLocal(a) ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/** Renders an import block: package imports, then relative, each sorted, then a blank line. */
function renderImports(imports: readonly ImportRequest[]): string[] {
  if (imports.length === 0) return [];
  const bySpecifier = new Map<string, ImportRequest[]>();
  for (const request of imports) {
    const group = bySpecifier.get(request.from);
    if (group === undefined) bySpecifier.set(request.from, [request]);
    else group.push(request);
  }
  const out: string[] = [];
  for (const specifier of sortSpecifiers([...bySpecifier.keys()])) {
    const group = [...(bySpecifier.get(specifier) ?? [])].sort((a, b) => (a.name < b.name ? -1 : 1));
    const names = group.map((i) => {
      const spelled = i.alias === undefined ? i.name : `${i.name} as ${i.alias}`;
      return i.typeOnly ? `type ${spelled}` : spelled;
    });
    out.push(`import { ${names.join(', ')} } from '${specifier}';`);
  }
  out.push('');
  return out;
}

/** The symbol-collision code, re-exported so emitters do not import the codes module for one constant. */
export const SYMBOL_COLLISION = GeneratorDiagnosticCode.SymbolCollision;
