// Flutter asset, density-variant, font, package-asset, and `flutter_gen` resource preservation (Phase 3B).
//
// Diagnostics emitted:
// - BRG3040: missing declared asset file or directory
// - BRG3041: density variant present without base 1.0x asset
// - BRG3042: asset or font path escapes allowed project/package root
// - BRG3043: missing declared font file
// - BRG3044: duplicate/conflicting font `(family, weight, style)` declaration
// - BRG3045: invalid font weight or style declaration
// - BRG3046: unresolved package-provided asset or `flutter_gen` reference

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Diagnostic } from '@flutterbridge/plugin-sdk';

export interface FontAssetSpec {
  readonly asset: string;
  readonly weight?: number;
  readonly style?: 'normal' | 'italic';
}

export interface FontFamilySpec {
  readonly family: string;
  readonly fonts: readonly FontAssetSpec[];
}

export interface ResourceMigrationResult {
  readonly copiedAssets: number;
  readonly copiedFonts: number;
  readonly copiedPackageAssets: number;
  /** Logical asset key → served URL (`/assets/...`). */
  readonly assets: Readonly<Record<string, string>>;
  /** Logical asset key → density descriptor (`"1x"`, `"2x"`, `"3x"`, …) → served URL. */
  readonly variants: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Generated CSS with exact `@font-face` rules, or `undefined` when no font files were copied. */
  readonly fontsCss: string | undefined;
  /** Resolved `flutter_gen` identifier → logical asset key / font family. */
  readonly flutterGenAssets: Readonly<Record<string, string>>;
  readonly flutterGenFonts: Readonly<Record<string, string>>;
  readonly diagnostics: readonly Diagnostic[];
}

const VALID_FONT_WEIGHTS = new Set([100, 200, 300, 400, 500, 600, 700, 800, 900]);
const DENSITY_DIR_PATTERN = /^(\d+(?:\.\d+)?)x$/;

