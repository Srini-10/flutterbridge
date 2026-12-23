import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

afterAll(cleanupBuildProofTemporaries);

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(here, '..', '..', '..', '..');

describe('ADR-0055 reclassified positive fixture contracts', () => {
  it('subclass_construction_refusal: emits Child extends Base with overridden getter and virtual dispatch', () => {
    const raw = readFileSync(
      join(repoRoot, 'fixtures/apps/subclass_construction_refusal/.bridge/uir.ndjson'),
      'utf8',
    );
    const { context, reported } = harness(compiledFrom(raw));
    const { files } = reactGenerator.generate(context);

    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const dart = fileAt(files, 'src/generated/dart/app/lib/main.ts') ?? '';
    expect(dart).toContain('export class Base');
    expect(dart).toContain('export class Child extends Base');
    expect(dart).toMatch(/get value\(\): number \{\s*return 1;\s*\}/);
    expect(dart).toMatch(/get value\(\): number \{\s*return 2;\s*\}/);
    expect(dart).toContain('Base.$isA(type)');

    const screen = fileAt(files, 'src/components/screen.tsx') ?? '';
    expect(screen).toContain('Child.$new$Child()');
    const show = fileAt(files, 'src/components/show.tsx') ?? '';
    expect(show).toContain('props.base.value');

    typecheckEmitted(files);
  }, 30_000);

  it('unmodelled_class_member: emits fields, getters, compute(), checked arithmetic, and nested reads', () => {
    const raw = readFileSync(
      join(repoRoot, 'fixtures/apps/unmodelled_class_member/.bridge/uir.ndjson'),
      'utf8',
    );
    const { context, reported } = harness(compiledFrom(raw));
    const { files } = reactGenerator.generate(context);

    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const dart = fileAt(files, 'src/generated/dart/app/lib/main.ts') ?? '';
    for (const cls of ['Model', 'Alpha', 'Beta', 'Base', 'Child2', 'Parent']) {
      expect(dart).toContain(`export class ${cls}`);
    }
    expect(dart).toContain('get doubled(): number');
    expect(dart).toContain('compute(): number');
    expect(dart).toContain('intMul(this.count, 2)');
    expect(dart).toContain('intAdd(this.count, 1)');

    const home = fileAt(files, 'src/components/home.tsx') ?? '';
    expect(home).toContain('props.model.count');
    expect(home).toContain('props.model.doubled');
    expect(home).toContain('props.model.compute()');
    expect(home).toContain('props.alpha.value');
    expect(home).toContain('props.beta.value');
    expect(home).toContain('props.base.value');
    expect(home).toContain('props.parent.child.name');

    typecheckEmitted(files);
  }, 30_000);
});
