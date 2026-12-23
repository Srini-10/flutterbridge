// Interactive unsupported-package detection, alternative suggestions, explicit approval, and persistence.
//
// Rules:
// - Never silently substitute a package or discard functionality.
// - Only suggest a web alternative when there is a defensible compatibility basis.
// - Never hang waiting for stdin in CI / non-interactive environments.
// - Never write `bridge.json` in `--preview` mode.
// - Persist approved/rejected decisions deterministically (sorted keys) in `bridge.json` under `packages`.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import type { PackageMapping } from '@flutterbridge/core';
import type { Diagnostic } from '@flutterbridge/plugin-sdk';

export interface PackageAlternative {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly limitations: string;
  /** Optional npm package note (never auto-installed by this workflow). */
  readonly requiresDependency?: string;
}

interface PackageSpec {
  readonly packages: readonly string[];
  readonly label: string;
  readonly status: 'not-implemented' | 'no-browser-equivalent';
  readonly capability: string;
  /** If set, only these Dart class/symbol names are treated as unsupported. */
  readonly onlyClasses?: readonly string[];
  /** Defensible web alternative, omitted when no direct equivalent exists. */
  readonly alternative?: PackageAlternative;
}

/**
 * Package compatibility catalog mirroring `packages/generators/react/src/internal/emit/packages.ts`
 * (kept in the CLI layer because `.dependency-cruiser.cjs` forbids CLI -> generator static imports).
 */
export const PACKAGE_SPECS: readonly PackageSpec[] = [
  {
    packages: ['flutter_riverpod', 'riverpod', 'hooks_riverpod', 'riverpod_annotation', 'state_notifier'],
    label: 'Riverpod (beyond the supported subset)',
    status: 'not-implemented',
    capability: '`AsyncNotifier`, `StreamNotifier`, `ConsumerStatefulWidget`, and `ProviderContainer`',
    onlyClasses: [
      'AsyncNotifier',
      'AutoDisposeAsyncNotifier',
      'AsyncNotifierProvider',
      'StreamNotifier',
      'AutoDisposeStreamNotifier',
      'StreamNotifierProvider',
      'ConsumerStatefulWidget',
      'ConsumerState',
      'ProviderContainer',
    ],
  },
  {
    packages: ['dio'],
    label: 'dio (beyond the fetch-backed subset)',
    status: 'not-implemented',
    capability: 'interceptors, `FormData`/`MultipartFile` uploads, `CancelToken`, custom adapters',
    onlyClasses: [
      'Interceptor',
      'InterceptorsWrapper',
      'QueuedInterceptor',
      'QueuedInterceptorsWrapper',
      'FormData',
      'MultipartFile',
      'CancelToken',
      'HttpClientAdapter',
      'ResponseType',
      'Transformer',
      'DioMixin',
      'ProgressCallback',
    ],
    alternative: {
      id: 'fetch-extended',
      label: 'fetch + AbortController + FormData',
      summary: 'Use browser-native `fetch` with `AbortController` for cancellation and `FormData` for uploads.',
      limitations: 'Custom Dart `HttpClientAdapter` hooks, streaming progress callbacks, and interceptor chains require manual override code.',
    },
  },
  {
    packages: ['just_audio', 'audioplayers'],
    label: 'audio playback',
    status: 'not-implemented',
    capability: 'audio playback',
    alternative: {
      id: 'html-audio',
      label: 'HTMLAudioElement / Web Audio API',
      summary: 'Play audio using standard browser media elements.',
      limitations: 'Subject to browser autoplay policies, codec support, and no guaranteed background OS media session parity.',
    },
  },
  {
    packages: ['record'],
    label: 'audio recording',
    status: 'not-implemented',
    capability: 'microphone recording',
    alternative: {
      id: 'media-recorder',
      label: 'getUserMedia + MediaRecorder',
      summary: 'Capture microphone audio in the browser after explicit user permission.',
      limitations: 'Requires HTTPS and user consent; output container codecs vary by browser.',
    },
  },
  {
    packages: ['file_picker', 'file_picker_platform_interface', 'image_picker'],
    label: 'file picking',
    status: 'not-implemented',
    capability: 'choosing files or images from the device',
    alternative: {
      id: 'html-file-input',
      label: '<input type="file">',
      summary: 'Prompt the user to select files via the browser file dialog.',
      limitations: 'No arbitrary filesystem paths are exposed; camera capture varies across devices and browsers.',
    },
  },
  {
    packages: ['supabase', 'supabase_flutter', 'gotrue', 'postgrest', 'realtime_client'],
    label: 'Supabase (beyond the PostgREST/GoTrue subset)',
    status: 'not-implemented',
    capability: 'realtime subscriptions, storage buckets, edge functions, and OAuth flows',
    onlyClasses: [
      'RealtimeClient',
      'RealtimeChannel',
      'SupabaseStorageClient',
      'StorageFileApi',
      'FunctionsClient',
      'OAuthProvider',
    ],
    alternative: {
      id: 'supabase-js',
      label: '@supabase/supabase-js',
      summary: 'Use the official Supabase JavaScript SDK for realtime, storage, functions, and OAuth.',
      limitations: 'Requires explicit npm dependency approval (`@supabase/supabase-js`); not auto-installed by FlutterBridge.',
      requiresDependency: '@supabase/supabase-js',
    },
  },
  {
    packages: ['firebase_core', 'firebase_auth', 'cloud_firestore'],
    label: 'Firebase (core, auth, firestore)',
    status: 'not-implemented',
    capability: 'Firebase initialization, authentication, and Cloud Firestore access',
    alternative: {
      id: 'firebase-js-sdk',
      label: 'firebase (modular JS SDK)',
      summary: 'Use the official modular Firebase JS SDK with browser/SSR guards.',
      limitations: 'Requires explicit npm dependency approval (`firebase`) and `env.public` configuration; not auto-installed by FlutterBridge.',
      requiresDependency: 'firebase',
    },
  },
  {
    packages: ['path_provider'],
    label: 'path_provider',
    status: 'no-browser-equivalent',
    capability: 'application documents, cache, and temporary filesystem directories',
  },
  {
    packages: ['sqflite', 'drift', 'isar', 'hive'],
    label: 'on-device database',
    status: 'no-browser-equivalent',
    capability: 'local embedded database files',
  },
  {
    packages: ['permission_handler', 'geolocator', 'local_auth', 'flutter_local_notifications', 'firebase_messaging'],
    label: 'device permissions and native services',
    status: 'no-browser-equivalent',
    capability: 'OS-level permissions, biometrics, geolocation, and native push/local notifications',
  },
];

