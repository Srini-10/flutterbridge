import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, '..', '..', '..', '..', 'fixtures', 'uir');
const positiveRaw = readFileSync(join(fixtureDir, 'menus_back_textstyle.ndjson'), 'utf8');
const refusalRaw = readFileSync(join(fixtureDir, 'menus_back_refusals.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('DefaultTextStyle, BackButton, DropdownMenu, and DropdownMenuEntry (real analyzer to real tsc)', () => {
  const after = compiledFrom(positiveRaw);

  it('generates cleanly with zero errors and emits expected components', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/menus-back-demo.tsx') ?? '';
    expect(demo).toContain('<DefaultTextStyle');
    expect(demo).toContain('<BackButton');
    expect(demo).toContain('<DropdownMenu');
    expect(demo).toContain('new DropdownMenuEntry(');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    typecheckEmitted(files);
  }, 120_000);
});

describe('unsupported DropdownMenu parameters refuse loudly', () => {
  const after = compiledFrom(refusalRaw);

  it('refuses filterCallback and searchCallback with BRG3017', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    const errors = reported.filter((d) => d.severity === 'error');

    expect(files).toEqual([]);
    expect(errors.some((d) => d.code === 'BRG3017' && d.message.includes('`DropdownMenu` renders, but not with `filterCallback`'))).toBe(true);
    expect(errors.some((d) => d.code === 'BRG3017' && d.message.includes('`DropdownMenu` renders, but not with `searchCallback`'))).toBe(true);
  });
});
