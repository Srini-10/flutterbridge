import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'runtime_theme.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('Runtime theme choice & Theme.of helpers (real analyzer to real tsc)', () => {
  const after = compiledFrom(raw);

  it('generates cleanly with zero errors and lowers Theme.of, Brightness, and TextTheme.apply', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/runtime-theme-demo.tsx') ?? '';
    expect(demo).toContain('useTheme()');
    expect(demo).toContain('Theme.of(_theme)');
    expect(demo).toContain('Brightness.light');
    expect(demo).toContain('.textTheme.apply(');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context } = harness(after);
    const { files } = reactGenerator.generate(context);
    typecheckEmitted(files);
  }, 20_000);
});