export interface DetectedUnsupportedPackage {
  readonly packageName: string;
  readonly label: string;
  readonly status: 'not-implemented' | 'no-browser-equivalent';
  readonly capability: string;
  readonly symbols: readonly string[];
  readonly locations: readonly string[];
  readonly referenceCount: number;
  readonly alternative?: PackageAlternative;
}

export interface PackageWorkflowEvaluation {
  readonly detected: readonly DetectedUnsupportedPackage[];
  readonly approved: readonly DetectedUnsupportedPackage[];
  readonly rejected: readonly DetectedUnsupportedPackage[];
  readonly unapproved: readonly DetectedUnsupportedPackage[];
  readonly stale: readonly string[];
  readonly diagnostics: readonly Diagnostic[];
}

function packageNameFromLibrary(library: unknown): string | undefined {
  if (typeof library !== 'string' || !library.startsWith('package:')) return undefined;
  return library.slice('package:'.length).split('/')[0];
}

function bareSymbol(name: unknown): string | undefined {
  if (typeof name !== 'string' || name === '') return undefined;
  return name.replace(/\?$/, '').split('<')[0];
}

function matchSpec(library: unknown, name: unknown): { spec: PackageSpec; pkg: string; symbol?: string } | undefined {
  const pkg = packageNameFromLibrary(library);
  if (pkg === undefined) return undefined;
  const spec = PACKAGE_SPECS.find((candidate) => candidate.packages.includes(pkg));
  if (spec === undefined) return undefined;
  const symbol = bareSymbol(name);
  if (spec.onlyClasses !== undefined) {
    if (symbol === undefined || !spec.onlyClasses.includes(symbol)) return undefined;
  }
  return { spec, pkg, ...(symbol !== undefined ? { symbol } : {}) };
}

