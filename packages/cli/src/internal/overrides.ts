import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import type { Diagnostic, OverrideEntry, ProgramView } from '@flutterbridge/plugin-sdk';

const OVERRIDE_HEADER = /^\s*\/\/\s*@bridge-override\s+(\S+)/;

/**
 * Discovers user-authored override files under `<projectRoot>/bridge/overrides/`.
 *
 * Each `.ts` / `.tsx` file must start with `// @bridge-override <anchor>`, where `<anchor>`
 * is a Dart declaration (e.g. `package:app/widgets/map_view.dart#MapView`). Files without a
 * `@bridge-override` header are ignored.
 */
export function discoverOverrides(projectRoot: string): readonly OverrideEntry[] {
  const dir = join(projectRoot, 'bridge', 'overrides');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [];
  }

  const files = collectFiles(dir).sort();
  const entries: OverrideEntry[] = [];

  for (const fullPath of files) {
    const contents = readFileSync(fullPath, 'utf8');
    const anchor = parseOverrideAnchor(contents);
    if (anchor === undefined) continue;

    const rel = relative(dir, fullPath).replace(/\\/g, '/');
    const hash = anchor.lastIndexOf('#');
    const symbol = hash >= 0 ? anchor.slice(hash + 1) : anchor;
    const exportName = symbol.replace(/[^A-Za-z0-9_$]/g, '_');

    entries.push({
      anchor,
      path: `src/overrides/${rel}`,
      exportName,
      contents,
    });
  }

  return entries;
}

/** Parses `// @bridge-override <anchor>` from the leading lines of a file. */
export function parseOverrideAnchor(contents: string): string | undefined {
  for (const line of contents.split(/\r?\n/, 10)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const match = OVERRIDE_HEADER.exec(trimmed);
    if (match !== null) return match[1];
    if (!trimmed.startsWith('//')) break;
  }
  return undefined;
}

function collectFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...collectFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
      result.push(full);
    }
  }
  return result;
}

/** One override-able gap grouped by Dart declaration/symbol anchor. */
export interface OverrideGap {
  readonly anchor: string;
  readonly symbol: string;
  readonly code: string;
  readonly count: number;
  readonly reason: string;
}

/** Groups generator/normalizer errors by override-able declaration or symbol anchor. */
export function collectOverrideGaps(
  diagnostics: readonly Diagnostic[],
  program: ProgramView,
): readonly OverrideGap[] {
  const byAnchor = new Map<string, { symbol: string; code: string; count: number; reason: string }>();

  for (const d of diagnostics) {
    if (d.severity !== 'error' || d.code === 'BRG3005') continue;
    const { anchor, symbol } = resolveGapAnchor(d, program);
    const existing = byAnchor.get(anchor);
    if (existing !== undefined) {
      existing.count += 1;
    } else {
      byAnchor.set(anchor, {
        symbol,
        code: d.code,
        count: 1,
        reason: d.message.split('.')[0] ?? d.message,
      });
    }
  }

  return [...byAnchor.entries()]
    .map(([anchor, info]) => ({ anchor, ...info }))
    .sort((a, b) => b.count - a.count || a.anchor.localeCompare(b.anchor));
}

function resolveGapAnchor(d: Diagnostic, program: ProgramView): { anchor: string; symbol: string } {
  if (d.nodeId !== undefined) {
    const node = program.get(d.nodeId) as unknown as Record<string, unknown> | undefined;
    if (node !== undefined) {
      if (node['kind'] === 'ui.Element') {
        const comp = node['component'] as Record<string, unknown> | undefined;
        const name = typeof comp?.['name'] === 'string' ? comp['name'] : undefined;
        const lib = typeof comp?.['library'] === 'string' ? comp['library'] : undefined;
        if (name !== undefined && lib !== undefined) {
          return { anchor: `${lib}#${name}`, symbol: name };
        }
      }
      if (typeof node['anchor'] === 'string') {
        const anchor = node['anchor'];
        const hash = anchor.lastIndexOf('#');
        return { anchor, symbol: hash >= 0 ? anchor.slice(hash + 1) : anchor };
      }
    }
  }
  const backtick = /`([A-Za-z_$][A-Za-z0-9_$.]*)`/.exec(d.message);
  const symbol = backtick?.[1]?.split('(')[0] ?? d.code;
  return { anchor: symbol, symbol };
}

/** Formats a human-readable override gap report for `bridge build --report`. */
export function formatOverrideReport(gaps: readonly OverrideGap[]): string {
  if (gaps.length === 0) return '';
  const lines = ['', 'Override report (grouped by anchor):'];
  for (const gap of gaps) {
    const file = overrideFileName(gap.symbol);
    lines.push(`  ${String(gap.count).padStart(3)}x  ${gap.anchor}  [${gap.code}]  -> bridge/overrides/${file}`);
  }
  lines.push('Run `bridge overrides scaffold` to generate stub files.');
  return lines.join('\n');
}

/** Scaffolds typed stub override files that fail `tsc` until implemented. */
export function scaffoldOverrideStubs(projectRoot: string, gaps: readonly OverrideGap[]): readonly string[] {
  const dir = join(projectRoot, 'bridge', 'overrides');
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];

  for (const gap of gaps) {
    const file = overrideFileName(gap.symbol);
    const fullPath = join(dir, file);
    if (existsSync(fullPath)) continue;
    const exportName = gap.symbol.replace(/[^A-Za-z0-9_$]/g, '_');
    const stub = [
      `// @bridge-override ${gap.anchor}`,
      `// TODO: implement override for ${gap.anchor} (${gap.code}).`,
      `// This stub intentionally fails TypeScript compilation until implemented.`,
      ``,
      `const _todoImplementOverride: never = null;`,
      ``,
      `export function ${exportName}(_props: Record<string, unknown>): never {`,
      `  void _todoImplementOverride;`,
      `  throw new Error('TODO: implement override for ${gap.anchor}');`,
      `}`,
      ``,
    ].join('\n');
    writeFileSync(fullPath, stub);
    written.push(`bridge/overrides/${file}`);
  }

  return written;
}

function overrideFileName(symbol: string): string {
  const base = symbol
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return `${base || 'override'}.tsx`;
}
