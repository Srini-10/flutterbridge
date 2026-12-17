import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { reactGenerator } from '../src/index.js';
import { cleanupBuildProofTemporaries, compiledFrom, fileAt, harness, typecheckEmitted } from './support.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, '..', '..', '..', '..', 'fixtures', 'uir', 'popup_menu_anchor.ndjson'), 'utf8');

afterAll(cleanupBuildProofTemporaries);

describe('PopupMenuButton and MenuAnchor (real analyzer to real tsc)', () => {
  const after = compiledFrom(raw);

  it('generates cleanly with zero errors and emits expected menu components', () => {
    const { context, reported } = harness(after);
    const { files } = reactGenerator.generate(context);
    expect(reported.filter((d) => d.severity === 'error')).toEqual([]);

    const demo = fileAt(files, 'src/components/popup-menu-anchor-demo.tsx') ?? '';
    expect(demo).toContain('<PopupMenuButton');
    expect(demo).toContain('<PopupMenuItem');
    expect(demo).toContain('<PopupMenuDivider');
    expect(demo).toContain('<MenuAnchor');
    expect(demo).toContain('<MenuItemButton');
    expect(demo).toContain('<SubmenuButton');
  });

  it('passes real tsc against @flutterbridge/runtime-react', () => {
    const { context } = harness(after);
    const { files } = reactGenerator.generate(context);
    typecheckEmitted(files);
  }, 20_000);
});
