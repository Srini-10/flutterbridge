import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { copyFlutterAssets, parsePubspecAssets } from '../src/internal/assets.js';

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('P2-5 CLI Flutter asset copying', () => {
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

  it('copies declared files and directories into <outDir>/public/assets/', () => {
    const root = mkdtempSync(join(tmpdir(), 'fb-assets-'));
    temps.push(root);
    const src = join(root, 'app');
    const out = join(root, 'out');

    mkdirSync(join(src, 'images'), { recursive: true });
    mkdirSync(join(src, 'assets', 'icons'), { recursive: true });
    writeFileSync(join(src, 'images', 'logo.png'), 'PNG_DATA');
    writeFileSync(join(src, 'assets', 'icons', 'home.svg'), '<svg/>');
    writeFileSync(
      join(src, 'pubspec.yaml'),
      `name: app\nflutter:\n  assets:\n    - images/logo.png\n    - assets/icons/\n    - ../outside.txt\n`,
    );

    const count = copyFlutterAssets(src, out);
    expect(count).toBe(2);
    expect(readFileSync(join(out, 'public', 'assets', 'images', 'logo.png'), 'utf8')).toBe('PNG_DATA');
    expect(readFileSync(join(out, 'public', 'assets', 'assets', 'icons', 'home.svg'), 'utf8')).toBe('<svg/>');
    expect(existsSync(join(out, 'public', 'outside.txt'))).toBe(false);
  });
});
