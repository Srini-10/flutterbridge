import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import {
  copyFlutterAssets,
  migrateFlutterResources,
  parsePubspecAssets,
  parsePubspecFonts,
  splitDensityVariant,
} from '../src/internal/assets.js';

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 3B: Flutter asset, density-variant, font, package-asset, and flutter_gen preservation', () => {
  it('parses flutter.assets files and directories from pubspec.yaml', () => {
    const yaml = `
name: my_app
dependencies:
  flutter:
    sdk: flutter

flutter:
  uses-material-design: true
  assets:
    - images/logo.png # app logo
    - 'assets/icons/'
    - "data/config.json"
  fonts:
    - family: Roboto
`;
    expect(parsePubspecAssets(yaml)).toEqual([
      'images/logo.png',
      'assets/icons/',
      'data/config.json',
    ]);
  });

  it('copies declared files and nested directories, deduplicates, and reports missing/escaping paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'fb-assets-'));
    temps.push(root);
    const src = join(root, 'app');
    const out = join(root, 'out');

    mkdirSync(join(src, 'images'), { recursive: true });
    mkdirSync(join(src, 'assets', 'icons', 'sub'), { recursive: true });
    writeFileSync(join(src, 'images', 'logo.png'), 'PNG_DATA');
    writeFileSync(join(src, 'assets', 'icons', 'sub', 'home.svg'), '<svg/>');
    writeFileSync(
      join(src, 'pubspec.yaml'),
      [
        'name: app',
        'flutter:',
        '  assets:',
        '    - images/logo.png',
        '    - images/logo.png', // duplicate
        '    - assets/icons/',
        '    - images/missing.png',
        '    - ../outside.txt',
      ].join('\n'),
    );

    const res = migrateFlutterResources(src, out);
    expect(res.copiedAssets).toBe(2);
    expect(readFileSync(join(out, 'public', 'assets', 'images', 'logo.png'), 'utf8')).toBe('PNG_DATA');
    expect(readFileSync(join(out, 'public', 'assets', 'assets', 'icons', 'sub', 'home.svg'), 'utf8')).toBe('<svg/>');
    expect(existsSync(join(out, 'public', 'outside.txt'))).toBe(false);
    expect(res.diagnostics.map((d) => d.code)).toContain('BRG3040');
    expect(res.diagnostics.map((d) => d.code)).toContain('BRG3042');
    // Original source untouched.
    expect(readFileSync(join(src, 'images', 'logo.png'), 'utf8')).toBe('PNG_DATA');
    // Backward-compatible wrapper still returns count.
    expect(copyFlutterAssets(src, join(root, 'out2'))).toBe(2);
  });

  it('groups 1.0x/2.0x/3.0x density variants and warns on missing base 1.0x asset', () => {
    expect(splitDensityVariant('assets/images/logo.png')).toEqual({
      logicalKey: 'assets/images/logo.png',
      density: '1x',
      isVariant: false,
    });
    expect(splitDensityVariant('assets/images/2.0x/logo.png')).toEqual({
      logicalKey: 'assets/images/logo.png',
      density: '2x',
      isVariant: true,
    });

    const root = mkdtempSync(join(tmpdir(), 'fb-variants-'));
    temps.push(root);
    const src = join(root, 'app');
    const out = join(root, 'out');
    mkdirSync(join(src, 'assets', 'images', '2.0x'), { recursive: true });
    mkdirSync(join(src, 'assets', 'images', '3.0x'), { recursive: true });
    writeFileSync(join(src, 'assets', 'images', 'logo.png'), '1X');
    writeFileSync(join(src, 'assets', 'images', '2.0x', 'logo.png'), '2X');
    writeFileSync(join(src, 'assets', 'images', '3.0x', 'logo.png'), '3X');
    writeFileSync(join(src, 'assets', 'images', '2.0x', 'orphan.png'), 'ORPHAN_2X');
    writeFileSync(
      join(src, 'pubspec.yaml'),
      'name: app\nflutter:\n  assets:\n    - assets/images/\n',
    );

    const res = migrateFlutterResources(src, out);
    expect(res.variants['assets/images/logo.png']).toEqual({
      '1x': '/assets/assets/images/logo.png',
      '2x': '/assets/assets/images/2.0x/logo.png',
      '3x': '/assets/assets/images/3.0x/logo.png',
    });
    expect(res.variants['assets/images/orphan.png']).toEqual({
      '2x': '/assets/assets/images/2.0x/orphan.png',
    });
    expect(res.diagnostics.some((d) => d.code === 'BRG3041' && d.message.includes('orphan.png'))).toBe(true);
  });

  it('copies flutter.fonts, emits exact @font-face CSS, and refuses missing/invalid/duplicate weights', () => {
    const root = mkdtempSync(join(tmpdir(), 'fb-fonts-'));
    temps.push(root);
    const src = join(root, 'app');
    const out = join(root, 'out');
    mkdirSync(join(src, 'fonts'), { recursive: true });
    writeFileSync(join(src, 'fonts', 'Brand-Regular.woff2'), 'WOFF2');
    writeFileSync(join(src, 'fonts', 'Brand-BoldItalic.ttf'), 'TTF');
    const yaml = `
name: app
flutter:
  fonts:
    - family: Brand
      fonts:
        - asset: fonts/Brand-Regular.woff2
          weight: 400
        - asset: fonts/Brand-BoldItalic.ttf
          weight: 700
          style: italic
        - asset: fonts/Brand-Regular.woff2
          weight: 400
        - asset: fonts/Missing.woff2
          weight: 500
        - asset: fonts/Bad.ttf
          weight: 950
`;
    const diags: Array<{ code: string; severity: 'error' | 'warning' | 'info'; message: string }> = [];
    const parsed = parsePubspecFonts(yaml, diags);
    expect(parsed).toHaveLength(1);
    expect(diags.some((d) => d.code === 'BRG3045')).toBe(true);

    writeFileSync(join(src, 'pubspec.yaml'), yaml);
    const res = migrateFlutterResources(src, out);
    expect(res.copiedFonts).toBe(2);
    expect(res.fontsCss).toContain('font-family: "Brand";');
    expect(res.fontsCss).toContain('font-weight: 400;');
    expect(res.fontsCss).toContain('font-weight: 700;');
    expect(res.fontsCss).toContain('font-style: italic;');
    expect(res.fontsCss).not.toContain('font-weight: 500;');
    expect(res.diagnostics.some((d) => d.code === 'BRG3043')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'BRG3044')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'BRG3045')).toBe(true);
  });

  it('resolves package-provided assets via package_config.json without escaping package root', () => {
    const root = mkdtempSync(join(tmpdir(), 'fb-pkg-assets-'));
    temps.push(root);
    const src = join(root, 'app');
    const pkg = join(root, 'pkg_ui');
    const out = join(root, 'out');
    mkdirSync(join(src, '.dart_tool'), { recursive: true });
    mkdirSync(join(pkg, 'lib', 'assets'), { recursive: true });
    writeFileSync(join(pkg, 'lib', 'assets', 'badge.png'), 'PKG_PNG');
    writeFileSync(
      join(src, '.dart_tool', 'package_config.json'),
      JSON.stringify({
        configVersion: 2,
        packages: [{ name: 'pkg_ui', rootUri: pathToFileURL(pkg).href }],
      }),
    );
    writeFileSync(
      join(src, 'pubspec.yaml'),
      [
        'name: app',
        'flutter:',
        '  assets:',
        '    - packages/pkg_ui/assets/badge.png',
        '    - packages/pkg_ui/../../escape.png',
        '    - packages/missing_pkg/a.png',
      ].join('\n'),
    );

    const res = migrateFlutterResources(src, out);
    expect(res.copiedPackageAssets).toBe(1);
    expect(readFileSync(join(out, 'public', 'assets', 'packages', 'pkg_ui', 'assets', 'badge.png'), 'utf8')).toBe('PKG_PNG');
    expect(res.diagnostics.some((d) => d.code === 'BRG3042')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'BRG3046')).toBe(true);
  });

  it('resolves unambiguous flutter_gen references backed by real declared assets and fonts', () => {
    const root = mkdtempSync(join(tmpdir(), 'fb-fgen-'));
    temps.push(root);
    const src = join(root, 'app');
    const out = join(root, 'out');
    mkdirSync(join(src, 'images'), { recursive: true });
    mkdirSync(join(src, 'fonts'), { recursive: true });
    mkdirSync(join(src, 'lib', 'gen'), { recursive: true });
    writeFileSync(join(src, 'images', 'logo.png'), 'PNG');
    writeFileSync(join(src, 'fonts', 'Inter.woff2'), 'WOFF2');
    writeFileSync(
      join(src, 'pubspec.yaml'),
      [
        'name: app',
        'flutter:',
        '  assets:',
        '    - images/logo.png',
        '  fonts:',
        '    - family: Inter',
        '      fonts:',
        '        - asset: fonts/Inter.woff2',
        '          weight: 400',
      ].join('\n'),
    );
    writeFileSync(
      join(src, 'lib', 'gen', 'assets.gen.dart'),
      [
        "AssetGenImage get logo => const AssetGenImage('images/logo.png');",
        "AssetGenImage get ghost => const AssetGenImage('images/ghost.png');",
      ].join('\n'),
    );
    writeFileSync(
      join(src, 'lib', 'gen', 'fonts.gen.dart'),
      [
        "static const String inter = 'Inter';",
        "static const String unknown = 'UnknownFont';",
      ].join('\n'),
    );

    const r1 = migrateFlutterResources(src, out);
    const r2 = migrateFlutterResources(src, join(root, 'out2'));
    expect(r1.flutterGenAssets).toEqual({ logo: 'images/logo.png' });
    expect(r1.flutterGenFonts).toEqual({ inter: 'Inter' });
    expect(r1.diagnostics.filter((d) => d.code === 'BRG3046')).toHaveLength(2);
    expect(JSON.stringify(r1.assets)).toBe(JSON.stringify(r2.assets));
    expect(JSON.stringify(r1.variants)).toBe(JSON.stringify(r2.variants));
    expect(r1.fontsCss).toBe(r2.fontsCss);
  });
});
