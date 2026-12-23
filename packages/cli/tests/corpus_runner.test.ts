import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '..', '..');
const runnerPath = join(repoRoot, 'tools', 'corpus', 'run-corpus.mjs');

describe('Phase 3A: deterministic corpus runner', () => {
  const dirs: string[] = [];
  const makeDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-corpus-test-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function createFixture(root: string, name: string, opts: { pubspec?: boolean; uir?: string } = {}): void {
    const dir = join(root, 'fixtures', 'apps', name);
    mkdirSync(join(dir, 'lib'), { recursive: true });
    if (opts.pubspec !== false) {
      writeFileSync(join(dir, 'pubspec.yaml'), `name: ${name}\n`);
    }
    writeFileSync(join(dir, 'lib', 'main.dart'), '// fixture\n');
    if (opts.uir !== undefined) {
      mkdirSync(join(dir, '.bridge'), { recursive: true });
      writeFileSync(join(dir, '.bridge', 'uir.ndjson'), opts.uir);
    }
  }

  it('discovers fixtures, handles exclusions/missing pubspec, isolates failures, and reports deterministically', () => {
    const root = makeDir();
    createFixture(root, 'app_missing_pubspec', { pubspec: false });
    createFixture(root, 'app_no_uir');
    createFixture(root, 'app_excluded', { uir: '{}\n' });
    createFixture(root, 'app_corrupt_uir', { uir: '{not valid json\n' });
    createFixture(root, 'app_empty_ok', { uir: '' });

    const run1 = execFileSync(
      process.execPath,
      [runnerPath, '--root', root, '--exclude', 'app_excluded', '--json'],
      { encoding: 'utf8' },
    );
    const run2 = execFileSync(
      process.execPath,
      [runnerPath, '--root', root, '--exclude', 'app_excluded', '--json'],
      { encoding: 'utf8' },
    );

    // Byte-identical deterministic JSON across repeat runs.
    expect(run1).toBe(run2);

    const report = JSON.parse(run1) as {
      verificationLevel: string;
      summary: {
        discovered: number;
        processed: number;
        passed: number;
        generateFailed: number;
        excluded: number;
      };
      apps: Array<{ name: string; status: string; reason?: string }>;
    };

    expect(report.verificationLevel).toBe('uir-normalize-generate');
    expect(report.summary.discovered).toBe(5);
    expect(report.summary.excluded).toBe(3);
    expect(report.summary.processed).toBe(2);

    const byName = Object.fromEntries(report.apps.map((a) => [a.name, a]));
    expect(byName['app_missing_pubspec']?.status).toBe('excluded');
    expect(byName['app_missing_pubspec']?.reason).toContain('missing pubspec.yaml');
    expect(byName['app_no_uir']?.status).toBe('excluded');
    expect(byName['app_no_uir']?.reason).toContain('no pre-built UIR');
    expect(byName['app_excluded']?.status).toBe('excluded');
    expect(byName['app_excluded']?.reason).toContain('--exclude');
    // One corrupt fixture does NOT prevent reporting the remaining fixtures.
    expect(byName['app_corrupt_uir']?.status).toBe('generate_failed');
    expect(byName['app_empty_ok']).toBeDefined();

    // Fixture source files remain untouched.
    expect(readFileSync(join(root, 'fixtures', 'apps', 'app_empty_ok', 'lib', 'main.dart'), 'utf8')).toBe('// fixture\n');
  });

  it('returns non-zero exit code with --fail-on-error when any processed app fails', () => {
    const root = makeDir();
    createFixture(root, 'app_corrupt', { uir: '{bad\n' });

    let exitCode = 0;
    try {
      execFileSync(
        process.execPath,
        [runnerPath, '--root', root, '--fail-on-error', '--json'],
        { encoding: 'utf8', stdio: 'pipe' },
      );
    } catch (err) {
      exitCode = (err as { status?: number }).status ?? 0;
    }
    expect(exitCode).toBe(1);
  });
});
