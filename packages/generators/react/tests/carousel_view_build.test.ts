import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'carousel_view.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('CarouselView (real analyzer to real tsc)', () => {
  const after = compiledFrom(raw);

  it('generates cleanly with zero errors and emits CarouselView', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/carousel-view-demo.tsx') ?? '';
    expect(demo).toContain('<CarouselView');
    expect(demo).toContain('itemExtent={180}');
    expect(demo).toContain('shrinkExtent={100}');
    expect(demo).toContain('itemSnapping={true}');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context } = harness(after);
    const { files } = reactGenerator.generate(context);
    typecheckEmitted(files);
  }, 20_000);
});
