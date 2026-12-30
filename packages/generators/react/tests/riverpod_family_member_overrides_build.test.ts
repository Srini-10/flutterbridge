import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import {
  cleanupBuildProofTemporaries,
  compiledFrom,
  fileAt,
  harness,
  riverpodFamilyMemberOverridesRaw,
  typecheckEmitted,
} from './support.js';

// The family-member override build-proof: real analyzer output in, real `bridge normalize`, real
// generator, real `tsc --strict` against the real kit. `itemByIdProvider('a').overrideWithValue(...)`
// and `filterByIdProvider('all').overrideWith((ref) => ...)` at the application root lower through the
// ordinary expression path (a family application is already a `ProviderInstance`, and `.overrideWithValue`/
// `.overrideWith` are already its methods) into `<ProviderScope overrides={[...]}>`; the runtime then
// replaces exactly those members (`packages/runtimes/react/tests/riverpod_family_member_overrides.test.ts`,
// recorded from the real `riverpod` 2.6.1). Before this slice the generated code typechecked but the
// container threw "Overriding a member of a family is not supported." at startup.

afterAll(cleanupBuildProofTemporaries);

const normalized = compiledFrom(riverpodFamilyMemberOverridesRaw());

describe('family-member overrides at the application root, real analyzer to real tsc', () => {
  it('generates with no error', () => {
    const { context, reported } = harness(normalized);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
  });

  it('both member overrides lower into the `<ProviderScope overrides={[...]}>` prop, argument included', () => {
    const { context } = harness(normalized);
    const { files } = reactGenerator.generate(context);
    const providers = fileAt(files, 'app/providers.tsx') ?? '';
    expect(providers).toContain('<ProviderScope overrides={[');
    expect(providers).toContain("itemByIdProvider('a').overrideWithValue('overridden-a')");
    expect(providers).toMatch(/filterByIdProvider\('all'\)\.overrideWith\(\(ref\) => \{\s*return 'seeded-all';\s*\}\)/);
  });

  it('the whole emitted project typechecks against the real runtime kit', () => {
    const { context } = harness(normalized);
    const { files } = reactGenerator.generate(context);
    typecheckEmitted(files);
  }, 120_000);
});