function stripYamlComment(line: string): string {
  return line.replace(/\s+#.*$/, '');
}

function unquoteYaml(value: string): string {
  return value.trim().replace(/^(['"])(.*)\1$/, '$2');
}

function toPosix(pathValue: string): string {
  return pathValue.replace(/\\/g, '/').replace(/^\/+/, '');
}

function fontFormatOf(filePath: string): string | undefined {
  switch (extname(filePath).toLowerCase()) {
    case '.woff2':
      return 'woff2';
    case '.woff':
      return 'woff';
    case '.ttf':
      return 'truetype';
    case '.otf':
      return 'opentype';
    default:
      return undefined;
  }
}

/**
 * Extracts `flutter.assets` entries from a `pubspec.yaml` file.
 *
 * Handles standard YAML indentation, single/double quotes, trailing comments, and directory entries.
 */
export function parsePubspecAssets(pubspecYaml: string): string[] {
  const lines = pubspecYaml.split(/\r?\n/);
  const assets: string[] = [];

  let inFlutter = false;
  let flutterIndent = -1;
  let inAssets = false;
  let assetsIndent = -1;

  for (const rawLine of lines) {
    const stripped = stripYamlComment(rawLine);
    if (stripped.trim() === '' || stripped.trim().startsWith('#')) continue;

    const indent = rawLine.search(/\S/);
    const trimmed = stripped.trim();

    if (!inFlutter) {
      if (trimmed === 'flutter:') {
        inFlutter = true;
        flutterIndent = indent;
      }
      continue;
    }

    if (indent <= flutterIndent) {
      inFlutter = false;
      inAssets = false;
      if (trimmed === 'flutter:') {
        inFlutter = true;
        flutterIndent = indent;
      }
      continue;
    }

    if (!inAssets) {
      if (trimmed === 'assets:') {
        inAssets = true;
        assetsIndent = indent;
      }
      continue;
    }

    if (indent <= assetsIndent && !trimmed.startsWith('-')) {
      inAssets = false;
      continue;
    }

    if (trimmed.startsWith('-')) {
      const value = unquoteYaml(trimmed.slice(1));
      if (value !== '') assets.push(value);
    }
  }

  return assets;
}

/**
 * Extracts `flutter.fonts` family declarations from a `pubspec.yaml` file.
 * Never invents weights or styles that were not explicitly declared.
 */
export function parsePubspecFonts(
  pubspecYaml: string,
  diagnostics: Diagnostic[] = [],
): FontFamilySpec[] {
  const lines = pubspecYaml.split(/\r?\n/);
  const families: FontFamilySpec[] = [];

  let inFlutter = false;
  let flutterIndent = -1;
  let inFonts = false;
  let fontsIndent = -1;
  let inFamilyFontsList = false;
  let currentFamily: { family: string; fonts: Array<{ asset: string; weight?: number; style?: 'normal' | 'italic' }> } | undefined;
  let currentFont: { asset?: string; weight?: number; style?: 'normal' | 'italic' } | undefined;

  const flushFont = (): void => {
    if (currentFamily !== undefined && currentFont?.asset) {
      currentFamily.fonts.push({
        asset: currentFont.asset,
        ...(currentFont.weight !== undefined ? { weight: currentFont.weight } : {}),
        ...(currentFont.style !== undefined ? { style: currentFont.style } : {}),
      });
    }
    currentFont = undefined;
  };

  const flushFamily = (): void => {
    flushFont();
    if (currentFamily !== undefined && currentFamily.family !== '') {
      families.push({ family: currentFamily.family, fonts: currentFamily.fonts });
    }
    currentFamily = undefined;
    inFamilyFontsList = false;
  };

  for (const rawLine of lines) {
    const stripped = stripYamlComment(rawLine);
    if (stripped.trim() === '' || stripped.trim().startsWith('#')) continue;

    const indent = rawLine.search(/\S/);
    const trimmed = stripped.trim();

    if (!inFlutter) {
      if (trimmed === 'flutter:') {
        inFlutter = true;
        flutterIndent = indent;
      }
      continue;
    }

    if (indent <= flutterIndent) {
      flushFamily();
      inFlutter = false;
      inFonts = false;
      if (trimmed === 'flutter:') {
        inFlutter = true;
        flutterIndent = indent;
      }
      continue;
    }

    if (!inFonts) {
      if (trimmed === 'fonts:') {
        inFonts = true;
        fontsIndent = indent;
      }
      continue;
    }

    if (indent <= fontsIndent && !trimmed.startsWith('-')) {
      flushFamily();
      inFonts = false;
      continue;
    }

    if (trimmed.startsWith('- family:')) {
      flushFamily();
      currentFamily = { family: unquoteYaml(trimmed.slice('- family:'.length)), fonts: [] };
      continue;
    }

    if (currentFamily === undefined) continue;

    if (trimmed === 'fonts:') {
      inFamilyFontsList = true;
      continue;
    }

    if (!inFamilyFontsList) continue;

    if (trimmed.startsWith('- asset:')) {
      flushFont();
      currentFont = { asset: unquoteYaml(trimmed.slice('- asset:'.length)) };
      continue;
    }

    if (currentFont === undefined) continue;

    if (trimmed.startsWith('asset:')) {
      currentFont.asset = unquoteYaml(trimmed.slice('asset:'.length));
    } else if (trimmed.startsWith('weight:')) {
      const rawWeight = Number.parseInt(unquoteYaml(trimmed.slice('weight:'.length)), 10);
      if (VALID_FONT_WEIGHTS.has(rawWeight)) {
        currentFont.weight = rawWeight;
      } else {
        diagnostics.push({
          code: 'BRG3045',
          severity: 'error',
          message: `invalid font weight \`${trimmed.slice('weight:'.length).trim()}\` for family \`${currentFamily.family}\`. Expected one of 100..900.`,
        });
      }
    } else if (trimmed.startsWith('style:')) {
      const rawStyle = unquoteYaml(trimmed.slice('style:'.length)).toLowerCase();
      if (rawStyle === 'normal' || rawStyle === 'italic') {
        currentFont.style = rawStyle;
      } else {
        diagnostics.push({
          code: 'BRG3045',
          severity: 'error',
          message: `invalid font style \`${rawStyle}\` for family \`${currentFamily.family}\`. Expected "normal" or "italic".`,
        });
      }
    }
  }

  flushFamily();
  return families;
}

/** Formats a numeric density factor (`1.0`, `2.0`, `1.5`, `3.0`) as a canonical HTML `srcSet` descriptor (`1x`, `2x`, `1.5x`, `3x`). */
function formatDensity(factor: number): string {
  return `${Number.isInteger(factor) ? factor : String(factor)}x`;
}

/**
 * Parses a Flutter asset key into its logical base key and density factor.
 * Example: `assets/images/2.0x/logo.png` → `{ logicalKey: 'assets/images/logo.png', density: '2x' }`.
 */
export function splitDensityVariant(posixKey: string): { logicalKey: string; density: string; isVariant: boolean } {
  const parts = posixKey.split('/');
  if (parts.length >= 2) {
    const parent = parts[parts.length - 2]!;
    const match = DENSITY_DIR_PATTERN.exec(parent);
    if (match !== null) {
      const factor = Number.parseFloat(match[1]!);
      if (Number.isFinite(factor) && factor > 0) {
        const baseParts = [...parts.slice(0, -2), parts[parts.length - 1]!];
        return { logicalKey: baseParts.join('/'), density: formatDensity(factor), isVariant: true };
      }
    }
  }
  return { logicalKey: posixKey, density: '1x', isVariant: false };
}

function collectFilesRecursive(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursive(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function isInsideRoot(rootDir: string, candidate: string): boolean {
  const rel = relative(rootDir, candidate);
  return !rel.startsWith('..') && !isAbsolute(rel);
}

/** Reads `.dart_tool/package_config.json` and returns `packageName → resolved package root directory`. */
export function readPackageRoots(sourceDir: string): Map<string, string> {
  const roots = new Map<string, string>();
  const configPath = join(sourceDir, '.dart_tool', 'package_config.json');
  if (!existsSync(configPath)) return roots;
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as {
      packages?: Array<{ name?: string; rootUri?: string }>;
    };
    const baseDir = dirname(configPath);
    for (const pkg of parsed.packages ?? []) {
      if (typeof pkg.name !== 'string' || typeof pkg.rootUri !== 'string') continue;
      const pkgRoot = pkg.rootUri.startsWith('file://')
        ? fileURLToPath(pkg.rootUri)
        : resolve(baseDir, pkg.rootUri);
      roots.set(pkg.name, pkgRoot);
    }
  } catch {
    // Malformed package_config.json is handled cleanly by callers reporting BRG3046.
  }
  return roots;
}

/**
 * Generates CSS `@font-face` rules for verified font files only.
 * Never invents undeclared weights or styles.
 */
export function generateFontsCss(
  entries: readonly {
    readonly family: string;
    readonly url: string;
    readonly format: string;
    readonly weight?: number;
    readonly style?: 'normal' | 'italic';
  }[],
): string | undefined {
  if (entries.length === 0) return undefined;
  const blocks = entries.map((e) => {
    const lines = [
      '@font-face {',
      `  font-family: ${JSON.stringify(e.family)};`,
      `  src: url(${JSON.stringify(e.url)}) format(${JSON.stringify(e.format)});`,
    ];
    if (e.weight !== undefined) lines.push(`  font-weight: ${e.weight};`);
    if (e.style !== undefined) lines.push(`  font-style: ${e.style};`);
    lines.push('  font-display: swap;', '}');
    return lines.join('\n');
  });
  return `/* GENERATED CODE — DO NOT EDIT. Emitted from pubspec.yaml flutter.fonts. */\n\n${blocks.join('\n\n')}\n`;
}

/**
 * Parses unambiguous `flutter_gen` asset/font declarations from `lib/gen/assets.gen.dart` and `lib/gen/fonts.gen.dart`
 * ONLY when backed by real declared asset/font keys. Ambiguous entries are skipped and reported.
 */
export function parseFlutterGenMappings(
  sourceDir: string,
  declaredAssets: ReadonlySet<string>,
  declaredFonts: ReadonlySet<string>,
  diagnostics: Diagnostic[],
): { assets: Record<string, string>; fonts: Record<string, string> } {
  const assets: Record<string, string> = {};
  const fonts: Record<string, string> = {};

  const assetsGenPath = join(sourceDir, 'lib', 'gen', 'assets.gen.dart');
  if (existsSync(assetsGenPath)) {
    const text = readFileSync(assetsGenPath, 'utf8');
    const regex = /AssetGenImage\s+get\s+([A-Za-z_][A-Za-z0-9_]*)\s*=>\s*(?:const\s+)?AssetGenImage\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const id = match[1]!;
      const key = toPosix(match[2]!);
      if (declaredAssets.has(key)) {
        assets[id] = key;
      } else {
        diagnostics.push({
          code: 'BRG3046',
          severity: 'warning',
          message: `flutter_gen reference \`${id}\` points to \`${key}\`, which is not backed by a copied declared asset.`,
        });
      }
    }
  }

  const fontsGenPath = join(sourceDir, 'lib', 'gen', 'fonts.gen.dart');
  if (existsSync(fontsGenPath)) {
    const text = readFileSync(fontsGenPath, 'utf8');
    const regex = /static\s+const\s+String\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*['"]([^'"]+)['"]\s*;/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const id = match[1]!;
      const family = match[2]!;
      if (declaredFonts.has(family)) {
        fonts[id] = family;
      } else {
        diagnostics.push({
          code: 'BRG3046',
          severity: 'warning',
          message: `flutter_gen font reference \`FontFamily.${id}\` names \`${family}\`, which is not declared in flutter.fonts.`,
        });
      }
    }
  }

  return { assets, fonts };
}

/**
 * Migrates all declared Flutter assets, density variants, fonts, and package-provided assets into `<outDir>/public/assets/`.
 * Deduplicates physical file copies, refuses escaping paths, and emits actionable diagnostics.
 */
export function migrateFlutterResources(sourceDir: string, outDir: string): ResourceMigrationResult {
  const pubspecPath = join(sourceDir, 'pubspec.yaml');
  if (!existsSync(pubspecPath)) {
    return {
      copiedAssets: 0,
      copiedFonts: 0,
      copiedPackageAssets: 0,
      assets: {},
      variants: {},
      fontsCss: undefined,
      flutterGenAssets: {},
      flutterGenFonts: {},
      diagnostics: [],
    };
  }

  const pubspecYaml = readFileSync(pubspecPath, 'utf8');
  const root = resolve(sourceDir);
  const diagnostics: Diagnostic[] = [];
  const copiedSrcPaths = new Set<string>();
  const assets: Record<string, string> = {};
  const variantGroups = new Map<string, Map<string, string>>();
  const hasBaseAsset = new Set<string>();
  const variantOnlyKeys = new Set<string>();

  let copiedAssets = 0;
  let copiedPackageAssets = 0;
  let packageRoots: Map<string, string> | undefined;

  const recordAssetFile = (srcAbs: string, logicalPubKey: string, isPackage: boolean): void => {
    const posixKey = toPosix(logicalPubKey);
    const destPath = join(outDir, 'public', 'assets', posixKey);
    if (!copiedSrcPaths.has(srcAbs)) {
      mkdirSync(dirname(destPath), { recursive: true });
      copyFileSync(srcAbs, destPath);
      copiedSrcPaths.add(srcAbs);
      if (isPackage) copiedPackageAssets += 1;
      else copiedAssets += 1;
    }

    const url = `/assets/${posixKey}`;
    const { logicalKey, density, isVariant } = splitDensityVariant(posixKey);
    const group = variantGroups.get(logicalKey) ?? new Map<string, string>();
    group.set(density, url);
    variantGroups.set(logicalKey, group);

    if (isVariant) {
      variantOnlyKeys.add(logicalKey);
    } else {
      hasBaseAsset.add(logicalKey);
      assets[logicalKey] = url;
    }
  };

  for (const entry of parsePubspecAssets(pubspecYaml)) {
    const cleanEntry = toPosix(entry);

    // Package-provided asset: `packages/<pkg>/<relative/path>`
    if (cleanEntry.startsWith('packages/')) {
      const rest = cleanEntry.slice('packages/'.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) {
        diagnostics.push({
          code: 'BRG3046',
          severity: 'error',
          message: `invalid package asset declaration \`${entry}\`. Expected \`packages/<package>/<path>\`.`,
        });
        continue;
      }
      const pkgName = rest.slice(0, slash);
      const pkgSubPath = rest.slice(slash + 1);
      packageRoots ??= readPackageRoots(root);
      const pkgRoot = packageRoots.get(pkgName);
      if (pkgRoot === undefined) {
        diagnostics.push({
          code: 'BRG3046',
          severity: 'error',
          message: `package asset \`${entry}\` could not be resolved because package \`${pkgName}\` is missing from .dart_tool/package_config.json.`,
        });
        continue;
      }
      // Flutter stores package assets under `<pkgRoot>/lib/<subPath>` or `<pkgRoot>/<subPath>`.
      const normalizedSub = normalize(pkgSubPath);
      const candidateLib = resolve(pkgRoot, 'lib', normalizedSub);
      const candidateDirect = resolve(pkgRoot, normalizedSub);
      if (!isInsideRoot(pkgRoot, candidateLib) || !isInsideRoot(pkgRoot, candidateDirect)) {
        diagnostics.push({
          code: 'BRG3042',
          severity: 'error',
          message: `package asset path \`${entry}\` escapes package root for \`${pkgName}\`.`,
        });
        continue;
      }
      const resolvedSrc = existsSync(candidateLib)
        ? candidateLib
        : existsSync(candidateDirect)
          ? candidateDirect
          : undefined;
      if (resolvedSrc === undefined) {
        diagnostics.push({
          code: 'BRG3040',
          severity: 'error',
          message: `declared package asset \`${entry}\` does not exist in package \`${pkgName}\`.`,
        });
        continue;
      }
      const baseRoot = resolvedSrc === candidateLib ? resolve(pkgRoot, 'lib') : pkgRoot;
      const stat = statSync(resolvedSrc);
      if (stat.isDirectory()) {
        for (const f of collectFilesRecursive(resolvedSrc)) {
          recordAssetFile(f, `packages/${pkgName}/${relative(baseRoot, f)}`, true);
        }
      } else if (stat.isFile()) {
        recordAssetFile(resolvedSrc, cleanEntry, true);
      }
      continue;
    }

    const normalized = normalize(entry).replace(/^\/+/, '');
    const srcPath = resolve(root, normalized);
    if (!isInsideRoot(root, srcPath)) {
      diagnostics.push({
        code: 'BRG3042',
        severity: 'error',
        message: `declared asset path \`${entry}\` escapes the Flutter project root and was refused.`,
      });
      continue;
    }
    if (!existsSync(srcPath)) {
      diagnostics.push({
        code: 'BRG3040',
        severity: 'error',
        message: `declared asset \`${entry}\` does not exist in the Flutter project.`,
      });
      continue;
    }
    const stat = statSync(srcPath);
    if (stat.isDirectory()) {
      for (const f of collectFilesRecursive(srcPath)) {
        recordAssetFile(f, relative(root, f), false);
      }
    } else if (stat.isFile()) {
      recordAssetFile(srcPath, relative(root, srcPath), false);
    }
  }

  // Warn when a density variant exists without a base 1.0x asset, and still register deterministically.
  const variants: Record<string, Record<string, string>> = {};
  for (const logicalKey of [...variantGroups.keys()].sort()) {
    const group = variantGroups.get(logicalKey)!;
    if (variantOnlyKeys.has(logicalKey) && !hasBaseAsset.has(logicalKey)) {
      diagnostics.push({
        code: 'BRG3041',
        severity: 'warning',
        message: `asset \`${logicalKey}\` has density variant(s) (${[...group.keys()].sort().join(', ')}) but no base 1.0x file.`,
      });
      const sortedEntries = [...group.entries()].sort(([a], [b]) => Number.parseFloat(a) - Number.parseFloat(b));
      if (sortedEntries[0] !== undefined) assets[logicalKey] = sortedEntries[0][1];
    }
    if (group.size > 1 || (variantOnlyKeys.has(logicalKey) && !hasBaseAsset.has(logicalKey))) {
      const sorted: Record<string, string> = {};
      for (const [density, url] of [...group.entries()].sort(([a], [b]) => Number.parseFloat(a) - Number.parseFloat(b))) {
        sorted[density] = url;
      }
      variants[logicalKey] = sorted;
    }
  }

  // Fonts: copy real font files, validate duplicates/conflicts, emit exact `@font-face` CSS.
  const fontSpecs = parsePubspecFonts(pubspecYaml, diagnostics);
  const seenFontSlots = new Set<string>();
  const declaredFontFamilies = new Set<string>();
  const fontFaceEntries: Array<{
    family: string;
    url: string;
    format: string;
    weight?: number;
    style?: 'normal' | 'italic';
  }> = [];
  let copiedFonts = 0;

  for (const familySpec of fontSpecs) {
    declaredFontFamilies.add(familySpec.family);
    for (const font of familySpec.fonts) {
      const slotKey = `${familySpec.family}|${font.weight ?? 'default'}|${font.style ?? 'default'}`;
      if (seenFontSlots.has(slotKey)) {
        diagnostics.push({
          code: 'BRG3044',
          severity: 'warning',
          message: `duplicate/conflicting font declaration for family \`${familySpec.family}\` (weight: ${font.weight ?? 'unspecified'}, style: ${font.style ?? 'unspecified'}).`,
        });
        continue;
      }
      seenFontSlots.add(slotKey);

      const cleanAsset = toPosix(font.asset);
      const srcPath = resolve(root, normalize(font.asset).replace(/^\/+/, ''));
      if (!isInsideRoot(root, srcPath)) {
        diagnostics.push({
          code: 'BRG3042',
          severity: 'error',
          message: `declared font path \`${font.asset}\` escapes the Flutter project root and was refused.`,
        });
        continue;
      }
      if (!existsSync(srcPath) || !statSync(srcPath).isFile()) {
        diagnostics.push({
          code: 'BRG3043',
          severity: 'error',
          message: `declared font file \`${font.asset}\` for family \`${familySpec.family}\` does not exist.`,
        });
        continue;
      }
      const format = fontFormatOf(srcPath);
      if (format === undefined) {
        diagnostics.push({
          code: 'BRG3045',
          severity: 'error',
          message: `unsupported font file format \`${font.asset}\`. Supported: .woff2, .woff, .ttf, .otf.`,
        });
        continue;
      }
      const destPath = join(outDir, 'public', 'assets', cleanAsset);
      if (!copiedSrcPaths.has(srcPath)) {
        mkdirSync(dirname(destPath), { recursive: true });
        copyFileSync(srcPath, destPath);
        copiedSrcPaths.add(srcPath);
        copiedFonts += 1;
      }
      fontFaceEntries.push({
        family: familySpec.family,
        url: `/assets/${cleanAsset}`,
        format,
        ...(font.weight !== undefined ? { weight: font.weight } : {}),
        ...(font.style !== undefined ? { style: font.style } : {}),
      });
    }
  }

  const fontsCss = generateFontsCss(fontFaceEntries);
  const sortedAssets: Record<string, string> = {};
  for (const k of Object.keys(assets).sort()) sortedAssets[k] = assets[k]!;

  const flutterGen = parseFlutterGenMappings(root, new Set(Object.keys(sortedAssets)), declaredFontFamilies, diagnostics);

  return {
    copiedAssets,
    copiedFonts,
    copiedPackageAssets,
    assets: sortedAssets,
    variants,
    fontsCss,
    flutterGenAssets: flutterGen.assets,
    flutterGenFonts: flutterGen.fonts,
    diagnostics,
  };
}

/**
 * Backward-compatible helper copying declared `flutter.assets` into `<outDir>/public/assets/`.
 * Returns the total number of copied asset files (including package assets).
 */
export function copyFlutterAssets(sourceDir: string, outDir: string): number {
  const result = migrateFlutterResources(sourceDir, outDir);
  return result.copiedAssets + result.copiedPackageAssets;
}
