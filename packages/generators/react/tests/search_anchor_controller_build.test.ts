import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(
  join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'search_anchor_controller.ndjson'),
  'utf8',
);

afterAll(cleanupBuildProofTemporaries);

describe('SearchAnchor.bar and SearchController (real analyzer to real tsc)', () => {
  const after = compiledFrom(raw);

  it('generates cleanly with zero errors and emits SearchAnchor and SearchController calls', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/search-anchor-demo.tsx') ?? '';
    expect(demo).toContain('<SearchAnchor');
    expect(demo).toContain('isBar={true}');
    expect(demo).toContain('controller.value.text');
    expect(demo).toContain('controller.closeView(');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context } = harness(after);
    const { files } = reactGenerator.generate(context);
    typecheckEmitted(files);
  }, 20_000);
});
