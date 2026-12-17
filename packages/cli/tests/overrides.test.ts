import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  collectOverrideGaps,
  discoverOverrides,
  formatOverrideReport,
  scaffoldOverrideStubs,
} from '../src/internal/overrides.js';
import type { Diagnostic, ProgramView } from '@flutterbridge/plugin-sdk';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('CLI overrides discovery, report, and scaffolding (P1-1 & P1-4)', () => {
  it('discovers override files with @bridge-override header and ignores others', () => {
    const root = mkdtempSync(join(tmpdir(), 'bridge-ovr-'));
    tempDirs.push(root);
    const dir = join(root, 'bridge', 'overrides');
    mkdirSync(dir, { recursive: true });

    writeFileSync(
      join(dir, 'map_view.tsx'),
      '// @bridge-override package:app/widgets/map_view.dart#MapView\nexport function MapView() { return null; }\n',
    );
    writeFileSync(join(dir, 'helper.ts'), 'export const helper = 1;\n');

    const discovered = discoverOverrides(root);
    expect(discovered).toHaveLength(1);
    expect(discovered[0]?.anchor).toBe('package:app/widgets/map_view.dart#MapView');
    expect(discovered[0]?.exportName).toBe('MapView');
    expect(discovered[0]?.path).toBe('src/overrides/map_view.tsx');
  });

  it('groups diagnostics into override gaps, formats report, and scaffolds failing stubs', () => {
    const root = mkdtempSync(join(tmpdir(), 'bridge-scaffold-'));
    tempDirs.push(root);

    const diagnostics: Diagnostic[] = [
      {
        code: 'BRG3001',
        severity: 'error',
        message: '`MapView` is not a Flutter widget this generator has a mapping for.',
        nodeId: 'el-1',
      },
      {
        code: 'BRG3001',
        severity: 'error',
        message: '`MapView` is not a Flutter widget this generator has a mapping for.',
        nodeId: 'el-1',
      },
    ];
    const program: ProgramView = {
      nodes: [],
      get: (id) =>
        id === 'el-1'
          ? ({
              kind: 'ui.Element',
              id: 'el-1',
              component: { name: 'MapView', library: 'package:app/widgets/map_view.dart' },
            } as unknown as ReturnType<ProgramView['get']>)
          : undefined,
      has: () => false,
      ofKind: () => [],
    };

    const gaps = collectOverrideGaps(diagnostics, program);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.anchor).toBe('package:app/widgets/map_view.dart#MapView');
    expect(gaps[0]?.count).toBe(2);

    const report = formatOverrideReport(gaps);
    expect(report).toContain('2x  package:app/widgets/map_view.dart#MapView');
    expect(report).toContain('bridge/overrides/mapview.tsx');

    const written = scaffoldOverrideStubs(root, gaps);
    expect(written).toEqual(['bridge/overrides/mapview.tsx']);

    const stub = readFileSync(join(root, 'bridge', 'overrides', 'mapview.tsx'), 'utf8');
    expect(stub).toContain('// @bridge-override package:app/widgets/map_view.dart#MapView');
    expect(stub).toContain('const _todoImplementOverride: never = null;');
  });
});