function formatSpan(span: unknown): string | undefined {
  if (span === null || typeof span !== 'object') return undefined;
  const rec = span as Record<string, unknown>;
  if (typeof rec['file'] !== 'string') return undefined;
  return typeof rec['line'] === 'number' ? `${rec['file']}:${rec['line']}` : rec['file'];
}

/** Deterministically detects unsupported packages, symbols, and source locations in UIR nodes. */
export function detectUnsupportedPackages(nodes: readonly unknown[]): DetectedUnsupportedPackage[] {
  const found = new Map<
    string,
    {
      spec: PackageSpec;
      symbols: Set<string>;
      locations: Set<string>;
      count: number;
    }
  >();

  const walk = (value: unknown, inheritedSpan: string | undefined): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inheritedSpan);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const rec = value as Record<string, unknown>;
    const span = formatSpan(rec['span']) ?? inheritedSpan;
    const match = matchSpec(rec['library'], rec['name']);
    if (match !== undefined) {
      const existing = found.get(match.pkg) ?? {
        spec: match.spec,
        symbols: new Set<string>(),
        locations: new Set<string>(),
        count: 0,
      };
      existing.count += 1;
      if (match.symbol !== undefined) existing.symbols.add(match.symbol);
      if (span !== undefined) existing.locations.add(span);
      found.set(match.pkg, existing);
    }
    for (const inner of Object.values(rec)) walk(inner, span);
  };

  for (const node of nodes) walk(node, undefined);

  return [...found.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([packageName, info]) => ({
      packageName,
      label: info.spec.label,
      status: info.spec.status,
      capability: info.spec.capability,
      symbols: [...info.symbols].sort(),
      locations: [...info.locations].sort(),
      referenceCount: info.count,
      ...(info.spec.alternative !== undefined ? { alternative: info.spec.alternative } : {}),
    }));
}

/** Formats one detected package for human-readable terminal display. */
export function formatPackageReport(pkg: DetectedUnsupportedPackage): string {
  const implStatus =
    pkg.status === 'no-browser-equivalent'
      ? 'NOT implemented (no direct browser equivalent — manual redesign required).'
      : 'NOT implemented in FlutterBridge for the listed symbol(s) — manual override/adapter required.';
  const lines: string[] = [
    `Package: ${pkg.packageName} (${pkg.label}) — ${pkg.referenceCount} reference(s)`,
    `  Capability:     ${pkg.capability}`,
    `  Implementation: ${implStatus}`,
  ];
  if (pkg.symbols.length > 0) {
    lines.push(`  Symbols:        ${pkg.symbols.join(', ')}`);
  }
  if (pkg.locations.length > 0) {
    const shown = pkg.locations.slice(0, 5);
    const extra = pkg.locations.length > 5 ? ` (+${pkg.locations.length - 5} more)` : '';
    lines.push(`  Locations:      ${shown.join(', ')}${extra}`);
  }
  if (pkg.alternative !== undefined) {
    lines.push(`  Suggested plan: ${pkg.alternative.label} (${pkg.alternative.id})`);
    lines.push(`  Notes:          ${pkg.alternative.summary}`);
    lines.push(`  Limits:         ${pkg.alternative.limitations}`);
    if (pkg.alternative.requiresDependency !== undefined) {
      lines.push(`  Dependency:     ${pkg.alternative.requiresDependency} (NOT auto-installed)`);
    }
  } else {
    lines.push('  Suggested plan: none — no direct browser equivalent exists.');
  }
  return lines.join('\n');
}

