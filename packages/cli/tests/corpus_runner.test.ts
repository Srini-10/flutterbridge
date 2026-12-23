import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = resolve(process.cwd(), '..', '..');
const runnerPath = join(repoRoot, 'tools', 'corpus', 'run-corpus.mjs');

describe('Phase 3A: corpus runner acceptance contracts', () => {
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

  function runJson(args: string[]): { status: number; stdout: string } {
    try {
      return {
        status: 0,
        stdout: execFileSync(process.execPath, [runnerPath, ...args], { encoding: 'utf8', stdio: 'pipe' }),
      };
    } catch (err) {
      const e = err as { status?: number; stdout?: string };
      return { status: e.status ?? 1, stdout: e.stdout ?? '' };
    }
  }

  it('reports actual executed stages in UIR mode (analyzer is NOT run)', () => {
    const root = makeDir();
    createFixture(root, 'positive_app', { uir: '' });
    const res = runJson(['--root', root, '--expectations', join(root, 'none.json'), '--json']);
    const report = JSON.parse(res.stdout) as {
      verificationLevel: string;
      stagesExecuted: string[];
      summary: { stageFailures: { analyzer: number | null } };
    };
    expect(report.verificationLevel).toBe('uir-normalize-generate');
    expect(report.stagesExecuted).toEqual(['normalizer', 'react_generator']);
    expect(report.summary.stageFailures.analyzer).toBeNull();
  });

  it('classifies ineligible apps, isolates failures, preserves source files, and produces byte-identical JSON', () => {
    const root = makeDir();
    createFixture(root, 'app_missing_pubspec', { pubspec: false });
    createFixture(root, 'app_no_uir');
    createFixture(root, 'app_excluded', { uir: '{}\n' });
    createFixture(root, 'app_corrupt_uir', { uir: '{not valid json\n' });
    createFixture(root, 'app_empty_ok', { uir: '' });

    const args = ['--root', root, '--exclude', 'app_excluded', '--expectations', join(root, 'none.json'), '--json'];
    const run1 = runJson(args);
    const run2 = runJson(args);

    expect(run1.stdout).toBe(run2.stdout);

    const report = JSON.parse(run1.stdout) as {
      summary: { discovered: number; ineligible: number; processed: number; unexpectedFailures: number };
      apps: Array<{ name: string; status: string; reason?: string }>;
    };
    expect(report.summary.discovered).toBe(5);
    expect(report.summary.ineligible).toBe(3);
    expect(report.summary.processed).toBe(2);
    expect(report.summary.unexpectedFailures).toBe(1);

    const byName = Object.fromEntries(report.apps.map((a) => [a.name, a]));
    expect(byName['app_missing_pubspec']?.status).toBe('not_eligible');
    expect(byName['app_no_uir']?.status).toBe('not_eligible');
    expect(byName['app_excluded']?.status).toBe('not_eligible');
    expect(byName['app_corrupt_uir']?.status).toBe('unexpected_failure');
    expect(readFileSync(join(root, 'fixtures', 'apps', 'app_empty_ok', 'lib', 'main.dart'), 'utf8')).toBe('// fixture\n');
  });

  it('verifies expected_refusal fixtures pass --fail-on-error when codes match', () => {
    const root = makeDir();
    const expPath = join(root, 'exp.json');
    writeFileSync(
      expPath,
      JSON.stringify({
        int_bit_refusal: {
          expectedStatus: 'expected_refusal',
          phase: 'generate',
          expectedCodes: ['BRG3002', 'BRG3005'],
          testSource: 'packages/generators/react/tests/support.ts',
        },
      }),
    );

    const res = runJson([
      '--root',
      repoRoot,
      '--filter',
      'counter,int_bit_refusal',
      '--expectations',
      expPath,
      '--fail-on-error',
      '--json',
    ]);
    expect(res.status).toBe(0);

    const report = JSON.parse(res.stdout) as {
      summary: {
        positivePassed: number;
        expectedRefusalsVerified: number;
        unexpectedFailures: number;
        unexpectedSuccesses: number;
        positiveSuccessRate: number;
        contractPassRate: number;
      };
      apps: Array<{ name: string; status: string }>;
    };
    expect(report.summary.positivePassed).toBe(1);
    expect(report.summary.expectedRefusalsVerified).toBe(1);
    expect(report.summary.unexpectedFailures).toBe(0);
    expect(report.summary.unexpectedSuccesses).toBe(0);
    expect(report.summary.positiveSuccessRate).toBe(100);
    expect(report.summary.contractPassRate).toBe(100);
  });

  it('flags unexpected_success when a negative fixture succeeds and exits non-zero', () => {
    const root = makeDir();
    const expPath = join(root, 'exp.json');
    writeFileSync(
      expPath,
      JSON.stringify({
        counter: {
          expectedStatus: 'expected_refusal',
          phase: 'generate',
          expectedCodes: ['BRG3005'],
          testSource: 'synthetic-test',
        },
      }),
    );

    const res = runJson(['--root', repoRoot, '--filter', 'counter', '--expectations', expPath, '--json']);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout) as { apps: Array<{ status: string }> };
    expect(report.apps[0]?.status).toBe('unexpected_success');
  });

  it('flags unexpected_failure when a negative fixture fails with wrong diagnostic code', () => {
    const root = makeDir();
    const expPath = join(root, 'exp.json');
    writeFileSync(
      expPath,
      JSON.stringify({
        int_bit_refusal: {
          expectedStatus: 'expected_refusal',
          phase: 'generate',
          expectedCodes: ['BRG9999'],
          testSource: 'synthetic-test',
        },
      }),
    );

    const res = runJson([
      '--root',
      repoRoot,
      '--filter',
      'int_bit_refusal',
      '--expectations',
      expPath,
      '--fail-on-error',
      '--json',
    ]);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout) as { apps: Array<{ status: string; reason?: string }> };
    expect(report.apps[0]?.status).toBe('unexpected_failure');
    expect(report.apps[0]?.reason).toContain('BRG9999');
  });

  it('keeps hello_bridge classified as unexpected_failure (normalize phase BRG2305)', () => {
    const res = runJson(['--root', repoRoot, '--filter', 'hello_bridge', '--fail-on-error', '--json']);
    expect(res.status).toBe(1);
    const report = JSON.parse(res.stdout) as {
      summary: { stageFailures: { normalizer: number } };
      apps: Array<{ name: string; status: string; phase: string; codes: Record<string, number> }>;
    };
    expect(report.summary.stageFailures.normalizer).toBe(1);
    expect(report.apps[0]?.status).toBe('unexpected_failure');
    expect(report.apps[0]?.phase).toBe('normalize');
    expect(report.apps[0]?.codes['BRG2305']).toBe(2);
  });

  it('resolves sibling local path dependencies in isolated live mode', () => {
    const res = runJson([
      '--root',
      repoRoot,
      '--mode=live',
      '--filter',
      'cross_package_app,module_emission',
      '--fail-on-error',
      '--json',
    ]);
    expect(res.status).toBe(0);
    const report = JSON.parse(res.stdout) as {
      verificationLevel: string;
      summary: { positivePassed: number; unexpectedFailures: number; stageFailures: { analyzer: number } };
      apps: Array<{ name: string; status: string; emittedFiles: number }>;
    };
    expect(report.verificationLevel).toBe('live-analyze-normalize-generate');
    expect(report.summary.positivePassed).toBe(2);
    expect(report.summary.unexpectedFailures).toBe(0);
    expect(report.summary.stageFailures.analyzer).toBe(0);
    expect(report.apps.map((a) => [a.name, a.status])).toEqual([
      ['cross_package_app', 'passed'],
      ['module_emission', 'passed'],
    ]);
  }, 180_000);
});
