import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, '..', '..', '..', '..', 'fixtures', 'uir');
const positiveRaw = readFileSync(join(fixtureDir, 'dialog_focus_controls.ndjson'), 'utf8');
const refusalRaw = readFileSync(join(fixtureDir, 'dialog_focus_refusals.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('Dialog, Focus, FocusTraversalGroup, MouseRegion, and controller members (real analyzer to real tsc)', () => {
  const after = compiledFrom(positiveRaw);

  it('generates cleanly with zero errors and emits expected JSX and controller/focus types', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/focus-controls-demo.tsx') ?? '';
    const clearButton = fileAt(files, 'src/components/clear-button.tsx') ?? '';
    const focusCard = fileAt(files, 'src/components/focus-card.tsx') ?? '';

    expect(demo).toContain('<FocusTraversalGroup');
    expect(demo).toContain('<MouseRegion');
    expect(demo).toContain('<DialogHost');
    expect(demo).toContain('<Dialog fullscreen={true}');
    expect(demo).toContain('<Dialog child={');
    expect(demo).toContain('_focusNode.get().unfocus()');

    expect(clearButton).toContain('controller: TextEditingController');
    expect(clearButton).toContain('controller.clear()');

    expect(focusCard).toContain('focusNode: FocusNode');
    expect(focusCard).toContain('<Focus');
    expect(focusCard).toContain('focusNode.requestFocus()');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    typecheckEmitted(files);
  }, 120_000);
});

describe('unsupported controller members and focus parameters refuse loudly', () => {
  const after = compiledFrom(refusalRaw);

  it('refuses unmodeled TextEditingController/FocusNode members and Focus/FocusTraversalGroup parameters', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    const errors = reported.filter((d) => d.severity === 'error');

    expect(files).toEqual([]);
    expect(errors.some((d) => d.code === 'BRG3013' && d.message.includes('`TextEditingController.hasListeners`'))).toBe(true);
    expect(errors.some((d) => d.code === 'BRG3013' && d.message.includes('`FocusNode.nextFocus`'))).toBe(true);
    expect(errors.some((d) => d.code === 'BRG3017' && d.message.includes('`FocusTraversalGroup` renders, but not with `policy`'))).toBe(true);
    expect(errors.some((d) => d.code === 'BRG3017' && d.message.includes('`Focus` renders, but not with `onKeyEvent`'))).toBe(true);
  });
});