/** Evaluates detected packages against persisted `bridge.json` mappings without mutating disk. */
export function evaluatePackageApprovals(
  nodes: readonly unknown[],
  mappings: Readonly<Record<string, PackageMapping>> | undefined,
): PackageWorkflowEvaluation {
  const detected = detectUnsupportedPackages(nodes);
  const configured = mappings ?? {};
  const detectedNames = new Set(detected.map((d) => d.packageName));

  const approved: DetectedUnsupportedPackage[] = [];
  const rejected: DetectedUnsupportedPackage[] = [];
  const unapproved: DetectedUnsupportedPackage[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const pkg of detected) {
    const decision = configured[pkg.packageName];
    if (decision?.status === 'approved') {
      const approvedSymbols = new Set(decision.symbols ?? []);
      const hasExplicitScope = Array.isArray(decision.symbols) && decision.symbols.length > 0;
      const missingSymbols = pkg.symbols.filter((s) => !approvedSymbols.has(s));

      // Safe scope enforcement:
      // - If detected symbols exist, EVERY symbol must be explicitly listed in `decision.symbols`.
      // - A missing or empty `symbols` list NEVER grants blanket approval to newly detected symbols.
      if (pkg.symbols.length === 0 && hasExplicitScope) {
        approved.push(pkg);
        continue;
      }
      if (pkg.symbols.length > 0 && missingSymbols.length === 0) {
        approved.push(pkg);
        continue;
      }

      const previouslyApproved = pkg.symbols.filter((s) => approvedSymbols.has(s));
      if (previouslyApproved.length > 0) {
        approved.push({ ...pkg, symbols: previouslyApproved });
      }
      const scopedUnapproved: DetectedUnsupportedPackage =
        missingSymbols.length > 0 ? { ...pkg, symbols: missingSymbols } : pkg;
      unapproved.push(scopedUnapproved);

      const scopeReason =
        !hasExplicitScope
          ? 'the existing approval has no explicit `symbols` scope and does not authorize blanket approval'
          : `new symbol(s) outside the approved scope (${previouslyApproved.length > 0 ? `previously approved: ${previouslyApproved.join(', ')}` : 'none matched'})`;
      const suggestion =
        pkg.alternative !== undefined
          ? ` Proposed manual replacement target: ${pkg.alternative.label} (${pkg.alternative.limitations}).`
          : ' No direct browser equivalent exists; a manual override or architectural change is required.';
      diagnostics.push({
        code: 'BRG3032',
        severity: 'warning',
        message:
          `package \`${pkg.packageName}\` (${pkg.label}) has unapproved symbol(s)` +
          `${missingSymbols.length > 0 ? `: ${missingSymbols.join(', ')}` : ''} — ${scopeReason}.` +
          suggestion +
          ' Note: approving in `bridge.json` records a planning decision only; it does NOT mean FlutterBridge implements or generates the replacement.',
      });
      continue;
    }
    if (decision?.status === 'rejected') {
      rejected.push(pkg);
      diagnostics.push({
        code: 'BRG3033',
        severity: 'error',
        message:
          `package \`${pkg.packageName}\` (${pkg.label}) was explicitly rejected in bridge.json` +
          (decision.reason ? ` (${decision.reason})` : '') +
          '. Provide a hand-written override in bridge/overrides/ or update `packages.' +
          pkg.packageName +
          '` in bridge.json.',
      });
      continue;
    }
    unapproved.push(pkg);
    const suggestion =
      pkg.alternative !== undefined
        ? ` Proposed manual replacement target: ${pkg.alternative.label} (${pkg.alternative.limitations}).`
        : ' No direct browser equivalent exists; a manual override or architectural change is required.';
    diagnostics.push({
      code: 'BRG3032',
      severity: 'warning',
      message:
        `package \`${pkg.packageName}\` (${pkg.label}) has no approved planning decision in bridge.json ` +
        `(${pkg.referenceCount} reference(s)${pkg.symbols.length > 0 ? `: ${pkg.symbols.join(', ')}` : ''}).` +
        suggestion +
        ' Note: approving records a planning decision only and does NOT mean FlutterBridge implements or generates the replacement. Run `bridge packages` interactively or record an explicit decision under `packages` in bridge.json.',
    });
  }

  const stale = Object.keys(configured)
    .filter((name) => !detectedNames.has(name))
    .sort();
  for (const pkgName of stale) {
    diagnostics.push({
      code: 'BRG3034',
      severity: 'warning',
      message:
        `bridge.json has a package mapping for \`${pkgName}\`, which is not currently used as an unsupported package in this program.`,
    });
  }

  return { detected, approved, rejected, unapproved, stale, diagnostics };
}

