import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'radio_translation_clipboard.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('RadioGroup, RadioListTile, FractionalTranslation, Clipboard.setData, and inputDecorationTheme (real analyzer to real tsc)', () => {
  const after = compiledFrom(raw);

  it('generates cleanly with zero errors and emits expected JSX and Clipboard call', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/radio-translation-demo.tsx') ?? '';
    expect(demo).toContain('<RadioGroup');
    expect(demo).toContain('<RadioListTile');
    expect(demo).toContain('<FractionalTranslation');
    expect(demo).toContain('Clipboard.setData(new ClipboardData(');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    typecheckEmitted(files);
  }, 120_000);
});
