// Copies Flutter `pubspec.yaml` `flutter.assets` into `<outDir>/public/assets/` (P2-5).

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';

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
    const stripped = rawLine.replace(/\s+#.*$/, '');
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
      const value = trimmed.slice(1).trim().replace(/^(['"])(.*)\1$/, '$2');
      if (value !== '') assets.push(value);
    }
  }

  return assets;
}

function copyDirRecursive(srcDir: string, destDir: string): number {
  let count = 0;
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dest = join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(src, dest);
    } else if (entry.isFile()) {
      copyFileSync(src, dest);
      count++;
    }
  }
  return count;
}

/**
 * Copies every file/directory listed under `flutter.assets` in `<sourceDir>/pubspec.yaml` into
 * `<outDir>/public/assets/<entry>`, matching `@flutterbridge/gen-react`'s `/assets/<key>` manifest URLs.
 */
export function copyFlutterAssets(sourceDir: string, outDir: string): number {
  const pubspecPath = join(sourceDir, 'pubspec.yaml');
  if (!existsSync(pubspecPath)) return 0;

  const entries = parsePubspecAssets(readFileSync(pubspecPath, 'utf8'));
  if (entries.length === 0) return 0;

  const root = resolve(sourceDir);
  let copied = 0;

  for (const entry of entries) {
    const normalized = normalize(entry).replace(/^\/+/, '');
    const srcPath = resolve(root, normalized);
    const rel = relative(root, srcPath);
    if (rel.startsWith('..') || !existsSync(srcPath)) continue;

    const destPath = join(outDir, 'public', 'assets', normalized);
    const stat = statSync(srcPath);
    if (stat.isDirectory()) {
      copied += copyDirRecursive(srcPath, destPath);
    } else if (stat.isFile()) {
      mkdirSync(dirname(destPath), { recursive: true });
      copyFileSync(srcPath, destPath);
      copied++;
    }
  }

  return copied;
}