/** Deterministically writes updated `packages` mappings into `bridge.json`, preserving all other keys. */
export function persistPackageMappings(
  configPath: string,
  updates: Readonly<Record<string, PackageMapping>>,
): void {
  const existing = existsSync(configPath)
    ? (JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>)
    : {};
  const prevPackages =
    existing['packages'] !== null && typeof existing['packages'] === 'object' && !Array.isArray(existing['packages'])
      ? (existing['packages'] as Record<string, PackageMapping>)
      : {};
  const merged: Record<string, PackageMapping> = {};
  for (const key of Object.keys({ ...prevPackages, ...updates }).sort()) {
    const val = updates[key] ?? prevPackages[key];
    if (val !== undefined) merged[key] = val;
  }
  const next = { ...existing, packages: merged };
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`);
}

export type PromptFn = (question: string) => Promise<string>;

/** Default TTY readline prompt (never called when non-interactive). */
function createTtyPrompt(): { prompt: PromptFn; close: () => void } {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return {
    prompt: (question: string) =>
      new Promise<string>((resolve) => {
        rl.question(question, resolve);
      }),
    close: () => rl.close(),
  };
}

export interface InteractiveApprovalOptions {
  readonly interactive: boolean;
  readonly preview: boolean;
  readonly configPath: string;
  /** Existing persisted mappings so re-approval expands `symbols` explicitly instead of dropping prior ones. */
  readonly existingMappings?: Readonly<Record<string, PackageMapping>>;
  readonly prompt?: PromptFn;
  readonly write?: (line: string) => void;
}

/**
 * Runs explicit user prompts for unapproved unsupported packages when interactive and NOT in preview mode.
 * Returns any newly recorded mappings (persisted to `configPath` only when `preview === false`).
 */
export async function promptForPackageApprovals(
  unapproved: readonly DetectedUnsupportedPackage[],
  options: InteractiveApprovalOptions,
): Promise<Record<string, PackageMapping>> {
  const decisions: Record<string, PackageMapping> = {};
  if (!options.interactive || options.preview || unapproved.length === 0) {
    return decisions;
  }

  const write = options.write ?? ((line: string) => process.stderr.write(`${line}\n`));
  const tty = options.prompt === undefined ? createTtyPrompt() : undefined;
  const ask = options.prompt ?? tty!.prompt;

  try {
    for (const pkg of unapproved) {
      const prior = options.existingMappings?.[pkg.packageName];
      const mergedSymbols = [...new Set([...(prior?.symbols ?? []), ...pkg.symbols])].sort();
      write('');
      write(formatPackageReport(pkg));
      write(
        '  Note: Approval records your acceptance of a manual replacement plan in bridge.json.\n' +
          '        It does NOT mean FlutterBridge implements or generates this replacement, and no dependency is auto-installed.',
      );
      if (pkg.alternative === undefined) {
        const answer = (await ask('Record as rejected in bridge.json? [r=reject / s=skip]: ')).trim().toLowerCase();
        if (answer === 'r' || answer === 'reject') {
          decisions[pkg.packageName] = {
            status: 'rejected',
            reason: 'No direct browser equivalent exists.',
            ...(mergedSymbols.length > 0 ? { symbols: mergedSymbols } : {}),
          };
        }
        continue;
      }
      const answer = (
        await ask(
          `Record planning approval for manual target \`${pkg.alternative.label}\` on \`${pkg.packageName}\`` +
            `${pkg.symbols.length > 0 ? ` (symbols: ${pkg.symbols.join(', ')})` : ''}? [y=approve plan / n=reject / s=skip]: `,
        )
      )
        .trim()
        .toLowerCase();
      if (answer === 'y' || answer === 'yes' || answer === 'a' || answer === 'approve') {
        decisions[pkg.packageName] = {
          status: 'approved',
          replacement: pkg.alternative.id,
          limitations: pkg.alternative.limitations,
          ...(mergedSymbols.length > 0 ? { symbols: mergedSymbols } : {}),
        };
      } else if (answer === 'n' || answer === 'no' || answer === 'r' || answer === 'reject') {
        decisions[pkg.packageName] = {
          status: 'rejected',
          reason: `Rejected proposed manual replacement target \`${pkg.alternative.id}\`.`,
          ...(mergedSymbols.length > 0 ? { symbols: mergedSymbols } : {}),
        };
      }
    }
  } finally {
    tty?.close();
  }

  if (Object.keys(decisions).length > 0 && !options.preview) {
    persistPackageMappings(options.configPath, decisions);
  }
  return decisions;
}
